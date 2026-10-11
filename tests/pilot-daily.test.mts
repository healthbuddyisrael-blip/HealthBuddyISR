import test from "node:test";
import assert from "node:assert/strict";
import {
  dailyDateAllowed,
  dailyInputSchema,
  dailySummary,
  reportingDays,
  reviewInputSchema,
  type DailyReport,
} from "../src/lib/pilot/daily.ts";
import { reportingSchemaCompatible } from "../src/lib/pilot/compatibility.ts";
import { businessDate } from "../src/lib/steps/model.ts";
import { validateServerEnv } from "../src/lib/env/schema.ts";
import "./tsx-loader.mts";
import { createElement as h } from "react";
import { renderWithRouter as render } from "./calendar-renderer.mts";
const { DailyWorkspace } =
  await import("../src/components/pilot/daily-workspace.tsx");
const id = "c0000000-0000-4000-8000-000000000004";
const rows: DailyReport[] = reportingDays("2026-10-04").map(
  (reporting_date, i) => ({
    id,
    trainee_id: id,
    reporting_date,
    steps: i * 1000,
    strength_completed: i === 0,
    aerobic_completed: i === 6,
    screenshot_path: id + "/" + reporting_date + "/image.png",
    revision: 1,
    created_at: reporting_date + "T10:00:00Z",
    updated_at: reporting_date + "T10:00:00Z",
    reviewStatus: i === 0 ? "verified" : "pending",
    target: 2000,
  }),
);
test("enrollment backfill, zero and explicit answers; identity overrides denied", () => {
  assert.ok(dailyDateAllowed("2026-10-04", "2026-10-11", "2026-10-04", null));
  for (const date of ["2026-10-12", "2026-10-03", "2026-02-30"])
    assert.equal(
      dailyDateAllowed(date, "2026-10-11", "2026-10-04", null),
      false,
    );
  const input = {
    trainee_id: id,
    reporting_date: "2026-10-04",
    steps: 0,
    strength_completed: false,
    aerobic_completed: false,
    revision: null,
  };
  assert.ok(dailyInputSchema.safeParse(input).success);
  for (const bad of [
    { ...input, created_by: id },
    { ...input, strength_completed: null },
    { ...input, steps: -1 },
    { ...input, steps: 1.5 },
  ])
    assert.equal(dailyInputSchema.safeParse(bad).success, false);
});
test("daily aggregation never creates zeros for missing days or no-workout for unknowns", () => {
  const full = dailySummary(rows, "2026-10-04");
  assert.equal(full.average, 3000);
  assert.equal(full.strength, 1);
  assert.equal(full.aerobic, 1);
  assert.equal(full.completed, 7);
  assert.equal(full.verified, 1);
  const partial = dailySummary(
    [{ ...rows[0]!, strength_completed: null, aerobic_completed: null }],
    "2026-10-04",
  );
  assert.equal(partial.average, 0);
  assert.equal(partial.missing, 6);
  assert.equal(partial.strengthKnown, 0);
  assert.equal(partial.aerobicKnown, 0);
  assert.equal(partial.partial, true);
  assert.equal(dailySummary([], "2026-10-04").average, null);
});
test("late submission uses original Jerusalem date and corrections do not change timeliness", () => {
  assert.equal(businessDate(new Date("2026-10-10T21:30:00Z")), "2026-10-11");
  assert.equal(
    dailySummary(
      [{ ...rows[0]!, updated_at: "2026-10-11T10:00:00Z" }],
      "2026-10-04",
    ).late,
    0,
  );
  assert.equal(
    dailySummary(
      [{ ...rows[0]!, created_at: "2026-10-04T21:30:00Z" }],
      "2026-10-04",
    ).late,
    1,
  );
});
test("review is bound to positive revision; rejection requires explanation", () => {
  assert.ok(
    reviewInputSchema.safeParse({
      report_id: id,
      revision: 1,
      status: "verified",
      reason: "",
    }).success,
  );
  assert.equal(
    reviewInputSchema.safeParse({
      report_id: id,
      revision: 1,
      status: "rejected",
      reason: " ",
    }).success,
    false,
  );
  assert.equal(
    reviewInputSchema.safeParse({
      report_id: id,
      revision: 0,
      status: "verified",
      reason: "",
    }).success,
    false,
  );
  for (const x of [
    null,
    {},
    { version: 1, manual_week_cutover: "2026-10-18" },
    { version: 2, manual_week_cutover: "2026-10-18" },
  ])
    assert.equal(reportingSchemaCompatible(x), false);
  assert.ok(
    reportingSchemaCompatible({
      version: 3,
      manual_week_cutover: "2026-10-18",
    }),
  );
});
test("trainee and assigned coach forms share submissions; admin can review only pending revision", () => {
  const data = {
    name: "משתתפת",
    traineeId: id,
    week: "2026-10-04",
    startsOn: "2026-10-04",
    endsOn: null,
    report: null,
    reports: [],
    figures: [],
    total: 0,
    page: 1,
    screenshotUrl: null,
    readOnly: false,
    today: "2026-10-11",
    daily: {
      rollout: "2026-10-04",
      week: "2026-10-04",
      reports: rows.slice(0, 1),
      audit: [],
      target: 8000,
      previousAverage: null,
    },
  };
  const trainee = render(
    h(DailyWorkspace, { data, basePath: "/app", participant: true }),
  );
  assert.match(trainee, /name="steps"/);
  assert.match(trainee, /type="file"/);
  assert.match(trainee, /חלקי \(1\/7 ימים\)/);
  const coach = render(
    h(DailyWorkspace, {
      data: {
        ...data,
        week: "2026-10-11",
        daily: { ...data.daily, week: "2026-10-11" },
      },
      basePath: "/coach/trainees/" + id,
    }),
  );
  assert.match(coach, /name="steps"/);
  assert.match(coach, /type="file"/);
  const admin = render(
    h(DailyWorkspace, {
      data: {
        ...data,
        readOnly: true,
        daily: {
          ...data.daily,
          admin: true,
          reports: [{ ...rows[0]!, reviewStatus: "pending" }],
        },
      },
      basePath: "/admin/pilot/" + id,
    }),
  );
  assert.match(admin, /name="decision"/);
  assert.doesNotMatch(admin, /name="steps"/);
});
test("development fails closed for hosted production endpoints", () => {
  const env = {
    NEXT_PUBLIC_APP_URL: "http://localhost:3114",
    NEXT_PUBLIC_SUPABASE_URL: "https://jvfevkatchjmajrioxod.supabase.co",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_placeholder",
    SUPABASE_SERVICE_ROLE_KEY: "test-only-service-placeholder",
    AUTH_CONTEXT_SECRET: "test-only-context-secret-placeholder-at-least-43",
    ADMIN_EMAIL: "admin@example.test",
    GMAIL_USER: "mail@example.test",
    GMAIL_APP_PASSWORD: "test-placeholder-password",
    EMAIL_FROM: "mail@example.test",
  };
  assert.throws(() => validateServerEnv(env), /Development requires/);
  assert.throws(
    () => validateServerEnv({ ...env, HEALTHBUDDY_ENVIRONMENT: "staging" }),
    /Development requires/,
  );
  assert.doesNotThrow(() =>
    validateServerEnv({
      ...env,
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
    }),
  );
  const staging = {
    ...env,
    VERCEL_ENV: "production",
    HEALTHBUDDY_ENVIRONMENT: "staging",
    HEALTHBUDDY_STAGING_PROJECT_REF: "aemholwekauwfaiotjqg",
    NEXT_PUBLIC_APP_URL: "https://health-buddy-staging.vercel.app",
    NEXT_PUBLIC_SUPABASE_URL: "https://aemholwekauwfaiotjqg.supabase.co",
  };
  assert.doesNotThrow(() => validateServerEnv(staging));
  for (const change of [
    { NEXT_PUBLIC_SUPABASE_URL: env.NEXT_PUBLIC_SUPABASE_URL },
    { HEALTHBUDDY_STAGING_PROJECT_REF: "jvfevkatchjmajrioxod" },
    { NEXT_PUBLIC_APP_URL: "https://health-buddy-israel.vercel.app" },
    { HEALTHBUDDY_STAGING_PROJECT_REF: undefined },
  ])
    assert.throws(
      () => validateServerEnv({ ...staging, ...change }),
      /staging must match/,
    );
});
