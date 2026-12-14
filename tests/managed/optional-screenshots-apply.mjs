// Applies 20261214000100 to the synthetic STAGING project only (the helper
// refuses any other reference). Function-only migration: every table must be
// byte-identical before and after; the live definitions must match the file.
// Run from the workspace root (C:/Work/Longevity): the staging helper reads
// its secrets relative to the current directory.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { assertIdentity, directory, sql } from "./staging.mjs";

const file = "20261214000100_optional_weekly_screenshots.sql";
const migration = fileURLToPath(
  new URL("../../supabase/migrations/" + file, import.meta.url),
);
await assertIdentity();
const tables = [
  "profiles",
  "coach_trainees",
  "pilot_participants",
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
const storageFingerprint = async () =>
  (
    await sql(
      "select count(*)::text||':'||coalesce(md5(string_agg(name,'|' order by name)),'') as f from storage.objects",
    )
  )[0].f;
const versions = async () =>
  (
    await sql(
      "select version from supabase_migrations.schema_migrations order by version",
    )
  ).map((r) => r.version);
const finalizeDef = async () =>
  (
    await sql(
      "select pg_get_functiondef('public.finalize_weekly_report(uuid,date,date[],integer)'::regprocedure) as d",
    )
  )[0].d;
const grants = async () =>
  (
    await sql(
      "select has_function_privilege('authenticated','public.finalize_weekly_report(uuid,date,date[],integer)','execute') as auth, has_function_privilege('anon','public.finalize_weekly_report(uuid,date,date[],integer)','execute') as anon",
    )
  )[0];

const version = file.split("_")[0];
const contents = readFileSync(migration, "utf8");
const results = {
  at: new Date().toISOString(),
  file,
  sha256: createHash("sha256").update(contents).digest("hex"),
};
results.startVersions = await versions();
assert.equal(results.startVersions.length, 29, "staging must hold 29 migrations");
assert.equal(results.startVersions.at(-1), "20261213000100");
assert.ok(!results.startVersions.includes(version), "already applied");
assert.ok(
  (await finalizeDef()).includes("Evidence missing for reported days"),
  "staging still runs the screenshot gate",
);
const grantsBefore = await grants();
const before = await fingerprint();
const storageBefore = await storageFingerprint();
await sql(
  contents.replace(
    /commit;\s*$/i,
    `insert into supabase_migrations.schema_migrations(version,name) values('${version}','${file.slice(15, -4)}'); commit;`,
  ),
);
await sql("notify pgrst, 'reload schema'");
console.log("APPLIED staging " + file + " sha256=" + results.sha256);
assert.deepEqual(await fingerprint(), before, "Stored data changed during migration");
assert.equal(await storageFingerprint(), storageBefore, "Storage changed");
const def = await finalizeDef();
assert.ok(!def.includes("Evidence missing"), "screenshot gate removed");
assert.ok(def.includes("Unreported days must be acknowledged"), "gap rule kept");
assert.ok(def.includes("Weekly conversation documentation required"), "conversation rule kept");
assert.ok(def.includes("Assigned coach required"), "coach rule kept");
assert.deepEqual(await grants(), grantsBefore, "grants unchanged");
const [cap] = await sql("select public.reporting_capabilities() as c");
assert.equal(cap.c.optional_screenshots, 1);
assert.equal(cap.c.person_delete, 1);
results.capabilities = cap.c;
results.endVersions = await versions();
assert.equal(results.endVersions.length, 30);
assert.equal(results.endVersions.at(-1), version);
results.tablesUnchanged = tables;
results.storageUnchanged = true;
writeFileSync(
  directory + "/optional-screenshots-apply.json",
  JSON.stringify(results, null, 2),
);
console.log(
  `PASS staging migration applied; ${tables.length} tables and storage unchanged; grants unchanged; versions ${results.endVersions.length}`,
);
