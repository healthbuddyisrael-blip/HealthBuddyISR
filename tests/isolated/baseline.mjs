// LOCAL ONLY. Mandatory trainee baseline + admin calendar weeks, end-to-end:
// fresh PostgreSQL (real migrations + RLS), simulated local Auth/Storage
// gateway, the built Next.js app and headless Edge. Synthetic accounts only.
// Prerequisite: npm run build.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { asUser, createDatabase, literal, sql, sqlFile } from "./database.mjs";
import { startGateway } from "./gateway.mjs";
import { launchEdge } from "./cdp.mjs";

const database = "healthbuddy_integration_" + randomBytes(8).toString("hex");
const directory = resolve(".local-postgres/baseline-onboarding", database);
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
// Fixture: companion 2 → trainees 4 and 5; companion 3 → trainee 6; all enrolled.
sqlFile(database, "tests/isolated/fixture.sql");
const id = (n) => "f1000000-0000-4000-8000-00000000000" + n;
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
const last = add(current, -7),
  prev = add(current, -14);
sql(
  database,
  `begin;
  update public.profiles set full_name=case right(id::text,1) when '1' then 'מנהלת המערכת' when '2' then 'אורית לוי' when '3' then 'סטודנט אחר' when '4' then 'נועה כהן' when '5' then 'דניאל לוי-אברהמוב' else full_name end where id::text like 'f1000000%';
  commit;`,
);
// Existing participant data recorded before the prerequisite (legacy rows).
sql(
  database,
  `insert into public.daily_steps(trainee_id,date,steps,strength_workout_completed,cardio_workout_completed)
   select ${literal(id(5))},d::date,4000+extract(dow from d)::int*100,extract(dow from d)=1,extract(dow from d)=3
   from generate_series(${literal(prev)}::date,${literal(add(prev, 6))}::date,interval '1 day') d`,
);
const fingerprint = () =>
  sql(
    database,
    `select md5(string_agg(t::text,'|' order by t.date)) from public.daily_steps t where trainee_id=${literal(id(5))} and date<${literal(last)}`,
  );
