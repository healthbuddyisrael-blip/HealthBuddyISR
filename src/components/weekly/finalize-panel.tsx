"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CircleCheck, CircleDashed, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  dayRef,
  formatDateTime,
  formatDayMonth,
  type FinalizationFact,
  type WeeklyStatus,
} from "@/lib/weekly/model";

export function FinalizePanel({
  traineeId,
  week,
  status,
  finalization,
  canFinalize,
  showConversation,
}: {
  traineeId: string;
  week: string;
  status: WeeklyStatus;
  finalization: FinalizationFact | null;
  canFinalize: boolean;
  showConversation: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [acknowledged, setAcknowledged] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const gaps = status.unreported;
  const checks: { ok: boolean; label: string }[] = [
    {
      ok: status.ended,
      label: status.ended
        ? "השבוע הסתיים"
        : "אפשר לסגור אחרי סוף השבוע (מוצאי שבת)",
    },
    ...(status.missingEvidence.length
      ? status.issues
          .filter((i) => i.startsWith("חסר צילום"))
          .map((label) => ({ ok: false, label }))
      : [{ ok: true, label: "לכל יום שדווח יש צילום מסך" }]),
    ...(showConversation
      ? [
          status.conversation === "none"
            ? { ok: false, label: "חסר תיעוד שיחה שבועית" }
            : {
                ok: true,
                label:
                  status.conversation === "held"
                    ? "השיחה השבועית תועדה"
                    : "תועד שהשיחה לא התקיימה",
              },
        ]
      : []),
  ];
  const ready = status.canFinalize && (gaps.length === 0 || acknowledged);
  const finalize = () =>
    startTransition(async () => {
      const { finalizeWeeklyReport } = await import("@/app/weekly/actions");
      const result = await finalizeWeeklyReport({
        trainee_id: traineeId,
        week_start: week,
        acknowledged_missing: gaps,
        revision: finalization?.revision ?? null,
      });
      setMessage(result.message);
      setFailed(!result.ok);
      router.refresh();
    });
  return (
    <div className="space-y-4">
      {finalization && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted/60 p-3 text-sm">
          <Badge
            tone={
              status.valid
                ? status.primary === "completed"
                  ? "success"
                  : "warning"
                : "warning"
            }
          >
            {status.valid ? status.label : "נדרשת סגירה מחדש"}
          </Badge>
          <span className="num text-muted-foreground">
            נסגר {formatDateTime(finalization.finalized_at)} ·{" "}
            <bdi>{finalization.finalized_by_name}</bdi>
            {finalization.revision > 1 &&
              ` · סגירה מס׳ ${finalization.revision}`}
          </span>
          {status.modifiedAfter && status.valid && (
            <Badge tone="neutral">עודכן אחרי הסגירה</Badge>
          )}
        </div>
      )}
      <ul className="space-y-2" aria-label="דרישות לסגירת השבוע">
        {checks.map((c) => (
          <li key={c.label} className="flex items-start gap-2 text-sm">
            {c.ok ? (
              <CircleCheck
                className="mt-0.5 size-4 shrink-0 text-success"
                aria-hidden="true"
              />
            ) : (
              <TriangleAlert
                className="mt-0.5 size-4 shrink-0 text-warning"
                aria-hidden="true"
              />
            )}
            <span className={c.ok ? "" : "font-medium text-warning-strong"}>
              <span className="sr-only">{c.ok ? "הושלם: " : "חסר: "}</span>
              {c.label}
            </span>
          </li>
        ))}
        <li className="flex items-start gap-2 text-sm">
          <CircleDashed
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <span>
            <span className="num font-medium">
              {status.reported}/{status.expected}
            </span>{" "}
            ימים דווחו
            {gaps.length > 0 &&
              ` · ללא דיווח: ${gaps.map((d) => `${dayRef(d)} (${formatDayMonth(d)})`).join(", ")}`}
          </span>
        </li>
      </ul>
      {canFinalize && status.canFinalize && gaps.length > 0 && (
        <label className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-soft/60 p-3 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-[var(--primary)]"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.currentTarget.checked)}
          />
          <span>
            אני מאשר/ת שלא התקבלו נתונים ל-{gaps.length} ימים. השבוע ייסגר
            כ״נסגר עם חוסרים״ והכיסוי{" "}
            <span className="num">
              {status.reported}/{status.expected}
            </span>{" "}
            יוצג למנהל.
          </span>
        </label>
      )}
      {canFinalize && (
        <Button
          type="button"
          size="lg"
          onClick={finalize}
          disabled={pending || !ready}
          className="w-full sm:w-auto"
        >
          {pending
            ? "סוגר…"
            : finalization
              ? "סגירה מחדש של הדיווח"
              : "סגירת הדיווח השבועי"}
        </Button>
      )}
      {message && (
        <p
          role={failed ? "alert" : "status"}
          className={
            failed ? "text-sm text-destructive" : "text-sm text-success-strong"
          }
        >
          {message}
        </p>
      )}
    </div>
  );
}
