import test from "node:test";
import assert from "node:assert/strict";
import "./tsx-loader.mts";
import { createElement } from "react";
import { renderWithRouter as render } from "./calendar-renderer.mts";
import {
  buildWeeklyProgress,
  changeText,
  basisText,
  compare,
  programWeeks,
  qualifies,
  type ProgressBaseline,
  type ProgressWeekRow,
} from "../src/lib/progress/model.ts";
import { businessDate, weekStart } from "../src/lib/steps/model.ts";
import { adminWeekQuery } from "../src/lib/admin/model.ts";
import { roleLabels, roleLabelsPlural } from "../src/types/domain.ts";

const { WeeklyProgressView } =
  await import("../src/components/progress/weekly-progress.tsx");
const { WeeklyBarChart } =
  await import("../src/components/progress/weekly-bar-chart.tsx");
const { AnalyticsMetrics } =
  await import("../src/components/admin/analytics-metrics.tsx");
const { AnalyticsPagination, AnalyticsSearch, weekHref } =
  await import("../src/components/admin/analytics-controls.tsx");

const row = (
  week_start: string,
  steps: number,
  days: number,
  strength: number | null = null,
  known = strength === null ? 0 : 7,
  cardio: number | null = strength,
): ProgressWeekRow => ({
  week_start,
  average_daily_steps: steps,
  step_days: days,
  strength_days: known,
  cardio_days: cardio === null ? 0 : known,
  strength_sessions: strength,
  cardio_sessions: cardio,
});
const baseline = (
  steps: number,
  strength = 1,
  cardio = 1,
  program_start = "2026-09-06",
): ProgressBaseline => ({
  baseline_average_daily_steps: steps,
  baseline_strength_sessions_per_week: strength,
  baseline_cardio_sessions_per_week: cardio,
  program_start,
  program_end: "2026-12-31",
});

// ---- Calendar weeks ----

test("weeks run Sunday through Saturday", () => {
  assert.equal(weekStart("2026-10-17"), "2026-10-11"); // Saturday
  assert.equal(weekStart("2026-10-18"), "2026-10-18"); // Sunday
  assert.equal(weekStart("2026-10-21"), "2026-10-18"); // Wednesday
});

test("week boundaries cross months and years without gaps", () => {
  assert.equal(weekStart("2026-11-01"), "2026-11-01");
  assert.equal(weekStart("2026-10-31"), "2026-10-25");
  assert.equal(weekStart("2027-01-01"), "2026-12-27");
  assert.deepEqual(programWeeks("2026-12-20", "2027-01-05"), [
    "2026-12-20",
    "2026-12-27",
    "2027-01-03",
  ]);
});

test("Israel DST transitions do not move the Saturday/Sunday boundary", () => {
  // Autumn 2026: clocks go back on Sunday Oct 25 at 02:00 (UTC+3 → UTC+2).
  assert.equal(businessDate(new Date("2026-10-24T20:59:00Z")), "2026-10-24");
  assert.equal(businessDate(new Date("2026-10-24T21:00:00Z")), "2026-10-25");
  assert.equal(
    weekStart(businessDate(new Date("2026-10-24T20:59:00Z"))),
    "2026-10-18",
  );
  assert.equal(
    weekStart(businessDate(new Date("2026-10-24T21:00:00Z"))),
    "2026-10-25",
  );
  // First Saturday night on winter time (UTC+2).
  assert.equal(businessDate(new Date("2026-10-31T21:59:00Z")), "2026-10-31");
  assert.equal(businessDate(new Date("2026-10-31T22:00:00Z")), "2026-11-01");
  // Spring 2026: clocks go forward on Friday Mar 27 (UTC+2 → UTC+3).
  assert.equal(businessDate(new Date("2026-03-28T20:59:00Z")), "2026-03-28");
  assert.equal(businessDate(new Date("2026-03-28T21:00:00Z")), "2026-03-29");
  assert.equal(weekStart("2026-03-29"), "2026-03-29");
  // A week spanning the change is still seven calendar days.
  const p = buildWeeklyProgress({
    rows: [row("2026-10-25", 5000, 7)],
    baseline: baseline(5000, 1, 1, "2026-10-18"),
    today: "2026-11-02",
  });
  assert.deepEqual(
    p.weeks.map((w) => [w.week, w.end, w.status]),
    [
      ["2026-10-18", "2026-10-24", "complete"],
      ["2026-10-25", "2026-10-31", "complete"],
      ["2026-11-01", "2026-11-07", "current"],
    ],
  );
});

