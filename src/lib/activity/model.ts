import { z } from "zod";
import { businessDate, dateSchema } from "../steps/model.ts";

/**
 * The baseline is the seven days before programme start and the database
 * requires that week to have ended (validate_activity_baseline), so the latest
 * allowed start is tomorrow in business time.
 */
export function latestProgramStart(now = new Date()): string {
  const value = new Date(`${businessDate(now)}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString().slice(0, 10);
}

export const baselineInputSchema = z
  .object({
    traineeId: z.uuid(),
    programStart: dateSchema,
    programEnd: dateSchema,
    // All three pre-program values are entered explicitly by the student
    // companion. Zero is a genuine value; weekly sessions may be fractional
    // averages (0–7), as in the existing baseline semantics.
    manualSteps: z.number().finite().min(0).max(2147483647),
    strength: z.number().finite().min(0).max(7),
    cardio: z.number().finite().min(0).max(7),
  })
  .strict()
  .refine(
    (v) =>
      new Date(v.programEnd).getTime() - new Date(v.programStart).getTime() >=
      13 * 86400000,
  );
export const windowSchema = z.object({
  average_daily_steps: z.number().nullable(),
  step_days: z.number(),
  strength_days: z.number(),
  cardio_days: z.number(),
  strength_sessions: z.number(),
  cardio_sessions: z.number(),
  strength_sessions_per_week: z.number().nullable(),
  cardio_sessions_per_week: z.number().nullable(),
});
export const progressSchema = z.object({
  baseline: z.object({
    baseline_average_daily_steps: z.number(),
    baseline_strength_sessions_per_week: z.number(),
    baseline_cardio_sessions_per_week: z.number(),
    baseline_period_start: dateSchema,
    baseline_period_end: dateSchema,
    program_start: dateSchema,
    program_end: dateSchema,
    steps_source: z.enum(["historical", "manual"]),
  }),
  window_start: dateSchema,
  window_end: dateSchema,
  completed: z.boolean(),
  current: windowSchema,
});
export type ActivityProgressData = z.infer<typeof progressSchema>;
export const weeklySchema = z.object({
  week_start: dateSchema,
  average_daily_steps: z.number(),
  step_days: z.number(),
  strength_days: z.number(),
  cardio_days: z.number(),
  strength_sessions: z.number().nullable(),
  cardio_sessions: z.number().nullable(),
});
export type ActivityData = {
  progress: ActivityProgressData | null;
  weeks: z.infer<typeof weeklySchema>[];
};
export function activityChange(baseline: number, current: number | null) {
  return {
    absolute: current === null ? null : current - baseline,
    percentage:
      current === null || baseline === 0
        ? null
        : ((current - baseline) * 100) / baseline,
  };
}
/**
 * The database refuses student-companion writes for a trainee without a saved
 * baseline with SQLSTATE PT428 (HTTP 428), see 20261022000200.
 */
export const BASELINE_REQUIRED_CODE = "PT428";
export const baselineRequiredMessage =
  "נתוני הבסיס של המתאמן עדיין לא הוגדרו. עד שהסטודנט המלווה או מנהל ישמרו אותם, לא ניתן להזין נתונים.";
export const baselineRequired = (error?: { code?: string } | null) =>
  error?.code === BASELINE_REQUIRED_CODE;
