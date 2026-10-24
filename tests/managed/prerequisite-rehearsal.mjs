// Managed STAGING only (staging.mjs allowlists the synthetic staging project).
// Rehearses 20261022000100_admin_weekly_detail.sql and
// 20261022000200_trainee_baseline_prerequisite.sql:
//   before — fingerprint data (pre-existing columns), record released results
//   apply  — apply both reviewed migrations once, in order, with history rows
//   after  — data unchanged, released results unchanged, enforcement through
//            hosted PostgREST (HTTP 428 / PT428), new admin RPCs admin-only
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import {
  assertIdentity,
  sql,
  login,
  client,
  secrets,
  directory,
  url,
} from "./staging.mjs";

await assertIdentity();
const phase = process.argv[2];
if (!["before", "apply", "after"].includes(phase))
  throw new Error("Explicit phase required: before | apply | after");
const files = [
  "20261022000100_admin_weekly_detail.sql",
  "20261022000200_trainee_baseline_prerequisite.sql",
];
const contents = files.map((f) =>
  readFileSync("supabase/migrations/" + f, "utf8"),
);
const hashes = contents.map((c) =>
  createHash("sha256").update(c).digest("hex"),
);
// Pre-existing columns only, so the added audit columns do not change it.
const tables = {
  profiles: "*",
  coach_trainees: "*",
  step_targets: "*",
  pilot_participants: "*",
  daily_steps: "*",
  daily_report_revisions: "*",
  daily_evidence_reviews: "*",
  pilot_weekly_reports: "*",
  weekly_coaching_checkins: "*",
  weekly_report_finalizations: "*",
  weekly_report_finalization_events: "*",
  activity_baselines:
    "trainee_id,baseline_average_daily_steps,baseline_strength_sessions_per_week,baseline_cardio_sessions_per_week,baseline_period_start,baseline_period_end,program_start,program_end,steps_source,created_at",
};
async function fingerprint() {
  const out = {};
  for (const [table, columns] of Object.entries(tables)) {
    const [row] = await sql(
      `select count(*)::int as rows, md5(coalesce(string_agg(t::text,'|' order by t::text),'')) as md5 from (select ${columns} from public.${table}) t`,
    );
    out[table] = row;
  }
  const [objects] = await sql(
    "select count(*)::int as rows, md5(coalesce(string_agg(bucket_id||'/'||name,'|' order by name),'')) as md5 from storage.objects",
  );
  out["storage.objects"] = objects;
  return out;
}
async function released() {
  const admin = await login(secrets.users.admin.email);
  const [w] = await sql(
    "select (public.coaching_week_start(public.business_date())-7)::text as w",
  );
  const out = {};
  for (const [name, args] of [
    ["get_admin_coach_analytics", { p_range_days: 7 }],
    ["get_admin_coach_analytics", { p_range_days: 30 }],
    ["get_admin_week_analytics", { p_week_start: w.w }],
    [
      "get_admin_coach_detail",
      { p_coach_id: secrets.users.coach.id, p_range_days: 7 },
    ],
  ]) {
    const r = await admin.rpc(name, args);
    assert.equal(r.error, null, name + JSON.stringify(r.error));
    out[name + JSON.stringify(args)] = r.data;
  }
  return out;
}
const versions = async () =>
  (
    await sql(
      "select version from supabase_migrations.schema_migrations order by version",
    )
  ).map((r) => r.version);

if (phase === "before") {
  const v = await versions();
  assert.equal(v.at(-1), "20261021000100", "expected 18-migration baseline");
  const snapshot = {
    at: new Date().toISOString(),
    hashes,
    data: await fingerprint(),
    released: await released(),
  };
  writeFileSync(
    directory + "/prerequisite-before.json",
    JSON.stringify(snapshot, null, 2),
  );
  console.log("PASS before snapshot " + JSON.stringify(snapshot.data));
}

if (phase === "apply") {
  const before = JSON.parse(
    readFileSync(directory + "/prerequisite-before.json", "utf8"),
  );
  assert.deepEqual(before.hashes, hashes, "migrations changed since review");
  assert.equal((await versions()).at(-1), "20261021000100");
  for (const [i, file] of files.entries()) {
    await sql(
      contents[i].replace(
        /commit;\s*$/i,
        `insert into supabase_migrations.schema_migrations(version,name) values('${file.split("_")[0]}','${file.slice(15, -4)}'); commit;`,
      ),
    );
    console.log("APPLIED staging " + file + " sha256=" + hashes[i]);
  }
  await sql("notify pgrst, 'reload schema'");
  assert.equal((await versions()).at(-1), "20261022000200");
}