// ---- Weekly values ----

test("a week without reports is missing, never zero; explicit zero is a value", () => {
  const p = buildWeeklyProgress({
    rows: [row("2026-09-06", 0, 7, 0), row("2026-09-20", 4000, 3)],
    baseline: baseline(3000),
    today: "2026-09-30",
  });
  const [zero, missing, partial] = p.weeks;
  assert.equal(zero!.steps.value, 0);
  assert.equal(zero!.strength.value, 0);
  assert.ok(qualifies(zero!, "steps") && qualifies(zero!, "strength"));
  assert.equal(missing!.steps.value, null);
  assert.equal(missing!.strength.value, null);
  assert.ok(!qualifies(missing!, "steps"));
  assert.equal(partial!.steps.value, 4000);
  assert.equal(partial!.steps.known, 3);
  // Unknown workout answers are not "no workout".
  assert.equal(partial!.strength.value, null);
});

test("current week is partial with elapsed days and excluded from summaries", () => {
  const p = buildWeeklyProgress({
    rows: [
      row("2026-09-06", 4000, 7, 1),
      row("2026-09-13", 5000, 7, 2),
      row("2026-09-20", 6000, 7, 3),
      row("2026-09-27", 9000, 3, 3, 3),
    ],
    baseline: baseline(4000),
    today: "2026-09-29", // Tuesday
  });
  const current = p.weeks.at(-1)!;
  assert.equal(current.status, "current");
  assert.equal(current.steps.elapsed, 3);
  assert.equal(p.summaries.steps.current, 5000);
  assert.equal(p.summaries.steps.weeksUsed, 3);
  assert.equal(p.summaries.strength.current, 2);
});

test("current value averages the latest three qualifying completed weeks", () => {
  const p = buildWeeklyProgress({
    rows: [
      row("2026-09-06", 1000, 7, 0),
      row("2026-09-13", 5000, 7, 1),
      row("2026-09-20", 5617, 7, 2),
      // Missing week 2026-09-27 is skipped, not averaged as zero.
      row("2026-10-04", 6234, 7, 1, 6), // workouts unknown on one day
    ],
    baseline: baseline(4300, 1, 2),
    today: "2026-10-12",
  });
  assert.equal(p.summaries.steps.current, (5000 + 5617 + 6234) / 3);
  assert.deepEqual(p.summaries.steps.coverage, { known: 21, days: 21 });
  // Strength skips the incompletely observed week and uses the latest three.
  assert.equal(p.summaries.strength.current, (0 + 1 + 2) / 3);
  assert.equal(p.summaries.strength.weeksUsed, 3);
});

test("fewer than three qualifying weeks are used and stated", () => {
  const p = buildWeeklyProgress({
    rows: [row("2026-09-06", 5000, 4, 1), row("2026-09-13", 7000, 7, 3)],
    baseline: baseline(4000),
    today: "2026-09-21",
  });
  assert.equal(p.summaries.steps.weeksUsed, 2);
  assert.equal(p.summaries.steps.current, 6000);
  assert.match(basisText(p.summaries.steps), /ממוצע של 2 שבועות מלאים בלבד/);
  assert.match(basisText(p.summaries.steps), /דווחו 11 מתוך 14 ימים/);
  const one = buildWeeklyProgress({
    rows: [row("2026-09-06", 5000, 7, 1)],
    baseline: baseline(4000),
    today: "2026-09-14",
  });
  assert.match(basisText(one.summaries.strength), /שבוע מלא אחד בלבד/);
  const none = buildWeeklyProgress({
    rows: [row("2026-09-06", 5000, 2)],
    baseline: baseline(4000),
    today: "2026-09-08",
  });
  assert.equal(none.summaries.steps.current, null);
  assert.equal(none.summaries.steps.change, null);
});

