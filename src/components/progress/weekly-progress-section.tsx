import { DataLoadError } from "@/components/shared/data-load-error";
import { loadWeeklyProgress } from "@/lib/progress/server";
import { WeeklyProgressView, type ProgressAudience } from "./weekly-progress";

/**
 * Server entry point used by the trainee, student companion and admin screens.
 * The caller has already verified the viewer's role/assignment; the reads are
 * additionally RLS-restricted.
 */
export async function WeeklyProgressSection({
  traineeId,
  audience,
  title = audience === "trainee" ? "ההתקדמות שלי" : "התקדמות שבועית",
}: {
  traineeId: string;
  audience: ProgressAudience;
  title?: string;
}) {
  const progress = await loadWeeklyProgress(traineeId);
  if (!progress)
    return (
      <DataLoadError message="לא הצלחנו לטעון את נתוני ההתקדמות. נסו שוב." />
    );
  return (
    <WeeklyProgressView
      key={`${progress.today}:${progress.weeks.length}`}
      progress={progress}
      audience={audience}
      title={title}
    />
  );
}
