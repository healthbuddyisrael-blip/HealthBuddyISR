import { z } from "zod";
import { APP_LOCALE } from "../config.ts";
import {
  adjacentWeek,
  dateSchema,
  weekBounds,
  weekStart,
} from "../steps/model.ts";

// Weekly progress ("ההתקדמות שלי") shared by the trainee, student companion and
// admin screens. Every screen renders the output of buildWeeklyProgress, so the
// same trainee/week always shows the same numbers. Source rows come from the
// existing `weekly_activity` view (Sunday–Saturday weeks over daily_steps) and
// the existing `activity_baselines` record; nothing is stored or re-derived
// elsewhere. See docs/WEEKLY_PROGRESS.md for the definitions.

/** Completed weeks averaged for the "current" summary value. */
export const SUMMARY_WEEKS = 3;
/** Below these changes the summary says "about the same as at the start". */
export const STEPS_STABLE_PERCENT = 5;
export const STEPS_STABLE_ABSOLUTE = 200;
export const WORKOUTS_STABLE = 0.25;

export const progressWeekSchema = z.object({
  week_start: dateSchema,
  average_daily_steps: z.number(),
  step_days: z.number().int().nonnegative(),
  strength_days: z.number().int().nonnegative(),
  cardio_days: z.number().int().nonnegative(),
  strength_sessions: z.number().int().nonnegative().nullable(),
  cardio_sessions: z.number().int().nonnegative().nullable(),
});
export type ProgressWeekRow = z.infer<typeof progressWeekSchema>;
export const progressBaselineSchema = z.object({
  baseline_average_daily_steps: z.number(),
  baseline_strength_sessions_per_week: z.number(),
  baseline_cardio_sessions_per_week: z.number(),
  program_start: dateSchema,
  program_end: dateSchema,
  // Audit (20261022000200): who saved it and when; null = not recorded.
  created_by_role: z.enum(["admin", "coach"]).nullable().optional(),
  created_at: z.string().optional(),
});
export type ProgressBaseline = z.infer<typeof progressBaselineSchema>;

export type MetricKey = "steps" | "strength" | "aerobic";
/**
 * - `complete`: the calendar week has ended and lies fully inside the program.
 * - `current`: the week containing today; partial, never summarised.
 * - `program_start`: the program began mid-week; charted, never summarised.
 */
export type WeekStatus = "complete" | "current" | "program_start";
export type WeekValue = {
  /** null = nothing reported (never shown as zero). */
  value: number | null;
  /** Days with a report (steps) or a known yes/no answer (workouts). */
  known: number;
  /** Calendar days of the week that have already passed (7 unless current). */
  elapsed: number;
};
export type ProgressWeek = {
  week: string;
  end: string;
  status: WeekStatus;
  steps: WeekValue;
  strength: WeekValue;
  aerobic: WeekValue;
};
export type Direction = "up" | "down" | "stable";
export type MetricSummary = {
  key: MetricKey;
  baseline: number | null;
  current: number | null;
  /** Qualifying completed weeks used for `current` (0–SUMMARY_WEEKS). */
  weeksUsed: number;
  /** Steps only: reported days / calendar days in the weeks used. */
  coverage: { known: number; days: number } | null;
  change: {
    absolute: number;
    /** Only for steps with a non-zero baseline. */
    percentage: number | null;
    direction: Direction;
  } | null;
};
export type WeeklyProgress = {
  today: string;
  start: string | null;
  baseline: ProgressBaseline | null;
  weeks: ProgressWeek[];
  summaries: Record<MetricKey, MetricSummary>;
};

