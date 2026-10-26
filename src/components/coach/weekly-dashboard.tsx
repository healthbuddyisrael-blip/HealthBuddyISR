import Link from "next/link";
import {
  ArrowLeft,
  CircleCheck,
  ClipboardList,
  MessageCircle,
  PhoneOff,
  UserRound,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DayStrip } from "@/components/weekly/day-strip";
import { cn } from "@/lib/utils";
import { formatSteps } from "@/lib/steps/model";
import { lastReported } from "@/lib/coach/model";
import type { DailyOverview } from "@/lib/pilot/daily";
import {
  conversationLabel,
  formatDayMonth,
  dayLetter,
  nextAction,
  type StatusRow,
  type WeeklyStatus,
} from "@/lib/weekly/model";

type Extra = DailyOverview["participants"][number];
const conversationIcon = {
  none: MessageCircle,
  held: CircleCheck,
  not_held: PhoneOff,
};

/** Five-second card: who, what is missing, what to do next. */
export function TraineeWeekCard({
  row,
  status,
  week,
  extra,
  baselineMissing = false,
  reviewRequired = false,
}: {
  row: StatusRow;
  status: WeeklyStatus;
  week: string;
  extra?: Extra;
  /** The trainee has no saved baseline yet: onboarding comes first. */
  baselineMissing?: boolean;
  /** Manual screenshot verification policy (default off). */
  reviewRequired?: boolean;
}) {
  const ConversationIcon = conversationIcon[status.conversation];
  const flags = status.flags.filter((f) => f.key !== "coverage");
  const href = baselineMissing
    ? `/coach/trainees/${row.trainee_id}`
    : `/coach/trainees/${row.trainee_id}?reportWeek=${week}`;
  return (
    <Card
      className={cn(
        "flex flex-col gap-4 p-4 sm:p-5",
        status.medical && "border-critical/40",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-info">
            {row.trainee_name.trim().charAt(0)}
          </span>
          <h2
            className="min-w-0 text-base font-semibold"
            title={row.trainee_name}
          >
            <bdi className="block truncate">{row.trainee_name}</bdi>
          </h2>
        </div>
        <Badge tone={status.tone} className="shrink-0">
          {status.label}
        </Badge>
      </div>
      <dl className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-muted/70 px-2 py-2">
          <dt className="text-[11px] text-muted-foreground">ימים דווחו</dt>
          <dd className="num text-lg font-semibold">
            {status.reported}/{status.expected}
          </dd>
        </div>
        <div className="rounded-xl bg-muted/70 px-2 py-2">
          <dt className="text-[11px] text-muted-foreground">ממוצע צעדים</dt>
          <dd className="num truncate text-lg font-semibold">
            {status.averageSteps === null ? (
              <span className="text-sm font-medium text-muted-foreground">
                אין נתונים
              </span>
            ) : (
              formatSteps(Math.round(status.averageSteps))
            )}
          </dd>
        </div>
        <div className="rounded-xl bg-muted/70 px-2 py-2">
          <dt className="text-[11px] text-muted-foreground">שיחה</dt>
          <dd
            className={cn(
              "flex min-h-7 items-center justify-center gap-1 text-[13px] font-medium leading-tight",
              status.conversation === "held" && "text-success-strong",
              status.conversation === "not_held" && "text-warning-strong",
              status.conversation === "none" && "text-muted-foreground",
            )}
          >
            <ConversationIcon className="size-4 shrink-0" aria-hidden="true" />
            <span>{conversationLabel[status.conversation]}</span>
          </dd>
        </div>
      </dl>
      <DayStrip days={status.days} size="sm" />
      {baselineMissing && <BaselineNeeded />}
      {(flags.length > 0 || status.missingEvidence.length > 0) && (
        <div className="flex flex-wrap gap-1.5">
          {status.missingEvidence.length > 0 && (
            <Badge tone="warning">
              {`חסר צילום: ${status.missingEvidence.map(dayLetter).join(" ")}`}
            </Badge>
          )}
          {flags
            .filter((f) => f.key !== "evidence")
            .map((f) => (
              <Badge key={f.key} tone={f.tone}>
                {f.label}
              </Badge>
            ))}
        </div>
      )}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
        <Button
          asChild
          variant={
            !baselineMissing &&
            (status.primary === "completed" ||
              status.primary === "closed_with_gaps")
              ? "outline"
              : "default"
          }
          className="flex-1 sm:flex-none"
        >
          <Link href={href}>
            {baselineMissing ? "הגדרת נתוני בסיס" : nextAction(status)}
            <ArrowLeft aria-hidden="true" />
          </Link>
        </Button>
        {extra && <CardDetails extra={extra} reviewRequired={reviewRequired} />}
      </div>
    </Card>
  );
}

function BaselineNeeded() {
  return (
    <p className="flex items-start gap-1.5 rounded-xl bg-warning-soft px-3 py-2 text-[13px] font-medium text-warning-strong">
      <ClipboardList className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      נדרשת הגדרת נתוני בסיס לפני הזנת נתונים למתאמן.
    </p>
  );
}

/** Secondary statistics, relocated from the old text-heavy card. */
function CardDetails({
  extra: p,
  reviewRequired,
}: {
  extra: Extra;
  reviewRequired: boolean;
}) {
  return (
    <details className="group w-full text-sm [&[open]>summary]:mb-2">
      <summary className="text-[13px] font-medium text-muted-foreground hover:text-foreground">
        פרטים נוספים
      </summary>
      <dl className="grid gap-x-4 gap-y-1 rounded-xl bg-muted/50 p-3 text-[13px] sm:grid-cols-2">
        <Row label="ימים חסרים">
          {p.missingDates?.length
            ? p.missingDates.map((d) => formatDayMonth(d)).join(", ")
            : "אין"}
        </Row>
        <Row label="הוגשו בדיעבד">{p.late}</Row>
        <Row label="אימוני כוח / אירובי">
          {p.strengthCount ?? 0} / {p.aerobicCount ?? 0}
        </Row>
        <Row label="ימים ביעד">
          {p.target_days}/{p.completed}
        </Row>
        <Row label="יעד שבועי">
          {p.weeklyGoal == null
            ? "אין יעד מלא"
            : `${formatSteps(p.reportedSteps ?? 0)} / ${formatSteps(p.weeklyGoal)}`}
        </Row>
        <Row label="שינוי מהשבוע הקודם">
          {p.completed === 7 && p.step_change !== null
            ? `${p.step_change > 0 ? "+" : ""}${formatSteps(Math.round(p.step_change))}`
            : "דרושים שני שבועות מלאים"}
        </Row>
        <Row
          label={
            reviewRequired
              ? "צילומים: ממתינים / אומתו / נדחו"
              : "צילומים: לא נבדקו ידנית / אומתו / נדחו"
          }
        >
          {p.pending ?? 0} / {p.verified ?? 0} / {p.rejected ?? 0}
        </Row>
        <Row label="דיווחי מתאמן / סטודנט מלווה">
          {p.traineeReports ?? 0} / {p.coachReports ?? 0}
          {p.unknownActor ? ` · ${p.unknownActor} לא ידוע` : ""}
        </Row>
        <Row label="תיקוני מתאמן / סטודנט מלווה">
          {p.traineeEdits ?? 0} / {p.coachEdits ?? 0}
        </Row>
      </dl>
    </details>
  );
}
function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="num text-end">{children}</dd>
    </div>
  );
}

