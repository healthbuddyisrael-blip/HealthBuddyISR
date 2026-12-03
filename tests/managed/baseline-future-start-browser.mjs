// Managed STAGING only (20261203000100). Through the deployed staging app, a
// companion saves a manual baseline whose programme starts in three days;
// reporting unlocks and the progress page renders. The synthetic
// browsertrainee's existing baseline is set aside first and restored exactly
// afterwards.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { launchEdge } from "../isolated/cdp.mjs";
import { assertIdentity, sql, literal, secrets, directory } from "./staging.mjs";

await assertIdentity();
if (secrets.appURL !== "https://health-buddy-staging.vercel.app")
  throw new Error("Only the isolated staging browser origin is permitted");
const out = resolve(directory, "baseline-future-start-browser");
mkdirSync(out, { recursive: true });
const checks = [];
const pass = (name) => {
  checks.push(name);
  console.log("PASS " + name);
};
const u = secrets.users;
const trainee = literal(u.browsertrainee.id);
const [state] = await sql(
  `select public.business_date()::text as today,(public.business_date()+3)::text as start,(public.business_date()+94)::text as "end",
   (select to_jsonb(b) from public.activity_baselines b where trainee_id=${trainee}) as saved,
   (select count(*)::int from public.coach_trainees where coach_id=${literal(u.coach.id)} and trainee_id=${trainee}) as assigned`,
);
assert.equal(state.assigned, 1, "browsertrainee must belong to the companion");
writeFileSync(resolve(out, "saved-baseline.json"), JSON.stringify(state.saved));
// Triggers are bypassed for the restore only: they would re-stamp the author
// and creation time.
const restore = async () => {
  await sql(
    `begin; set local session_replication_role = replica; delete from public.activity_baselines where trainee_id=${trainee};${
      state.saved
        ? ` insert into public.activity_baselines select * from jsonb_populate_record(null::public.activity_baselines, ${literal(JSON.stringify(state.saved))}::jsonb);`
        : ""
    } commit;`,
  );
  const [back] = await sql(
    `select to_jsonb(b) as row from public.activity_baselines b where trainee_id=${trainee}`,
  );
  assert.deepEqual(back?.row ?? null, state.saved, "baseline restored exactly");
};
await sql(`delete from public.activity_baselines where trainee_id=${trainee}`);
const b = await launchEdge({ directory: out, port: 9347, baseURL: secrets.appURL });
const text = () => b.evaluate("document.body.innerText");
try {
  await b.login(u.coach.email, secrets.testPassword);
  await b.viewport(1440);
  await b.go(`/coach/trainees/${u.browsertrainee.id}`);
  await b.wait("!!document.querySelector('input[name=manualSteps]')", "onboarding");
  // Setting the baseline aside broadcasts a change; let live sync settle so
  // a refresh does not replace the form mid-fill.
  await b.wait("document.documentElement.dataset.liveSync==='live'", "hydrated");
  await new Promise((r) => setTimeout(r, 3000));
  await b.wait("!!document.querySelector('input[name=manualSteps]')", "onboarding settled");
  assert.equal(
    await b.evaluate("document.querySelector('input[name=programStart]').hasAttribute('max')"),
    false,
    "no start-date cap",
  );
  await b.fill("input[name=manualSteps]", "4023");
  await b.fill("input[name=strength]", "0");
  await b.fill("input[name=cardio]", "0");
  await b.fill("input[name=programStart]", state.start);
  await b.fill("input[name=programEnd]", state.end);
  await b.shot("01-future-start-filled");
  await b.clickText("שמירת נתוני הבסיס");
  await b.wait("!!document.getElementById('days')", "unlocked");
  const [row] = await sql(
    `select program_start::text s,program_end::text e,baseline_period_end::text pe,steps_source,baseline_average_daily_steps::float8 steps,created_by_role::text role from public.activity_baselines where trainee_id=${trainee}`,
  );
  assert.equal(row.s, state.start);
  assert.equal(row.e, state.end);
  assert.ok(row.pe > state.today, "baseline week has not ended yet");
  assert.equal(row.steps_source, "manual");
  assert.equal(row.steps, 4023);
  assert.equal(row.role, "coach");
  await b.shot("02-future-start-saved");
  pass(`companion saved a manual baseline starting ${state.start} (today ${state.today}); reporting unlocked`);

  await b.go(`/coach/trainees/${u.browsertrainee.id}/progress`);
  await b.wait("!!document.getElementById('weekly-progress-title')", "progress");
  assert.ok(!/שגיאה|משהו השתבש/.test(await text()), "progress page renders without an error");
  await b.shot("03-future-start-progress");
  pass("progress page renders for a programme that has not started");
  assert.deepEqual(
    b.consoleErrors.filter((e) => !/favicon|404|428/.test(e)),
    [],
  );
  pass("no browser console errors");
} catch (error) {
  await b.shot("99-failure").catch(() => {});
  throw error;
} finally {
  b.close();
  await restore();
  console.log("Restored the original synthetic baseline");
}
writeFileSync(
  resolve(directory, "baseline-future-start-browser.json"),
  JSON.stringify({ at: new Date().toISOString(), app: secrets.appURL, checks, restored: true }, null, 2),
);
