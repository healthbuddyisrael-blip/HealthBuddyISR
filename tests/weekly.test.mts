import test from "node:test";
import assert from "node:assert/strict";
import "./tsx-loader.mts";
import { createElement as h } from "react";
import { renderWithRouter as render } from "./calendar-renderer.mts";
import {
  checkinReportingWeek,
  cohortSummary,
  defaultReportWeek,
  conversationInputSchema,
  dayRef,
  dayStatuses,
  defaultAssignments,
  formatWeekRange,
  matchesFilter,
  missingEvidenceMessage,
  nextAction,
  planIssues,
  previousReportingWeek,
  resolvedBy,
  statusFor,
  weekDates,
  weekParam,
  weeklyStatus,
  type DayFact,
  type Resolution,
  type StatusRow,
} from "../src/lib/weekly/model.ts";
import { weeklyWorkflowCompatible } from "../src/lib/pilot/compatibility.ts";
import { businessDate } from "../src/lib/steps/model.ts";
import type { DailyReport } from "../src/lib/pilot/daily.ts";

const { WeeklyReport } =
  await import("../src/components/weekly/weekly-report.tsx");
const { TraineeWeekCard } =
  await import("../src/components/coach/weekly-dashboard.tsx");
const { WeeklyTable, OversightSummary } =
  await import("../src/components/admin/weekly-oversight.tsx");

const id = "c0000000-0000-4000-8000-000000000004";
const week = "2026-10-11"; // Sunday 11 – Saturday 17 October
const today = "2026-10-18"; // the following Sunday
const fact = (date: string, evidence = true, steps = 5000): DayFact => ({
  date,
  steps,
  evidence,
  strength: true,
  aerobic: false,
  updated_at: `${date}T10:00:00Z`,
});
const base = {
  week,
  today,
  startsOn: "2026-10-04",
  endsOn: null,
  conversation: null,
  finalization: null,
};
const held = {
  status: "held" as const,
  call_completed: true,
  medical_issue: false,
  updated_at: "2026-10-18T09:00:00Z",
};

test("Sunday workflow addresses the previous Sunday–Saturday week in Jerusalem", () => {
  assert.equal(previousReportingWeek("2026-10-18"), "2026-10-11");
  assert.equal(previousReportingWeek("2026-10-24"), "2026-10-11");
  assert.equal(weekParam(undefined, "2026-10-18"), "2026-10-11");
  assert.equal(weekParam("2026-10-14", "2026-10-18"), "2026-10-11");
  assert.equal(weekParam("2026-10-25", "2026-10-18"), "2026-10-11");
  // 21:30 UTC on Saturday is already Sunday in Jerusalem (no UTC shift).
  assert.equal(businessDate(new Date("2026-10-17T21:30:00Z")), "2026-10-18");
  // Israel leaves DST on 25 Oct 2026; week dates stay calendar dates.
  assert.deepEqual(weekDates("2026-10-25"), [
    "2026-10-25",
    "2026-10-26",
    "2026-10-27",
    "2026-10-28",
    "2026-10-29",
    "2026-10-30",
    "2026-10-31",
  ]);
  assert.match(formatWeekRange("2026-10-25"), /25/);
  assert.match(formatWeekRange("2026-10-25"), /31/);
  assert.match(formatWeekRange("2026-12-27"), /2027/);
});

test("exact Hebrew evidence message and zero steps is a reported value", () => {
  assert.equal(missingEvidenceMessage("2026-10-13"), "חסר צילום מסך ליום ג'");
  assert.equal(dayRef("2026-10-11"), "יום א'");
  const days = dayStatuses(week, today, "2026-10-04", null, [
    fact("2026-10-11", true, 0),
    fact("2026-10-13", false, 0),
  ]);
  assert.equal(days[0]!.state, "complete");
  assert.equal(days[1]!.state, "not_reported");
  assert.equal(days[2]!.state, "missing_evidence");
});

test("weekly states: in progress, conversation, ready; screenshots never block", () => {
  const current = weeklyStatus({ ...base, week: "2026-10-18", days: [] });
  assert.equal(current.primary, "in_progress");
  assert.equal(current.canFinalize, false);
  const empty = weeklyStatus({ ...base, days: [] });
  assert.equal(empty.primary, "not_started");
  assert.equal(empty.averageSteps, null);
  assert.equal(empty.reported, 0);
  const missing = weeklyStatus({
    ...base,
    days: [
      fact("2026-10-11"),
      fact("2026-10-13", false),
      fact("2026-10-15", false),
    ],
  });
  // Missing screenshots are a warning, not a blocking issue or a state.
  assert.equal(missing.primary, "awaiting_conversation");
  assert.deepEqual(missing.issues, ["חסר תיעוד שיחה שבועית"]);
  assert.deepEqual(missing.missingEvidence, ["2026-10-13", "2026-10-15"]);
  assert.ok(missing.flags.some((f) => f.label === "חסרים 2 צילומים"));
  assert.ok(missing.attention);
  const noCall = weeklyStatus({ ...base, days: [fact("2026-10-11")] });
  assert.equal(noCall.primary, "awaiting_conversation");
  const ready = weeklyStatus({
    ...base,
    days: [fact("2026-10-11")],
    conversation: held,
  });
  assert.equal(ready.primary, "ready");
  assert.equal(ready.canFinalize, true);
  assert.deepEqual(ready.unreported.length, 6);
  assert.equal(nextAction(ready), "סגירת הדיווח");
});