if (phase === "after") {
  const before = JSON.parse(
    readFileSync(directory + "/prerequisite-before.json", "utf8"),
  );
  const checks = [];
  const pass = (name) => {
    checks.push(name);
    console.log("PASS " + name);
  };
  assert.equal((await versions()).at(-1), "20261022000200");
  assert.deepEqual(await fingerprint(), before.data, "data unchanged");
  pass("all application tables and Storage objects unchanged");
  assert.deepEqual(await released(), before.released);
  pass("released 7/30-day and weekly admin analytics return identical results");
  const [legacy] = await sql(
    "select count(*)::int as n from public.activity_baselines where created_by is null and created_by_role is null",
  );
  pass(`pre-existing baselines keep an unrecorded author (${legacy.n} rows)`);

  // Enforcement through hosted PostgREST: othertrainee has no baseline.
  const t = secrets.users.othertrainee.id;
  const [state] = await sql(
    `select exists(select 1 from public.activity_baselines where trainee_id='${t}') as has, public.business_date()::text as today`,
  );
  assert.equal(state.has, false, "fixture trainee must lack a baseline");
  const companion = await login(secrets.users.othercoach.email);
  const target = await companion.rpc("set_today_step_target", {
    p_trainee_id: t,
    p_target_steps: 9000,
  });
  assert.equal(target.error?.code, "PT428");
  const trainee = await login(secrets.users.othertrainee.email);
  const report = await trainee.rpc("save_daily_report", {
    p_trainee_id: t,
    p_date: state.today,
    p_steps: 1000,
    p_strength: false,
    p_aerobic: false,
    p_screenshot_path: null,
    p_expected_revision: null,
  });
  assert.equal(report.error?.code, "PT428");
  const own = await trainee.rpc("create_activity_baseline", {
    p_trainee_id: t,
    p_program_start: state.today,
    p_program_end: state.today,
    p_manual_steps: 1,
    p_strength: 0,
    p_cardio: 0,
  });
  assert.ok(own.error, "trainee cannot create own baseline");
  const upload = await trainee.storage
    .from("trainee-daily-evidence")
    .upload(
      `${t}/${state.today}/${randomUUID()}.png`,
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      {
        contentType: "image/png",
      },
    );
  assert.ok(upload.error, "evidence upload refused");
  // Raw HTTP status from hosted PostgREST (no retry loop for PT428).
  const { data: session } = await companion.auth.getSession();
  const raw = await fetch(`${url}/rest/v1/rpc/set_today_step_target`, {
    method: "POST",
    headers: {
      apikey: secrets.publishableKey,
      Authorization: "Bearer " + session.session.access_token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_trainee_id: t, p_target_steps: 9000 }),
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(raw.status, 428);
  assert.deepEqual(await fingerprint(), before.data, "refusals wrote nothing");
  pass(
    "hosted PostgREST refuses companion and trainee writes without baseline (HTTP 428 / PT428), own-baseline and evidence upload; nothing written",
  );

  const [w] = await sql(
    "select (public.coaching_week_start(public.business_date())-7)::text as w",
  );
  const admin = await login(secrets.users.admin.email);
  const detail = await admin.rpc("get_admin_coach_week_detail", {
    p_coach_id: secrets.users.coach.id,
    p_week_start: w.w,
  });
  assert.equal(detail.error, null);
  assert.equal(detail.data.week_start, w.w);
  const traineeWeek = await admin.rpc("get_admin_trainee_week_analytics", {
    p_coach_id: secrets.users.coach.id,
    p_trainee_id: secrets.users.trainee.id,
    p_week_start: w.w,
  });
  assert.equal(traineeWeek.error, null);
  const denied = await companion.rpc("get_admin_coach_week_detail", {
    p_coach_id: secrets.users.coach.id,
    p_week_start: w.w,
  });
  assert.equal(denied.error?.code, "42501");
  const anon = await client().rpc("get_admin_coach_week_detail", {
    p_coach_id: secrets.users.coach.id,
    p_week_start: w.w,
  });
  assert.ok(anon.error);
  pass(
    "admin weekly companion/trainee RPCs work for admin; companion and anonymous denied",
  );
  writeFileSync(
    directory + "/prerequisite-migration-results.json",
    JSON.stringify(
      { at: new Date().toISOString(), files, hashes, checks },
      null,
      2,
    ),
  );
}
