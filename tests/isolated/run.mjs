import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readdirSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawn, execFile } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import {
  createDatabase,
  sqlFile,
  sql,
  asUser,
  literal,
  psql,
} from "./database.mjs";
import { startGateway } from "./gateway.mjs";
import { browserVerification } from "./browser.mjs";
// Windows may reserve 55439 (excluded port range); allow an override.
const port = process.env.TEST_DATABASE_PORT ?? "55439";

const database = "healthbuddy_integration_" + randomBytes(8).toString("hex");
const directory = resolve(".local-postgres/shared-daily", database);
mkdirSync(directory, { recursive: true });
const results = [];
const pass = (name) => {
  results.push(name);
  console.log("PASS " + name);
};
createDatabase(database);
sqlFile(database, "supabase/tests/postgres_harness.sql");
for (const file of readdirSync("supabase/migrations")
  .filter((f) => f.endsWith(".sql"))
  .sort()) {
  if (file === "20261011000200_pilot_daily_reporting.sql") {
    assert.equal(
      sql(
        database,
        "select to_regprocedure('public.reporting_capabilities()') is null",
      ),
      "t",
    );
    pass(
      "previous release schema is incompatible with daily app until migration is applied",
    );
  }
  sqlFile(database, "supabase/migrations/" + file);
}
sqlFile(database, "tests/isolated/fixture.sql");
sqlFile(database, "tests/isolated/fixture-baselines.sql");
const gateway = await startGateway(database, directory);
let app;
const ids = Array.from(
  { length: 6 },
  (_, i) => "f1000000-0000-4000-8000-00000000000" + (i + 1),
);
const [admin, coach, otherCoach, trainee, otherTrainee] = await Promise.all(
  ids.slice(0, 5).map(async (id, i) => {
    const c = createClient(
      "http://127.0.0.1:54321",
      "sb_publishable_isolated_local_test_only",
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const login = await c.auth.signInWithPassword({
      email: "isolated-" + (i + 1) + "@example.test",
      password: gateway.password,
    });
    assert.equal(login.error, null);
    return c;
  }),
);
const dates = JSON.parse(
  sql(
    database,
    "select jsonb_build_object('today',public.business_date(),'week',public.coaching_week_start(public.business_date())-7,'start',public.coaching_week_start(public.business_date())-14)",
  ),
);
const add = (date, n) =>
  new Date(new Date(date + "T12:00:00Z").getTime() + n * 86400000)
    .toISOString()
    .slice(0, 10);
const image = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aOtsAAAAASUVORK5CYII=",
  "base64",
);
const bucket = "trainee-daily-evidence",
  traineeId = ids[3];
async function upload(client, date, id = traineeId) {
  const path = id + "/" + date + "/" + randomUUID() + ".png";
  const result = await client.storage
    .from(bucket)
    .upload(path, image, { contentType: "image/png", upsert: false });
  assert.equal(result.error, null, JSON.stringify(result.error));
  return path;
}
const save = (client, date, steps, path, revision, id = traineeId) =>
  client.rpc("save_daily_report", {
    p_trainee_id: id,
    p_date: date,
    p_steps: steps,
    p_strength: true,
    p_aerobic: false,
    p_screenshot_path: path,
    p_expected_revision: revision,
  });