/** Trainees outside the reporting pilot keep the original daily step view. */
export function DailyTraineeCard({
  trainee,
  today,
  baselineMissing = false,
}: {
  trainee: {
    trainee_id: string;
    full_name: string;
    today_steps: number | null;
    today_target: number | null;
    last_reported_date: string | null;
  };
  today: string;
  baselineMissing?: boolean;
}) {
  return (
    <Card className="flex flex-col gap-3 p-4 sm:p-5">
      <div className="flex items-center gap-2.5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <UserRound className="size-4" aria-hidden="true" />
        </span>
        <h2 className="min-w-0 font-semibold" title={trainee.full_name}>
          <bdi className="block truncate">{trainee.full_name}</bdi>
        </h2>
      </div>
      <dl className="grid grid-cols-2 gap-2 text-center">
        <div className="rounded-xl bg-muted/70 px-2 py-2">
          <dt className="text-[11px] text-muted-foreground">צעדים היום</dt>
          <dd className="num text-lg font-semibold">
            {trainee.today_steps === null ? (
              <span className="text-sm font-medium text-muted-foreground">
                לא דווח
              </span>
            ) : (
              formatSteps(trainee.today_steps)
            )}
          </dd>
        </div>
        <div className="rounded-xl bg-muted/70 px-2 py-2">
          <dt className="text-[11px] text-muted-foreground">יעד יומי</dt>
          <dd className="num text-lg font-semibold">
            {trainee.today_target === null ? (
              <span className="text-sm font-medium text-muted-foreground">
                אין יעד
              </span>
            ) : (
              formatSteps(trainee.today_target)
            )}
          </dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">
        דיווח אחרון: {lastReported(trainee.last_reported_date, today)}
      </p>
      {baselineMissing && <BaselineNeeded />}
      <Button
        asChild
        variant={baselineMissing ? "default" : "outline"}
        className="mt-auto"
      >
        <Link
          href={`/coach/trainees/${trainee.trainee_id}`}
          aria-label={`${baselineMissing ? "הגדרת נתוני בסיס" : "פרטי המתאמן"} ${trainee.full_name}`}
        >
          {baselineMissing ? "הגדרת נתוני בסיס" : "פרטי מתאמן"}
        </Link>
      </Button>
    </Card>
  );
}
