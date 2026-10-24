import { DataLoadError } from "@/components/shared/data-load-error";
import { TraineeDashboard } from "@/components/steps/trainee-dashboard";
import { requireRole } from "@/lib/auth/session";
import { businessDate, selectedWeek } from "@/lib/steps/model";
import { dailyWeek } from "@/lib/pilot/daily";
import { loadDashboard } from "@/lib/steps/server";
import { pilotMembership } from "@/lib/pilot/server";
import { WeeklyReportPage } from "@/components/weekly/weekly-report-page";
import Link from "next/link";
import { Hourglass } from "lucide-react";
import { baselineStatus } from "@/lib/activity/server";

export default async function TraineePage({
  searchParams,
}: {
  searchParams: Promise<{
    week?: string | string[];
    month?: string | string[];
    reportWeek?: string | string[];
    reportPage?: string | string[];
  }>;
}) {
  const profile = await requireRole("trainee");
  const today = businessDate();
  const search = await searchParams;
  // Reporting opens once an admin or the student companion saved the
  // pre-program baseline (enforced by the database as well).
  const baseline = await baselineStatus([profile.id]);
  if (!baseline)
    return <DataLoadError message="לא הצלחנו לטעון את הדף. נסו שוב." />;
  if (!baseline.has(profile.id))
    return <BaselinePending name={profile.full_name} />;
  const member = await pilotMembership(profile.id);
  if (
    member &&
    ((member.starts_on <= today &&
      (!member.ends_on || member.ends_on >= today)) ||
      search.reportWeek !== undefined)
  ) {
    // Trainees report day by day, so their default is the current week.
    return (
      <WeeklyReportPage
        traineeId={profile.id}
        week={dailyWeek(search.reportWeek, today)}
        role="trainee"
        basePath="/app"
        progressHref="/app/progress"
      />
    );
  }
  const week = selectedWeek(search.week, today, search.month);
  const data = await loadDashboard(profile.id, week, today);
  if (!data)
    return <DataLoadError message="לא הצלחנו לטעון את הצעדים. נסו שוב." />;
  return (
    <div className="space-y-10">
      {member && (
        <Link
          href={`/app?reportWeek=${member.starts_on}`}
          className="underline"
        >
          דיווחי הפיילוט הקודמים
        </Link>
      )}
      <Link
        href="/app/progress"
        className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4"
      >
        ההתקדמות שלי
      </Link>
      <TraineeDashboard name={profile.full_name} week={week} {...data} />
    </div>
  );
}

function BaselinePending({ name }: { name: string }) {
  return (
    <div className="mx-auto max-w-xl space-y-4 rounded-2xl border bg-card p-6 text-center shadow-[var(--shadow-card)]">
      <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-accent text-info">
        <Hourglass className="size-7" aria-hidden="true" />
      </div>
      <h1 className="text-2xl font-bold">שלום, {name}</h1>
      <p className="text-lg">הדיווח ייפתח בקרוב.</p>
      <p className="text-base text-muted-foreground">
        לפני שמתחילים, הסטודנט המלווה שלך יזין כמה צעדים ואימונים עשית בשבוע
        לפני התוכנית. כך נוכל להראות לך את ההתקדמות שלך. מיד אחרי זה אפשר יהיה
        לדווח כאן.
      </p>
    </div>
  );
}
