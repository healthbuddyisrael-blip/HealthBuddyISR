// Applies 20261213000100 to the synthetic STAGING project only (the helper
// refuses any other reference). Proves every table except pilot_participants
// is byte-identical, and that pilot_participants only GAINED the backfill rows
// (onboarded, programme running, never enrolled) - no existing row changed.
// Staging first ran the unreleased Sunday-based draft (98c79da) of this
// version: then the final, idempotent file is re-applied in place (upgrade
// path; the existing history row is kept) and the live definitions must
// match the final file.
// Run from the workspace root (C:/Work/Longevity): the staging helper reads
// its secrets relative to the current directory.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { assertIdentity, directory, sql } from "./staging.mjs";

const file = "20261213000100_baseline_auto_enrollment.sql";
const migration = fileURLToPath(
  new URL("../../supabase/migrations/" + file, import.meta.url),
);
await assertIdentity();
const tables = [
  "profiles",
  "coach_trainees",
  "daily_steps",
  "daily_report_revisions",
  "daily_evidence_reviews",
  "step_targets",
  "activity_baselines",
  "pilot_weekly_reports",
  "weekly_coaching_checkins",
  "weekly_report_finalizations",
  "weekly_report_finalization_events",
  "alert_resolutions",
];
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
const enrollments = async () =>
  (
    await sql(
      "select trainee_id::text as id,starts_on::text as s,ends_on::text as e,created_by::text as by,created_at::text as at from public.pilot_participants order by trainee_id",
    )
  ).map((r) => JSON.stringify(r));
// Who the backfill should enroll, computed before applying it.
const expectedNew = async () =>
  (
    await sql(
      `select b.trainee_id::text as id,b.program_start::text as s,b.program_end::text as e,p.email
       from public.activity_baselines b join public.profiles p on p.id=b.trainee_id and p.role='trainee'
       where b.program_end>=public.business_date() and not exists(select 1 from public.pilot_participants m where m.trainee_id=b.trainee_id)
       order by b.trainee_id`,
    )
  );
const versions = async () =>
  (
    await sql(
      "select version from supabase_migrations.schema_migrations order by version",
    )
  ).map((r) => r.version);

const before = await fingerprint();
const enrolledBefore = await enrollments();
const startVersions = await versions();
const version = file.split("_")[0];
const results = { at: new Date().toISOString(), file, startVersions };
const contents = readFileSync(migration, "utf8");
results.sha256 = createHash("sha256").update(contents).digest("hex");
const liveTrigger = async () =>
  (
    await sql(
      "select coalesce((select pg_get_functiondef('private.enroll_after_baseline()'::regprocedure)),'') as d",
    )
  )[0].d;
if (startVersions.includes(version)) {
  // Upgrade path from the draft: re-apply the final file (idempotent).
  results.upgradedFrom = (await liveTrigger()).includes("coaching_week_start")
    ? "draft 98c79da (Sunday start)"
    : "final (re-run)";
  results.expectedBackfill = await expectedNew();
  await sql(contents);
  await sql("notify pgrst, 'reload schema'");
  console.log("RE-APPLIED staging " + file + " over " + results.upgradedFrom);
} else {
  assert.equal(
    startVersions.at(-1) < version,
    true,
    "Migration order on staging is unexpected",
  );
  results.expectedBackfill = await expectedNew();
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
const enrolledAfter = await enrollments();
for (const row of enrolledBefore)
  assert.ok(enrolledAfter.includes(row), "existing enrollment changed: " + row);
const added = enrolledAfter
  .filter((r) => !enrolledBefore.includes(r))
  .map((r) => JSON.parse(r));
if (results.expectedBackfill) {
  assert.deepEqual(
    added.map((r) => [r.id, r.s, r.e]),
    results.expectedBackfill.map((r) => [r.id, r.s, r.e]),
    "backfill enrolled exactly the onboarded, never-enrolled trainees",
  );
}
assert.ok(
  (await liveTrigger()).includes("new.program_start, new.program_end"),
  "live trigger is the final exact-date version",
);
const [constraint] = await sql(
  "select count(*)::int as n from pg_constraint where conrelid='public.pilot_participants'::regclass and pg_get_constraintdef(oid) like '%dow%'",
);
assert.equal(constraint.n, 0, "Sunday-only constraint removed");
const [overview] = await sql(
  "select position('coalesce(b.program_end,p_week_start+6)' in pg_get_functiondef('public.get_weekly_coaching_overview(date,text,integer)'::regprocedure))>0 as ok",
);
assert.equal(overview.ok, true, "overview bounded by programme end");
const [trigger] = await sql(
  "select count(*)::int as n from pg_trigger where tgname='activity_baseline_enroll' and not tgisinternal",
);
assert.equal(trigger.n, 1, "trigger installed");
results.backfilled = added;
results.endVersions = await versions();
assert.equal(results.endVersions.at(-1), version);
results.otherTablesUnchanged = tables;
writeFileSync(
  directory + "/baseline-auto-enrollment-apply.json",
  JSON.stringify(results, null, 2),
);
console.log(
  `PASS staging migration applied; ${tables.length} tables unchanged; existing enrollments unchanged; backfilled ${added.length}; versions ${results.endVersions.length}`,
);
