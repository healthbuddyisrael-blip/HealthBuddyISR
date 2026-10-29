// Managed STAGING only: deployed Vercel app, real Supabase Auth/RLS/Storage,
// synthetic users only. Covers 20261029000100 (admin day check toggle) and
// 20261029000200 (permanent delete of a coach with their trainees).
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { launchEdge } from "../isolated/cdp.mjs";
import {
  assertIdentity,
  client,
  directory,
  literal,
  secrets,
  sql,
} from "./staging.mjs";

await assertIdentity();
const out = directory + "/day-check";
mkdirSync(out, { recursive: true });
const u = secrets.users;
const results = { at: new Date().toISOString(), checks: [] };
const pass = (name) => {
  results.checks.push(name);
  console.log("PASS " + name);
};
const hydrated = "document.documentElement.dataset.liveSync==='live'";
const rowsOf = async (t, d) =>
  (
    await sql(
      `select alert_type from public.alert_resolutions where trainee_id=${literal(t)} and occurrence_date=${literal(d)} and alert_type in ('day_checked','missing_screenshot') order by 1`,
    )
  ).map((r) => r.alert_type);

// A reported day without screenshot, approval or check (completed weeks).
const [day] = await sql(
  `select s.trainee_id::text t,s.date::text d,public.coaching_week_start(s.date)::text w from public.daily_steps s join public.pilot_participants p using(trainee_id) where s.date<public.coaching_week_start(public.business_date()) and s.date>=p.starts_on and s.screenshot_path is null and not exists(select 1 from public.alert_resolutions a where a.trainee_id=s.trainee_id and a.occurrence_date=s.date and a.alert_type in ('missing_screenshot','day_checked')) order by s.date desc limit 1`,
);
assert.ok(day, "need a reported day without a screenshot");
results.day = day;

// Throwaway coach + trainee with a stored screenshot, for the delete flow.
const operator = client(secrets.serviceKey);
// Accounts left by an interrupted earlier run (no profile yet).
for (const { id } of await sql(
  "select u.id::text id from auth.users u where u.email like 'managed-delete-%@example.test' and not exists(select 1 from public.profiles p where p.id=u.id)",
))
  assert.equal((await operator.auth.admin.deleteUser(id)).error, null);
const tag = randomUUID().slice(0, 8);
const make = async (role) => {
  const email = `managed-delete-${role}-${tag}@example.test`;
  const created = await operator.auth.admin.createUser({
    email,
    password: secrets.testPassword,
    email_confirm: true,
  });
  assert.equal(created.error, null, created.error?.message);
  return { id: created.data.user.id, email };
};
const doomedCoach = await make("coach");
const doomedTrainee = await make("trainee");
await sql(
  `begin;insert into public.profiles(id,email,full_name,role) values(${literal(doomedCoach.id)},${literal(doomedCoach.email)},'Synthetic delete coach','coach'),(${literal(doomedTrainee.id)},${literal(doomedTrainee.email)},'Synthetic delete trainee','trainee');insert into public.coach_trainees(coach_id,trainee_id) values(${literal(doomedCoach.id)},${literal(doomedTrainee.id)});insert into public.step_targets(trainee_id,created_by,effective_from,target_steps) values(${literal(doomedTrainee.id)},${literal(doomedCoach.id)},public.business_date(),3000);set constraints all immediate;insert into public.pilot_participants(trainee_id,starts_on,created_by) values(${literal(doomedTrainee.id)},'2026-10-04',${literal(u.admin.id)});insert into public.daily_steps(trainee_id,date,steps) values(${literal(doomedTrainee.id)},'2026-10-05',4321);commit;`,
);
await sql(
  `insert into public.invitations(email,role,token_hash,coach_id,invited_by,expires_at,initial_target_steps) values(${literal(doomedTrainee.email)},'trainee',${literal(createHash("sha256").update(randomUUID()).digest("hex"))},${literal(doomedCoach.id)},${literal(doomedCoach.id)},now()+interval '1 day',3000)`,
);
const shot = `${doomedTrainee.id}/delete-probe.png`;
const uploaded = await operator.storage
  .from("pilot-step-evidence")
  .upload(shot, readFileSync(resolve(directory, "evidence.png")), {
    contentType: "image/png",
  });
assert.equal(uploaded.error, null, uploaded.error?.message);

const admin = await launchEdge({
  directory: out + "/admin",
  port: 9381,
  baseURL: secrets.appURL,
});
try {
  await admin.login(u.admin.email, secrets.testPassword);
  await admin.viewport(1440);
  const button = `#day-${day.d} button[aria-label="היום נבדק"]`;
  const pressed = `document.querySelector(${JSON.stringify(button)})?.getAttribute('aria-pressed')`;
  const settled = `!document.querySelector('#day-${day.d}').innerText.match(/שומר|מתעדכן/)`;

  await admin.go(`/admin/pilot/${day.t}?reportWeek=${day.w}`);
  await admin.wait(`${pressed}==='false'`, "unchecked button");
  await admin.wait(hydrated, "admin hydrated");
  await admin.click(button);
  assert.equal(await admin.evaluate(pressed), "true", "not optimistic");
  await admin.wait(`${pressed}==='true'&&${settled}`, "check saved");
  assert.deepEqual(await rowsOf(day.t, day.d), [
    "day_checked",
    "missing_screenshot",
  ]);
  await admin.go(`/admin/pilot/${day.t}?reportWeek=${day.w}`);
  await admin.wait(`${pressed}==='true'`, "check persists");
  pass("admin checks a day without a photo: green at once, saved, persists");

  await admin.wait(hydrated, "admin hydrated");
  await admin.click(button);
  assert.equal(await admin.evaluate(pressed), "false", "not optimistic");
  await admin.wait(`${pressed}==='false'&&${settled}`, "uncheck saved");
  assert.deepEqual(await rowsOf(day.t, day.d), []);
  pass("clicking the green check returns it to unchecked and removes both rows");

  await admin.go(`/admin/coaches/${doomedCoach.id}`);
  await admin.wait(hydrated, "coach page hydrated");
  await admin.clickText("מחיקת הסטודנט המלווה");
  await admin.wait(
    "document.body.innerText.includes('המתאמן המשויך')",
    "confirm step",
  );
  await admin.clickText("כן, למחוק לצמיתות");
  await admin.wait("location.pathname==='/admin'", "redirect after delete");
  const left = (
    await sql(
      `select (select count(*) from public.profiles where id in (${literal(doomedCoach.id)},${literal(doomedTrainee.id)}))::int profiles,(select count(*) from public.daily_steps where trainee_id=${literal(doomedTrainee.id)})::int days,(select count(*) from public.invitations where email=${literal(doomedTrainee.email)})::int invitations,(select count(*) from storage.objects where name=${literal(shot)})::int files,(select count(*) from auth.users where id in (${literal(doomedCoach.id)},${literal(doomedTrainee.id)}))::int accounts`,
    )
  )[0];
  assert.deepEqual(left, {
    profiles: 0,
    days: 0,
    invitations: 0,
    files: 0,
    accounts: 0,
  });
  pass("deleting a coach removes the coach, their trainee, data, photo and accounts");
  results.consoleErrors = admin.consoleErrors;
  results.status = "PASS";
} finally {
  await admin.close();
  writeFileSync(
    directory + "/day-check-browser.json",
    JSON.stringify(results, null, 2),
  );
}
