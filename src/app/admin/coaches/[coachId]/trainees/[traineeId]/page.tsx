import { DataLoadError } from "@/components/shared/data-load-error";
import Link from "next/link";
import { requireRole } from "@/lib/auth/session";
import { adminWeekQuery } from "@/lib/admin/model";
import { loadAdminTrainee } from "@/lib/admin/server";
import { loadDashboard } from "@/lib/steps/server";
import { businessDate } from "@/lib/steps/model";
import { formatWeekRange } from "@/lib/weekly/model";
import { weekHref } from "@/components/admin/analytics-controls";
import { WeekNav } from "@/components/weekly/week-nav";
import { Badge } from "@/components/ui/badge";
import { TraineeAnalyticsMetrics } from "@/components/admin/analytics-metrics";
import { ReadOnlyStepCalendar } from "@/components/steps/read-only-step-calendar";
import { ActivityProgress } from "@/components/activity/activity-progress";
import { BaselineOnboarding } from "@/components/activity/baseline-onboarding";
import { baselineStatus } from "@/lib/activity/server";
import LinkHistory from "@/components/coaching/trainee-call-history";
import { pilotMembership, loadPilotDetail } from "@/lib/pilot/server";
import { pilotWeek } from "@/lib/pilot/model";
import { ReportWorkspace } from "@/components/pilot/report-workspace";
import { historyPage } from "@/lib/coaching/model";
import { DeletePerson } from "@/components/admin/delete-person";

export default async function AdminTraineePage({
  params,
  searchParams,
}: {
  params: Promise<{ coachId: string; traineeId: string }>;
  searchParams: Promise<{
    week?: string | string[];
    reportWeek?: string | string[];
    reportPage?: string | string[];
  }>;
}) {
  await requireRole("admin");
  const { coachId, traineeId } = await params;
  const search = await searchParams;
  const today = businessDate();
  // One selected calendar week drives the KPIs and the calendar below.
  const { week } = adminWeekQuery(search, today);
  const data = await loadAdminTrainee(coachId, traineeId, week);
  if (!data)
    return (
      <DataLoadError message="לא הצלחנו לטעון את נתוני המתאמן. נסו שוב." />
    );
  const remove = (
    <DeletePerson
      personId={traineeId}
      name={data.full_name}
      kind="trainee"
      redirectTo={`/admin/coaches/${coachId}`}
    />
  );
  const member = await pilotMembership(traineeId);
  if (
    member &&
    ((member.starts_on <= data.today &&
      (!member.ends_on || member.ends_on >= data.today)) ||
      search.reportWeek !== undefined)
  ) {
    const pilot = await loadPilotDetail(
      traineeId,
      pilotWeek(search.reportWeek, data.today),
      true,
      historyPage(search.reportPage),
    );
    return pilot ? (
      <div className="space-y-10">
        {!(await baselineStatus([traineeId]))?.has(traineeId) && (
          <BaselineOnboarding traineeId={traineeId} audience="admin" />
        )}
        <ReportWorkspace
          key={pilot.week}
          data={pilot}
          basePath={`/admin/coaches/${coachId}/trainees/${traineeId}`}
        />
        <Link
          href={`/admin/pilot/${traineeId}/progress`}
          className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4"
        >
          התקדמות שבועית
        </Link>
        {remove}
      </div>
    ) : (
      <DataLoadError message="לא הצלחנו לטעון את דיווח הפיילוט." />
    );
  }
  const dashboard = await loadDashboard(traineeId, week, data.today);
  if (!dashboard)
    return (
      <DataLoadError message="לא הצלחנו לטעון את נתוני המתאמן. נסו שוב." />
    );
  const path = `/admin/coaches/${coachId}/trainees/${traineeId}`;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link
        href={weekHref(`/admin/coaches/${coachId}`, week)}
        className="inline-flex min-h-12 items-center underline focus-visible:outline-2 focus-visible:outline-ring"
      >
        חזרה לנתוני הסטודנט המלווה
      </Link>
      <h1 className="text-2xl font-bold">{data.full_name}</h1>
      {member && (
        <Link href={`/admin/pilot/${traineeId}`} className="underline">
          מעקב שבועי בפיילוט (למשתתפים ששויכו)
        </Link>
      )}
      <WeekNav week={week} today={today} href={(t) => weekHref(path, t)} />
      <section
        className="rounded-2xl border bg-card p-5"
        aria-labelledby="trainee-week"
      >
        <h2 id="trainee-week" className="num mb-4 text-lg font-semibold">
          שבוע {formatWeekRange(week)}{" "}
          {!data.complete && (
            <Badge tone="info">עדיין לא הסתיים (נתונים עד היום)</Badge>
          )}
        </h2>
        <TraineeAnalyticsMetrics metrics={data} />
      </section>
      {!dashboard.activity.progress && (
        <BaselineOnboarding traineeId={traineeId} audience="admin" />
      )}
      <ActivityProgress activity={dashboard.activity} />
      <Link
        href={`/admin/pilot/${traineeId}/progress`}
        className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4"
      >
        התקדמות שבועית
      </Link>
      <LinkHistory traineeId={traineeId} />
      <ReadOnlyStepCalendar
        key={`${coachId}:${traineeId}:${week}`}
        days={dashboard.days}
        today={data.today}
        week={week}
        basePath={path}
      />
      {remove}
    </div>
  );
}
