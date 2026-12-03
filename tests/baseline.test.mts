import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import "./tsx-loader.mts";
import { createElement } from "react";
import { renderWithRouter as render } from "./calendar-renderer.mts";
import {
  baselineInputSchema,
  baselineRequired,
  baselineRequiredMessage,
} from "../src/lib/activity/model.ts";
import { buildWeeklyProgress } from "../src/lib/progress/model.ts";
import { statusFor, type StatusRow } from "../src/lib/weekly/model.ts";

const { BaselineForm } =
  await import("../src/components/activity/baseline-form.tsx");
const { TraineeWeekCard, DailyTraineeCard } =
  await import("../src/components/coach/weekly-dashboard.tsx");
const { WeeklyProgressView } =
  await import("../src/components/progress/weekly-progress.tsx");

const trainee = "b8000000-0000-4000-8000-000000000004";

test("onboarding form: titled 'הגדרת נתוני בסיס', explains, three required numeric fields", () => {
  const html = render(
    createElement(BaselineForm, {
      traineeId: trainee,
      traineeName: "נועה",
      defaultStart: "2026-10-04",
    }),
  );
  assert.match(html, /הגדרת נתוני בסיס/);
  assert.match(
    html,
    /יש להזין את רמת הפעילות של המתאמן לפני שהצטרף לתוכנית\. נתונים אלה ישמשו להשוואת ההתקדמות לאורך התוכנית\./,
  );
  for (const [name, label] of [
    ["manualSteps", "ממוצע צעדים ביום לפני תחילת התוכנית"],
    ["strength", "מספר אימוני כוח בשבוע לפני תחילת התוכנית"],
    ["cardio", "מספר אימונים אירוביים בשבוע לפני תחילת התוכנית"],
  ] as const) {
    assert.match(html, new RegExp(label));
    const input = html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))![0];
    assert.match(input, /type="number"/);
    assert.match(input, /required/);
    assert.match(input, /min="0"/);
    // No defaults: an empty field is missing information, never zero.
    assert.doesNotMatch(input, /value=/);
  }
  assert.match(
    html,
    /name="programStart"[^>]*value="2026-10-04"|value="2026-10-04"[^>]*name="programStart"/,
  );
  assert.doesNotMatch(html, /מאמן/);
});

test("baseline schema: all three required, zero valid, negative/invalid/out-of-range rejected", () => {
  const ok = {
    traineeId: trainee,
    programStart: "2026-10-04",
    programEnd: "2026-12-31",
    manualSteps: 4300,
    strength: 0,
    cardio: 1,
  };
  assert.ok(baselineInputSchema.safeParse(ok).success);
  assert.ok(
    baselineInputSchema.safeParse({ ...ok, manualSteps: 0, cardio: 0 }).success,
  );
  assert.ok(
    baselineInputSchema.safeParse({ ...ok, strength: 1.5 }).success,
    "weekly averages may be fractional",
  );
  for (const bad of [
    { manualSteps: undefined },
    { strength: undefined },
    { cardio: undefined },
    { manualSteps: null },
    { manualSteps: -1 },
    { strength: -0.5 },
    { cardio: 7.5 },
    { manualSteps: Number.NaN },
    { manualSteps: "4300" },
  ])
    assert.equal(
      baselineInputSchema.safeParse({ ...ok, ...bad }).success,
      false,
      JSON.stringify(bad),
    );
});

test("a manual baseline may start in the future (20261203000100)", () => {
  assert.ok(
    baselineInputSchema.safeParse({
      traineeId: trainee,
      programStart: "2099-12-06",
      programEnd: "2100-03-07",
      manualSteps: 4023,
      strength: 0,
      cardio: 0,
    }).success,
  );
  // No start-date cap in the form or the server action.
  const html = render(
    createElement(BaselineForm, {
      traineeId: trainee,
      defaultStart: "2099-12-06",
    }),
  );
  assert.doesNotMatch(
    html.match(/<input[^>]*name="programStart"[^>]*>/)![0],
    /max=/,
  );
  assert.doesNotMatch(
    readFileSync("src/app/activity/actions.ts", "utf8"),
    /programStart >/,
  );
  assert.match(
    readFileSync(
      "supabase/migrations/20261203000100_baseline_future_start.sql",
      "utf8",
    ),
    /if new\.steps_source = 'historical' then\s+if new\.baseline_period_end > public\.business_date\(\)/,
  );
});

