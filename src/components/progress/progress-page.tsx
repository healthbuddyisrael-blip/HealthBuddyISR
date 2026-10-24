import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { DataLoadError } from "@/components/shared/data-load-error";
import { createClient } from "@/lib/supabase/server";
import { WeeklyProgressSection } from "./weekly-progress-section";
import type { ProgressAudience } from "./weekly-progress";

/**
 * Stand-alone weekly-progress page shared by the trainee, student companion
 * and admin routes. Callers verify role/assignment first; the profile read is
 * RLS-restricted as well.
 */
export async function ProgressPage({
  traineeId,
  audience,
  backHref,
  backLabel,
}: {
  traineeId: string;
  audience: ProgressAudience;
  backHref: string;
  backLabel: string;
}) {
  const client = await createClient();
  const profile = await client
    .from("profiles")
    .select("full_name,role")
    .eq("id", traineeId)
    .maybeSingle();
  if (profile.error)
    return <DataLoadError message="לא הצלחנו לטעון את פרטי המתאמן. נסו שוב." />;
  if (!profile.data || profile.data.role !== "trainee") notFound();
  return (
    <div className="space-y-4">
      <Link
        href={backHref}
        className="inline-flex min-h-11 items-center gap-1 text-base text-muted-foreground hover:text-foreground"
      >
        <ArrowRight className="size-4" aria-hidden="true" />
        {backLabel}
      </Link>
      {audience === "staff" && (
        <p className="text-sm font-medium text-muted-foreground">
          <bdi>{profile.data.full_name}</bdi>
        </p>
      )}
      <WeeklyProgressSection traineeId={traineeId} audience={audience} />
    </div>
  );
}
