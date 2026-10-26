import { z } from "zod";
import { businessDate, dateSchema, weekStart } from "../steps/model.ts";
export const dailyEvidenceBucket = "trainee-daily-evidence";
export const dailyInputSchema = z
  .object({
    trainee_id: z.uuid(),
    reporting_date: dateSchema,
    steps: z.number().int().min(0).max(2147483647),
    strength_completed: z.boolean(),
    aerobic_completed: z.boolean(),
    revision: z.number().int().nonnegative().nullable(),
  })
  .strict();
export const reviewInputSchema = z
  .object({
    report_id: z.uuid(),
    revision: z.number().int().positive(),
    status: z.enum(["verified", "rejected"]),
    reason: z.string().trim().max(500),
  })
  .strict()
  .refine((v) => v.status !== "rejected" || v.reason.length > 0);
export const dailyReportSchema = z
  .object({
    id: z.uuid(),
    trainee_id: z.uuid(),
    date: dateSchema,
    steps: z.number(),
    strength_workout_completed: z.boolean().nullable(),
    cardio_workout_completed: z.boolean().nullable(),
    screenshot_path: z.string().nullable(),
    revision: z.number().int().nonnegative(),
    created_at: z.string(),
    updated_at: z.string(),
    created_by: z.uuid().nullable().optional(),
    created_by_role: z.enum(["trainee", "coach"]).nullable().optional(),
    created_by_name: z.string().nullable().optional(),
    updated_by: z.uuid().nullable().optional(),
    updated_by_role: z.enum(["trainee", "coach"]).nullable().optional(),
    updated_by_name: z.string().nullable().optional(),
  })
  .transform((v) => {
    const {
      date,
      strength_workout_completed,
      cardio_workout_completed,
      ...rest
    } = v;
    return {
      ...rest,
      reporting_date: date,
      strength_completed: strength_workout_completed,
      aerobic_completed: cardio_workout_completed,
    };
  });
/**
 * "pending" exists only while manual verification is required; otherwise an
 * uploaded screenshot without a review is "unreviewed" (never "verified").
 */
export type ReviewStatus =
  "pending" | "unreviewed" | "verified" | "rejected" | "no_evidence";
export const reviewStatusFor = (
  hasScreenshot: boolean,
  review: "verified" | "rejected" | undefined,
  reviewRequired: boolean,
): ReviewStatus =>
  !hasScreenshot
    ? "no_evidence"
    : (review ?? (reviewRequired ? "pending" : "unreviewed"));
