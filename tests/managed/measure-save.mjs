// Managed STAGING only, synthetic accounts. Measures page load and the time
// from "שמירה" until the saved value is visible WITHOUT reloading the page.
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
const out = resolve(directory, "measure-save");
mkdirSync(out, { recursive: true });
const u = secrets.users;
const t = u.browsertrainee.id;
const [s] = await sql(
  `select (public.coaching_week_start(public.business_date())-7)::text as last`,
);
const day = new Date(Date.parse(s.last + "T12:00:00Z") + 4 * 864e5)
  .toISOString()
  .slice(0, 10);
const label = process.argv[2] ?? "run";
const b = await launchEdge({
  directory: out,
  port: 9349,
  baseURL: secrets.appURL,
});
const result = { label, day };
try {
  await b.login(u.coach.email, secrets.testPassword);
  await b.viewport(1440);
  let t0 = Date.now();
  await b.go(`/coach/trainees/${t}?reportWeek=${s.last}`);
  await b.wait("!!document.getElementById('days')", "report");
  result.pageLoadMs = Date.now() - t0;
  const steps = 3000 + Math.floor(Math.random() * 5000);
  await b.wait(
    `!!document.querySelector('#day-${day} input[name=steps]') || (document.querySelector('#day-${day} button[aria-label^="דיווח"], #day-${day} button[aria-label^="עריכת"]')?.click(), false)`,
    "editor",
  );
  await b.fill(`#day-${day} input[name=steps]`, String(steps));
  await b.evaluate(
    `(()=>{const s=document.querySelector('#day-${day}');s.querySelector('input[name=strength][value=false]').click();s.querySelector('input[name=aerobic][value=true]').click();})()`,
  );
  const shown = steps.toLocaleString("en-US");
  t0 = Date.now();
  await b.click(`#day-${day} button[value=close]`);
  // Visible in the day row (not the input) without any reload.
  await b
    .wait(
      `[...document.querySelectorAll('#day-${day} span.num')].some(e=>e.textContent.includes(${JSON.stringify(shown)})) && !document.querySelector('#day-${day} input[name=steps]')`,
      "row shows saved value",
    )
    .catch(() => (result.rowTimeout = true));
  result.rowVisibleMs = Date.now() - t0;
  const stat = await b.evaluate(
    "document.querySelector('section[aria-label=\"סיכום שבועי\"]')?.innerText ?? ''",
  );
  result.summaryAfter = stat.replace(/\s+/g, " ").slice(0, 200);
  const [db] = await sql(
    `select steps from public.daily_steps where trainee_id=${literal(t)} and date=${literal(day)}`,
  );
  result.dbSteps = db?.steps;
  result.expected = steps;
  writeFileSync(resolve(out, label + ".json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  b.close();
}
