// Managed STAGING only (20261214000100, app with optional screenshots).
// Synthetic accounts only; run from the workspace root (C:/Work/Longevity).
// Reporting week = the last completed Sunday–Saturday week.
//   A: 7/7 days, documented call, 0/7 screenshots — coach closes in the UI
//      after the non-blocking warning; warnings stay after closing; coach and
//      trainee upload screenshots retroactively in the UI without reopening.
//   B: 1/7 and C: 7/7 screenshots — closed through the coach's API session.
//   D: 7/7 days, no call — still refused (non-screenshot rule kept).
//   Admin: sees the missing screenshots after closing; the existing approval
//   of a missing-screenshot alert still works.
// Every synthetic trainee is removed through delete_person at the end.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { launchEdge } from "../isolated/cdp.mjs";
import {
  assertIdentity,
  client,
  directory,
  literal,
  login,
  secrets,
  sql,
} from "./staging.mjs";

await assertIdentity();
if (secrets.appURL !== "https://health-buddy-staging.vercel.app")
  throw new Error("Only the isolated staging browser origin is permitted");
const out = resolve(directory, "optional-screenshots-browser");
mkdirSync(out, { recursive: true });
const u = secrets.users;
const operator = client(secrets.serviceKey);
const checks = [];
const pass = (name) => {
  checks.push(name);
  console.log("PASS " + name);
};
const [dates] = await sql(
  `select public.business_date()::text as today,
   (public.coaching_week_start(public.business_date())-7)::text as week,
   array(select d::date::text from generate_series((public.coaching_week_start(public.business_date())-7)::timestamp,(public.coaching_week_start(public.business_date())-1)::timestamp,interval '1 day') d) as days,
   (public.coaching_week_start(public.business_date())-14)::text as start,
   (public.business_date()+80)::text as "end",
   (public.reporting_capabilities()->>'optional_screenshots') as cap`,
);
assert.equal(dates.cap, "1", "migration 20261214000100 applied on staging");
const png = readFileSync(resolve(directory, "evidence.png"));
const coachApi = await login(u.coach.email);

const makeTrainee = async (label) => {
  const email = `managed-shots-${label}-${randomUUID().slice(0, 8)}@example.test`;
  const created = await operator.auth.admin.createUser({
    email,
    password: secrets.testPassword,
    email_confirm: true,
  });
  assert.equal(created.error, null, created.error?.message);
  const id = created.data.user.id;
  const name = "צילומים " + label;
  await sql(
    `begin;insert into public.profiles(id,email,full_name,role) values(${literal(id)},${literal(email)},${literal(name)},'trainee');
     insert into public.coach_trainees(coach_id,trainee_id) values(${literal(u.coach.id)},${literal(id)});
     insert into public.step_targets(trainee_id,created_by,effective_from,target_steps) values(${literal(id)},${literal(u.coach.id)},public.business_date(),6000);commit;`,
  );
  // Baseline through the companion's real RPC (auto-enrolls, 20261213000100).
  const baseline = await coachApi.rpc("create_activity_baseline", {
    p_trainee_id: id,
    p_program_start: dates.start,
    p_program_end: dates.end,
    p_manual_steps: 4000,
    p_strength: 1,
    p_cardio: 1,
  });
  assert.equal(baseline.error, null, JSON.stringify(baseline.error));
  for (const [i, date] of dates.days.entries()) {
    const r = await coachApi.rpc("save_daily_report", {
      p_trainee_id: id,
      p_date: date,
      p_steps: 5000 + i * 100,
      p_strength: true,
      p_aerobic: false,
      p_screenshot_path: null,
      p_expected_revision: null,
    });
    assert.equal(r.error, null, JSON.stringify(r.error));
  }
  return { id, email, name };
};
const attach = async (api, t, date) => {
  const path = `${t.id}/${date}/${randomUUID()}.png`;
  const up = await api.storage
    .from("trainee-daily-evidence")
    .upload(path, png, { contentType: "image/png", upsert: false });
  assert.equal(up.error, null, JSON.stringify(up.error));
  const r = await api.rpc("set_daily_evidence", {
    p_trainee_id: t.id,
    p_date: date,
    p_screenshot_path: path,
    p_expected_revision: 1,
    p_replace: false,
  });
  assert.equal(r.error, null, JSON.stringify(r.error));
};
const converse = async (t) => {
  const r = await coachApi.rpc("save_weekly_conversation", {
    p_trainee_id: t.id,
    p_reporting_week: dates.week,
    p_status: "held",
    p_call_date: dates.today,
    p_method: "phone",
    p_duration: 15,
    p_what_worked: "הליכות",
    p_difficulties: "גשם",
    p_next_week_goal: "7000 ביום",
    p_medical_issue: false,
    p_note: "",
    p_not_held_reason: "",
    p_expected_revision: null,
  });
  assert.equal(r.error, null, JSON.stringify(r.error));
};
const finalization = async (t) =>
  (
    await sql(
      `select revision,reported_days,expected_days from public.weekly_report_finalizations where trainee_id=${literal(t.id)} and week_start=${literal(dates.week)}`,
    )
  )[0] ?? null;
