import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import {
  assertIdentity,
  login,
  client,
  url,
  secrets,
  directory,
} from "./staging.mjs";
await assertIdentity();
const resultFile = directory + "/managed-results.json";
const results = existsSync(resultFile)
  ? JSON.parse(readFileSync(resultFile, "utf8"))
  : { startedAt: new Date().toISOString(), target: url, tests: [] };
const persist = () =>
  writeFileSync(resultFile, JSON.stringify(results, null, 2) + "\n");
const pass = (name) => {
  results.tests.push({ name, status: "PASS", at: new Date().toISOString() });
  persist();
  console.log("PASS " + name);
};
const test = async (name, fn) => {
  if (results.tests.some((t) => t.name === name && t.status === "PASS")) return;
  console.log("RUN " + name);
  await fn();
  pass(name);
};
const [admin, coach, otherCoach, trainee, otherTrainee] = await Promise.all(
  ["admin", "coach", "othercoach", "trainee", "othertrainee"].map((n) =>
    login(secrets.users[n].email),
  ),
);
const id = secrets.users.trainee.id;
const image = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aOtsAAAAASUVORK5CYII=",
  "base64",
);
writeFileSync(directory + "/evidence.png", image);
const bucket = "trainee-daily-evidence",
  week = "2026-10-04",
  d1 = "2026-10-05",
  d2 = "2026-10-06",
  d3 = "2026-10-07";
const current = async (date) => {
  const r = await trainee
    .from("daily_steps")
    .select("*")
    .eq("trainee_id", id)
    .eq("date", date)
    .maybeSingle();
  assert.equal(r.error, null);
  return r.data;
};
async function upload(actor, date, traineeId = id) {
  const path = `${traineeId}/${date}/${randomUUID()}.png`;
  const r = await actor.storage
    .from(bucket)
    .upload(path, image, { contentType: "image/png", upsert: false });
  assert.equal(r.error, null, r.error?.message);
  return path;
}
const save = (actor, date, steps, path, revision, target = id, extra = {}) =>
  actor.rpc("save_daily_report", {
    p_trainee_id: target,
    p_date: date,
    p_steps: steps,
    p_strength: true,
    p_aerobic: false,
    p_screenshot_path: path,
    p_expected_revision: revision,
    ...extra,
  });
