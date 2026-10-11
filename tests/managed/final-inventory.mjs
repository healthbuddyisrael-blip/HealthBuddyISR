// Staging database checks plus read-only production deployment metadata.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import {
  assertIdentity,
  sql,
  management,
  reference,
  directory,
  secrets,
} from "./staging.mjs";
await assertIdentity();
const capabilities = (
  await sql("select public.reporting_capabilities() capabilities")
)[0].capabilities;
assert.equal(capabilities.version, 3);
const migrations = await sql(
  "select version from supabase_migrations.schema_migrations order by version",
);
assert.equal(migrations.length, 16);
const buckets = await sql(
  "select id,public,file_size_limit,allowed_mime_types from storage.buckets where id in ('trainee-daily-evidence','pilot-step-evidence') order by id",
);
assert.ok(buckets.every((b) => !b.public));
const users = (
  await sql(
    "select count(*)::int total,count(*) filter(where email not like '%@example.test')::int non_synthetic from auth.users",
  )
)[0];
assert.equal(users.non_synthetic, 0);
const counts = (
  await sql(
    "select (select count(*) from public.daily_steps)::int daily_reports,(select count(*) from public.daily_report_revisions)::int revisions,(select count(*) from public.daily_evidence_reviews)::int reviews,(select count(*) from public.pilot_weekly_reports)::int weekly_reports,(select count(*) from public.weekly_coaching_checkins)::int weekly_calls,(select count(*) from storage.objects)::int storage_objects",
  )
)[0];
const auth = await management("/config/auth");
assert.equal(auth.hook_before_user_created_enabled, true);
assert.equal(auth.site_url, secrets.appURL);
const cli = ".npm-cache/_npx/69f9afb961c37556/node_modules/vercel/dist/vc.js";
const deployments = JSON.parse(
  execFileSync(
    process.execPath,
    [
      cli,
      "api",
      "/v6/deployments?projectId=prj_bklAVENLvlS19AuDlcxoiXQqYNaX&limit=1",
      "-X",
      "GET",
      "--scope",
      "hb-95c1",
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ),
);
const latest = deployments.deployments[0];
const result = {
  at: new Date().toISOString(),
  status: "PASS",
  stagingRef: reference,
  capabilities,
  migrations: migrations.map((m) => m.version),
  buckets,
  syntheticAuthUsers: users.total,
  counts,
  authHookEnabled: true,
  authSiteURL: auth.site_url,
  productionDeploymentMetadata: {
    id: latest.uid,
    state: latest.state,
    url: latest.url,
    matchesRecordedBaseline: latest.uid === "dpl_FRgSMjxcVDYhgRFGU2KjfQtWoKUr",
  },
  productionDatabaseAccessed: false,
  productionModified: false,
};
writeFileSync(
  directory + "/final-inventory.json",
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result, null, 2));
