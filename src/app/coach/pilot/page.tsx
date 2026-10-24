import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/session";
import { businessDate } from "@/lib/steps/model";
import { weekParam } from "@/lib/weekly/model";

// The weekly overview now lives on the coach dashboard; keep old links working.
export default async function CoachPilotPage({
  searchParams,
}: {
  searchParams: Promise<{ reportWeek?: string }>;
}) {
  await requireRole("coach");
  const { reportWeek } = await searchParams;
  redirect(`/coach?week=${weekParam(reportWeek, businessDate())}`);
}
