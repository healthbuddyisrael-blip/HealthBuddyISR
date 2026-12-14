import { z } from "zod";
import { APP_LOCALE, APP_TIMEZONE } from "../config.ts";
import {
  adjacentWeek,
  dateSchema,
  weekBounds,
  weekStart,
} from "../steps/model.ts";

// Weekly report rules shared by coach, admin and trainee screens. The database
// (finalize_weekly_report) enforces the same rules; this module only derives
// what to display. See docs/WEEKLY_REPORT_WORKFLOW.md.
//
// Three separate dimensions (migration 20261214000100):
// * reporting completeness — reported/expected days (`reported`, `expected`);
// * screenshot completeness — reported days with/without a screenshot
//   (`screenshots`, `missingEvidence`); never a prerequisite for closing;
// * weekly submission status — open / closed / needs re-closing
//   (`submission`), gated only by the week having ended, a documented
//   conversation and acknowledged unreported days.

const letters = ["א", "ב", "ג", "ד", "ה", "ו", "ש"] as const;
const dayNames = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const utcDay = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();
/** Short day chip, e.g. "ג׳" (Hebrew geresh). */
export const dayLetter = (date: string) => `${letters[utcDay(date)]}׳`;
/** Day reference used inside validation messages, e.g. "יום ג'". */
export const dayRef = (date: string) => `יום ${letters[utcDay(date)]}'`;
export const dayName = (date: string) => dayNames[utcDay(date)]!;
export const missingEvidenceMessage = (date: string) =>
  `חסר צילום מסך ל${dayRef(date)}`;
export const missingConversationMessage = "חסר תיעוד שיחה שבועית";
/** Count phrase for missing screenshots, e.g. "חסר צילום אחד" / "חסרים 3 צילומים". */
export const missingScreenshotsLabel = (count: number) =>
  count === 1 ? "חסר צילום אחד" : `חסרים ${count} צילומים`;

