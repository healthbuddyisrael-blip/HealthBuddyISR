import { DataLoadError } from "@/components/shared/data-load-error";
import Link from "next/link";
import { AnalyticsMetrics } from "@/components/admin/analytics-metrics";
import {
  AnalyticsPagination,
  AnalyticsSearch,
  weekHref,
} from "@/components/admin/analytics-controls";
import { TraineeAnalyticsList } from "@/components/admin/trainee-analytics-list";
import { Badge } from "@/components/ui/badge";
import { DeletePerson } from "@/components/admin/delete-person";
import { WeekNav } from "@/components/weekly/week-nav";
import { requireRole } from "@/lib/auth/session";
import { adminWeekQuery } from "@/lib/admin/model";
import { loadAdminCoach } from "@/lib/admin/server";
import { businessDate } from "@/lib/steps/model";
import { formatWeekRange } from "@/lib/weekly/model";

export default async function CoachDetailsPage({
  params,
  searchParams,
}: {
  params: Promise<{ coachId: string }>;
  searchParams: Promise<{
    week?: string | string[];
    page?: string | string[];
    q?: string | string[];
  }>;
}) {
  await requireRole("admin");
  const { coachId } = await params;
  const today = businessDate();
  const query = adminWeekQuery(await searchParams, today);
  const data = await loadAdminCoach(
    coachId,
    query.week,
    query.search,
    query.page,
  );
  if (!data)
    return (
      <DataLoadError message="לא הצלחנו לטעון את נתוני הסטודנט המלווה. נסו שוב." />
    );
  const path = `/admin/coaches/${coachId}`;
  return (
    <div className="space-y-6">
      <Link
        href={weekHref("/admin", query.week)}
        className="inline-flex min-h-12 items-center underline focus-visible:outline-2 focus-visible:outline-ring"
      >
        חזרה לסקירת המערכת
      </Link>
      <header>
        <h1 className="text-2xl font-bold">{data.coach.full_name}</h1>
        <p dir="ltr" className="mt-2 break-all text-end text-muted-foreground">
          {data.coach.email}
        </p>
      </header>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="coach-week" className="text-lg font-semibold">
            פעילות בשבוע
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
          href={(target) => weekHref(path, target, 1, query.search)}
        />
      </div>
      {data.coach.trainee_count === 0 ? (
        <p className="rounded-2xl border bg-card p-6">
          לסטודנט המלווה הזה עדיין אין מתאמנים.
        </p>
      ) : (
        <>
          <section aria-labelledby="coach-week" className="space-y-3">
            <AnalyticsMetrics metrics={data.coach} weekly />
          </section>
          <section aria-labelledby="trainees-heading" className="space-y-4">
            <h2 id="trainees-heading" className="text-xl font-bold">
              מתאמנים
            </h2>
            <AnalyticsSearch
              path={path}
              week={query.week}
              search={query.search}
              label="חיפוש מתאמן לפי שם או אימייל"
            />
            {data.trainees.length === 0 ? (
              <p>לא נמצאו מתאמנים להצגה בעמוד זה.</p>
            ) : (
              <TraineeAnalyticsList
                trainees={data.trainees}
                coachId={coachId}
                today={data.today}
                week={query.week}
              />
            )}
            <AnalyticsPagination
              path={path}
              week={query.week}
              search={query.search}
              page={query.page}
              total={data.total}
            />
          </section>
        </>
      )}
      <DeletePerson
        personId={coachId}
        name={data.coach.full_name}
        kind="coach"
        traineeCount={data.coach.trainee_count}
        redirectTo="/admin"
      />
    </div>
  );
}
