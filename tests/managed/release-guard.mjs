import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { assertIdentity, sql, directory } from "./staging.mjs";
await assertIdentity();
const before = await sql(
  "select version from supabase_migrations.schema_migrations order by version",
);
await assert.rejects(
  () => sql(readFileSync(directory + "/approved-baseline-release.sql", "utf8")),
  /Release requires the exact reviewed schema-14 baseline/,
);
assert.deepEqual(
  await sql(
    "select version from supabase_migrations.schema_migrations order by version",
  ),
  before,
);
assert.equal(
  (await sql("select public.reporting_capabilities() capabilities"))[0]
    .capabilities.version,
  3,
);
const result = {
  at: new Date().toISOString(),
  status: "PASS",
  check:
    "Release bundle fails closed on an already-migrated schema; migration history/capability unchanged",
};
writeFileSync(
  directory + "/release-guard-results.json",
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result));