export function weekDates(week: string) {
  const start = new Date(`${weekStart(week)}T12:00:00Z`).getTime();
  return Array.from({ length: 7 }, (_, i) =>
    new Date(start + i * 86400000).toISOString().slice(0, 10),
  );
}
const at = (date: string) => new Date(`${date}T12:00:00Z`);
/** Locale-aware range such as "18–24 באוק׳ 2026" (no manual concatenation). */
export function formatWeekRange(week: string) {
  const { start, end } = weekBounds(week);
  return new Intl.DateTimeFormat(APP_LOCALE, {
    timeZone: APP_TIMEZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
  }).formatRange(at(start), at(end));
}
export function formatDayMonth(date: string) {
  return new Intl.DateTimeFormat(APP_LOCALE, {
    timeZone: APP_TIMEZONE,
    day: "numeric",
    month: "numeric",
  }).format(at(date));
}
export function formatDateTime(value: string) {
  return new Intl.DateTimeFormat(APP_LOCALE, {
    timeZone: APP_TIMEZONE,
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
}
/** The Sunday workflow reports on the last completed Sunday–Saturday week. */
export const previousReportingWeek = (today: string) =>
  adjacentWeek(weekStart(today), -1)!;
export const currentWeek = (today: string) => weekStart(today);
export function weekParam(value: unknown, today: string) {
  return typeof value === "string" &&
    dateSchema.safeParse(value).success &&
    value <= today
    ? weekStart(value)
    : previousReportingWeek(today);
}
/**
 * Default week for coach/admin pages: the previous reporting week (Sunday
 * workflow), unless the programme starts after it — then the current week, so
 * a new or future-start trainee opens on the week reporting begins in.
 */
export function defaultReportWeek(
  value: unknown,
  today: string,
  startsOn: string,
) {
  if (value !== undefined) return weekParam(value, today);
  const previous = previousReportingWeek(today);
  return weekStart(startsOn) > previous ? currentWeek(today) : previous;
}
export type WeekKind = "current" | "previous" | "older";
export function weekKind(week: string, today: string): WeekKind {
  return week === currentWeek(today)
    ? "current"
    : week === previousReportingWeek(today)
      ? "previous"
      : "older";
}

export const dayFactSchema = z.object({
  date: dateSchema,
  steps: z.number().int().nonnegative(),
  evidence: z.boolean(),
  strength: z.boolean().nullable(),
  aerobic: z.boolean().nullable(),
  updated_at: z.string().optional(),
});
export type DayFact = z.infer<typeof dayFactSchema>;
export const conversationFactSchema = z.object({
  status: z.enum(["held", "not_held"]).nullable(),
  call_completed: z.boolean(),
  call_date: dateSchema.nullable().optional(),
  medical_issue: z.boolean().nullable().optional(),
  not_held_reason: z.string().optional(),
  updated_at: z.string().optional(),
  revision: z.number().int().positive().optional(),
});
export type ConversationFact = z.infer<typeof conversationFactSchema>;
export const conversationRecordSchema = z.object({
  id: z.uuid(),
  coach_id: z.uuid(),
  week_start: dateSchema,
  call_completed: z.boolean(),
  call_date: dateSchema.nullable(),
  conversation_status: z.enum(["held", "not_held"]).nullable(),
  conversation_method: z.enum(["phone", "video", "meeting"]).nullable(),
  duration_minutes: z.number().int().nullable(),
  what_worked: z.string(),
  difficulties: z.string(),
  next_week_goal: z.string(),
  general_status: z.string(),
  agreements: z.string(),
  medical_issue: z.boolean().nullable(),
  additional_note: z.string(),
  not_held_reason: z.string(),
  revision: z.number().int().positive(),
  updated_at: z.string(),
});
export type ConversationRecord = z.infer<typeof conversationRecordSchema>;
export const finalizationFactSchema = z.object({
  revision: z.number().int().positive(),
  finalized_at: z.string(),
  finalized_by_name: z.string(),
  reported_days: z.number().int().nonnegative(),
  expected_days: z.number().int().nonnegative(),
  conversation_status: z.enum(["held", "not_held"]),
});
export type FinalizationFact = z.infer<typeof finalizationFactSchema>;
/** Persisted administrator resolution of one alert occurrence. */
export const alertTypes = [
  "missing_steps",
  "missing_screenshot",
  "missing_conversation",
  "medical_issue",
  "conversation_not_held",
  "coach_attention",
  "day_checked",
] as const;
export type AlertType = (typeof alertTypes)[number];
export const resolutionSchema = z.object({
  alert_type: z.enum(alertTypes),
  occurrence_date: dateSchema,
  resolved_by_name: z.string(),
  resolved_at: z.string(),
  reason: z.string(),
});
export type Resolution = z.infer<typeof resolutionSchema>;
export const resolvedBy = (
  resolutions: Resolution[] | undefined,
  type: AlertType,
  date: string,
) =>
  resolutions?.find(
    (r) => r.alert_type === type && r.occurrence_date === date,
  ) ?? null;
export const approvedLabel = "אושר ע״י מנהל";

export const statusRowSchema = z.object({
  trainee_id: z.uuid(),
  trainee_name: z.string(),
  coach_id: z.uuid().nullable(),
  coach_name: z.string().nullable(),
  starts_on: dateSchema,
  ends_on: dateSchema.nullable(),
  days: z.array(dayFactSchema),
  step_target: z.number().nullable(),
  conversation: conversationFactSchema.nullable(),
  finalization: finalizationFactSchema.nullable(),
  resolutions: z.array(resolutionSchema).optional(),
});
export type StatusRow = z.infer<typeof statusRowSchema>;
export const statusesSchema = z.object({
  week_start: dateSchema,
  today: dateSchema,
  trainees: z.array(statusRowSchema),
});
export const alertSchema = z.object({
  trainee_id: z.uuid(),
  trainee_name: z.string(),
  coach_name: z.string().nullable(),
  reporting_week: dateSchema,
  kind: z.enum(["medical", "not_held"]),
  not_held_reason: z.string(),
  call_date: dateSchema.nullable(),
  updated_at: z.string(),
  checkin_id: z.uuid().optional(),
});
export type WeeklyAlert = z.infer<typeof alertSchema>;

export type DayState =
  | "complete"
  | "missing_evidence"
  | "missing_evidence_approved"
  | "not_reported"
  | "not_reported_approved"
  | "not_required"
  | "future";
export type DayStatus = {
  date: string;
  state: DayState;
  fact?: DayFact;
  /** Admin approval of this day's missing data (the data stays missing). */
  approval?: Resolution;
  /** Admin's manual check that the reported day's data is in order. */
  checked?: Resolution;
};
export function inPeriod(
  date: string,
  startsOn: string,
  endsOn: string | null,
) {
  return date >= startsOn && (!endsOn || date <= endsOn);
}
export function dayStatuses(
  week: string,
  today: string,
  startsOn: string,
  endsOn: string | null,
  facts: DayFact[],
  resolutions: Resolution[] = [],
): DayStatus[] {
  return weekDates(week).map((date) => {
    const fact = facts.find((f) => f.date === date);
    if (fact) {
      const checked = resolvedBy(resolutions, "day_checked", date) ?? undefined;
      // A report outside the programme stays visible as history only.
      if (!inPeriod(date, startsOn, endsOn))
        return { date, fact, checked, state: "not_required" };
      if (fact.evidence) return { date, fact, checked, state: "complete" };
      const approval = resolvedBy(resolutions, "missing_screenshot", date);
      return approval
        ? { date, fact, approval, checked, state: "missing_evidence_approved" }
        : { date, fact, checked, state: "missing_evidence" };
    }
    if (date > today) return { date, state: "future" };
    if (!inPeriod(date, startsOn, endsOn))
      return { date, state: "not_required" };
    const approval = resolvedBy(resolutions, "missing_steps", date);
    return approval
      ? { date, approval, state: "not_reported_approved" }
      : { date, state: "not_reported" };
  });
}
export const dayStateLabel: Record<DayState, string> = {
  complete: "דווח עם צילום",
  missing_evidence: "חסר צילום",
  missing_evidence_approved: `חסר צילום — ${approvedLabel}`,
  not_reported: "לא דווח",
  not_reported_approved: `חסר — ${approvedLabel}`,
  not_required: "לא נדרש",
  future: "טרם הגיע",
};

export type ConversationState = "none" | "held" | "not_held";
export function conversationState(
  c: ConversationFact | null,
): ConversationState {
  if (!c) return "none";
  if (c.status) return c.status;
  return c.call_completed ? "held" : "none";
}
export const conversationLabel: Record<ConversationState, string> = {
  none: "טרם תועדה",
  held: "התקיימה",
  not_held: "לא התקיימה",
};

export type PrimaryState =
  | "in_progress"
  | "not_started"
  | "awaiting_conversation"
  | "ready"
  | "completed"
  | "closed_with_gaps"
  | "gaps_approved";
export type Tone = "success" | "warning" | "neutral" | "info" | "critical";
export const primaryLabel: Record<PrimaryState, string> = {
  in_progress: "שבוע בתהליך",
  not_started: "טרם דווח",
  awaiting_conversation: "ממתין לשיחה",
  ready: "מוכן לסגירה",
  completed: "הושלם",
  closed_with_gaps: "נסגר עם חוסרים",
  gaps_approved: `חוסרים — ${approvedLabel}`,
};
export const primaryTone: Record<PrimaryState, Tone> = {
  in_progress: "info",
  not_started: "neutral",
  awaiting_conversation: "warning",
  ready: "info",
  completed: "success",
  closed_with_gaps: "warning",
  gaps_approved: "neutral",
};
export type Flag = { key: string; label: string; tone: Tone };

export type WeeklyInput = {
  week: string;
  today: string;
  startsOn: string;
  endsOn: string | null;
  days: DayFact[];
  conversation: ConversationFact | null;
  finalization: FinalizationFact | null;
  /** Medical/not-held details are only loaded for coaches and admins. */
  conversationVisible?: boolean;
  /** Persisted admin resolutions for this trainee/week. */
  resolutions?: Resolution[];
};
export function weeklyStatus(input: WeeklyInput) {
  const { week, today, startsOn, endsOn } = input;
  const resolutions = input.resolutions ?? [];
  const end = weekBounds(week).end;
  const ended = end < today;
  const days = dayStatuses(
    week,
    today,
    startsOn,
    endsOn,
    input.days,
    resolutions,
  );
  const required = days.filter(
    (d) => d.date <= today && inPeriod(d.date, startsOn, endsOn),
  );
  // Coverage counts only real reports: an approved gap stays unreported.
  const expected = required.length;
  const reported = required.filter((d) => d.fact).length;
  const reportedAll = days.filter((d) => d.fact);
  // Same scope as the server rule: reported days inside the reporting period.
  // Only open (not admin-approved) gaps are actionable.
  const inScope = (d: DayStatus) => inPeriod(d.date, startsOn, endsOn);
  const missingEvidence = reportedAll
    .filter((d) => d.state === "missing_evidence" && inScope(d))
    .map((d) => d.date);
  const approvedEvidence = reportedAll
    .filter((d) => d.state === "missing_evidence_approved" && inScope(d))
    .map((d) => d.date);
  // Finalization still acknowledges every unreported day (approved or not).
  const unreported = required.filter((d) => !d.fact).map((d) => d.date);
  const openUnreported = required
    .filter((d) => d.state === "not_reported")
    .map((d) => d.date);
  const visible = input.conversationVisible !== false;
  const conversation = conversationState(input.conversation);
  const resolved = (type: AlertType) => !!resolvedBy(resolutions, type, week);
  const conversationApproved =
    ended && conversation === "none" && resolved("missing_conversation");
  const medicalIssue = visible && input.conversation?.medical_issue === true;
  const medicalResolved = medicalIssue && resolved("medical_issue");
  const medical = medicalIssue && !medicalResolved;
  const notHeldResolved =
    conversation === "not_held" && resolved("conversation_not_held");
  // Blocking issues only. Missing screenshots are a separate, non-blocking
  // warning (see `screenshots` and the "evidence" flag).
  const issues: string[] = [];
  if (ended && visible && conversation === "none" && !conversationApproved)
    issues.push(missingConversationMessage);
  // Rule set (also enforced server-side): a closed week has a documented
  // conversation and explicitly acknowledged unreported days. Screenshot
  // coverage (0/N … N/N) never blocks closing.
  const valid = ended && conversation !== "none";
  const finalization = input.finalization;
  const finalized = !!finalization;
  const finalizedAt = finalization?.finalized_at ?? "";
  const modifiedAfter =
    finalized &&
    (input.days.some((d) => (d.updated_at ?? "") > finalizedAt) ||
      (input.conversation?.updated_at ?? "") > finalizedAt);
  // Reporting completeness: every expected day reported and the call held.
  // Screenshot completeness is reported separately and does not change it.
  const full = reported === expected && conversation === "held";
  let primary: PrimaryState;
  if (!ended) primary = "in_progress";
  else if (finalized && valid)
    primary = full ? "completed" : "closed_with_gaps";
  else if (
    reported === 0 &&
    conversation === "none" &&
    !finalized &&
    openUnreported.length > 0 &&
    !conversationApproved
  )
    primary = "not_started";
  else if (conversation === "none" && conversationApproved)
    primary = "gaps_approved";
  else if (conversation === "none")
    primary = visible ? "awaiting_conversation" : "ready";
  else primary = "ready";
  const flags: Flag[] = [
    {
      key: "coverage",
      label: `${reported}/${expected} ימים דווחו`,
      tone: expected > 0 && reported === expected ? "success" : "neutral",
    },
  ];
  // Stays visible before and after closing until the screenshots arrive
  // (or an administrator approves the gap).
  if (missingEvidence.length)
    flags.push({
      key: "evidence",
      label: missingScreenshotsLabel(missingEvidence.length),
      tone: "warning",
    });
  const approvedDays =
    approvedEvidence.length + (unreported.length - openUnreported.length);
  if (approvedDays > 0)
    flags.push({
      key: "approved",
      label:
        approvedDays === 1
          ? `יום חסר אחד — ${approvedLabel}`
          : `${approvedDays} ימים חסרים — ${approvedLabel}`,
      tone: "neutral",
    });
  if (
    ended &&
    visible &&
    conversation === "none" &&
    !conversationApproved &&
    primary !== "awaiting_conversation"
  )
    flags.push({ key: "conversation", label: "ממתין לשיחה", tone: "warning" });
  if (conversation === "not_held")
    flags.push(
      notHeldResolved
        ? {
            key: "not_held",
            label: `שיחה לא התקיימה — ${approvedLabel}`,
            tone: "neutral",
          }
        : { key: "not_held", label: "שיחה לא התקיימה", tone: "warning" },
    );
  if (medicalIssue)
    flags.push(
      medicalResolved
        ? {
            key: "medical",
            label: "כאב או בעיה רפואית — טופל ע״י מנהל",
            tone: "neutral",
          }
        : { key: "medical", label: "כאב או בעיה רפואית", tone: "critical" },
    );
  if (finalized && !valid)
    flags.push({ key: "reopen", label: "נדרשת סגירה מחדש", tone: "warning" });
  else if (finalized && modifiedAfter)
    flags.push({ key: "edited", label: "עודכן אחרי הסגירה", tone: "neutral" });
  // Averages use reported days inside the programme only; approved gaps are
  // never counted as zero and reports outside it stay visible as history.
  const reportedInScope = reportedAll.filter(inScope);
  const steps = reportedInScope.map((d) => d.fact!.steps);
  const screenshots = {
    /** Reported programme days, i.e. days that can carry a screenshot. */
    reported: reportedInScope.length,
    present: reportedInScope.filter((d) => d.fact!.evidence).length,
    missing: missingEvidence.length,
    approved: approvedEvidence.length,
  };
  const submission: "open" | "closed" | "reclose_required" = !finalized
    ? "open"
    : valid
      ? "closed"
      : "reclose_required";
  return {
    ended,
    days,
    expected,
    reported,
    missingEvidence,
    approvedEvidence,
    unreported,
    openUnreported,
    conversation,
    conversationApproved,
    medical,
    medicalResolved,
    notHeldResolved,
    issues,
    valid,
    finalized,
    submission,
    screenshots,
    modifiedAfter,
    primary,
    label: primaryLabel[primary],
    tone: primaryTone[primary],
    flags,
    attention:
      ["awaiting_conversation", "not_started"].includes(primary) ||
      // Open missing screenshots stay actionable after closing (upload, or
      // an administrator approves the gap).
      missingEvidence.length > 0 ||
      (conversation === "not_held" && !notHeldResolved) ||
      medical ||
      (finalized && !valid),
    canFinalize: valid,
    averageSteps: steps.length
      ? steps.reduce((s, n) => s + n, 0) / steps.length
      : null,
    strength: reportedInScope.filter((d) => d.fact!.strength === true).length,
    aerobic: reportedInScope.filter((d) => d.fact!.aerobic === true).length,
  };
}
export type WeeklyStatus = ReturnType<typeof weeklyStatus>;

/** Coach's next step for a trainee card. */
export function nextAction(status: WeeklyStatus) {
  if (status.primary === "completed" || status.primary === "closed_with_gaps")
    return "צפייה בדיווח";
  if (status.primary === "ready") return "סגירת הדיווח";
  if (status.reported === 0 && status.conversation === "none")
    return "פתיחת דיווח שבועי";
  return "המשך דיווח";
}

export function statusFor(row: StatusRow, week: string, today: string) {
  return weeklyStatus({
    week,
    today,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    days: row.days,
    conversation: row.conversation,
    finalization: row.finalization,
    resolutions: row.resolutions,
  });
}

/** Separate completeness, adherence and conversation compliance. */
export function cohortSummary(rows: StatusRow[], week: string, today: string) {
  const statuses = rows.map((r) => statusFor(r, week, today));
  const sum = (f: (s: WeeklyStatus) => number) =>
    statuses.reduce((n, s) => n + f(s), 0);
  const expectedDays = sum((s) => s.expected);
  const ended = statuses.filter((s) => s.ended);
  return {
    trainees: rows.length,
    completed: statuses.filter((s) => s.primary === "completed").length,
    closedWithGaps: statuses.filter((s) => s.primary === "closed_with_gaps")
      .length,
    finalized: statuses.filter((s) => s.finalized && s.valid).length,
    attention: statuses.filter((s) => s.attention).length,
    awaitingEvidence: statuses.filter((s) => s.missingEvidence.length > 0)
      .length,
    awaitingConversation: ended.filter(
      (s) => s.conversation === "none" && !s.conversationApproved,
    ).length,
    conversationsHeld: ended.filter((s) => s.conversation === "held").length,
    conversationsNotHeld: statuses.filter(
      (s) => s.conversation === "not_held" && !s.notHeldResolved,
    ).length,
    conversationsExpected: ended.length,
    medical: statuses.filter((s) => s.medical).length,
    reportedDays: sum((s) => s.reported),
    expectedDays,
    coverage: expectedDays ? sum((s) => s.reported) / expectedDays : null,
  };
}

export const statusFilters = [
  ["all", "הכול"],
  ["attention", "דורש טיפול"],
  ["awaiting_evidence", "חסר צילום"],
  ["awaiting_conversation", "ממתין לשיחה"],
  ["not_held", "שיחה לא התקיימה"],
  ["medical", "בעיה רפואית"],
  ["completed", "הושלם"],
] as const;
export type StatusFilter = (typeof statusFilters)[number][0];
export function matchesFilter(s: WeeklyStatus, filter: StatusFilter) {
  switch (filter) {
    case "all":
      return true;
    case "attention":
      return s.attention;
    case "awaiting_evidence":
      return s.missingEvidence.length > 0;
    case "awaiting_conversation":
      return s.ended && s.conversation === "none" && !s.conversationApproved;
    case "not_held":
      return s.conversation === "not_held" && !s.notHeldResolved;
    case "medical":
      return s.medical;
    case "completed":
      return s.primary === "completed";
  }
}

// Weekly conversation form (server re-validates; the database enforces shape).
const text = z.string().trim().max(500);
export const conversationInputSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("held"),
      trainee_id: z.uuid(),
      reporting_week: dateSchema.refine((d) => weekStart(d) === d),
      revision: z.number().int().positive().nullable(),
      call_date: dateSchema,
      method: z.enum(["phone", "video", "meeting"], {
        error: "יש לבחור אופן שיחה.",
      }),
      duration: z
        .number({ error: "יש להזין משך שיחה בדקות." })
        .int("משך השיחה צריך להיות מספר שלם של דקות.")
        .min(1, "משך השיחה צריך להיות לפחות דקה אחת.")
        .max(600, "משך השיחה ארוך מדי (עד 600 דקות)."),
      what_worked: text.min(1, "יש לתעד מה עבד השבוע."),
      difficulties: text.min(1, "יש לתעד מה היה קשה."),
      next_week_goal: text.min(1, "יש לתעד יעד שסוכם לשבוע הבא."),
      medical_issue: z.boolean({
        error: "יש לסמן אם עלה כאב או בעיה רפואית.",
      }),
      note: text,
    })
    .strict(),
  z
    .object({
      status: z.literal("not_held"),
      trainee_id: z.uuid(),
      reporting_week: dateSchema.refine((d) => weekStart(d) === d),
      revision: z.number().int().positive().nullable(),
      reason: text.min(1, "יש לפרט מדוע השיחה לא התקיימה."),
      note: text,
    })
    .strict(),
]);
export type ConversationInput = z.infer<typeof conversationInputSchema>;
export const conversationWeek = (reportingWeek: string) =>
  adjacentWeek(reportingWeek, 1)!;
