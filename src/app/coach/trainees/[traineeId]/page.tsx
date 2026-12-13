import { DataLoadError } from "@/components/shared/data-load-error";
import { TraineeDetail } from "@/components/coach/trainee-detail";
import { requireRole } from "@/lib/auth/session";
import { loadCoachDetail } from "@/lib/coach/server";
import { businessDate, selectedWeek } from "@/lib/steps/model";
import { historyPage } from "@/lib/coaching/model";
import { pilotMembership } from "@/lib/pilot/server";
import { defaultReportWeek } from "@/lib/weekly/model";
import { WeeklyReportPage } from "@/components/weekly/weekly-report-page";
import { createClient } from "@/lib/supabase/server";
import { notFound } from "next/navigation";
import Link from "next/link";
import { z } from "zod";
import { baselineStatus } from "@/lib/activity/server";
import { BaselineOnboarding } from "@/components/activity/baseline-onboarding";

export default async function TraineeDetailsPage({
  params,
  searchParams,
}: {
  params: Promise<{ traineeId: string }>;
  searchParams: Promise<{
    month?: string | string[];
    week?: string | string[];
    callsPage?: string | string[];
    reportWeek?: string | string[];
    reportPage?: string | string[];
  }>;
}) {
  const coach = await requireRole("coach");
  const { traineeId } = await params;
  const today = businessDate();
  const search = await searchParams;
  if (!z.uuid().safeParse(traineeId).success) notFound();
  const client = await createClient();
  const ownership = await client
    .from("coach_trainees")
    .select("trainee_id")
    .eq("coach_id", coach.id)
    .eq("trainee_id", traineeId)
    .maybeSingle();
  if (ownership.error)
    return <DataLoadError message="לא הצלחנו לבדוק את שיוך המתאמן." />;
  if (!ownership.data) notFound();
  // Mandatory onboarding: no reporting/coaching screens until the baseline
  // exists (also enforced by the database for every write path).
  const baseline = await baselineStatus([traineeId]);
  if (!baseline)
    return <DataLoadError message="לא הצלחנו לבדוק את נתוני הבסיס. נסו שוב." />;
  if (!baseline.has(traineeId))
    return <BaselineOnboarding traineeId={traineeId} />;
  const member = await pilotMembership(traineeId);
  // Every enrolled trainee uses the weekly report, whatever the programme
  // dates: days outside the programme are shown as not required.
  if (member) {
    const week = defaultReportWeek(search.reportWeek, today, member.starts_on);
    return (
      <WeeklyReportPage
        traineeId={traineeId}
        week={week}
        role="coach"
        basePath={`/coach/trainees/${traineeId}`}
        backHref={`/coach?week=${week}`}
        progressHref={`/coach/trainees/${traineeId}/progress`}
      />
    );
  }
  const week = selectedWeek(search.week, today, search.month);
  const data = await loadCoachDetail(
    traineeId,
    week,
    today,
    historyPage(search.callsPage),
  );
  if (!data)
    return <DataLoadError message="לא הצלחנו לטעון את פרטי המתאמן. נסו שוב." />;
  return (
    <div className="space-y-10">
      <Link
        href={`/coach/trainees/${traineeId}/progress`}
        className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4"
      >
        התקדמות שבועית
      </Link>
      <TraineeDetail traineeId={traineeId} week={week} {...data} />
    </div>
  );
}
