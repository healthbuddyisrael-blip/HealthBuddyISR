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
assert.equal(
  readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).length,
  16,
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
