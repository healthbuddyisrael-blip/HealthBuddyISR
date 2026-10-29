// Managed STAGING only: rapid day-check clicks across a whole week must all
// settle (no button left on "שומר…" / "מתעדכן…"), then unchecking all settles too.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { launchEdge } from "../isolated/cdp.mjs";
import { assertIdentity, directory, literal, secrets, sql } from "./staging.mjs";

await assertIdentity();
const out = directory + "/day-check-rapid";
mkdirSync(out, { recursive: true });
const [week] = await sql(
  `select s.trainee_id::text t,(select coach_id::text from public.coach_trainees ct where ct.trainee_id=s.trainee_id) c,public.coaching_week_start(s.date)::text w,count(*)::int n from public.daily_steps s join public.pilot_participants p using(trainee_id) where s.date>=p.starts_on and s.date<=public.business_date() and not exists(select 1 from public.alert_resolutions a where a.trainee_id=s.trainee_id and a.occurrence_date=s.date and a.alert_type='day_checked') group by 1,2,3 having count(*)>=4 order by 4 desc,3 desc limit 1`,
);
assert.ok(week, "need a week with several unchecked reported days");
const admin = await launchEdge({ directory: out, port: 9391, baseURL: secrets.appURL });
const buttons = `[...document.querySelectorAll('button[aria-label="היום נבדק"]')]`;
const busy = `${buttons}.filter(b=>b.parentElement.querySelector("[role=status]")).length`;
try {
  await admin.login(secrets.users.admin.email, secrets.testPassword);
  await admin.go(process.env.COACH_PAGE ? `/admin/coaches/${week.c}/trainees/${week.t}?reportWeek=${week.w}` : `/admin/pilot/${week.t}?reportWeek=${week.w}`);
  await admin.wait(`${buttons}.length>=4`, "day buttons");
  await admin.wait("document.documentElement.dataset.liveSync==='live'", "hydrated");
  for (const target of ["true", "false"]) {
    const n = await admin.evaluate(`${buttons}.filter(b=>b.getAttribute('aria-pressed')!==${JSON.stringify(target)}).length`);
    for (let i = 0; i < n; i++) {
      await admin.evaluate(`${buttons}.find(b=>!b.disabled&&b.getAttribute('aria-pressed')!==${JSON.stringify(target)})?.click()`);
      await new Promise((r) => setTimeout(r, 250));
    }
    await admin.wait(`${busy}===0`, "settle").catch(async () => { console.log("STATE", await admin.evaluate(`JSON.stringify(${buttons}.map(b=>[b.closest("[id^=day-]")?.id,b.getAttribute("aria-pressed"),b.disabled,b.parentElement.innerText]))`), await admin.evaluate("location.pathname+location.search")); });
    await admin.wait(`${busy}===0&&${buttons}.every(b=>b.getAttribute('aria-pressed')===${JSON.stringify(target)})`, "all settled " + target);
    const rows = (await sql(`select count(*)::int n from public.alert_resolutions where trainee_id=${literal(week.t)} and alert_type='day_checked' and public.coaching_week_start(occurrence_date)=${literal(week.w)}`))[0].n;
    assert.equal(rows > 0, target === "true");
    console.log(`PASS ${n} rapid clicks to ${target} all settled (db rows ${rows})`);
  }
} finally {
  await admin.close();
}
