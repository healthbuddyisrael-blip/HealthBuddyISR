// Managed STAGING only: clicking a reported day row toggles its details like
// the פרטים button; the row's own controls (day check, photo) keep their action.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { launchEdge } from "../isolated/cdp.mjs";
import { assertIdentity, directory, secrets, sql } from "./staging.mjs";

await assertIdentity();
const out = directory + "/day-row-click";
mkdirSync(out, { recursive: true });
const [day] = await sql(
  `select s.trainee_id::text t,(select coach_id::text from public.coach_trainees ct where ct.trainee_id=s.trainee_id) c,s.date::text d,public.coaching_week_start(s.date)::text w from public.daily_steps s join public.pilot_participants p using(trainee_id) where s.date>=p.starts_on and s.date<public.coaching_week_start(public.business_date()) and s.screenshot_path is not null order by s.date desc limit 1`,
);
assert.ok(day, "need a reported day with a screenshot");
const admin = await launchEdge({ directory: out, port: 9393, baseURL: secrets.appURL });
const row = `document.querySelector('#day-${day.d}')`;
const expanded = `${row}.querySelector('button[aria-expanded]').getAttribute('aria-expanded')`;
const clickIn = (selector) =>
  admin.evaluate(`${row}.querySelector(${JSON.stringify(selector)}).click()`);
try {
  await admin.login(secrets.users.admin.email, secrets.testPassword);
  for (const path of [
    `/admin/pilot/${day.t}?reportWeek=${day.w}`,
    `/admin/coaches/${day.c}/trainees/${day.t}?reportWeek=${day.w}`,
  ]) {
    await admin.go(path);
    await admin.wait(`!!${row}`, "day row");
    await admin.wait("document.documentElement.dataset.liveSync==='live'", "hydrated");
    assert.equal(await admin.evaluate(expanded), "false");
    await clickIn(".num"); // the date text
    await admin.wait(`${expanded}==='true'`, "row click opens details");
    await clickIn(".num");
    await admin.wait(`${expanded}==='false'`, "row click closes details");
    const pressed = `${row}.querySelector('button[aria-label="היום נבדק"]').getAttribute('aria-pressed')`;
    const before = await admin.evaluate(pressed);
    await clickIn('button[aria-label="היום נבדק"]');
    await admin.wait(`${pressed}!==${JSON.stringify(before)}&&!${row}.querySelector('[role=status]')`, "check toggled");
    assert.equal(await admin.evaluate(expanded), "false", "check click opened details");
    await clickIn('button[aria-label="היום נבדק"]');
    await admin.wait(`${pressed}===${JSON.stringify(before)}&&!${row}.querySelector('[role=status]')`, "check restored");
    assert.equal(await admin.evaluate(expanded), "false");
    console.log("PASS row click toggles details; day check does not: " + path.split("?")[0]);
  }
} finally {
  await admin.close();
}
