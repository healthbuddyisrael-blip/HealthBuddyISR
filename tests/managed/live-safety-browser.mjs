// Managed STAGING only, synthetic users. A lost Realtime event while the
// channel stays connected: an admin resolution is committed with the
// broadcast trigger disabled inside the same transaction (no signal is ever
// sent), and the open /admin/coaching view must still converge on its own
// through LiveRefresh's periodic re-read, without a reload or reconnect.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { launchEdge } from "../isolated/cdp.mjs";
import {
  assertIdentity,
  directory,
  literal,
  secrets,
  sql,
} from "./staging.mjs";

await assertIdentity();
const out = directory + "/live-safety";
mkdirSync(out, { recursive: true });
const u = secrets.users;
const [{ id: bt }] = await sql(
  `select id from public.profiles where email=${literal(u.browsertrainee.email)}`,
);
const [{ id: adminId }] = await sql(
  `select id from public.profiles where email=${literal(u.admin.email)}`,
);
const week = "2026-10-18";
const reason = "Silent resolution (staging lost-event test)";
const [pre] = await sql(
  `select (select count(*) from public.reporting_week_conversations where trainee_id=${literal(bt)} and reporting_week=${literal(week)})::int calls,(select count(*) from public.alert_resolutions where trainee_id=${literal(bt)} and alert_type='missing_conversation' and occurrence_date=${literal(week)})::int resolved`,
);
assert.deepEqual(pre, { calls: 0, resolved: 0 }, "precondition");
const results = { at: new Date().toISOString(), week, checks: [] };
const rowOf = `document.querySelector('tr a[href="/admin/coaching/${bt}"]')?.closest('tr')`;
const b = await launchEdge({
  directory: out + "/admin",
  port: 9381,
  baseURL: secrets.appURL,
});
try {
  await b.login(u.admin.email, secrets.testPassword);
  await b.viewport(1440);
  await b.go(`/admin/coaching?week=${week}`);
  await b.wait("document.documentElement.dataset.liveSync==='live'", "live");
  await b.wait(`${rowOf}?.innerText.includes('חסרה')`, "missing call shown");
  assert.ok(
    !(await b.evaluate(`${rowOf}.innerText`)).includes("אושר ע״י מנהל"),
  );
  await b.evaluate("window.__noReload=1");
  // Keep the page visible/focused for the whole wait (no visibility recovery).
  await b.evaluate(
    "window.__states=[];new MutationObserver(()=>window.__states.push(document.documentElement.dataset.liveSync)).observe(document.documentElement,{attributes:true,attributeFilter:['data-live-sync']})",
  );
  const committed = Date.now();
  await sql(`begin;
    alter table public.alert_resolutions disable trigger broadcast_change;
    set local role authenticated;
    select set_config('request.jwt.claim.sub',${literal(adminId)},true);
    select public.resolve_alerts(${literal(bt)},${literal(week)},array['missing_conversation'],${literal(reason)});
    reset role;
    alter table public.alert_resolutions enable trigger broadcast_change;
    commit;`);
  const [trigger] = await sql(
    "select tgenabled from pg_trigger where tgname='broadcast_change' and tgrelid='public.alert_resolutions'::regclass",
  );
  assert.equal(trigger.tgenabled, "O", "broadcast trigger re-enabled");
  // safetyMs is 120 s, checked every 60 s: at most ~180 s after page load.
  await b.wait(
    `${rowOf}?.innerText.includes('חסרה — אושר ע״י מנהל')`,
    "converged without a signal",
    840, // 250 ms tries: ~210 s
  );
  const ms = Date.now() - committed;
  assert.equal(await b.evaluate("window.__noReload===1"), true, "no reload");
  const states = await b.evaluate("window.__states");
  assert.equal(
    await b.evaluate("document.documentElement.dataset.liveSync"),
    "live",
  );
  assert.ok(
    states.every((s) => s === "live"),
    "channel stayed connected: " + states.join(","),
  );
  assert.equal(await b.evaluate("document.visibilityState"), "visible");
  results.checks.push({
    name: "open admin view converges after a lost event while connected",
    ms,
  });
  console.log(`PASS converged after a lost event while connected (${ms} ms)`);
  assert.equal(b.consoleErrors.length, 0, b.consoleErrors.join("\n"));
  await b.shot("admin-after");
} finally {
  // Remove only the synthetic resolution this test created.
  results.cleanup = await sql(
    `delete from public.alert_resolutions where trainee_id=${literal(bt)} and alert_type='missing_conversation' and occurrence_date=${literal(week)} and reason=${literal(reason)} returning alert_type`,
  );
  writeFileSync(out + "/results.json", JSON.stringify(results, null, 2));
  b.close();
}
console.log("Evidence: " + out);