const evidenceCount = async (t) =>
  (
    await sql(
      `select count(*) filter(where screenshot_path is not null)::int n from public.daily_steps where trainee_id=${literal(t.id)} and date between ${literal(dates.days[0])} and ${literal(dates.days[6])}`,
    )
  )[0].n;

let b;
let A, B, C, D;
const run = async () => {
  // Fixtures.
  A = await makeTrainee("A");
  B = await makeTrainee("B");
  C = await makeTrainee("C");
  D = await makeTrainee("D");
  await attach(coachApi, B, dates.days[0]);
  for (const date of dates.days) await attach(coachApi, C, date);
  for (const t of [A, B, C]) await converse(t);
  assert.deepEqual(
    [
      await evidenceCount(A),
      await evidenceCount(B),
      await evidenceCount(C),
      await evidenceCount(D),
    ],
    [0, 1, 7, 0],
  );
  pass(
    `fixtures: 4 synthetic trainees, 7/7 days each in ${dates.week}; screenshots 0/7, 1/7, 7/7, 0/7`,
  );

  b = await launchEdge({ directory: out, port: 9349, baseURL: secrets.appURL });
  await browserChecks();
};
const text = () => b.evaluate("document.body.innerText");
const openWeek = async (path) => {
  await b.go(path);
  await b.wait("!!document.getElementById('days')", "weekly report " + path);
  await b.wait(
    "document.documentElement.dataset.liveSync==='live'",
    "hydrated",
  );
};
const upload = async (date) => {
  for (let i = 0; i < 20; i++) {
    if (await b.evaluate("!!document.getElementById('bulk-evidence-input')"))
      break;
    await b.evaluate(
      "[...document.querySelectorAll('button')].find(x=>x.textContent.includes('העלאת צילומי מסך'))?.click()",
    );
    await new Promise((r) => setTimeout(r, 500));
  }
  await b.wait(
    "!!document.getElementById('bulk-evidence-input')",
    "upload panel",
  );
  await b.setFiles("#bulk-evidence-input", [
    resolve(directory, "evidence.png"),
  ]);
  await b.wait(
    "document.querySelectorAll('#evidence ol select').length===1",
    "thumbnail",
  );
  await b.fill("#evidence ol select", date);
  await b.evaluate(
    "[...document.querySelectorAll('#evidence button')].find(x=>x.textContent.includes('שמירת'))?.click()",
  );
};
const waitEvidence = async (t, n) => {
  for (let i = 0; i < 60; i++) {
    if ((await evidenceCount(t)) === n) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`expected ${n} screenshots`);
};