/**
 * Reporting week documented by a check-in (mirrors SQL
 * private.checkin_reporting_week): structured conversations are stored on the
 * following week; legacy calls document the week of their call date.
 */
export function checkinReportingWeek(c: {
  conversation_status: string | null;
  week_start: string;
  call_date: string | null;
}) {
  return c.conversation_status
    ? adjacentWeek(c.week_start, -1)!
    : weekStart(c.call_date ?? c.week_start);
}
export const resolveInputSchema = z
  .object({
    trainee_id: z.uuid(),
    occurrence_date: dateSchema,
    alert_types: z.array(z.enum(alertTypes)).min(1).max(2),
    reason: z.string().trim().max(500),
  })
  .strict();
export const methodLabel = { phone: "טלפון", video: "וידאו", meeting: "פגישה" };

export const finalizeInputSchema = z
  .object({
    trainee_id: z.uuid(),
    week_start: dateSchema.refine((d) => weekStart(d) === d),
    acknowledged_missing: z.array(dateSchema).max(7),
    revision: z.number().int().positive().nullable(),
  })
  .strict();
export const evidenceInputSchema = z
  .object({
    trainee_id: z.uuid(),
    date: dateSchema,
    revision: z.number().int().nonnegative(),
    upload_id: z.uuid(),
    replace: z.boolean(),
  })
  .strict();
