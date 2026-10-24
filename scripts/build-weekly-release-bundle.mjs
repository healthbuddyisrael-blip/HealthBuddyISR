// Offline only: wrap migration 20261020000100 in a baseline guard so the same
// reviewed transaction runs on staging and (after authorization) production.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";

const directory = ".local-postgres/weekly-release";
mkdirSync(directory, { recursive: true });
const file = "20261020000100_weekly_report_workflow.sql";
const expected =
  "31ea9ea0631dc7885bde9c3958dd68a7e5a1984b5bf4e633d44e6945f008f88a";
const sha = (b) => createHash("sha256").update(b).digest("hex");
const bytes = readFileSync("supabase/migrations/" + file);
assert.equal(sha(bytes), expected, "Reviewed migration changed");
const baseline = readdirSync("supabase/migrations")
  .filter((f) => f.endsWith(".sql") && f !== file)
  .sort()
  .map((f) => f.split("_")[0]);
assert.equal(baseline.length, 16);
const body = bytes
  .toString("utf8")
  .replace(/^﻿/, "")
  .replace(/^begin;\s*/i, "")
  .replace(/notify pgrst, 'reload schema';\s*commit;\s*$/i, "");
assert.ok(!/^\s*commit;/im.test(body), "Unexpected inner commit");
const contents = `-- Prepared offline. Run only against an explicitly authorized target.
begin;
do $$ begin
  if (select count(*) from supabase_migrations.schema_migrations)<>16
    or (select count(*) from supabase_migrations.schema_migrations where version in (${baseline.map((v) => "'" + v + "'").join(",")}))<>16
    or (public.reporting_capabilities()->>'version')::int<>3
    or public.reporting_capabilities() ? 'weekly_workflow' then
    raise exception 'Release requires the exact reviewed 16-migration baseline';
  end if;
end $$;
${body}
insert into supabase_migrations.schema_migrations(version,name) values('20261020000100','weekly_report_workflow');
notify pgrst, 'reload schema';
commit;
`;
writeFileSync(directory + "/weekly-release.sql", contents);
const result = {
  createdAt: new Date().toISOString(),
  file: directory + "/weekly-release.sql",
  sha256: sha(contents),
  migration: { file, sha256: expected },
  baselineVersions: baseline,
};
writeFileSync(directory + "/weekly-release.json", JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
