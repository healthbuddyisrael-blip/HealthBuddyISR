// Applies 20261203000100 to the synthetic STAGING project only (the helper
// refuses any other reference) and proves stored data is unchanged.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { assertIdentity, directory, sql } from "./staging.mjs";

const file = "20261203000100_baseline_future_start.sql";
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
const definition = async () =>
  (
    await sql(
      "select pg_get_functiondef('private.validate_activity_baseline()'::regprocedure) as d",
    )
  )[0].d;

const before = await fingerprint();
const startVersions = await versions();
const version = file.split("_")[0];
const results = { at: new Date().toISOString(), file, startVersions };
if (startVersions.includes(version)) results.skipped = "already applied";
else {
  assert.equal(
    startVersions.at(-1) < version,
    true,
    "Migration order on staging is unexpected",
  );
  assert.doesNotMatch(await definition(), /if new\.steps_source = 'historical' then\s+if new\.baseline_period_end/);
  const contents = readFileSync("supabase/migrations/" + file, "utf8");
  results.sha256 = createHash("sha256").update(contents).digest("hex");
  // History row inside the migration's own transaction (same as prepare.mjs).
  await sql(
    contents.replace(
      /commit;\s*$/i,
      `insert into supabase_migrations.schema_migrations(version,name) values('${version}','${file.slice(15, -4)}'); commit;`,
    ),
  );
  await sql("notify pgrst, 'reload schema'");
  console.log("APPLIED staging " + file + " sha256=" + results.sha256);
}
assert.deepEqual(await fingerprint(), before, "Stored data changed during migration");
assert.match(
  await definition(),
  /if new\.steps_source = 'historical' then\s+if new\.baseline_period_end > public\.business_date\(\)/,
);
results.endVersions = await versions();
assert.equal(results.endVersions.at(-1), version);
results.dataFingerprintUnchanged = true;
results.tablesFingerprinted = tables;
writeFileSync(
  directory + "/baseline-future-start-apply.json",
  JSON.stringify(results, null, 2),
);
console.log(
  "PASS staging migration applied; data fingerprint unchanged; versions",
  results.endVersions.length,
);
