import {
  Dumbbell,
  Footprints,
  HeartPulse,
  Minus,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import {
  basisText,
  changeText,
  formatValue,
  metricLabels,
  type MetricKey,
  type MetricSummary,
} from "@/lib/progress/model";

const icons: Record<MetricKey, typeof Footprints> = {
  steps: Footprints,
  strength: Dumbbell,
  aerobic: HeartPulse,
};
const directionIcon = {
  up: TrendingUp,
  down: TrendingDown,
  stable: Minus,
};

/** Baseline → current → change, in short sentences an older adult can read. */
export function ProgressSummaryCards({
  summaries,
  missingBaseline,
}: {
  summaries: MetricSummary[];
  missingBaseline: string;
}) {
  return (
    <div className="grid gap-3 md:grid-cols-3">
      {summaries.map((summary) => {
        const label = metricLabels[summary.key];
        const Icon = icons[summary.key];
        const change = changeText(summary);
        const Direction = summary.change
          ? directionIcon[summary.change.direction]
          : null;
        return (
          <section
            key={summary.key}
            aria-labelledby={`progress-card-${summary.key}`}
            className="min-w-0 rounded-2xl border bg-card p-4 shadow-[var(--shadow-card)] sm:p-5"
          >
            <h3
              id={`progress-card-${summary.key}`}
              className="flex items-center gap-2 text-lg font-bold"
            >
              <Icon
                className="size-5 shrink-0 text-primary"
                aria-hidden="true"
              />
              {label.title}
            </h3>
            <dl className="mt-3 space-y-2 text-base">
              <div>
                <dt className="text-muted-foreground">בתחילת התוכנית</dt>
                <dd className="num text-xl font-semibold">
                  {summary.baseline === null ? (
                    <span className="text-base font-normal">
                      {missingBaseline}
                    </span>
                  ) : (
                    formatValue(summary.key, summary.baseline)
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">כיום</dt>
                <dd className="num text-3xl font-bold tracking-tight">
                  {summary.current === null ? (
                    <span className="text-base font-normal">
                      אין עדיין מספיק נתונים
                    </span>
                  ) : (
                    formatValue(summary.key, summary.current)
                  )}
                </dd>
                <dd className="text-sm text-muted-foreground">{label.unit}</dd>
              </div>
            </dl>
            {change && Direction && (
              <p className="mt-3 flex items-center gap-2 rounded-xl bg-muted px-3 py-2 text-base font-semibold">
                <Direction className="size-5 shrink-0" aria-hidden="true" />
                <span className="num">{change}</span>
              </p>
            )}
            <p className="mt-2 text-sm text-muted-foreground">
              {basisText(summary)}
            </p>
          </section>
        );
      })}
    </div>
  );
}
