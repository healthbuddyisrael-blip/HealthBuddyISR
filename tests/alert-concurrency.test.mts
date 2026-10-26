import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";

// Concurrent admin resolutions of one alert occurrence (separate PostgreSQL
// sessions, committed data): exactly one audit row, every caller succeeds and
// receives that same first resolution.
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
  return new Promise<{ code: number | null; output: string; error: string }>(
    (resolve, reject) => {
      const child = spawn(executable, args, { windowsHide: true });
      let output = "",
        error = "";
      child.stdout.on("data", (c) => (output += String(c)));
      child.stderr.on("data", (c) => (error += String(c)));
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, output, error }));
      child.stdin.end(query);
    },
  );
}
const admin = (n: number) => `ea000000-0000-4000-8000-00000000000${n}`;
const trainee = "ea000000-0000-4000-8000-000000000009";

test("parallel admin resolutions of one occurrence create exactly one audit row", async () => {
  sql(`
    begin;
    insert into auth.users(id,email,email_confirmed_at) select ('ea000000-0000-4000-8000-00000000000'||n)::uuid,'conc-'||n||'@example.test',now() from unnest(array[1,2,3,8,9]) n;
    insert into public.profiles(id,email,full_name,role) select id,email,'User '||right(id::text,1),case right(id::text,1) when '9' then 'trainee' when '8' then 'coach' else 'admin' end::public.user_role from auth.users where id::text like 'ea000000%';
    insert into public.coach_trainees(coach_id,trainee_id) values('ea000000-0000-4000-8000-000000000008','${trainee}');
    insert into public.step_targets(trainee_id,target_steps,effective_from,created_by) values('${trainee}',6000,public.business_date(),'ea000000-0000-4000-8000-000000000008');
    insert into public.pilot_participants(trainee_id,starts_on,created_by) values('${trainee}',public.coaching_week_start(public.business_date())-21,'${admin(1)}');
    set role authenticated; select set_config('request.jwt.claim.sub','${admin(1)}',false);
    select public.create_activity_baseline('${trainee}',public.coaching_week_start(public.business_date())-21,public.business_date()+60,3000,1,0);
    commit;
  `);
  const resolve = (n: number, types: string) => `
    set role authenticated; select set_config('request.jwt.claim.sub','${admin(n)}',false);
    select jsonb_array_length(public.resolve_alerts('${trainee}',public.business_date()-4,array[${types}],'admin ${n}'));`;
  const runs = await Promise.all([
    ...[1, 2, 3].map((n) =>
      session(resolve(n, "'missing_steps','missing_screenshot'")),
    ),
    session(resolve(2, "'missing_steps'")),
    session(resolve(3, "'missing_screenshot','missing_steps'")),
  ]);
  for (const r of runs) assert.equal(r.code, 0, r.error);
  const rows = sql(
    `select alert_type||':'||resolved_by_name||':'||reason from public.alert_resolutions where trainee_id='${trainee}' order by alert_type`,
  ).split(/\r?\n/);
  assert.equal(rows.length, 2, rows.join("|"));
  // Both types were written by the same (first) caller in one transaction.
  const winners = new Set(rows.map((r) => r.split(":").slice(1).join(":")));
  assert.equal(winners.size, 1, rows.join("|"));
  assert.equal(
    sql(
      `select count(*) from public.daily_steps where trainee_id='${trainee}'`,
    ),
    "0",
  );
  // Leave the shared database as found.
  sql(`
    begin;
    delete from public.alert_resolutions where trainee_id='${trainee}';
    delete from public.activity_baselines where trainee_id='${trainee}';
    delete from public.pilot_participants where trainee_id='${trainee}';
    delete from public.step_targets where trainee_id='${trainee}';
    delete from public.coach_trainees where trainee_id='${trainee}';
    delete from public.profiles where id::text like 'ea000000%';
    delete from auth.users where id::text like 'ea000000%';
    commit;
  `);
});