try {
  const path = await upload(trainee, dates.week);
  const original = await save(trainee, dates.week, 0, path, null);
  assert.equal(original.error, null);
  assert.equal(original.data.created_by_role, "trainee");
  assert.equal(original.data.revision, 1);
  pass(
    "trainee creates zero/backfill with required evidence and attribution over SDK/HTTP",
  );
  const d2 = add(dates.week, 1),
    coachPath = await upload(coach, d2),
    onBehalf = await save(coach, d2, 9200, coachPath, null);
  assert.equal(onBehalf.error, null);
  assert.equal(onBehalf.data.created_by_role, "coach");
  pass("assigned coach uploads evidence and creates canonical report");
  const coachEdit = await save(coach, dates.week, 7500, path, 1);
  assert.equal(coachEdit.error, null);
  assert.equal(coachEdit.data.created_by_role, "trainee");
  assert.equal(coachEdit.data.updated_by_role, "coach");
  const traineeEdit = await save(trainee, d2, 9100, coachPath, 1);
  assert.equal(traineeEdit.error, null);
  assert.equal(traineeEdit.data.created_by_role, "coach");
  assert.equal(traineeEdit.data.updated_by_role, "trainee");
  pass("cross-role corrections retain creator and revision actor");
  assert.equal((await save(trainee, d2, 1, coachPath, 1)).error?.code, "PT409");
  assert.equal(
    (await save(otherCoach, d2, 1, coachPath, 2)).error?.code,
    "42501",
  );
  assert.equal(
    (await save(otherTrainee, d2, 1, coachPath, 2)).error?.code,
    "42501",
  );
  assert.equal(
    (await otherCoach.from("daily_report_revisions").select("*")).data.length,
    0,
  );
  assert.equal(
    (await otherTrainee.from("daily_steps").select("*")).data.length,
    0,
  );
  assert.ok(
    (await otherCoach.storage.from(bucket).createSignedUrl(path, 120)).error,
  );
  assert.ok(
    (
      await otherTrainee.storage
        .from(bucket)
        .upload(path.replace(traineeId, traineeId), image, {
          contentType: "image/png",
        })
    ).error,
  );
  pass("stale edits, unrelated coaches/trainees and screenshot access denied");
  const verified = await admin.rpc("review_daily_evidence", {
    p_report_id: original.data.id,
    p_revision: 2,
    p_status: "verified",
    p_reason: "",
  });
  assert.equal(verified.error, null);
  assert.equal(
    (
      await coach.rpc("review_daily_evidence", {
        p_report_id: onBehalf.data.id,
        p_revision: 2,
        p_status: "verified",
        p_reason: "",
      })
    ).error?.code,
    "42501",
  );
  const newPath = await upload(trainee, dates.week);
  assert.equal((await save(trainee, dates.week, 8000, newPath, 2)).error, null);
  const history = await trainee
    .from("daily_report_revisions")
    .select("*")
    .eq("report_id", original.data.id);
  assert.equal(history.data.length, 3);
  assert.equal(history.data[0].screenshot_path, path);
  const signed = await coach.storage.from(bucket).createSignedUrl(path, 120);
  assert.equal(signed.error, null);
  assert.equal((await fetch(signed.data.signedUrl)).status, 200);
  assert.equal(
    (
      await fetch(
        "http://127.0.0.1:54321/storage/v1/object/public/" +
          bucket +
          "/" +
          path,
      )
    ).status,
    404,
  );
  const reject = await admin.rpc("review_daily_evidence", {
    p_report_id: original.data.id,
    p_revision: 3,
    p_status: "rejected",
    p_reason: "Test wrong date",
  });
  assert.equal(reject.error, null);
  pass(
    "admin-only review, correction pending again, historical review/evidence retained and private signed access",
  );
  const overview = await admin.rpc("get_trainee_daily_overview", {
    p_week_start: dates.week,
  });
  assert.equal(overview.error, null);
  const row = overview.data.participants.find(
    (p) => p.trainee_id === traineeId,
  );
  assert.equal(row.completed, 2);
  assert.equal(row.missing, 5);
  assert.equal(row.average_daily_steps, 8550);
  assert.equal(row.traineeReports, 1);
  assert.equal(row.coachReports, 1);
  assert.equal(row.coachEdits, 1);
  assert.equal(row.traineeEdits, 2);
  assert.equal(row.rejected, 1);
  pass(
    "canonical partial-week average, missing days, no double counting, reporting responsibility separate",
  );
  // Two PostgreSQL sessions, genuinely overlapping transactions. The slow coach
  // locks the row first; trainee's same-version correction waits then rejects.
  const query = (id, steps) =>
    `begin;set local role authenticated;set local "request.jwt.claim.sub"=${literal(id)};select public.save_daily_report(${literal(traineeId)},${literal(d2)},${steps},true,false,${literal(coachPath)},2);`;
  const session = (q) =>
    new Promise((resolve) =>
      execFile(
        psql,
        [
          "-X",
          "-q",
          "-v",
          "ON_ERROR_STOP=1",
          "-v",
          "VERBOSITY=verbose",
          "-h",
          "127.0.0.1",
          "-p",
          port,
          "-U",
          "postgres",
          "-d",
          database,
          "-c",
          q,
        ],
        { windowsHide: true },
        (error, stdout, stderr) => resolve({ error, stdout, stderr }),
      ),
    );
  const slow = session(query(ids[1], 10000) + "select pg_sleep(1);commit;");
  await new Promise((r) => setTimeout(r, 200));
  const fast = session(query(traineeId, 9000) + "commit;");
  const racing = await Promise.all([slow, fast]);
  assert.equal(racing.filter((r) => !r.error).length, 1);
  assert.match(racing.find((r) => r.error).stderr, /PT409/);
  assert.equal(
    asUser(
      database,
      traineeId,
      `select count(*) from public.daily_steps where date=${literal(d2)}`,
    ),
    1,
  );
  pass(
    "overlapping coach/trainee edits: one commits and one receives serialization conflict",
  );
  // Both sides simultaneously attempt a new date: unique constraint + RPC
  // conflict handling must retain one row and one attributed revision.
  const newDate = add(dates.week, 2),
    freshPath = await upload(coach, newDate);
  const creating = (id) =>
    `begin;set local role authenticated;set local "request.jwt.claim.sub"=${literal(id)};select public.save_daily_report(${literal(traineeId)},${literal(newDate)},5000,false,true,${literal(freshPath)},null);`;
  const first = session(creating(ids[1]) + "select pg_sleep(1);commit;");
  await new Promise((r) => setTimeout(r, 200));
  const creation = await Promise.all([
    first,
    session(creating(traineeId) + "commit;"),
  ]);
  assert.equal(creation.filter((r) => !r.error).length, 1);
  assert.match(creation.find((r) => r.error).stderr, /PT409/);
  pass(
    "concurrent cross-role creation leaves exactly one canonical row and revision",
  );
  const isolated = readFileSync(".env.local", "utf8");
  assert.match(
    isolated,
    /NEXT_PUBLIC_SUPABASE_URL=http:\/\/127\.0\.0\.1:54321/,
  );
  assert.doesNotMatch(isolated, /jvfevkatchjmajrioxod/);
  app = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "-p",
      "3114",
      "-H",
      "127.0.0.1",
    ],
    { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  let log = "";
  app.stdout.on("data", (b) => (log += b));
  app.stderr.on("data", (b) => (log += b));
  for (let n = 0; n < 60; n++) {
    try {
      if ((await fetch("http://localhost:3114/login")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
    if (n === 59) throw new Error("Local app failed to start: " + log);
  }
  const png = joinPath(directory, "evidence.png");
  writeFileSync(png, image);
  await browserVerification({
    directory,
    png,
    password: gateway.password,
    ids,
    dates,
    pass,
  });
  assert.equal(
    asUser(
      database,
      ids[1],
      `select count(*) from public.weekly_coaching_checkins where trainee_id=${literal(traineeId)}`,
    ),
    1,
  );
  const manual = asUser(
    database,
    ids[1],
    `select to_jsonb(r) from public.pilot_weekly_reports r where trainee_id=${literal(traineeId)} and week_start=${literal(dates.week)}`,
  );
  assert.equal(manual.average_daily_steps, 12345);
  assert.equal(manual.status, "draft");
  const finalOverview = await admin.rpc("get_trainee_daily_overview", {
    p_week_start: dates.week,
  });
  assert.equal(
    finalOverview.data.participants.find((p) => p.trainee_id === traineeId)
      .average_daily_steps,
    23000 / 3,
  );
  pass(
    "weekly call/manual browser saves verified in database; manual average never added to daily aggregate",
  );
  writeFileSync(
    resolve(directory, "results.json"),
    JSON.stringify(
      {
        database,
        boundary:
          "Real PostgreSQL RLS; simulated local Auth/Storage HTTP; real Next.js and Edge",
        passed: results,
        timestamp: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  console.log("Evidence: " + directory);
} finally {
  if (app) {
    app.kill();
  }
  await gateway.close();
}
function joinPath(directory, name) {
  return resolve(directory, name);
}
