import { notFound } from "next/navigation";
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { businessDate } from "@/lib/steps/model";
import { weekParam } from "@/lib/weekly/model";
import { baselineStatus } from "@/lib/activity/server";
import { WeeklyReportPage } from "@/components/weekly/weekly-report-page";
import { BaselineOnboarding } from "@/components/activity/baseline-onboarding";
import { DataLoadError } from "@/components/shared/data-load-error";

export default async function AdminPilotDetail({
  params,
  searchParams,
}: {
  params: Promise<{ traineeId: string }>;
  searchParams: Promise<{ reportWeek?: string; reportPage?: string }>;
}) {
  await requireRole("admin");
  const { traineeId } = await params;
  if (!z.uuid().safeParse(traineeId).success) notFound();
  const query = await searchParams;
  const week = weekParam(query.reportWeek, businessDate());
  const baseline = await baselineStatus([traineeId]);
  if (!baseline)
    return <DataLoadError message="לא הצלחנו לבדוק את נתוני הבסיס. נסו שוב." />;
  // Same weekly report as the coach; the admin view is read-only apart from the
  // existing evidence verification permission. Without a baseline the admin may
  // save it here; everything else stays read-only until then.
  return (
    <div className="space-y-8">
      {!baseline.has(traineeId) && (
        <BaselineOnboarding traineeId={traineeId} audience="admin" />
      )}
      <WeeklyReportPage
        traineeId={traineeId}
        week={week}
        role="admin"
        basePath={`/admin/pilot/${traineeId}`}
        backHref={`/admin/pilot?reportWeek=${week}`}
        progressHref={`/admin/pilot/${traineeId}/progress`}
      />
    </div>
  );
}
