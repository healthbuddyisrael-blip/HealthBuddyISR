import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { assertIdentity, sql, login, secrets, directory } from "./staging.mjs";
await assertIdentity();
const mode = process.argv[2];
if (!["before-rollback", "after-rollback", "after-restore"].includes(mode))
  throw new Error("Explicit staging snapshot phase required");
const tables = [
  "profiles",
  "coach_trainees",
  "step_targets",
  "pilot_participants",
  "daily_steps",
  "daily_report_revisions",
  "daily_evidence_reviews",
  "pilot_weekly_reports",
  "weekly_coaching_checkins",
];
const data = {};
for (const table of tables)
  data[table] = (
    await sql(
      `select coalesce(jsonb_agg(row order by row::text),'[]'::jsonb) rows from(select to_jsonb(t) row from public.${table} t)s`,
    )
  )[0].rows;
const objects = await sql(
  "select bucket_id,name,metadata from storage.objects where bucket_id in ('trainee-daily-evidence','pilot-step-evidence') order by bucket_id,name",
);
const admin = await login(secrets.users.admin.email);
const storage = [];
mkdirSync(directory + "/storage-backup", { recursive: true });
for (const object of objects) {
  const signed = await admin.storage
    .from(object.bucket_id)
    .createSignedUrl(object.name, 120);
  assert.equal(signed.error, null);
  const response = await fetch(signed.data.signedUrl);
  assert.equal(response.status, 200);
  const bytes = Buffer.from(await response.arrayBuffer());
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  storage.push({ ...object, sha256, bytes: bytes.length });
  writeFileSync(directory + "/storage-backup/" + sha256 + ".png", bytes);
}
const snapshot = { data, storage };
writeFileSync(
  directory + "/" + mode + ".json",
  JSON.stringify(snapshot, null, 2),
);
if (mode !== "before-rollback") {
  const original = JSON.parse(
    readFileSync(directory + "/before-rollback.json", "utf8"),
  );
  for (const table of tables) {
    if (mode === "after-restore" && table === "pilot_weekly_reports") {
      for (const row of original.data[table])
        assert.deepEqual(
          snapshot.data[table].find((r) => r.id === row.id),
          row,
        );
      const added = snapshot.data[table].filter(
        (r) => !original.data[table].some((o) => o.id === r.id),
      );
      assert.equal(added.length, 1);
      assert.equal(added[0].trainee_id, secrets.users.browsertrainee.id);
      assert.equal(added[0].average_daily_steps, 7777);
    } else
      assert.deepEqual(
        snapshot.data[table],
        original.data[table],
        table + " historical rows preserved",
      );
  }
  assert.deepEqual(
    snapshot.storage,
    original.storage,
    "All private evidence bytes/metadata preserved",
  );
}
const result = {
  at: new Date().toISOString(),
  mode,
  status: "PASS",
  rowCounts: Object.fromEntries(tables.map((t) => [t, data[t].length])),
  storageObjects: storage.length,
  sha256: createHash("sha256").update(JSON.stringify(snapshot)).digest("hex"),
};
writeFileSync(
  directory + "/" + mode + "-result.json",
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result, null, 2));
