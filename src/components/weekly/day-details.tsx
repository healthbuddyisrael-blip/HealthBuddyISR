"use client";
/* eslint-disable @next/next/no-img-element -- Evidence uses private short-lived URLs. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { formatSteps } from "@/lib/steps/model";
import type { DailyAudit, DailyReport } from "@/lib/pilot/daily";
import { formatDateTime } from "@/lib/weekly/model";

const reviewText = {
  pending: "ממתין לאימות",
  unreviewed: "צילום הועלה · לא נבדק ידנית",
  verified: "אומת",
  rejected: "נדחה",
  no_evidence: "ללא צילום",
} as const;
const reviewTone = {
  pending: "info",
  unreviewed: "neutral",
  verified: "success",
  rejected: "warning",
  no_evidence: "neutral",
} as const;
const roleText = (role?: string | null) =>
  role === "coach"
    ? "סטודנט מלווה"
    : role === "trainee"
      ? "מתאמן"
      : "תפקיד לא ידוע";
const answer = (v: boolean | null) =>
  v === null ? "לא ידוע" : v ? "כן" : "לא";

/** Attribution, evidence, admin verification and the immutable revision trail. */
export function DayDetails({
  report,
  audit,
  admin,
}: {
  report: DailyReport;
  audit: DailyAudit[];
  admin: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  // Page-load links expire after two minutes; never show a broken image.
  const [expired, setExpired] = useState(false);
  const status = report.reviewStatus ?? "no_evidence";
  const reviewForm = (
    <form
      className="space-y-2 rounded-lg border bg-card p-3"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        startTransition(async () => {
          const { reviewDailyEvidence } = await import("@/app/pilot/actions");
          const r = await reviewDailyEvidence({
            report_id: report.id,
            revision: report.revision,
            status: f.get("decision"),
            reason: String(f.get("reason") ?? ""),
          });
          setMessage(r.message);
          setFailed(!r.ok);
          if (r.ok) router.refresh();
        });
      }}
    >
      <p className="font-medium">בדיקת צילום (מנהל)</p>
      <div className="grid gap-2 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
        <label>
          <span className="field-label">החלטה</span>
          <select name="decision" className="select-field">
            <option value="verified">אימות</option>
            <option value="rejected">דחייה</option>
          </select>
        </label>
        <label>
          <span className="field-label">הסבר (נדרש לדחייה)</span>
          <Input name="reason" maxLength={500} />
        </label>
        <Button disabled={pending}>שמירה</Button>
      </div>
    </form>
  );
  return (
    <div className="mt-3 grid gap-4 rounded-xl bg-muted/60 p-3 text-sm sm:p-4 md:grid-cols-[1fr_minmax(0,16rem)]">
      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={reviewTone[status]}>{reviewText[status]}</Badge>
          <span className="text-muted-foreground">גרסה {report.revision}</span>
        </div>
        <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          <div>
            <dt className="inline text-muted-foreground">דווח לראשונה: </dt>
            <dd className="num inline">{formatDateTime(report.created_at)}</dd>
          </div>
          <div>
            <dt className="inline text-muted-foreground">עדכון אחרון: </dt>
            <dd className="num inline">{formatDateTime(report.updated_at)}</dd>
          </div>
          <div>
            <dt className="inline text-muted-foreground">יוצר הדיווח: </dt>
            <dd className="inline">
              <bdi>{report.created_by_name ?? "לא ידוע (נתון היסטורי)"}</bdi> ·{" "}
              {roleText(report.created_by_role)}
            </dd>
          </div>
          <div>
            <dt className="inline text-muted-foreground">עודכן על ידי: </dt>
            <dd className="inline">
              <bdi>{report.updated_by_name ?? "לא ידוע"}</bdi> ·{" "}
              {roleText(report.updated_by_role)}
            </dd>
          </div>
        </dl>
        {admin &&
          report.screenshot_path &&
          (status === "pending" ? (
            reviewForm
          ) : status === "unreviewed" ? (
            // Verification is optional while the policy does not require it.
            <details>
              <summary className="font-medium text-primary">
                בדיקה ידנית של הצילום (לא חובה)
              </summary>
              <div className="mt-2">{reviewForm}</div>
            </details>
          ) : null)}
        {message && (
          <p
            role={failed ? "alert" : "status"}
            className={failed ? "text-destructive" : "text-success-strong"}
          >
            {message}
          </p>
        )}
        {audit.length > 0 && (
          <details>
            <summary className="font-medium text-primary">
              היסטוריית גרסאות ({audit.length})
            </summary>
            <ol className="mt-2 space-y-2">
              {[...audit].reverse().map((a) => (
                <li
                  key={a.report_id + ":" + a.revision}
                  className="rounded-lg border bg-card p-2.5"
                >
                  <p className="num text-xs text-muted-foreground">
                    גרסה {a.revision} · {formatDateTime(a.recorded_at)} ·{" "}
                    {reviewText[a.reviewStatus ?? "pending"]}
                  </p>
                  <p>
                    <bdi>{a.submitted_by_name ?? "לא ידוע (נתון היסטורי)"}</bdi>{" "}
                    · {roleText(a.submitted_by_role)}
                  </p>
                  <p className="num">
                    {formatSteps(a.steps)} צעדים · כוח:{" "}
                    {answer(a.strength_completed)} · אירובי:{" "}
                    {answer(a.aerobic_completed)} ·{" "}
                    {a.screenshot_path ? "עם צילום" : "ללא צילום"}
                  </p>
                  {a.reason && <p>סיבת דחייה: {a.reason}</p>}
                  {a.screenshotUrl && (
                    <a
                      href={a.screenshotUrl}
                      className="text-primary underline"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      צילום לגרסה זו
                    </a>
                  )}
                </li>
              ))}
            </ol>
          </details>
        )}
      </div>
      <div className="min-w-0">
        {report.screenshotUrl && !expired ? (
          <a
            href={report.screenshotUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="block overflow-hidden rounded-lg border bg-card"
          >
            <img
              src={report.screenshotUrl}
              alt={"צילום תומך ליום " + report.reporting_date}
              className="max-h-72 w-full object-contain"
              onError={() => setExpired(true)}
            />
          </a>
        ) : (
          <p className="rounded-lg border border-dashed bg-card p-4 text-center text-muted-foreground">
            {report.screenshot_path
              ? "קישור התמונה פג תוקף — לחצו על „צילום” בשורת היום או רעננו."
              : "אין צילום ליום זה"}
          </p>
        )}
        {report.screenshot_path && (
          <Button
            type="button"
            variant="link"
            size="sm"
            className="mt-1"
            onClick={() => router.refresh()}
          >
            רענון קישור לתמונה
          </Button>
        )}
      </div>
    </div>
  );
}