test("completeness is not adherence: 3/7 closed week is never 'completed'", () => {
  const finalization = {
    revision: 1,
    finalized_at: "2026-10-18T12:00:00Z",
    finalized_by_name: "Coach",
    reported_days: 3,
    expected_days: 7,
    conversation_status: "held" as const,
  };
  const partial = weeklyStatus({
    ...base,
    days: ["2026-10-11", "2026-10-12", "2026-10-13"].map((d) => fact(d)),
    conversation: held,
    finalization,
  });
  assert.equal(partial.primary, "closed_with_gaps");
  assert.equal(partial.label, "נסגר עם חוסרים");
  assert.ok(partial.flags.some((f) => f.label === "3/7 ימים דווחו"));
  const full = weeklyStatus({
    ...base,
    days: weekDates(week).map((d) => fact(d)),
    conversation: held,
    finalization: { ...finalization, reported_days: 7 },
  });
  assert.equal(full.primary, "completed");
  assert.equal(full.label, "הושלם");
  const notHeld = weeklyStatus({
    ...base,
    days: weekDates(week).map((d) => fact(d)),
    conversation: {
      status: "not_held",
      call_completed: false,
      not_held_reason: "Away",
      updated_at: "2026-10-18T09:00:00Z",
    },
    finalization: { ...finalization, conversation_status: "not_held" },
  });
  assert.equal(notHeld.primary, "closed_with_gaps");
  assert.ok(notHeld.flags.some((f) => f.label === "שיחה לא התקיימה"));
  assert.ok(notHeld.attention);
  // Removing a screenshot after closing does not reopen the week; it only
  // shows the screenshot warning (and that the week changed after closing).
  const detached = weeklyStatus({
    ...base,
    days: [fact("2026-10-11", false)].map((d) => ({
      ...d,
      updated_at: "2026-10-18T13:00:00Z",
    })),
    conversation: held,
    finalization,
  });
  assert.equal(detached.primary, "closed_with_gaps");
  assert.equal(detached.submission, "closed");
  assert.ok(detached.flags.some((f) => f.label === "חסר צילום אחד"));
  assert.ok(detached.flags.some((f) => f.label === "עודכן אחרי הסגירה"));
  assert.ok(!detached.flags.some((f) => f.label === "נדרשת סגירה מחדש"));
  // A rule that still gates closing (documented conversation) reopens it.
  const reopened = weeklyStatus({
    ...base,
    days: [fact("2026-10-11")],
    conversation: null,
    finalization,
  });
  assert.equal(reopened.submission, "reclose_required");
  assert.ok(reopened.flags.some((f) => f.label === "נדרשת סגירה מחדש"));
  const edited = weeklyStatus({
    ...base,
    days: weekDates(week).map((d) => ({
      ...fact(d),
      updated_at: "2026-10-18T13:00:00Z",
    })),
    conversation: held,
    finalization,
  });
  assert.equal(edited.primary, "completed");
  assert.ok(edited.flags.some((f) => f.label === "עודכן אחרי הסגירה"));
});

test("medical issue is a critical flag; trainee view never sees conversation data", () => {
  const medical = weeklyStatus({
    ...base,
    days: [],
    conversation: { ...held, medical_issue: true },
  });
  assert.ok(medical.medical);
  assert.ok(medical.flags.some((f) => f.tone === "critical"));
  const trainee = weeklyStatus({
    ...base,
    days: [fact("2026-10-11")],
    conversation: null,
    conversationVisible: false,
  });
  assert.equal(trainee.medical, false);
  assert.ok(!trainee.issues.includes("חסר תיעוד שיחה שבועית"));
});

