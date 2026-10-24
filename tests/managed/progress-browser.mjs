// Managed STAGING only. Weekly progress + admin calendar weeks in headless Edge
// against the deployed staging app, real hosted Auth/PostgREST/RLS and synthetic
// example.test accounts. Writes only through existing authorized RPCs.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { launchEdge } from "../isolated/cdp.mjs";
import { buildWeeklyProgress } from "../../src/lib/progress/model.ts";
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
const out = resolve(directory, "progress-browser");
mkdirSync(out, { recursive: true });
const checks = [];
const pass = (name) => {
  checks.push(name);
  console.log("PASS " + name);
};
const trainee = secrets.users.trainee;
const coachApi = await login(secrets.users.coach.email);

// Baseline through the existing student-companion workflow (synthetic values).
const [existing] = await sql(
  `select count(*)::int as n from public.activity_baselines where trainee_id=${literal(trainee.id)}`,
);
if (existing.n === 0) {
  const r = await coachApi.rpc("create_activity_baseline", {
    p_trainee_id: trainee.id,
    p_program_start: "2026-10-04",
    p_program_end: "2026-12-31",
    p_manual_steps: 4300,
    p_strength: 1,
    p_cardio: 0,
  });
  assert.equal(r.error, null, JSON.stringify(r.error));
}
const expected = async () => {
  const [state] = await sql(
    `select public.business_date()::text as today,
      (select coalesce(jsonb_agg(to_jsonb(w) order by week_start),'[]') from (select week_start::text,average_daily_steps::float8 as average_daily_steps,step_days::int,strength_days::int,cardio_days::int,strength_sessions::int,cardio_sessions::int from public.weekly_activity where trainee_id=${literal(trainee.id)}) w) as rows,
      (select to_jsonb(b) from (select baseline_average_daily_steps::float8 as baseline_average_daily_steps,baseline_strength_sessions_per_week::float8 as baseline_strength_sessions_per_week,baseline_cardio_sessions_per_week::float8 as baseline_cardio_sessions_per_week,program_start::text,program_end::text from public.activity_baselines where trainee_id=${literal(trainee.id)}) b) as baseline,
      (select starts_on::text from public.pilot_participants where trainee_id=${literal(trainee.id)}) as enrolled`,
  );
  return buildWeeklyProgress({
    rows: state.rows,
    baseline: state.baseline,
    enrolledOn: state.enrolled,
    today: state.today,
  });
};
const fmt = (key, v) =>
  v === null
    ? "אין עדיין מספיק נתונים"
    : new Intl.NumberFormat("he-IL", {
        maximumFractionDigits: key === "steps" ? 0 : 1,
      }).format(v);
const wantCards = (p) =>
  ["steps", "strength", "aerobic"].map((k) => fmt(k, p.summaries[k].current));

