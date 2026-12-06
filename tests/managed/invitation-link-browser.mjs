// Managed STAGING only (20261206000100). Through the deployed staging app:
// admin and companion create invitations, copy the registration link from the
// share dialog and from the list, register through the copied link, and handle
// expiry with an explicit new invitation. Staging mail uses non-delivering
// placeholder credentials, so every send exercises the email-failure path.
// All rows created here use a run-unique example.test address and are removed.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { launchEdge } from "../isolated/cdp.mjs";
import {
  assertIdentity,
  client,
  directory,
  literal,
  login,
  secrets,
  sql,
} from "./staging.mjs";

await assertIdentity();
if (secrets.appURL !== "https://health-buddy-staging.vercel.app")
  throw new Error("Only the isolated staging browser origin is permitted");
const out = resolve(directory, "invitation-link-browser");
mkdirSync(out, { recursive: true });
const run = randomBytes(4).toString("hex");
const mail = (kind) => `link-e2e-${run}-${kind}@example.test`;
const emails = {
  coach: mail("coach"),
  trainee: mail("trainee"),
  expired: mail("expired"),
};
const password = randomBytes(18).toString("base64url");
const u = secrets.users;
const checks = [];
const pass = (name) => {
  checks.push(name);
  console.log("PASS " + name);
};
const sha256 = (v) => createHash("sha256").update(v).digest("hex");
const rows = (email) =>
  sql(
    `select id,token_hash,link_nonce is not null as has_nonce,accepted_at,revoked_at,expires_at>now() as live,initial_target_steps
     from public.invitations where email=${literal(email)} order by created_at`,
  );
const tokenOf = (url) => {
  const m = /^https:\/\/health-buddy-staging\.vercel\.app\/invite\/([A-Za-z0-9_-]{43})$/.exec(
    url,
  );
  assert.ok(m, "copied value is a staging invitation URL");
  return m[1];
};
const rpcError = async (session, id) =>
  (await session.rpc("invitation_link_nonce", { p_invitation_id: id })).error
    ?.code ?? "none";

const b = await launchEdge({ directory: out, port: 9349, baseURL: secrets.appURL });
const text = () => b.evaluate("document.body.innerText");
const origin = secrets.appURL;
// Trusted mouse input gives real user activation (as a person's tap would).
async function tap(label, scope = "button") {
  const find = `[...document.querySelectorAll(${JSON.stringify(scope)})].some(x=>x.textContent.includes(${JSON.stringify(label)})&&!x.disabled&&x.getClientRects().length)`;
  try {
    await b.wait(find, "tap target " + label, 60);
  } catch (error) {
    console.error(
      "tap debug",
      await b.evaluate(
        `JSON.stringify({tagged:[...document.querySelectorAll('[data-e2e]')].map(e=>e.dataset.e2e+':'+[...e.querySelectorAll('button')].map(x=>x.textContent+(x.disabled?'(disabled)':'')).join('|')),dialog:!!document.querySelector('dialog[open]')})`,
      ),
    );
    throw error;
  }
  const rect = await b.evaluate(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(scope)})].filter(x=>x.textContent.includes(${JSON.stringify(label)})&&!x.disabled&&x.getClientRects().length).at(-1);if(!e)throw Error('No target');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  for (const type of ["mousePressed", "mouseReleased"])
    await b.command("Input.dispatchMouseEvent", {
      type,
      x: rect.x,
      y: rect.y,
      button: "left",
      clickCount: 1,
    });
}
const readClipboard = async () =>
  (
    await b.command("Runtime.evaluate", {
      expression: "navigator.clipboard.readText()",
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    })
  ).result.value;