test("mid-week program start is charted but not summarised; pre-program weeks are excluded", () => {
  const p = buildWeeklyProgress({
    rows: [
      row("2026-08-30", 3000, 7, 0), // baseline period
      row("2026-09-06", 4000, 7, 1),
      row("2026-09-13", 5000, 7, 1),
    ],
    baseline: baseline(3000, 0, 0, "2026-09-09"),
    today: "2026-09-21",
  });
  assert.deepEqual(
    p.weeks.map((w) => w.status),
    ["program_start", "complete", "current"],
  );
  assert.equal(p.summaries.steps.current, 5000);
  assert.equal(p.summaries.steps.weeksUsed, 1);
});

test("start falls back to enrolment, then first report; never invented", () => {
  const rows = [row("2026-09-13", 5000, 7)];
  assert.equal(
    buildWeeklyProgress({
      rows,
      baseline: null,
      enrolledOn: "2026-09-06",
      today: "2026-09-21",
    }).weeks[0]!.week,
    "2026-09-06",
  );
  assert.equal(
    buildWeeklyProgress({ rows, baseline: null, today: "2026-09-21" }).weeks[0]!
      .week,
    "2026-09-13",
  );
  const empty = buildWeeklyProgress({
    rows: [],
    baseline: null,
    today: "2026-09-21",
  });
  assert.equal(empty.start, null);
  assert.equal(empty.weeks.length, 0);
  const future = buildWeeklyProgress({
    rows: [],
    baseline: baseline(1, 1, 1, "2026-10-01"),
    today: "2026-09-21",
  });
  assert.equal(future.weeks.length, 0);
});

test("history is not limited to 7 or 30 days", () => {
  const rows = Array.from({ length: 60 }, (_, i) => {
    const d = new Date(Date.UTC(2025, 8, 7 + i * 7));
    return row(d.toISOString().slice(0, 10), 1000 + i, 7, 1);
  });
  const p = buildWeeklyProgress({
    rows,
    baseline: baseline(1000, 1, 1, "2025-09-07"),
    today: "2026-11-02",
  });
  assert.ok(p.weeks.length >= 60);
  assert.equal(p.weeks[0]!.steps.value, 1000);
});

test("edited or retrospective reports change only their activity week", () => {
  const before = [
    row("2026-09-06", 5000, 6, 1, 6),
    row("2026-09-13", 6000, 7, 1),
  ];
  // A day of week 09-06 entered/edited later: the view regroups by activity date.
  const after = [
    row("2026-09-06", 5200, 7, 2, 7),
    row("2026-09-13", 6000, 7, 1),
  ];
  const a = buildWeeklyProgress({
    rows: before,
    baseline: baseline(5000),
    today: "2026-09-21",
  });
  const b = buildWeeklyProgress({
    rows: after,
    baseline: baseline(5000),
    today: "2026-09-21",
  });
  assert.equal(b.weeks[0]!.steps.value, 5200);
  assert.deepEqual(a.weeks[1], b.weeks[1]);
  assert.equal(a.summaries.strength.weeksUsed, 1);
  assert.equal(b.summaries.strength.weeksUsed, 2);
});

// ---- Baseline comparison ----

test("steps change is a percentage only when the baseline is non-zero", () => {
  const up = compare("steps", 4300, 5617)!;
  assert.equal(Math.round(up.percentage!), 31);
  assert.equal(up.direction, "up");
  const zero = compare("steps", 0, 1200)!;
  assert.equal(zero.percentage, null);
  assert.equal(zero.absolute, 1200);
  assert.equal(compare("steps", null, 1200), null);
  assert.equal(compare("steps", 4000, null), null);
  assert.equal(compare("steps", 4000, 4100)!.direction, "stable");
  assert.equal(compare("strength", 0, 2)!.percentage, null);
  assert.equal(compare("strength", 2, 2.1)!.direction, "stable");
});

test("change sentences are short and neutral", () => {
  const p = buildWeeklyProgress({
    rows: [row("2026-09-06", 5617, 7, 3, 7, 0)],
    baseline: baseline(4300, 1, 1),
    today: "2026-09-14",
  });
  assert.equal(changeText(p.summaries.steps), "שיפור של 31%");
  assert.equal(changeText(p.summaries.strength), "עוד 2 אימונים בשבוע");
  assert.equal(changeText(p.summaries.aerobic), "אימון אחד פחות בשבוע");
  const zero = buildWeeklyProgress({
    rows: [row("2026-09-06", 1500, 7)],
    baseline: baseline(0),
    today: "2026-09-14",
  });
  assert.equal(changeText(zero.summaries.steps), "עוד 1,500 צעדים ביום");
  assert.equal(
    changeText(
      buildWeeklyProgress({
        rows: [row("2026-09-06", 1500, 7)],
        baseline: null,
        today: "2026-09-14",
      }).summaries.steps,
    ),
    null,
  );
});

