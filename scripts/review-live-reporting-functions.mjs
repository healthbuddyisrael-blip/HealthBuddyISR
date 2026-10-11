// Constant SELECTs only, on explicitly named production/staging references.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { token } from "./supabase-management-auth.mjs";
const directory = ".local-postgres/production-prerequisites";
const credential = token();
const signatures = [
  "private.pilot_daily_write_guard()",
  "public.save_daily_report(uuid,date,integer,boolean,boolean,text,integer)",
  "private.review_current_revision()",
  "public.save_pilot_weekly_report(jsonb,integer)",
];
const body = (definition) =>
  definition.match(/AS \$function\$([\s\S]*)\$function\$/i)?.[1]?.trim();
const localBody = (source, name) => {
  const start = source.indexOf("function " + name + "(");
  assert.ok(start >= 0);
  const tail = source.slice(start);
  return tail
    .slice(tail.indexOf("$$") + 2, tail.indexOf("$$", tail.indexOf("$$") + 2))
    .trim();
};
const convert = (s) =>
  s
    .replaceAll("errcode='40001'", "errcode='PT409'")
    .replaceAll("errcode = '40001'", "errcode = 'PT409'");
const production = JSON.parse(
  readFileSync(directory + "/provider-readonly.json"),
);
const productionWeekly =
  production.checks.conflict_definition.data[0].definition;
assert.equal(
  body(productionWeekly),
  localBody(
    readFileSync(
      "supabase/migrations/20261011000100_pilot_weekly_reporting.sql",
      "utf8",
    ),
    "public.save_pilot_weekly_report",
  ),
);
const query =
  "begin read only; select jsonb_build_object('capability',(select schema_version from public.daily_reporting_config),'definitions',(select jsonb_agg(jsonb_build_object('signature',signature,'definition',pg_get_functiondef(signature::regprocedure))) from unnest(array[" +
  signatures.map((s) => "'" + s + "'").join(",") +
  "]) signature)) inspection; commit;";
const r = await fetch(
  "https://api.supabase.com/v1/projects/aemholwekauwfaiotjqg/database/query",
  {
    method: "POST",
    headers: {
      Authorization: "Bearer " + credential,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(25000),
  },
);
assert.ok(r.ok, "Staging read-only function inspection unavailable");
const stage = (await r.json())[0].inspection;
assert.equal(stage.capability, 3);
const migration = readFileSync(
  "supabase/migrations/20261011000200_pilot_daily_reporting.sql",
  "utf8",
);
const checks = stage.definitions.map((f) => {
  const weekly = f.signature === signatures[3];
  const expected = weekly
    ? convert(productionWeekly)
    : convert(localBody(migration, f.signature.split("(")[0]));
  assert.equal(weekly ? f.definition : body(f.definition), expected);
  assert.ok(!body(f.definition).includes("40001"));
  return {
    signature: f.signature,
    status: "PASS",
    comparison: weekly
      ? "Full current production definition, with only explicit conflict code replacement"
      : "Reviewed daily migration function body, with only explicit conflict code replacement",
    sha256: createHash("sha256").update(f.definition).digest("hex"),
  };
});
const result = {
  at: new Date().toISOString(),
  status: "PASS",
  readOnly: true,
  productionModified: false,
  productionWeeklyBodyMatchesOriginalMigration: true,
  stagingCapability: 3,
  checks,
};
writeFileSync(
  directory + "/live-function-review.json",
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result, null, 2));
