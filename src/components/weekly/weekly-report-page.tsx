import { History } from "lucide-react";
import { DataLoadError } from "@/components/shared/data-load-error";
import { ReportWorkspace } from "@/components/pilot/report-workspace";
import { CallHistory } from "@/components/coaching/call-history";
import { weekBounds } from "@/lib/steps/model";
import { loadWeeklyReport } from "@/lib/weekly/server";
import { WeeklyReport, type WeeklyRole } from "./weekly-report";

/** Server loader + the single weekly report used by every role. */
export async function WeeklyReportPage({
  traineeId,
  week,
  role,
  basePath,
  backHref,
  progressHref,
}: {
  traineeId: string;
  week: string;
  role: WeeklyRole;
  basePath: string;
  backHref?: string;
  progressHref?: string;
}) {
  const data = await loadWeeklyReport(traineeId, week, role === "admin");
  if (!data)
    return (
      <DataLoadError message="לא הצלחנו לטעון את הדיווח השבועי. נסו שוב." />
    );
  const { detail } = data;
  const ended = weekBounds(week).end < detail.today;
  const legacy = ended && (detail.report || role !== "trainee");
  return (
    <WeeklyReport
      key={week}
      detail={detail}
      role={role}
      viewerId={data.viewerId}
      conversation={data.conversation}
      finalization={data.finalization}
      resolutions={data.resolutions}
      basePath={basePath}
      backHref={backHref}
      progressHref={progressHref}
    >
      {(legacy || detail.calls) && (
        <details className="group rounded-2xl border bg-card p-4 shadow-[var(--shadow-card)] sm:p-5">
          <summary className="flex items-center gap-2 font-semibold">
            <History
              className="size-4 text-muted-foreground"
              aria-hidden="true"
            />
            היסטוריה ומעקב שבועי קודם
          </summary>
          <div className="mt-4 space-y-6">
            {detail.calls && <CallHistory reports={detail.calls.reports} />}
            {legacy && (
              <ReportWorkspace
                data={{
                  ...detail,
                  daily: undefined,
                  readOnly: role === "trainee" || detail.readOnly,
                }}
                basePath={basePath}
                participant={role === "trainee"}
              />
            )}
          </div>
        </details>
      )}
    </WeeklyReport>
  );
}
