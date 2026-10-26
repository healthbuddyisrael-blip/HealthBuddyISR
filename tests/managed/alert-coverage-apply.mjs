// Applies 20261026000100 to the synthetic STAGING project only (the helper
// refuses any other reference) and proves stored data is unchanged.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { assertIdentity, directory, sql } from "./staging.mjs";

const files = ["20261026000100_alert_coverage_optional_review.sql"];
await assertIdentity();
const tables = [
  "profiles",
  "coach_trainees",
  "daily_steps",
  "daily_report_revisions",
  "daily_evidence_reviews",
  "step_targets",
  "activity_baselines",
  "pilot_participants",
  "pilot_weekly_reports",
  "weekly_coaching_checkins",
  "weekly_report_finalizations",
  "weekly_report_finalization_events",
  "alert_resolutions",
];
// Content fingerprint per table (md5 over ordered row JSON), not just counts.
const fingerprint = async () =>
  (
    await sql(
      `select jsonb_object_agg(t, f) as f from (${tables
        .map(
          (t) =>
            `select '${t}' as t, (select count(*)::text||':'||coalesce(md5(string_agg(x::text,'|' order by x::text)),'') from public.${t} x) as f`,
        )
        .join(" union all ")}) s`,
    )
  )[0].f;
const versions = async () =>
  (
    await sql(
      "select version from supabase_migrations.schema_migrations order by version",
    )
  ).map((r) => r.version);

const before = await fingerprint();
const startVersions = await versions();
const results = { at: new Date().toISOString(), applied: [] };
for (const file of files) {
  const version = file.split("_")[0];
  const current = await versions();
  if (current.includes(version)) {
    results.applied.push({ file, skipped: "already applied" });
    continue;
  }
  assert.equal(
    current.at(-1) < version,
    true,
    "Migration order on staging is unexpected",
  );
  const contents = readFileSync("supabase/migrations/" + file, "utf8");
  const sha256 = createHash("sha256").update(contents).digest("hex");
  // History row inside the migration's own transaction (same as prepare.mjs).
  await sql(
    contents.replace(
      /commit;\s*$/i,
      `insert into supabase_migrations.schema_migrations(version,name) values('${version}','${file.slice(15, -4)}'); commit;`,
    ),
  );
  await sql("notify pgrst, 'reload schema'");
  results.applied.push({ file, sha256 });
  console.log("APPLIED staging " + file + " sha256=" + sha256);
}
const after = await fingerprint();
assert.deepEqual(after, before, "Stored data changed during migration");
const checks = (
  await sql(`select jsonb_build_object(
    'caps',public.reporting_capabilities(),
    'types',(select pg_get_constraintdef(oid) from pg_constraint where conname='alert_resolutions_alert_type_check' and conrelid='public.alert_resolutions'::regclass),
    'reviews',(select count(*) from public.daily_evidence_reviews)) as c`)
)[0].c;
assert.equal(checks.caps.alert_coverage, 1);
assert.equal(checks.caps.evidence_review_required, false);
assert.match(checks.types, /coach_attention/);
results.startVersions = startVersions;
results.endVersions = await versions();
results.dataFingerprintUnchanged = true;
results.tablesFingerprinted = tables;
results.checks = checks;
writeFileSync(
  directory + "/alert-coverage-apply.json",
  JSON.stringify(results, null, 2),
);
console.log(
  "PASS staging migrations applied; data fingerprint unchanged",
  checks,
);
