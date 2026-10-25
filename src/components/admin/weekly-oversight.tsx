import Link from "next/link";
import {
  ArrowLeft,
  CalendarCheck,
  Camera,
  CircleCheck,
  HeartPulse,
  MessageCircle,
  PhoneOff,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { EmptyState } from "@/components/ui/empty-state";
import { DayStrip } from "@/components/weekly/day-strip";
import { ResolveAlert } from "@/components/weekly/resolve-alert";
import { cn } from "@/lib/utils";
import { formatSteps } from "@/lib/steps/model";
import {
  conversationLabel,
  dayLetter,
  formatDateTime,
  formatWeekRange,
  type StatusRow,
  type WeeklyAlert,
  type WeeklyStatus,
  type cohortSummary,
} from "@/lib/weekly/model";

type Summary = ReturnType<typeof cohortSummary>;
const pct = (v: number | null) =>
  v === null ? "—" : `${Math.round(v * 100)}%`;

/**
 * Completeness, adherence and conversation compliance are separate metrics:
 * a closed report with 3/7 days never reads as a complete seven-day week.
 */
export function OversightSummary({ summary }: { summary: Summary }) {
  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
      <Stat icon={Users} label="מתאמנים בדיווח" value={summary.trainees} />
      <Stat
        icon={CircleCheck}
        label="דיווחים שהושלמו"
        value={`${summary.completed}/${summary.trainees}`}
        hint={
          summary.closedWithGaps
            ? `${summary.closedWithGaps} נוספים נסגרו עם חוסרים`
            : "7/7 ימים, צילומים ושיחה"
        }
        tone={
          summary.trainees && summary.completed === summary.trainees
            ? "success"
            : undefined
        }
      />
      <Stat
        icon={CalendarCheck}
        label="כיסוי ימי דיווח"
        value={pct(summary.coverage)}
        hint={`${summary.reportedDays}/${summary.expectedDays} ימים דווחו`}
      />
      <Stat
        icon={Camera}
        label="ממתינים לצילום"
        value={summary.awaitingEvidence}
        tone={summary.awaitingEvidence ? "warning" : undefined}
      />
      <Stat
        icon={MessageCircle}
        label="ממתינים לשיחה"
        value={summary.awaitingConversation}
        hint={`${summary.conversationsHeld}/${summary.conversationsExpected} שיחות התקיימו`}
        tone={summary.awaitingConversation ? "warning" : undefined}
      />
      <Stat
        icon={PhoneOff}
        label="שיחה לא התקיימה"
        value={summary.conversationsNotHeld}
        tone={summary.conversationsNotHeld ? "warning" : undefined}
      />
      <Stat
        icon={HeartPulse}
        label="בעיה רפואית"
        value={summary.medical}
        tone={summary.medical ? "critical" : undefined}
      />
    </dl>
  );
}

