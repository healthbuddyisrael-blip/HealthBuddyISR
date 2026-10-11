import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import {
  assertIdentity,
  login,
  client,
  secrets,
  directory,
} from "./staging.mjs";
await assertIdentity();
const [coach, trainee, admin] = await Promise.all(
  ["othercoach", "othertrainee", "admin"].map((n) =>
    login(secrets.users[n].email),
  ),
);
const id = secrets.users.othertrainee.id,
  bucket = "trainee-daily-evidence";
const bytes = readFileSync(directory + "/evidence.png");
const tests = [];
const pass = (name) => {
  tests.push({ name, status: "PASS" });
  console.log("PASS " + name);
};
try {
  const values = [7000, 8500, 0, 6000, 9200, 10000, 7400];
  for (let n = 0; n < 7; n++) {
    const date = "2026-10-" + String(4 + n).padStart(2, "0");
    const actor = n % 2 ? coach : trainee;
    const existing = await trainee
      .from("daily_steps")
      .select("*")
      .eq("date", date)
      .maybeSingle();
    if (existing.data) {
      assert.equal(existing.data.steps, values[n]);
      assert.equal(
        existing.data.strength_workout_completed,
        [1, 4].includes(n),
      );
      assert.equal(
        existing.data.cardio_workout_completed,
        [0, 3, 6].includes(n),
      );
      continue;
    }
    const path = `${id}/${date}/${randomUUID()}.png`;
    assert.equal(
      (
        await actor.storage
          .from(bucket)
          .upload(path, bytes, { contentType: "image/png" })
      ).error,
      null,
    );
    const saved = await actor.rpc("save_daily_report", {
      p_trainee_id: id,
      p_date: date,
      p_steps: values[n],
      p_strength: [1, 4].includes(n),
      p_aerobic: [0, 3, 6].includes(n),
      p_screenshot_path: path,
      p_expected_revision: null,
    });
    assert.equal(saved.error, null, saved.error?.message);
  }
  const overview = await admin.rpc("get_trainee_daily_overview", {
    p_week_start: "2026-10-04",
  });
  assert.equal(overview.error, null);
  const row = overview.data.participants.find((p) => p.trainee_id === id);
  assert.equal(row.completed, 7);
  assert.equal(row.missing, 0);
  assert.equal(row.average_daily_steps, values.reduce((a, b) => a + b, 0) / 7);
  assert.equal(row.strengthCount, 2);
  assert.equal(row.aerobicCount, 3);
  assert.equal(row.strengthKnown, 7);
  assert.equal(row.aerobicKnown, 7);
  assert.equal(row.traineeReports, 4);
  assert.equal(row.coachReports, 3);
  assert.equal(row.pending, 7);
  pass(
    "Realistic synthetic complete week: both actors, zero, strength twice and aerobic three times",
  );
  const record = (
    await trainee
      .from("daily_steps")
      .select("*")
      .eq("date", "2026-10-04")
      .single()
  ).data;
  const signed = await trainee.storage
    .from(bucket)
    .createSignedUrl(record.screenshot_path, 1);
  assert.equal(signed.error, null);
  await new Promise((r) => setTimeout(r, 3500));
  const expired = await fetch(signed.data.signedUrl, { cache: "no-store" });
  assert.equal(expired.ok, false);
  pass("Actual managed signed image URL denies access after expiration");
  const foreign = secrets.users.trainee.id;
  const forged = await coach.from("daily_steps").insert({
    trainee_id: foreign,
    date: "2026-10-11",
    steps: 1,
    strength_workout_completed: false,
    cardio_workout_completed: false,
    screenshot_path: record.screenshot_path,
  });
  assert.ok(
    ["42501", "23514"].includes(forged.error?.code),
    forged.error?.message,
  );
  assert.equal(
    (
      await coach
        .from("profiles")
        .update({ role: "admin" })
        .eq("id", secrets.users.othercoach.id)
    ).error?.code,
    "42501",
  );
  assert.equal(
    (
      await coach
        .from("profiles")
        .select("role")
        .eq("id", secrets.users.othercoach.id)
        .single()
    ).data.role,
    "coach",
  );
  assert.equal(
    (
      await client().rpc("save_daily_report", {
        p_trainee_id: id,
        p_date: "2026-10-04",
        p_steps: 1,
        p_strength: false,
        p_aerobic: false,
        p_screenshot_path: record.screenshot_path,
        p_expected_revision: record.revision,
      })
    ).error?.code,
    "42501",
  );
  pass(
    "Direct REST cross-coach insertion, role escalation and anonymous RPC denied",
  );
  const mismatch = await trainee.rpc("save_daily_report", {
    p_trainee_id: id,
    p_date: "2026-10-05",
    p_steps: 1,
    p_strength: false,
    p_aerobic: false,
    p_screenshot_path: record.screenshot_path,
    p_expected_revision: 1,
  });
  assert.equal(mismatch.error?.code, "42501");
  pass("Evidence cannot be attached to a different reporting date");
  writeFileSync(
    directory + "/boundary-results.json",
    JSON.stringify(
      { at: new Date().toISOString(), status: "PASS", tests },
      null,
      2,
    ),
  );
} catch (error) {
  writeFileSync(
    directory + "/boundary-results.json",
    JSON.stringify(
      {
        at: new Date().toISOString(),
        status: "FAIL",
        tests,
        error: error.message,
      },
      null,
      2,
    ),
  );
  console.error(error.message);
  process.exitCode = 1;
}
