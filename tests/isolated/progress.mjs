// LOCAL ONLY. Weekly progress ("ההתקדמות שלי") and the admin calendar-week
// dashboard end-to-end: fresh PostgreSQL database (real migrations + RLS),
// simulated local Auth gateway, the built Next.js app and headless Edge.
// Synthetic example.test accounts only. Prerequisites: npm run build.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { asUser, createDatabase, literal, sql, sqlFile } from "./database.mjs";
import { startGateway } from "./gateway.mjs";
import { launchEdge } from "./cdp.mjs";
import { buildWeeklyProgress } from "../../src/lib/progress/model.ts";

const database = "healthbuddy_integration_" + randomBytes(8).toString("hex");
const directory = resolve(".local-postgres/weekly-progress", database);
mkdirSync(directory, { recursive: true });
const results = [];
const pass = (name) => {
  results.push(name);
  console.log("PASS " + name);
};
const isolated = readFileSync(".env.local", "utf8");
assert.match(isolated, /NEXT_PUBLIC_SUPABASE_URL=http:\/\/127\.0\.0\.1:54321/);
assert.doesNotMatch(isolated, /jvfevkatchjmajrioxod/);

createDatabase(database);
sqlFile(database, "supabase/tests/postgres_harness.sql");
for (const file of readdirSync("supabase/migrations")
  .filter((f) => f.endsWith(".sql"))
  .sort())
  sqlFile(database, "supabase/migrations/" + file);
sqlFile(database, "tests/isolated/fixture.sql");
const id = (n) => "f1000000-0000-4000-8000-00000000000" + n;
const trainee = id(5);
const dates = JSON.parse(
  sql(
    database,
    "select jsonb_build_object('today',public.business_date(),'current',public.coaching_week_start(public.business_date()))",
  ),
);
const add = (date, n) =>
  new Date(new Date(date + "T12:00:00Z").getTime() + n * 86400000)
    .toISOString()
    .slice(0, 10);
