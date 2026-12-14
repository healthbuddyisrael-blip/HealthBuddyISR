// LOCAL ONLY. Weekly reporting workflow end-to-end: fresh PostgreSQL database
// (real migrations + RLS), simulated local Auth/Storage gateway, the built
// Next.js app and headless Edge. Synthetic example.test accounts only.
// Prerequisites: node scripts/setup-isolated.mjs && npm run build.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import { deflateSync } from "node:zlib";
import { createClient } from "@supabase/supabase-js";
import { asUser, createDatabase, literal, sql, sqlFile } from "./database.mjs";
import { startGateway } from "./gateway.mjs";
import { launchEdge } from "./cdp.mjs";
import {
  SCREENSHOT_MAX_SIDE,
  SCREENSHOT_SERVER_MAX_BYTES,
  imageDimensions,
} from "../../src/lib/pilot/image.ts";

const database = "healthbuddy_integration_" + randomBytes(8).toString("hex");
const directory = resolve(".local-postgres/weekly-workflow", database);
mkdirSync(directory, { recursive: true });
const results = [];
const pass = (name) => {
  results.push(name);
  console.log("PASS " + name);
};
const isolated = readFileSync(".env.local", "utf8");
assert.match(isolated, /NEXT_PUBLIC_SUPABASE_URL=http:\/\/127\.0\.0\.1:54321/);
assert.doesNotMatch(isolated, /jvfevkatchjmajrioxod/);

