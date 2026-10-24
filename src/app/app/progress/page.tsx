import { ProgressPage } from "@/components/progress/progress-page";
import { requireRole } from "@/lib/auth/session";

export default async function TraineeProgressPage() {
  const profile = await requireRole("trainee");
  return (
    <ProgressPage
      traineeId={profile.id}
      audience="trainee"
      backHref="/app"
      backLabel="חזרה לדיווח שלי"
    />
  );
}
