"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, HelpCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDateTime, type Resolution } from "@/lib/weekly/model";

/**
 * Administrator's one-click day check: yellow "?" = not checked, green ✓ = checked.
 * Clicking toggles it at once (like day edits: "שומר…" until the server
 * confirms, then "נשמר · מתעדכן…" until the refreshed data agrees); a failure
 * reverts it.
 */
export function DayCheck({
  traineeId,
  date,
  checked,
}: {
  traineeId: string;
  date: string;
  checked?: Resolution;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // Local value until the refreshed page data agrees with it.
  const [local, setLocal] = useState<boolean | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const on = local ?? !!checked;
  if (saved && local === !!checked) {
    setLocal(null);
    setSaved(false);
  }
  const busy = local !== null;
  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        aria-pressed={on}
        aria-label="היום נבדק"
        disabled={busy}
        title={
          checked
            ? `נבדק ע״י ${checked.resolved_by_name} · ${formatDateTime(checked.resolved_at)}`
            : "סימון היום כנבדק"
        }
        className={cn(
          "inline-flex size-8 items-center justify-center rounded-md border transition-colors disabled:cursor-wait",
          on
            ? "border-success bg-success text-white"
            : "border-warning bg-warning-soft text-warning-strong",
        )}
        onClick={() => {
          const next = !on;
          setError("");
          setLocal(next);
          startTransition(async () => {
            try {
              const { setDayChecked } = await import("@/app/weekly/actions");
              const result = await setDayChecked({
                trainee_id: traineeId,
                date,
                checked: next,
              });
              if (!result.ok) {
                setLocal(null);
                setError(result.message);
                return;
              }
              setSaved(true);
              router.refresh();
            } catch {
              setLocal(null);
              setError("הסימון לא נשמר. נסו שוב.");
            }
          });
        }}
      >
        {on ? (
          <Check className="size-4" aria-hidden="true" />
        ) : (
          <HelpCircle className="size-4" aria-hidden="true" />
        )}
      </button>
      {busy && (
        <span className="text-[11px] text-muted-foreground" role="status">
          {pending || !saved ? "שומר…" : "נשמר · מתעדכן…"}
        </span>
      )}
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      )}
    </span>
  );
}