const row = (
  name: string,
  days: DayFact[],
  conversation = held as StatusRow["conversation"],
): StatusRow => ({
  trainee_id: id.replace(/4$/, String(name.length % 10)),
  trainee_name: name,
  coach_id: null,
  coach_name: "Coach",
  starts_on: "2026-10-04",
  ends_on: null,
  days,
  step_target: 8000,
  conversation,
  finalization: null,
});
test("cohort summary separates coverage, evidence, conversations and medical alerts", () => {
  const rows = [
    row(
      "A",
      weekDates(week).map((d) => fact(d)),
    ),
    row("BB", [fact("2026-10-11", false)], null),
    row("CCC", [], {
      status: "not_held",
      call_completed: false,
      not_held_reason: "Sick",
    }),
    row("DDDD", [fact("2026-10-11")], { ...held, medical_issue: true }),
  ];
  const s = cohortSummary(rows, week, today);
  assert.equal(s.trainees, 4);
  assert.equal(s.reportedDays, 9);
  assert.equal(s.expectedDays, 28);
  assert.equal(s.awaitingEvidence, 1);
  assert.equal(s.awaitingConversation, 1);
  assert.equal(s.conversationsHeld, 2);
  assert.equal(s.conversationsNotHeld, 1);
  assert.equal(s.medical, 1);
  assert.equal(s.completed, 0);
  const statuses = rows.map((r) => statusFor(r, week, today));
  assert.equal(statuses.filter((x) => matchesFilter(x, "medical")).length, 1);
  assert.equal(statuses.filter((x) => matchesFilter(x, "not_held")).length, 1);
});

test("bulk upload: selection order → Sunday…Saturday, extras unassigned, conflicts explained", () => {
  assert.deepEqual(defaultAssignments(3, week), [
    "2026-10-11",
    "2026-10-12",
    "2026-10-13",
  ]);
  const nine = defaultAssignments(9, week);
  assert.equal(nine[6], "2026-10-17");
  assert.equal(nine[7], null);
  assert.equal(nine[8], null);
  const options = weekDates(week).map((date, i) => ({
    date,
    reported: i !== 3,
    hasEvidence: i === 1,
    selectable: true,
  }));
  const issues = planIssues(
    [
      { id: "a", date: "2026-10-11", replace: false },
      { id: "b", date: "2026-10-12", replace: false },
      { id: "c", date: "2026-10-14", replace: false },
      { id: "d", date: null, replace: false },
      { id: "e", date: "2026-10-15", replace: false },
      { id: "f", date: "2026-10-15", replace: false },
      { id: "g", date: "2026-10-16", replace: false, done: true },
      { id: "h", date: "2026-10-16", replace: false },
    ],
    options,
  );
  assert.equal(issues.has("a"), false);
  assert.match(issues.get("b")!, /כבר יש צילום/);
  assert.match(issues.get("c")!, /אין עדיין נתוני צעדים/);
  assert.match(issues.get("d")!, /יש לבחור יום/);
  assert.match(issues.get("e")!, /יותר מתמונה אחת/);
  assert.match(issues.get("f")!, /יותר מתמונה אחת/);
  assert.equal(issues.has("h"), false, "completed uploads never block a retry");
  assert.equal(
    planIssues([{ id: "b", date: "2026-10-12", replace: true }], options).size,
    0,
  );
});

test("conversation validation: held requires method/duration/notes, not held requires a reason", () => {
  const common = {
    trainee_id: id,
    reporting_week: week,
    revision: null,
    note: "",
  };
  const ok = {
    ...common,
    status: "held",
    call_date: "2026-10-18",
    method: "phone",
    duration: 15,
    what_worked: "Walks",
    difficulties: "Rain",
    next_week_goal: "8000",
    medical_issue: false,
  };
  assert.ok(conversationInputSchema.safeParse(ok).success);
  for (const bad of [
    { ...ok, method: undefined },
    { ...ok, method: "email" },
    { ...ok, duration: 0 },
    { ...ok, duration: 2.5 },
    { ...ok, duration: 601 },
    { ...ok, what_worked: " " },
    { ...ok, medical_issue: undefined },
    { ...ok, reporting_week: "2026-10-12" },
  ])
    assert.equal(conversationInputSchema.safeParse(bad).success, false);
  assert.ok(
    conversationInputSchema.safeParse({
      ...common,
      status: "not_held",
      reason: "Abroad",
    }).success,
  );
  assert.equal(
    conversationInputSchema.safeParse({
      ...common,
      status: "not_held",
      reason: "  ",
    }).success,
    false,
  );
  assert.ok(
    weeklyWorkflowCompatible({
      version: 3,
      manual_week_cutover: "2026-10-18",
      weekly_workflow: 1,
    }),
  );
  assert.equal(
    weeklyWorkflowCompatible({ version: 3, manual_week_cutover: "2026-10-18" }),
    false,
  );
});

const report = (
  date: string,
  evidence: boolean,
  extra: Partial<DailyReport> = {},
): DailyReport => ({
  id,
  trainee_id: id,
  reporting_date: date,
  steps: 0,
  strength_completed: false,
  aerobic_completed: true,
  screenshot_path: evidence ? `${id}/${date}/x.png` : null,
  revision: 1,
  created_at: `${date}T10:00:00Z`,
  updated_at: `${date}T10:00:00Z`,
  created_by_role: "coach",
  created_by_name: "Coach",
  updated_by_role: "coach",
  updated_by_name: "Coach",
  reviewStatus: evidence ? "pending" : "no_evidence",
  ...extra,
});
const detail = (reports: DailyReport[], readOnly = false) => ({
  name: "Dana Levi-Cohen ממושב גבעת ישעיהו הארוך מאוד",
  traineeId: id,
  week,
  startsOn: "2026-10-04",
  endsOn: null,
  report: null,
  reports: [],
  figures: [],
  total: 0,
  page: 1,
  screenshotUrl: null,
  readOnly,
  today,
  daily: {
    rollout: "2026-10-04",
    week,
    reports,
    audit: [],
    target: 8000,
    previousAverage: null,
    goalTotal: 56000,
    admin: readOnly,
  },
});

