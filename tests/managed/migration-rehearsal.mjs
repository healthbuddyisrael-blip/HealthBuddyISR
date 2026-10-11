// Rehearse the compatibility correction against populated managed staging.
// All temporary schema transitions are enclosed in a single rolled-back transaction.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { assertIdentity, sql, directory } from "./staging.mjs";
await assertIdentity();
const file = "supabase/migrations/20261011000300_reporting_conflict_http.sql";
const migration = readFileSync(file, "utf8")
  .replace(/^begin;\s*/i, "")
  .replace(/commit;\s*$/i, "");
const tables = [
  "profiles",
  "coach_trainees",
  "step_targets",
  "pilot_participants",
  "daily_steps",
  "daily_report_revisions",
  "daily_evidence_reviews",
  "pilot_weekly_reports",
  "weekly_coaching_checkins",
];
const aggregate =
  "jsonb_build_object(" +
  tables
    .map(
      (t) =>
        `'${t}',(select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.${t} r)`,
    )
    .join(",") +
  ",'storage',(select jsonb_agg(to_jsonb(r) order by r.id) from storage.objects r))";
const query = `begin;
do $$declare signature text;definition text;begin foreach signature in array array['private.pilot_daily_write_guard()','public.save_daily_report(uuid,date,integer,boolean,boolean,text,integer)','private.review_current_revision()','public.save_pilot_weekly_report(jsonb,integer)'] loop definition:=pg_get_functiondef(signature::regprocedure);execute replace(definition,'PT409','40001');end loop;end $$;
alter table public.daily_reporting_config drop constraint daily_reporting_config_schema_version_check;
update public.daily_reporting_config set schema_version=2;
alter table public.daily_reporting_config add constraint daily_reporting_config_schema_version_check check(schema_version=2);
create temporary table rehearsal_before as select ${aggregate} snapshot;
${migration}
do $$begin if (select snapshot from rehearsal_before) is distinct from ${aggregate} then raise exception 'Managed migration changed historical data';end if;if (public.reporting_capabilities()->>'version')::int<>3 then raise exception 'Migration capability mismatch';end if;end $$;
rollback;`;
await sql(query);
const result = {
  at: new Date().toISOString(),
  status: "PASS",
  migration: file,
  sha256: createHash("sha256").update(readFileSync(file)).digest("hex"),
  preservedTables: tables,
  storageMetadataPreserved: true,
  scope:
    "Version 2 to version 3 on non-empty synthetic managed database; transaction rolled back",
  capabilities: (
    await sql("select public.reporting_capabilities() capabilities")
  )[0].capabilities,
};
writeFileSync(
  directory + "/populated-migration-rehearsal.json",
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result, null, 2));