const addDays = (date: string, days: number) => {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
const daysBetween = (from: string, to: string) =>
  Math.round(
    (new Date(`${to}T12:00:00Z`).getTime() -
      new Date(`${from}T12:00:00Z`).getTime()) /
      86400000,
  );

/**
 * The first program week: the baseline's program start, otherwise the pilot
 * enrolment start, otherwise the first reported week. Never invented.
 */
export function programStart(
  baseline: ProgressBaseline | null,
  enrolledOn: string | null,
  rows: ProgressWeekRow[],
): string | null {
  if (baseline) return baseline.program_start;
  if (enrolledOn) return enrolledOn;
  let first: string | null = null;
  for (const row of rows)
    if (first === null || row.week_start < first) first = row.week_start;
  return first;
}

/** Every Sunday from the program-start week through the current week. */
export function programWeeks(start: string, today: string): string[] {
  const weeks: string[] = [];
  const last = weekStart(today);
  for (
    let week: string | null = weekStart(start);
    week !== null && week <= last;
    week = adjacentWeek(week, 1)
  )
    weeks.push(week);
  return weeks;
}

function weekValue(
  sum: number | null,
  known: number,
  elapsed: number,
): WeekValue {
  return { value: known > 0 ? sum : null, known, elapsed };
}

export function buildWeeklyProgress({
  rows,
  baseline,
  enrolledOn = null,
  today,
}: {
  rows: ProgressWeekRow[];
  baseline: ProgressBaseline | null;
  enrolledOn?: string | null;
  today: string;
}): WeeklyProgress {
  const start = programStart(baseline, enrolledOn, rows);
  const lookup = new Map(rows.map((row) => [row.week_start, row]));
  const current = weekStart(today);
  const weeks: ProgressWeek[] =
    start === null || start > today
      ? []
      : programWeeks(start, today).map((week) => {
          const row = lookup.get(week);
          const end = weekBounds(week).end;
          const status: WeekStatus =
            week === current
              ? "current"
              : start > week
                ? "program_start"
                : "complete";
          const elapsed = week === current ? daysBetween(week, today) + 1 : 7;
          return {
            week,
            end,
            status,
            steps: weekValue(
              row?.average_daily_steps ?? null,
              row?.step_days ?? 0,
              elapsed,
            ),
            strength: weekValue(
              row?.strength_sessions ?? null,
              row?.strength_days ?? 0,
              elapsed,
            ),
            aerobic: weekValue(
              row?.cardio_sessions ?? null,
              row?.cardio_days ?? 0,
              elapsed,
            ),
          };
        });
  return {
    today,
    start,
    baseline,
    weeks,
    summaries: {
      steps: summarise("steps", weeks, baseline),
      strength: summarise("strength", weeks, baseline),
      aerobic: summarise("aerobic", weeks, baseline),
    },
  };
}

/**
 * A completed week qualifies for the summary when it has a valid observation:
 * steps — at least one reported day (the existing recorded-day mean, including
 * explicit zero); workouts — a known yes/no answer for all 7 days, the same
 * conservative rule as `activity_window`, so an unreported day is never
 * treated as "no workout".
 */
export function qualifies(week: ProgressWeek, key: MetricKey): boolean {
  if (week.status !== "complete") return false;
  const value = week[key];
  if (value.value === null) return false;
  return key === "steps" ? value.known > 0 : value.known >= 7;
}

export function baselineValue(
  baseline: ProgressBaseline | null,
  key: MetricKey,
): number | null {
  if (!baseline) return null;
  return key === "steps"
    ? baseline.baseline_average_daily_steps
    : key === "strength"
      ? baseline.baseline_strength_sessions_per_week
      : baseline.baseline_cardio_sessions_per_week;
}

export function compare(
  key: MetricKey,
  baseline: number | null,
  current: number | null,
): MetricSummary["change"] {
  if (baseline === null || current === null) return null;
  const absolute = current - baseline;
  const percentage =
    key === "steps" && baseline !== 0 ? (absolute * 100) / baseline : null;
  const stable =
    key === "steps"
      ? percentage === null
        ? Math.abs(absolute) < STEPS_STABLE_ABSOLUTE
        : Math.abs(percentage) < STEPS_STABLE_PERCENT
      : Math.abs(absolute) < WORKOUTS_STABLE;
  return {
    absolute,
    percentage,
    direction: stable ? "stable" : absolute > 0 ? "up" : "down",
  };
}

/** Mean of the latest SUMMARY_WEEKS qualifying weekly values (equal weight). */
export function summarise(
  key: MetricKey,
  weeks: ProgressWeek[],
  baseline: ProgressBaseline | null,
): MetricSummary {
  const used = weeks
    .filter((week) => qualifies(week, key))
    .slice(-SUMMARY_WEEKS);
  const current = used.length
    ? used.reduce((sum, week) => sum + week[key].value!, 0) / used.length
    : null;
  const base = baselineValue(baseline, key);
  return {
    key,
    baseline: base,
    current,
    weeksUsed: used.length,
    coverage:
      key === "steps" && used.length
        ? {
            known: used.reduce((sum, week) => sum + week.steps.known, 0),
            days: used.length * 7,
          }
        : null,
    change: compare(key, base, current),
  };
}

// ---- Presentation helpers (shared by every role) ----

export const metricLabels: Record<
  MetricKey,
  { title: string; unit: string; chart: string }
> = {
  steps: {
    title: "צעדים ביום",
    unit: "צעדים ביום בממוצע",
    chart: "ממוצע צעדים יומי בכל שבוע",
  },
  strength: {
    title: "אימוני כוח",
    unit: "אימונים בשבוע",
    chart: "אימוני כוח בכל שבוע",
  },
  aerobic: {
    title: "אימונים אירוביים",
    unit: "אימונים בשבוע",
    chart: "אימונים אירוביים בכל שבוע",
  },
};

export function formatValue(key: MetricKey, value: number): string {
  return new Intl.NumberFormat(APP_LOCALE, {
    maximumFractionDigits: key === "steps" ? 0 : 1,
  }).format(value);
}

const workoutsText = (value: number) => {
  const rounded = Math.round(value * 10) / 10;
  return rounded === 1
    ? "אימון אחד"
    : `${formatValue("strength", rounded)} אימונים`;
};

/** Short, non-judgmental sentence such as "שיפור של 31%". */
export function changeText(summary: MetricSummary): string | null {
  const change = summary.change;
  if (!change) return null;
  if (change.direction === "stable") return "בערך כמו בתחילת התוכנית";
  if (summary.key === "steps") {
    if (change.percentage !== null)
      return `${change.direction === "up" ? "שיפור" : "ירידה"} של ${Math.round(Math.abs(change.percentage))}%`;
    return `${change.direction === "up" ? "עוד" : "פחות"} ${formatValue("steps", Math.abs(change.absolute))} צעדים ביום`;
  }
  return change.direction === "up"
    ? `עוד ${workoutsText(Math.abs(change.absolute))} בשבוע`
    : `${workoutsText(Math.abs(change.absolute))} פחות בשבוע`;
}

/** How the "current" value was calculated, in plain words. */
export function basisText(summary: MetricSummary): string {
  if (summary.weeksUsed === 0)
    return summary.key === "steps"
      ? "עדיין אין שבוע מלא עם דיווח צעדים."
      : "עדיין אין שבוע מלא שבו דווח על כל 7 הימים.";
  const weeks =
    summary.weeksUsed === SUMMARY_WEEKS
      ? `ממוצע ${SUMMARY_WEEKS} השבועות המלאים האחרונים`
      : summary.weeksUsed === 1
        ? "לפי שבוע מלא אחד בלבד"
        : `ממוצע של ${summary.weeksUsed} שבועות מלאים בלבד`;
  return summary.coverage
    ? `${weeks} (דווחו ${summary.coverage.known} מתוך ${summary.coverage.days} ימים).`
    : `${weeks}.`;
}

/** Locale-aware period such as "6 בספט׳ – 17 באוק׳ 2026". */
export function formatPeriod(start: string, end: string) {
  return new Intl.DateTimeFormat(APP_LOCALE, {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).formatRange(new Date(`${start}T12:00:00Z`), new Date(`${end}T12:00:00Z`));
}

export function weekLabel(week: string) {
  const start = new Date(`${week}T12:00:00Z`);
  const end = new Date(`${addDays(week, 6)}T12:00:00Z`);
  const dm = (d: Date) => `${d.getUTCDate()}.${d.getUTCMonth() + 1}`;
  return { start: dm(start), end: dm(end) };
}
