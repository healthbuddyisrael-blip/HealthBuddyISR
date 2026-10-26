// Managed STAGING only: real Supabase Auth/RLS/Realtime and the deployed
// Vercel app, synthetic users only. Independent Edge sessions for admin and
// coach. Covers 20261026000100: coach-attention and earlier-overdue-call
// resolution on /admin/coaching and coach call → admin coaching view sync.
// Screenshot verification: alert-evidence-browser.mjs.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { launchEdge } from "../isolated/cdp.mjs";
import {
  assertIdentity,
  directory,
  literal,
  login,
  secrets,
  sql,
} from "./staging.mjs";

await assertIdentity();
const out = directory + "/alert-coverage";
mkdirSync(out, { recursive: true });
const u = secrets.users;
const id = async (role) =>
  (
    await sql(
      `select id from public.profiles where email=${literal(u[role].email)}`,
    )
  )[0].id;
const other = await id("othertrainee");
const bt = await id("browsertrainee");
const results = { at: new Date().toISOString(), checks: [] };
const pass = (name, detail = {}) => {
  results.checks.push({ name, ...detail });
  console.log("PASS " + name + (detail.ms ? ` (${detail.ms} ms)` : ""));
};
const live = "document.documentElement.dataset.liveSync==='live'";
const mark = (b) => b.evaluate("window.__noReload=1");
const notReloaded = (b) => b.evaluate("window.__noReload===1");
const rowOf = (traineeId) =>
  `document.querySelector('tr a[href="/admin/coaching/${traineeId}"]')?.closest('tr')`;
// Clicks the resolve button that belongs to the block containing `text`.
const resolveIn = async (b, traineeId, text, reason) => {
  await b.evaluate(
    `[...${rowOf(traineeId)}.querySelectorAll('p')].find(p=>p.textContent.includes(${JSON.stringify(text)})).parentElement.querySelector('button').click()`,
  );
  await b.wait(`!!${rowOf(traineeId)}.querySelector('textarea')`, "form");
  await b.fill(
    `tr:has(a[href="/admin/coaching/${traineeId}"]) textarea`,
    reason,
  );
  await b.evaluate(
    `${rowOf(traineeId)}.querySelector('form button[type=submit]').click()`,
  );
};