export function AlertsPanel({
  alerts,
  limit = 8,
}: {
  alerts: WeeklyAlert[];
  limit?: number;
}) {
  return (
    <Card>
      <CardHeader
        title="דורש תשומת לב"
        description="בעיות רפואיות ושיחות שלא התקיימו ב-8 השבועות האחרונים שטרם טופלו. גלוי למנהלים בלבד."
      />
      <CardBody>
        {alerts.length === 0 ? (
          <p className="text-sm text-muted-foreground">אין התראות פתוחות.</p>
        ) : (
          <ul className="divide-y">
            {alerts.slice(0, limit).map((a) => (
              <li
                key={`${a.trainee_id}:${a.reporting_week}:${a.kind}`}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {a.kind === "medical" ? (
                    <Badge tone="critical">כאב או בעיה רפואית</Badge>
                  ) : (
                    <Badge tone="warning">שיחה לא התקיימה</Badge>
                  )}
                  <bdi className="block min-w-0 truncate font-medium">
                    {a.trainee_name}
                  </bdi>
                  <span className="num hidden text-sm text-muted-foreground sm:inline">
                    {formatWeekRange(a.reporting_week)}
                  </span>
                </div>
                <div className="flex min-w-0 items-center gap-3 text-sm">
                  {a.kind === "not_held" && a.not_held_reason && (
                    <span
                      className="max-w-64 truncate text-muted-foreground"
                      title={a.not_held_reason}
                    >
                      {a.not_held_reason}
                    </span>
                  )}
                  <Link
                    href={`/admin/pilot/${a.trainee_id}?reportWeek=${a.reporting_week}`}
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    לדיווח
                    <ArrowLeft className="size-4" aria-hidden="true" />
                  </Link>
                  <ResolveAlert
                    traineeId={a.trainee_id}
                    date={a.reporting_week}
                    types={[
                      a.kind === "medical"
                        ? "medical_issue"
                        : "conversation_not_held",
                    ]}
                    label="סימון כמטופל"
                    description="התיעוד נשמר; ההתראה תוסר מהרשימה הפעילה ולא תחזור עבור אותו שבוע."
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
        {alerts.length > limit && (
          <p className="mt-2 text-xs text-muted-foreground">
            ועוד {alerts.length - limit} התראות — סננו את הטבלה לפי ״בעיה
            רפואית״ או ״שיחה לא התקיימה״.
          </p>
        )}
      </CardBody>
    </Card>
  );
}

function ConversationCell({ status }: { status: WeeklyStatus }) {
  if (!status.ended && status.conversation === "none")
    return (
      <span className="text-sm text-muted-foreground">אחרי סוף השבוע</span>
    );
  return (
    <span
      className={cn(
        "whitespace-nowrap text-sm font-medium",
        status.conversation === "held" && "text-success-strong",
        status.conversation === "not_held" && "text-warning-strong",
        status.conversation === "none" && "text-muted-foreground",
      )}
    >
      {conversationLabel[status.conversation]}
    </span>
  );
}

/** Comparable rows: table on desktop, compact rows on mobile (no overflow). */
export function WeeklyTable({
  rows,
  week,
  updatedAt,
}: {
  rows: { row: StatusRow; status: WeeklyStatus }[];
  week: string;
  updatedAt?: string;
}) {
  if (!rows.length)
    return (
      <EmptyState
        icon={Users}
        title="אין מתאמנים התואמים לסינון"
        description="נסו מסנן אחר או שבוע אחר."
      />
    );
  const link = (id: string) => `/admin/pilot/${id}?reportWeek=${week}`;
  return (
    <Card className="relative overflow-hidden">
      <table className="hidden w-full text-sm lg:table">
        <caption className="sr-only">
          מצב הדיווח השבועי {formatWeekRange(week)}
          {updatedAt ? ` · עודכן ${formatDateTime(updatedAt)}` : ""}
        </caption>
        <thead className="border-b bg-muted/60 text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2.5 text-start font-medium">
              מתאמן/ת
            </th>
            <th scope="col" className="px-3 py-2.5 text-start font-medium">
              סטודנט/ית מלווה
            </th>
            <th scope="col" className="px-3 py-2.5 text-start font-medium">
              סטטוס
            </th>
            <th scope="col" className="px-3 py-2.5 text-start font-medium">
              ימים
            </th>
            <th scope="col" className="px-3 py-2.5 text-start font-medium">
              ממוצע
            </th>
            <th scope="col" className="px-3 py-2.5 text-start font-medium">
              שיחה
            </th>
            <th scope="col" className="px-4 py-2.5">
              <span className="sr-only">פעולה</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map(({ row, status }) => (
            <tr key={row.trainee_id} className="align-middle hover:bg-muted/40">
              <th
                scope="row"
                className="max-w-48 px-4 py-3 text-start font-medium"
              >
                <Link
                  href={link(row.trainee_id)}
                  className="block hover:text-primary"
                  title={row.trainee_name}
                >
                  <bdi className="block truncate">{row.trainee_name}</bdi>
                </Link>
              </th>
              <td className="max-w-36 truncate px-3 py-3 text-muted-foreground">
                {row.coach_name ? (
                  <bdi className="block truncate">{row.coach_name}</bdi>
                ) : (
                  <Badge tone="warning">ללא סטודנט מלווה</Badge>
                )}
              </td>
              <td className="px-3 py-3">
                <div className="flex max-w-64 flex-wrap gap-1">
                  <Badge tone={status.tone}>{status.label}</Badge>
                  {status.missingEvidence.length > 0 && (
                    <Badge tone="warning">
                      {`חסר צילום: ${status.missingEvidence.map(dayLetter).join(" ")}`}
                    </Badge>
                  )}
                  {status.flags
                    .filter((f) => f.key !== "coverage" && f.key !== "evidence")
                    .map((f) => (
                      <Badge key={f.key} tone={f.tone}>
                        {f.label}
                      </Badge>
                    ))}
                </div>
              </td>
              <td className="px-3 py-3">
                <div className="flex items-center gap-2">
                  <span className="num w-9 font-semibold">
                    {status.reported}/{status.expected}
                  </span>
                  <DayStrip
                    days={status.days}
                    size="sm"
                    className="w-48 gap-1 [&_li>span:first-child]:hidden"
                  />
                </div>
              </td>
              <td className="num whitespace-nowrap px-3 py-3">
                {status.averageSteps === null ? (
                  <span className="text-muted-foreground">אין נתונים</span>
                ) : (
                  formatSteps(Math.round(status.averageSteps))
                )}
              </td>
              <td className="px-3 py-3">
                <ConversationCell status={status} />
              </td>
              <td className="px-4 py-3 text-end">
                <Link
                  href={link(row.trainee_id)}
                  className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-primary hover:underline"
                >
                  פתיחה
                  <ArrowLeft className="size-4" aria-hidden="true" />
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="divide-y lg:hidden">
        {rows.map(({ row, status }) => (
          <li key={row.trainee_id}>
            <Link
              href={link(row.trainee_id)}
              className="block space-y-2 p-4 hover:bg-muted/40"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold">
                    <bdi className="block truncate">{row.trainee_name}</bdi>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    <bdi className="block truncate">
                      {row.coach_name ?? "ללא סטודנט מלווה"}
                    </bdi>
                  </p>
                </div>
                <Badge tone={status.tone} className="shrink-0">
                  {status.label}
                </Badge>
              </div>
              <div className="flex items-center gap-3">
                <span className="num text-sm font-semibold">
                  {status.reported}/{status.expected}
                </span>
                <DayStrip
                  days={status.days}
                  size="sm"
                  className="flex-1 [&_li>span:first-child]:hidden"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-muted-foreground">שיחה:</span>
                <ConversationCell status={status} />
                {status.flags
                  .filter((f) => f.key !== "coverage" && f.key !== "not_held")
                  .map((f) => (
                    <Badge key={f.key} tone={f.tone}>
                      {f.label}
                    </Badge>
                  ))}
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function CoachBreakdown({
  rows,
  week,
}: {
  rows: { row: StatusRow; status: WeeklyStatus }[];
  week: string;
}) {
  const coaches = new Map<string, { name: string; items: WeeklyStatus[] }>();
  for (const { row, status } of rows) {
    const key = row.coach_id ?? "none";
    const entry = coaches.get(key) ?? {
      name: row.coach_name ?? "ללא סטודנט מלווה",
      items: [],
    };
    entry.items.push(status);
    coaches.set(key, entry);
  }
  if (!coaches.size) return null;
  return (
    <Card>
      <CardHeader
        title="לפי סטודנט מלווה"
        description="שלמות, כיסוי ימים ושיחות — מדדים נפרדים, לא ציון איכות."
      />
      <CardBody className="pt-3">
        <ul className="divide-y">
          {[...coaches.entries()].map(([id, c]) => {
            const done = c.items.filter(
              (s) => s.primary === "completed",
            ).length;
            const expected = c.items.reduce((n, s) => n + s.expected, 0);
            const reported = c.items.reduce((n, s) => n + s.reported, 0);
            const held = c.items.filter(
              (s) => s.conversation === "held",
            ).length;
            const attention = c.items.filter((s) => s.attention).length;
            return (
              <li
                key={id}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-sm"
              >
                <Link
                  href={`/admin/pilot?${new URLSearchParams({ reportWeek: week, ...(id !== "none" ? { coach: id } : {}) })}`}
                  className="min-w-0 truncate font-medium hover:text-primary"
                >
                  <bdi>{c.name}</bdi>
                  <span className="text-muted-foreground">
                    {" "}
                    · {c.items.length} מתאמנים
                  </span>
                </Link>
                <span className="num flex flex-wrap gap-x-4 text-muted-foreground">
                  <span>
                    הושלמו {done}/{c.items.length}
                  </span>
                  <span>
                    ימים {reported}/{expected}
                  </span>
                  <span>
                    שיחות {held}/{c.items.length}
                  </span>
                  {attention > 0 && (
                    <span className="text-warning-strong">
                      {attention} לטיפול
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </CardBody>
    </Card>
  );
}