export type DailyReport = z.infer<typeof dailyReportSchema> & {
  screenshotUrl?: string | null;
  reviewStatus?: ReviewStatus;
  target?: number | null;
};
export type DailyAudit = {
  report_id: string;
  revision: number;
  reporting_date: string;
  submitted_by: string | null;
  submitted_by_role?: "trainee" | "coach" | null;
  submitted_by_name?: string | null;
  steps: number;
  strength_completed: boolean | null;
  aerobic_completed: boolean | null;
  screenshot_path: string | null;
  recorded_at: string;
  screenshotUrl?: string | null;
  reviewStatus?: ReviewStatus;
  reason?: string;
};
export type DailyDetail = {
  rollout: string;
  cutover?: string;
  week: string;
  reports: DailyReport[];
  audit: DailyAudit[];
  previousAverage: number | null;
  target: number | null;
  admin?: boolean;
  goalTotal?: number | null;
  /** Manual screenshot verification policy (daily_reporting_config). */
  reviewRequired?: boolean;
};
export function reportingDays(week: string) {
  return Array.from({ length: 7 }, (_, i) =>
    new Date(new Date(week + "T12:00:00Z").getTime() + i * 86400000)
      .toISOString()
      .slice(0, 10),
  );
}
export function dailyDateAllowed(
  date: string,
  today: string,
  start: string,
  end: string | null,
) {
  return (
    dateSchema.safeParse(date).success &&
    date >= start &&
    date <= today &&
    (!end || date <= end)
  );
}
export function dailySummary(reports: DailyReport[], week: string) {
  const rows = reports.filter((r) =>
    reportingDays(week).includes(r.reporting_date),
  );
  return {
    completed: rows.length,
    missing: 7 - rows.length,
    average: rows.length
      ? rows.reduce((s, r) => s + r.steps, 0) / rows.length
      : null,
    partial: rows.length !== 7,
    strength: rows.filter((r) => r.strength_completed === true).length,
    aerobic: rows.filter((r) => r.aerobic_completed === true).length,
    strengthKnown: rows.filter((r) => r.strength_completed !== null).length,
    aerobicKnown: rows.filter((r) => r.aerobic_completed !== null).length,
    late: rows.filter(
      (r) => businessDate(new Date(r.created_at)) > r.reporting_date,
    ).length,
    evidence: rows.filter((r) => r.screenshot_path).length,
    verified: rows.filter((r) => r.reviewStatus === "verified").length,
    rejected: rows.filter((r) => r.reviewStatus === "rejected").length,
    pending: rows.filter(
      (r) =>
        r.screenshot_path &&
        r.reviewStatus !== "verified" &&
        r.reviewStatus !== "rejected",
    ).length,
    targetDays: rows.filter((r) => r.target != null && r.steps >= r.target)
      .length,
    targetKnown: rows.filter((r) => r.target != null).length,
  };
}
export function dailyWeek(value: unknown, today: string) {
  return typeof value === "string" &&
    dateSchema.safeParse(value).success &&
    value <= today
    ? weekStart(value)
    : weekStart(today);
}
export type DailyOverview = {
  week_start: string;
  total: number;
  coachFilter?: string;
  reviewRequired?: boolean;
  coaches: {
    coach_id: string;
    coach_name: string;
    participants: number;
    expected: number;
    completed: number;
    missing: number;
    late: number;
    evidence: number;
    calls: number;
    completion_rate: number | null;
  }[];
  participants: {
    trainee_id: string;
    trainee_name: string;
    coach_id: string | null;
    coach_name: string | null;
    expected: number;
    completed: number;
    missing: number;
    late: number;
    evidence: number;
    completion_rate: number | null;
    average_daily_steps: number | null;
    strength: boolean;
    aerobic: boolean;
    strengthCount?: number;
    aerobicCount?: number;
    pending?: number;
    verified?: number;
    rejected?: number;
    unknownEvidence?: number;
    traineeReports?: number;
    coachReports?: number;
    unknownActor?: number;
    traineeEdits?: number;
    coachEdits?: number;
    strengthKnown?: number;
    aerobicKnown?: number;
    reportedSteps?: number;
    weeklyGoal?: number | null;
    missingDates?: string[];
    call_completed: boolean;
    call_date: string | null;
    next_week_goal: string | null;
    step_target: number | null;
    target_days: number;
    step_change: number | null;
  }[];
};
const count = z.number().int().nonnegative();
const coverage = {
  expected: count,
  completed: count,
  missing: count,
  late: count,
  evidence: count,
  completion_rate: z.number().nullable(),
};
export const dailyOverviewSchema = z.object({
  week_start: dateSchema,
  total: count,
  coaches: z.array(
    z.object({
      ...coverage,
      coach_id: z.uuid(),
      coach_name: z.string(),
      participants: count,
      calls: count,
    }),
  ),
  participants: z.array(
    z.object({
      ...coverage,
      trainee_id: z.uuid(),
      trainee_name: z.string(),
      coach_id: z.uuid().nullable(),
      coach_name: z.string().nullable(),
      average_daily_steps: z.number().nullable(),
      strength: z.boolean(),
      aerobic: z.boolean(),
      strengthCount: count,
      aerobicCount: count,
      strengthKnown: count,
      aerobicKnown: count,
      pending: count,
      verified: count,
      rejected: count,
      unknownEvidence: count,
      traineeReports: count,
      coachReports: count,
      unknownActor: count,
      traineeEdits: count,
      coachEdits: count,
      reportedSteps: count,
      weeklyGoal: z.number().nullable(),
      missingDates: z.array(dateSchema),
      call_completed: z.boolean(),
      call_date: dateSchema.nullable(),
      next_week_goal: z.string().nullable(),
      step_target: z.number().nullable(),
      target_days: count,
      step_change: z.number().nullable(),
    }),
  ),
});
export const dailyAuditSchema = z.object({
  report_id: z.uuid(),
  revision: count,
  reporting_date: dateSchema,
  submitted_by: z.uuid().nullable(),
  submitted_by_role: z.enum(["trainee", "coach"]).nullable(),
  submitted_by_name: z.string().nullable(),
  steps: count,
  strength_completed: z.boolean().nullable(),
  aerobic_completed: z.boolean().nullable(),
  screenshot_path: z.string().nullable(),
  recorded_at: z.string(),
});
