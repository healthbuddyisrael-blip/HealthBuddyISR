import "server-only";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { loadPilotDetail } from "@/lib/pilot/server";
import { weeklyWorkflowCompatible } from "@/lib/pilot/compatibility";
import { dailyOverviewSchema, type DailyOverview } from "@/lib/pilot/daily";
import {
  alertSchema,
  conversationRecordSchema,
  conversationWeek,
  finalizationFactSchema,
  statusesSchema,
} from "./model";

async function compatible() {
  const c = await createClient();
  const version = await c.rpc("reporting_capabilities");
  return !version.error && weeklyWorkflowCompatible(version.data);
}

/** Weekly facts for every visible pilot trainee (coach: assigned; admin: all). */
export async function loadWeeklyStatuses(week: string, coachId?: string) {
  if (!(await compatible())) return null;
  const c = await createClient();
  const { data, error } = await c.rpc("get_weekly_report_statuses", {
    p_week_start: week,
    p_coach_id: coachId ?? null,
  });
  const parsed = statusesSchema.safeParse(data);
  if (error || !parsed.success) {
    console.error("weekly statuses read failed", {
      code: error?.code ?? "invalid_result",
    });
    return null;
  }
  return parsed.data;
}

export async function loadWeeklyAlerts(since: string) {
  const c = await createClient();
  const { data, error } = await c.rpc("get_weekly_alerts", { p_since: since });
  const parsed = z.array(alertSchema).safeParse(data);
  if (error || !parsed.success) {
    console.error("weekly alerts read failed", {
      code: error?.code ?? "invalid_result",
    });
    return null;
  }
  return parsed.data;
}

/**
 * The single weekly report: the existing shared daily detail plus the weekly
 * conversation (coach/admin only — trainees cannot read conversation notes)
 * and the persisted finalization.
 */
export async function loadWeeklyReport(
  traineeId: string,
  week: string,
  readOnly: boolean,
) {
  if (!(await compatible())) return null;
  const detail = await loadPilotDetail(traineeId, week, readOnly);
  if (!detail) return null;
  const profile = await getCurrentProfile();
  const role = profile?.role ?? "trainee";
  const c = await createClient();
  const [conversation, finalization] = await Promise.all([
    role === "trainee"
      ? Promise.resolve({ data: null, error: null })
      : c
          .from("weekly_coaching_checkins")
          .select(
            "id,coach_id,week_start,call_completed,call_date,conversation_status,conversation_method,duration_minutes,what_worked,difficulties,next_week_goal,general_status,agreements,medical_issue,additional_note,not_held_reason,revision,updated_at",
          )
          .eq("trainee_id", traineeId)
          .eq("week_start", conversationWeek(week))
          .maybeSingle(),
    c
      .from("weekly_report_finalizations")
      .select(
        "revision,finalized_at,finalized_by_name,reported_days,expected_days,conversation_status",
      )
      .eq("trainee_id", traineeId)
      .eq("week_start", week)
      .maybeSingle(),
  ]);
  if (conversation.error || finalization.error) return null;
  const record = conversationRecordSchema
    .nullable()
    .safeParse(conversation.data);
  const final = finalizationFactSchema.nullable().safeParse(finalization.data);
  if (!record.success || !final.success) return null;
  return {
    detail,
    role,
    viewerId: profile?.id ?? null,
    conversation: record.data,
    finalization: final.data,
  };
}
export type WeeklyReportData = NonNullable<
  Awaited<ReturnType<typeof loadWeeklyReport>>
>;

/** Secondary per-trainee statistics (existing daily overview), all pages. */
export async function loadDailyOverviewRows(week: string, coachId?: string) {
  const c = await createClient();
  const rows: DailyOverview["participants"] = [];
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await c.rpc("get_trainee_daily_overview", {
      p_week_start: week,
      p_page: page,
      p_coach_id: coachId ?? null,
    });
    const parsed = dailyOverviewSchema.safeParse(data);
    if (error || !parsed.success) return null;
    rows.push(...parsed.data.participants);
    if (parsed.data.total <= page * 25) break;
  }
  return rows;
}
