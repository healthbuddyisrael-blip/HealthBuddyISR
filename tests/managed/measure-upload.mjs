// Managed STAGING only, synthetic accounts. Bulk-uploads one screenshot to a
// reported day without evidence and measures until the day row shows it —
// without reloading — then opens it with the row's "צילום" button.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { launchEdge } from "../isolated/cdp.mjs";
import {
  assertIdentity,
  sql,
  literal,
  secrets,
  directory,
} from "./staging.mjs";

await assertIdentity();
const out = resolve(directory, "measure-upload");
mkdirSync(out, { recursive: true });
const u = secrets.users;
const t = u.browsertrainee.id;
const [s] = await sql(
  `select (public.coaching_week_start(public.business_date())-7)::text as last`,
);
const [target] = await sql(
  `select date::text from public.daily_steps where trainee_id=${literal(t)} and date between ${literal(s.last)}::date and ${literal(s.last)}::date+6 and screenshot_path is null order by date limit 1`,
);
assert.ok(target, "need a reported day without a screenshot");
const day = target.date;
const b = await launchEdge({
  directory: out,
  port: 9350,
  baseURL: secrets.appURL,
});
const result = { day };
try {
  await b.login(u.coach.email, secrets.testPassword);
  await b.viewport(1440);
  await b.go(`/coach/trainees/${t}?reportWeek=${s.last}`);
  await b.wait("!!document.getElementById('days')", "report");
  await b.clickText("העלאת צילומי מסך");
  await b.wait("!!document.getElementById('bulk-evidence-input')", "panel");
  await b.setFiles("#bulk-evidence-input", [
    resolve(directory, "evidence.png"),
  ]);
  await b.wait(
    "document.querySelectorAll('#evidence ol select').length===1",
    "thumb",
  );
  await b.fill("#evidence ol select", day);
  const t0 = Date.now();
  await b.evaluate(
    "[...document.querySelectorAll('#evidence button')].find(x=>x.textContent.includes('שמירת'))?.click()",
  );
  // The day row shows the screenshot state and its "צילום" button — no reload.
  await b.wait(
    `!!document.querySelector('#day-${day} button[aria-label^="צפייה בצילום"]') && document.querySelector('#day-${day}').innerText.includes('דווח עם צילום')`,
    "row updated",
  );
  result.rowUpdatedMs = Date.now() - t0;
  await b.click(`#day-${day} button[aria-label^="צפייה בצילום"]`);
  await b.wait(
    "(()=>{const i=document.querySelector('dialog[open] img');return !!i&&i.complete&&i.naturalWidth>0})()",
    "image",
  );
  result.viewerOk = true;
  await b.shot("evidence-viewer");
  const [db] = await sql(
    `select screenshot_path is not null as has from public.daily_steps where trainee_id=${literal(t)} and date=${literal(day)}`,
  );
  result.dbHasScreenshot = db.has;
  writeFileSync(resolve(out, "result.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} catch (e) {
  await b.shot("99-failure").catch(() => {});
  throw e;
} finally {
  b.close();
}