const b = await launchEdge({
  directory: out,
  port: 9344,
  baseURL: secrets.appURL,
});
try {
  const cards = () =>
    b.evaluate(
      "[...document.querySelectorAll('section[aria-labelledby=weekly-progress-title] dd.text-3xl')].map(e=>e.textContent)",
    );
  const ready =
    "!!document.getElementById('weekly-progress-title') && document.querySelectorAll('figure[aria-labelledby^=progress-chart]').length===1";
  const want = await expected();

  await b.login(trainee.email, secrets.testPassword);
  await b.viewport(1440);
  // Progress lives on its own page; the report page only links to it.
  await b.go("/app");
  await b.wait(
    "!!document.querySelector('main a[href=\"/app/progress\"]')",
    "progress link",
  );
  assert.equal(
    await b.evaluate("!!document.getElementById('weekly-progress-title')"),
    false,
  );
  assert.equal(
    await b.evaluate("!!document.getElementById('evidence')"),
    false,
  );
  await b.go("/app/progress");
  await b.wait(ready, "trainee progress");
  const traineeCards = await cards();
  assert.deepEqual(traineeCards, wantCards(want));
  const text = await b.evaluate("document.body.innerText");
  for (const t of ["ההתקדמות שלי", "בתחילת התוכנית", "4,300", "השבוע"])
    assert.ok(text.includes(t), "trainee page shows " + t);
  assert.ok(!text.includes("מאמן"));
  pass(
    "trainee: cards equal the shared calculation over hosted weekly_activity",
  );
  await b.evaluate(
    "document.getElementById('weekly-progress-title').scrollIntoView()",
  );
  await b.shot("01-staging-trainee-progress-desktop");
  await b.viewport(390);
  await b.shot("02-staging-trainee-progress-mobile");
  const o = await b.overflow();
  assert.ok(o.scroll <= o.width + 1 && o.bad.length === 0, JSON.stringify(o));
  await b.viewport(1440);
  pass("trainee mobile layout without horizontal overflow");

  await b.login(secrets.users.coach.email, secrets.testPassword);
  await b.go(`/coach/trainees/${trainee.id}/progress`);
  await b.wait(ready, "companion progress");
  assert.deepEqual(await cards(), traineeCards);
  await b.evaluate(
    "document.getElementById('weekly-progress-title').scrollIntoView()",
  );
  await b.shot("03-staging-companion-progress");
  pass("assigned student companion sees identical values");

  // Retrospective correction of a completed-week day through the existing RPC,
  // then restored to its original value (both kept in revision history).
  const [day] = await sql(
    `select date::text,steps,strength_workout_completed as s,cardio_workout_completed as a,revision from public.daily_steps where trainee_id=${literal(trainee.id)} and date='2026-10-05'`,
  );
  const save = (steps, revision) =>
    coachApi.rpc("save_daily_report", {
      p_trainee_id: trainee.id,
      p_date: day.date,
      p_steps: steps,
      p_strength: day.s,
      p_aerobic: day.a,
      p_screenshot_path: null,
      p_expected_revision: revision,
    });
  const edited = await save(day.steps + 7000, day.revision);
  assert.equal(edited.error, null, JSON.stringify(edited.error));
  const afterEdit = await expected();
  assert.notDeepEqual(wantCards(afterEdit), wantCards(want));
  await b.go(`/coach/trainees/${trainee.id}/progress`);
  await b.wait(ready, "companion after edit");
  assert.deepEqual(await cards(), wantCards(afterEdit));
  const [now] = await sql(
    `select revision from public.daily_steps where trainee_id=${literal(trainee.id)} and date='2026-10-05'`,
  );
  assert.equal((await save(day.steps, now.revision)).error, null);
  assert.deepEqual(wantCards(await expected()), wantCards(want));
  pass("historical edit updates its week on the deployed app; value restored");

  await b.login(secrets.users.othercoach.email, secrets.testPassword);
  await b.go(`/coach/trainees/${trainee.id}/progress`).catch(() => {});
  await b.wait(
    "document.readyState==='complete' && !document.getElementById('weekly-progress-title')",
    "unassigned companion",
  );
  pass("unassigned student companion cannot open the progress");

  await b.login(secrets.users.admin.email, secrets.testPassword);
  await b.go(`/admin/pilot/${trainee.id}/progress`);
  await b.wait(ready, "admin progress");
  assert.deepEqual(await cards(), traineeCards);
  pass("admin sees identical values");

  await b.go("/admin");
  await b.wait(
    "document.body.innerText.includes('פעילות התוכנית')",
    "admin dashboard",
  );
  const adminText = await b.evaluate("document.body.innerText");
  assert.ok(!/30 ימים|\b7 ימים\b/.test(adminText));
  const adminApi = await login(secrets.users.admin.email);
  const [w] = await sql(
    "select (public.coaching_week_start(public.business_date())-7)::text as last, (public.coaching_week_start(public.business_date())-14)::text as prev",
  );
  const kpi = async (week) => {
    const r = await adminApi.rpc("get_admin_week_analytics", {
      p_week_start: week,
    });
    assert.equal(r.error, null);
    return r.data.summary;
  };
  const shown = () =>
    b.evaluate(
      "Object.fromEntries([...document.querySelectorAll('section[aria-labelledby=program-activity] dl > div')].map(d=>[d.querySelector('dt').textContent,d.querySelector('dd').textContent]))",
    );
  const pct = (v) => (v === null ? "—" : `${Math.round(v)}%`);
  const check = async (week) => {
    const s = await kpi(week),
      ui = await shown();
    assert.equal(ui["מתאמנים"], String(s.trainee_count));
    assert.equal(ui["סטודנטים מלווים"], String(s.coach_count));
    assert.equal(ui["מתאמנים פעילים"], String(s.active_trainee_count));
    assert.equal(ui["אחוז דיווח"], pct(s.reporting_rate));
    assert.equal(ui["אחוז עמידה ביעד"], pct(s.target_attainment_rate));
    assert.equal(ui["ממוצע השלמת יעד"], pct(s.average_completion));
  };
  await check(w.last);
  pass("admin defaults to the last completed week; all six KPIs equal the RPC");
  await b.shot("04-staging-admin-week-desktop");
  await b.viewport(390);
  await b.shot("05-staging-admin-week-mobile");
  const o2 = await b.overflow();
  assert.ok(
    o2.scroll <= o2.width + 1 && o2.bad.length === 0,
    JSON.stringify(o2),
  );
  await b.viewport(1440);
  await b.click("a[aria-label='שבוע קודם']");
  await b.wait(`location.search.includes('week=${w.prev}')`, "previous week");
  await b.wait(
    "document.querySelectorAll('section[aria-labelledby=program-activity] dl > div').length===6",
    "kpis",
  );
  await check(w.prev);
  await b.clickText("השבוע הנוכחי", "a");
  await b.wait(
    "document.body.innerText.includes('שבוע נוכחי · עדיין לא הסתיים')",
    "current week",
  );
  pass(
    "admin week navigation (previous, current marked incomplete) matches the RPC",
  );
  assert.deepEqual(
    b.consoleErrors.filter((e) => !/favicon|404/.test(e)),
    [],
  );
  pass("no browser console errors");
  writeFileSync(
    resolve(directory, "progress-browser-results.json"),
    JSON.stringify(
      {
        at: new Date().toISOString(),
        app: secrets.appURL,
        boundary:
          "Managed staging: hosted Supabase Auth/PostgREST/RLS, deployed Vercel app, headless Edge",
        checks,
      },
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
