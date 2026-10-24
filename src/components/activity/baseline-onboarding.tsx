import Link from "next/link";
import { ArrowRight, Lock } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { pilotMembership } from "@/lib/pilot/server";
import { BaselineForm } from "./baseline-form";

/**
 * Mandatory onboarding while the trainee has no saved baseline. The student
 * companion sees only this screen for the trainee; an admin sees it above the
 * read-only trainee data. The database enforces the same rule for every write
 * path (trainee, companion and admin); this screen explains it instead of
 * presenting unexplained disabled controls.
 */
export async function BaselineOnboarding({
  traineeId,
  audience = "coach",
  backHref = "/coach",
}: {
  traineeId: string;
  audience?: "coach" | "admin";
  backHref?: string;
}) {
  const client = await createClient();
  const [profile, member] = await Promise.all([
    client
      .from("profiles")
      .select("full_name")
      .eq("id", traineeId)
      .maybeSingle(),
    pilotMembership(traineeId),
  ]);
  const name = (profile.data?.full_name as string | undefined) ?? undefined;
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {audience === "coach" && (
        <Link
          href={backHref}
          className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowRight className="size-4" aria-hidden="true" />
          למתאמנים שלי
        </Link>
      )}
      <div
        role="note"
        className="flex gap-3 rounded-2xl border border-warning/40 bg-warning-soft p-4 text-warning-strong"
      >
        <Lock className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <div className="space-y-1 text-sm">
          <p className="text-base font-semibold">
            לפני שמתחילים: יש להגדיר את נתוני הבסיס של המתאמן
          </p>
          {audience === "coach" ? (
            <p>
              עד לשמירת נתוני הבסיס לא ניתן לדווח צעדים ואימונים, להעלות צילומי
              מסך, לתעד שיחות שבועיות או לשנות יעדים עבור מתאמן זה, וגם המתאמן
              עצמו לא יכול לדווח. שאר המתאמנים שלך זמינים כרגיל.
            </p>
          ) : (
            <p>
              נתוני הבסיס נשמרים על ידי מנהל או הסטודנט המלווה המשויך. עד אז אין
              אפשרות להזין נתונים עבור מתאמן זה (דיווחים, צילומים, שיחות, יעדים
              ואימות צילומים) — לא למתאמן, לא לסטודנט המלווה ולא למנהל. הנתונים
              הקיימים מוצגים לקריאה בלבד.
            </p>
          )}
        </div>
      </div>
      <BaselineForm
        traineeId={traineeId}
        traineeName={name}
        defaultStart={member?.starts_on}
        defaultEnd={member?.ends_on ?? undefined}
      />
    </div>
  );
}