// Preconditions (synthetic data, unused weeks).
const pre = (
  await sql(`select json_build_object(
    'other_checkins',(select count(*) from public.weekly_coaching_checkins where trainee_id=${literal(other)}),
    'bt_week',(select count(*) from public.reporting_week_conversations where trainee_id=${literal(bt)} and reporting_week='2026-10-18'),
    'caps',public.reporting_capabilities()) j`)
)[0].j;
assert.equal(pre.other_checkins, 0);
assert.equal(pre.bt_week, 0);
assert.equal(pre.caps.evidence_review_required, false);
results.pre = pre;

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
const admin = await open("admin", 9361);
const coach = await open("coach", 9362);
try {
  const adminApi = await login(u.admin.email);
  const overview = async (week) =>
    (
      await adminApi.rpc("get_weekly_coaching_overview", {
        p_week_start: week,
        p_filter: "all",
        p_page: 1,
      })
    ).data;
  const rowData = async (week, traineeId) =>
    (await overview(week)).trainees.find((t) => t.trainee_id === traineeId);

  // 1. A coach attention request appears live on the open admin view.
  await admin.go("/admin/coaching?week=2026-10-25");
  await admin.wait(live, "admin realtime");
  await admin.wait(`!!${rowOf(other)}`, "other trainee row");
  await mark(admin);
  const otherCoach = await login(u.othercoach.email);
  const flagged = Date.now();
  const save = await otherCoach.rpc("save_weekly_checkin", {
    p_trainee_id: other,
    p_week_start: "2026-10-04",
    p_call_completed: true,
    p_call_date: "2026-10-06",
    p_general_status: "ok",
    p_difficulties: "knee",
    p_agreements: "rest",
    p_next_week_goal: "6000",
    p_admin_attention_required: true,
    p_admin_attention_reason: "Knee pain (staging test)",
  });
  assert.equal(save.error, null, save.error?.message);
  await admin.wait(
    `${rowOf(other)}?.innerText.includes('Knee pain (staging test)')`,
    "attention appears",
    160,
  );
  assert.equal(await notReloaded(admin), true);
  pass("coach attention request appears on the open admin view", {
    ms: Date.now() - flagged,
  });
  const before = await rowData("2026-10-25", other);
  assert.equal(before.attention_week, "2026-10-04");
  assert.equal(before.prior_overdue_week, "2026-10-11");
  const checkinBefore = (
    await sql(
      `select to_jsonb(c) j from public.weekly_coaching_checkins c where trainee_id=${literal(other)}`,
    )
  )[0].j;

  // 2. Admin resolves it: the warning and action disappear; the record stays.
  await resolveIn(admin, other, "ביקש תשומת לב", "Called the coach");
  await admin.wait(
    `!${rowOf(other)}.innerText.includes('Knee pain (staging test)')`,
    "attention resolved",
  );
  // 3. The earlier overdue call (reporting week 10-11) is its own occurrence.
  await resolveIn(admin, other, "שיחה משבוע קודם חסרה", "Trainee abroad");
  await admin.wait(
    `!${rowOf(other)}.innerText.includes('שיחה משבוע קודם חסרה')`,
    "prior call resolved",
  );
  // Persistence across reload, navigation and recalculation.
  await admin.go("/admin/coaching?week=2026-10-18");
  await admin.go("/admin/coaching?week=2026-10-25");
  await admin.wait(`!!${rowOf(other)}`, "row after reload");
  const text = await admin.evaluate(`${rowOf(other)}.innerText`);
  assert.ok(!text.includes("Knee pain") && !text.includes("משבוע קודם"));
  const after = await rowData("2026-10-25", other);
  assert.equal(after.attention_week, null);
  assert.equal(after.prior_overdue_week, null);
  assert.equal(after.prior_call_overdue, false);
  const audit = await sql(
    `select alert_type,occurrence_date::text d,reason,resolved_by_name,source_id is not null as has_source from public.alert_resolutions where trainee_id=${literal(other)} and alert_type in('coach_attention','missing_conversation') order by alert_type`,
  );
  assert.deepEqual(
    audit.map((a) => `${a.alert_type}:${a.d}:${a.reason}`),
    [
      "coach_attention:2026-10-04:Called the coach",
      "missing_conversation:2026-10-11:Trainee abroad",
    ],
  );
  assert.ok(audit.every((a) => a.resolved_by_name));
  const checkinAfter = (
    await sql(
      `select to_jsonb(c) j from public.weekly_coaching_checkins c where trainee_id=${literal(other)}`,
    )
  )[0].j;
  assert.deepEqual(checkinAfter, checkinBefore);
  // The fact stays: week 10-11 still has no call; only its alert is resolved.
  const week11 = await rowData("2026-10-11", other);
  assert.equal(week11.call_completed, false);
  assert.equal(week11.call_resolved_by_admin, true);
  await admin.go("/admin/coaching?week=2026-10-11");
  await admin.wait(
    `${rowOf(other)}?.innerText.includes('חסרה — אושר ע״י מנהל')`,
    "resolved fact shown",
  );
  results.audit = audit;
  pass(
    "admin resolves coach attention and an earlier missing call; persists; underlying records unchanged",
  );

  // 4. Authorization at the database boundary.
  const coachApi = await login(u.coach.email);
  const denied = await coachApi.rpc("resolve_alerts", {
    p_trainee_id: bt,
    p_occurrence_date: "2026-10-04",
    p_alert_types: ["coach_attention"],
    p_reason: "",
  });
  assert.equal(denied.error?.code, "42501");
  const coachSees = await coachApi
    .from("alert_resolutions")
    .select("trainee_id")
    .eq("trainee_id", other);
  assert.equal(coachSees.data.length, 0);
  const otherSees = await otherCoach
    .from("alert_resolutions")
    .select("alert_type")
    .eq("trainee_id", other)
    .in("alert_type", ["coach_attention", "missing_conversation"]);
  assert.equal(otherSees.data.length, 2);
  const traineeApi = await login(u.othertrainee.email);
  const traineeSees = await traineeApi.from("alert_resolutions").select("*");
  assert.equal(traineeSees.error, null);
  // Trainees see approvals of their own missing days only, never oversight items.
  assert.ok(
    traineeSees.data.every((r) =>
      ["missing_steps", "missing_screenshot"].includes(r.alert_type),
    ),
  );
  const forged = await traineeApi.rpc("resolve_alerts", {
    p_trainee_id: other,
    p_occurrence_date: "2026-10-18",
    p_alert_types: ["missing_conversation"],
    p_reason: "",
  });
  assert.equal(forged.error?.code, "42501");
  pass(
    "only admins resolve; assigned coach reads, other coach and trainee cannot",
  );

  // 5. Coach records the weekly call in the UI; the open admin coaching view updates.
  await admin.go("/admin/coaching?week=2026-10-18");
  await admin.wait(live, "admin realtime (coaching)");
  await admin.wait(
    `${rowOf(bt)}?.innerText.includes('חסרה')`,
    "call missing before",
  );
  await mark(admin);
  await coach.go(`/coach/trainees/${bt}?reportWeek=2026-10-18`);
  await coach.wait(live, "coach realtime");
  await coach.click("input[name=status][value=held]");
  await coach.wait("!!document.querySelector('input[name=call_date]')", "held");
  await coach.fill("input[name=call_date]", "2026-10-25");
  await coach.fill("input[name=duration]", "10");
  await coach.click("input[name=method][value=phone]");
  await coach.fill("textarea[name=what_worked]", "Morning walks");
  await coach.fill("textarea[name=difficulties]", "Heat");
  await coach.fill("textarea[name=next_week_goal]", "7000 steps");
  await coach.click("input[name=medical_issue][value=false]");
  const saved = Date.now();
  await coach.clickText("שמירת תיעוד השיחה");
  await coach.wait(
    "document.body.innerText.includes('שיחה התקיימה')",
    "coach saved",
  );
  await admin.wait(
    `${rowOf(bt)}?.innerText.includes('הושלמה ותועדה')`,
    "admin coaching view updates",
    160,
  );
  assert.equal(await notReloaded(admin), true);
  assert.equal((await rowData("2026-10-18", bt)).call_completed, true);
  pass(
    "coach-recorded call appears on the open /admin/coaching view without refresh",
    {
      ms: Date.now() - saved,
    },
  );

  results.consoleErrors = {
    admin: admin.consoleErrors,
    coach: coach.consoleErrors,
  };
  assert.equal(admin.consoleErrors.length, 0, admin.consoleErrors.join("\n"));
  assert.equal(coach.consoleErrors.length, 0, coach.consoleErrors.join("\n"));
  pass("no console errors in either session");
  await admin.shot("admin-after");
  await coach.shot("coach-after");
} finally {
  writeFileSync(out + "/results.json", JSON.stringify(results, null, 2));
  admin.close();
  coach.close();
}
console.log("Evidence: " + out);
