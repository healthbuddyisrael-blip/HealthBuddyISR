import { randomUUID, createHash } from "node:crypto";
import { resolve } from "node:path";
import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { browserVerification } from "../isolated/browser.mjs";
import {
  assertIdentity,
  sql,
  literal,
  secrets,
  persistSecrets,
  client,
  directory,
  login,
} from "./staging.mjs";
await assertIdentity();
if (secrets.appURL !== "https://health-buddy-staging.vercel.app")
  throw new Error("Only the isolated staging browser origin is permitted");
const checks = [];
const rollbackOnly = process.argv[2] === "rollback";
const smokeOnly = process.argv[2] === "smoke";
const resultFile =
  directory +
  (rollbackOnly
    ? "/browser-rollback-results.json"
    : smokeOnly
      ? "/browser-restored-results.json"
      : "/browser-results.json");
try {
  if (!secrets.users.browsertrainee) {
    const email = "managed-browsertrainee@example.test";
    await sql(
      `insert into public.invitations(email,role,token_hash,coach_id,invited_by,expires_at,initial_target_steps) values(${literal(email)},'trainee',${literal(createHash("sha256").update(randomUUID()).digest("hex"))},${literal(secrets.users.coach.id)},${literal(secrets.users.coach.id)},now()+interval '1 day',3000)`,
    );
    const created = await client(secrets.serviceKey).auth.admin.createUser({
      email,
      password: secrets.testPassword,
      email_confirm: true,
    });
    assert.equal(created.error, null, created.error?.message);
    const id = created.data.user.id;
    await sql(
      `begin;insert into public.profiles(id,email,full_name,role) values(${literal(id)},${literal(email)},'Synthetic browser trainee','trainee');insert into public.coach_trainees(coach_id,trainee_id) values(${literal(secrets.users.coach.id)},${literal(id)});insert into public.step_targets(trainee_id,created_by,effective_from,target_steps) values(${literal(id)},${literal(secrets.users.coach.id)},public.business_date(),3000);set constraints all immediate;insert into public.pilot_participants(trainee_id,starts_on,created_by) values(${literal(id)},'2026-10-04',${literal(secrets.users.admin.id)});commit;`,
    );
    secrets.users.browsertrainee = { id, email, role: "trainee" };
    persistSecrets();
  }
  const names = ["admin", "coach", "othercoach", "trainee", "browsertrainee"];
  await browserVerification({
    directory: resolve(directory, "browser"),
    png: resolve(directory, "evidence.png"),
    password: secrets.testPassword,
    ids: names.map((n) => secrets.users[n].id),
    emails: names.map((n) => secrets.users[n].email),
    dates: { today: "2026-10-11", week: "2026-10-04" },
    baseURL: secrets.appURL,
    rollbackOnly,
    smokeOnly,
    pass: (name) => {
      checks.push({ name, status: "PASS" });
      console.log("PASS " + name);
      writeFileSync(
        resultFile,
        JSON.stringify(
          { at: new Date().toISOString(), origin: secrets.appURL, checks },
          null,
          2,
        ),
      );
    },
  });
  const c = await login(secrets.users.admin.email);
  const rows = await c
    .from("daily_steps")
    .select("*")
    .eq("trainee_id", secrets.users.browsertrainee.id);
  assert.equal(rows.error, null);
  assert.equal(rows.data.length, 1);
  assert.equal(rows.data[0].created_by_role, "coach");
  assert.equal(rows.data[0].updated_by_role, "trainee");
  assert.equal(rows.data[0].steps, 9000);
  checks.push({
    name: "Browser writes confirmed through independent authenticated PostgREST reads",
    status: "PASS",
  });
  writeFileSync(
    resultFile,
    JSON.stringify(
      {
        at: new Date().toISOString(),
        origin: secrets.appURL,
        status: "PASS",
        checks,
      },
      null,
      2,
    ),
  );
} catch (error) {
  writeFileSync(
    resultFile,
    JSON.stringify(
      {
        at: new Date().toISOString(),
        origin: secrets.appURL,
        status: "FAIL",
        checks,
        error: error.message,
      },
      null,
      2,
    ),
  );
  console.error(error.message);
  process.exitCode = 1;
}
