// Managed STAGING only: real Supabase Auth/RLS/Realtime and the deployed
// Vercel app. Three independent Edge instances (separate profiles = separate
// authenticated sessions) for admin, coach and trainee. Synthetic users only.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { launchEdge } from "../isolated/cdp.mjs";
import { assertIdentity, directory, login, secrets, sql } from "./staging.mjs";

await assertIdentity();
const out = directory + "/alert-realtime";
mkdirSync(out, { recursive: true });
const week = "2026-10-18";
const trainee = (
  await sql(
    `select id,full_name from public.profiles where email='${secrets.users.trainee.email}'`,
  )
)[0];
const coachId = (
  await sql(
    `select id from public.profiles where email='${secrets.users.coach.email}'`,
  )
)[0].id;
const results = { at: new Date().toISOString(), week, checks: [] };
const pass = (name, detail = {}) => {
  results.checks.push({ name, ...detail });
  console.log("PASS " + name + (detail.ms ? ` (${detail.ms} ms)` : ""));
};
const until = async (b, expression, label, timeoutMs = 30000) => {
  const start = Date.now();
  await b.wait(expression, label, Math.ceil(timeoutMs / 250));
  return Date.now() - start;
};
const live = "document.documentElement.dataset.liveSync==='live'";
// Set once per page load; still present afterwards proves no full reload.
const mark = (b) => b.evaluate("window.__noReload=1");
const notReloaded = (b) => b.evaluate("window.__noReload===1");

