// Staging-only transactional reconstruction of schema 14, followed by the exact
// two release migrations. ROLLBACK retains the complete current staged history.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { assertIdentity, sql, directory } from "./staging.mjs";
await assertIdentity();
const legacy = [
  "profiles",
  "coach_trainees",
  "step_targets",
  "pilot_participants",
  "daily_steps",
  "pilot_weekly_reports",
  "weekly_coaching_checkins",
];
const all = [...legacy, "daily_report_revisions", "daily_evidence_reviews"];
const additions = [
  "screenshot_path",
  "revision",
  "expected_revision",
  "created_by",
  "created_by_role",
  "created_by_name",
  "updated_by",
  "updated_by_role",
  "updated_by_name",
];
const fingerprint = (tables, strip = false) =>
  "jsonb_build_object(" +
  tables
    .map((t) =>
      `'${t}',(select jsonb_agg(${strip && t === "daily_steps" ? "to_jsonb(r)" + additions.map((c) => `-'${c}'`).join("") : "to_jsonb(r)"} order by r.id) from public.${t} r)`.replace(
        "order by r.id",
        "order by to_jsonb(r)::text",
      ),
    )
    .join(",") +
  ",'storage',(select jsonb_agg(to_jsonb(r) order by r.id) from storage.objects r))";
const before = (await sql("select " + fingerprint(all) + " snapshot"))[0]
  .snapshot;
const old = readFileSync(
  "supabase/migrations/20261011000100_pilot_weekly_reporting.sql",
  "utf8",
);
const guard = old
  .slice(
    old.indexOf("create function private.pilot_daily_write_guard()"),
    old.indexOf("create trigger pilot_daily_write_guard"),
  )
  .replace("create function", "create or replace function");
const migrations = [
  "20261011000200_pilot_daily_reporting.sql",
  "20261011000300_reporting_conflict_http.sql",
];
const contents = migrations.map((f) =>
  readFileSync("supabase/migrations/" + f, "utf8")
    .replace(/^\uFEFF/, "")
    .replace(/^begin;\s*/i, "")
    .replace(/commit;\s*$/i, ""),
);
const functions = [
  "public.save_daily_report(uuid,date,integer,boolean,boolean,text,integer)",
  "public.review_daily_evidence(uuid,integer,text,text)",
  "public.get_trainee_daily_overview(date,integer,uuid)",
  "public.reporting_capabilities()",
  "private.can_report_daily(uuid)",
  "private.trainee_evidence_access(text,boolean)",
  "private.lock_daily_enrollment(uuid,date)",
  "private.lock_daily_evidence(text)",
  "private.record_daily_revision()",
  "private.review_current_revision()",
  "private.daily_enrollment_history_guard()",
];
const bundleMode = process.argv[2] === "bundle";
const bundle = bundleMode
  ? readFileSync(directory + "/approved-baseline-release.sql", "utf8")
      .replace(/^--[^\n]*\n/, "")
      .replace(/^begin;\s*/i, "")
      .replace(/commit;\s*$/i, "")
  : null;
const query = `begin;
drop trigger daily_revision_append on public.daily_steps;
drop trigger daily_enrollment_history_guard on public.pilot_participants;
drop policy coach_daily_insert on public.daily_steps;drop policy coach_daily_update on public.daily_steps;
drop policy trainee_evidence_read on storage.objects;drop policy trainee_evidence_insert on storage.objects;
drop table public.daily_evidence_reviews;drop table public.daily_report_revisions;drop table public.daily_reporting_config;
${functions.map((f) => "drop function " + f + ";").join("\n")}
alter table public.daily_steps ${additions.map((c) => "drop column " + c).join(",")};
${guard}
insert into storage.buckets(id,name,public) values('rehearsal-evidence-holding','rehearsal-evidence-holding',false);
update storage.objects set bucket_id='rehearsal-evidence-holding' where bucket_id='trainee-daily-evidence';
update storage.buckets set id='rehearsal-evidence-archive',name='rehearsal-evidence-archive' where id='trainee-daily-evidence';
create temporary table baseline_before as select ${fingerprint(legacy)} snapshot;
${bundleMode ? "delete from supabase_migrations.schema_migrations where version in('20261011000200','20261011000300');\n" + bundle : contents[0] + "\n" + contents[1]}
do $$begin if (select snapshot from baseline_before) is distinct from ${fingerprint(legacy, true)} then raise exception 'Conflict migration altered baseline records';end if;end $$;
rollback;`;
await sql(query);
const after = (await sql("select " + fingerprint(all) + " snapshot"))[0]
  .snapshot;
assert.deepEqual(
  after,
  before,
  "Transactional rehearsal must retain all current revisions, reviews, weekly data and storage metadata",
);
const result = {
  at: new Date().toISOString(),
  status: "PASS",
  scope:
    "Exact migrations 15 and 16 on a transactionally reconstructed populated schema-14 baseline; entire rehearsal rolled back",
  preservedTables: legacy,
  preservedCounts: Object.fromEntries(
    all.map((t) => [t, before[t]?.length ?? 0]),
  ),
  storageObjectsPreserved: before.storage.length,
  migrations: migrations.map((f) => ({
    file: f,
    sha256: createHash("sha256")
      .update(readFileSync("supabase/migrations/" + f))
      .digest("hex"),
  })),
  productionModified: false,
  releaseBundleSHA256: bundleMode
    ? createHash("sha256")
        .update(readFileSync(directory + "/approved-baseline-release.sql"))
        .digest("hex")
    : null,
};
writeFileSync(
  directory +
    (bundleMode
      ? "/release-bundle-rehearsal.json"
      : "/baseline-migration-rehearsal.json"),
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result, null, 2));
