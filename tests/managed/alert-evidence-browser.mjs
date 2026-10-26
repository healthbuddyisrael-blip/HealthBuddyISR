// Managed STAGING only, synthetic users. Screenshot uploads are evidence
// without mandatory verification (20261026000100, policy off): no pending
// label or alert, nothing auto-verified, optional review still available,
// and the existing missing-screenshot approval keeps working.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { launchEdge } from "../isolated/cdp.mjs";
import {
  assertIdentity,
  directory,
  literal,
  secrets,
  sql,
} from "./staging.mjs";

await assertIdentity();
const out = directory + "/alert-evidence";
mkdirSync(out, { recursive: true });
const u = secrets.users;
// Synthetic fixtures run out: the upload and approval trainees (and the
// uploading coach) can be chosen per run; defaults match the first run.
const uploadRole = process.env.UPLOAD_TRAINEE ?? "othertrainee";
const approveRole = process.env.APPROVE_TRAINEE ?? uploadRole;
const coachRole = process.env.UPLOAD_COACH ?? "othercoach";
const idOf = async (role) =>
  (
    await sql(
      `select id from public.profiles where email=${literal(u[role].email)}`,
    )
  )[0].id;
const trainee = await idOf(uploadRole);
const approveTrainee = await idOf(approveRole);
// Reported days without a screenshot or approval (completed weeks): upload to
// one, approve another. Each day is opened in its own reporting week.
const missingDays = (id) =>
  sql(
    `select date::text d,public.coaching_week_start(date)::text w from public.daily_steps s where trainee_id=${literal(id)} and date<public.coaching_week_start(public.business_date()) and screenshot_path is null and not exists(select 1 from public.alert_resolutions a where a.trainee_id=s.trainee_id and a.occurrence_date=s.date and a.alert_type='missing_screenshot') order by date`,
  );
