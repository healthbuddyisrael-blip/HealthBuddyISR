import Link from "next/link";
import Form from "next/form";
import {
  CircleCheck,
  ClipboardList,
  Search,
  TriangleAlert,
  UserPlus,
  Users,
} from "lucide-react";
import { DataLoadError } from "@/components/shared/data-load-error";
import { Pagination } from "@/components/shared/pagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Stat } from "@/components/ui/stat";
import { EmptyState } from "@/components/ui/empty-state";
import { DayLegend } from "@/components/weekly/day-strip";
import { WeekNav } from "@/components/weekly/week-nav";
import {
  DailyTraineeCard,
  TraineeWeekCard,
} from "@/components/coach/weekly-dashboard";
import { requireRole } from "@/lib/auth/session";
import { coachQuery } from "@/lib/coach/model";
import { loadCoachDashboard } from "@/lib/coach/server";
import { businessDate } from "@/lib/steps/model";
import {
  cohortSummary,
  formatWeekRange,
  statusFor,
  weekKind,
  weekParam,
  type PrimaryState,
} from "@/lib/weekly/model";
import { loadDailyOverviewRows, loadWeeklyStatuses } from "@/lib/weekly/server";
import { baselineStatus } from "@/lib/activity/server";
import { loadReviewPolicy } from "@/lib/pilot/server";

// Most urgent first: what the coach should act on today.
const order: Record<PrimaryState, number> = {
  awaiting_evidence: 0,
  awaiting_conversation: 1,
  not_started: 2,
  ready: 3,
  in_progress: 4,
  closed_with_gaps: 5,
  gaps_approved: 5,
  completed: 6,
};