test("coach weekly page: drafts, bulk upload, conversation form and blocked finalization", () => {
  // Blocked by the missing conversation only; the missing screenshot is a warning.
  const markup = render(
    h(WeeklyReport, {
      detail: detail([report("2026-10-11", true), report("2026-10-13", false)]),
      role: "coach",
      viewerId: "c0000000-0000-4000-8000-000000000002",
      conversation: null,
      finalization: null,
      basePath: `/coach/trainees/${id}`,
    }),
  );
  assert.match(markup, /תעודת זהות שבועית/);
  assert.match(markup, /ממתין לשיחה/);
  assert.doesNotMatch(markup, /ממתין לצילום|חסר צילום מסך ליום/);
  assert.match(markup, /חסר צילום אחד/);
  assert.match(markup, /1\/2<\/span> ימים עם צילום מסך/);
  assert.match(markup, /לא חובה לסגירה/);
  assert.match(markup, /חסר תיעוד שיחה שבועית/);
  assert.match(markup, /העלאת צילומי מסך/);
  // Bulk upload is closed until the "העלאת צילומי מסך" button is pressed.
  assert.doesNotMatch(
    markup,
    /type="file"[^>]*multiple|multiple[^>]*type="file"/,
  );
  assert.doesNotMatch(markup, /id="evidence"/);
  assert.match(markup, /העלאת צילומי מסך/);
  assert.match(markup, /name="steps"/, "first unreported day opens for entry");
  assert.match(markup, /שמירה ומעבר ליום הבא/);
  assert.match(markup, /התקיימה/);
  assert.match(markup, /לא התקיימה/);
  assert.match(markup, /<button[^>]*disabled=""[^>]*>סגירת הדיווח השבועי/);
  assert.match(markup, /2\/7/);
  assert.match(markup, /href="\?|reportWeek=2026-10-04/);
  assert.doesNotMatch(markup, /NaN|undefined/);
});

test("admin sees the same report read-only; trainee never sees conversation notes", () => {
  const conversation = {
    id,
    coach_id: id,
    week_start: "2026-10-18",
    call_completed: true,
    call_date: "2026-10-18",
    conversation_status: "held" as const,
    conversation_method: "video" as const,
    duration_minutes: 20,
    what_worked: "Morning walks",
    difficulties: "Knee pain",
    next_week_goal: "9000 a day",
    general_status: "",
    agreements: "",
    medical_issue: true,
    additional_note: "",
    not_held_reason: "",
    revision: 1,
    updated_at: "2026-10-18T09:00:00Z",
  };
  const admin = render(
    h(WeeklyReport, {
      detail: detail([report("2026-10-11", true)], true),
      role: "admin",
      conversation,
      finalization: null,
      basePath: `/admin/pilot/${id}`,
    }),
  );
  assert.doesNotMatch(admin, /name="steps"/);
  assert.doesNotMatch(admin, /העלאת צילומי מסך/);
  assert.doesNotMatch(admin, /סגירת הדיווח השבועי/);
  assert.match(admin, /name="decision"/, "existing admin verification kept");
  assert.match(admin, /כאב או בעיה רפואית/);
  assert.match(admin, /Morning walks/);
  const trainee = render(
    h(WeeklyReport, {
      detail: detail([report("2026-10-11", true)]),
      role: "trainee",
      conversation: null,
      finalization: null,
      basePath: "/app",
    }),
  );
  assert.match(trainee, /name="steps"/);
  assert.match(trainee, /העלאת צילומי מסך/);
  assert.doesNotMatch(trainee, /שיחה שבועית|כאב או בעיה רפואית|Morning walks/);
});

test("coach card answers who/what/next; admin table and summary render without overflow-prone text", () => {
  const r = row(
    "Very long trainee name that should truncate nicely",
    [fact("2026-10-11"), fact("2026-10-13", false)],
    null,
  );
  const status = statusFor(r, week, today);
  const card = render(h(TraineeWeekCard, { row: r, status, week }));
  assert.match(card, /ממתין לשיחה/);
  assert.doesNotMatch(card, /ממתין לצילום/);
  assert.match(card, /2\/7/);
  assert.match(card, /טרם תועדה/);
  assert.match(card, /המשך דיווח/);
  assert.equal((card.match(/מצב הדיווח לפי ימים/g) ?? []).length, 1);
  assert.equal((card.match(/<li /g) ?? []).length, 7);
  assert.match(card, /חסר צילום: ג׳/);
  const table = render(h(WeeklyTable, { rows: [{ row: r, status }], week }));
  assert.match(table, /<table/);
  assert.match(table, /reportWeek=2026-10-11/);
  const summary = render(
    h(OversightSummary, { summary: cohortSummary([r], week, today) }),
  );
  assert.match(summary, /כיסוי ימי דיווח/);
  assert.match(summary, /2\/7 ימים דווחו/);
});

const approval = (
  alert_type: Resolution["alert_type"],
  occurrence_date: string,
): Resolution => ({
  alert_type,
  occurrence_date,
  resolved_by_name: "Admin",
  resolved_at: "2026-10-18T10:00:00Z",
  reason: "",
});

test("admin-approved gaps stay missing but are no longer actionable", () => {
  const days = [fact("2026-10-11"), fact("2026-10-12", false, 4000)];
  const open = weeklyStatus({ ...base, days, conversation: held });
  // Closable, but the open missing screenshot stays actionable.
  assert.equal(open.primary, "ready");
  assert.equal(open.canFinalize, true);
  assert.equal(open.attention, true);
  assert.equal(matchesFilter(open, "awaiting_evidence"), true);
  const approved = weeklyStatus({
    ...base,
    days,
    conversation: held,
    resolutions: [
      approval("missing_screenshot", "2026-10-12"),
      approval("missing_steps", "2026-10-13"),
      approval("missing_screenshot", "2026-10-13"),
    ],
  });
  assert.deepEqual(approved.missingEvidence, []);
  assert.deepEqual(approved.approvedEvidence, ["2026-10-12"]);
  assert.equal(approved.days[1]!.state, "missing_evidence_approved");
  assert.equal(approved.days[2]!.state, "not_reported_approved");
  assert.equal(approved.days[3]!.state, "not_reported");
  // Coverage and averages are unchanged: nothing is counted as zero.
  assert.equal(approved.reported, 2);
  assert.equal(approved.expected, 7);
  assert.equal(approved.averageSteps, 4500);
  assert.equal(approved.unreported.length, 5);
  assert.equal(approved.openUnreported.length, 4);
  assert.equal(approved.primary, "ready");
  assert.equal(approved.attention, false);
  assert.equal(approved.canFinalize, true);
  // Screenshot completeness is separate from reporting completeness: an
  // approved missing photo stays visible as approved, the week is complete.
  const closed = weeklyStatus({
    ...base,
    days: [
      ...["11", "12", "13", "14", "15", "16"].map((d) => fact(`2026-10-${d}`)),
      fact("2026-10-17", false),
    ],
    conversation: held,
    finalization: {
      revision: 1,
      finalized_at: "2026-10-18T12:00:00Z",
      finalized_by_name: "Coach",
      reported_days: 7,
      expected_days: 7,
      conversation_status: "held",
    },
    resolutions: [approval("missing_screenshot", "2026-10-17")],
  });
  assert.equal(closed.primary, "completed");
  assert.equal(closed.days[6]!.state, "missing_evidence_approved");
  assert.deepEqual(closed.screenshots, {
    reported: 7,
    present: 6,
    missing: 0,
    approved: 1,
  });
  assert.ok(closed.flags.some((f) => f.key === "approved"));
  assert.equal(closed.attention, false);
});

// 20261214000100: screenshots are optional for closing a weekly report.
const closedAt = "2026-10-18T12:00:00Z";
const closedFact = {
  revision: 1,
  finalized_at: closedAt,
  finalized_by_name: "Coach",
  reported_days: 7,
  expected_days: 7,
  conversation_status: "held" as const,
};
const fullWeek = (withScreenshot: number) =>
  weekDates(week).map((d, i) => fact(d, i < withScreenshot));
for (const [shots, missingLabel] of [
  [0, "חסרים 7 צילומים"],
  [1, "חסרים 6 צילומים"],
  [7, null],
] as const) {
  test(`acceptance: 7/7 days, documented call, ${shots}/7 screenshots — closes`, () => {
    const before = weeklyStatus({
      ...base,
      days: fullWeek(shots),
      conversation: held,
    });
    assert.equal(before.reported, 7);
    assert.equal(before.canFinalize, true);
    assert.equal(before.primary, "ready");
    assert.equal(before.submission, "open");
    assert.deepEqual(before.issues, []);
    assert.equal(before.screenshots.present, shots);
    assert.equal(before.screenshots.missing, 7 - shots);
    // Warning before submission, with the count.
    const panel = render(
      h(WeeklyReport, {
        detail: detail(weekDates(week).map((d, i) => report(d, i < shots))),
        role: "coach",
        viewerId: "c0000000-0000-4000-8000-000000000002",
        conversation: null,
        finalization: null,
        basePath: `/coach/trainees/${id}`,
      }),
    );
    if (missingLabel) {
      assert.match(panel, new RegExp(`חסרים ${7 - shots} צילומי מסך`));
      assert.match(panel, /אפשר לסגור את הדיווח בכל זאת/);
    } else assert.doesNotMatch(panel, /אפשר לסגור את הדיווח בכל זאת/);
    // After submission: closed, never "re-close", warning still visible.
    const after = weeklyStatus({
      ...base,
      days: fullWeek(shots),
      conversation: held,
      finalization: closedFact,
    });
    assert.equal(after.submission, "closed");
    assert.equal(after.primary, "completed");
    assert.ok(!after.flags.some((f) => f.key === "reopen"));
    const evidenceFlag = after.flags.find((f) => f.key === "evidence");
    assert.equal(evidenceFlag?.label ?? null, missingLabel);
    if (missingLabel) {
      assert.equal(evidenceFlag!.tone, "warning");
      assert.ok(after.attention, "missing screenshots stay actionable");
      assert.equal(
        after.days.filter((d) => d.state === "missing_evidence").length,
        7 - shots,
        "amber days remain after closing",
      );
    }
  });
}

test("acceptance: retroactive upload clears the warning without re-closing", () => {
  const closed = weeklyStatus({
    ...base,
    days: fullWeek(5),
    conversation: held,
    finalization: closedFact,
  });
  assert.equal(closed.screenshots.missing, 2);
  // Both screenshots uploaded the next day: day facts change, week stays closed.
  const uploaded = weeklyStatus({
    ...base,
    today: "2026-10-19",
    days: weekDates(week).map((d) => ({
      ...fact(d, true),
      updated_at: d >= "2026-10-16" ? "2026-10-19T08:00:00Z" : `${d}T10:00:00Z`,
    })),
    conversation: held,
    finalization: closedFact,
  });
  assert.equal(uploaded.screenshots.missing, 0);
  assert.ok(!uploaded.flags.some((f) => f.key === "evidence"));
  assert.equal(uploaded.submission, "closed");
  assert.equal(uploaded.primary, "completed");
  assert.equal(uploaded.attention, false);
  // One of two uploaded: the count drops, the week stays closed.
  const partly = weeklyStatus({
    ...base,
    days: fullWeek(6),
    conversation: held,
    finalization: closedFact,
  });
  assert.equal(
    partly.flags.find((f) => f.key === "evidence")?.label,
    "חסר צילום אחד",
  );
  assert.equal(partly.submission, "closed");
  // The closed coach page still offers the upload; no re-close is required.
  const page = render(
    h(WeeklyReport, {
      detail: detail(weekDates(week).map((d, i) => report(d, i < 5))),
      role: "coach",
      viewerId: "c0000000-0000-4000-8000-000000000002",
      conversation: null,
      finalization: closedFact,
      basePath: `/coach/trainees/${id}`,
    }),
  );
  assert.match(page, /id="open-evidence"/);
  assert.match(page, /חסרים 2 צילומים/);
});

test("acceptance: non-screenshot requirements are still enforced", () => {
  // Week not ended.
  const current = weeklyStatus({
    ...base,
    week: "2026-10-18",
    days: [fact("2026-10-18")],
    conversation: held,
  });
  assert.equal(current.canFinalize, false);
  // Conversation undocumented.
  const noCall = weeklyStatus({ ...base, days: fullWeek(7) });
  assert.equal(noCall.canFinalize, false);
  assert.deepEqual(noCall.issues, ["חסר תיעוד שיחה שבועית"]);
  // Unreported days must still be acknowledged in the panel.
  const gaps = render(
    h(WeeklyReport, {
      detail: detail([report("2026-10-11", false)]),
      role: "coach",
      viewerId: "c0000000-0000-4000-8000-000000000002",
      conversation: null,
      finalization: null,
      basePath: `/coach/trainees/${id}`,
    }),
  );
  assert.match(gaps, /<button[^>]*disabled=""[^>]*>סגירת הדיווח השבועי/);
  // Only the assigned coach sees the close button; never admin or trainee.
  for (const role of ["admin", "trainee"] as const) {
    const markup = render(
      h(WeeklyReport, {
        detail: detail(
          weekDates(week).map((d) => report(d, false)),
          role === "admin",
        ),
        role,
        conversation: null,
        finalization: null,
        basePath: "/x",
      }),
    );
    assert.doesNotMatch(markup, /סגירת הדיווח השבועי/);
  }
});

test("resolved weekly alerts leave counts, filters and attention", () => {
  const rows: StatusRow[] = [
    {
      trainee_id: id,
      trainee_name: "Batya",
      coach_id: null,
      coach_name: "Adam",
      starts_on: "2026-10-04",
      ends_on: null,
      days: [fact("2026-10-11")],
      step_target: 8000,
      conversation: { ...held, medical_issue: true },
      finalization: null,
      resolutions: [approval("medical_issue", week)],
    },
    {
      trainee_id: "c0000000-0000-4000-8000-000000000005",
      trainee_name: "Other",
      coach_id: null,
      coach_name: "Adam",
      starts_on: "2026-10-04",
      ends_on: null,
      days: [fact("2026-10-11")],
      step_target: 8000,
      conversation: null,
      finalization: null,
      resolutions: [approval("missing_conversation", week)],
    },
  ];
  const summary = cohortSummary(rows, week, today);
  assert.equal(summary.medical, 0);
  assert.equal(summary.awaitingConversation, 0);
  assert.equal(summary.attention, 0);
  const [first, second] = rows.map((r) => statusFor(r, week, today));
  assert.equal(first!.medicalResolved, true);
  assert.ok(
    first!.flags.some((f) => f.key === "medical" && f.tone === "neutral"),
  );
  assert.equal(matchesFilter(first!, "medical"), false);
  assert.equal(second!.primary, "gaps_approved");
  assert.equal(second!.canFinalize, false);
  assert.equal(matchesFilter(second!, "awaiting_conversation"), false);
  // A different week's resolution does not suppress this week's alert.
  const unrelated = statusFor(
    { ...rows[0]!, resolutions: [approval("medical_issue", "2026-10-04")] },
    week,
    today,
  );
  assert.equal(unrelated.medical, true);
  assert.equal(unrelated.attention, true);
});

test("check-in → reporting week mapping matches the database", () => {
  // Structured conversation for week 10-18 is stored on the 10-25 check-in.
  assert.equal(
    checkinReportingWeek({
      conversation_status: "held",
      week_start: "2026-10-25",
      call_date: "2026-10-25",
    }),
    "2026-10-18",
  );
  // Legacy call made on Saturday 10-17 documents week 10-11, not 10-04.
  assert.equal(
    checkinReportingWeek({
      conversation_status: null,
      week_start: "2026-10-11",
      call_date: "2026-10-17",
    }),
    "2026-10-11",
  );
  // Legacy Monday record: the Israeli week of its call.
  assert.equal(
    checkinReportingWeek({
      conversation_status: null,
      week_start: "2026-09-28",
      call_date: "2026-10-04",
    }),
    "2026-10-04",
  );
  assert.equal(
    checkinReportingWeek({
      conversation_status: null,
      week_start: "2026-10-04",
      call_date: null,
    }),
    "2026-10-04",
  );
});

test("screenshot verification is optional by policy and never fakes a verification", async () => {
  const { reviewStatusFor } = await import("../src/lib/pilot/daily.ts");
  const { DayDetails } =
    await import("../src/components/weekly/day-details.tsx");
  const { evidenceReviewRequired, alertCoverageCompatible } =
    await import("../src/lib/pilot/compatibility.ts");
  // Missing screenshot stays distinct from uploaded-but-unreviewed.
  assert.equal(reviewStatusFor(false, undefined, false), "no_evidence");
  assert.equal(reviewStatusFor(true, undefined, false), "unreviewed");
  assert.equal(reviewStatusFor(true, undefined, true), "pending");
  // Historical decisions are shown as recorded under either policy.
  assert.equal(reviewStatusFor(true, "verified", false), "verified");
  assert.equal(reviewStatusFor(true, "rejected", false), "rejected");
  const caps = {
    version: 3,
    manual_week_cutover: "2026-10-04",
    weekly_workflow: 1,
    alert_lifecycle: 1,
    alert_coverage: 1,
    evidence_review_required: false,
  };
  assert.equal(alertCoverageCompatible(caps), true);
  assert.equal(evidenceReviewRequired(caps), false);
  assert.equal(
    evidenceReviewRequired({ ...caps, evidence_review_required: true }),
    true,
  );
  assert.equal(
    alertCoverageCompatible({ ...caps, alert_coverage: undefined }),
    false,
  );
  const report = {
    id: "b0000000-0000-4000-8000-000000000001",
    trainee_id: "b0000000-0000-4000-8000-000000000002",
    reporting_date: "2026-10-05",
    steps: 5000,
    strength_completed: true,
    aerobic_completed: false,
    screenshot_path: "x/y.png",
    revision: 1,
    created_at: "2026-10-05T10:00:00Z",
    updated_at: "2026-10-05T10:00:00Z",
  } as DailyReport;
  const optional = render(
    h(DayDetails, {
      report: { ...report, reviewStatus: "unreviewed" },
      audit: [],
      admin: true,
    }),
  );
  assert.match(optional, /צילום הועלה/);
  assert.doesNotMatch(optional, /ממתין לאימות|אומת/);
  // The optional manual photo review is gone (the day check replaces it).
  assert.doesNotMatch(optional, /בדיקה ידנית|name="decision"/);
  const required = render(
    h(DayDetails, {
      report: { ...report, reviewStatus: "pending" },
      audit: [],
      admin: true,
    }),
  );
  assert.match(required, /ממתין לאימות/);
  assert.doesNotMatch(required, /לא חובה/);
});

test("coach-attention resolutions are scoped to their reporting week", () => {
  const r: Resolution = {
    alert_type: "coach_attention",
    occurrence_date: "2026-10-04",
    resolved_by_name: "Admin",
    resolved_at: "2026-10-12T08:00:00Z",
    reason: "",
  };
  assert.equal(resolvedBy([r], "coach_attention", "2026-10-04")?.reason, "");
  // A request on another week is a new occurrence and is still actionable.
  assert.equal(resolvedBy([r], "coach_attention", "2026-10-11"), null);
  assert.equal(resolvedBy([r], "missing_conversation", "2026-10-04"), null);
});

test("an admin day check attaches to reported days and approves a missing photo", () => {
  const by = (alert_type: Resolution["alert_type"], date: string) => ({
    alert_type,
    occurrence_date: date,
    resolved_by_name: "Admin",
    resolved_at: "2026-10-14T08:00:00Z",
    reason: "",
  });
  const days = dayStatuses(
    week,
    today,
    "2026-10-04",
    null,
    [fact("2026-10-11", true, 0), fact("2026-10-13", false, 0)],
    [
      by("day_checked", "2026-10-11"),
      by("day_checked", "2026-10-13"),
      by("missing_screenshot", "2026-10-13"),
      by("day_checked", "2026-10-12"),
    ],
  );
  assert.equal(days[0]!.state, "complete");
  assert.equal(days[0]!.checked?.resolved_by_name, "Admin");
  assert.equal(days[2]!.state, "missing_evidence_approved");
  assert.ok(days[2]!.checked);
  // A check never stands in for a missing report.
  assert.equal(days[1]!.state, "not_reported");
  assert.equal(days[1]!.checked, undefined);
});

// 20261213000100: obligations follow the exact programme dates; the
// Sunday–Saturday week is only for navigation and aggregation.
test("mid-week programme start: earlier days not required, history kept out of KPIs", () => {
  // Programme starts Wednesday 14.10; a legacy report exists on Monday 12.10.
  const s = weeklyStatus({
    ...base,
    startsOn: "2026-10-14",
    days: [
      fact("2026-10-12", false, 99999),
      fact("2026-10-14"),
      fact("2026-10-15"),
    ],
    conversation: held,
  });
  assert.deepEqual(
    s.days.map((d) => d.state),
    [
      "not_required",
      "not_required",
      "not_required",
      "complete",
      "complete",
      "not_reported",
      "not_reported",
    ],
  );
  assert.equal(s.days[1]!.fact?.steps, 99999, "history stays visible");
  assert.equal(s.expected, 4);
  assert.equal(s.reported, 2);
  assert.deepEqual(s.unreported, ["2026-10-16", "2026-10-17"]);
  // The pre-programme report is listed but never required and never averaged.
  assert.deepEqual(s.missingEvidence, []);
  assert.equal(s.averageSteps, 5000);
  assert.equal(s.strength, 2);
});

test("mid-week programme end: later days not required", () => {
  const s = weeklyStatus({
    ...base,
    endsOn: "2026-10-13",
    days: [fact("2026-10-11"), fact("2026-10-12"), fact("2026-10-13")],
    conversation: held,
  });
  assert.equal(s.expected, 3);
  assert.equal(s.reported, 3);
  assert.deepEqual(s.unreported, []);
  assert.equal(s.canFinalize, true);
  assert.equal(s.days.filter((d) => d.state === "not_required").length, 4);
});

test("future programme start creates no obligations; Sunday start requires the whole week", () => {
  const future = weeklyStatus({ ...base, startsOn: "2026-10-21", days: [] });
  assert.equal(future.expected, 0);
  assert.deepEqual(future.unreported, []);
  const sunday = weeklyStatus({ ...base, startsOn: "2026-10-11", days: [] });
  assert.equal(sunday.expected, 7);
});

test("default report week opens where reporting begins", () => {
  // Sunday 13.12: the Sunday workflow reviews the previous week…
  assert.equal(
    defaultReportWeek(undefined, "2026-12-13", "2026-11-04"),
    "2026-12-06",
  );
  assert.equal(
    defaultReportWeek(undefined, "2026-12-13", "2026-12-08"),
    "2026-12-06",
  );
  // …unless the programme starts after it (this week or later).
  assert.equal(
    defaultReportWeek(undefined, "2026-12-13", "2026-12-13"),
    "2026-12-13",
  );
  assert.equal(
    defaultReportWeek(undefined, "2026-12-13", "2027-01-06"),
    "2026-12-13",
  );
  // An explicit week always wins (capped at today, as before).
  assert.equal(
    defaultReportWeek("2026-11-30", "2026-12-13", "2027-01-06"),
    "2026-11-29",
  );
});
