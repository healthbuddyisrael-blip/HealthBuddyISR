import { Check, Minus, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  dayLetter,
  dayName,
  dayStateLabel,
  formatDayMonth,
  type DayState,
  type DayStatus,
} from "@/lib/weekly/model";

const stateClass: Record<DayState, string> = {
  complete: "bg-success text-white border-success",
  missing_evidence: "bg-warning-soft text-warning-strong border-warning",
  missing_evidence_approved: "bg-muted text-muted-foreground border-input",
  not_reported: "bg-card text-muted-foreground border-input/50",
  not_reported_approved: "bg-muted text-muted-foreground border-input",
  not_required: "bg-muted text-muted-foreground/70 border-transparent",
  future: "bg-muted text-muted-foreground/60 border-dashed border-input/40",
};
export function DayMark({ state }: { state: DayState }) {
  if (state === "complete")
    return <Check className="size-3.5" aria-hidden="true" strokeWidth={3} />;
  if (state === "missing_evidence")
    return (
      <span aria-hidden="true" className="text-[13px] font-bold leading-none">
        !
      </span>
    );
  if (
    state === "missing_evidence_approved" ||
    state === "not_reported_approved"
  )
    return <ShieldCheck className="size-3.5" aria-hidden="true" />;
  return <Minus className="size-3.5" aria-hidden="true" />;
}
/** Seven compact Sunday→Saturday indicators; colour + symbol + accessible text. */
export function DayStrip({
  days,
  size = "md",
  className,
}: {
  days: DayStatus[];
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <ol
      className={cn("grid grid-cols-7 gap-1.5", className)}
      aria-label="מצב הדיווח לפי ימים"
    >
      {days.map((d) => (
        <li
          key={d.date}
          className="flex min-w-0 flex-col items-center gap-1"
          title={`${dayName(d.date)} ${formatDayMonth(d.date)} · ${dayStateLabel[d.state]}`}
        >
          <span className="text-[11px] font-medium text-muted-foreground">
            {dayLetter(d.date)}
          </span>
          <span
            className={cn(
              "flex items-center justify-center rounded-full border",
              size === "sm" ? "size-6" : "size-8",
              stateClass[d.state],
            )}
          >
            <DayMark state={d.state} />
            <span className="sr-only">
              {`${dayName(d.date)} ${formatDayMonth(d.date)}: ${dayStateLabel[d.state]}`}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}
export function DayLegend({ className }: { className?: string }) {
  const items: DayState[] = [
    "complete",
    "missing_evidence",
    "not_reported",
    "not_reported_approved",
  ];
  return (
    <ul
      className={cn(
        "flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground",
        className,
      )}
    >
      {items.map((state) => (
        <li key={state} className="flex items-center gap-1.5">
          <span
            className={cn(
              "flex size-4 items-center justify-center rounded-full border",
              stateClass[state],
            )}
          >
            <DayMark state={state} />
          </span>
          {dayStateLabel[state]}
        </li>
      ))}
    </ul>
  );
}
