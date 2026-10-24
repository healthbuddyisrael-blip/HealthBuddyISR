// Managed STAGING only. Admin calendar weeks + mandatory baseline in headless
// Edge against the deployed staging app (hosted Auth/PostgREST/RLS/Storage),
// synthetic example.test accounts only. Creates two synthetic baselines through
// the real UI: companion flow (browsertrainee) and admin flow (othertrainee).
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
const out = resolve(directory, "prerequisite-browser");
mkdirSync(out, { recursive: true });
const checks = [];
const pass = (name) => {
  checks.push(name);
  console.log("PASS " + name);
};
const u = secrets.users;
const [state] = await sql(
  `select public.business_date()::text as today,(public.coaching_week_start(public.business_date())-7)::text as last,
   (public.coaching_week_start(public.business_date())-14)::text as prev,
   (select count(*)::int from public.activity_baselines where trainee_id in (${literal(u.browsertrainee.id)},${literal(u.othertrainee.id)})) as existing`,
);
assert.equal(
  state.existing,
  0,
  "fixture trainees must start without a baseline",
);
const adminApi = await login(u.admin.email);
const b = await launchEdge({
  directory: out,
  port: 9346,
  baseURL: secrets.appURL,
});
const text = () => b.evaluate("document.body.innerText");
const pct = (v) => (v === null ? "—" : `${Math.round(v)}%`);
const kpis = () =>
  b.evaluate(
    "Object.fromEntries([...document.querySelectorAll('dl > div')].filter(d=>d.querySelector('dt')).map(d=>[d.querySelector('dt').textContent,d.querySelector('dd').textContent]))",
  );
