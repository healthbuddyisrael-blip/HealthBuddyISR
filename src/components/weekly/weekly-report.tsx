"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Camera,
  ChartLine,
  ArrowRight,
  CalendarDays,
  Dumbbell,
  Footprints,
  HeartPulse,
  Target,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { formatDate, formatSteps } from "@/lib/steps/model";
import { dailyDateAllowed, dailySummary } from "@/lib/pilot/daily";
import type { PilotDetail } from "@/lib/pilot/model";
import {
  conversationWeek,
  formatWeekRange,
  inPeriod,
  weekKind,
  weeklyStatus,
  type ConversationRecord,
  type DayFact,
  type FinalizationFact,
  type Resolution,
} from "@/lib/weekly/model";
import { ResolveAlert } from "./resolve-alert";
import { DayLegend, DayStrip } from "./day-strip";
import { DaysSection } from "./days-section";
import { BulkEvidence } from "./bulk-evidence";
import { ConversationSection } from "./conversation-section";
import { FinalizePanel } from "./finalize-panel";
import { WeekNav } from "./week-nav";

/** Placeholder path for a just-attached screenshot (display only). */
const ATTACHED_PENDING_REFRESH = "attached-pending-refresh";

export type WeeklyRole = "coach" | "admin" | "trainee";
const kindLabel = {
  current: "השבוע הנוכחי · בתהליך",
  previous: "השבוע הקודם · לדיווח ביום ראשון",
  older: "שבוע קודם",
};

/**
 * "תעודת זהות שבועית": one page over the shared daily reports of a trainee's
 * week. Coach, admin and trainee see the same records; actions follow role.
 */
