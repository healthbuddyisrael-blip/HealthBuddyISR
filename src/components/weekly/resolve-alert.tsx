"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AlertType } from "@/lib/weekly/model";

/**
 * Administrator approval of one alert occurrence. Two steps (open → confirm)
 * with an optional reason; success is shown only after the server confirmed.
 */
export function ResolveAlert({
  traineeId,
  date,
  types,
  label,
  description,
}: {
  traineeId: string;
  /** Day (missing data) or reporting-week Sunday (weekly alerts). */
  date: string;
  types: AlertType[];
  label: string;
  description: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  if (!open)
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => {
          setError("");
          setOpen(true);
        }}
      >
        <ShieldCheck aria-hidden="true" />
        {label}
      </Button>
    );
  return (
    <form
      className="w-full space-y-2 rounded-xl border bg-muted/40 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError("");
        startTransition(async () => {
          try {
            const { resolveAlerts } = await import("@/app/weekly/actions");
            const result = await resolveAlerts({
              trainee_id: traineeId,
              occurrence_date: date,
              alert_types: types,
              reason,
            });
            if (!result.ok) {
              setError(result.message);
              return;
            }
            setOpen(false);
            router.refresh();
          } catch {
            setError("האישור לא נשמר. נסו שוב.");
          }
        });
      }}
    >
      <p className="text-sm">{description}</p>
      <label className="block">
        <span className="field-label">סיבה (לא חובה)</span>
        <textarea
          className="textarea-field"
          rows={2}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          disabled={pending}
        />
      </label>
      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "שומר…" : "אישור"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={pending}
          onClick={() => setOpen(false)}
        >
          ביטול
        </Button>
      </div>
    </form>
  );
}
