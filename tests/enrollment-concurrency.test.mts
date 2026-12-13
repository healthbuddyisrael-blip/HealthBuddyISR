import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";

const database = process.env.TEST_DATABASE_NAME;
assert.ok(
  ["127.0.0.1", "localhost", "::1"].includes(
    process.env.TEST_DATABASE_HOST ?? "127.0.0.1",
  ),
  "Local database only",
);
if (!database?.startsWith("healthbuddy_auth_"))
  throw new Error(
    "Use a disposable healthbuddy_auth_* PostgreSQL database only",
  );
const executable = process.env.TEST_PSQL_PATH ?? "psql";
const args = [
  "-X",
  "-q",
  "-t",
  "-A",
  "-h",
  process.env.TEST_DATABASE_HOST ?? "127.0.0.1",
  "-p",
  process.env.TEST_DATABASE_PORT ?? "55439",
  "-U",
  "postgres",
  "-d",
  database,
  "-v",
  "ON_ERROR_STOP=1",
];
function sql(query: string) {
  const result = spawnSync(executable, args, {
    input: query,
    encoding: "utf8",
    windowsHide: true,
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
function session(query: string) {
  const child = spawn(executable, args, { windowsHide: true });
  let output = "",
    error = "";
  let readySignal: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    readySignal = resolve;
  });
  child.stdout.on("data", (chunk) => {
    output += String(chunk);
    if (output.includes("READY")) readySignal();
  });
  child.stderr.on("data", (chunk) => {
    error += String(chunk);
  });
  const done = new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => {
      readySignal();
      if (code === 0) resolve();
      else reject(new Error(error));
    });
  });
  child.stdin.end(query);
  return { ready, done };
}
const admin = "72000000-0000-4000-8000-000000000001",
  coach = "72000000-0000-4000-8000-000000000002",
  trainee = "72000000-0000-4000-8000-000000000003";
function setup() {
  sql(`begin;
    insert into auth.users(id,email,email_confirmed_at) values('${admin}','enroll-race-admin@example.test',now()),('${coach}','enroll-race-coach@example.test',now()),('${trainee}','enroll-race-trainee@example.test',now());
    insert into public.profiles(id,email,full_name,role) values('${admin}','enroll-race-admin@example.test','Admin','admin'),('${coach}','enroll-race-coach@example.test','Coach','coach'),('${trainee}','enroll-race-trainee@example.test','Trainee','trainee');
    insert into public.coach_trainees(coach_id,trainee_id) values('${coach}','${trainee}');
    insert into public.step_targets(trainee_id,created_by,effective_from,target_steps) values('${trainee}','${coach}',public.business_date(),6000);
    commit;`);
}
function teardown() {
  // Test-only cleanup of this file's synthetic rows (owner session).
  sql(`begin; set local session_replication_role = replica;
    delete from public.pilot_participants where trainee_id='${trainee}';
    delete from public.activity_baselines where trainee_id='${trainee}';
    delete from public.step_targets where trainee_id='${trainee}';
    delete from public.coach_trainees where trainee_id='${trainee}';
    delete from public.profiles where id in('${trainee}','${coach}','${admin}');
    delete from auth.users where id in('${trainee}','${coach}','${admin}'); commit;`);
}
const as = (id: string) =>
  `begin; set local role authenticated; select set_config('request.jwt.claim.sub','${id}',true);`;
const baseline = `select public.create_activity_baseline('${trainee}',public.business_date()-2,public.business_date()+60,4000,0,0);`;
const state = () =>
  sql(
    `select (select count(*) from public.activity_baselines where trainee_id='${trainee}')||'|'||
      coalesce((select (starts_on-public.business_date())||':'||coalesce((ends_on-public.business_date())::text,'open')||':'||right(created_by::text,1) from public.pilot_participants where trainee_id='${trainee}'),'none')`,
  );

test("concurrent baseline saves create one baseline and one exact-date enrollment", async () => {
  setup();
  try {
    const first = session(`${as(coach)}${baseline} select 'READY'; select pg_sleep(1); commit;`);
    await first.ready;
    const second = session(`${as(admin)}${baseline} commit;`);
    await first.done;
    await assert.rejects(second.done, /duplicate key|23505|already/i);
    // One baseline; enrollment = programme dates, authored by the first saver.
    assert.equal(state(), "1|-2:60:2");
  } finally {
    teardown();
  }
});

for (const order of ["admin-first", "baseline-first"] as const) {
  test(`baseline save racing an explicit admin enrollment keeps the admin dates (${order})`, async () => {
    setup();
    try {
      const enroll = `select public.set_pilot_enrollment('${trainee}',public.business_date()-1,null);`;
      const [a, b] =
        order === "admin-first"
          ? [`${as(admin)}${enroll}`, `${as(coach)}${baseline}`]
          : [`${as(coach)}${baseline}`, `${as(admin)}${enroll}`];
      const first = session(`${a} select 'READY'; select pg_sleep(1); commit;`);
      await first.ready;
      const second = session(`${b} commit;`);
      await Promise.all([first.done, second.done]);
      // Explicit admin dates win in both orders; never two rows. The admin
      // upsert changes only the dates, so the row keeps its first author.
      assert.equal(state(), order === "admin-first" ? "1|-1:open:1" : "1|-1:open:2");
    } finally {
      teardown();
    }
  });
}
