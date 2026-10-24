"use client";
import { WeeklyReport } from "@/components/weekly/weekly-report";
import type { PilotDetail } from "@/lib/pilot/model";

/**
 * Compatibility entry point for callers that only have the shared daily detail
 * (e.g. ReportWorkspace). Pages load the full weekly report and render
 * WeeklyReport directly with conversation and finalization data.
 */
export function DailyWorkspace({
  data,
  basePath,
  participant = false,
}: {
  data: PilotDetail;
  basePath: string;
  participant?: boolean;
}) {
  const role = participant
    ? "trainee"
    : data.daily?.admin || data.readOnly
      ? "admin"
      : "coach";
  return (
    <WeeklyReport
      detail={data}
      role={role}
      conversation={null}
      finalization={null}
      basePath={basePath}
    />
  );
}
