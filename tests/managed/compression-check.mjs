// Managed STAGING only, synthetic accounts.
//   apply  — apply 20261022000300 (1MB evidence bucket limit) once
//   verify — upload a 4.9MB 1290×2796 PNG through the deployed app's bulk
//            upload; check the stored object is a ≤1MB JPEG ≤1600px; check
//            hosted Storage refuses a direct >1MB upload.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launchEdge } from "../isolated/cdp.mjs";
import {
  SCREENSHOT_MAX_SIDE,
  SCREENSHOT_SERVER_MAX_BYTES,
  imageDimensions,
} from "../../src/lib/pilot/image.ts";
import {
  assertIdentity,
  sql,
  literal,
  login,
  secrets,
  directory,
} from "./staging.mjs";

await assertIdentity();
const phase = process.argv[2];
const file = "20261022000300_screenshot_size_limit.sql";
const contents = readFileSync("supabase/migrations/" + file, "utf8");
const sha256 = createHash("sha256").update(contents).digest("hex");
const limits = async () =>
  sql(
    "select id,file_size_limit from storage.buckets where id in ('trainee-daily-evidence','pilot-step-evidence') order by id",
  );

if (phase === "apply") {
  const versions = (
    await sql(
      "select version from supabase_migrations.schema_migrations order by version",
    )
  ).map((r) => r.version);
  assert.equal(versions.at(-1), "20261022000200");
  const [objects] = await sql(
    "select count(*)::int n, md5(string_agg(bucket_id||name||coalesce(metadata::text,''),'|' order by name)) h from storage.objects",
  );
  await sql(
    contents.replace(
      /commit;\s*$/i,
      `insert into supabase_migrations.schema_migrations(version,name) values('${file.split("_")[0]}','${file.slice(15, -4)}'); commit;`,
    ),
  );
  const [after] = await sql(
    "select count(*)::int n, md5(string_agg(bucket_id||name||coalesce(metadata::text,''),'|' order by name)) h from storage.objects",
  );
  assert.deepEqual(after, objects, "existing objects untouched");
  assert.ok(
    (await limits()).every((b) => Number(b.file_size_limit) === 1048576),
  );
  console.log("APPLIED staging " + file + " sha256=" + sha256);
}

if (phase === "verify") {
  const out = resolve(directory, "compression-check");
  mkdirSync(out, { recursive: true });
  const u = secrets.users;
  const t = u.browsertrainee.id;
  const source = resolve(directory, "phone-screenshot.png");
  const original = readFileSync(source);
  const [s] = await sql(
    `select (public.coaching_week_start(public.business_date())-7)::text as last`,
  );
  // A reported day without a screenshot (create the report through the RPC).
  const day = new Date(Date.parse(s.last + "T12:00:00Z") + 5 * 864e5)
    .toISOString()
    .slice(0, 10);
  const coachApi = await login(u.coach.email);
  const [existing] = await sql(
    `select screenshot_path from public.daily_steps where trainee_id=${literal(t)} and date=${literal(day)}`,
  );
  assert.ok(!existing?.screenshot_path, "pick a day without a screenshot");
  if (!existing) {
    const r = await coachApi.rpc("save_daily_report", {
      p_trainee_id: t,
      p_date: day,
      p_steps: 5600,
      p_strength: false,
      p_aerobic: true,
      p_screenshot_path: null,
      p_expected_revision: null,
    });
    assert.equal(r.error, null, JSON.stringify(r.error));
  }
  const b = await launchEdge({
    directory: out,
    port: 9351,
    baseURL: secrets.appURL,
  });
  try {
    await b.login(u.coach.email, secrets.testPassword);
    await b.viewport(1440);
    await b.go(`/coach/trainees/${t}?reportWeek=${s.last}`);
    await b.wait("!!document.getElementById('days')", "report");
    await b.clickText("העלאת צילומי מסך");
    await b.wait("!!document.getElementById('bulk-evidence-input')", "panel");
    await b.setFiles("#bulk-evidence-input", [source]);
    await b.wait(
      "document.querySelectorAll('#evidence ol select').length===1",
      "thumb",
    );
    await b.fill("#evidence ol select", day);
    await b.evaluate(
      "[...document.querySelectorAll('#evidence button')].find(x=>x.textContent.includes('שמירת'))?.click()",
    );
    await b.wait(
      `!!document.querySelector('#day-${day} button[aria-label^="צפייה בצילום"]')`,
      "attached",
    );
    await b.shot("uploaded");
  } finally {
    b.close();
  }
  const [row] = await sql(
    `select d.screenshot_path p,(o.metadata->>'size')::int size,o.metadata->>'mimetype' mime from public.daily_steps d join storage.objects o on o.name=d.screenshot_path and o.bucket_id='trainee-daily-evidence' where d.trainee_id=${literal(t)} and d.date=${literal(day)}`,
  );
  const signed = await coachApi.storage
    .from("trainee-daily-evidence")
    .createSignedUrl(row.p, 60);
  const bytes = new Uint8Array(
    await (await fetch(signed.data.signedUrl)).arrayBuffer(),
  );
  const dims = imageDimensions(bytes);
  const result = {
    original: {
      bytes: original.length,
      ...imageDimensions(new Uint8Array(original)),
    },
    stored: {
      path: row.p.split("/").pop(),
      bytes: row.size,
      mime: row.mime,
      ...dims,
    },
  };
  assert.match(row.p, /\.jpg$/);
  assert.equal(row.mime, "image/jpeg");
  assert.equal(bytes.length, row.size);
  assert.ok(row.size <= SCREENSHOT_SERVER_MAX_BYTES);
  assert.ok(dims && Math.max(dims.width, dims.height) <= SCREENSHOT_MAX_SIDE);
  // Hosted Storage refuses a direct upload over 1MB (any client).
  const direct = await coachApi.storage
    .from("trainee-daily-evidence")
    .upload(
      `${t}/${day}/${randomUUID()}.png`,
      Buffer.concat([original.subarray(0, 8), randomBytes(1024 * 1024 + 1)]),
      { contentType: "image/png" },
    );
  result.directOver1MBRefused = !!direct.error;
  assert.ok(direct.error, "direct >1MB upload must be refused");
  result.bucketLimits = await limits();
  writeFileSync(resolve(out, "result.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
}
