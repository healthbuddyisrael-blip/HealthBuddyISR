import { z } from "zod";
import { coachQuery } from "../coach/model.ts";
import { dateSchema, stepsSchema } from "../steps/model.ts";
import { weekParam } from "../weekly/model.ts";

/**
 * Every admin activity view uses one Sunday–Saturday week (Asia/Jerusalem
 * business dates); the former 7/30-day ranges are gone (a stale range query is
 * ignored).
 * Default = the latest completed week; the current week is allowed and is
 * reported as incomplete; future weeks fall back to the default.
 */
export function adminWeekQuery(
  query: { week?: unknown; page?: unknown; q?: unknown },
  today: string,
) {
  return { ...coachQuery(query), week: weekParam(query.week, today) };
}
export function percentText(value: number | null): string {
  return value === null ? "—" : `${Math.round(value)}%`;
}
const count = z.number().int().nonnegative();
const percent = z.number().nonnegative().nullable();
export const metricsSchema = z.object({
  trainee_count: count,
  active_trainee_count: count,
  reported_days: count,
  expected_days: count,
  eligible_reported_days: count,
  target_reached_days: count,
  reporting_rate: percent,
  target_attainment_rate: percent,
  average_completion: percent,
});
export type Metrics = z.infer<typeof metricsSchema>;
export const adminCoachSchema = metricsSchema.extend({
  coach_id: z.uuid(),
  full_name: z.string(),
  email: z.email(),
});
export const adminTraineeSchema = metricsSchema.extend({
  trainee_id: z.uuid(),
  full_name: z.string(),
  today_steps: stepsSchema.nullable(),
  today_target: z.number().int().positive().nullable(),
  last_reported_date: dateSchema.nullable(),
});
export const weekOverviewSchema = z.object({
  today: dateSchema,
  week_start: dateSchema,
  week_end: dateSchema,
  window_end: dateSchema,
  complete: z.boolean(),
  summary: metricsSchema.extend({ coach_count: count }),
  total: count,
  coaches: z.array(adminCoachSchema),
});
export type WeekOverview = z.infer<typeof weekOverviewSchema>;
const weekFields = {
  week_start: dateSchema,
  week_end: dateSchema,
  window_end: dateSchema,
  complete: z.boolean(),
};
export const coachWeekDetailSchema = z.object({
  today: dateSchema,
  ...weekFields,
  coach: adminCoachSchema,
  total: count,
  trainees: z.array(adminTraineeSchema),
});
export const traineeWeekAnalyticsSchema = metricsSchema.extend({
  trainee_id: z.uuid(),
  full_name: z.string(),
  today: dateSchema,
  ...weekFields,
});
