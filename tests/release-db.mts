import { spawnSync, spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

// This runner cannot target a remote database. It creates a new database, never
// resets/reuses one, and retains it for inspection after verification.
const host = process.env.TEST_DATABASE_HOST ?? "127.0.0.1";
assert.ok(
  ["127.0.0.1", "localhost", "::1"].includes(host),
  "Local database only",
);
assert.ok(
  !process.env.PGSERVICE && !process.env.PGSERVICEFILE,
  "PG service overrides are not permitted",
);
const psql = process.env.TEST_PSQL_PATH ?? "psql";
const createdb =
  psql === "psql"
    ? "createdb"
    : join(
        dirname(psql),
        process.platform === "win32" ? "createdb.exe" : "createdb",
      );
const database = `healthbuddy_auth_release_${randomBytes(8).toString("hex")}`;
const connection = [
  "-h",
  host,
  "-p",
  process.env.TEST_DATABASE_PORT ?? "55439",
  "-U",
  "postgres",
];
const args = [
  "-X",
  "-q",
  ...connection,
  "-d",
  database,
  "-v",
  "ON_ERROR_STOP=1",
];
function run(executable: string, arguments_: string[], expected = 0) {
  const result = spawnSync(executable, arguments_, {
    encoding: "utf8",
    windowsHide: true,
    timeout: 120_000,
  });
  assert.equal(
    result.status,
    expected,
    result.stderr || result.error?.message || "Database command failed",
  );
  return result;
}
run(createdb, [...connection, database]);
console.log(`Fresh LOCAL database: ${database}`);
function sqlFile(file: string) {
  run(psql, [...args, "-f", file]);
  console.log(`PASS ${file}`);
}
sqlFile("supabase/tests/postgres_harness.sql");
for (const file of readdirSync("supabase/migrations")
  .filter((file) => file.endsWith(".sql"))
  .sort()) {
  if (file === "20261004000300_israeli_calendar_weeks.sql")
    sqlFile("supabase/tests/legacy_coaching_fixture.sql");
  if (file === "20261011000200_pilot_daily_reporting.sql")
    sqlFile("supabase/tests/pilot_daily_migration_before.sql");
  if (file === "20261020000100_weekly_report_workflow.sql")
    sqlFile("supabase/tests/weekly_workflow_migration_before.sql");
  if (file === "20261213000100_baseline_auto_enrollment.sql")
    sqlFile("supabase/tests/baseline_auto_enrollment_before.sql");
  sqlFile(`supabase/migrations/${file}`);
  if (file === "20261004000300_israeli_calendar_weeks.sql")
    sqlFile("supabase/tests/legacy_coaching_verify.sql");
  if (file === "20261011000200_pilot_daily_reporting.sql")
    sqlFile("supabase/tests/pilot_daily_migration_after.sql");
  if (file === "20261020000100_weekly_report_workflow.sql")
    sqlFile("supabase/tests/weekly_workflow_migration_after.sql");
  if (file === "20261213000100_baseline_auto_enrollment.sql") {
    // Idempotency: a second run changes no enrollment and no definition.
    const snapshot = () =>
      run(psql, [
        ...args,
        "-At",
        "-c",
        "select md5(string_agg(x::text,'|' order by x.trainee_id))||':'||md5(pg_get_functiondef('private.enroll_after_baseline()'::regprocedure))||':'||(select count(*) from pg_trigger where tgname='activity_baseline_enroll') from public.pilot_participants x",
      ]).stdout.trim();
    const once = snapshot();
    sqlFile(`supabase/migrations/${file}`);
    assert.equal(snapshot(), once, "re-running 20261213000100 changed state");
    console.log("PASS 20261213000100 is idempotent");
    sqlFile("supabase/tests/baseline_auto_enrollment_after.sql");
  }
}
for (const suite of [
  "integrity",
  "auth_rls",
  "invitations",
  "invitation_links",
  "steps",
  "coach",
  "admin",
  "activity",
  "workout_counts",
  "pilot_weekly",
  "pilot_daily",
  "coaching_calls",
  "weekly_workflow",
  "progress",
  "baseline_prerequisite",
  "baseline_future_start",
  "baseline_auto_enrollment",
  "alert_lifecycle",
  "alert_coverage",
  "optional_screenshots",
]) {
  sqlFile(`supabase/tests/${suite}.sql`);
}
sqlFile("supabase/tests/concurrency_fixture.sql");
function session(file: string) {
  const child = spawn(psql, [...args, "-f", file], { windowsHide: true });
  let error = "";
  child.stdout.resume();
  child.stderr.on("data", (chunk) => {
    error += String(chunk);
  });
  const done = new Promise<{ code: number | null; error: string }>(
    (resolve, reject) => {
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, error }));
    },
  );
  return done;
}
const first = session("supabase/tests/concurrency_accept_slow.sql");
await new Promise((resolve) => setTimeout(resolve, 300));
const second = session("supabase/tests/concurrency_accept.sql");
const outcomes = await Promise.all([first, second]);
assert.equal(
  outcomes.filter(({ code }) => code === 0).length,
  1,
  "Exactly one acceptance must commit",
);
assert.match(
  outcomes.find(({ code }) => code !== 0)!.error,
  /Invitation unavailable/,
);
sqlFile("supabase/tests/concurrency_verify.sql");
const concurrency = spawnSync(
  process.execPath,
  [
    "--test",
    "tests/invitations-concurrency.test.mts",
    "tests/coach-concurrency.test.mts",
    "tests/alert-concurrency.test.mts",
    "tests/enrollment-concurrency.test.mts",
  ],
  {
    windowsHide: true,
    encoding: "utf8",
    timeout: 120_000,
    env: {
      ...process.env,
      TEST_DATABASE_NAME: database,
      TEST_DATABASE_HOST: host,
      TEST_PSQL_PATH: psql,
    },
  },
);
assert.equal(concurrency.status, 0, concurrency.stderr || concurrency.stdout);
console.log(concurrency.stdout);
// Separate fresh database: STAGING upgrade path. Staging ran the unreleased
// Sunday-based draft of 20261213000100 (98c79da); the final version must
// upgrade it in place without rewriting the enrollments it created.
{
  const upgradeDatabase = `healthbuddy_auth_release_${randomBytes(8).toString("hex")}`;
  run(createdb, [...connection, upgradeDatabase]);
  const upgradeArgs = args.map((a) => (a === database ? upgradeDatabase : a));
  const draft = spawnSync(
    "git",
    ["show", "98c79da:supabase/migrations/20261213000100_baseline_auto_enrollment.sql"],
    { encoding: "utf8", windowsHide: true },
  );
  assert.equal(draft.status, 0, draft.stderr);
  run(psql, [...upgradeArgs, "-f", "supabase/tests/postgres_harness.sql"]);
  for (const file of readdirSync("supabase/migrations")
    .filter((f) => f.endsWith(".sql") && f < "20261213000100")
    .sort())
    run(psql, [...upgradeArgs, "-f", `supabase/migrations/${file}`]);
  const applied = spawnSync(psql, [...upgradeArgs, "-f", "-"], {
    input: draft.stdout,
    encoding: "utf8",
    windowsHide: true,
  });
  assert.equal(applied.status, 0, applied.stderr);
  run(psql, [...upgradeArgs, "-f", "supabase/tests/baseline_auto_enrollment_upgrade_before.sql"]);
  run(psql, [...upgradeArgs, "-f", "supabase/migrations/20261213000100_baseline_auto_enrollment.sql"]);
  run(psql, [...upgradeArgs, "-f", "supabase/tests/baseline_auto_enrollment_upgrade.sql"]);
  run(psql, [...upgradeArgs, "-f", "supabase/tests/baseline_auto_enrollment.sql"]);
  console.log("PASS staging upgrade path (draft 98c79da -> final 20261213000100)");
}
// Separate fresh database: rehearse the data-preserving rollback script.
const rollbackDatabase = `healthbuddy_auth_release_${randomBytes(8).toString("hex")}`;
run(createdb, [...connection, rollbackDatabase]);
const rollbackArgs = args.map((a) => (a === database ? rollbackDatabase : a));
const rollbackFile = (file: string) => {
  run(psql, [...rollbackArgs, "-f", file]);
  console.log(`PASS ${file}`);
};
rollbackFile("supabase/tests/postgres_harness.sql");
for (const file of readdirSync("supabase/migrations")
  .filter((f) => f.endsWith(".sql"))
  .sort())
  run(psql, [...rollbackArgs, "-f", `supabase/migrations/${file}`]);