const no730 = async (where) => {
  assert.ok(!/\b7 ימים\b|30 ימים|ימים אחרונים/.test(await text()), where);
  assert.equal(
    await b.evaluate(
      "[...document.querySelectorAll('a')].filter(a=>/[?&]range=/.test(a.getAttribute('href')||'')).length",
    ),
    0,
    where,
  );
};
const fill = async (steps, strength, cardio) => {
  await b.fill("input[name=manualSteps]", steps);
  await b.fill("input[name=strength]", strength);
  await b.fill("input[name=cardio]", cardio);
  if (
    !(await b.evaluate(
      "document.querySelector('input[name=programStart]').value",
    ))
  )
    await b.fill("input[name=programStart]", state.prev);
  await b.fill("input[name=programEnd]", "2026-12-31");
  await b.clickText("שמירת נתוני הבסיס");
};
try {
  // ---- Admin: calendar weeks ----
  await b.login(u.admin.email, secrets.testPassword);
  await b.viewport(1440);
  await b.go("/admin");
  await b.wait("document.body.innerText.includes('פעילות התוכנית')", "admin");
  await no730("/admin");
  const week = async (w) =>
    (await adminApi.rpc("get_admin_week_analytics", { p_week_start: w })).data
      .summary;
  let k = await kpis();
  assert.equal(k["אחוז דיווח"], pct((await week(state.last)).reporting_rate));
  const range1 = await b.evaluate(
    "document.querySelector('section[aria-labelledby=program-activity] p.num').textContent",
  );
  await b.click(
    "section[aria-labelledby=program-activity] a[aria-label='שבוע קודם']",
  );
  await b.wait(`location.search.includes('week=${state.prev}')`, "previous");
  assert.notEqual(
    await b.evaluate(
      "document.querySelector('section[aria-labelledby=program-activity] p.num').textContent",
    ),
    range1,
  );
  k = await kpis();
  assert.equal(
    k["מתאמנים פעילים"],
    String((await week(state.prev)).active_trainee_count),
  );
  assert.equal(k["אחוז דיווח"], pct((await week(state.prev)).reporting_rate));
  await b.shot("01-staging-admin-week");
  await b.go(`/admin/coaches/${u.coach.id}`);
  await b.wait(
    "document.body.innerText.includes('פעילות בשבוע')",
    "companion detail",
  );
  await no730("/admin/coaches/[id]");
  const detail = (
    await adminApi.rpc("get_admin_coach_week_detail", {
      p_coach_id: u.coach.id,
      p_week_start: state.last,
    })
  ).data.coach;
  k = await kpis();
  assert.equal(k["מתאמנים פעילים"], String(detail.active_trainee_count));
  await b.shot("02-staging-admin-companion-week");
  pass(
    "admin overview and companion page: no 7/30 selector; week navigation changes period and KPIs (equal to the RPC)",
  );

  // ---- Trainee without baseline: waiting screen ----
  await b.login(u.othertrainee.email, secrets.testPassword);
  await b.go("/app");
  await b.wait(
    "document.body.innerText.includes('הדיווח ייפתח בקרוב')",
    "waiting",
  );
  assert.equal(
    await b.evaluate("!!document.querySelector('input[name=steps]')"),
    false,
  );
  await b.viewport(390);
  await b.shot("03-staging-trainee-waiting");
  await b.viewport(1440);
  pass("trainee without baseline sees the waiting screen, no reporting form");

  // ---- Companion flow (browsertrainee) ----
  await b.login(u.coach.email, secrets.testPassword);
  await b.go("/coach");
  await b.wait(
    "document.body.innerText.includes('נדרשת הגדרת נתוני בסיס')",
    "dashboard flag",
  );
  await b.shot("04-staging-companion-dashboard");
  await b.go(`/coach/trainees/${u.browsertrainee.id}?reportWeek=${state.last}`);
  await b.wait(
    "!!document.querySelector('input[name=manualSteps]')",
    "onboarding",
  );
  assert.ok((await text()).includes("הגדרת נתוני בסיס"));
  assert.equal(
    await b.evaluate("!!document.querySelector('input[name=steps]')"),
    false,
  );
  await b.shot("05-staging-onboarding");
  await b.clickText("שמירת נתוני הבסיס");
  await b.wait("document.body.innerText.includes('שדה חובה')", "required");
  await fill("4300", "0", "1");
  await b.wait("!!document.getElementById('days')", "unlocked");
  const [coachStamp] = await sql(
    `select baseline_average_daily_steps::float8 s,baseline_strength_sessions_per_week::float8 k,baseline_cardio_sessions_per_week::float8 a,created_by::text,created_by_role::text from public.activity_baselines where trainee_id=${literal(u.browsertrainee.id)}`,
  );
  assert.deepEqual(coachStamp, {
    s: 4300,
    k: 0,
    a: 1,
    created_by: u.coach.id,
    created_by_role: "coach",
  });
  await b.shot("06-staging-unlocked-report");
  pass(
    "companion flow: onboarding replaces reporting; 4300/0/1 saved (stamped coach); report unlocks",
  );

  // ---- Admin flow (othertrainee) ----
  await b.login(u.admin.email, secrets.testPassword);
  await b.go(`/admin/pilot/${u.othertrainee.id}`);
  await b.wait(
    "!!document.querySelector('input[name=manualSteps]')",
    "admin form",
  );
  await fill("3800", "1", "0");
  await b.wait(
    "!document.querySelector('input[name=manualSteps]')",
    "admin saved",
  );
  const [adminStamp] = await sql(
    `select created_by::text,created_by_role::text from public.activity_baselines where trainee_id=${literal(u.othertrainee.id)}`,
  );
  assert.deepEqual(adminStamp, {
    created_by: u.admin.id,
    created_by_role: "admin",
  });
  await b.login(u.othertrainee.email, secrets.testPassword);
  await b.go("/app");
  await b.wait("!!document.getElementById('days')", "trainee unlocked");
  pass(
    "admin flow: baseline saved from the admin page (stamped admin); the trainee's reporting opens",
  );

  // ---- Progress: three metrics against the stored baseline ----
  await b.login(u.coach.email, secrets.testPassword);
  await b.go(`/coach/trainees/${u.browsertrainee.id}/progress`);
  await b.wait(
    "!!document.getElementById('weekly-progress-title')",
    "progress",
  );
  const lines = {};
  for (const label of ["צעדים ביום", "אימוני כוח", "אימונים אירוביים"]) {
    await b.evaluate(
      `[...document.querySelectorAll('button[aria-pressed]')].find(x=>x.textContent===${JSON.stringify(label)}).click()`,
    );
    await new Promise((r) => setTimeout(r, 200));
    lines[label] = await b.evaluate(
      "document.querySelector('figure figcaption p span.num')?.textContent ?? null",
    );
  }
  assert.deepEqual(lines, {
    "צעדים ביום": "4,300",
    "אימוני כוח": "0",
    "אימונים אירוביים": "1",
  });
  assert.ok((await text()).includes("נתוני הבסיס נשמרו על ידי הסטודנט המלווה"));
  await b.shot("07-staging-progress");
  pass(
    "progress charts use the stored baseline for all three metrics; author shown",
  );
  assert.deepEqual(
    b.consoleErrors.filter((e) => !/favicon|404|428/.test(e)),
    [],
  );
  pass("no browser console errors");
  writeFileSync(
    resolve(directory, "prerequisite-browser-results.json"),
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