// Solid-colour PNG "screenshots" of distinct sizes (no image libraries).
function png(width, height, [r, g, b]) {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const x of buf) c = table[(c ^ x) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    data.copy(out, 8);
    out.writeUInt32BE(
      crc(Buffer.concat([Buffer.from(type, "ascii"), data])),
      8 + data.length,
    );
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set([r, g, b], 1 + x * 3);
  const raw = Buffer.concat(
    Array.from({ length: height }, (_, y) => {
      const line = Buffer.from(row);
      // a light "status bar" stripe makes thumbnails look like phone screenshots
      if (y < 24)
        for (let x = 0; x < width; x++) line.set([245, 245, 245], 1 + x * 3);
      return line;
    }),
  );
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const colours = [
  [37, 99, 235],
  [22, 133, 106],
  [217, 119, 6],
  [124, 58, 237],
  [219, 39, 119],
  [8, 145, 178],
  [71, 85, 105],
  [180, 35, 24],
];
const files = colours.map((c, i) => {
  const path = resolve(directory, `screenshot-${i + 1}.png`);
  // The first one is a real phone-sized screenshot (exercises downscaling).
  writeFileSync(path, i === 0 ? png(1290, 2796, c) : png(180, 360, c));
  return path;
});
const replacement = resolve(directory, "screenshot-replacement.png");
writeFileSync(replacement, png(200, 400, [15, 23, 42]));

createDatabase(database);
sqlFile(database, "supabase/tests/postgres_harness.sql");
for (const file of readdirSync("supabase/migrations")
  .filter((f) => f.endsWith(".sql"))
  .sort())
  sqlFile(database, "supabase/migrations/" + file);
sqlFile(database, "tests/isolated/fixture.sql");
// Two more assigned trainees and readable synthetic names (fixture only).
sql(
  database,
  `begin;
  insert into auth.users(id,email,email_confirmed_at) select ('f1000000-0000-4000-8000-00000000000'||n)::uuid,'isolated-'||n||'@example.test',now() from generate_series(7,8)n;
  insert into public.profiles(id,email,full_name,role) values
   ('f1000000-0000-4000-8000-000000000007','isolated-7@example.test','מרים בת-שבע רוזנבלום-אלקיים מקיבוץ שדה נחום','trainee'),
   ('f1000000-0000-4000-8000-000000000008','isolated-8@example.test','Yossi Mizrahi','trainee');
  insert into public.coach_trainees(coach_id,trainee_id) values('f1000000-0000-4000-8000-000000000002','f1000000-0000-4000-8000-000000000007'),('f1000000-0000-4000-8000-000000000002','f1000000-0000-4000-8000-000000000008');
  insert into public.step_targets(trainee_id,created_by,effective_from,target_steps) select id,'f1000000-0000-4000-8000-000000000002',public.business_date(),8000 from public.profiles where id in('f1000000-0000-4000-8000-000000000007','f1000000-0000-4000-8000-000000000008');
  insert into public.pilot_participants(trainee_id,starts_on,created_by) select id,public.coaching_week_start(public.business_date())-14,'f1000000-0000-4000-8000-000000000001' from public.profiles where id in('f1000000-0000-4000-8000-000000000007','f1000000-0000-4000-8000-000000000008');
  update public.profiles set full_name=case right(id::text,1) when '1' then 'מנהלת המערכת' when '2' then 'אורית המאמנת' when '3' then 'מאמן אחר' when '4' then 'נועה כהן' when '5' then 'דניאל לוי-אברהמוב' else full_name end where id::text like 'f1000000%';
  commit;`,
);
const id = (n) => "f1000000-0000-4000-8000-00000000000" + n;
sqlFile(database, "tests/isolated/fixture-baselines.sql");
const preview = process.argv.includes("--preview");
const previewLogins = {
  password: "1234",
  aliases: {
    "coach@demo.test": "isolated-2@example.test",
    "admin@demo.test": "isolated-1@example.test",
    "trainee@demo.test": "isolated-5@example.test",
  },
};
const gateway = await startGateway(
  database,
  directory,
  preview ? previewLogins : null,
);
const client = async (n) => {
  const c = createClient(
    "http://127.0.0.1:54321",
    "sb_publishable_isolated_local_test_only",
    {
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );
  const r = await c.auth.signInWithPassword({
    email: `isolated-${n}@example.test`,
    password: gateway.password,
  });
  assert.equal(r.error, null);
  return c;
};
const dates = JSON.parse(
  sql(
    database,
    "select jsonb_build_object('today',public.business_date(),'current',public.coaching_week_start(public.business_date()),'week',public.coaching_week_start(public.business_date())-7)",
  ),
);
const add = (date, n) =>
  new Date(new Date(date + "T12:00:00Z").getTime() + n * 86400000)
    .toISOString()
    .slice(0, 10);
const week = dates.week;
const days = Array.from({ length: 7 }, (_, i) => add(week, i));
const conversationDay = add(week, 7);
let app, edge;
try {
  // Seed other trainees through the real RPCs as the assigned coach.
  const coachApi = await client(2);
  const seed = async (trainee, date, steps, evidence) => {
    let path = null;
    if (evidence) {
      path = `${trainee}/${date}/${randomUUID()}.png`;
      const up = await coachApi.storage
        .from("trainee-daily-evidence")
        .upload(path, readFileSync(files[days.indexOf(date)]), {
          contentType: "image/png",
          upsert: false,
        });
      assert.equal(up.error, null);
    }
    const r = await coachApi.rpc("save_daily_report", {
      p_trainee_id: trainee,
      p_date: date,
      p_steps: steps,
      p_strength: steps % 2 === 0,
      p_aerobic: steps > 7000,
      p_screenshot_path: path,
      p_expected_revision: null,
    });
    assert.equal(r.error, null, JSON.stringify(r.error));
  };
  for (const [i, date] of days.entries())
    await seed(id(7), date, 6000 + i * 700, true);
  for (const date of days.slice(0, 3))
    await seed(id(4), date, 4200, date !== days[1]);
  const conversation = (trainee, extra) =>
    coachApi.rpc("save_weekly_conversation", {
      p_trainee_id: trainee,
      p_reporting_week: week,
      p_call_date: null,
      p_method: null,
      p_duration: null,
      p_what_worked: null,
      p_difficulties: null,
      p_next_week_goal: null,
      p_medical_issue: null,
      p_note: "",
      p_not_held_reason: null,
      p_expected_revision: null,
      ...extra,
    });
  assert.equal(
    (
      await conversation(id(7), {
        p_status: "held",
        p_call_date: conversationDay,
        p_method: "video",
        p_duration: 20,
        p_what_worked: "הליכות בוקר קבועות",
        p_difficulties: "מזג אוויר",
        p_next_week_goal: "8,500 צעדים ביום",
        p_medical_issue: false,
      })
    ).error,
    null,
  );
  assert.equal(
    (
      await conversation(id(4), {
        p_status: "not_held",
        p_not_held_reason: "המתאמנת בחופשה בחו״ל ולא הייתה זמינה",
      })
    ).error,
    null,
  );
  assert.equal(
    (
      await coachApi.rpc("finalize_weekly_report", {
        p_trainee_id: id(7),
        p_week_start: week,
        p_acknowledged_missing: [],
        p_expected_revision: null,
      })
    ).error,
    null,
  );
  pass(
    "seeded complete, partial/not-held and empty weeks through the real RPCs",
  );
  // A direct Storage API upload over 1MB is refused (bucket limit, any path).
  const oversized = Buffer.concat([
    readFileSync(files[1]).subarray(0, 8),
    randomBytes(1024 * 1024 + 1),
  ]);
  const tooBig = await coachApi.storage
    .from("trainee-daily-evidence")
    .upload(`${id(4)}/${days[3]}/${randomUUID()}.png`, oversized, {
      contentType: "image/png",
      upsert: false,
    });
  assert.ok(tooBig.error, "oversized direct upload refused");
  pass("direct Storage uploads over 1MB are refused");

  app = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "-p",
      "3114",
      "-H",
      "127.0.0.1",
    ],
    { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  let log = "";
  app.stdout.on("data", (b) => (log += b));
  app.stderr.on("data", (b) => (log += b));
  for (let n = 0; n < 60; n++) {
    try {
      if ((await fetch("http://localhost:3114/login")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
    if (n === 59) throw new Error("Local app failed to start: " + log);
  }
  // --preview (npm run preview:weekly): keep the seeded local app running for manual browsing
  // instead of running the browser checks. Ctrl+C stops it and the gateway.
  if (preview) {
    console.log(
      [
        "",
        "Local preview: http://localhost:3114/login  (password 1234)",
        "  coach@demo.test    coach (אורית המאמנת)",
        "  admin@demo.test    admin",
        "  trainee@demo.test  trainee (empty week, try the flow)",
        "Press Ctrl+C to stop.",
      ].join("\n"),
    );
    await new Promise((r) => process.once("SIGINT", r));
    app.kill();
    await gateway.close();
    process.exit(0);
  }
  const b = (edge = await launchEdge({
    directory,
    baseURL: "http://localhost:3114",
  }));
  const widths = [320, 375, 390, 768, 1024, 1440];
  const layout = async (name) => {
    for (const w of widths) {
      await b.viewport(w);
      await new Promise((r) => setTimeout(r, 150));
      const o = await b.overflow();
      if (o.scroll > o.width + 1)
        o.widest = await b.evaluate(
          "[...document.querySelectorAll('body *')].filter(e=>{const r=e.getBoundingClientRect();return r.right>innerWidth+1||r.left<-1}).map(e=>e.tagName+'.'+String(e.className).slice(0,60)+'@'+Math.round(e.getBoundingClientRect().left)).slice(0,8)",
        );
      assert.ok(
        o.scroll <= o.width + 1 && o.bad.length === 0,
        `${name} overflow at ${w}: ${JSON.stringify(o)}`,
      );
    }
    await b.viewport(1440);
  };
  const db = (q) => asUser(database, id(2), q);

  // 1. Coach dashboard
  await b.login("isolated-2@example.test", gateway.password);
  await b.viewport(1440);
  await b.go("/coach");
  await b.wait(
    "document.body.innerText.includes('דניאל לוי-אברהמוב')",
    "coach cards",
  );
  const cardText = await b.evaluate("document.body.innerText");
  for (const t of [
    "המתאמנים שלי",
    "הושלם",
    "טרם דווח",
    "שיחה לא התקיימה",
    "דורשים טיפול",
    "פתיחת דיווח שבועי",
  ])
    assert.ok(cardText.includes(t), "dashboard shows " + t);
  assert.equal(
    await b.evaluate(
      "document.querySelectorAll('[aria-label=\"מצב הדיווח לפי ימים\"]').length",
    ),
    4,
  );
  await b.shot("01-coach-dashboard-desktop");
  await b.viewport(390);
  await b.shot("02-coach-dashboard-mobile");
  await layout("coach dashboard");
  pass(
    "coach dashboard: status, X/7, conversation and next action per trainee; no overflow 320–1440",
  );

  // 2. Seven daily drafts in one pass, without screenshots
  await b.go(`/coach/trainees/${id(5)}?reportWeek=${week}`);
  await b.wait(
    `!!document.querySelector('#day-${days[0]} input[name=steps]')`,
    "Sunday editor open",
  );
  for (const [i, date] of days.entries()) {
    const scope = `#day-${date}`;
    await b.wait(
      `!!document.querySelector('${scope} input[name=steps]')`,
      "editor " + date,
    );
    await b.fill(
      `${scope} input[name=steps]`,
      String(i === 3 ? 0 : 5000 + i * 500),
    );
    await b.click(`${scope} input[name=strength][value=${i % 2 === 0}]`);
    await b.click(`${scope} input[name=aerobic][value=${i % 3 === 0}]`);
    await b.click(`${scope} button[value=next]`);
    await b.wait(
      `!document.querySelector('${scope} input[name=steps]')`,
      "saved " + date,
    );
  }
  await b.wait(
    "document.body.innerText.includes('7/7')",
    "summary updated without manual refresh",
  );
  const drafts = db(
    `select jsonb_agg(jsonb_build_object('d',date,'s',steps,'e',screenshot_path,'r',revision,'c',created_by_role) order by date) from public.daily_steps where trainee_id=${literal(id(5))} and date between ${literal(week)} and ${literal(days[6])}`,
  );
  assert.equal(drafts.length, 7);
  assert.ok(drafts.every((d) => d.e === null && d.r === 1 && d.c === "coach"));
  assert.equal(drafts[3].s, 0);
  // 20261214000100: missing screenshots are a warning, not a blocking state.
  const afterDrafts = await b.evaluate("document.body.innerText");
  assert.ok(afterDrafts.includes("חסרים 7 צילומים"), "count flag shown");
  assert.ok(
    !afterDrafts.includes("ממתין לצילום"),
    "no blocking evidence state",
  );
  assert.ok(
    await b.evaluate(
      "document.querySelector('#finalize-screenshot-warning')?.innerText.includes('חסרים 7 צילומי מסך')",
    ),
    "non-blocking warning before closing",
  );
  pass(
    "coach saves Sunday–Saturday drafts with 'save and next', zero steps kept, no screenshot required; non-blocking warning shows 7 missing",
  );
  await b.shot("03-weekly-after-drafts");

  // 3. Bulk upload: 8 files → default order, conflict, removal, replacement
  // The upload panel opens only from the header button.
  assert.equal(
    await b.evaluate("!!document.getElementById('evidence')"),
    false,
  );
  await b.clickText("העלאת צילומי מסך");
  await b.wait(
    "!!document.getElementById('bulk-evidence-input')",
    "upload panel",
  );
  await b.setFiles("#bulk-evidence-input", files);
  await b.wait(
    "document.querySelectorAll('#evidence ol select').length===8",
    "eight thumbnails",
  );
  const assigned = await b.evaluate(
    "Array.from(document.querySelectorAll('#evidence ol select')).map(s=>s.value)",
  );
  assert.deepEqual(assigned, [...days, ""]);
  assert.ok(
    await b.evaluate(
      "Array.from(document.querySelectorAll('#evidence button')).find(x=>x.textContent.includes('שמירת'))?.disabled",
    ),
  );
  assert.ok((await b.evaluate("document.body.innerText")).includes("8 תמונות"));
  pass(
    "multiple selection: default assignment follows selection order; 8th image left unassigned and blocks saving",
  );
  await b.click('#evidence button[aria-label="הסרת תמונה 8"]');
  await b.fill("#evidence ol li:nth-child(2) select", days[0]);
  await b.wait(
    "document.querySelector('#evidence').innerText.includes('יותר מתמונה אחת')",
    "duplicate-day conflict",
  );
  await b.shot("04-bulk-conflict");
  await b.fill("#evidence ol li:nth-child(2) select", days[1]);
  await b.evaluate(
    "Array.from(document.querySelectorAll('#evidence ol li:nth-child(3) button')).find(x=>x.textContent.includes('החלפה')).click()",
  );
  await b.setFiles("#bulk-evidence-replace", [replacement]);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(
    await b.evaluate("document.querySelectorAll('#evidence ol select').length"),
    7,
  );
  assert.ok(
    !(await b.evaluate(
      "document.querySelector('#evidence').innerText.includes('יותר מתמונה אחת')",
    )),
  );
  pass(
    "assignment can be changed, conflicts are explained, images removed and replaced before saving",
  );
  await b.shot("05-bulk-assignment-grid");
  await b.viewport(390);
  await b.shot("06-bulk-assignment-mobile");
  await b.viewport(1440);
  await b.clickText("שמירת 7 צילומים");
  await b.wait(
    "(document.querySelector('#evidence').innerText.match(/נשמר\\n/g)||[]).length===7 || document.querySelector('#evidence').innerText.includes('כל 7 הצילומים נשמרו')",
    "batch saved",
  );
  const evidence = db(
    `select jsonb_agg(jsonb_build_object('d',date,'p',screenshot_path,'r',revision) order by date) from public.daily_steps where trainee_id=${literal(id(5))} and date between ${literal(week)} and ${literal(days[6])}`,
  );
  assert.ok(
    evidence.every((e) => e.p && e.p.split("/")[1] === e.d && e.r === 2),
    JSON.stringify(evidence),
  );
  // Every stored screenshot is a compressed JPEG within the size policy; the
  // replacement (200×400) is identified by its pixels (no upscaling).
  const stored = db(
    `select jsonb_agg(jsonb_build_object('n',name,'s',(metadata->>'size')::int) order by name) from storage.objects where name like ${literal(id(5) + "/%")}`,
  );
  for (const o of stored) {
    assert.match(o.n, /\.jpg$/, "stored as JPEG");
    const bytes = new Uint8Array(
      readFileSync(
        resolve(
          directory,
          "objects",
          "trainee-daily-evidence",
          ...o.n.split("/"),
        ),
      ),
    );
    assert.equal(bytes.length, o.s);
    assert.ok(o.s <= SCREENSHOT_SERVER_MAX_BYTES, "within byte budget");
    const size = imageDimensions(bytes);
    assert.ok(size && Math.max(size.width, size.height) <= SCREENSHOT_MAX_SIDE);
    if (o.n.includes("/" + days[2] + "/"))
      assert.deepEqual(
        size,
        { width: 200, height: 400 },
        "Tuesday received the replacement image",
      );
  }
  assert.equal(
    stored.filter((o) => o.n.includes("/" + days[2] + "/")).length,
    1,
  );
  assert.equal(
    db(
      `select count(*) from storage.objects where name like ${literal(id(5) + "/%")}`,
    ),
    7,
    "no duplicate objects",
  );
  assert.equal(
    db(
      `select count(*) from public.daily_report_revisions where trainee_id=${literal(id(5))}`,
    ),
    14,
  );
  await b.wait(
    "document.body.innerText.includes('חסר תיעוד שיחה שבועית') && !document.querySelector('#finalize').innerText.includes('חסר צילום מסך ליום') && document.querySelector('article header').innerText.includes('ממתין לשיחה')",
    "statuses refresh after batch",
  );
  pass(
    "batch upload persists one screenshot per day to the matching date path; revisions appended; statuses refresh",
  );
  // The student companion opens a day's screenshot from the day row (fresh link).
  await b.wait(
    `!!document.querySelector('#day-${days[0]} button[aria-label^="צפייה בצילום"]')`,
    "evidence button",
  );
  await b.click(`#day-${days[0]} button[aria-label^="צפייה בצילום"]`);
  await b.wait(
    "(()=>{const i=document.querySelector('dialog[open] img');return !!i&&i.complete&&i.naturalWidth>0})()",
    "evidence image loaded",
  );
  await b.shot("06b-evidence-viewer");
  await b.click('dialog[open] button[aria-label="סגירה"]');
  await b.wait("!document.querySelector('dialog[open]')", "viewer closed");
  pass("student companion opens the day's screenshot from the day row");

  // 4. Finalization blocked without conversation; not-held then held + medical
  assert.ok(
    await b.evaluate(
      "Array.from(document.querySelectorAll('#finalize button')).find(x=>x.textContent.includes('סגירת הדיווח'))?.disabled",
    ),
  );
  await b.click("#conversation input[name=status][value=not_held]");
  await b.evaluate(
    "document.querySelector('#conversation form').requestSubmit()",
  );
  await b.wait(
    "document.querySelector('#conversation [role=alert]')?.textContent.includes('מדוע')",
    "reason required",
  );
  await b.fill(
    "#conversation textarea[name=reason]",
    "לא ענה לטלפון, נקבעה שיחה חוזרת",
  );
  await b.evaluate(
    "document.querySelector('#conversation form').requestSubmit()",
  );
  await b.wait(
    "document.querySelector('#conversation').innerText.includes('שיחה לא התקיימה')",
    "not held saved",
  );
  pass(
    "conversation status required; 'לא התקיימה' requires and stores a reason",
  );
  await b.clickText("עריכת התיעוד");
  await b.click("#conversation input[name=status][value=held]");
  await b.evaluate(
    "document.querySelector('#conversation form').requestSubmit()",
  );
  await b.wait(
    "!!document.querySelector('#conversation [role=alert]')",
    "held validation",
  );
  await b.fill("#conversation input[name=call_date]", conversationDay);
  await b.fill("#conversation input[name=duration]", "0");
  await b.click("#conversation input[name=method][value=phone]");
  for (const [n, v] of [
    ["what_worked", "עמד ביעד ברוב הימים"],
    ["difficulties", "כאב בברך אחרי הליכה ארוכה"],
    ["next_week_goal", "7,000 צעדים ביום + 2 אימוני כוח"],
  ])
    await b.fill(`#conversation textarea[name=${n}]`, v);
  await b.click("#conversation input[name=medical_issue][value=true]");
  await b.evaluate(
    "document.querySelector('#conversation form').requestSubmit()",
  );
  await b.wait(
    "document.querySelector('#conversation [role=alert]')?.textContent.includes('דקה')",
    "duration validation",
  );
  await b.fill("#conversation input[name=duration]", "25");
  await b.evaluate(
    "document.querySelector('#conversation form').requestSubmit()",
  );
  await b.wait(
    "document.querySelector('#conversation').innerText.includes('שיחה התקיימה')",
    "held saved",
  );
  const call = db(
    `select jsonb_agg(to_jsonb(h)) from public.weekly_coaching_checkins h where trainee_id=${literal(id(5))}`,
  );
  assert.equal(call.length, 1);
  assert.equal(call[0].week_start, conversationDay);
  assert.equal(call[0].revision, 2);
  assert.equal(call[0].medical_issue, true);
  assert.equal(call[0].conversation_method, "phone");
  pass(
    "held conversation validates method/duration; repeat saves update one record (no duplicates)",
  );

  await b.clickText("סגירת הדיווח השבועי");
  await b.wait(
    "document.querySelector('#finalize').innerText.includes('נסגר')",
    "finalized",
  );
  await b.wait(
    "document.querySelector('article header').innerText.includes('הושלם')",
    "status completed",
  );
  assert.equal(
    db(
      `select count(*) from public.weekly_report_finalizations where trainee_id=${literal(id(5))}`,
    ),
    1,
  );
  pass(
    "weekly report finalized server-side once all rules pass; header shows הושלם",
  );
  await b.command("Runtime.evaluate", { expression: "window.scrollTo(0,0)" });
  await b.shot("07-weekly-finalized-desktop");
  await b.viewport(390);
  await b.shot("08-weekly-finalized-mobile");
  await layout("weekly report (coach)");

  // 5. Edit after finalization: same logical report, visible on the week
  await b.go(`/coach/trainees/${id(5)}?reportWeek=${week}`);
  // Re-click until the editor opens (the first click can land before the
  // freshly navigated page attaches its handlers).
  await b.wait(
    `!!document.querySelector('#day-${days[3]} input[name=steps]') || (document.querySelector('#day-${days[3]} button[aria-label^="עריכת"]')?.click(), false)`,
    "reopen day",
  );
  await b.fill(`#day-${days[3]} input[name=steps]`, "1200");
  await b.click(`#day-${days[3]} button[value=close]`);
  await b.wait(
    "document.body.innerText.includes('עודכן אחרי הסגירה')",
    "post-finalization flag",
  );
  assert.equal(
    db(
      `select count(*) from public.daily_steps where trainee_id=${literal(id(5))} and date=${literal(days[3])}`,
    ),
    1,
  );
  assert.equal(
    db(
      `select to_jsonb(screenshot_path is not null) from public.daily_steps where trainee_id=${literal(id(5))} and date=${literal(days[3])}`,
    ),
    true,
  );
  pass(
    "editing after finalization updates the same daily record, keeps evidence and is flagged",
  );

  // 6. Admin: alerts, table, the same weekly report read-only
  await b.login("isolated-1@example.test", gateway.password);
  await b.go("/admin");
  await b.wait(
    "document.body.innerText.includes('דורש תשומת לב')",
    "admin overview",
  );
  let text = await b.evaluate("document.body.innerText");
  assert.ok(
    text.includes("כאב או בעיה רפואית") && text.includes("שיחה לא התקיימה"),
  );
  await b.shot("09-admin-overview-desktop");
  await layout("admin overview");
  await b.go(`/admin/pilot?reportWeek=${week}`);
  await b.wait("!!document.querySelector('table')", "admin table");
  text = await b.evaluate("document.querySelector('main').innerText");
  for (const t of [
    "כיסוי ימי דיווח",
    "חסרים צילומים",
    "שיחה לא התקיימה",
    "בעיה רפואית",
    "3/7",
    "0/7",
    "7/7",
  ])
    assert.ok(text.includes(t), "admin shows " + t);
  assert.ok(
    await b.evaluate("document.body.textContent.includes('אחריות לדיווח')"),
    "detailed attribution retained",
  );
  await b.shot("10-admin-weekly-table");
  await b.viewport(390);
  await b.shot("11-admin-weekly-mobile");
  await layout("admin weekly table");
  await b.go(`/admin/pilot?reportWeek=${week}&filter=medical`);
  await b.wait(
    "document.querySelectorAll('tbody tr').length===1",
    "medical filter",
  );
  await b.click("tbody tr a");
  await b.wait(
    `location.pathname==='/admin/pilot/${id(5)}'`,
    "admin opens weekly report",
  );
  await b.wait(
    "document.body.innerText.includes('כאב בברך')",
    "admin sees conversation",
  );
  assert.equal(
    await b.evaluate(
      "!!document.querySelector('input[name=steps]')||!!document.querySelector('#bulk-evidence-input')",
    ),
    false,
  );
  assert.equal(
    await b.evaluate(
      "Array.from(document.querySelectorAll('button')).some(x=>x.textContent.includes('סגירת הדיווח'))",
    ),
    false,
  );
  assert.ok(await b.evaluate(`location.search.includes('reportWeek=${week}')`));
  await b.shot("12-admin-weekly-report");
  pass(
    "admin: medical (red) and not-held alerts, separate completeness/coverage/conversation metrics, opens the same report read-only",
  );

  // 7. Trainee: same records, no conversation notes, no finalize
  await b.login("isolated-5@example.test", gateway.password);
  await b.go(`/app?reportWeek=${week}`);
  await b.wait(
    "document.body.innerText.includes('הדיווח השבועי שלי')",
    "trainee weekly",
  );
  text = await b.evaluate("document.body.innerText");
  assert.ok(!text.includes("כאב בברך") && !text.includes("שיחה שבועית"));
  assert.ok(
    text.includes("1,200"),
    "trainee sees coach's correction on the shared record",
  );
  await b.go("/app");
  await b.wait(
    "!!document.querySelector('input[name=steps]')",
    "trainee today form",
  );
  await b.shot("13-trainee-current-week-desktop");
  await b.viewport(390);
  await b.shot("14-trainee-current-week-mobile");
  await layout("trainee weekly report");
  pass(
    "trainee sees the shared daily records and today's form, never conversation/medical notes",
  );

  // 8. Unrelated coach is denied
  await b.login("isolated-3@example.test", gateway.password);
  await b.go(`/coach/trainees/${id(5)}?reportWeek=${week}`).catch(() => {});
  await b.wait(
    "!document.querySelector('input[name=steps]') && !document.body.innerText.includes('כאב בברך')",
    "unrelated coach",
  );
  pass("unrelated coach cannot open the trainee's weekly report");
  assert.deepEqual(
    b.consoleErrors.filter((e) => !/favicon|404/.test(e)),
    [],
    "no browser console errors",
  );
  pass("no client-side exceptions or console errors during the workflow");
  writeFileSync(
    resolve(directory, "results.json"),
    JSON.stringify(
      {
        database,
        boundary:
          "Real PostgreSQL RLS; simulated local Auth/Storage HTTP; real Next.js build and headless Edge",
        passed: results,
        timestamp: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  console.log("Evidence: " + directory);
} catch (error) {
  await edge?.shot("99-failure").catch(() => {});
  throw error;
} finally {
  edge?.close();
  app?.kill();
  await gateway.close();
}
