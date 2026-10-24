import "server-only";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { businessDate } from "@/lib/steps/model";
import {
  buildWeeklyProgress,
  progressBaselineSchema,
  progressWeekSchema,
  type WeeklyProgress,
} from "./model";

/**
 * One bounded read per source (one row per week, one baseline, one enrolment).
 * All three are RLS-protected security-invoker reads: a trainee sees only
 * their own rows, a student companion only assigned trainees, an admin all.
 * Callers still verify the role/assignment before rendering.
 */
export async function loadWeeklyProgress(
  traineeId: string,
): Promise<WeeklyProgress | null> {
  if (!z.uuid().safeParse(traineeId).success) return null;
  const client = await createClient();
  const [weeks, baseline, enrolment] = await Promise.all([
    client
      .from("weekly_activity")
      .select(
        "week_start,average_daily_steps,step_days,strength_days,cardio_days,strength_sessions,cardio_sessions",
      )
      .eq("trainee_id", traineeId)
      .order("week_start"),
    client
      .from("activity_baselines")
      .select(
        "baseline_average_daily_steps,baseline_strength_sessions_per_week,baseline_cardio_sessions_per_week,program_start,program_end,created_by_role,created_at",
      )
      .eq("trainee_id", traineeId)
      .maybeSingle(),
    client
      .from("pilot_participants")
      .select("starts_on")
      .eq("trainee_id", traineeId)
      .maybeSingle(),
  ]);
  const rows = z.array(progressWeekSchema).safeParse(weeks.data);
  const base = progressBaselineSchema.nullable().safeParse(baseline.data);
  const enrolledOn = z
    .object({ starts_on: z.string() })
    .nullable()
    .safeParse(enrolment.data);
  if (
    weeks.error ||
    baseline.error ||
    enrolment.error ||
    !rows.success ||
    !base.success ||
    !enrolledOn.success
  ) {
    console.error("weekly progress read failed", {
      code:
        weeks.error?.code ??
        baseline.error?.code ??
        enrolment.error?.code ??
        "invalid_result",
    });
    return null;
  }
  return buildWeeklyProgress({
    rows: rows.data,
    baseline: base.data,
    enrolledOn: enrolledOn.data?.starts_on ?? null,
    today: businessDate(),
  });
}
