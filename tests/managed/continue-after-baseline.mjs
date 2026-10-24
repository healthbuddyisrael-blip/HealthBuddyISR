// Managed STAGING only. After a baseline is saved (companion- or admin-created),
// every normal workflow continues on the deployed app: companion daily report
// (new + retrospective) through the UI, bulk screenshot upload through the UI,
// weekly conversation, target change, trainee self-report through the UI,
// admin evidence verification, progress update. Synthetic accounts only.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { launchEdge } from "../isolated/cdp.mjs";
import {
  assertIdentity,
  sql,
  literal,
  login,
  secrets,
  directory,
} from "./staging.mjs";

await assertIdentity();
if (secrets.appURL !== "https://health-buddy-staging.vercel.app")
  throw new Error("Only the isolated staging browser origin is permitted");
const out = resolve(directory, "continue-after-baseline");
mkdirSync(out, { recursive: true });
const u = secrets.users;
const checks = [];
const pass = (name) => {
  checks.push(name);
  console.log("PASS " + name);
};
const [state] = await sql(
  `select public.business_date()::text as today,(public.coaching_week_start(public.business_date())-7)::text as last`,
);
const add = (d, n) =>
  new Date(Date.parse(d + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
for (const t of [u.browsertrainee, u.othertrainee]) {
  const [r] = await sql(
    `select created_by_role::text as role from public.activity_baselines where trainee_id=${literal(t.id)}`,
  );
  assert.ok(r?.role, "baseline must exist for " + t.email);
}
const row = async (trainee, date) =>
  (
    await sql(
      `select steps,strength_workout_completed s,cardio_workout_completed a,screenshot_path is not null as evidence,revision,created_by_role::text as by from public.daily_steps where trainee_id=${literal(trainee)} and date=${literal(date)}`,
    )
  )[0];
const waitRow = async (trainee, date, ok) => {
  for (let n = 0; n < 60; n++) {
    const r = await row(trainee, date);
    if (r && ok(r)) return r;
    await new Promise((x) => setTimeout(x, 500));
  }
  throw new Error(`row ${date} not saved as expected`);
};

const b = await launchEdge({
  directory: out,
  port: 9347,
  baseURL: secrets.appURL,
});
const reportDay = async (date, steps) => {
  await b.wait(
    `!!document.querySelector('#day-${date} input[name=steps]') || (document.querySelector('#day-${date} button[aria-label^="דיווח"], #day-${date} button[aria-label^="עריכת"]')?.click(), false)`,
    "editor " + date,
  );
  await b.fill(`#day-${date} input[name=steps]`, String(steps));
  await b.evaluate(
    `(()=>{const s=document.querySelector('#day-${date}');s.querySelector('input[name=strength][value=true]').click();s.querySelector('input[name=aerobic][value=false]').click();})()`,
  );
  await b.click(`#day-${date} button[value=close]`);
};
try {
  const t = u.browsertrainee.id;
  // --resume-other: the companion-baseline part already passed (re-running it
  // would add a second screenshot to the same day).
  if (!process.argv.includes("--resume-other")) {
    // ---- Companion-created baseline: browsertrainee ----
    await b.login(u.coach.email, secrets.testPassword);
    await b.viewport(1440);
    const retro = add(state.last, 2); // a day last week (retrospective)
    await b.go(`/coach/trainees/${t}?reportWeek=${state.last}`);
    await b.wait("!!document.getElementById('days')", "weekly report");
    assert.ok(
      !(await b.evaluate("document.body.innerText")).includes(
        "הגדרת נתוני בסיס",
      ),
    );
    await reportDay(retro, 6400);
    const saved = await waitRow(t, retro, (r) => r.steps === 6400);
    assert.equal(saved.s, true);
    pass(
      `companion reports a past day (${retro}) through the UI after the baseline`,
    );

    // Bulk screenshot upload through the UI for that day.
    await b.go(`/coach/trainees/${t}?reportWeek=${state.last}`);
    await b.wait(
      "!!document.getElementById('open-evidence') || [...document.querySelectorAll('button')].some(x=>x.textContent.includes('העלאת צילומי מסך'))",
      "upload button",
    );
    await b.clickText("העלאת צילומי מסך");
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
    await b.fill("#evidence ol select", retro);
    await b.evaluate(
      "[...document.querySelectorAll('#evidence button')].find(x=>x.textContent.includes('שמירת'))?.click()",
    );
    const withEvidence = await waitRow(t, retro, (r) => r.evidence);
    assert.equal(withEvidence.steps, 6400);
    await b.shot("01-companion-report-and-upload");
    pass(
      "companion uploads a screenshot through the bulk upload panel; it attaches to that day",
    );

    // Weekly conversation and target change (real hosted RPCs as the companion).
    const coachApi = await login(u.coach.email);
    const conv = await coachApi.rpc("save_weekly_conversation", {
      p_trainee_id: t,
      p_reporting_week: state.last,
      p_status: "not_held",
      p_call_date: null,
      p_method: null,
      p_duration: null,
      p_what_worked: null,
      p_difficulties: null,
      p_next_week_goal: null,
      p_medical_issue: null,
      p_note: "",
      p_not_held_reason: "בדיקת סביבת בדיקות",
      p_expected_revision: null,
    });
    assert.equal(conv.error, null, JSON.stringify(conv.error));
    const target = await coachApi.rpc("set_today_step_target", {
      p_trainee_id: t,
      p_target_steps: 6500,
    });
    assert.equal(target.error, null, JSON.stringify(target.error));
    pass("weekly conversation and target change save for the trainee");

    // Trainee self-report through the UI.
    await b.login(u.browsertrainee.email, secrets.testPassword);
    await b.go("/app");
    await b.wait("!!document.getElementById('days')", "trainee report");
    assert.ok(
      !(await b.evaluate("document.body.innerText")).includes(
        "הדיווח ייפתח בקרוב",
      ),
    );
    await reportDay(state.today, 5200);
    const own = await waitRow(t, state.today, (r) => r.steps === 5200);
    assert.equal(own.by, "trainee");
    await b.shot("02-trainee-reports");
    pass("trainee reports today through the UI");

    // Admin verifies the uploaded evidence.
    const adminApi = await login(u.admin.email);
    const [rep] = await sql(
      `select id,revision from public.daily_steps where trainee_id=${literal(t)} and date=${literal(retro)}`,
    );
    const review = await adminApi.rpc("review_daily_evidence", {
      p_report_id: rep.id,
      p_revision: rep.revision,
      p_status: "verified",
      p_reason: "",
    });
    assert.equal(review.error, null, JSON.stringify(review.error));
    pass("admin verifies the screenshot");

    // Progress reflects the new reports against the stored baseline.
    await b.login(u.coach.email, secrets.testPassword);
    await b.go(`/coach/trainees/${t}/progress`);
    await b.wait(
      "!!document.querySelector('figure') && document.body.innerText.includes('4,300')",
      "progress chart",
    );
    const txt = await b.evaluate("document.body.innerText");
    assert.ok(txt.includes("4,300"));
    assert.ok(!txt.includes("עדיין אין שבועות להצגה"));
    await b.shot("03-progress-after-reports");
    pass("progress page shows the new weeks against the baseline");
  }
  // ---- Admin-created baseline: othertrainee (companion: othercoach) ----
  const o = u.othertrainee.id;
  await b.login(u.othercoach.email, secrets.testPassword);
  await b.go(`/coach/trainees/${o}?reportWeek=${state.last}`);
  await b.wait("!!document.getElementById('days')", "other report");
  const day2 = add(state.last, 3);
  await reportDay(day2, 7100);
  await waitRow(o, day2, (r) => r.steps === 7100);
  await b.login(u.othertrainee.email, secrets.testPassword);
  await b.go("/app");
  await b.wait("!!document.getElementById('days')", "other trainee report");
  await reportDay(state.today, 4400);
  await waitRow(o, state.today, (r) => r.steps === 4400);
  pass(
    "after an admin-created baseline, companion and trainee report through the UI",
  );

  assert.deepEqual(
    b.consoleErrors.filter((e) => !/favicon|404/.test(e)),
    [],
  );
  pass("no browser console errors");
  writeFileSync(
    resolve(directory, "continue-after-baseline-results.json"),
    JSON.stringify(
      { at: new Date().toISOString(), app: secrets.appURL, checks },
      null,
      2,
    ),
  );
} catch (error) {
  await b.shot("99-failure").catch(() => {});
  throw error;
} finally {
  b.close();
}