const { today, current } = dates;
const programStart = add(current, -56); // eight completed weeks + this week
sql(
  database,
  `begin;
  update public.profiles set full_name=case right(id::text,1) when '1' then 'מנהלת המערכת' when '2' then 'אורית לוי' when '3' then 'סטודנט אחר' when '5' then 'דניאל לוי-אברהמוב' else full_name end where id::text like 'f1000000%';
  commit;`,
);
// Pre-pilot history (legacy daily rows, before enrolment): rising steps, one
// week with no reports at all, one partially reported week, explicit zeros.
const history = [
  [0, 4000, 7, [1], []],
  [1, 4500, 7, [1], [3]],
  [2, null],
  [3, 5000, 4, [1, 3], []],
  [4, 5600, 7, [1, 3], [5]],
  [5, 0, 7, [], []],
];
const rows = [];
for (const [w, steps, days, strength, aerobic] of history) {
  if (steps === null) continue;
  for (let d = 0; d < days; d++)
    rows.push(
      `(${literal(trainee)},${literal(add(programStart, w * 7 + d))},${steps + d * 10},${strength.includes(d)},${aerobic.includes(d)})`,
    );
}
sql(
  database,
  `insert into public.daily_steps(trainee_id,date,steps,strength_workout_completed,cardio_workout_completed) values ${rows.join(",")}`,
);
const gateway = await startGateway(database, directory, null);
const client = async (n) => {
  const c = createClient(
    "http://127.0.0.1:54321",
    "sb_publishable_isolated_local_test_only",
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const r = await c.auth.signInWithPassword({
    email: `isolated-${n}@example.test`,
    password: gateway.password,
  });
  assert.equal(r.error, null);
  return c;
};
let app, edge;
try {
  const coachApi = await client(2);
  // Baseline through the existing authorized workflow; aerobic baseline is zero.
  // (Called as the assigned student companion inside PostgreSQL with RLS.)
  sql(
    database,
    `begin;set local role authenticated;set local "request.jwt.claim.sub"=${literal(id(2))};
    select public.create_activity_baseline(${literal(trainee)},${literal(programStart)},${literal(add(current, 90))},4300,1,0);commit;`,
  );
  // Pilot weeks through the real reporting RPC (no screenshots: drafts).
  const save = (date, steps, strength, aerobic, revision = null) =>
    coachApi.rpc("save_daily_report", {
      p_trainee_id: trainee,
      p_date: date,
      p_steps: steps,
      p_strength: strength,
      p_aerobic: aerobic,
      p_screenshot_path: null,
      p_expected_revision: revision,
    });
  for (const [start, days, base] of [
    [add(current, -14), 7, 6000],
    [add(current, -7), 6, 6400],
  ])
    for (let d = 0; d < days; d++) {
      const r = await save(add(start, d), base + d * 100, d % 3 === 0, d === 2);
      assert.equal(r.error, null, JSON.stringify(r.error));
    }
  for (let d = 0; add(current, d) <= today; d++)
    assert.equal((await save(add(current, d), 7000, false, true)).error, null);
  pass("seeded legacy history, baseline and pilot weeks through real RPCs");

  const expected = () => {
    const weeks = JSON.parse(
      sql(
        database,
        `select coalesce(jsonb_agg(to_jsonb(w) order by week_start),'[]') from (select week_start,average_daily_steps::float8 as average_daily_steps,step_days,strength_days,cardio_days,strength_sessions,cardio_sessions from public.weekly_activity where trainee_id=${literal(trainee)}) w`,
      ),
    );
    return buildWeeklyProgress({
      rows: weeks,
      baseline: {
        baseline_average_daily_steps: 4300,
        baseline_strength_sessions_per_week: 1,
        baseline_cardio_sessions_per_week: 0,
        program_start: programStart,
        program_end: add(current, 90),
      },
      enrolledOn: add(current, -14),
      today,
    });
  };
  const fmt = (key, v) =>
    new Intl.NumberFormat("he-IL", {
      maximumFractionDigits: key === "steps" ? 0 : 1,
    }).format(v);

  app = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "-p",
      "3115",
      "-H",
      "127.0.0.1",
    ],
    { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  let log = "";
  app.stdout.on("data", (b) => (log += b));
  app.stderr.on("data", (b) => (log += b));
  for (let n = 0; n < 60; n++) {
    try {
      if ((await fetch("http://localhost:3115/login")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
    if (n === 59) throw new Error("Local app failed to start: " + log);
  }
  const b = (edge = await launchEdge({
    directory,
    port: 9343,
    baseURL: "http://localhost:3115",
  }));
  const widths = [320, 375, 390, 768, 1024, 1440];
  const layout = async (name) => {
    for (const w of widths) {
      await b.viewport(w);
      await new Promise((r) => setTimeout(r, 150));
      const o = await b.overflow();
      assert.ok(
        o.scroll <= o.width + 1 && o.bad.length === 0,
        `${name} overflow at ${w}: ${JSON.stringify(o)}`,
      );
    }
    await b.viewport(1440);
  };
  const cards = () =>
    b.evaluate(
      "[...document.querySelectorAll('section[aria-labelledby=weekly-progress-title] dd.text-3xl')].map(e=>e.textContent)",
    );
  const progressReady =
    "!!document.getElementById('weekly-progress-title') && document.querySelectorAll('figure[aria-labelledby^=progress-chart]').length===1";

  // 1. Trainee
  await b.login("isolated-5@example.test", gateway.password);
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
  await b.wait(progressReady, "trainee progress");
  const want = expected();
  const wanted = ["steps", "strength", "aerobic"].map((k) =>
    want.summaries[k].current === null
      ? "אין עדיין מספיק נתונים"
      : fmt(k, want.summaries[k].current),
  );
  const traineeCards = await cards();
  assert.deepEqual(traineeCards, wanted, "trainee cards match the model");
  const text = await b.evaluate("document.body.innerText");
  for (const t of [
    "ההתקדמות שלי",
    "בתחילת התוכנית",
    "4,300",
    "כיום",
    "ממוצע צעדים יומי בכל שבוע",
    "הקו המקווקו מראה את תחילת התוכנית",
    "השבוע",
  ])
    assert.ok(text.includes(t), "trainee page shows " + t);
  assert.ok(
    /עוד .* בשבוע/.test(text),
    "zero aerobic baseline shows an absolute change",
  );
  assert.ok(!text.includes("מאמן"), "no coach terminology");
  assert.equal(
    await b.evaluate(
      "document.querySelectorAll('.progress-bar-partial').length",
    ),
    1,
    "current week striped in the single steps chart",
  );
  pass(
    "trainee sees the three summary cards and the weekly steps chart with values from the database",
  );
  await b.evaluate(
    "document.getElementById('weekly-progress-title').scrollIntoView()",
  );
  await b.shot("01-trainee-progress-desktop");
  await b.viewport(390);
  await b.shot("02-trainee-progress-mobile");
  await b.viewport(1440);
  await b.clickText("שבועות קודמים");
  await b.wait(
    "document.body.innerText.includes('אין\\nדיווח')||document.body.innerText.includes('אין דיווח')",
    "older weeks",
  );
  const older = await b.evaluate("document.body.innerText");
  assert.ok(older.includes("אין"), "missing week shown as no report");
  await b.shot("03-trainee-older-weeks");
  await b.clickText("חזרה לשבועות האחרונים", "button");
  pass(
    "trainee browses older weeks; the unreported week is 'אין דיווח', not zero",
  );
  await layout("trainee /app");
  pass("trainee page has no horizontal overflow from 320 to 1440px");

  // 2. Student companion (assigned) and the same numbers
  await b.login("isolated-2@example.test", gateway.password);
  await b.go(`/coach/trainees/${trainee}/progress`);
  await b.wait(progressReady, "coach progress");
  assert.deepEqual(await cards(), traineeCards, "coach sees identical values");
  assert.ok(
    (await b.evaluate("document.body.innerText")).includes("איך מחושב?"),
  );
  await b.evaluate(
    "document.getElementById('weekly-progress-title').scrollIntoView()",
  );
  await b.shot("04-companion-progress");
  pass("assigned student companion sees identical progress values");

  // 3. Retrospective edit of a past day changes its own week everywhere
  const day = add(current, -14);
  const revision = Number(
    sql(
      database,
      `select revision from public.daily_steps where trainee_id=${literal(trainee)} and date=${literal(day)}`,
    ),
  );
  assert.equal((await save(day, 20000, true, true, revision)).error, null);
  const after = expected();
  assert.notEqual(after.summaries.steps.current, want.summaries.steps.current);
  await b.go(`/coach/trainees/${trainee}/progress`);
  await b.wait(progressReady, "coach progress after edit");
  assert.equal((await cards())[0], fmt("steps", after.summaries.steps.current));
  pass(
    "editing a historical day updates that week's aggregate and the summary",
  );

  // 4. Unassigned student companion
  await b.login("isolated-3@example.test", gateway.password);
  await b.go(`/coach/trainees/${trainee}/progress`).catch(() => {});
  await b.wait(
    "document.readyState==='complete' && !document.getElementById('weekly-progress-title')",
    "unassigned",
  );
  pass("unassigned student companion cannot open the trainee's progress");

  // 5. Admin: trainee progress and calendar-week dashboard
  await b.login("isolated-1@example.test", gateway.password);
  await b.go(`/admin/pilot/${trainee}/progress`);
  await b.wait(progressReady, "admin progress");
  assert.equal((await cards())[0], fmt("steps", after.summaries.steps.current));
  pass("admin sees the same trainee progress");
  await b.go("/admin");
  await b.wait(
    "document.body.innerText.includes('פעילות התוכנית')",
    "admin dashboard",
  );
  const adminText = await b.evaluate("document.body.innerText");
  assert.ok(!/\b7 ימים\b|30 ימים/.test(adminText), "7/30-day filter removed");
  for (const t of [
    "מתאמנים",
    "סטודנטים מלווים",
    "מתאמנים פעילים",
    "אחוז דיווח",
    "אחוז עמידה ביעד",
    "ממוצע השלמת יעד",
    "סה״כ כיום",
  ])
    assert.ok(adminText.includes(t), "admin KPI " + t);
  const kpi = (week) =>
    asUser(
      database,
      id(1),
      `select public.get_admin_week_analytics(${literal(week)})->'summary'`,
    );
  const last = add(current, -7);
  const dbLast = kpi(last);
  const shown = await b.evaluate(
    "Object.fromEntries([...document.querySelectorAll('section[aria-labelledby=program-activity] dl > div')].map(d=>[d.querySelector('dt').textContent,d.querySelector('dd').textContent]))",
  );
  const pct = (v) => (v === null ? "—" : `${Math.round(v)}%`);
  assert.equal(shown["אחוז דיווח"], pct(dbLast.reporting_rate));
  assert.equal(shown["מתאמנים פעילים"], String(dbLast.active_trainee_count));
  assert.equal(shown["אחוז עמידה ביעד"], pct(dbLast.target_attainment_rate));
  pass("admin defaults to the latest completed week; KPIs match the database");
  await b.shot("05-admin-week-desktop");
  await b.viewport(390);
  await b.shot("06-admin-week-mobile");
  await b.viewport(1440);
  await b.click("a[aria-label='שבוע קודם']");
  await b.wait(
    `location.search.includes('week=${add(current, -14)}')`,
    "previous week",
  );
  const dbPrev = kpi(add(current, -14));
  const shownPrev = await b.evaluate(
    "document.querySelector('section[aria-labelledby=program-activity]').innerText",
  );
  assert.ok(shownPrev.includes(pct(dbPrev.reporting_rate)));
  await b.go(`/admin?week=${add(current, -70)}`);
  await b.wait(
    "document.body.innerText.includes('פעילות התוכנית')",
    "older admin week",
  );
  await b.go(`/admin?week=${current}`);
  await b.wait(
    "document.body.innerText.includes('שבוע נוכחי · עדיין לא הסתיים')",
    "current week marked incomplete",
  );
  await b.shot("07-admin-current-week");
  pass(
    "admin navigates previous/older/current weeks; the current week is marked incomplete",
  );
  await layout("admin /admin");
  pass("admin dashboard has no horizontal overflow from 320 to 1440px");

  assert.deepEqual(
    b.consoleErrors.filter((e) => !/favicon|404/.test(e)),
    [],
    "no browser console errors",
  );
  pass("no client-side exceptions or console errors");
  writeFileSync(
    resolve(directory, "results.json"),
    JSON.stringify(
      {
        database,
        boundary:
          "Real PostgreSQL RLS; simulated local Auth HTTP; real Next.js build and headless Edge",
        passed: results,
        timestamp: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  console.log("Evidence: " + directory);
} catch (error) {
  await edge?.shot("99-failure").catch(() => {});
  throw error;
} finally {
  edge?.close();
  app?.kill();
  await gateway.close();
}
