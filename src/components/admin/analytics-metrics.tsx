import { formatSteps } from "@/lib/steps/model";
import { percentText, type Metrics } from "@/lib/admin/model";

export function AnalyticsMetrics({
  metrics,
  system = false,
  weekly = false,
}: {
  metrics: Metrics & { coach_count?: number };
  system?: boolean;
  /** Period metrics describe one calendar week (admin overview). */
  weekly?: boolean;
}) {
  const period = weekly ? "בשבוע" : "בתקופה";
  const values: [string, string, string?][] = [
    [
      "מתאמנים",
      formatSteps(metrics.trainee_count),
      system ? "סה״כ כיום (לא לפי השבוע)" : undefined,
    ],
    ...(system
      ? [
          [
            "סטודנטים מלווים",
            formatSteps(metrics.coach_count ?? 0),
            "סה״כ כיום (לא לפי השבוע)",
          ] as [string, string, string],
        ]
      : []),
    [
      "מתאמנים פעילים",
      formatSteps(metrics.active_trainee_count),
      `דיווחו לפחות יום אחד ${period}`,
    ],
    [
      "אחוז דיווח",
      percentText(metrics.reporting_rate),
      `${formatSteps(metrics.reported_days)} מתוך ${formatSteps(metrics.expected_days)} ימים צפויים`,
    ],
    [
      "אחוז עמידה ביעד",
      percentText(metrics.target_attainment_rate),
      `${formatSteps(metrics.target_reached_days)} מתוך ${formatSteps(metrics.eligible_reported_days)} ימים שדווחו עם יעד`,
    ],
    [
      "ממוצע השלמת יעד",
      percentText(metrics.average_completion),
      "בימים שדווחו עם יעד",
    ],
  ];
  return (
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {values.map(([label, value, hint]) => (
        <div key={label} className="rounded-xl border bg-card p-4">
          <dt className="mb-2 text-sm text-muted-foreground">{label}</dt>
          <dd className="text-2xl font-bold tabular-nums">
            <span dir="ltr">{value}</span>
          </dd>
          {hint && (
            <dd className="num mt-1 text-xs text-muted-foreground">{hint}</dd>
          )}
        </div>
      ))}
    </dl>
  );
}
export function TraineeAnalyticsMetrics({ metrics }: { metrics: Metrics }) {
  return (
    <dl className="space-y-2 text-sm">
      <div>
        <dt className="inline font-semibold">דיווח: </dt>
        <dd className="inline">
          {metrics.expected_days === 0
            ? "—"
            : `${formatSteps(metrics.reported_days)} מתוך ${formatSteps(metrics.expected_days)} ימים (${percentText(metrics.reporting_rate)})`}
        </dd>
      </div>
      <div>
        <dt className="inline font-semibold">עמידה ביעד: </dt>
        <dd className="inline">
          {metrics.eligible_reported_days === 0
            ? "—"
            : `${formatSteps(metrics.target_reached_days)} מתוך ${formatSteps(metrics.eligible_reported_days)} ימים שדווחו עם יעד (${percentText(metrics.target_attainment_rate)})`}
        </dd>
      </div>
      <div>
        <dt className="inline font-semibold">ממוצע השלמת יעד: </dt>
        <dd className="inline">
          <span dir="ltr">{percentText(metrics.average_completion)}</span>
        </dd>
      </div>
    </dl>
  );
}
