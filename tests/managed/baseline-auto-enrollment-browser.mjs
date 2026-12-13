// Managed STAGING only (20261213000100). Synthetic accounts only; run from the
// workspace root (C:/Work/Longevity).
//   --phase=before  (migration NOT applied): a newly created trainee whose
//                   companion saves the baseline through the UI gets the legacy
//                   page with no daily-report option (reproduces the bug).
//   --phase=after   (migration applied): that trainee now has reporting
//                   (backfill); a second new trainee gets it right after the
//                   companion saves the baseline (trigger). Current-day and
//                   retrospective reports, screenshot upload, weekly summary,
//                   admin views and an existing trainee are exercised; the
//                   synthetic trainees are then removed via delete_person.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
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

const phase = process.argv.find((a) => a.startsWith("--phase="))?.slice(8);
assert.ok(["before", "after"].includes(phase), "--phase=before|after");
await assertIdentity();
if (secrets.appURL !== "https://health-buddy-staging.vercel.app")
  throw new Error("Only the isolated staging browser origin is permitted");
const out = resolve(directory, "baseline-auto-enrollment-browser");
mkdirSync(out, { recursive: true });
const stateFile = resolve(out, "state.json");
const u = secrets.users;
const operator = client(secrets.serviceKey);
const checks = [];
const pass = (name) => {
  checks.push(name);
  console.log("PASS " + name);
};
const [dates] = await sql(
  `select public.business_date()::text as today,public.coaching_week_start(public.business_date())::text as week,
   (public.business_date()-5)::text as start,(public.business_date()+85)::text as "end",
   (public.business_date()+10)::text as "futureStart",(public.business_date()+100)::text as "futureEnd",
   array(select d::date::text from generate_series(public.coaching_week_start(public.business_date()-5)::timestamp,(public.business_date()-6)::timestamp,interval '1 day') d) as "preStart",
   (least(public.coaching_week_start(public.business_date()-5)+6,public.business_date())-(public.business_date()-5)+1) as "startWeekRequired",
   public.coaching_week_start(public.business_date()-5)::text as "startWeek",(public.business_date()-3)::text as retro,
   public.coaching_week_start(public.business_date()-3)::text as "retroWeek",
   (select count(*)::int from supabase_migrations.schema_migrations where version='20261213000100') as applied`,
);
assert.equal(dates.applied, phase === "after" ? 1 : 0, "migration state matches phase");

const makeTrainee = async (label) => {
  const email = `managed-enroll-${label}-${randomUUID().slice(0, 8)}@example.test`;
  const created = await operator.auth.admin.createUser({
    email,
    password: secrets.testPassword,
    email_confirm: true,
  });
  assert.equal(created.error, null, created.error?.message);
  const id = created.data.user.id;
  // Same rows invitation acceptance creates: profile, assignment, initial target.
  await sql(
    `begin;insert into public.profiles(id,email,full_name,role) values(${literal(id)},${literal(email)},${literal("מתאמן חדש " + label)},'trainee');
     insert into public.coach_trainees(coach_id,trainee_id) values(${literal(u.coach.id)},${literal(id)});
     insert into public.step_targets(trainee_id,created_by,effective_from,target_steps) values(${literal(id)},${literal(u.coach.id)},public.business_date(),6000);commit;`,
  );
  return { id, email, name: "מתאמן חדש " + label };
};
const enrollment = async (id) =>
  (
    await sql(
      `select starts_on::text s,ends_on::text e,created_by::text by from public.pilot_participants where trainee_id=${literal(id)}`,
    )
  )[0] ?? null;
