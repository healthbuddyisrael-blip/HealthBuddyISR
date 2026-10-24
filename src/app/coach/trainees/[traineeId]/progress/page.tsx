import { notFound } from "next/navigation";
import { z } from "zod";
import { DataLoadError } from "@/components/shared/data-load-error";
import { ProgressPage } from "@/components/progress/progress-page";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

export default async function CoachTraineeProgressPage({
  params,
}: {
  params: Promise<{ traineeId: string }>;
}) {
  const coach = await requireRole("coach");
  const { traineeId } = await params;
  if (!z.uuid().safeParse(traineeId).success) notFound();
  // Same assignment check as the trainee detail page.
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
  return (
    <ProgressPage
      traineeId={traineeId}
      audience="staff"
      backHref={`/coach/trainees/${traineeId}`}
      backLabel="חזרה לדיווח השבועי"
    />
  );
}
