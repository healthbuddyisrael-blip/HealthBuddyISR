import "server-only";
import { z } from "zod";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import {
  coachWeekDetailSchema,
  traineeWeekAnalyticsSchema,
  weekOverviewSchema,
} from "./model";

/** Program-activity KPIs for one calendar week (see get_admin_week_analytics). */
export async function loadAdminWeekOverview(
  week: string,
  search: string,
  page: number,
) {
  await requireRole("admin");
  const client = await createClient();
  const { data, error } = await client.rpc("get_admin_week_analytics", {
    p_week_start: week,
    p_search: search,
    p_page: page,
  });
  const parsed = weekOverviewSchema.safeParse(data);
  if (error || !parsed.success) {
    console.error("admin week overview read failed", {
      code: error?.code ?? "invalid_result",
    });
    return null;
  }
  return parsed.data;
}
export async function loadAdminCoach(
  coachId: string,
  week: string,
  search: string,
  page: number,
) {
  await requireRole("admin");
  if (!z.uuid().safeParse(coachId).success) notFound();
  const client = await createClient();
  const { data, error } = await client.rpc("get_admin_coach_week_detail", {
    p_coach_id: coachId,
    p_week_start: week,
    p_page: page,
    p_search: search,
  });
  if (!error && data === null) notFound();
  const parsed = coachWeekDetailSchema.safeParse(data);
  if (error || !parsed.success) {
    console.error("admin coach read failed", {
      code: error?.code ?? "invalid_result",
    });
    return null;
  }
  return parsed.data;
}
export async function loadAdminTrainee(
  coachId: string,
  traineeId: string,
  week: string,
) {
  await requireRole("admin");
  if (
    !z.uuid().safeParse(coachId).success ||
    !z.uuid().safeParse(traineeId).success
  )
    notFound();
  const client = await createClient();
  const { data, error } = await client.rpc("get_admin_trainee_week_analytics", {
    p_coach_id: coachId,
    p_trainee_id: traineeId,
    p_week_start: week,
  });
  if (!error && data === null) notFound();
  const parsed = traineeWeekAnalyticsSchema.safeParse(data);
  if (error || !parsed.success) {
    console.error("admin trainee read failed", {
      code: error?.code ?? "invalid_result",
    });
    return null;
  }
  return parsed.data;
}