const uploadDays = await missingDays(trainee);
const approveDays = (await missingDays(approveTrainee)).filter(
  (d) => approveTrainee !== trainee || d.d !== uploadDays[0]?.d,
);
assert.ok(
  uploadDays.length >= 1 && approveDays.length >= 1,
  "need a day to upload to and another to approve",
);
const { d: uploadDay, w: uploadWeek } = uploadDays[0];
const { d: approveDay, w: approveWeek } = approveDays.at(-1);
const reviewsBefore = (
  await sql("select count(*)::int n from public.daily_evidence_reviews")
)[0].n;
const results = {
  at: new Date().toISOString(),
  uploadTrainee: uploadRole,
  uploadDay,
  approveTrainee: approveRole,
  approveDay,
  checks: [],
};
const pass = (name) => {
  results.checks.push(name);
  console.log("PASS " + name);
};
// Set by the client LiveRefresh after hydration: interactive from here on.
const hydrated = "document.documentElement.dataset.liveSync==='live'";
const open = async (role, port) => {
  const b = await launchEdge({
    directory: out + "/" + role,
    port,
    baseURL: secrets.appURL,
  });
  await b.login(u[role].email, secrets.testPassword);
  await b.viewport(1440);
  return b;
};
const admin = await open("admin", 9371);
const coach = await open(coachRole, 9372);
try {
  await coach.go(`/coach/trainees/${trainee}?reportWeek=${uploadWeek}`);
  await coach.wait("!!document.getElementById('days')", "report");
  await coach.wait(hydrated, "coach hydrated");
  await coach.clickText("העלאת צילומי מסך");
  await coach.wait("!!document.getElementById('bulk-evidence-input')", "panel");
  await coach.setFiles("#bulk-evidence-input", [
    resolve(directory, "evidence.png"),
  ]);
  await coach.wait(
    "document.querySelectorAll('#evidence ol select').length===1",
    "thumb",
  );
  await coach.fill("#evidence ol select", uploadDay);
  await coach.evaluate(
    "[...document.querySelectorAll('#evidence button')].find(x=>x.textContent.includes('שמירת'))?.click()",
  );
  await coach.wait(
    `document.querySelector('#day-${uploadDay}')?.innerText.includes('דווח עם צילום')`,
    "uploaded",
  );
  pass("coach uploads a screenshot through the bulk upload UI");

  // Admin detail: unreviewed (never pending/verified), optional review collapsed.
  await admin.go(`/admin/pilot/${trainee}?reportWeek=${uploadWeek}`);
  await admin.wait(
    `document.querySelector('#day-${uploadDay}')?.innerText.includes('דווח עם צילום')`,
    "admin sees upload",
  );
  await admin.wait(hydrated, "admin hydrated");
  await admin.evaluate(
    `[...document.querySelectorAll('#day-${uploadDay} button')].find(b=>b.textContent.includes('פרטים')).click()`,
  );
  await admin.wait(
    `document.querySelector('#day-${uploadDay}').innerText.includes('לא נבדק ידנית')`,
    "unreviewed label",
  );
  assert.ok(
    !(await admin.evaluate("document.body.textContent")).includes(
      "ממתין לאימות",
    ),
  );
  assert.equal(
    await admin.evaluate(
      `!!document.querySelector('#day-${uploadDay} select[name=decision]')?.closest('details:not([open])')`,
    ),
    true,
  );
  pass(
    "admin sees 'uploaded, not manually checked' with an optional, collapsed review",
  );

  // Weekly dashboard: no verification alert; detailed data uses neutral wording.
  await admin.go(`/admin/pilot?reportWeek=${uploadWeek}`);
  await admin.wait(
    "document.body.textContent.includes('צילומים שלא נבדקו ידנית')",
    "detailed data wording",
  );
  const dashboard = await admin.evaluate("document.body.textContent");
  assert.ok(!dashboard.includes("ראיות ממתינות"));
  assert.ok(!dashboard.includes("ממתין לאימות"));
  await coach.go("/coach");
  await coach.wait(
    "document.body.textContent.includes('לא נבדקו ידנית')",
    "coach wording",
  );
  assert.ok(
    !(await coach.evaluate("document.body.textContent")).includes(
      "צילומים: ממתינים",
    ),
  );
  pass(
    "no pending-verification alert or counter on admin and coach dashboards",
  );
  const reviewsAfter = (
    await sql("select count(*)::int n from public.daily_evidence_reviews")
  )[0].n;
  assert.equal(
    reviewsAfter,
    reviewsBefore,
    "a review was created automatically",
  );
  pass("no automatic verification record; historical reviews unchanged");

  // The existing missing-screenshot approval still works.
  await admin.go(`/admin/pilot/${approveTrainee}?reportWeek=${approveWeek}`);
  await admin.wait(
    `document.querySelector('#day-${approveDay}')?.innerText.includes('חסר צילום')`,
    "missing screenshot day",
  );
  await admin.wait(hydrated, "admin hydrated");
  await admin.evaluate(
    `[...document.querySelectorAll('#day-${approveDay} button')].find(b=>b.textContent.includes('אישור חוסר צילום')).click()`,
  );
  await admin.wait(
    `!!document.querySelector('#day-${approveDay} textarea')`,
    "approval form",
  );
  await admin.evaluate(
    `document.querySelector('#day-${approveDay} form button[type=submit]').click()`,
  );
  await admin.wait(
    `document.querySelector('#day-${approveDay}').innerText.includes('אושר ע״י מנהל')`,
    "approved",
  );
  await admin.go(`/admin/pilot/${approveTrainee}?reportWeek=${approveWeek}`);
  await admin.wait(
    `document.querySelector('#day-${approveDay}')?.innerText.includes('אושר ע״י מנהל')`,
    "approval persists",
  );
  const missing = (
    await sql(
      `select screenshot_path is null as missing from public.daily_steps where trainee_id=${literal(approveTrainee)} and date=${literal(approveDay)}`,
    )
  )[0].missing;
  assert.equal(missing, true);
  pass("missing-screenshot approval still works, persists, fabricates nothing");

  results.consoleErrors = {
    admin: admin.consoleErrors,
    coach: coach.consoleErrors,
  };
  assert.equal(admin.consoleErrors.length, 0, admin.consoleErrors.join("\n"));
  assert.equal(coach.consoleErrors.length, 0, coach.consoleErrors.join("\n"));
  pass("no console errors");
  await admin.shot("admin-evidence");
  await coach.shot("coach-evidence");
} finally {
  writeFileSync(out + "/results.json", JSON.stringify(results, null, 2));
  admin.close();
  coach.close();
}
console.log("Evidence: " + out);
