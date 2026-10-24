import test from "node:test";
import assert from "node:assert/strict";
import {
  adminWeekQuery,
  percentText,
  metricsSchema,
  weekOverviewSchema,
} from "../src/lib/admin/model.ts";

test("admin views take a calendar week; the old 7/30-day range is gone", () => {
  const today = "2026-10-21";
  assert.deepEqual(
    adminWeekQuery({ week: "2026-10-14", page: "2", q: " נועם " }, today),
    {
      week: "2026-10-11",
      page: 2,
      search: "נועם",
    },
  );
  for (const week of [undefined, "", "7 OR true", ["2026-10-11"], "2026-11-01"])
    assert.equal(adminWeekQuery({ week }, today).week, "2026-10-11");
  // A stale ?range= link is ignored rather than honoured.
  const legacy = adminWeekQuery({ range: "30" } as never, today);
  assert.equal(legacy.week, "2026-10-11");
  assert.ok(!("range" in legacy));
});
test("analytics percentages round only for display, preserve null and exceed 100%", () => {
  assert.equal(percentText(null), "—");
  assert.equal(percentText(0), "0%");
  assert.equal(percentText(74.4), "74%");
  assert.equal(percentText(74.5), "75%");
  assert.equal(percentText(150), "150%");
});
test("analytics result validation retains explicit denominator counts and missing ratios", () => {
  const metrics = {
    trainee_count: 0,
    active_trainee_count: 0,
    reported_days: 0,
    expected_days: 0,
    eligible_reported_days: 0,
    target_reached_days: 0,
    reporting_rate: null,
    target_attainment_rate: null,
    average_completion: null,
  };
  assert.deepEqual(metricsSchema.parse(metrics), metrics);
  assert.equal(
    weekOverviewSchema.safeParse({
      today: "2026-10-10",
      week_start: "2026-10-04",
      week_end: "2026-10-10",
      window_end: "2026-10-10",
      complete: false,
      summary: { ...metrics, coach_count: 0 },
      total: 0,
      coaches: [],
    }).success,
    true,
  );
  assert.equal(
    weekOverviewSchema.safeParse({
      today: "2026-02-29",
      week_start: "2026-02-22",
      week_end: "2026-02-28",
      window_end: "2026-02-28",
      complete: true,
      summary: { ...metrics, coach_count: 0 },
      total: 0,
      coaches: [],
    }).success,
    false,
  );
});