const open = async (role, port) => {
  const b = await launchEdge({
    directory: out + "/" + role,
    port,
    baseURL: secrets.appURL,
  });
  await b.login(secrets.users[role].email, secrets.testPassword);
  await b.viewport(1440);
  return b;
};
const admin = await open("admin", 9351);
const coach = await open("coach", 9352);
const traineeBrowser = await open("trainee", 9353);
try {
  // 1. Coach records the weekly call; the admin's open dashboard updates.
  const row = `document.querySelector('tr a[href^="/admin/pilot/${trainee.id}"]')?.closest('tr')`;
  await admin.go(`/admin/pilot?reportWeek=${week}`);
  await until(admin, live, "admin realtime subscribed");
  await admin.wait(
    `${row}?.innerText.includes('טרם תועדה')`,
    "admin sees call missing",
  );
  await mark(admin);
  await coach.go(`/coach/trainees/${trainee.id}?reportWeek=${week}`);
  await until(coach, live, "coach realtime subscribed");
  pass("both sessions subscribed to private topics");
  await coach.click("input[name=status][value=held]");
  await coach.wait(
    "!!document.querySelector('input[name=call_date]')",
    "held fields",
  );
  await coach.fill("input[name=call_date]", "2026-10-25");
  await coach.fill("input[name=duration]", "15");
  await coach.click("input[name=method][value=phone]");
  await coach.fill("textarea[name=what_worked]", "Walked daily");
  await coach.fill("textarea[name=difficulties]", "Rain");
  await coach.fill("textarea[name=next_week_goal]", "8000 steps");
  await coach.click("input[name=medical_issue][value=false]");
  const saved = Date.now();
  await coach.clickText("שמירת תיעוד השיחה");
  await coach.wait(
    "document.body.innerText.includes('שיחה התקיימה')",
    "coach save confirmed",
  );
  await admin.wait(
    `${row}?.innerText.includes('התקיימה')`,
    "admin row updates",
    160,
  );
  const callMs = Date.now() - saved;
  assert.equal(await notReloaded(admin), true, "admin page was reloaded");
  pass("coach call appears on the open admin dashboard without refresh", {
    ms: callMs,
  });
  const db = (
    await sql(`select reporting_week,call_completed,conversation_status from public.reporting_week_conversations
      where trainee_id='${trainee.id}' and reporting_week='${week}'`)
  )[0];
  assert.equal(db.call_completed, true);
  results.dbAfterCall = db;
  pass("call persisted on the authoritative reporting record");

  // 2. Admin approves missing data; coach and trainee views update live.
  const day = "2026-10-21";
  await admin.go(`/admin/pilot/${trainee.id}?reportWeek=${week}`);
  await until(admin, live, "admin realtime on report");
  await traineeBrowser.go(`/app?reportWeek=${week}`);
  await until(traineeBrowser, live, "trainee realtime subscribed");
  await mark(coach);
  await mark(traineeBrowser);
  const dayRow = `document.getElementById('day-${day}')`;
  await admin.evaluate(
    `[...${dayRow}.querySelectorAll('button')].find(b=>b.textContent.includes('אישור חוסר צעדים וצילום')).click()`,
  );
  await admin.wait(`!!${dayRow}.querySelector('textarea')`, "approval form");
  await admin.fill(`#day-${day} textarea`, "Phone was lost");
  const approved = Date.now();
  await admin.evaluate(
    `${dayRow}.querySelector('form button[type=submit]').click()`,
  );
  const approvedText = "נתונים חסרים — אושר ע״י מנהל";
  await admin.wait(
    `${dayRow}.innerText.includes('${approvedText}')`,
    "admin sees approval",
  );
  await coach.wait(
    `${dayRow}?.innerText.includes('${approvedText}')`,
    "coach sees approval",
    160,
  );
  const coachMs = Date.now() - approved;
  await traineeBrowser.wait(
    `${dayRow}?.innerText.includes('${approvedText}')`,
    "trainee sees approval",
    160,
  );
  const traineeMs = Date.now() - approved;
  assert.equal(await notReloaded(coach), true);
  assert.equal(await notReloaded(traineeBrowser), true);
  pass("admin approval reaches the open coach view", { ms: coachMs });
  pass("admin approval reaches the open trainee view", { ms: traineeMs });
  const steps = (
    await sql(
      `select count(*)::int n from public.daily_steps where trainee_id='${trainee.id}' and date='${day}'`,
    )
  )[0].n;
  assert.equal(steps, 0, "missing steps were fabricated");
  pass("approved day stays without a daily report (nothing fabricated)");

  // 3. Reload, navigation and week changes never reopen it; other days stay open.
  for (const path of [
    `/admin/pilot/${trainee.id}?reportWeek=2026-10-11`,
    `/admin/pilot?reportWeek=${week}`,
    `/admin/pilot/${trainee.id}?reportWeek=${week}`,
  ])
    await admin.go(path);
  await admin.wait(
    `${dayRow}.innerText.includes('${approvedText}')`,
    "approval persists after reload",
  );
  assert.equal(
    await admin.evaluate(
      `[...${dayRow}.querySelectorAll('button')].some(b=>b.textContent.includes('אישור חוסר'))`,
    ),
    false,
  );
  assert.equal(
    await admin.evaluate(
      `[...document.getElementById('day-2026-10-22').querySelectorAll('button')].some(b=>b.textContent.includes('אישור חוסר'))`,
    ),
    true,
  );
  pass(
    "resolution survives reloads/week changes; an independent day stays actionable",
  );

  // 4. Missed events while offline are recovered on reconnect.
  await admin.go(`/admin/pilot/${trainee.id}?reportWeek=${week}`);
  await until(admin, live, "admin live before offline");
  await mark(admin);
  await admin.command("Network.emulateNetworkConditions", {
    offline: true,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  await admin.evaluate("window.dispatchEvent(new Event('offline'))");
  const coachApi = await login(secrets.users.coach.email);
  const offlineSave = await coachApi.rpc("save_daily_report", {
    p_trainee_id: trainee.id,
    p_date: "2026-10-19",
    p_steps: 6100,
    p_strength: false,
    p_aerobic: true,
    p_screenshot_path: null,
    p_expected_revision: null,
  });
  assert.equal(offlineSave.error, null, offlineSave.error?.message);
  await new Promise((r) => setTimeout(r, 4000));
  const whileOffline = await admin.evaluate(
    "document.getElementById('day-2026-10-19').innerText.includes('6,100')",
  );
  await admin.command("Network.emulateNetworkConditions", {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  const back = Date.now();
  await admin.evaluate("window.dispatchEvent(new Event('online'))");
  await admin.wait(
    "document.getElementById('day-2026-10-19').innerText.includes('6,100')",
    "recovered after reconnect",
    240,
  );
  assert.equal(await notReloaded(admin), true);
  pass("change made while the admin was offline appears after reconnect", {
    ms: Date.now() - back,
    shownWhileOffline: whileOffline,
  });

  // 5. Authorization: only admins resolve; topics are private per audience.
  const denied = await coachApi.rpc("resolve_alerts", {
    p_trainee_id: trainee.id,
    p_occurrence_date: "2026-10-22",
    p_alert_types: ["missing_steps"],
    p_reason: "",
  });
  assert.equal(denied.error?.code, "42501");
  const traineeApi = await login(secrets.users.trainee.email);
  const own = await traineeApi.from("alert_resolutions").select("alert_type");
  assert.equal(own.error, null);
  assert.ok(
    own.data.every((r) =>
      ["missing_steps", "missing_screenshot"].includes(r.alert_type),
    ),
  );
  const other = await (
    await login(secrets.users.othertrainee.email)
  )
    .from("alert_resolutions")
    .select("trainee_id")
    .eq("trainee_id", trainee.id);
  assert.equal(other.data.length, 0);
  const otherCoach = await login(secrets.users.othercoach.email);
  const otherRead = await otherCoach
    .from("alert_resolutions")
    .select("trainee_id")
    .eq("trainee_id", trainee.id);
  assert.equal(otherRead.data.length, 0);
  pass("coach cannot resolve; unrelated coach/trainee cannot read resolutions");
  const subscribe = async (client, topic) => {
    await client.realtime.setAuth();
    return new Promise((resolve) => {
      const channel = client
        .channel(topic, { config: { private: true } })
        .subscribe((status) => {
          if (["SUBSCRIBED", "CHANNEL_ERROR", "TIMED_OUT"].includes(status)) {
            resolve(status);
            void client.removeChannel(channel);
          }
        });
    });
  };
  const intruder = await subscribe(otherCoach, "hb:coach:" + coachId);
  const intruderAdmin = await subscribe(traineeApi, "hb:admin");
  const allowed = await subscribe(coachApi, "hb:coach:" + coachId);
  assert.equal(allowed, "SUBSCRIBED");
  assert.notEqual(intruder, "SUBSCRIBED");
  assert.notEqual(intruderAdmin, "SUBSCRIBED");
  pass("Realtime private topics: own topic joins, foreign topics are refused", {
    allowed,
    intruder,
    intruderAdmin,
  });

  // 6. Aggregates agree with the underlying records.
  const adminApi = await login(secrets.users.admin.email);
  const overview = await adminApi.rpc("get_weekly_coaching_overview", {
    p_week_start: week,
    p_filter: "all",
    p_page: 1,
  });
  const facts = await adminApi
    .from("weekly_coaching_compliance")
    .select("call_completed")
    .eq("week_start", week);
  assert.equal(
    overview.data.summary.calls_completed,
    facts.data.filter((f) => f.call_completed).length,
  );
  assert.equal(
    overview.data.trainees.find((t) => t.trainee_id === trainee.id)
      .call_completed,
    true,
  );
  pass(
    "oversight counts equal the compliance facts; the call is completed there too",
  );
  results.consoleErrors = {
    admin: admin.consoleErrors,
    coach: coach.consoleErrors,
    trainee: traineeBrowser.consoleErrors,
  };
  await admin.shot("admin-report-after");
  await coach.shot("coach-report-after");
  await traineeBrowser.shot("trainee-report-after");
} finally {
  writeFileSync(out + "/results.json", JSON.stringify(results, null, 2));
  for (const b of [admin, coach, traineeBrowser]) b.close();
}
console.log("Evidence: " + out);