const copiedMessage = "הקישור להזמנה הועתק";
async function copyFrom(scopeSelector) {
  await b.evaluate("navigator.clipboard.writeText('').catch(()=>{})");
  const before = await b.evaluate(
    `document.querySelectorAll(${JSON.stringify(scopeSelector)} + ' [role=status]').length`,
  );
  await tap("העתקת קישור להזמנה", `${scopeSelector} button`);
  await b.wait(
    `[...document.querySelectorAll(${JSON.stringify(scopeSelector)} + ' [role=status]')].some(e=>e.textContent.includes(${JSON.stringify(copiedMessage)}))`,
    "copied confirmation",
  );
  void before;
  return readClipboard();
}
// The list streams in after the form hydrates: wait for the row, then tag it.
async function mark(email, tag) {
  const has = `[...document.querySelectorAll('li')].some(li=>li.innerText.includes(${JSON.stringify(email)}))`;
  await b.wait(has, "invitation row " + tag);
  await b.evaluate(
    `document.querySelectorAll('li').forEach(li=>{if(li.innerText.includes(${JSON.stringify(email)}))li.dataset.e2e=${JSON.stringify(tag)}})`,
  );
}
// A refused link renders a static page without buttons; no hydration wait.
async function open(url) {
  await b.command("Page.navigate", { url });
  await b.wait(
    `location.href===${JSON.stringify(url)} && document.readyState==='complete' && /הזמנה למערכת|השלמת הרשמה/.test(document.body.innerText)`,
    "navigation",
  );
}
async function register(url, fullName) {
  await b.command("Network.clearBrowserCookies");
  await b.go(new URL(url).pathname);
  await b.wait("!!document.querySelector('input[name=confirmation]')", "registration form");
  await b.fill("input[name=fullName]", fullName);
  await b.fill("input[name=password]", password);
  await b.fill("input[name=confirmation]", password);
  await b.evaluate(
    "document.querySelector('input[name=confirmation]').form.requestSubmit()",
  );
  await b.wait("!location.pathname.startsWith('/invite')", "registration completes", 240);
}

const cleanup = async () => {
  const list = Object.values(emails).map(literal).join(",");
  const people = await sql(
    `select id from public.profiles where email in (${list})`,
  );
  if (people.length) {
    const admin = await login(u.admin.email);
    for (const { id } of people) {
      const { error } = await admin.rpc("delete_person", { p_person_id: id });
      if (error) throw new Error("cleanup delete_person " + error.code);
    }
  }
  await sql(`delete from public.invitations where email in (${list})`);
  await sql(`delete from auth.users where email in (${list})`);
  const [left] = await sql(
    `select (select count(*) from public.invitations where email in (${list}))::int+(select count(*) from public.profiles where email in (${list}))::int+(select count(*) from auth.users where email in (${list}))::int as n`,
  );
  assert.equal(left.n, 0, "synthetic rows removed");
};