test("database refusal PT428 maps to an explicit Hebrew message", () => {
  assert.equal(baselineRequired({ code: "PT428" }), true);
  assert.equal(baselineRequired({ code: "PT409" }), false);
  assert.equal(baselineRequired(null), false);
  assert.match(baselineRequiredMessage, /נתוני הבסיס/);
  // Every student-companion write action handles it.
  for (const file of [
    "src/app/pilot/actions.ts",
    "src/app/weekly/actions.ts",
    "src/app/coaching/actions.ts",
    "src/app/coach/actions.ts",
  ])
    assert.match(readFileSync(file, "utf8"), /baselineRequired\(/, file);
});

const row = (id: string): StatusRow => ({
  trainee_id: id,
  trainee_name: "דניאל",
  coach_id: null,
  coach_name: null,
  starts_on: "2026-10-04",
  ends_on: null,
  days: [],
  step_target: null,
  conversation: null,
  finalization: null,
});

test("dashboard: only the trainee without a baseline is routed to onboarding", () => {
  const status = statusFor(row(trainee), "2026-10-11", "2026-10-21");
  const missing = render(
    createElement(TraineeWeekCard, {
      row: row(trainee),
      status,
      week: "2026-10-11",
      baselineMissing: true,
    }),
  );
  assert.match(missing, /נדרשת הגדרת נתוני בסיס/);
  assert.match(missing, new RegExp(`href="/coach/trainees/${trainee}"`));
  assert.match(missing, />הגדרת נתוני בסיס</);
  const other = "b8000000-0000-4000-8000-000000000005";
  const ready = render(
    createElement(TraineeWeekCard, {
      row: row(other),
      status,
      week: "2026-10-11",
    }),
  );
  assert.doesNotMatch(ready, /נתוני בסיס/);
  assert.match(
    ready,
    new RegExp(`/coach/trainees/${other}\\?reportWeek=2026-10-11`),
  );
  const daily = render(
    createElement(DailyTraineeCard, {
      trainee: {
        trainee_id: trainee,
        full_name: "דניאל",
        today_steps: null,
        today_target: null,
        last_reported_date: null,
      },
      today: "2026-10-21",
      baselineMissing: true,
    }),
  );
  assert.match(daily, /הגדרת נתוני בסיס/);
});

test("progress: one chart with a metric switch; each metric uses its own stored baseline", () => {
  const progress = buildWeeklyProgress({
    rows: [
      {
        week_start: "2026-10-04",
        average_daily_steps: 5000,
        step_days: 7,
        strength_days: 7,
        cardio_days: 7,
        strength_sessions: 2,
        cardio_sessions: 3,
      },
    ],
    baseline: {
      baseline_average_daily_steps: 4300,
      baseline_strength_sessions_per_week: 0,
      baseline_cardio_sessions_per_week: 1,
      program_start: "2026-10-04",
      program_end: "2026-12-31",
    },
    today: "2026-10-12",
  });
  const html = render(
    createElement(WeeklyProgressView, {
      progress,
      audience: "staff",
      title: "התקדמות שבועית",
    }),
  );
  assert.equal(html.match(/<figure/g)?.length, 1);
  assert.match(html, /aria-pressed="true"[^>]*>צעדים ביום</);
  assert.match(html, /aria-pressed="false"[^>]*>אימוני כוח</);
  assert.match(html, /aria-pressed="false"[^>]*>אימונים אירוביים</);
  // Default chart: steps, dashed line at the steps baseline.
  assert.match(html, /הקו המקווקו מראה את תחילת התוכנית: <span[^>]*>4,300</);
  // Cards compare all three to the same stored baseline (0 strength → absolute change).
  assert.match(html, /עוד 2 אימונים בשבוע/);
  assert.match(html, /עוד 2 אימונים בשבוע|עוד 2/);
});

test("no 7/30-day selector or range parameter remains in admin code", () => {
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(p);
      else if (/\.(tsx?)$/.test(e.name)) {
        const s = readFileSync(p, "utf8");
        if (
          /RangeControls|AnalyticsRange|p_range_days|ימים אחרונים|range=|\[7, 30\]/.test(
            s,
          )
        )
          offenders.push(p);
      }
    }
  };
  for (const dir of ["src/app/admin", "src/components/admin", "src/lib/admin"])
    walk(dir);
  assert.deepEqual(offenders, []);
});
