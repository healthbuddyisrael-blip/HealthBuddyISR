import { cn } from "@/lib/utils";
import { formatWeekRange } from "@/lib/weekly/model";
import {
  formatValue,
  metricLabels,
  weekLabel,
  type MetricKey,
  type ProgressWeek,
} from "@/lib/progress/model";

const statusNote = (week: ProgressWeek) =>
  week.status === "current"
    ? "השבוע (עדיין לא הסתיים)"
    : week.status === "program_start"
      ? "שבוע הפתיחה (חלקי)"
      : null;

/** Plain-text description of one bar, shared by the visual label and the table. */
export function barDescription(key: MetricKey, week: ProgressWeek) {
  const v = week[key];
  const coverage =
    key === "steps"
      ? `דווחו ${v.known} מתוך ${v.elapsed} ימים`
      : `ידוע על ${v.known} מתוך ${v.elapsed} ימים`;
  return v.value === null
    ? "אין דיווח"
    : `${formatValue(key, v.value)} · ${coverage}`;
}

/**
 * One series, one colour. Values are printed on the bars; a dashed line marks
 * the baseline and is named in the caption, so nothing depends on colour alone.
 * RTL: the earliest week is on the right, the latest on the left. `max` comes
 * from the whole history so bars keep their height while browsing.
 */
export function WeeklyBarChart({
  metric,
  weeks,
  baseline,
  max,
  detailed = false,
}: {
  metric: MetricKey;
  weeks: ProgressWeek[];
  baseline: number | null;
  max: number;
  detailed?: boolean;
}) {
  const label = metricLabels[metric];
  const scale = max > 0 ? max : 1;
  const pct = (value: number) => Math.min(100, (value / scale) * 100);
  const headingId = `progress-chart-${metric}`;
  return (
    <figure
      className="min-w-0 rounded-2xl border bg-card p-4 shadow-[var(--shadow-card)]"
      aria-labelledby={headingId}
    >
      <figcaption className="space-y-1">
        <h3 id={headingId} className="text-base font-bold">
          {label.chart}
        </h3>
        <p className="text-sm text-muted-foreground">
          כל עמודה היא שבוע אחד (ראשון–שבת), מהמוקדם מימין למאוחר משמאל; עמודה
          מפוספסת היא שבוע שעדיין לא הסתיים.{" "}
          {baseline === null ? (
            "נתוני הבסיס עדיין לא הוזנו."
          ) : (
            <>
              הקו המקווקו מראה את תחילת התוכנית:{" "}
              <span className="num font-semibold text-foreground">
                {formatValue(metric, baseline)}
              </span>
              .
            </>
          )}
        </p>
      </figcaption>
      <div aria-hidden="true" className="mt-3 h-36 pt-6">
        <div className="relative flex h-full items-end gap-1 border-b-2 border-neutral-strong/40 sm:gap-2">
          {baseline !== null && (
            <div
              className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-dashed border-foreground/70"
              style={{ bottom: `${pct(baseline)}%` }}
            />
          )}
          {weeks.map((week) => {
            const v = week[metric];
            const partial = week.status !== "complete";
            return (
              <div
                key={week.week}
                title={`${formatWeekRange(week.week)}: ${barDescription(metric, week)}`}
                className="flex h-full min-w-0 flex-1 flex-col items-center justify-end"
              >
                {v.value === null ? (
                  <span className="mb-1 text-center text-xs leading-tight text-muted-foreground">
                    אין
                    <br />
                    דיווח
                  </span>
                ) : (
                  <>
                    <span className="num mb-0.5 text-[13px] font-semibold sm:text-sm">
                      {formatValue(metric, v.value)}
                    </span>
                    <div
                      className={cn(
                        "w-full max-w-10 shrink-0 rounded-t bg-primary",
                        partial && "progress-bar-partial",
                      )}
                      style={{
                        height: `${pct(v.value)}%`,
                        minHeight: v.value > 0 ? 4 : 2,
                      }}
                    />
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div aria-hidden="true" className="mt-1.5 flex gap-1 sm:gap-2">
        {weeks.map((week) => {
          const { start, end } = weekLabel(week.week);
          const v = week[metric];
          const note = statusNote(week);
          return (
            <div
              key={week.week}
              className="min-w-0 flex-1 text-center text-xs leading-tight"
            >
              <div className="num font-medium">{start}</div>
              <div className="num text-muted-foreground">עד {end}</div>
              {note ? (
                <div className="mt-0.5 font-semibold text-warning-strong">
                  {week.status === "current" ? "השבוע" : "פתיחה"}
                </div>
              ) : (
                (detailed || (v.value !== null && v.known < v.elapsed)) &&
                v.value !== null && (
                  <div className="num mt-0.5 text-muted-foreground">
                    {v.known}/{v.elapsed} ימים
                  </div>
                )
              )}
            </div>
          );
        })}
      </div>
      <table className="sr-only">
        <caption>{label.chart}</caption>
        <thead>
          <tr>
            <th scope="col">שבוע</th>
            <th scope="col">ערך</th>
            <th scope="col">הערה</th>
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week.week}>
              <th scope="row">{formatWeekRange(week.week)}</th>
              <td>{barDescription(metric, week)}</td>
              <td>{statusNote(week) ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
