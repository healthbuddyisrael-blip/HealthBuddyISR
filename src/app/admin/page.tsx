import { DataLoadError } from "@/components/shared/data-load-error";
import Link from "next/link";
import { ArrowLeft, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { AnalyticsMetrics } from "@/components/admin/analytics-metrics";
import {
  AnalyticsPagination,
  AnalyticsSearch,
  weekHref,
} from "@/components/admin/analytics-controls";
import { Badge } from "@/components/ui/badge";
import { WeekNav } from "@/components/weekly/week-nav";
import { CoachAnalyticsList } from "@/components/admin/coach-analytics-list";
import {
  AlertsPanel,
  OversightSummary,
} from "@/components/admin/weekly-oversight";
import { requireRole } from "@/lib/auth/session";
import { adminWeekQuery } from "@/lib/admin/model";
import { loadAdminWeekOverview } from "@/lib/admin/server";
import { businessDate } from "@/lib/steps/model";
import {
  cohortSummary,
  formatWeekRange,
  previousReportingWeek,
} from "@/lib/weekly/model";
import { loadWeeklyAlerts, loadWeeklyStatuses } from "@/lib/weekly/server";
import { PilotSummary } from "@/components/activity/pilot-summary";
import { AdminWeeklyStatus } from "@/components/coaching/admin-weekly-status";

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string | string[];
    week?: string | string[];
    q?: string | string[];
  }>;
}) {
  await requireRole("admin");
  const today = businessDate();
  const query = adminWeekQuery(await searchParams, today);
  const week = previousReportingWeek(today);
  const since = new Date(
    new Date(`${today}T12:00:00Z`).getTime() - 56 * 86400000,
  )
    .toISOString()
    .slice(0, 10);
  const [data, statuses, alerts] = await Promise.all([
    loadAdminWeekOverview(query.week, query.search, query.page),
    loadWeeklyStatuses(week),
    loadWeeklyAlerts(since),
  ]);
  return (
    <div className="space-y-8">
      <PageHeader
        title="סקירה"
        description="מה דורש טיפול השבוע, ומי צריך בדיקה."
        actions={
          <Button asChild variant="outline">
            <Link href="/admin/invitations">
              <UserPlus aria-hidden="true" />
              הזמנת סטודנט מלווה
            </Link>
          </Button>
        }
      />
      <section aria-labelledby="weekly-snapshot" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="weekly-snapshot" className="text-lg font-semibold">
              שבוע הדיווח האחרון
            </h2>
            <p className="num text-sm text-muted-foreground">
              {formatWeekRange(week)}
            </p>
          </div>
          <Button asChild>
            <Link href={`/admin/pilot?reportWeek=${week}`}>
              לכל הדיווחים השבועיים
              <ArrowLeft aria-hidden="true" />
            </Link>
          </Button>
        </div>
        {statuses ? (
          <OversightSummary
            summary={cohortSummary(statuses.trainees, week, today)}
          />
        ) : (
          <p role="alert">נתוני הדיווח השבועי אינם זמינים כרגע.</p>
        )}
        {alerts && <AlertsPanel alerts={alerts} limit={5} />}
      </section>
      {!data ? (
        <DataLoadError message="לא הצלחנו לטעון את נתוני המערכת. נסו שוב." />
      ) : (
        <>
          <AdminWeeklyStatus />
          <section aria-labelledby="program-activity" className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 id="program-activity" className="text-lg font-semibold">
                  פעילות התוכנית
                </h2>
                <p className="num text-base font-medium">
                  {formatWeekRange(query.week)}{" "}
                  {!data.complete && (
                    <Badge tone="info">
                      שבוע נוכחי · עדיין לא הסתיים (נתונים עד היום)
                    </Badge>
                  )}
                </p>
              </div>
              <WeekNav
                week={query.week}
                today={today}
                href={(target) => weekHref("/admin", target, 1, query.search)}
              />
            </div>
            <AnalyticsMetrics metrics={data.summary} system weekly />
            <p className="text-sm text-muted-foreground">
              שבוע = ראשון עד שבת (שעון ישראל), לפי תאריך הפעילות — גם דיווח
              שהוזן בדיעבד נספר בשבוע שבו הפעילות התרחשה. פעילות כוללת גם דיווח
              עם אפס צעדים; יום שלא דווח אינו נספר כאפס. אחוז הדיווח מחושב מתוך
              ימי השבוע שבהם למתאמן היו סטודנט מלווה ויעד; עמידה והשלמה נמדדות
              בימים שדווחו עם יעד. מספרי המתאמנים והסטודנטים המלווים הם סה״כ
              נוכחי.
            </p>
          </section>
          <PilotSummary />
          <section aria-labelledby="coaches-heading" className="space-y-4">
            <h2 id="coaches-heading" className="text-lg font-semibold">
              סטודנטים מלווים · {formatWeekRange(query.week)}
            </h2>
            <AnalyticsSearch
              path="/admin"
              week={query.week}
              search={query.search}
              label="חיפוש סטודנט מלווה לפי שם או אימייל"
            />
            {data.total === 0 ? (
              <EmptyState
                title={
                  query.search
                    ? "לא נמצאו סטודנטים מלווים התואמים לחיפוש."
                    : "עדיין אין סטודנטים מלווים במערכת."
                }
                action={
                  !query.search && (
                    <Button asChild>
                      <Link href="/admin/invitations">הזמנת סטודנט מלווה</Link>
                    </Button>
                  )
                }
              />
            ) : (
              <>
                <CoachAnalyticsList coaches={data.coaches} week={query.week} />
                {data.coaches.length === 0 && (
                  <p>אין סטודנטים מלווים בעמוד זה.</p>
                )}
                <AnalyticsPagination
                  path="/admin"
                  week={query.week}
                  search={query.search}
                  page={query.page}
                  total={data.total}
                />
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
