import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import {
  assertIdentity,
  management,
  sql,
  secrets,
  persistSecrets,
  client,
  directory,
  literal,
} from "./staging.mjs";

await assertIdentity();
const files = readdirSync("supabase/migrations")
  .filter((f) => f.endsWith(".sql"))
  .sort();
const hashes = JSON.parse(
  readFileSync("tests/isolated/applied-migration-hashes.json", "utf8"),
);
const results = [];
try {
  await sql(
    "create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations(version text primary key, statements text[], name text);",
  );
  const applied = await sql(
    "select version from supabase_migrations.schema_migrations order by version",
  );
  for (const file of files.slice(0, 14)) {
    const contents = readFileSync("supabase/migrations/" + file, "utf8");
    const hash = createHash("sha256").update(contents).digest("hex");
    const expected = hashes.hashes[file];
    assert.ok(expected);
    assert.equal(hash, expected);
    if (!applied.some((v) => v.version === file.split("_")[0])) {
      await sql(
        contents.replace(
          /commit;\s*$/i,
          `insert into supabase_migrations.schema_migrations(version,name) values('${file.split("_")[0]}','${file.slice(15, -4)}'); commit;`,
        ),
      );
      console.log("APPLIED staging " + file);
    }
    results.push({ file, sha256: hash });
  }
  const keys = await management("/api-keys?reveal=true");
  secrets.publishableKey = keys.find((k) => k.type === "publishable")?.api_key;
  secrets.serviceKey =
    keys.find((k) => k.name === "service_role")?.api_key ??
    keys.find((k) => k.type === "secret")?.api_key;
  assert.ok(secrets.publishableKey?.startsWith("sb_publishable_"));
  assert.ok(secrets.serviceKey);
  secrets.testPassword ??= randomBytes(24).toString("base64url") + "!aA2";
  secrets.users ??= {};
  persistSecrets();
  const operator = client(secrets.serviceKey);
  const specs = [
    ["admin", "admin"],
    ["coach", "coach"],
    ["othercoach", "coach"],
    ["trainee", "trainee"],
    ["othertrainee", "trainee"],
  ];
  for (const [name, role] of specs) {
    if (secrets.users[name]) continue;
    const email = `managed-${name}@example.test`;
    const result = await operator.auth.admin.createUser({
      email,
      password: secrets.testPassword,
      email_confirm: true,
      user_metadata: { full_name: "Synthetic " + name },
    });
    if (result.error)
      throw new Error(
        "Synthetic Auth provisioning failed: " + result.error.code,
      );
    secrets.users[name] = { id: result.data.user.id, email, role };
    persistSecrets();
  }
  const u = secrets.users;
  if ((await sql("select count(*)::int n from public.profiles"))[0].n === 0) {
    // Staging-only trusted fixture setup. No RLS policies or Auth checks changed.
    await sql(`begin;
      insert into public.profiles(id,email,full_name,role) values ${specs.map(([name, role]) => `(${literal(u[name].id)},${literal(u[name].email)},${literal("Synthetic " + name)},${literal(role)})`).join(",")};
      insert into public.coach_trainees(coach_id,trainee_id) values (${literal(u.coach.id)},${literal(u.trainee.id)}),(${literal(u.othercoach.id)},${literal(u.othertrainee.id)});
      insert into public.step_targets(trainee_id,created_by,effective_from,target_steps) values (${literal(u.trainee.id)},${literal(u.coach.id)},public.business_date(),3000),(${literal(u.othertrainee.id)},${literal(u.othercoach.id)},public.business_date(),3000);
      set constraints all immediate;
      insert into public.daily_steps(trainee_id,date,steps) values (${literal(u.trainee.id)},'2026-10-04',1234);
      insert into public.pilot_participants(trainee_id,starts_on,created_by) values (${literal(u.trainee.id)},'2026-10-04',${literal(u.admin.id)}),(${literal(u.othertrainee.id)},'2026-10-04',${literal(u.admin.id)});
      commit;`);
  }
  const snapshotQuery = `select jsonb_build_object('profiles',(select jsonb_agg(to_jsonb(p) order by id) from public.profiles p),'assignments',(select jsonb_agg(to_jsonb(p) order by id) from public.coach_trainees p),'targets',(select jsonb_agg(to_jsonb(p) order by id) from public.step_targets p),'enrollment',(select jsonb_agg(to_jsonb(p) order by trainee_id) from public.pilot_participants p),'daily',(select jsonb_agg(to_jsonb(p)-'revision'-'expected_revision'-'screenshot_path'-'created_by'-'created_by_role'-'created_by_name'-'updated_by'-'updated_by_role'-'updated_by_name' order by id) from public.daily_steps p),'weekly',(select jsonb_agg(to_jsonb(p) order by id) from public.pilot_weekly_reports p),'calls',(select jsonb_agg(to_jsonb(p) order by id) from public.weekly_coaching_checkins p)) snapshot`;
  const before = await sql(snapshotQuery);
  writeFileSync(
    directory + "/before-migration.json",
    JSON.stringify(before, null, 2),
  );
  const file = files[14];
  const contents = readFileSync("supabase/migrations/" + file, "utf8");
  if (
    !applied.some((v) => v.version === file.split("_")[0]) &&
    !(
      await sql(
        "select version from supabase_migrations.schema_migrations where version='20261011000200'",
      )
    ).length
  ) {
    await sql(
      contents.replace(
        /commit;\s*$/i,
        `insert into supabase_migrations.schema_migrations(version,name) values('20261011000200','pilot_daily_reporting'); commit;`,
      ),
    );
    console.log("APPLIED staging " + file);
  }
  const after = await sql(snapshotQuery);
  assert.deepEqual(after, before);
  for (const pending of files.slice(15)) {
    if (
      !(
        await sql(
          `select version from supabase_migrations.schema_migrations where version=${literal(pending.split("_")[0])}`,
        )
      ).length
    ) {
      const text = readFileSync("supabase/migrations/" + pending, "utf8");
      await sql(
        text.replace(
          /commit;\s*$/i,
          `insert into supabase_migrations.schema_migrations(version,name) values(${literal(pending.split("_")[0])},${literal(pending.slice(15, -4))});commit;`,
        ),
      );
    }
  }
  const capabilities = await sql(
    "select public.reporting_capabilities() capabilities",
  );
  assert.equal(capabilities[0].capabilities.version, 3);
  await management("/config/auth", "PATCH", {
    hook_before_user_created_enabled: true,
    hook_before_user_created_uri:
      "pg-functions://postgres/private/before_user_created",
    site_url: "https://health-buddy-staging.vercel.app",
    uri_allow_list: "https://health-buddy-staging.vercel.app/**",
  });
  await sql("notify pgrst,'reload schema'");
  const evidence = {
    checkedAt: new Date().toISOString(),
    migrations: [
      ...results,
      { file, sha256: createHash("sha256").update(contents).digest("hex") },
    ],
    preservation: "PASS: complete synthetic baseline rows unchanged",
    capabilities: capabilities[0].capabilities,
    syntheticAuthUsers: specs.length,
    authHookEnabled: true,
  };
  writeFileSync(
    directory + "/migration-results.json",
    JSON.stringify(evidence, null, 2) + "\n",
  );
  console.log(JSON.stringify(evidence, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