try {
  await b.command("Browser.grantPermissions", {
    origin,
    permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
  });
  await b.command("Emulation.setFocusEmulationEnabled", { enabled: true });

  // ---- Admin: create, share dialog, repeated copy, list copy, fallback ----
  await b.viewport(1440);
  await b.login(u.admin.email, secrets.testPassword);
  await b.go("/admin/invitations");
  await b.fill("input[name=email]", emails.coach);
  await tap("שליחת הזמנה");
  await b.wait("!!document.querySelector('dialog[open]')", "share dialog");
  const dialogText = await b.evaluate("document.querySelector('dialog[open]').innerText");
  assert.match(dialogText, /ההזמנה נוצרה/);
  assert.match(dialogText, /שליחת המייל נכשלה/);
  assert.ok(dialogText.includes(emails.coach));
  assert.match(await text(), /ההזמנה נוצרה, אך שליחת המייל נכשלה/);
  await b.shot("01-admin-dialog-email-failed");
  pass("admin: invitation created, email failure reported, share dialog opened");

  let [coachRow, ...extra] = await rows(emails.coach);
  assert.equal(extra.length, 0);
  assert.equal(coachRow.has_nonce, true);
  const url1 = await copyFrom("dialog[open]");
  assert.equal(sha256(tokenOf(url1)), coachRow.token_hash, "copied link is the issued token");
  await b.shot("02-admin-dialog-copied");
  const url2 = await copyFrom("dialog[open]");
  assert.equal(url2, url1, "repeat copy yields the same link");
  const after = await rows(emails.coach);
  assert.equal(after.length, 1, "copying created no invitation");
  assert.equal(after[0].token_hash, coachRow.token_hash, "copying issued no token");
  assert.equal(after[0].revoked_at, null, "copying revoked nothing");
  pass("copied link = issued (emailed) token; repeated copy is stable and read-only");

  await tap("סגירה", "dialog[open] button");
  await b.wait("!document.querySelector('dialog[open]')", "dialog closed");
  await b.wait("document.querySelector('input[name=email]').value===''", "form cleared after closing");
  await b.go("/admin/invitations");
  const rowSelector = `li:has(span[dir=ltr])`;
  await mark(emails.coach, "target");
  const url3 = await copyFrom("li[data-e2e=target]");
  assert.equal(url3, url1, "list copy yields the same link");
  void rowSelector;
  pass("admin list: copy link for a pending invitation returns the same link");

  // Clipboard refused (e.g. permission denied): link offered for manual copy.
  await b.evaluate(
    "Object.defineProperty(navigator,'clipboard',{value:{write:()=>Promise.reject(new Error('denied')),writeText:()=>Promise.reject(new Error('denied'))},configurable:true})",
  );
  await tap("העתקת קישור להזמנה", "li[data-e2e=target] button");
  await b.wait("!!document.querySelector('li[data-e2e=target] input[readonly]')", "manual fallback");
  assert.equal(
    await b.evaluate("document.querySelector('li[data-e2e=target] input[readonly]').value"),
    url1,
  );
  await b.shot("03-admin-manual-fallback");
  pass("clipboard refused: the same link is shown for manual copying");

  // ---- Authorization at the server boundary ----
  for (const who of ["coach", "othercoach", "trainee"]) {
    const s = await login(u[who].email);
    assert.equal(await rpcError(s, coachRow.id), "HB004", who);
  }
  assert.notEqual(await rpcError(client(), coachRow.id), "none", "anon denied");
  const adminSession = await login(u.admin.email);
  assert.equal(await rpcError(adminSession, coachRow.id), "none");
  pass("only the authorized admin can obtain the link; companions, trainees and anon are denied");

  // ---- Register through the copied link ----
  await register(url1, "E2E Link Coach");
  assert.match(await b.evaluate("location.pathname"), /^\/coach/);
  [coachRow] = await rows(emails.coach);
  assert.notEqual(coachRow.accepted_at, null);
  const [profile] = await sql(
    `select role from public.profiles where email=${literal(emails.coach)}`,
  );
  assert.equal(profile.role, "coach");
  await b.shot("04-registered-via-copied-link");
  pass("registration through the copied link completes (coach)");

  await b.command("Network.clearBrowserCookies");
  await open(url1);
  assert.ok(!(await b.evaluate("!!document.querySelector('input[name=confirmation]')")));
  assert.match(await text(), /אפשר לפנות למזמין/);
  assert.equal(await rpcError(adminSession, coachRow.id), "HB004");
  await b.login(u.admin.email, secrets.testPassword);
  await b.go("/admin/invitations");
  await mark(emails.coach, "done");
  assert.match(await b.evaluate("document.querySelector('li[data-e2e=done]').innerText"), /הושלמה/);
  assert.equal(
    await b.evaluate("document.querySelector('li[data-e2e=done]').innerText.includes('העתקת קישור')"),
    false,
  );
  pass("after registration the link is unusable and no longer copyable");

  // ---- Companion on a phone: trainee invitation, copy, register ----
  await b.viewport(390, 844);
  await b.login(u.coach.email, secrets.testPassword);
  await b.go("/coach/invitations");
  await b.fill("input[name=email]", emails.trainee);
  await b.fill("input[name=initialTargetSteps]", "7500");
  await tap("שליחת הזמנה");
  await b.wait("!!document.querySelector('dialog[open]')", "share dialog (mobile)");
  const dialogBox = await b.evaluate(
    "(()=>{const r=document.querySelector('dialog[open]').getBoundingClientRect();return {l:r.left,r:r.right,w:innerWidth,dir:getComputedStyle(document.querySelector('dialog[open]')).direction}})()",
  );
  assert.ok(dialogBox.l >= 0 && dialogBox.r <= dialogBox.w, "dialog fits the phone width");
  assert.equal(dialogBox.dir, "rtl");
  const turl = await copyFrom("dialog[open]");
  await b.shot("05-coach-mobile-dialog-copied");
  const overflow = await b.overflow();
  assert.ok(overflow.scroll <= overflow.width, "no sideways scroll");
  const [traineeRow] = await rows(emails.trainee);
  assert.equal(sha256(tokenOf(turl)), traineeRow.token_hash);
  assert.equal(traineeRow.initial_target_steps, 7500);
  const other = await login(u.othercoach.email);
  assert.equal(await rpcError(other, traineeRow.id), "HB004");
  assert.equal(await rpcError(adminSession, traineeRow.id), "HB004");
  pass("companion (mobile, RTL): dialog fits, copy works; other companion and admin are denied");
  await register(turl, "E2E Link Trainee");
  const [enrolled] = await sql(
    `select p.role,ct.coach_id,(select target_steps from public.step_targets t where t.trainee_id=p.id order by effective_from desc limit 1) as target
     from public.profiles p join public.coach_trainees ct on ct.trainee_id=p.id where p.email=${literal(emails.trainee)}`,
  );
  assert.equal(enrolled.role, "trainee");
  assert.equal(enrolled.coach_id, u.coach.id);
  assert.equal(enrolled.target, 7500);
  pass("registration through the copied link completes (trainee, assigned to the companion with the target)");

  // ---- Expired invitation: explicit new invitation ----
  await b.login(u.coach.email, secrets.testPassword);
  await b.go("/coach/invitations");
  await b.fill("input[name=email]", emails.expired);
  await b.fill("input[name=initialTargetSteps]", "6000");
  await tap("שליחת הזמנה");
  await b.wait("!!document.querySelector('dialog[open]')", "share dialog (expiring)");
  const oldUrl = await copyFrom("dialog[open]");
  const [old] = await rows(emails.expired);
  await sql(
    // Terms are immutable by trigger; backdate only this synthetic row.
    `begin; set local session_replication_role = replica; update public.invitations set created_at=now()-interval '8 days',expires_at=now()-interval '1 minute' where id=${literal(old.id)}; commit;`,
  );
  const coachSession = await login(u.coach.email);
  assert.equal(await rpcError(coachSession, old.id), "HB007");
  await b.go("/coach/invitations");
  await mark(emails.expired, "expired");
  const expiredText = await b.evaluate("document.querySelector('li[data-e2e=expired]').innerText");
  assert.match(expiredText, /פגה/);
  assert.ok(!expiredText.includes("העתקת קישור"), "expired link not copyable");
  await b.shot("06-coach-expired-row");
  await tap("יצירת הזמנה חדשה", "li[data-e2e=expired] button");
  await b.wait("!!document.querySelector('dialog[open]')", "dialog after new invitation");
  const newUrl = await copyFrom("dialog[open]");
  assert.notEqual(newUrl, oldUrl);
  const both = await rows(emails.expired);
  assert.equal(both.length, 2);
  assert.equal(both[0].live, false);
  assert.equal(both[0].revoked_at, null, "expired row kept as history");
  assert.equal(both[1].live, true);
  assert.equal(both[1].initial_target_steps, 6000);
  assert.equal(sha256(tokenOf(newUrl)), both[1].token_hash);
  await b.shot("07-coach-reissued-dialog");
  await tap("סגירה", "dialog[open] button");
  await b.command("Network.clearBrowserCookies");
  await open(oldUrl);
  assert.match(await text(), /אפשר לפנות למזמין/);
  assert.ok(!(await b.evaluate("!!document.querySelector('input[name=confirmation]')")), "expired link refused");
  await open(newUrl);
  await b.wait("!!document.querySelector('input[name=confirmation]')", "new link opens registration");
  pass("expired: not copyable; explicit new invitation (same target) yields a working link, old link refused");

  // ---- Re-send (rotation): dialog survives the refresh; previous link retired ----
  await b.login(u.coach.email, secrets.testPassword);
  await b.go("/coach/invitations");
  await mark(emails.expired, "rows");
  await tap("שליחה מחדש", "li[data-e2e=rows] button");
  await b.wait("!!document.querySelector('dialog[open]')", "dialog after re-send");
  const resentUrl = await copyFrom("dialog[open]");
  assert.notEqual(resentUrl, newUrl);
  const all = await rows(emails.expired);
  assert.equal(all.length, 3);
  assert.notEqual(all[1].revoked_at, null, "re-send retired the previous invitation");
  assert.equal(sha256(tokenOf(resentUrl)), all[2].token_hash);
  await tap("סגירה", "dialog[open] button");
  await b.command("Network.clearBrowserCookies");
  await open(newUrl);
  assert.match(await text(), /אפשר לפנות למזמין/);
  await open(resentUrl);
  await b.wait("!!document.querySelector('input[name=confirmation]')", "re-sent link opens registration");
  pass("re-send: share dialog with the new link; the previous link is refused");

  // ---- Existing flows ----
  await b.viewport(1440);
  await b.login(u.trainee.email, secrets.testPassword);
  assert.match(await b.evaluate("location.pathname"), /^\/app/);
  pass("existing password login still works");
  assert.deepEqual(
    b.consoleErrors.filter((e) => !/favicon|404|428/.test(e)),
    [],
  );
  pass("no browser console errors");
} catch (error) {
  await b.shot("99-failure").catch(() => {});
  throw error;
} finally {
  b.close();
  await cleanup();
  console.log("Removed all synthetic rows for run " + run);
}
writeFileSync(
  resolve(directory, "invitation-link-browser.json"),
  JSON.stringify({ at: new Date().toISOString(), app: secrets.appURL, run, checks, cleaned: true }, null, 2),
);