export function WeeklyReport({
  detail,
  role,
  viewerId,
  conversation,
  finalization,
  resolutions = [],
  basePath,
  backHref,
  progressHref,
  children,
}: {
  detail: PilotDetail;
  role: WeeklyRole;
  viewerId?: string | null;
  conversation: ConversationRecord | null;
  finalization: FinalizationFact | null;
  /** Persisted admin approvals of this week's alerts (RLS-filtered by role). */
  resolutions?: Resolution[];
  basePath: string;
  backHref?: string;
  /** Separate weekly-progress page for this trainee. */
  progressHref?: string;
  children?: React.ReactNode;
}) {
  const { week, today } = detail;
  // Screenshots attached on this page show at once; each override lasts only
  // until the refreshed report (a newer revision) arrives from the server.
  const [attached, setAttached] = useState<Record<string, number>>({});
  const daily = {
    ...detail.daily!,
    reports: detail.daily!.reports.map((r) =>
      !r.screenshot_path && attached[r.reporting_date] === r.revision
        ? { ...r, screenshot_path: ATTACHED_PENDING_REFRESH }
        : r,
    ),
  };
  const facts: DayFact[] = daily.reports.map((r) => ({
    date: r.reporting_date,
    steps: r.steps,
    evidence: !!r.screenshot_path,
    strength: r.strength_completed,
    aerobic: r.aerobic_completed,
    updated_at: r.updated_at,
  }));
  const status = weeklyStatus({
    week,
    today,
    startsOn: detail.startsOn,
    endsOn: detail.endsOn,
    days: facts,
    conversation: conversation
      ? {
          status: conversation.conversation_status,
          call_completed: conversation.call_completed,
          medical_issue: conversation.medical_issue,
          not_held_reason: conversation.not_held_reason,
          updated_at: conversation.updated_at,
          revision: conversation.revision,
        }
      : null,
    finalization,
    conversationVisible: role !== "trainee",
    resolutions,
  });
  // KPIs count programme days only; reports outside it stay listed as history.
  const programmeReports = daily.reports.filter((r) =>
    inPeriod(r.reporting_date, detail.startsOn, detail.endsOn),
  );
  const summary = dailySummary(programmeReports, week);
  const editable = role !== "admin" && !detail.readOnly;
  const canEditDay = (date: string) =>
    dailyDateAllowed(date, today, detail.startsOn, detail.endsOn);
  // Today when it is in this week and unreported, else the first gap.
  const firstOpen =
    status.days.find((d) => d.date === today && !d.fact && canEditDay(d.date))
      ?.date ??
    status.days.find((d) => !d.fact && canEditDay(d.date))?.date ??
    null;
  const firstPending =
    daily.reports.find((r) => r.reviewStatus === "pending")?.reporting_date ??
    null;
  // The bulk screenshot upload opens only on request (header button or a
  // link to #evidence), never by default.
  const [uploadOpen, setUploadOpen] = useState(false);
  useEffect(() => {
    const sync = () => {
      if (location.hash === "#evidence") setUploadOpen(true);
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const openUpload = () => {
    setUploadOpen(true);
    requestAnimationFrame(() =>
      document
        .getElementById("evidence")
        ?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  };
  const reportedSteps = programmeReports.reduce((s, r) => s + r.steps, 0);
  const goal = daily.goalTotal ?? null;
  const href = (target: string) => `${basePath}?reportWeek=${target}`;
  const conversationOwned =
    !conversation || !viewerId || conversation.coach_id === viewerId;
  const action =
    role === "coach"
      ? (
          {
            in_progress: ["דיווח יומי", "#days"],
            not_started: ["התחלת דיווח", "#days"],
            awaiting_evidence: ["העלאת צילומי מסך", "#evidence"],
            awaiting_conversation: ["תיעוד שיחה", "#conversation"],
            ready: ["סגירת הדיווח", "#finalize"],
            completed: null,
            closed_with_gaps: null,
            gaps_approved: null,
          } as const
        )[status.primary]
      : role === "trainee" && editable && firstOpen
        ? (["דיווח יומי", "#days"] as const)
        : null;
  return (
    <article className="space-y-6" aria-label="דוח שבועי">
      <header className="space-y-4">
        {backHref && (
          <Link
            href={backHref}
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowRight className="size-4" aria-hidden="true" />
            {role === "admin" ? "לכל הדיווחים" : "למתאמנים שלי"}
          </Link>
        )}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-2">
            <p className="text-sm font-medium text-muted-foreground">
              {role === "trainee" ? "הדיווח השבועי שלי" : "תעודת זהות שבועית"}
            </p>
            <h1 className="text-2xl font-bold tracking-tight sm:text-[1.75rem]">
              <bdi>{detail.name}</bdi>
            </h1>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
              <CalendarDays className="size-4" aria-hidden="true" />
              <span className="num font-medium text-foreground">
                {formatWeekRange(week)}
              </span>
              <span>· {kindLabel[weekKind(week, today)]}</span>
            </p>
            <div className="flex flex-wrap gap-1.5">
              <Badge tone={status.tone}>{status.label}</Badge>
              {status.flags.map((f) => (
                <Badge key={f.key} tone={f.tone}>
                  {f.label}
                </Badge>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {action &&
              (action[1] === "#evidence" ? (
                <Button size="lg" type="button" onClick={openUpload}>
                  {action[0]}
                </Button>
              ) : (
                <Button asChild size="lg">
                  <a href={action[1]}>{action[0]}</a>
                </Button>
              ))}
            {editable && action?.[1] !== "#evidence" && (
              <Button
                id="open-evidence"
                type="button"
                variant="outline"
                size="lg"
                aria-expanded={uploadOpen}
                aria-controls="evidence"
                onClick={() =>
                  uploadOpen ? setUploadOpen(false) : openUpload()
                }
              >
                <Camera aria-hidden="true" />
                העלאת צילומי מסך
              </Button>
            )}
            {progressHref && (
              <Button asChild variant="outline" size="lg">
                <Link href={progressHref}>
                  <ChartLine aria-hidden="true" />
                  {role === "trainee" ? "ההתקדמות שלי" : "התקדמות שבועית"}
                </Link>
              </Button>
            )}
          </div>
        </div>
        <WeekNav week={week} today={today} href={href} />
      </header>

      <section aria-label="סיכום שבועי">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <Stat
            icon={Footprints}
            label="ממוצע צעדים ליום"
            value={
              status.averageSteps === null
                ? "אין נתונים"
                : formatSteps(Math.round(status.averageSteps))
            }
            hint={
              summary.completed === 0
                ? "לא דווחו צעדים"
                : summary.completed < status.expected
                  ? `חלקי (${summary.completed}/${status.expected} ימים)`
                  : "שבוע מלא"
            }
          />
          <Stat
            icon={CalendarDays}
            label="ימים שדווחו"
            value={`${status.reported}/${status.expected}`}
            hint={`${summary.evidence} עם צילום מסך`}
            tone={
              status.expected > 0 && status.reported === status.expected
                ? "success"
                : undefined
            }
          />
          <Stat
            icon={Dumbbell}
            label="אימוני כוח"
            value={status.strength}
            hint={`ידוע ב-${summary.strengthKnown}/${summary.completed} ימים`}
          />
          <Stat
            icon={HeartPulse}
            label="אימוני אירובי"
            value={status.aerobic}
            hint={`ידוע ב-${summary.aerobicKnown}/${summary.completed} ימים`}
          />
          <Stat
            icon={Target}
            label="יעד שבועי"
            className="col-span-2 sm:col-span-1"
            value={
              goal && summary.completed
                ? `${Math.round((reportedSteps * 100) / goal)}%`
                : goal
                  ? formatSteps(goal)
                  : "אין יעד"
            }
            hint={
              goal
                ? `${formatSteps(reportedSteps)} מתוך ${formatSteps(goal)} צעדים · ${summary.targetDays}/${summary.targetKnown} ימים ביעד`
                : "לא הוגדר יעד צעדים לכל הימים"
            }
          />
        </dl>
      </section>

      <Card id="days" className="scroll-mt-20 overflow-hidden">
        <CardHeader
          title="דיווח יומי"
          description={
            editable
              ? "כל יום נשמר בנפרד — אפשר לשמור גם בלי צילום ולהעלות את הצילומים בסוף."
              : "הדיווחים היומיים של המתאמן/ת."
          }
          actions={
            <DayStrip
              days={status.days}
              size="sm"
              className="hidden w-56 sm:grid"
            />
          }
        />
        <CardBody className="px-0 pb-2 sm:px-0">
          <DaysSection
            traineeId={detail.traineeId}
            days={status.days}
            reports={daily.reports}
            audit={daily.audit}
            editable={editable}
            admin={role === "admin"}
            canEditDay={canEditDay}
            initialOpen={editable ? firstOpen : null}
            initialDetails={role === "admin" ? firstPending : null}
            today={today}
          />
          <DayLegend className="px-4 pt-3 sm:px-5" />
        </CardBody>
      </Card>

      {editable && uploadOpen && (
        <Card id="evidence" className="scroll-mt-20">
          <CardHeader
            title="צילומי מסך לשבוע"
            description="צילום אחד לכל יום שדווח. אפשר להעלות את כולם יחד ולשייך כל תמונה ליום."
            actions={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setUploadOpen(false)}
              >
                סגירה
              </Button>
            }
          />
          <CardBody>
            <BulkEvidence
              onAttached={(date, revision) =>
                setAttached((current) => ({ ...current, [date]: revision }))
              }
              key={week}
              traineeId={detail.traineeId}
              week={week}
              days={status.days}
              reports={daily.reports}
              canUseDay={canEditDay}
            />
          </CardBody>
        </Card>
      )}

      {role !== "trainee" && (
        <Card id="conversation" className="scroll-mt-20">
          <CardHeader
            title="שיחה שבועית"
            description={`השיחה על השבוע מתקיימת ביום ראשון שאחריו (${formatDate(conversationWeek(week))}).`}
          />
          <CardBody>
            <ConversationSection
              key={week}
              traineeId={detail.traineeId}
              week={week}
              today={today}
              record={conversation}
              canEdit={role === "coach" && status.ended && conversationOwned}
              lockedReason={
                status.conversationApproved
                  ? "השיחה לא תועדה — החוסר אושר ע״י מנהל."
                  : role === "coach" && !status.ended
                    ? `את השיחה מתעדים אחרי סוף השבוע, החל מ-${formatDate(conversationWeek(week))}.`
                    : !conversationOwned
                      ? "השיחה תועדה על ידי סטודנט מלווה אחר ונשמרת לקריאה בלבד."
                      : undefined
              }
            />
            {role === "admin" && (
              <div className="mt-3 flex flex-wrap gap-2">
                {status.ended &&
                  status.conversation === "none" &&
                  !status.conversationApproved && (
                    <ResolveAlert
                      traineeId={detail.traineeId}
                      date={week}
                      types={["missing_conversation"]}
                      label="אישור חוסר שיחה"
                      description="השיחה תישאר לא מתועדת ולא תיחשב כשיחה שהתקיימה; ההתראה תיסגר."
                    />
                  )}
                {status.medical && (
                  <ResolveAlert
                    traineeId={detail.traineeId}
                    date={week}
                    types={["medical_issue"]}
                    label="סימון הבעיה הרפואית כמטופלת"
                    description="התיעוד הרפואי נשמר כפי שהוא; ההתראה האדומה תיסגר."
                  />
                )}
                {status.conversation === "not_held" &&
                  !status.notHeldResolved && (
                    <ResolveAlert
                      traineeId={detail.traineeId}
                      date={week}
                      types={["conversation_not_held"]}
                      label="אישור שיחה שלא התקיימה"
                      description="התיעוד נשמר; ההתראה תיסגר."
                    />
                  )}
              </div>
            )}
          </CardBody>
        </Card>
      )}

      {role !== "trainee" ? (
        <Card id="finalize" className="scroll-mt-20">
          <CardHeader
            title="סיום ובדיקה"
            description="הדיווח נסגר רק כשכל הדרישות מתקיימות. שמירת טיוטות אפשרית תמיד."
          />
          <CardBody>
            <FinalizePanel
              traineeId={detail.traineeId}
              week={week}
              status={status}
              finalization={finalization}
              showConversation
              canFinalize={
                role === "coach" &&
                (!finalization || status.modifiedAfter || !status.valid)
              }
            />
          </CardBody>
        </Card>
      ) : (
        finalization && (
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <Badge tone="success">הדיווח השבועי נסגר</Badge>
            על ידי <bdi>{finalization.finalized_by_name}</bdi>
          </p>
        )
      )}
      {children}
    </article>
  );
}
