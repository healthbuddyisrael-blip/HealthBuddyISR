import { notFound } from "next/navigation";
import { z } from "zod";
import { ProgressPage } from "@/components/progress/progress-page";
import { requireRole } from "@/lib/auth/session";

export default async function AdminTraineeProgressPage({
  params,
}: {
  params: Promise<{ traineeId: string }>;
}) {
  await requireRole("admin");
  const { traineeId } = await params;
  if (!z.uuid().safeParse(traineeId).success) notFound();
  return (
    <ProgressPage
      traineeId={traineeId}
      audience="staff"
      backHref={`/admin/pilot/${traineeId}`}
      backLabel="חזרה לדיווח השבועי"
    />
  );
}