const before = fingerprint();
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
  // Trainee 4 completed onboarding through the normal RPC; trainee 5 has not.
  assert.equal(
    (
      await coachApi.rpc("create_activity_baseline", {
        p_trainee_id: id(4),
        p_program_start: prev,
        p_program_end: add(prev, 90),
        p_manual_steps: 5000,
        p_strength: 1,
        p_cardio: 2,
      })
    ).error,
    null,
  );
  // Direct backend attempts for trainee 5 are refused (HTTP 428 / RLS).
  const refused = [];
  const daily = await coachApi.rpc("save_daily_report", {
    p_trainee_id: id(5),
    p_date: last,
    p_steps: 6000,
    p_strength: true,
    p_aerobic: false,
    p_screenshot_path: null,
    p_expected_revision: null,
  });
  refused.push(["daily report", daily.error?.code]);
  const retro = await coachApi.rpc("save_daily_report", {
    p_trainee_id: id(5),
    p_date: add(prev, 2),
    p_steps: 1,
    p_strength: false,
    p_aerobic: false,
    p_screenshot_path: null,
    p_expected_revision: Number(
      sql(
        database,
        `select revision from public.daily_steps where trainee_id=${literal(id(5))} and date=${literal(add(prev, 2))}`,
      ) || 0,
    ),
  });
  refused.push(["retrospective edit", retro.error?.code]);
  const target = await coachApi.rpc("set_today_step_target", {
    p_trainee_id: id(5),
    p_target_steps: 9000,
  });
  refused.push(["target", target.error?.code]);
  const conversation = await coachApi.rpc("save_weekly_conversation", {
    p_trainee_id: id(5),
    p_reporting_week: last,
    p_status: "not_held",
    p_call_date: null,
    p_method: null,
    p_duration: null,
    p_what_worked: null,
    p_difficulties: null,
    p_next_week_goal: null,
    p_medical_issue: null,
    p_note: "",
    p_not_held_reason: "test",
    p_expected_revision: null,
  });
  refused.push(["conversation", conversation.error?.code]);
  const upload = await coachApi.storage
    .from("trainee-daily-evidence")
    .upload(
      `${id(5)}/${last}/${randomUUID()}.png`,
      Buffer.from([137, 80, 78, 71]),
      {
        contentType: "image/png",
      },
    );
  refused.push(["evidence upload", upload.error ? "refused" : "accepted"]);
  assert.deepEqual(refused, [
    ["daily report", "PT428"],
    ["retrospective edit", "PT428"],
    ["target", "PT428"],
    ["conversation", "PT428"],
    ["evidence upload", "refused"],
  ]);
  assert.equal(fingerprint(), before, "refused writes changed nothing");
  pass(
    "direct API writes for a trainee without baseline are refused (daily, retrospective, target, conversation, evidence)",
  );
  // The other assigned trainee is unaffected.
  assert.equal(
    (
      await coachApi.rpc("save_daily_report", {
        p_trainee_id: id(4),
        p_date: last,
        p_steps: 6100,
        p_strength: false,
        p_aerobic: true,
        p_screenshot_path: null,
        p_expected_revision: null,
      })
    ).error,
    null,
  );
  pass("the companion's other trainee (baseline complete) is unaffected");
  const traineeApi = await client(5);
  const self = await traineeApi.rpc("save_daily_report", {
    p_trainee_id: id(5),
    p_date: last,
    p_steps: 3000,
    p_strength: false,
    p_aerobic: false,
    p_screenshot_path: null,
    p_expected_revision: null,
  });
  assert.equal(self.error?.code, "PT428", "trainee self-report refused");
  const selfBaseline = await traineeApi.rpc("create_activity_baseline", {
    p_trainee_id: id(5),
    p_program_start: prev,
    p_program_end: add(prev, 90),
    p_manual_steps: 1,
    p_strength: 0,
    p_cardio: 0,
  });
  assert.equal(
    selfBaseline.error?.code,
    "42501",
    "trainee cannot create own baseline",
  );
  const traineeUpload = await traineeApi.storage
    .from("trainee-daily-evidence")
    .upload(
      `${id(5)}/${last}/${randomUUID()}.png`,
      Buffer.from([137, 80, 78, 71]),
      {
        contentType: "image/png",
      },
    );
  assert.ok(traineeUpload.error, "trainee evidence upload refused");
  assert.equal(fingerprint(), before);
  pass(
    "the trainee is also refused (report, own baseline, evidence) until the baseline exists",
  );

  app = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "-p",
      "3116",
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
      if ((await fetch("http://localhost:3116/login")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
    if (n === 59) throw new Error("Local app failed to start: " + log);
  }
  const b = (edge = await launchEdge({
    directory,
    port: 9345,
    baseURL: "http://localhost:3116",
  }));
  const text = () => b.evaluate("document.body.innerText");
  const noOverflow = async (name) => {
    for (const w of [320, 390, 768, 1440]) {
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

  // ---- 1. Admin: calendar weeks everywhere, no 7/30-day selector ----
  await b.login("isolated-1@example.test", gateway.password);
  await b.viewport(1440);
  const adminKpis = () =>
    b.evaluate(
      "Object.fromEntries([...document.querySelectorAll('dl > div')].filter(d=>d.querySelector('dt')).map(d=>[d.querySelector('dt').textContent,d.querySelector('dd').textContent]))",
    );
  const no730 = async (where) => {
    const t = await text();
    assert.ok(
      !/\b7 ימים\b|30 ימים|ימים אחרונים/.test(t),
      where + ": 7/30 text",
    );
    assert.equal(
      await b.evaluate(
        "[...document.querySelectorAll('a')].filter(a=>/[?&]range=/.test(a.getAttribute('href')||'')).length",
      ),
      0,
      where + ": range links",
    );
  };
  const pct = (v) => (v === null ? "—" : `${Math.round(v)}%`);
  await b.go("/admin");
  await b.wait("document.body.innerText.includes('פעילות התוכנית')", "admin");
  await no730("/admin");
  const rangeText = () =>
    b.evaluate(
      "document.querySelector('section[aria-labelledby=program-activity] p.num').textContent",
    );
  const lastRange = await rangeText();
  const overview = (week) =>
    asUser(
      database,
      id(1),
      `select public.get_admin_week_analytics(${literal(week)})->'summary'`,
    );
  let kpi = await adminKpis();
  assert.equal(
    kpi["מתאמנים פעילים"],
    String(overview(last).active_trainee_count),
  );
  await b.shot("01-admin-overview-week");
  await b.click(
    "section[aria-labelledby=program-activity] a[aria-label='שבוע קודם']",
  );
  await b.wait(`location.search.includes('week=${prev}')`, "previous week");
  assert.notEqual(await rangeText(), lastRange, "date range changed");
  kpi = await adminKpis();
  assert.equal(
    kpi["מתאמנים פעילים"],
    String(overview(prev).active_trainee_count),
  );
  assert.equal(kpi["אחוז דיווח"], pct(overview(prev).reporting_rate));
  await b.go(`/admin?week=${current}&range=30`);
  await b.wait(
    "document.body.innerText.includes('שבוע נוכחי · עדיין לא הסתיים')",
    "current week",
  );
  await no730("/admin?range=30");
  pass(
    "admin overview: no 7/30 selector (also with a stale ?range=), week navigation changes the period and KPIs",
  );

  await b.go(`/admin/coaches/${id(2)}?week=${last}`);
  await b.wait(
    "document.body.innerText.includes('פעילות בשבוע')",
    "coach detail",
  );
  await no730("/admin/coaches/[id]");
  const detail = (week) =>
    asUser(
      database,
      id(1),
      `select public.get_admin_coach_week_detail(${literal(id(2))},${literal(week)})->'coach'`,
    );
  kpi = await adminKpis();
  assert.equal(
    kpi["מתאמנים פעילים"],
    String(detail(last).active_trainee_count),
  );
  assert.equal(kpi["אחוז דיווח"], pct(detail(last).reporting_rate));
  await b.shot("02-admin-companion-week-desktop");
  await b.viewport(390);
  await b.shot("03-admin-companion-week-mobile");
  await b.viewport(1440);
  await b.click("a[aria-label='שבוע קודם']");
  await b.wait(
    `location.search.includes('week=${prev}')`,
    "detail previous week",
  );
  kpi = await adminKpis();
  assert.equal(
    kpi["מתאמנים פעילים"],
    String(detail(prev).active_trainee_count),
  );
  await no730("/admin/coaches/[id] previous");
  await noOverflow("admin companion detail");
  pass(
    "admin student-companion page: calendar weeks, KPIs follow the selected week",
  );

  await b.go(`/admin/coaches/${id(2)}/trainees/${id(4)}?week=${last}`);
  await b.wait(
    "document.querySelectorAll('[aria-label=\"שבוע קודם\"]').length>0",
    "admin trainee",
  );
  await no730("/admin/coaches/[id]/trainees/[id]");
  pass("admin trainee page: calendar weeks, no 7/30 selector");

  await b.login("isolated-5@example.test", gateway.password);
  await b.go("/app");
  await b.wait(
    "document.body.innerText.includes('הדיווח ייפתח בקרוב')",
    "trainee pending",
  );
  assert.equal(
    await b.evaluate("!!document.querySelector('input[name=steps]')"),
    false,
  );
  await b.viewport(390);
  await b.shot("04a-trainee-waiting-mobile");
  await b.viewport(1440);
  pass(
    "trainee without baseline sees a clear waiting screen, no reporting form",
  );

  // Admin-created baseline (trainee 6, assigned to companion 3).
  await b.login("isolated-1@example.test", gateway.password);
  await b.go(`/admin/pilot/${id(6)}`);
  await b.wait(
    "!!document.querySelector('input[name=manualSteps]')",
    "admin baseline form",
  );
  assert.ok((await text()).includes("לא למתאמן, לא לסטודנט המלווה ולא למנהל"));
  await b.shot("04b-admin-baseline-form");
  await b.fill("input[name=manualSteps]", "3800");
  await b.fill("input[name=strength]", "1");
  await b.fill("input[name=cardio]", "0");
  if (
    !(await b.evaluate(
      "document.querySelector('input[name=programStart]').value",
    ))
  )
    await b.fill("input[name=programStart]", prev);
  await b.fill("input[name=programEnd]", add(prev, 90));
  await b.clickText("שמירת נתוני הבסיס");
  await b.wait(
    "!document.querySelector('input[name=manualSteps]')",
    "admin saved",
  );
  const adminStamp = JSON.parse(
    sql(
      database,
      `select to_jsonb(b) from (select baseline_average_daily_steps::float8 s,baseline_strength_sessions_per_week::float8 k,baseline_cardio_sessions_per_week::float8 a,created_by,created_by_role from public.activity_baselines where trainee_id=${literal(id(6))}) b`,
    ),
  );
  assert.deepEqual(adminStamp, {
    s: 3800,
    k: 1,
    a: 0,
    created_by: id(1),
    created_by_role: "admin",
  });
  const t6 = await client(6);
  assert.equal(
    (
      await t6.rpc("save_daily_report", {
        p_trainee_id: id(6),
        p_date: today,
        p_steps: 4100,
        p_strength: false,
        p_aerobic: true,
        p_screenshot_path: null,
        p_expected_revision: null,
      })
    ).error,
    null,
  );
  pass(
    "admin saves a baseline in the browser (author/role stamped 'admin'); the trainee can then report",
  );

  // ---- 2. Student companion: per-trainee mandatory onboarding ----
  await b.login("isolated-2@example.test", gateway.password);
  await b.go("/coach");
  await b.wait(
    "document.body.innerText.includes('דניאל לוי-אברהמוב')",
    "dashboard",
  );
  const cardFor = (name) =>
    b.evaluate(
      `[...document.querySelectorAll('li')].find(l=>l.innerText.includes(${JSON.stringify(name)}))?.innerText ?? ''`,
    );
  assert.match(await cardFor("דניאל לוי-אברהמוב"), /נדרשת הגדרת נתוני בסיס/);
  assert.doesNotMatch(await cardFor("נועה כהן"), /נתוני בסיס/);
  await b.shot("04-companion-dashboard");
  pass("dashboard flags only the trainee without a baseline");

  for (const url of [
    `/coach/trainees/${id(5)}`,
    `/coach/trainees/${id(5)}?reportWeek=${last}`,
    `/coach/trainees/${id(5)}?week=${prev}`,
  ]) {
    await b.go(url);
    await b.wait("document.body.innerText.includes('הגדרת נתוני בסיס')", url);
    assert.equal(
      await b.evaluate(
        "!!document.querySelector('input[name=steps]') || !!document.getElementById('open-evidence') || document.body.innerText.includes('שיחה שבועית')",
      ),
      false,
      url + " exposes reporting controls",
    );
  }
  const t5 = await text();
  assert.ok(t5.includes("לפני שמתחילים: יש להגדיר את נתוני הבסיס של המתאמן"));
  assert.ok(t5.includes("שאר המתאמנים שלך זמינים כרגיל"));
  assert.ok(!t5.includes("מאמן"));
  await b.shot("05-onboarding-desktop");
  await b.viewport(390);
  await b.shot("06-onboarding-mobile");
  await b.viewport(1440);
  await noOverflow("onboarding");
  pass(
    "any URL for the trainee shows 'הגדרת נתוני בסיס' instead of reporting/coaching controls",
  );

  // Trainee 4 (complete) still opens the normal weekly report.
  await b.go(`/coach/trainees/${id(4)}?reportWeek=${last}`);
  await b.wait("!!document.getElementById('days')", "trainee 4 report");
  assert.ok(!(await text()).includes("הגדרת נתוני בסיס"));
  pass("the other trainee's weekly report stays available");

  // Validation: empty, negative, out of range — nothing is saved.
  await b.go(`/coach/trainees/${id(5)}`);
  await b.wait("!!document.querySelector('input[name=manualSteps]')", "form");
  await b.clickText("שמירת נתוני הבסיס");
  await b.wait("document.body.innerText.includes('שדה חובה')", "required");
  assert.equal(
    await b.evaluate(
      "(document.body.innerText.match(/שדה חובה/g)||[]).length >= 3",
    ),
    true,
  );
  await b.fill("input[name=manualSteps]", "-5");
  await b.fill("input[name=strength]", "0");
  await b.fill("input[name=cardio]", "9");
  await b.fill("input[name=programEnd]", add(prev, 90));
  await b.clickText("שמירת נתוני הבסיס");
  await b.wait(
    "document.body.innerText.includes('לא ניתן להזין מספר שלילי')",
    "negative",
  );
  assert.ok((await text()).includes("הערך המרבי הוא 7"));
  await b.shot("07-onboarding-validation");
  assert.equal(
    sql(
      database,
      `select count(*) from public.activity_baselines where trainee_id=${literal(id(5))}`,
    ),
    "0",
  );
  pass(
    "all three fields required; negative and out-of-range values rejected; nothing saved",
  );

  // Zero is valid. Save 4300 / 0 / 1.
  await b.fill("input[name=manualSteps]", "4300");
  await b.fill("input[name=strength]", "0");
  await b.fill("input[name=cardio]", "1");
  await b.clickText("שמירת נתוני הבסיס");
  await b.wait("!!document.getElementById('days')", "unlocked weekly report");
  const saved = JSON.parse(
    sql(
      database,
      `select to_jsonb(b) from (select baseline_average_daily_steps::float8 s,baseline_strength_sessions_per_week::float8 k,baseline_cardio_sessions_per_week::float8 a,steps_source from public.activity_baselines where trainee_id=${literal(id(5))}) b`,
    ),
  );
  assert.deepEqual(saved, { s: 4300, k: 0, a: 1, steps_source: "manual" });
  assert.equal(
    sql(
      database,
      `select created_by::text||'/'||created_by_role from public.activity_baselines where trainee_id=${literal(id(5))}`,
    ),
    `${id(2)}/coach`,
  );
  assert.equal(
    (
      await traineeApi.rpc("save_daily_report", {
        p_trainee_id: id(5),
        p_date: today,
        p_steps: 5100,
        p_strength: false,
        p_aerobic: false,
        p_screenshot_path: null,
        p_expected_revision: null,
      })
    ).error,
    null,
    "trainee may report after the companion saved the baseline",
  );
  pass(
    "baseline 4300 / 0 / 1 saved (zero kept as a value); the normal workflow unlocks",
  );

  // Unlocked: retrospective report through the real UI.
  await b.go(`/coach/trainees/${id(5)}?reportWeek=${last}`);
  await b.wait("!!document.getElementById('days')", "report");
  const day = add(last, 1);
  await b
    .click(`#day-${day} button[aria-label^="דיווח"]`)
    .catch(() => b.click(`#day-${day} button[aria-label^="עריכת"]`));
  await b.wait(
    `!!document.querySelector('#day-${day} input[name=steps]')`,
    "editor",
  );
  await b.fill(`#day-${day} input[name=steps]`, "6200");
  await b.evaluate(
    `(()=>{const s=document.querySelector('#day-${day}');s.querySelector('input[name=strength][value=true]').click();s.querySelector('input[name=aerobic][value=false]').click();})()`,
  );
  await b.click(`#day-${day} button[value=close]`);
  await b.wait(
    `${JSON.stringify(sql(database, "select 1") ?? "")} && true`,
    "noop",
  );
  for (let n = 0; n < 40; n++) {
    if (
      sql(
        database,
        `select steps from public.daily_steps where trainee_id=${literal(id(5))} and date=${literal(day)}`,
      ) === "6200"
    )
      break;
    await new Promise((r) => setTimeout(r, 250));
    if (n === 39) throw new Error("retrospective report not saved");
  }
  assert.equal(fingerprint(), before, "pre-existing history preserved");
  pass(
    "after onboarding a retrospective report saves through the UI; earlier history unchanged",
  );

  // ---- 3. Progress: all three metrics against the stored baseline, all roles ----
  const progressValues = async (url) => {
    await b.go(url);
    await b.wait("!!document.getElementById('weekly-progress-title')", url);
    const out = {};
    for (const label of ["צעדים ביום", "אימוני כוח", "אימונים אירוביים"]) {
      await b.evaluate(
        `[...document.querySelectorAll('button[aria-pressed]')].find(x=>x.textContent===${JSON.stringify(label)}).click()`,
      );
      await new Promise((r) => setTimeout(r, 150));
      out[label] = await b.evaluate(
        "document.querySelector('figure figcaption p span.num')?.textContent ?? null",
      );
    }
    out.cards = await b.evaluate(
      "[...document.querySelectorAll('section[aria-labelledby=weekly-progress-title] dd.text-xl')].map(e=>e.textContent)",
    );
    return out;
  };
  const companionView = await progressValues(
    `/coach/trainees/${id(5)}/progress`,
  );
  assert.deepEqual(companionView, {
    "צעדים ביום": "4,300",
    "אימוני כוח": "0",
    "אימונים אירוביים": "1",
    cards: ["4,300", "0", "1"],
  });
  await b.shot("08-progress-companion");
  await b.login("isolated-5@example.test", gateway.password);
  assert.deepEqual(await progressValues("/app/progress"), companionView);
  await b.login("isolated-1@example.test", gateway.password);
  assert.deepEqual(
    await progressValues(`/admin/pilot/${id(5)}/progress`),
    companionView,
  );
  pass(
    "all three charts use the stored baseline line (4,300 / 0 / 1), identical for trainee, companion and admin",
  );

  assert.deepEqual(
    b.consoleErrors.filter((e) => !/favicon|404|428/.test(e)),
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
          "Real PostgreSQL RLS/triggers; simulated local Auth/Storage HTTP; real Next.js build and headless Edge",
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