const ok = (r) => {
  assert.equal(r.error, null, r.error?.message);
  return r.data;
};
try {
  await test("Actual Supabase Auth sessions and schema capability version 3", async () => {
    assert.equal(ok(await trainee.rpc("reporting_capabilities")).version, 3);
    assert.ok(
      (await trainee.auth.getUser()).data.user.email.endsWith("@example.test"),
    );
  });
  await test("Trainee zero-step backfill with real screenshot upload and creator attribution", async () => {
    const path = await upload(trainee, d1);
    const r = ok(await save(trainee, d1, 0, path, null));
    assert.equal(r.steps, 0);
    assert.equal(r.revision, 1);
    assert.equal(r.created_by, id);
    assert.equal(r.created_by_role, "trainee");
  });
  await test("Assigned coach creates report and uploads private evidence", async () => {
    const path = await upload(coach, d2);
    const r = ok(await save(coach, d2, 9200, path, null));
    assert.equal(r.created_by, secrets.users.coach.id);
    assert.equal(r.created_by_role, "coach");
  });
  await test("Coach edits trainee report and trainee edits coach report with immutable actor history", async () => {
    const a = await current(d1),
      b = await current(d2);
    const edited = ok(
      await save(coach, d1, 7500, a.screenshot_path, a.revision),
    );
    assert.equal(edited.created_by_role, "trainee");
    assert.equal(edited.updated_by_role, "coach");
    const other = ok(
      await save(trainee, d2, 9100, b.screenshot_path, b.revision),
    );
    assert.equal(other.created_by_role, "coach");
    assert.equal(other.updated_by_role, "trainee");
    const audit = ok(
      await admin
        .from("daily_report_revisions")
        .select("*")
        .eq("report_id", a.id)
        .order("revision"),
    );
    assert.deepEqual(
      audit.map((r) => r.steps),
      [0, 7500],
    );
    assert.deepEqual(
      audit.map((r) => r.submitted_by_role),
      ["trainee", "coach"],
    );
  });
  await test("Cross-user RLS, direct table permissions, attribution spoofing and stale edits denied", async () => {
    const a = await current(d1);
    assert.equal(
      (await save(trainee, d1, 1, a.screenshot_path, 1)).error?.code,
      "PT409",
    );
    for (const actor of [otherCoach, otherTrainee]) {
      assert.equal(
        (await save(actor, d1, 1, a.screenshot_path, a.revision)).error?.code,
        "42501",
      );
      assert.equal(
        ok(await actor.from("daily_steps").select("*").eq("trainee_id", id))
          .length,
        0,
      );
      assert.equal(
        ok(
          await actor
            .from("daily_report_revisions")
            .select("*")
            .eq("trainee_id", id),
        ).length,
        0,
      );
    }
    assert.equal(
      (await coach.from("daily_steps").update({ steps: 1 }).eq("id", a.id))
        .error?.code,
      "PT409",
    );
    assert.equal(
      (
        await trainee
          .from("daily_steps")
          .update({ created_by: secrets.users.coach.id })
          .eq("id", a.id)
      ).error?.code,
      "42501",
    );
    assert.equal(
      (
        await trainee
          .from("daily_report_revisions")
          .update({ steps: 1 })
          .eq("report_id", a.id)
      ).error?.code,
      "42501",
    );
    assert.equal(
      ok(
        await admin
          .from("daily_steps")
          .update({ steps: 1 })
          .eq("id", a.id)
          .select("*"),
      ).length,
      0,
    );
  });
  await test("Enrollment and Jerusalem future-date validation; evidence and workout answers required", async () => {
    const a = await current(d1);
    for (const [date, extra] of [
      ["2026-10-03", {}],
      ["2099-01-01", {}],
      [d1, { p_strength: null }],
      [d1, { p_aerobic: null }],
      [d1, { p_screenshot_path: null }],
      [d1, { p_steps: -1 }],
    ])
      assert.equal(
        (await save(trainee, date, 1, a.screenshot_path, a.revision, id, extra))
          .error?.code,
        "23514",
      );
    assert.equal(
      (
        await trainee.storage
          .from(bucket)
          .upload(`${id}/2099-01-01/${randomUUID()}.png`, image, {
            contentType: "image/png",
          })
      ).error?.statusCode,
      "403",
    );
  });
  await test("Storage signed reads, anonymous/cross-user denial and immutable evidence", async () => {
    const a = await current(d1);
    for (const actor of [trainee, coach, admin]) {
      const signed = ok(
        await actor.storage
          .from(bucket)
          .createSignedUrl(a.screenshot_path, 120),
      );
      const response = await fetch(signed.signedUrl);
      assert.equal(response.status, 200);
      assert.equal(
        createHash("sha256")
          .update(Buffer.from(await response.arrayBuffer()))
          .digest("hex"),
        createHash("sha256").update(image).digest("hex"),
      );
    }
    for (const actor of [otherCoach, otherTrainee, client()])
      assert.ok(
        (
          await actor.storage
            .from(bucket)
            .createSignedUrl(a.screenshot_path, 120)
        ).error,
      );
    assert.ok(
      !(
        await fetch(
          url + "/storage/v1/object/public/" + bucket + "/" + a.screenshot_path,
        )
      ).ok,
    );
    assert.ok(
      (
        await coach.storage
          .from(bucket)
          .update(a.screenshot_path, image, { contentType: "image/png" })
      ).error,
    );
    await trainee.storage.from(bucket).remove([a.screenshot_path]);
    assert.equal(
      (
        await fetch(
          ok(
            await trainee.storage
              .from(bucket)
              .createSignedUrl(a.screenshot_path, 120),
          ).signedUrl,
        )
      ).status,
      200,
    );
    assert.ok(
      (
        await otherCoach.storage
          .from(bucket)
          .upload(`${id}/${d1}/${randomUUID()}.png`, image, {
            contentType: "image/png",
          })
      ).error,
    );
  });
  await test("Real Storage MIME and 3MB limits enforced", async () => {
    assert.ok(
      (
        await trainee.storage
          .from(bucket)
          .upload(`${id}/${d1}/${randomUUID()}.txt`, Buffer.from("test"), {
            contentType: "text/plain",
          })
      ).error,
    );
    assert.ok(
      (
        await trainee.storage
          .from(bucket)
          .upload(
            `${id}/${d1}/${randomUUID()}.png`,
            Buffer.alloc(3 * 1024 * 1024 + 1),
            { contentType: "image/png" },
          )
      ).error,
    );
  });
  await test("Admin-only verified/rejected review tied to revision; correction returns pending", async () => {
    const a = await current(d1);
    assert.equal(
      (
        await coach.rpc("review_daily_evidence", {
          p_report_id: a.id,
          p_revision: a.revision,
          p_status: "verified",
        })
      ).error?.code,
      "42501",
    );
    ok(
      await admin.rpc("review_daily_evidence", {
        p_report_id: a.id,
        p_revision: a.revision,
        p_status: "verified",
        p_reason: "",
      }),
    );
    const path = await upload(trainee, d1);
    const changed = ok(await save(trainee, d1, 8000, path, a.revision));
    assert.equal(
      ok(
        await admin
          .from("daily_evidence_reviews")
          .select("*")
          .eq("report_id", a.id)
          .eq("revision", changed.revision),
      ).length,
      0,
    );
    assert.equal(
      (
        await admin.rpc("review_daily_evidence", {
          p_report_id: a.id,
          p_revision: a.revision,
          p_status: "verified",
        })
      ).error?.code,
      "PT409",
    );
    assert.equal(
      (
        await admin.rpc("review_daily_evidence", {
          p_report_id: a.id,
          p_revision: changed.revision,
          p_status: "rejected",
          p_reason: "",
        })
      ).error?.code,
      "23514",
    );
    ok(
      await admin.rpc("review_daily_evidence", {
        p_report_id: a.id,
        p_revision: changed.revision,
        p_status: "rejected",
        p_reason: "Synthetic incorrect screenshot date",
      }),
    );
    assert.equal(
      ok(
        await admin
          .from("daily_evidence_reviews")
          .select("*")
          .eq("report_id", a.id),
      ).length,
      2,
    );
    const audit = ok(
      await trainee
        .from("daily_report_revisions")
        .select("*")
        .eq("report_id", a.id),
    );
    assert.equal(audit.length, 3);
    assert.equal(
      audit.find((r) => r.revision === 1).screenshot_path,
      a.screenshot_path,
    );
  });
  await test("Partial Sunday-Saturday aggregation, unknown legacy evidence and reporting attribution", async () => {
    const row = ok(
      await admin.rpc("get_trainee_daily_overview", { p_week_start: week }),
    ).participants.find((p) => p.trainee_id === id);
    assert.equal(row.completed, 3);
    assert.equal(row.missing, 4);
    assert.equal(row.average_daily_steps, (1234 + 8000 + 9100) / 3);
    assert.equal(row.traineeReports, 1);
    assert.equal(row.coachReports, 1);
    assert.equal(row.unknownActor, 1);
    assert.equal(row.unknownEvidence, 1);
    assert.equal(row.rejected, 1);
    assert.equal(row.strengthKnown, 2);
    assert.equal(row.weeklyGoal, null);
    assert.deepEqual(row.missingDates, [
      "2026-10-07",
      "2026-10-08",
      "2026-10-09",
      "2026-10-10",
    ]);
  });
  await test("Two real Auth sessions race on same revision: one success, one PT409", async () => {
    const a = await current(d2);
    const racing = await Promise.all([
      save(trainee, d2, 9500, a.screenshot_path, a.revision),
      save(coach, d2, 10000, a.screenshot_path, a.revision),
    ]);
    assert.equal(racing.filter((r) => !r.error).length, 1);
    assert.equal(racing.find((r) => r.error).error.code, "PT409");
    assert.equal((await current(d2)).revision, a.revision + 1);
  });
  await test("Concurrent create has one canonical row and one audit revision", async () => {
    const path = await upload(coach, d3);
    const racing = await Promise.all([
      save(coach, d3, 5000, path, null),
      save(trainee, d3, 5000, path, null),
    ]);
    assert.equal(racing.filter((r) => !r.error).length, 1);
    assert.equal(racing.find((r) => r.error).error.code, "PT409");
    const a = await current(d3);
    assert.equal(a.revision, 1);
    assert.equal(
      ok(
        await trainee
          .from("daily_report_revisions")
          .select("*")
          .eq("report_id", a.id),
      ).length,
      1,
    );
  });
  await test("Historical legacy correction preserves revision zero and unknown workout data", async () => {
    const a = await current(week);
    const path = await upload(trainee, week);
    ok(await save(trainee, week, 0, path, 0));
    const audit = ok(
      await admin
        .from("daily_report_revisions")
        .select("*")
        .eq("report_id", a.id)
        .order("revision"),
    );
    assert.equal(audit[0].revision, 0);
    assert.equal(audit[0].steps, 1234);
    assert.equal(audit[0].submitted_by, null);
    assert.equal(audit[0].strength_completed, null);
    assert.equal(audit[1].steps, 0);
  });
  await test("Full reporting week, average across seven canonical reports without duplicates", async () => {
    for (const date of ["2026-10-08", "2026-10-09", "2026-10-10"])
      ok(await save(trainee, date, 6000, await upload(trainee, date), null));
    const row = ok(
      await admin.rpc("get_trainee_daily_overview", { p_week_start: week }),
    ).participants.find((p) => p.trainee_id === id);
    const records = ok(
      await trainee
        .from("daily_steps")
        .select("*")
        .gte("date", week)
        .lte("date", "2026-10-10"),
    );
    assert.equal(records.length, 7);
    assert.equal(row.completed, 7);
    assert.equal(row.missing, 0);
    assert.equal(
      row.average_daily_steps,
      records.reduce((n, r) => n + r.steps, 0) / 7,
    );
    assert.equal(row.strengthCount, 7);
  });
  await test("Existing weekly coaching and manual report remain distinct from daily statistics", async () => {
    ok(
      await coach.rpc("save_weekly_checkin", {
        p_trainee_id: id,
        p_week_start: week,
        p_call_completed: true,
        p_call_date: "2026-10-10",
        p_general_status: "Synthetic feeling well",
        p_difficulties: "Synthetic none",
        p_agreements: "Synthetic keep walking",
        p_next_week_goal: "Synthetic 3500 steps",
        p_admin_attention_required: false,
        p_admin_attention_reason: "",
      }),
    );
    const path = `${id}/${week}/${randomUUID()}.png`;
    ok(
      await coach.storage
        .from("pilot-step-evidence")
        .upload(path, image, { contentType: "image/png" }),
    );
    ok(
      await coach.rpc("save_pilot_weekly_report", {
        p_report: {
          trainee_id: id,
          week_start: week,
          status: "submitted",
          average_daily_steps: 12345,
          strength_workouts: 2,
          aerobic_workouts: 3,
          screenshot_path: path,
          call_completed: true,
          call_date: "2026-10-11",
          general_feeling: "Synthetic good",
          difficulties: "Synthetic none",
          progress: "Synthetic progressing",
          agreements: "Synthetic plan",
          next_week_goal: "Synthetic next week",
        },
        p_expected_revision: null,
      }),
    );
    const row = ok(
      await admin.rpc("get_trainee_daily_overview", { p_week_start: week }),
    ).participants.find((p) => p.trainee_id === id);
    assert.notEqual(row.average_daily_steps, 12345);
    assert.equal(row.call_completed, true);
    assert.equal(row.next_week_goal, "Synthetic 3500 steps");
    assert.equal(
      ok(
        await coach
          .from("pilot_weekly_reports")
          .select("*")
          .eq("trainee_id", id),
      )[0].average_daily_steps,
      12345,
    );
  });
  await test("Daily current-week goal and progress use dated step target", async () => {
    const today = ok(await trainee.rpc("business_date"));
    ok(await save(coach, today, 3000, await upload(coach, today), null));
    const row = ok(
      await admin.rpc("get_trainee_daily_overview", {
        p_week_start: "2026-10-11",
      }),
    ).participants.find((p) => p.trainee_id === id);
    assert.equal(row.weeklyGoal, 21000);
    assert.equal(row.reportedSteps, 3000);
    assert.equal(row.target_days, 1);
    assert.equal(row.completed, 1);
    assert.equal(row.expected, 1);
  });
  await test("Auth invitation hook rejects non-invited public signup", async () => {
    const r = await client().auth.signUp({
      email: `uninvited-${randomUUID()}@example.test`,
      password: secrets.testPassword,
    });
    assert.ok(r.error);
  });
  results.completedAt = new Date().toISOString();
  results.status = "PASS";
  if (results.failure) {
    results.priorFailure = results.failure;
    delete results.failure;
  }
  persist();
} catch (error) {
  results.status = "FAIL";
  results.failure = { message: error.message, at: new Date().toISOString() };
  persist();
  console.error(error.message);
  process.exitCode = 1;
}
