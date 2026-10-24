import * as React from "react";
import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Clock,
  HeartPulse,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { Tone } from "@/lib/weekly/model";

const toneClass: Record<Tone, string> = {
  success: "bg-success-soft text-success-strong ring-success/20",
  warning: "bg-warning-soft text-warning-strong ring-warning/30",
  neutral: "bg-neutral-soft text-neutral-strong ring-border",
  info: "bg-info-soft text-info ring-info/15",
  critical: "bg-critical-soft text-critical ring-critical/25",
};
const toneIcon: Record<Tone, React.ComponentType<{ className?: string }>> = {
  success: CircleCheck,
  warning: CircleAlert,
  neutral: CircleDashed,
  info: Clock,
  critical: HeartPulse,
};
/** Status chip: colour is always paired with an icon and text. */
export function Badge({
  tone = "neutral",
  children,
  icon = true,
  className,
}: {
  tone?: Tone;
  children: React.ReactNode;
  icon?: boolean;
  className?: string;
}) {
  const Icon = toneIcon[tone];
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset",
        toneClass[tone],
        className,
      )}
    >
      {icon && <Icon className="size-3.5 shrink-0" aria-hidden="true" />}
      <span className="truncate">{children}</span>
    </span>
  );
}