export default async function CoachPage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string | string[];
    q?: string | string[];
    week?: string | string[];
  }>;
}) {
  await requireRole("coach");
  const query = await searchParams;
  const { page, search } = coachQuery(query);
  const today = businessDate();
  const week = weekParam(query.week, today);
  const [data, statuses, extras, reviewRequired] = await Promise.all([
    loadCoachDashboard(page, search),
    loadWeeklyStatuses(week),
    loadDailyOverviewRows(week),
    loadReviewPolicy(),
  ]);
  const href = (target: string) =>
    `/coach?${new URLSearchParams({ week: target, ...(search ? { q: search } : {}) })}`;
  const pageHref = (value: number) =>
    `/coach?${new URLSearchParams({ page: String(value), q: search, week })}`;
  const needle = search.toLocaleLowerCase("he-IL");
  const rows = (statuses?.trainees ?? []).filter(
    (r) =>
      !needle || r.trainee_name.toLocaleLowerCase("he-IL").includes(needle),
  );
  const cards = rows
    .map((row) => ({ row, status: statusFor(row, week, today) }))
    .sort(
      (a, b) =>
        Number(b.status.medical) - Number(a.status.medical) ||
        order[a.status.primary] - order[b.status.primary] ||
        a.row.trainee_name.localeCompare(b.row.trainee_name, "he"),
    );
  const summary = cohortSummary(rows, week, today);
  const pilotIds = new Set((statuses?.trainees ?? []).map((r) => r.trainee_id));
  const others = (data?.trainees ?? []).filter(
    (t) => !pilotIds.has(t.trainee_id),
  );
  const kind = weekKind(week, today);
  // Per-trainee onboarding state; a failed read never hides the requirement
  // (the database refuses writes without a baseline either way).
  const withBaseline = await baselineStatus([
    ...rows.map((r) => r.trainee_id),
    ...others.map((t) => t.trainee_id),
  ]);
  const missing = (id: string) => !withBaseline?.has(id);
  return (
    <div className="space-y-6">
      <PageHeader
        title="המתאמנים שלי"
        eyebrow={
          <span className="num">
            {kind === "current"
              ? "השבוע הנוכחי"
              : kind === "previous"
                ? "שבוע הדיווח"
                : "שבוע"}{" "}
            · {formatWeekRange(week)}
          </span>
        }
        actions={
          <Button asChild variant="outline">
            <Link href="/coach/invitations">
              <UserPlus aria-hidden="true" />
              הזמנת מתאמן
            </Link>
          </Button>
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <WeekNav week={week} today={today} href={href} />
        <Form
          action="/coach"
          className="flex w-full items-center gap-2 sm:w-72"
        >
          <input type="hidden" name="week" value={week} />
          <label htmlFor="trainee-search" className="sr-only">
            חיפוש מתאמן
          </label>
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              id="trainee-search"
              type="search"
              name="q"
              defaultValue={search}
              maxLength={200}
              placeholder="חיפוש מתאמן"
              className="ps-9"
            />
          </div>
          <Button
            type="submit"
            variant="outline"
            className="sr-only focus:not-sr-only"
          >
            חיפוש
          </Button>
        </Form>
      </div>
      {!data || !statuses ? (
        <DataLoadError message="לא הצלחנו לטעון את המתאמנים. נסו שוב." />
      ) : (
        <>
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Stat
              icon={Users}
              label="מתאמנים משויכים"
              value={data.total}
              hint={`${statuses.trainees.length} בדיווח השבועי`}
            />
            <Stat
              icon={CircleCheck}
              label="דיווחים שהושלמו"
              value={`${summary.finalized}/${summary.trainees}`}
              hint={
                summary.closedWithGaps
                  ? `${summary.completed} מלאים · ${summary.closedWithGaps} נסגרו עם חוסרים`
                  : "נסגרו לשבוע זה"
              }
              tone={
                summary.trainees > 0 && summary.finalized === summary.trainees
                  ? "success"
                  : undefined
              }
            />
            <Stat
              icon={TriangleAlert}
              label="דורשים טיפול"
              value={summary.attention}
              hint="חסר צילום, שיחה או דיווח"
              tone={summary.attention ? "warning" : "success"}
            />
          </dl>
          {data.total === 0 ? (
            <EmptyState
              icon={Users}
              title={
                search
                  ? "לא נמצאו מתאמנים התואמים לחיפוש."
                  : "עדיין אין לך מתאמנים."
              }
              description={
                search ? undefined : "אפשר להזמין מתאמן חדש כדי להתחיל."
              }
              action={
                !search && (
                  <Button asChild>
                    <Link href="/coach/invitations">הזמנת מתאמן</Link>
                  </Button>
                )
              }
            />
          ) : (
            <>
              {cards.length > 0 && (
                <section aria-labelledby="weekly-heading" className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 id="weekly-heading" className="text-lg font-semibold">
                      דיווח שבועי
                    </h2>
                    <DayLegend />
                  </div>
                  <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {cards.map(({ row, status }) => (
                      <li
                        key={row.trainee_id}
                        className="flex min-w-0 [&>*]:flex-1"
                      >
                        <TraineeWeekCard
                          row={row}
                          status={status}
                          week={week}
                          extra={extras?.find(
                            (e) => e.trainee_id === row.trainee_id,
                          )}
                          baselineMissing={missing(row.trainee_id)}
                          reviewRequired={reviewRequired}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {cards.length === 0 && statuses.trainees.length === 0 && (
                <EmptyState
                  icon={ClipboardList}
                  title="אין מתאמנים בדיווח השבועי בשבוע זה"
                  description="מתאמנים מצטרפים לדיווח השבועי לאחר שיוך על ידי מנהל."
                />
              )}
              {others.length > 0 && (
                <section aria-labelledby="daily-heading" className="space-y-3">
                  <h2 id="daily-heading" className="text-lg font-semibold">
                    מעקב צעדים יומי
                  </h2>
                  <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {others.map((trainee) => (
                      <li
                        key={trainee.trainee_id}
                        className="flex min-w-0 [&>*]:flex-1"
                      >
                        <DailyTraineeCard
                          trainee={trainee}
                          today={today}
                          baselineMissing={missing(trainee.trainee_id)}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              <Pagination
                label="עמודי מתאמנים"
                previous={page > 1 ? pageHref(page - 1) : undefined}
                next={data.total > page * 25 ? pageHref(page + 1) : undefined}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
