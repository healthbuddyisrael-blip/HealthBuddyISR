// Read-only compatibility check. No hosted database connections, schema writes,
// or service credentials. Optional database argument must be a fresh local test DB.
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { asUser, assertLocalDatabase } from "../tests/isolated/database.mjs";
const baseline = JSON.parse(
  readFileSync(
    new URL("../tests/isolated/applied-migration-hashes.json", import.meta.url),
    "utf8",
  ),
);
assert.equal(Object.keys(baseline.hashes).length, 14);
for (const [file, hash] of Object.entries(baseline.hashes))
  assert.equal(
    createHash("sha256")
      .update(readFileSync("supabase/migrations/" + file))
      .digest("hex"),
    hash,
    "Previously applied migration changed: " + file,
  );
// Released October 12, 2026 (docs/PRODUCTION_RELEASE_GATE.md): must stay byte-identical.
for (const [file, hash] of Object.entries({
  "20261011000200_pilot_daily_reporting.sql":
    "2b23aab97a7f4bb22901120fa93ae8bb690c481c53913e9ae71c7804e53c7bb2",
  "20261011000300_reporting_conflict_http.sql":
    "090af40b85836db37d9b7362d91739a7857fa2d778c867214e77cb05e9ce0ec7",
}))
  assert.equal(
    createHash("sha256")
      .update(readFileSync("supabase/migrations/" + file))
      .digest("hex"),
    hash,
    "Released migration changed: " + file,
  );
// Reviewed migrations after the 14-file baseline, in order. All of them are
// released to production; each was reviewed for the shared daily-reporting
// contract checked below (save_daily_report signature, schema_version 3,
// write guard) before being listed (docs/WEEKLY_REPORT_WORKFLOW.md,
// docs/WEEKLY_PROGRESS.md — function-only admin weekly analytics).
const pending = [
  "20261020000100_weekly_report_workflow.sql",
  "20261021000100_admin_weekly_analytics.sql",
  "20261022000100_admin_weekly_detail.sql",
  "20261022000200_trainee_baseline_prerequisite.sql",
  "20261022000300_screenshot_size_limit.sql",
  // Alert lifecycle + Realtime signals (docs/ALERT_LIFECYCLE_AND_REALTIME.md).
  "20261025000100_alert_lifecycle.sql",
  "20261025000200_realtime_change_signals.sql",
  "20261026000100_alert_coverage_optional_review.sql",
  // Manual day check by an administrator.
  "20261029000100_day_checked.sql",
  // Permanent deletion of a coach (with trainees) or trainee by an administrator.
  "20261029000200_delete_person.sql",
  // Baseline may start in the future: validation trigger only; reads
  // daily_steps for the baseline average, writes none (released 2026-12-03).
  "20261203000100_baseline_future_start.sql",
  // Invitation link copy: invitations table/RPCs only, no daily-reporting
  // objects (released 2026-12-06).
  "20261206000100_invitation_link_copy.sql",
  // Enrollment on baseline save with exact programme dates: changes which
  // dates are reportable via pilot_participants; reporting RPCs unchanged
  // (released 2026-12-13).
  "20261213000100_baseline_auto_enrollment.sql",
  // Screenshots optional for closing a week: finalize_weekly_report and
  // reporting_capabilities (version stays 3) only (released 2026-12-14).
  "20261214000100_optional_weekly_screenshots.sql",
];
assert.deepEqual(
  readdirSync("supabase/migrations")
    .filter((f) => f.endsWith(".sql"))
    .filter(
      (f) =>
        !(f in baseline.hashes) &&
        !f.startsWith("20261011000200") &&
        !f.startsWith("20261011000300"),
    ),
  pending,
  "Review additional migrations before release",
);
const migration = readFileSync(
  "supabase/migrations/20261011000200_pilot_daily_reporting.sql",
  "utf8",
);
assert.match(migration, /schema_version=2/);
assert.match(migration, /save_daily_report\(p_trainee_id uuid/);
for (const file of ["src/lib/pilot/server.ts", "src/app/pilot/actions.ts"]) {
  const source = readFileSync(file, "utf8");
  assert.match(source, /reportingSchemaCompatible/);
  assert.doesNotMatch(
    source,
    /pilot_daily_reports|pilot_daily_audit|pilot_daily_rollout|save_trainee_daily_report/,
  );
}
if (process.argv[2]) {
  const database = process.argv[2],
    actor = process.argv[3];
  assertLocalDatabase(database);
  assert.match(actor ?? "", /^[a-f0-9-]{36}$/);
  const version = asUser(
    database,
    actor,
    "select public.reporting_capabilities()",
  );
  assert.equal(version?.version, 3, "Incompatible daily reporting schema");
  const shared = asUser(
    database,
    actor,
    "select to_jsonb(has_function_privilege('authenticated','public.save_daily_report(uuid,date,integer,boolean,boolean,text,integer)','execute'))",
  );
  assert.equal(shared, true);
}
console.log(
  "PASS 14 preserved migrations, shared-reporting source dependencies and schema contract" +
    (process.argv[2] ? " (local runtime verified)" : ""),
);
