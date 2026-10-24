// Managed STAGING only (staging.mjs allowlists the synthetic staging project).
// Rehearses 20261021000100_admin_weekly_analytics.sql:
//   before — fingerprint data, record released 7/30-day admin RPC results
//   apply  — apply the reviewed migration once and record migration history
//   after  — data unchanged, released RPC results unchanged, new RPC admin-only
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import {
  assertIdentity,
  sql,
  login,
  client,
  secrets,
  directory,
} from "./staging.mjs";

await assertIdentity();
const phase = process.argv[2];
if (!["before", "apply", "after"].includes(phase))
  throw new Error("Explicit phase required: before | apply | after");
const file = "20261021000100_admin_weekly_analytics.sql";
const contents = readFileSync("supabase/migrations/" + file, "utf8");
const sha256 = createHash("sha256").update(contents).digest("hex");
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
  "activity_baselines",
  "weekly_report_finalizations",
  "weekly_report_finalization_events",
];
async function fingerprint() {
  const out = {};
  for (const table of tables) {
    const [row] = await sql(
      `select count(*)::int as rows, md5(coalesce(string_agg(t::text,'|' order by t::text),'')) as md5 from public.${table} t`,
    );
    out[table] = row;
  }
  return out;
}
async function released() {
  const admin = await login(secrets.users.admin.email);
  const out = {};
  for (const range of [7, 30]) {
    const r = await admin.rpc("get_admin_coach_analytics", {
      p_range_days: range,
      p_search: "",
      p_page: 1,
    });
    assert.equal(r.error, null, JSON.stringify(r.error));
    out[range] = r.data;
  }
  return out;
}
const applied = async () =>
  (
    await sql(
      `select count(*)::int as n from supabase_migrations.schema_migrations where version='${file.split("_")[0]}'`,
    )
  )[0].n === 1;

if (phase === "before") {
  assert.equal(await applied(), false, "Migration already applied");
  const snapshot = {
    at: new Date().toISOString(),
    migrationSHA256: sha256,
    data: await fingerprint(),
    released: await released(),
  };
  writeFileSync(
    directory + "/progress-before.json",
    JSON.stringify(snapshot, null, 2),
  );
  console.log("PASS before snapshot", JSON.stringify(snapshot.data));
}

if (phase === "apply") {
  const before = JSON.parse(
    readFileSync(directory + "/progress-before.json", "utf8"),
  );
  assert.equal(
    before.migrationSHA256,
    sha256,
    "Migration changed since review",
  );
  assert.equal(await applied(), false, "Migration already applied");
  const versions = (
    await sql(
      "select version from supabase_migrations.schema_migrations order by version",
    )
  ).map((r) => r.version);
  assert.equal(versions.length, 17);
  assert.equal(versions.at(-1), "20261020000100");
  // Same pattern as tests/managed/prepare.mjs: history row inside the
  // migration's own transaction; the schema cache is reloaded afterwards.
  await sql(
    contents.replace(
      /commit;\s*$/i,
      `insert into supabase_migrations.schema_migrations(version,name) values('${file.split("_")[0]}','${file.slice(15, -4)}'); commit;`,
    ),
  );
  await sql("notify pgrst, 'reload schema'");
  assert.equal(await applied(), true);
  console.log("APPLIED staging " + file + " sha256=" + sha256);
}

if (phase === "after") {
  const before = JSON.parse(
    readFileSync(directory + "/progress-before.json", "utf8"),
  );
  const checks = [];
  const pass = (name) => {
    checks.push(name);
    console.log("PASS " + name);
  };
  assert.equal(await applied(), true);
  assert.deepEqual(await fingerprint(), before.data, "data unchanged");
  pass("all application tables byte-identical (row counts and md5)");
  const now = await released();
  for (const range of [7, 30])
    assert.deepEqual(
      now[range],
      before.released[range],
      `released ${range}-day admin analytics unchanged`,
    );
  pass("released 7/30-day admin analytics return identical results");
  const [fn] = await sql(
    "select p.prosecdef as definer, has_function_privilege('anon',p.oid,'execute') as anon, has_function_privilege('service_role',p.oid,'execute') as service from pg_proc p where p.oid='public.get_admin_week_analytics(date,text,integer)'::regprocedure",
  );
  assert.deepEqual(fn, { definer: false, anon: false, service: false });
  pass("new RPC is security invoker; no anon/service_role execute");
  const week = (
    await sql(
      "select (public.coaching_week_start(public.business_date())-7)::text as w, public.coaching_week_start(public.business_date())::text as c",
    )
  )[0];
  const admin = await login(secrets.users.admin.email);
  const last = await admin.rpc("get_admin_week_analytics", {
    p_week_start: week.w,
    p_search: "",
    p_page: 1,
  });
  assert.equal(last.error, null, JSON.stringify(last.error));
  assert.equal(last.data.week_start, week.w);
  assert.equal(last.data.complete, true);
  const current = await admin.rpc("get_admin_week_analytics", {
    p_week_start: week.c,
  });
  assert.equal(current.error, null);
  assert.equal(current.data.complete, false);
  const future = await admin.rpc("get_admin_week_analytics", {
    p_week_start: new Date(Date.parse(week.c + "T12:00:00Z") + 7 * 864e5)
      .toISOString()
      .slice(0, 10),
  });
  assert.equal(future.error?.code, "22023");
  pass(
    "admin reads last/current week through hosted PostgREST; future week rejected",
  );
  for (const name of ["coach", "trainee"]) {
    const session = await login(secrets.users[name].email);
    const r = await session.rpc("get_admin_week_analytics", {
      p_week_start: week.w,
    });
    assert.equal(r.error?.code, "42501", name + " denied");
  }
  const anon = await client().rpc("get_admin_week_analytics", {
    p_week_start: week.w,
  });
  assert.ok(anon.error, "anonymous denied");
  pass("student companion, trainee and anonymous callers denied");
  writeFileSync(
    directory + "/progress-migration-results.json",
    JSON.stringify(
      {
        at: new Date().toISOString(),
        migration: file,
        sha256,
        checks,
        lastWeekSummary: last.data.summary,
      },
      null,
      2,
    ),
  );
}