const browserChecks = async () => {
  await b.login(u.coach.email, secrets.testPassword);
  await b.viewport(1440);
  const coachPath = (t) => `/coach/trainees/${t.id}?reportWeek=${dates.week}`;

  // A — warning before closing, close in the UI.
  await openWeek(coachPath(A));
  await b.wait(
    "document.querySelector('#finalize-screenshot-warning')?.innerText.includes('חסרים 7 צילומי מסך')",
    "non-blocking warning",
  );
  assert.equal(
    await b.evaluate(
      "[...document.querySelectorAll('#finalize button')].find(x=>x.textContent.includes('סגירת הדיווח השבועי'))?.disabled",
    ),
    false,
    "close button enabled with 0/7 screenshots",
  );
  assert.ok((await text()).includes("0/7 ימים עם צילום מסך"));
  await b.shot("01-A-warning-before-close");
  pass(
    "0/7: coach sees a non-blocking warning with the count (חסרים 7 צילומי מסך); close is enabled",
  );
  await b.clickText("סגירת הדיווח השבועי");
  await b.wait(
    "document.querySelector('#finalize [role=status]')?.textContent.includes('הדיווח השבועי נסגר')",
    "closed",
  );
  const fa = await finalization(A);
  assert.equal(fa?.revision, 1);
  assert.equal(fa?.reported_days, 7);
  assert.equal(
    await sql(
      `select count(*)::int n from public.alert_resolutions where trainee_id=${literal(A.id)}`,
    ).then((r) => r[0].n),
    0,
    "no admin approval involved",
  );
  pass(
    "ACCEPTANCE 0/7: 7/7 days + documented call closes through the UI; no admin approval",
  );

  // Warnings remain after closing.
  await openWeek(coachPath(A));
  const afterClose = await text();
  assert.ok(
    afterClose.includes("חסרים 7 צילומים"),
    "header flag after closing",
  );
  assert.ok(!afterClose.includes("נדרשת סגירה מחדש"), "not reopened");
  assert.equal(
    await b.evaluate(
      `${JSON.stringify(dates.days)}.filter(d=>document.getElementById('day-'+d)?.innerText.includes('חסר צילום')).length`,
    ),
    7,
    "seven amber day rows after closing",
  );
  await b.shot("02-A-after-close-warnings");
  pass(
    "missing-screenshot warnings stay visible after closing (header flag + 7 amber days)",
  );

  // Retroactive upload by the coach on the closed week.
  await upload(dates.days[2]);
  await waitEvidence(A, 1);
  assert.equal((await finalization(A))?.revision, 1, "week not reopened");
  await openWeek(coachPath(A));
  assert.ok(
    (await text()).includes("חסרים 6 צילומים"),
    "warning updated after coach upload",
  );
  await b.shot("03-A-coach-retro-upload");
  pass(
    "coach uploads a screenshot after closing; warning drops to 6 without reopening",
  );

  // B and C through the coach's real API session; D still refused.
  for (const [t, label] of [
    [B, "1/7"],
    [C, "7/7"],
  ]) {
    const r = await coachApi.rpc("finalize_weekly_report", {
      p_trainee_id: t.id,
      p_week_start: dates.week,
      p_acknowledged_missing: [],
      p_expected_revision: null,
    });
    assert.equal(r.error, null, JSON.stringify(r.error));
    assert.equal((await finalization(t))?.reported_days, 7);
    pass(`ACCEPTANCE ${label}: 7/7 days + documented call closes`);
  }
  const refused = await coachApi.rpc("finalize_weekly_report", {
    p_trainee_id: D.id,
    p_week_start: dates.week,
    p_acknowledged_missing: [],
    p_expected_revision: null,
  });
  assert.equal(refused.error?.code, "23514", "no conversation → refused");
  assert.equal(await finalization(D), null);
  await openWeek(coachPath(D));
  assert.equal(
    await b.evaluate(
      "[...document.querySelectorAll('#finalize button')].find(x=>x.textContent.includes('סגירת הדיווח השבועי'))?.disabled",
    ),
    true,
  );
  assert.ok((await text()).includes("חסר תיעוד שיחה שבועית"));
  pass(
    "non-screenshot rule kept: undocumented call still blocks closing (API 23514, UI disabled)",
  );
  await openWeek(coachPath(C));
  assert.doesNotMatch(
    await text(),
    /חסר צילום אחד|חסרים \d+ צילומים/,
    "7/7: no screenshot warning",
  );
  assert.ok((await text()).includes("הושלם"));
  pass("7/7 screenshots: completed, no screenshot warning");

  // Retroactive upload by the trainee (own day) on the closed week.
  await b.login(A.email, secrets.testPassword);
  await openWeek(`/app?reportWeek=${dates.week}`);
  await upload(dates.days[4]);
  await waitEvidence(A, 2);
  assert.equal((await finalization(A))?.revision, 1, "week not reopened");
  await openWeek(`/app?reportWeek=${dates.week}`);
  assert.ok(
    (await text()).includes("חסרים 5 צילומים"),
    "trainee sees the updated warning",
  );
  await b.shot("04-A-trainee-retro-upload");
  pass(
    "trainee uploads own screenshot after closing; warning drops to 5 without reopening",
  );

  // Admin: still visible; approval mechanism preserved.
  await b.login(u.admin.email, secrets.testPassword);
  await b.go(`/admin/pilot?reportWeek=${dates.week}`);
  await b.wait(
    `document.body.innerText.includes(${JSON.stringify(A.name)})`,
    "admin overview",
  );
  const overview = await text();
  assert.ok(overview.includes("חסרים צילומים"), "admin summary stat");
  assert.ok(overview.includes("חסר צילום:"), "admin row badge");
  await b.shot("05-admin-overview");
  const adminApi = await login(u.admin.email);
  const approved = await adminApi.rpc("resolve_alerts", {
    p_trainee_id: A.id,
    p_occurrence_date: dates.days[0],
    p_alert_types: ["missing_screenshot"],
    p_reason: "staging check",
  });
  assert.equal(approved.error, null, JSON.stringify(approved.error));
  await openWeek(
    `/admin/coaches/${u.coach.id}/trainees/${A.id}?reportWeek=${dates.week}`,
  );
  const adminWeek = await text();
  assert.ok(
    adminWeek.includes("חסרים 4 צילומים"),
    "approved day leaves the open count",
  );
  assert.ok(adminWeek.includes("אושר ע״י מנהל"), "approval shown");
  await b.shot("06-admin-week-approval");
  pass(
    "admin sees missing screenshots after closing; approving one still works and updates the count (5→4)",
  );
  const errors = b.consoleErrors.filter((e) => !/favicon|404|428/.test(e));
  assert.deepEqual(errors, []);
  pass("no browser console errors");
};
try {
  await run();
} catch (error) {
  await b?.shot("99-failure").catch(() => {});
  throw error;
} finally {
  b?.close();
  // Cleanup through the application's own delete path, then Storage and Auth.
  const created = await sql(
    `select id::text from public.profiles where email like 'managed-shots-%@example.test' and role='trainee'`,
  );
  const adminApi = await login(u.admin.email);
  for (const t of created) {
    const removed = await adminApi.rpc("delete_person", { p_person_id: t.id });
    assert.equal(removed.error, null, JSON.stringify(removed.error));
    for (const f of removed.data.files ?? [])
      assert.equal(
        (await operator.storage.from(f.bucket).remove([f.name])).error,
        null,
      );
    assert.equal((await operator.auth.admin.deleteUser(t.id)).error, null);
  }
  // Auth accounts left without a profile by an interrupted fixture.
  const orphans = await sql(
    `select id::text from auth.users where email like 'managed-shots-%@example.test'`,
  );
  for (const o of orphans)
    assert.equal((await operator.auth.admin.deleteUser(o.id)).error, null);
  const [left] = await sql(
    `select (select count(*) from public.profiles where email like 'managed-shots-%@example.test')::int p,
            (select count(*) from auth.users where email like 'managed-shots-%@example.test')::int a`,
  );
  assert.deepEqual(left, { p: 0, a: 0 });
  console.log("cleanup: removed " + created.length + " synthetic trainees");
}
pass("synthetic trainees, reports, screenshots and accounts removed");
writeFileSync(
  resolve(directory, "optional-screenshots-browser.json"),
  JSON.stringify(
    { at: new Date().toISOString(), app: secrets.appURL, dates, checks },
    null,
    2,
  ),
);