// ---- Rendering ----

const fixture = () =>
  buildWeeklyProgress({
    rows: [
      row("2026-09-06", 4000, 7, 1),
      row("2026-09-13", 5000, 5, 2, 5),
      row("2026-09-27", 5617, 7, 2),
      row("2026-10-04", 6000, 7, 3),
      row("2026-10-11", 6200, 7, 2),
      row("2026-10-18", 3000, 3, 1, 3),
    ],
    baseline: baseline(4300),
    today: "2026-10-21",
  });

test("trainee view: title, cards, values, missing weeks, partial week, RTL text", () => {
  const html = render(
    createElement(WeeklyProgressView, {
      progress: fixture(),
      audience: "trainee",
      title: "ההתקדמות שלי",
    }),
  );
  assert.match(html, /ההתקדמות שלי/);
  assert.match(html, /בתחילת התוכנית/);
  assert.match(html, /4,300/);
  assert.match(html, /כיום/);
  assert.match(html, /5,939/); // (5617+6000+6200)/3 rounded
  assert.match(html, /שיפור של 38%/);
  assert.match(html, /אין<br\/>דיווח/);
  assert.match(html, /השבוע \(עדיין לא הסתיים\)/);
  assert.match(html, /progress-bar-partial/);
  assert.match(html, /הקו המקווקו מראה את תחילת התוכנית/);
  assert.match(html, /<table class="sr-only">/);
  assert.match(html, /שבועות קודמים/);
  // Only steps are charted; workouts are summarised in the cards.
  assert.equal(html.match(/<figure/g)?.length, 1);
  assert.match(html, /ממוצע צעדים יומי בכל שבוע/);
  assert.doesNotMatch(html, /אימוני כוח בכל שבוע|אימונים אירוביים בכל שבוע/);
  assert.match(html, /אימוני כוח<\/h3>/);
  assert.doesNotMatch(html, /איך מחושב/); // staff-only detail
  // The six most recent weeks are visible by default (seven weeks exist).
  assert.doesNotMatch(html, /font-medium">6\.9<\/div>/);
  assert.match(html, /font-medium">18\.10<\/div>/);
});

test("staff view shares the same numbers and adds the calculation notes", () => {
  const progress = fixture();
  const staff = render(
    createElement(WeeklyProgressView, {
      progress,
      audience: "staff",
      title: "התקדמות שבועית",
    }),
  );
  const trainee = render(
    createElement(WeeklyProgressView, {
      progress,
      audience: "trainee",
      title: "ההתקדמות שלי",
    }),
  );
  assert.match(staff, /איך מחושב/);
  const values = (html: string) =>
    [...html.matchAll(/<dd class="num text-3xl[^"]*">([^<]+)</g)].map(
      (m) => m[1],
    );
  assert.deepEqual(values(staff), values(trainee));
  assert.equal(values(staff).length, 3);
});

test("no baseline shows an unavailable message instead of a value", () => {
  const html = render(
    createElement(WeeklyProgressView, {
      progress: buildWeeklyProgress({
        rows: [row("2026-09-06", 5000, 7)],
        baseline: null,
        today: "2026-09-14",
      }),
      audience: "trainee",
      title: "ההתקדמות שלי",
    }),
  );
  assert.match(html, /נתוני הבסיס עדיין לא הוזנו/);
  assert.doesNotMatch(html, /שיפור|ירידה/);
  assert.doesNotMatch(html, /border-dashed border-foreground/);
});

test("no reports shows an empty state, not zero bars", () => {
  const html = render(
    createElement(WeeklyProgressView, {
      progress: buildWeeklyProgress({
        rows: [],
        baseline: null,
        today: "2026-09-14",
      }),
      audience: "trainee",
      title: "ההתקדמות שלי",
    }),
  );
  assert.match(html, /עדיין אין שבועות להצגה/);
  assert.match(html, /אין עדיין מספיק נתונים/);
});

test("bar chart: coverage shown for partial weeks, baseline line positioned", () => {
  const p = fixture();
  const html = render(
    createElement(WeeklyBarChart, {
      metric: "steps",
      weeks: p.weeks,
      baseline: 4300,
      max: 10000,
    }),
  );
  assert.match(html, /bottom:43%/);
  assert.match(html, /5\/7 ימים/);
  assert.match(html, /דווחו 5 מתוך 7 ימים/);
});

// ---- Admin weekly navigation and KPIs ----

test("admin week query defaults to the latest completed week, allows the current week", () => {
  const today = "2026-10-21";
  assert.equal(adminWeekQuery({}, today).week, "2026-10-11");
  assert.equal(
    adminWeekQuery({ week: "2026-10-18" }, today).week,
    "2026-10-18",
  );
  assert.equal(
    adminWeekQuery({ week: "2026-10-14" }, today).week,
    "2026-10-11",
  );
  assert.equal(
    adminWeekQuery({ week: "2025-01-07" }, today).week,
    "2025-01-05",
  );
  assert.equal(
    adminWeekQuery({ week: "2026-10-25" }, today).week,
    "2026-10-11",
  );
  assert.equal(adminWeekQuery({ week: "bad" }, today).week, "2026-10-11");
  assert.equal(
    adminWeekQuery({ range: "30" } as never, today).week,
    "2026-10-11",
  );
});

test("admin controls carry the selected week instead of a 7/30 range", () => {
  assert.equal(
    weekHref("/admin", "2026-10-11", 2, "דנה"),
    "/admin?week=2026-10-11&page=2&q=%D7%93%D7%A0%D7%94",
  );
  const search = render(
    createElement(AnalyticsSearch, {
      path: "/admin",
      week: "2026-10-11",
      search: "",
      label: "חיפוש",
    }),
  );
  assert.match(search, /name="week" value="2026-10-11"/);
  assert.doesNotMatch(search, /name="range"/);
  const pages = render(
    createElement(AnalyticsPagination, {
      path: "/admin",
      week: "2026-10-11",
      search: "",
      page: 1,
      total: 30,
    }),
  );
  assert.match(pages, /week=2026-10-11&amp;page=2/);
  assert.doesNotMatch(pages, /range=/);
});

test("admin keeps all six KPIs with explicit period meaning", () => {
  const html = render(
    createElement(AnalyticsMetrics, {
      metrics: {
        trainee_count: 4,
        coach_count: 2,
        active_trainee_count: 3,
        reported_days: 18,
        expected_days: 24,
        eligible_reported_days: 18,
        target_reached_days: 9,
        reporting_rate: 75,
        target_attainment_rate: 50,
        average_completion: 88.4,
      },
      system: true,
      weekly: true,
    }),
  );
  for (const label of [
    "מתאמנים",
    "סטודנטים מלווים",
    "מתאמנים פעילים",
    "אחוז דיווח",
    "אחוז עמידה ביעד",
    "ממוצע השלמת יעד",
  ])
    assert.match(html, new RegExp(`<dt[^>]*>${label}</dt>`));
  assert.match(html, /סה״כ כיום \(לא לפי השבוע\)/);
  assert.match(html, /דיווחו לפחות יום אחד בשבוע/);
  assert.match(html, /18 מתוך 24 ימים צפויים/);
  assert.match(html, /9 מתוך 18 ימים שדווחו עם יעד/);
  assert.doesNotMatch(html, /מאמן/);
});

test("role display names", () => {
  assert.deepEqual(roleLabels, {
    admin: "מנהל",
    coach: "סטודנט מלווה",
    trainee: "מתאמן",
  });
  assert.equal(roleLabelsPlural.coach, "סטודנטים מלווים");
});

test("no user-facing 'מאמן' terminology remains in the application", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (
        /\.(tsx?|mts)$/.test(entry.name) &&
        /מאמנ|מאמן/.test(readFileSync(path, "utf8"))
      )
        offenders.push(path);
    }
  };
  walk("src");
  assert.deepEqual(offenders, []);
});