// Newest first. 20261214000100 is function-only (closed weeks are kept).
rollbackFile(
  "supabase/rollback/20261214000100_optional_weekly_screenshots_rollback.sql",
);
rollbackFile("supabase/tests/optional_screenshots_rollback_after.sql");
// 20261213000100 keeps the enrollments it created.
rollbackFile(
  "supabase/rollback/20261213000100_baseline_auto_enrollment_rollback.sql",
);
// Each of these rollbacks is function/trigger/policy-only
// (20261206000100 also drops the link_nonce column; token hashes are kept).
rollbackFile(
  "supabase/rollback/20261206000100_invitation_link_copy_rollback.sql",
);
rollbackFile("supabase/tests/invitation_links_rollback_after.sql");
rollbackFile(
  "supabase/rollback/20261203000100_baseline_future_start_rollback.sql",
);
rollbackFile("supabase/rollback/20261029000200_delete_person_rollback.sql");
rollbackFile("supabase/rollback/20261029000100_day_checked_rollback.sql");
rollbackFile(
  "supabase/rollback/20261026000100_alert_coverage_optional_review_rollback.sql",
);
rollbackFile(
  "supabase/rollback/20261025000200_realtime_change_signals_rollback.sql",
);
rollbackFile("supabase/rollback/20261025000100_alert_lifecycle_rollback.sql");
rollbackFile(
  "supabase/rollback/20261022000300_screenshot_size_limit_rollback.sql",
);
rollbackFile(
  "supabase/rollback/20261022000200_trainee_baseline_prerequisite_rollback.sql",
);
rollbackFile(
  "supabase/rollback/20261022000100_admin_weekly_detail_rollback.sql",
);
rollbackFile("supabase/tests/baseline_prerequisite_rollback_after.sql");
rollbackFile(
  "supabase/rollback/20261021000100_admin_weekly_analytics_rollback.sql",
);
rollbackFile("supabase/tests/admin_weekly_rollback_after.sql");
rollbackFile("supabase/tests/weekly_workflow_rollback_before.sql");
rollbackFile(
  "supabase/rollback/20261020000100_weekly_report_workflow_rollback.sql",
);
rollbackFile("supabase/tests/weekly_workflow_rollback_after.sql");
console.log(
  "PASS fresh local migrations, twenty SQL suites, four concurrency scenarios. Hosted Auth/PostgREST remain unverified.",
);
