"use client";
/* eslint-disable @next/next/no-img-element -- Evidence uses private short-lived URLs. */
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CoachWeeklyCalls } from "@/components/coaching/coach-weekly-calls";
import { ReportWorkspace } from "./report-workspace";
import {
  formatDate,
  formatSteps,
  weekStart,
  weekBounds,
} from "@/lib/steps/model";
import {
  dailyDateAllowed,
  dailySummary,
  reportingDays,
} from "@/lib/pilot/daily";
import type { PilotDetail } from "@/lib/pilot/model";
const statusText = {
  pending: "ממתין לאימות",
  verified: "אומת",
  rejected: "נדחה",
  no_evidence: "ללא ראיה",
};
const answer = (v: boolean | null) =>
  v === null ? "לא ידוע" : v ? "כן" : "לא";
export function DailyWorkspace({
  data,
  basePath,
  participant = false,
}: {
  data: PilotDetail;
  basePath: string;
  participant?: boolean;
}) {
  const daily = data.daily!,
    router = useRouter();
  const days = reportingDays(data.week),
    allowed = (d: string) =>
      dailyDateAllowed(d, data.today, data.startsOn, data.endsOn);
  const [selected, setSelected] = useState(
    days.includes(data.today) && allowed(data.today)
      ? data.today
      : (days.find(allowed) ?? days[0]!),
  );
  const [pending, transition] = useTransition(),
    [message, setMessage] = useState(""),
    [failed, setFailed] = useState(false);
  const current = daily.reports.find((r) => r.reporting_date === selected),
    summary = dailySummary(daily.reports, data.week);
  const expected = days.filter(allowed).length,
    editable = !data.readOnly && allowed(selected);
  const save = (form: FormData) => {
    if (pending) return;
    const strength = form.get("strength"),
      aerobic = form.get("aerobic");
    if (
      (strength !== "true" && strength !== "false") ||
      (aerobic !== "true" && aerobic !== "false")
    ) {
      setFailed(true);
      setMessage("יש לענות על שתי שאלות הפעילות.");
      return;
    }
    form.set(
      "report",
      JSON.stringify({
        trainee_id: data.traineeId,
        reporting_date: selected,
        steps: Number(form.get("steps")),
        strength_completed: strength === "true",
        aerobic_completed: aerobic === "true",
        revision: current?.revision ?? null,
      }),
    );
    transition(async () => {
      try {
        const { savePilotDailyReport } = await import("@/app/pilot/actions");
        const r = await savePilotDailyReport(form);
        setMessage(r.message);
        setFailed(!r.ok);
        if (r.ok) router.refresh();
      } catch {
        setFailed(true);
        setMessage("השמירה נכשלה. הנתונים נשארו בטופס.");
      }
    });
  };
  return (
    <section
      className="mx-auto max-w-3xl space-y-5"
      aria-label="דיווח יומי וסיכום שבועי"
    >
      <h1 className="text-2xl font-bold">{data.name} — דיווח יומי</h1>
      <p>
        המשתתף או המאמן המשויך יכולים לדווח לאותו יום ולצרף צילום ממערכת מעקב
        בריאות. אפשר להשלים ימים מתאריך ההרשמה ולתקן את אותה רשומה.
      </p>
      <form action={basePath} className="flex flex-wrap items-end gap-3">
        <label>
          בחירת שבוע
          <Input
            type="date"
            name="reportWeek"
            defaultValue={data.week}
            max={data.today}
            required
          />
        </label>
        <Button variant="outline">הצגה</Button>
        <Link
          className="underline"
          href={basePath + "?reportWeek=" + weekStart(data.today)}
        >
          השבוע הנוכחי
        </Link>
      </form>
      <div
        className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        aria-label="ימי דיווח"
      >
        {days.map((date) => {
          const r = daily.reports.find((x) => x.reporting_date === date);
          return (
            <Button
              key={date}
              type="button"
              disabled={pending}
              variant={date === selected ? "default" : "outline"}
              aria-pressed={date === selected}
              className="min-h-16 whitespace-normal"
              onClick={() => {
                setSelected(date);
                setMessage("");
              }}
            >
              {formatDate(date)} ·{" "}
              {r
                ? r.screenshot_path
                  ? "דווח"
                  : "נתון היסטורי"
                : allowed(date)
                  ? "חסר"
                  : date > data.today
                    ? "עתידי"
                    : "לא נדרש"}
            </Button>
          );
        })}
      </div>
      <section
        className="space-y-2 rounded-2xl border p-4"
        aria-label="סיכום שבועי אוטומטי"
      >
        <h2 className="text-lg font-bold">
          {formatDate(days[0]!)}–{formatDate(days[6]!)} · ראשון–שבת
        </h2>
        <p>
          ימים עם נתונים: {summary.completed}/7 · נדרשים עד היום: {expected} ·
          חסרים:{" "}
          {
            days.filter(
              (d) =>
                allowed(d) &&
                !daily.reports.some((r) => r.reporting_date === d),
            ).length
          }
        </p>
        <p>
          ממוצע צעדים:{" "}
          {summary.average === null
            ? "אין נתונים"
            : formatSteps(summary.average)}{" "}
          {summary.partial
            ? "· חלקי (" + summary.completed + "/7 ימים)"
            : "· שבוע מלא"}
        </p>
        <p>
          אימוני כוח: {summary.strength} · מידע ידוע: {summary.strengthKnown}/
          {summary.completed} · אימוני אירובי: {summary.aerobic} · מידע ידוע:{" "}
          {summary.aerobicKnown}/{summary.completed}
        </p>
        <p>
          יעד יומי בסוף השבוע:{" "}
          {daily.target === null ? "טרם הוגדר" : formatSteps(daily.target)} ·
          ימים שהגיעו ליעד: {summary.targetDays}/{summary.targetKnown}
        </p>
        <p>
          יעד צעדים שבועי:{" "}
          {daily.goalTotal == null
            ? "אין יעד מלא"
            : formatSteps(daily.goalTotal)}{" "}
          · צעדים שדווחו:{" "}
          {formatSteps(daily.reports.reduce((s, r) => s + r.steps, 0))}
          {daily.goalTotal
            ? " · " +
              Math.round(
                (daily.reports.reduce((s, r) => s + r.steps, 0) * 100) /
                  daily.goalTotal,
              ) +
              "%"
            : ""}
        </p>
        <p>
          ראיות: {summary.evidence}/{summary.completed} · ממתינות:{" "}
          {summary.pending} · אומתו: {summary.verified} · נדחו:{" "}
          {summary.rejected}
        </p>
        <p>הגשות מקוריות בדיעבד: {summary.late}</p>
        <p className="text-sm text-muted-foreground">
          ימים חסרים אינם אפס. מידע חסר על אימון אינו ״לא״. צילום ממתין לבדיקה
          עד שהמנהל מאמת אותו; הנתונים המוצגים כוללים גם דיווחים שטרם אומתו.
        </p>
      </section>
      {editable && (
        <form
          key={selected + ":" + current?.revision}
          className="space-y-4 rounded-2xl border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            save(new FormData(e.currentTarget));
          }}
        >
          <fieldset disabled={pending} className="space-y-4">
            <legend className="font-bold">{formatDate(selected)}</legend>
            <label className="block">
              צעדים
              <Input
                name="steps"
                type="number"
                min="0"
                max="2147483647"
                step="1"
                inputMode="numeric"
                defaultValue={current?.steps ?? ""}
                required
              />
            </label>
            {(
              [
                ["strength", "אימון כוח", current?.strength_completed],
                ["aerobic", "אימון אירובי", current?.aerobic_completed],
              ] as const
            ).map(([name, label, v]) => (
              <label key={name} className="block">
                {label}
                <select
                  name={name}
                  className="mt-1 min-h-12 w-full rounded-xl border bg-background p-3"
                  defaultValue={v == null ? "" : String(v)}
                  required
                >
                  <option value="" disabled>
                    יש לבחור
                  </option>
                  <option value="true">כן</option>
                  <option value="false">לא</option>
                </select>
              </label>
            ))}
            <label className="block">
              צילום ליום {formatDate(selected)} — Apple Health או אפליקציית
              בריאות אחרת (עד 3MB)
              <Input
                type="file"
                name="screenshot"
                accept="image/png,image/jpeg,image/webp"
                required={!current?.screenshot_path}
              />
            </label>
            {current?.screenshot_path && (
              <p>
                אפשר להשתמש בצילום הקיים או להחליפו. כל תיקון נשמר כגרסה חדשה
                וממתין לאימות מחדש.
              </p>
            )}
            <Button type="submit">
              {pending ? "שומר…" : current ? "שמירת תיקון" : "שמירת דיווח"}
            </Button>
          </fieldset>
        </form>
      )}
      {data.readOnly && (
        <p>הפעילות מוצגת לקריאה בלבד. המנהל רשאי לבדוק ראיות.</p>
      )}
      {message && <p role={failed ? "alert" : "status"}>{message}</p>}
      <Button
        type="button"
        variant="outline"
        disabled={
          pending ||
          !days.some(
            (d) =>
              allowed(d) && !daily.reports.some((r) => r.reporting_date === d),
          )
        }
        onClick={() =>
          setSelected(
            days.find(
              (d) =>
                allowed(d) &&
                !daily.reports.some((r) => r.reporting_date === d),
            ) ?? selected,
          )
        }
      >
        היום החסר הבא
      </Button>
      {current && (
        <section className="space-y-2 rounded-xl border p-4">
          <h2 className="font-bold">דיווח {formatDate(selected)}</h2>
          <p>
            {formatSteps(current.steps)} צעדים · כוח:{" "}
            {answer(current.strength_completed)} · אירובי:{" "}
            {answer(current.aerobic_completed)}
          </p>
          <p>
            מצב ראיה: {statusText[current.reviewStatus ?? "no_evidence"]} · גרסה{" "}
            {current.revision}
          </p>
          <p>
            הוגש לראשונה:{" "}
            {new Date(current.created_at).toLocaleString("he-IL", {
              timeZone: "Asia/Jerusalem",
            })}{" "}
            · תיקון אחרון:{" "}
            {new Date(current.updated_at).toLocaleString("he-IL", {
              timeZone: "Asia/Jerusalem",
            })}
          </p>
          <p>
            יוצר הדיווח: {current.created_by_name ?? "לא ידוע (נתון היסטורי)"} ·
            תפקיד:{" "}
            {current.created_by_role === "coach"
              ? "מאמן"
              : current.created_by_role === "trainee"
                ? "משתתף"
                : "לא ידוע"}
          </p>
          <p>
            עדכון אחרון: {current.updated_by_name ?? "לא ידוע"} · תפקיד:{" "}
            {current.updated_by_role === "coach"
              ? "מאמן"
              : current.updated_by_role === "trainee"
                ? "משתתף"
                : "לא ידוע"}
          </p>
          {current.screenshotUrl ? (
            <a
              href={current.screenshotUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <img
                src={current.screenshotUrl}
                alt={"צילום תומך ליום " + selected}
                className="max-h-96 w-full object-contain"
              />
            </a>
          ) : (
            <p>אין צילום זמין לנתון זה.</p>
          )}
          {current.screenshot_path && (
            <Button
              type="button"
              variant="outline"
              onClick={() => router.refresh()}
            >
              רענון קישור לתמונה
            </Button>
          )}
          {daily.admin &&
            current.screenshot_path &&
            current.reviewStatus === "pending" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  transition(async () => {
                    const { reviewDailyEvidence } =
                      await import("@/app/pilot/actions");
                    const r = await reviewDailyEvidence({
                      report_id: current.id,
                      revision: current.revision,
                      status: f.get("decision"),
                      reason: String(f.get("reason") ?? ""),
                    });
                    setMessage(r.message);
                    setFailed(!r.ok);
                    if (r.ok) router.refresh();
                  });
                }}
                className="space-y-3"
              >
                <label>
                  החלטת בדיקה
                  <select
                    name="decision"
                    className="min-h-12 w-full rounded-xl border p-3"
                  >
                    <option value="verified">אימות</option>
                    <option value="rejected">דחייה</option>
                  </select>
                </label>
                <label>
                  הסבר (נדרש לדחייה)
                  <Input name="reason" maxLength={500} />
                </label>
                <Button disabled={pending}>שמירת בדיקת ראיה</Button>
              </form>
            )}
        </section>
      )}
      <section className="space-y-3" aria-label="היסטוריית תיקונים">
        <h2 className="text-lg font-bold">הגשות ותיקונים ליום הנבחר</h2>
        {daily.audit
          .filter((r) => r.reporting_date === selected)
          .map((r) => (
            <article
              key={r.report_id + ":" + r.revision}
              className="rounded-xl border p-3"
            >
              <p>
                גרסה {r.revision} ·{" "}
                {new Date(r.recorded_at).toLocaleString("he-IL", {
                  timeZone: "Asia/Jerusalem",
                })}{" "}
                · {statusText[r.reviewStatus ?? "pending"]}
              </p>
              <p>
                דווח על ידי: {r.submitted_by_name ?? "לא ידוע (נתון היסטורי)"} ·{" "}
                {r.submitted_by_role === "coach"
                  ? "מאמן"
                  : r.submitted_by_role === "trainee"
                    ? "משתתף"
                    : "תפקיד לא ידוע"}
              </p>
              <p>
                {formatSteps(r.steps)} צעדים · כוח:{" "}
                {answer(r.strength_completed)} · אירובי:{" "}
                {answer(r.aerobic_completed)}
              </p>
              {r.reason && <p>סיבת דחייה: {r.reason}</p>}
              {r.screenshotUrl && (
                <a
                  href={r.screenshotUrl}
                  className="underline"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  צילום לגרסה זו
                </a>
              )}
            </article>
          ))}
      </section>
      {data.calls && (
        <CoachWeeklyCalls
          traineeId={data.traineeId}
          data={data.calls}
          today={data.today}
          week={data.week}
          page={1}
        />
      )}
      {daily.admin && (
        <Link className="underline" href={"/admin/coaching/" + data.traineeId}>
          היסטוריית שיחות שבועיות
        </Link>
      )}
      {weekBounds(data.week).end < data.today && (
        <section aria-label="דיווחים שבועיים היסטוריים">
          <h2 className="text-lg font-bold">מעקב שבועי היסטורי ושיחות</h2>
          <p>
            דיווח שבועי ידני שהוגש נשאר המקור לסיכום ההיסטורי. הוא מוצג בנפרד
            ואינו מתווסף לסיכום היומי.
          </p>
          <ReportWorkspace
            data={{
              ...data,
              daily: undefined,
              readOnly: participant || data.readOnly,
            }}
            basePath={basePath}
            participant={participant}
          />
        </section>
      )}
    </section>
  );
}
