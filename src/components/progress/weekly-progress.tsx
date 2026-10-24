"use client";
import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import {
  baselineValue,
  formatPeriod,
  metricLabels,
  SUMMARY_WEEKS,
  type MetricKey,
  type WeeklyProgress as Progress,
} from "@/lib/progress/model";
import { formatDateTime } from "@/lib/weekly/model";
import { ProgressSummaryCards } from "./progress-summary-cards";
import { WeeklyBarChart } from "./weekly-bar-chart";

/** Weeks shown at once; six stay readable on a 320px phone. */
export const VISIBLE_WEEKS = 6;
const metrics: MetricKey[] = ["steps", "strength", "aerobic"];

export type ProgressAudience = "trainee" | "staff";

export function WeeklyProgressView({
  progress,
  audience,
  title,
}: {
  progress: Progress;
  audience: ProgressAudience;
  title: string;
}) {
  const total = progress.weeks.length;
  // `end` is exclusive; the default window ends with the latest week.
  const [end, setEnd] = useState(total);
  const start = Math.max(0, end - VISIBLE_WEEKS);
  const visible = progress.weeks.slice(start, end);
  const staff = audience === "staff";
  // One compact chart; steps by default, strength/aerobic one tap away. Each
  // metric is drawn against its own stored baseline.
  const [metric, setMetric] = useState<MetricKey>("steps");
  const missingBaseline = staff
    ? "טרם הוגדרו נתוני בסיס"
    : "נתוני הבסיס עדיין לא הוזנו";
  const max =
    Math.max(
      baselineValue(progress.baseline, metric) ?? 0,
      ...progress.weeks.map((week) => week[metric].value ?? 0),
    ) * 1.15;
  return (
    <section aria-labelledby="weekly-progress-title" className="space-y-4">
      <div>
        <h2 id="weekly-progress-title" className="text-2xl font-bold">
          {title}
        </h2>
        <p className="mt-1 text-base text-muted-foreground">
          {staff
            ? "נקודת ההתחלה, המצב היום והשינוי משבוע לשבוע."
            : "איפה התחלת, איפה את/ה היום, ואיך הפעילות השתנתה משבוע לשבוע."}
        </p>
      </div>
      {staff && progress.baseline && (
        <p className="text-sm text-muted-foreground">
          {progress.baseline.created_by_role
            ? `נתוני הבסיס נשמרו על ידי ${progress.baseline.created_by_role === "admin" ? "מנהל" : "הסטודנט המלווה"}${progress.baseline.created_at ? ` ב-${formatDateTime(progress.baseline.created_at)}` : ""}.`
            : "נתוני הבסיס נשמרו לפני שהתחיל תיעוד המזין."}
        </p>
      )}
      {!progress.baseline && (
        <p
          role="status"
          className="rounded-xl border border-warning/40 bg-warning-soft px-4 py-3 text-base text-warning-strong"
        >
          {staff
            ? "לא הוגדרו נתוני בסיס למתאמן, ולכן אין השוואה לתחילת התוכנית. הנתונים השבועיים מוצגים כרגיל."
            : "נתוני הבסיס שלך עדיין לא הוזנו, ולכן אין השוואה לתחילת התוכנית. הסטודנט המלווה יוסיף אותם."}
        </p>
      )}
      <ProgressSummaryCards
        summaries={metrics.map((key) => progress.summaries[key])}
        missingBaseline={missingBaseline}
      />
      <p className="text-sm text-muted-foreground">
        &quot;כיום&quot; הוא ממוצע {SUMMARY_WEEKS} השבועות המלאים האחרונים שיש
        בהם דיווחים. השבוע הנוכחי לא נכלל עד שיסתיים. שבוע בלי דיווחים מוצג
        כ&quot;אין דיווח&quot; ולא כאפס.
      </p>
      {total === 0 ? (
        <EmptyState
          title="עדיין אין שבועות להצגה"
          description={
            progress.start && progress.start > progress.today
              ? "התוכנית עוד לא התחילה. הגרף יופיע אחרי הדיווח הראשון."
              : "הגרף יופיע אחרי הדיווח הראשון."
          }
        />
      ) : (
        <div className="max-w-3xl space-y-3">
          <div
            role="group"
            aria-label="בחירת מדד לגרף"
            className="inline-flex w-full rounded-xl bg-muted p-1 sm:w-auto"
          >
            {metrics.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={metric === key}
                onClick={() => setMetric(key)}
                className={
                  "min-h-11 flex-1 rounded-lg px-3 text-sm font-semibold sm:flex-none " +
                  (metric === key
                    ? "bg-card text-foreground shadow-sm ring-1 ring-border"
                    : "text-muted-foreground hover:text-foreground")
                }
              >
                {metricLabels[key].title}
              </button>
            ))}
          </div>
          <div
            role="group"
            aria-label="מעבר בין שבועות בגרף"
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <Button
              type="button"
              variant="outline"
              className="px-3"
              disabled={start === 0}
              onClick={() =>
                setEnd(Math.max(VISIBLE_WEEKS, end - VISIBLE_WEEKS))
              }
            >
              <ChevronRight aria-hidden="true" />
              שבועות קודמים
            </Button>
            <p
              className="num order-first w-full text-center text-sm font-medium sm:order-none sm:w-auto"
              aria-live="polite"
            >
              {formatPeriod(visible[0]!.week, visible.at(-1)!.end)}
            </p>
            <Button
              type="button"
              variant="outline"
              className="px-3"
              disabled={end >= total}
              onClick={() => setEnd(Math.min(total, end + VISIBLE_WEEKS))}
            >
              שבועות מאוחרים
              <ChevronLeft aria-hidden="true" />
            </Button>
            {end < total && (
              <Button
                type="button"
                variant="link"
                className="w-full text-base"
                onClick={() => setEnd(total)}
              >
                חזרה לשבועות האחרונים
              </Button>
            )}
          </div>
          <WeeklyBarChart
            key={metric}
            metric={metric}
            weeks={visible}
            baseline={baselineValue(progress.baseline, metric)}
            max={max}
            detailed={staff}
          />
          {staff && (
            <details className="rounded-2xl border bg-card p-4 text-sm">
              <summary className="font-semibold">איך מחושב?</summary>
              <ul className="mt-2 list-disc space-y-1 ps-5">
                <li>
                  שבוע = ראשון עד שבת לפי תאריך הפעילות (שעון ישראל). דיווח
                  שהוזן או תוקן בדיעבד נספר בשבוע שבו הפעילות התרחשה.
                </li>
                <li>
                  צעדים: ממוצע הימים שדווחו בשבוע בלבד (כולל אפס מפורש); המכנה
                  הוא מספר הימים שדווחו.
                </li>
                <li>
                  אימונים: כל יום שסומן נספר כאימון אחד מכל סוג. יום לא ידוע
                  אינו נחשב &quot;ללא אימון&quot;.
                </li>
                <li>
                  &quot;כיום&quot;: ממוצע (במשקל שווה) של עד {SUMMARY_WEEKS}{" "}
                  השבועות המלאים האחרונים. לצעדים נדרש לפחות יום מדווח אחד;
                  לאימונים נדרשת תשובה ידועה לכל 7 הימים.
                </li>
                <li>
                  שינוי: אחוזים לצעדים כשנתון ההתחלה גדול מאפס, אחרת הפרש מוחלט;
                  לאימונים תמיד הפרש מוחלט.
                </li>
              </ul>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