export const detachInputSchema = z
  .object({
    trainee_id: z.uuid(),
    date: dateSchema,
    revision: z.number().int().positive(),
  })
  .strict();

// Bulk upload planning (pure; used by the client grid and unit tests).
export type PlannedImage = {
  id: string;
  date: string | null;
  replace: boolean;
  done?: boolean;
};
export type DayOption = {
  date: string;
  reported: boolean;
  hasEvidence: boolean;
  selectable: boolean;
};
/** Default: selection order → Sunday, Monday, …; extras stay unassigned. */
export function defaultAssignments(
  count: number,
  week: string,
  taken: string[] = [],
) {
  const free = weekDates(week).filter((d) => !taken.includes(d));
  return Array.from({ length: count }, (_, i) => free[i] ?? null);
}
export function planIssues(images: PlannedImage[], options: DayOption[]) {
  const issues = new Map<string, string>();
  const pending = images.filter((i) => !i.done);
  for (const image of pending) {
    if (!image.date) {
      issues.set(image.id, "יש לבחור יום או להסיר את התמונה.");
      continue;
    }
    const day = options.find((o) => o.date === image.date);
    if (!day?.selectable) {
      issues.set(image.id, "לא ניתן לשייך תמונה ליום זה.");
      continue;
    }
    if (pending.filter((i) => i.date === image.date).length > 1) {
      issues.set(
        image.id,
        `שויכה יותר מתמונה אחת ל${dayRef(image.date)}. כל יום מקבל צילום אחד — בחרו יום אחר או הסירו תמונה.`,
      );
      continue;
    }
    if (!day.reported) {
      issues.set(
        image.id,
        `ל${dayRef(image.date)} אין עדיין נתוני צעדים. שמרו קודם את נתוני היום או בחרו יום אחר.`,
      );
      continue;
    }
    if (day.hasEvidence && !image.replace)
      issues.set(
        image.id,
        `ל${dayRef(image.date)} כבר יש צילום. סמנו "החלפת הצילום הקיים" או בחרו יום אחר.`,
      );
  }
  return issues;
}
