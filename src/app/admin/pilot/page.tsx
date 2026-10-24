import Link from "next/link";
import Form from "next/form";
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { businessDate } from "@/lib/steps/model";
import { historyPage } from "@/lib/coaching/model";
import {
  cohortSummary,
  matchesFilter,
  statusFilters,
  statusFor,
  weekParam,
  type StatusFilter,
} from "@/lib/weekly/model";
import { loadWeeklyAlerts, loadWeeklyStatuses } from "@/lib/weekly/server";
import { PilotEnrollment } from "@/components/pilot/enrollment";
import { PilotOverviewTable } from "@/components/pilot/overview";
import { loadPilotOverview } from "@/lib/pilot/server";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { DataLoadError } from "@/components/shared/data-load-error";
import { Pagination } from "@/components/shared/pagination";
import { WeekNav } from "@/components/weekly/week-nav";
import { DayLegend } from "@/components/weekly/day-strip";
import {
  AlertsPanel,
  CoachBreakdown,
  OversightSummary,
  WeeklyTable,
} from "@/components/admin/weekly-oversight";
import { cn } from "@/lib/utils";

export default async function AdminPilotPage({
  searchParams,
}: {
  searchParams: Promise<{
    reportWeek?: string;
    page?: string;
    q?: string;
    coach?: string;
    filter?: string;
  }>;
}) {
  await requireRole("admin");
  const query = await searchParams;
  const today = businessDate();
  const week = weekParam(query.reportWeek, today);
  const page = historyPage(query.page);
  const coach = z.uuid().safeParse(query.coach).success
    ? query.coach
    : undefined;
  const filter: StatusFilter =
    statusFilters.find(([key]) => key === query.filter)?.[0] ?? "all";
  const client = await createClient();
  const search = typeof query.q === "string" ? query.q.slice(0, 100) : "";
  let profiles = client
    .from("profiles")
    .select("id,full_name")
    .eq("role", "trainee")
    .order("full_name")
    .limit(25);
  if (search)
    profiles = profiles.ilike(
      "full_name",
      `%${search.replace(/[%_\\]/g, "")}%`,
    );
  const since = new Date(
    new Date(`${today}T12:00:00Z`).getTime() - 56 * 86400000,
  )
    .toISOString()
    .slice(0, 10);
  const [data, cohort, alerts, options, detailed] = await Promise.all([
    loadWeeklyStatuses(week, coach),
    coach ? loadWeeklyStatuses(week) : null,
    loadWeeklyAlerts(since),
    profiles,
    loadPilotOverview(week, page, coach),
  ]);
  if (!data || !alerts || options.error)
    return <DataLoadError message="לא הצלחנו לטעון את הדיווחים השבועיים." />;
  const enrollment = options.data.length
    ? await client
        .from("pilot_participants")
        .select("trainee_id,starts_on,ends_on")
        .in(
          "trainee_id",
          options.data.map((p) => p.id),
        )
    : { data: [], error: null };
  if (enrollment.error)
    return <DataLoadError message="לא הצלחנו לטעון את שיוכי הפיילוט." />;
  const enrollmentOptions = options.data.map((p) => ({
    ...p,
    membership:
      (enrollment.data ?? []).find((m) => m.trainee_id === p.id) ?? null,
  }));
  const all = data.trainees.map((row) => ({
    row,
    status: statusFor(row, week, today),
  }));
  const matched = all
    .filter(({ status }) => matchesFilter(status, filter))
    .sort(
      (a, b) =>
        Number(b.status.medical) - Number(a.status.medical) ||
        Number(b.status.attention) - Number(a.status.attention) ||
        a.row.trainee_name.localeCompare(b.row.trainee_name, "he"),
    );
  const pageRows = matched.slice((page - 1) * 25, page * 25);
  const summary = cohortSummary(data.trainees, week, today);
  const params = (extra: Record<string, string>) =>
    `/admin/pilot?${new URLSearchParams({
      reportWeek: week,
      ...(coach ? { coach } : {}),
      ...(filter !== "all" ? { filter } : {}),
      ...extra,
    })}`;
  const coachName = coach
    ? data.trainees.find((t) => t.coach_id === coach)?.coach_name
    : null;
  return (
    <div className="space-y-6">
      <PageHeader
        title="דיווחים שבועיים"
        description="שלמות הדיווח, כיסוי ימי הדיווח ושיחות שהתקיימו מוצגים בנפרד. לחיצה על מתאמן פותחת את הדיווח השבועי שלו."
      />
      <WeekNav
        week={week}
        today={today}
        href={(w) =>
          `/admin/pilot?${new URLSearchParams({ reportWeek: w, ...(coach ? { coach } : {}), ...(filter !== "all" ? { filter } : {}) })}`
        }
      />
      <OversightSummary summary={summary} />
      <AlertsPanel alerts={alerts} />
      <section aria-labelledby="table-heading" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="table-heading" className="text-lg font-semibold">
              מתאמנים
              {coachName && (
                <span className="font-normal text-muted-foreground">
                  {" "}
                  · <bdi>{coachName}</bdi>{" "}
                  <Link
                    href={`/admin/pilot?${new URLSearchParams({ reportWeek: week })}`}
                    className="text-sm text-primary hover:underline"
                  >
                    (כל הסטודנטים המלווים)
                  </Link>
                </span>
              )}
            </h2>
            <DayLegend className="mt-1" />
          </div>
          <nav aria-label="סינון לפי מצב" className="flex flex-wrap gap-1.5">
            {statusFilters.map(([key, label]) => (
              <Link
                key={key}
                href={params({ filter: key, page: "1" })}
                aria-current={filter === key ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-9 items-center rounded-full border bg-card px-3 text-[13px] font-medium text-muted-foreground hover:text-foreground",
                  filter === key && "border-primary bg-accent text-info",
                )}
              >
                {label}
              </Link>
            ))}
          </nav>
        </div>
        <WeeklyTable rows={pageRows} week={week} />
        <Pagination
          label="עמודי מתאמנים"
          previous={page > 1 ? params({ page: String(page - 1) }) : undefined}
          next={
            matched.length > page * 25
              ? params({ page: String(page + 1) })
              : undefined
          }
        />
      </section>
      <CoachBreakdown
        rows={(cohort ?? data).trainees.map((row) => ({
          row,
          status: statusFor(row, week, today),
        }))}
        week={week}
      />
      {detailed && (
        <details className="rounded-2xl border bg-card p-4 shadow-[var(--shadow-card)] sm:p-5">
          <summary className="font-semibold">
            נתונים מפורטים: תזמון הגשה, אימות צילומים, ייחוס ודיווח שבועי
            היסטורי
          </summary>
          <div className="mt-4">
            <PilotOverviewTable
              data={detailed}
              admin
              today={today}
              page={page}
              embedded
            />
          </div>
        </details>
      )}
      <Card>
        <CardHeader
          title="שיוך משתתפים לדיווח השבועי"
          description="שיוך יוצר חובת דיווח החל מיום ראשון שנבחר. אין יצירה של נתונים קיימים."
        />
        <CardBody className="space-y-3">
          <Form
            action="/admin/pilot"
            className="flex flex-wrap items-end gap-2"
          >
            <input type="hidden" name="reportWeek" value={week} />
            <label className="min-w-48 flex-1">
              <span className="field-label">
                חיפוש משתתף לשיוך (עד 25 תוצאות)
              </span>
              <Input name="q" defaultValue={search} />
            </label>
            <Button variant="outline">חיפוש</Button>
          </Form>
          <PilotEnrollment options={enrollmentOptions} start={week} />
        </CardBody>
      </Card>
    </div>
  );
}
