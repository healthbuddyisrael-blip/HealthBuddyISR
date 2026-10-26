import "server-only";
import { z } from "zod";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { businessDate, weekBounds } from "@/lib/steps/model";
import {
  dailyEvidenceBucket,
  dailyReportSchema,
  dailyOverviewSchema,
  dailyAuditSchema,
  reportingDays,
  reviewStatusFor,
} from "./daily";
import {
  evidenceReviewRequired,
  reportingSchemaCompatible,
} from "./compatibility";
import { loadCoachingHistory } from "@/lib/coaching/server";
import {
  figuresSchema,
  overviewSchema,
  pilotReportSchema,
  screenshotBucket,
  type PilotDetail,
} from "./model";
export async function pilotMembership(traineeId: string) {
  const c = await createClient();
  const { data, error } = await c
    .from("pilot_participants")
    .select("starts_on,ends_on")
    .eq("trainee_id", traineeId)
    .maybeSingle();
  if (error) throw new Error("Pilot enrollment could not be loaded");
  return data as { starts_on: string; ends_on: string | null } | null;
}
export async function loadPilotOverview(
  week: string,
  page = 1,
  coachFilter?: string,
) {
  const c = await createClient();
  const version = await c.rpc("reporting_capabilities");
  if (version.error || !reportingSchemaCompatible(version.data)) return null;
  const daily = await c.rpc("get_trainee_daily_overview", {
    p_week_start: week,
    p_page: page,
    p_coach_id: coachFilter ?? null,
  });
  const parsedDaily = dailyOverviewSchema.safeParse(daily.data);
  if (daily.error || !parsedDaily.success) return null;
  const old =
    weekBounds(week).end < businessDate()
      ? await c.rpc("get_pilot_week_overview", {
          p_week_start: week,
          p_page: page,
        })
      : null;
  const legacy = old && !old.error ? overviewSchema.safeParse(old.data) : null;
  const empty = {
    week_start: week,
    week_end: weekBounds(week).end,
    total: 0,
    summary: {
      participants: 0,
      submitted: 0,
      missing: 0,
      conversations: 0,
      pending_conversations: 0,
      overdue: 0,
      completion_rate: null,
    },
    participants: [],
    coaches: [],
  };
  return {
    ...(legacy?.success ? legacy.data : empty),
    daily: {
      ...parsedDaily.data,
      coachFilter,
      reviewRequired: evidenceReviewRequired(version.data),
    },
    rolloutStartsOn: version.data.manual_week_cutover,
  };
}
export async function loadPilotDetail(
  traineeId: string,
  week: string,
  readOnly: boolean,
  page = 1,
): Promise<PilotDetail | null> {
  if (!z.uuid().safeParse(traineeId).success) notFound();
  const c = await createClient();
  const member = await pilotMembership(traineeId);
  if (!member) notFound();
  const version = await c.rpc("reporting_capabilities");
  if (version.error || !reportingSchemaCompatible(version.data)) return null;
  const [profile, current, history, figures, dailyRows, targets] =
    await Promise.all([
      c.from("profiles").select("full_name").eq("id", traineeId).maybeSingle(),
      c
        .from("pilot_weekly_reports")
        .select("*")
        .eq("trainee_id", traineeId)
        .eq("week_start", week)
        .maybeSingle(),
      c
        .from("pilot_weekly_reports")
        .select("*", { count: "exact" })
        .eq("trainee_id", traineeId)
        .order("week_start", { ascending: false })
        .range((page - 1) * 12, page * 12 - 1),
      c
        .from("pilot_weekly_figures")
        .select(
          "week_start,average_daily_steps,strength_workouts,aerobic_workouts,source,step_days",
        )
        .eq("trainee_id", traineeId)
        .lte("week_start", week)
        .order("week_start", { ascending: false })
        .limit(12),
      c
        .from("daily_steps")
        .select("*")
        .eq("trainee_id", traineeId)
        .gte("date", week)
        .lte("date", weekBounds(week).end)
        .order("date"),
      c
        .from("step_targets")
        .select("effective_from,target_steps")
        .eq("trainee_id", traineeId)
        .lte("effective_from", weekBounds(week).end)
        .order("effective_from", { ascending: false }),
    ]);
  if (
    [profile, current, history, figures, dailyRows, targets].some(
      (r) => r.error,
    )
  )
    return null;
  if (!profile.data) notFound();
  const rows = z.array(dailyReportSchema).parse(dailyRows.data);
  // Page audit and reviews rather than silently truncating at PostgREST's limit.
  const auditRows = [];
  for (let offset = 0; ; offset += 500) {
    const result = await c
      .from("daily_report_revisions")
      .select("*")
      .eq("trainee_id", traineeId)
      .gte("reporting_date", week)
      .lte("reporting_date", weekBounds(week).end)
      .order("report_id")
      .order("revision")
      .range(offset, offset + 499);
    if (result.error) return null;
    auditRows.push(...result.data);
    if (result.data.length < 500) break;
  }
  const audit = z.array(dailyAuditSchema).parse(auditRows);
  const reviews: {
    data: {
      report_id: string;
      revision: number;
      status: "verified" | "rejected";
      reason: string;
    }[];
  } = { data: [] };
  if (rows.length)
    for (let offset = 0; ; offset += 500) {
      const result = await c
        .from("daily_evidence_reviews")
        .select("report_id,revision,status,reason")
        .in(
          "report_id",
          rows.map((r) => r.id),
        )
        .order("report_id")
        .order("revision")
        .range(offset, offset + 499);
      if (result.error) return null;
      reviews.data.push(...result.data);
      if (result.data.length < 500) break;
    }
  const reviewRequired = evidenceReviewRequired(version.data);
  const review = (id: string, revision: number) =>
    reviews.data?.find((r) => r.report_id === id && r.revision === revision);
  const paths = [
    ...new Set(
      [...rows, ...audit]
        .map((r) => r.screenshot_path)
        .filter((p): p is string => !!p),
    ),
  ];
  const signed = paths.length
    ? await c.storage.from(dailyEvidenceBucket).createSignedUrls(paths, 120)
    : null;
  const urls = new Map(signed?.data?.map((r) => [r.path, r.signedUrl]) ?? []);
  const report = pilotReportSchema.nullable().parse(current.data);
  const image = report?.screenshot_path
    ? await c.storage
        .from(screenshotBucket)
        .createSignedUrl(report.screenshot_path, 120)
    : null;
  const user = await c.auth.getUser();
  const own = traineeId === user.data.user?.id;
  const myProfile = user.data.user
    ? await c
        .from("profiles")
        .select("role")
        .eq("id", user.data.user.id)
        .maybeSingle()
    : null;
  const calls =
    myProfile?.data?.role === "coach"
      ? await loadCoachingHistory(traineeId)
      : undefined;
  if (calls === null) return null;
  return {
    name: profile.data.full_name,
    traineeId,
    week,
    report,
    reports: z.array(pilotReportSchema).parse(history.data),
    figures: z.array(figuresSchema).parse(figures.data),
    total: history.count ?? 0,
    page,
    screenshotUrl: image?.data?.signedUrl ?? null,
    readOnly: own ? false : readOnly,
    today: businessDate(),
    startsOn: member.starts_on,
    endsOn: member.ends_on,
    daily: {
      rollout: member.starts_on,
      cutover: version.data.manual_week_cutover,
      week,
      reports: rows.map((r) => ({
        ...r,
        screenshotUrl: r.screenshot_path
          ? (urls.get(r.screenshot_path) ?? null)
          : null,
        reviewStatus: reviewStatusFor(
          !!r.screenshot_path,
          review(r.id, r.revision)?.status,
          reviewRequired,
        ),
        target:
          targets.data?.find((t) => t.effective_from <= r.reporting_date)
            ?.target_steps ?? null,
      })),
      audit: audit.map((r) => ({
        ...r,
        screenshotUrl:
          (r.screenshot_path ? urls.get(r.screenshot_path) : null) ?? null,
        reviewStatus: reviewStatusFor(
          !!r.screenshot_path,
          review(r.report_id, r.revision)?.status,
          reviewRequired,
        ),
        reason: review(r.report_id, r.revision)?.reason ?? "",
      })),
      target: targets.data?.[0]?.target_steps ?? null,
      previousAverage: null,
      admin: myProfile?.data?.role === "admin",
      reviewRequired,
      goalTotal: (() => {
        const t = reportingDays(week)
          .filter(
            (d) =>
              d >= member.starts_on && (!member.ends_on || d <= member.ends_on),
          )
          .map(
            (d) =>
              targets.data?.find((t) => t.effective_from <= d)?.target_steps ??
              null,
          );
        return t.length && t.every((n) => n !== null)
          ? t.reduce<number>((s, n) => s + (n ?? 0), 0)
          : null;
      })(),
    },
    calls: calls ?? undefined,
  };
}
/** Manual screenshot verification policy for screens outside the detail view. */
export async function loadReviewPolicy() {
  const c = await createClient();
  const version = await c.rpc("reporting_capabilities");
  return !version.error && evidenceReviewRequired(version.data);
}
