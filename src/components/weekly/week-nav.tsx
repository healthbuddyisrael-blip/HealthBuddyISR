import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { adjacentWeek } from "@/lib/steps/model";
import {
  currentWeek,
  formatWeekRange,
  previousReportingWeek,
  weekKind,
} from "@/lib/weekly/model";

/**
 * Week switcher. RTL: the older week is on the right (→), the newer on the left.
 * The current (in progress) and previous (to be reported on Sunday) weeks are
 * one tap away and clearly named.
 */
export function WeekNav({
  week,
  today,
  href,
  className,
}: {
  week: string;
  today: string;
  href: (week: string) => string;
  className?: string;
}) {
  const older = adjacentWeek(week, -1)!;
  const newer = adjacentWeek(week, 1)!;
  const canNewer = newer <= currentWeek(today);
  const kind = weekKind(week, today);
  const pill = (target: string, label: string, active: boolean) => (
    <Link
      href={href(target)}
      aria-current={active ? "page" : undefined}
      className={cn(
        "inline-flex min-h-9 items-center rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground",
        active && "bg-card text-foreground shadow-sm ring-1 ring-border",
      )}
    >
      {label}
    </Link>
  );
  const arrow =
    "inline-flex size-9 items-center justify-center rounded-lg border bg-card text-foreground hover:bg-muted";
  return (
    <div
      className={cn("flex flex-wrap items-center gap-2", className)}
      aria-label="בחירת שבוע"
      role="group"
    >
      <div className="inline-flex rounded-xl bg-muted p-1">
        {pill(previousReportingWeek(today), "השבוע הקודם", kind === "previous")}
        {pill(currentWeek(today), "השבוע הנוכחי", kind === "current")}
      </div>
      <div className="flex items-center gap-1">
        <Link href={href(older)} className={arrow} aria-label="שבוע קודם">
          <ChevronRight aria-hidden="true" className="size-4" />
        </Link>
        <span className="num min-w-36 px-1 text-center text-sm font-medium">
          {formatWeekRange(week)}
        </span>
        {canNewer ? (
          <Link href={href(newer)} className={arrow} aria-label="שבוע הבא">
            <ChevronLeft aria-hidden="true" className="size-4" />
          </Link>
        ) : (
          <span
            className={cn(arrow, "pointer-events-none opacity-40")}
            aria-hidden="true"
          >
            <ChevronLeft className="size-4" />
          </span>
        )}
      </div>
    </div>
  );
}
