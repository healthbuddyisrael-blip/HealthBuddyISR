import * as React from "react";
import { cn } from "@/lib/utils";

/** Compact metric: label above, one prominent value, optional hint. */
export function Stat({
  label,
  value,
  hint,
  icon: Icon,
  tone,
  className,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  tone?: "default" | "success" | "warning" | "critical";
  className?: string;
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-2xl border bg-card p-4 shadow-[var(--shadow-card)]",
        className,
      )}
    >
      <dt className="flex items-start gap-1.5 text-[13px] text-muted-foreground">
        {Icon && <Icon className="size-4 shrink-0" aria-hidden="true" />}
        <span className="leading-snug">{label}</span>
      </dt>
      <dd
        className={cn(
          "num mt-1 text-2xl font-semibold tracking-tight",
          tone === "success" && "text-success-strong",
          tone === "warning" && "text-warning-strong",
          tone === "critical" && "text-critical",
        )}
      >
        {value}
      </dd>
      {hint && <dd className="mt-0.5 text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}
