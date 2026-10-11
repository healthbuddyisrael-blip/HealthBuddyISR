// Offline only: prepare the two ordered migrations as one reviewable transaction.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
const directory = ".local-postgres/managed-staging-verification";
const baseline = JSON.parse(
  readFileSync("tests/isolated/applied-migration-hashes.json", "utf8"),
).hashes;
for (const [file, hash] of Object.entries(baseline))
  assert.equal(
    createHash("sha256")
      .update(readFileSync("supabase/migrations/" + file))
      .digest("hex"),
    hash,
  );
const files = [
  "20261011000200_pilot_daily_reporting.sql",
  "20261011000300_reporting_conflict_http.sql",
];
const expected = [
  "2b23aab97a7f4bb22901120fa93ae8bb690c481c53913e9ae71c7804e53c7bb2",
  "090af40b85836db37d9b7362d91739a7857fa2d778c867214e77cb05e9ce0ec7",
];
const required = Object.keys(baseline)
  .map((f) => "'" + f.split("_")[0] + "'")
  .join(",");
const bodies = files.map((f, i) => {
  const bytes = readFileSync("supabase/migrations/" + f);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), expected[i]);
  return bytes
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .replace(/^begin;\s*/i, "")
    .replace(/commit;\s*$/i, "");
});
const contents = `-- Prepared offline. Execution requires explicitly approved target identity and release authorization.
begin;
do $$ begin
  if (select count(*) from supabase_migrations.schema_migrations)<>14
    or (select count(*) from supabase_migrations.schema_migrations where version in (${required}))<>14
    or to_regprocedure('public.reporting_capabilities()') is not null then
    raise exception 'Release requires the exact reviewed schema-14 baseline';
  end if;
end $$;
${bodies[0]}
insert into supabase_migrations.schema_migrations(version,name) values('20261011000200','pilot_daily_reporting');
${bodies[1]}
insert into supabase_migrations.schema_migrations(version,name) values('20261011000300','reporting_conflict_http');
notify pgrst,'reload schema';
commit;
`;
writeFileSync(directory + "/approved-baseline-release.sql", contents);
const result = {
  createdAt: new Date().toISOString(),
  file: "approved-baseline-release.sql",
  sha256: createHash("sha256").update(contents).digest("hex"),
  migrations: files.map((file, i) => ({ file, sha256: expected[i] })),
  networkAccess: false,
  executed: false,
};
writeFileSync(
  directory + "/release-bundle.json",
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result, null, 2));