const row = async (trainee, date) =>
  (
    await sql(
      `select steps,screenshot_path is not null as evidence,created_by_role::text as by from public.daily_steps where trainee_id=${literal(trainee)} and date=${literal(date)}`,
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

const b = await launchEdge({ directory: out, port: 9348, baseURL: secrets.appURL });
const text = () => b.evaluate("document.body.innerText");
const saveBaselineInUI = async (t, start, end) => {
  await b.go(`/coach/trainees/${t.id}`);
  await b.wait("!!document.querySelector('input[name=manualSteps]')", "onboarding");
  await b.wait("document.documentElement.dataset.liveSync==='live'", "hydrated");
  await new Promise((r) => setTimeout(r, 3000));
  await b.wait("!!document.querySelector('input[name=manualSteps]')", "onboarding settled");
  await b.fill("input[name=manualSteps]", "4100");
  await b.fill("input[name=strength]", "1");
  await b.fill("input[name=cardio]", "1");
  await b.fill("input[name=programStart]", start);
  await b.fill("input[name=programEnd]", end);
  await b.clickText("שמירת נתוני הבסיס");
  await b.wait("!document.querySelector('input[name=manualSteps]')", "baseline saved");
  await new Promise((r) => setTimeout(r, 2000));
};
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
const hasReporting = () =>
  b.evaluate(
    "!!document.getElementById('days') && !!document.querySelector('#days button[aria-label^=\"דיווח\"], #days button[aria-label^=\"עריכת\"]')",
  );

try {
  await b.login(u.coach.email, secrets.testPassword);
  await b.viewport(1440);
  if (phase === "before") {
    assert.ok(!existsSync(stateFile), "previous run state exists; run --phase=after or clean up first");
    const t1 = await makeTrainee("A");
    writeFileSync(stateFile, JSON.stringify({ t1 }));
    await saveBaselineInUI(t1, dates.start, dates.end);
    await b.go(`/coach/trainees/${t1.id}`);
    await b.wait("document.readyState==='complete' && !!document.querySelector('main')", "page");
    await new Promise((r) => setTimeout(r, 2000));
    assert.equal(await enrollment(t1.id), null, "not enrolled before the fix");
    assert.equal(await hasReporting(), false, "no daily-report option before the fix");
    await b.shot("before-01-new-trainee-no-reporting");
    pass("REPRODUCED: new trainee with saved baseline shows the legacy page without daily reporting");
  } else {
    // 1. MID-WEEK START: programme starts dates.start (today-5); saving the
    //    baseline in the UI enrolls for exactly the programme dates.
    const t2 = await makeTrainee("B");
    writeFileSync(stateFile, JSON.stringify({ t2 }));
    assert.equal(await enrollment(t2.id), null);
    await saveBaselineInUI(t2, dates.start, dates.end);
    const e2 = await enrollment(t2.id);
    assert.equal(e2?.s, dates.start, "enrolled from the exact programme start");
    assert.equal(e2?.e, dates.end, "enrolled to the exact programme end");
    assert.equal(e2?.by, u.coach.id);
    await b.go(`/coach/trainees/${t2.id}`);
    await b.wait("!!document.getElementById('days')", "weekly report (new)");
    pass("new trainee: saving the baseline in the UI opens daily reporting immediately, no admin step");
    // Days of the start week before the programme are not required and have no report button.
    await b.go(`/coach/trainees/${t2.id}?reportWeek=${dates.startWeek}`);
    await b.wait("!!document.getElementById('days')", "start week");
    const pre = await b.evaluate(
      `JSON.stringify(${JSON.stringify(dates.preStart)}.map(d=>{const r=document.getElementById('day-'+d);return {d,text:r?.innerText??'',button:!!r?.querySelector('button[aria-label^="דיווח"]')}}))`,
    );
    for (const day of JSON.parse(pre)) {
      assert.ok(day.text.includes("לא נדרש"), "pre-start day marked not required: " + day.d);
      assert.equal(day.button, false, "no report button before the programme: " + day.d);
    }
    assert.ok(
      (await text()).includes(`/${dates.startWeekRequired} ימים`) ||
        (await text()).includes(`0/${dates.startWeekRequired}`),
      "start-week denominator counts programme days only",
    );
    await b.shot("after-01-midweek-start-week");
    pass(`mid-week start: ${dates.preStart.join(", ")} not required; week requires ${dates.startWeekRequired} days`);

    // 2. FUTURE START: the weekly page opens with no obligations (no legacy page).
    const t3 = await makeTrainee("C");
    writeFileSync(stateFile, JSON.stringify({ t2, t3 }));
    await saveBaselineInUI(t3, dates.futureStart, dates.futureEnd);
    const e3 = await enrollment(t3.id);
    assert.equal(e3?.s, dates.futureStart);
    await b.go(`/coach/trainees/${t3.id}`);
    await b.wait("!!document.getElementById('days')", "future-start weekly report");
    assert.equal(
      await b.evaluate("!!document.querySelector('#days button[aria-label^=\"דיווח\"]')"),
      false,
      "nothing reportable before a future start",
    );
    await b.shot("after-02-future-start");
    pass(`future start (${dates.futureStart}): weekly page, no report option and no obligations yet`);

    // 3. Current-day report (the default week is the previous reporting week
    // on a Sunday, so open the current week explicitly).
    await b.go(`/coach/trainees/${t2.id}?reportWeek=${dates.week}`);
    await b.wait("!!document.getElementById('days')", "current week");
    await reportDay(dates.today, 7100);
    const today = await waitRow(t2.id, dates.today, (r) => r.steps === 7100);
    assert.equal(today.by, "coach");
    pass(`companion reports today (${dates.today}) through the UI; attributed to the companion`);

    // 4. Retrospective report and screenshot upload.
    await b.go(`/coach/trainees/${t2.id}?reportWeek=${dates.retroWeek}`);
    await b.wait("!!document.getElementById('days')", "previous week");
    await reportDay(dates.retro, 6400);
    const retro = await waitRow(t2.id, dates.retro, (r) => r.steps === 6400);
    assert.equal(retro.by, "coach");
    pass(`companion reports a past day (${dates.retro}) through the UI`);
    await b.go(`/coach/trainees/${t2.id}?reportWeek=${dates.retroWeek}`);
    await b.wait(
      "[...document.querySelectorAll('button')].some(x=>x.textContent.includes('העלאת צילומי מסך'))",
      "upload button",
    );
    // The header button only works once React has hydrated: retry the click.
    for (let i = 0; i < 20; i++) {
      if (await b.evaluate("!!document.getElementById('bulk-evidence-input')")) break;
      await b.evaluate(
        "[...document.querySelectorAll('button')].find(x=>x.textContent.includes('העלאת צילומי מסך'))?.click()",
      );
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!(await b.evaluate("!!document.getElementById('bulk-evidence-input')")))
      console.log("console errors: " + JSON.stringify(b.consoleErrors));
    await b.wait("!!document.getElementById('bulk-evidence-input')", "upload panel");
    await b.setFiles("#bulk-evidence-input", [resolve(directory, "evidence.png")]);
    await b.wait("document.querySelectorAll('#evidence ol select').length===1", "thumbnail");
    await b.fill("#evidence ol select", dates.retro);
    await b.evaluate(
      "[...document.querySelectorAll('#evidence button')].find(x=>x.textContent.includes('שמירת'))?.click()",
    );
    const shot = await waitRow(t2.id, dates.retro, (r) => r.evidence);
    assert.equal(shot.steps, 6400, "report kept when the screenshot attaches");
    await b.shot("after-03-retro-report-and-screenshot");
    pass("companion uploads a screenshot for the past day; it attaches to that report");

    // 5. Weekly summary computed from the daily reports.
    const companionApi = await login(u.coach.email);
    const statuses = await companionApi.rpc("get_weekly_report_statuses", { p_week_start: dates.retroWeek });
    assert.equal(statuses.error, null, JSON.stringify(statuses.error));
    const mine = statuses.data.trainees.find((x) => x.trainee_id === t2.id);
    assert.ok(mine, "trainee listed in the weekly statuses");
    const day = mine.days.find((d) => d.date === dates.retro);
    assert.equal(day?.steps, 6400);
    assert.equal(day?.evidence, true);
    await b.go(`/coach/trainees/${t2.id}?reportWeek=${dates.retroWeek}`);
    await b.wait("!!document.getElementById('days')", "week");
    assert.ok((await text()).includes("6,400"), "weekly page shows the reported steps");
    pass("weekly summary reflects the daily report and its screenshot");

    // 6. Existing trainee still works.
    await b.go(`/coach/trainees/${u.browsertrainee.id}`);
    await b.wait("!!document.getElementById('days')", "existing trainee");
    assert.equal(await hasReporting(), true);
    pass("existing trainee: daily reporting unchanged");

    // 7. Admin visibility.
    await b.login(u.admin.email, secrets.testPassword);
    await b.go(`/admin/pilot?reportWeek=${dates.retroWeek}`);
    await b.wait(`document.body.innerText.includes(${JSON.stringify(t2.name)})`, "admin overview");
    await b.shot("after-04-admin-overview");
    await b.go(`/admin/coaches/${u.coach.id}/trainees/${t2.id}?reportWeek=${dates.retroWeek}`);
    await b.wait("!!document.getElementById('days')", "admin trainee week");
    assert.ok((await text()).includes("6,400"));
    pass("admin sees the new trainee in the weekly overview and the reported day");
    const errors = b.consoleErrors.filter((e) => !/favicon|404|428/.test(e));
    assert.deepEqual(errors, []);
    pass("no browser console errors");
  }
} catch (error) {
  await b.shot(`${phase}-99-failure`).catch(() => {});
  throw error;
} finally {
  b.close();
}

if (phase === "after") {
  // Cleanup through the application's own delete path (admin RPC), then the
  // returned Storage files and the Auth accounts.
  // Every synthetic trainee this script ever created (also from interrupted runs).
  const created = await sql(
    `select id::text from public.profiles where email like 'managed-enroll-%@example.test' and role='trainee'`,
  );
  const adminApi = await login(u.admin.email);
  for (const t of created) {
    const removed = await adminApi.rpc("delete_person", { p_person_id: t.id });
    assert.equal(removed.error, null, JSON.stringify(removed.error));
    for (const f of removed.data.files ?? [])
      assert.equal((await operator.storage.from(f.bucket).remove([f.name])).error, null);
    assert.equal((await operator.auth.admin.deleteUser(t.id)).error, null);
  }
  const [left] = await sql(
    `select count(*)::int n from public.profiles where email like 'managed-enroll-%@example.test'`,
  );
  assert.equal(left.n, 0);
  writeFileSync(stateFile + ".done", new Date().toISOString());
  const { unlinkSync } = await import("node:fs");
  unlinkSync(stateFile);
  pass("synthetic trainees, reports, screenshots and accounts removed");
}
writeFileSync(
  resolve(directory, `baseline-auto-enrollment-browser-${phase}.json`),
  JSON.stringify({ at: new Date().toISOString(), app: secrets.appURL, phase, dates, checks }, null, 2),
);
