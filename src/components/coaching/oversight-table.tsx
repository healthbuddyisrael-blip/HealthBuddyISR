import Link from "next/link";
import { formatDate, formatSteps } from "@/lib/steps/model";
import type { OversightRow } from "@/lib/coaching/model";
import { approvedLabel } from "@/lib/weekly/model";
import { ResolveAlert } from "@/components/weekly/resolve-alert";

export function CoachingOversightTable({
  trainees,
  today,
}: {
  trainees: OversightRow[];
  /** Israeli business date: a week's missing call is resolvable once it ended. */
  today: string;
}) {
  if (trainees.length === 0)
    return <p>אין מתאמנים התואמים לשבוע ולמסנן שנבחרו.</p>;
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full min-w-[760px] text-sm">
        <caption className="sr-only">
          עמידה בשיחות השבועיות ומקרים לתשומת לב
        </caption>
        <thead>
          <tr>
            {[
              "מתאמן",
              "סטודנט מלווה אחראי",
              "שיחת השבוע",
              "שיחה אחרונה",
              "יעד נוכחי / לשבוע הבא",
              "תשומת לב",
            ].map((label) => (
              <th key={label} scope="col" className="p-3 text-start">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {trainees.map((row) => (
            <tr key={row.trainee_id} className="border-t align-top">
              <th scope="row" className="p-3 text-start">
                <Link
                  href={`/admin/coaching/${row.trainee_id}`}
                  className="inline-flex min-h-10 items-center underline"
                >
                  {row.trainee_name}
                </Link>
              </th>
              <td className="p-3">
                {row.coach_name ?? "אין סטודנט מלווה משויך"}
              </td>
              <td className="p-3">
                {row.call_completed
                  ? "הושלמה ותועדה"
                  : row.call_resolved_by_admin
                    ? `חסרה — ${approvedLabel}`
                    : row.call_overdue
                      ? "חסרה — באיחור"
                      : "חסרה — עד סוף השבוע"}
              </td>
              <td className="p-3">
                {row.last_call_date
                  ? formatDate(row.last_call_date)
                  : "אין שיחה מתועדת"}
              </td>
              <td className="max-w-64 whitespace-pre-wrap break-words p-3">
                <p>{row.current_goal ?? "אין יעד משיחה מתועדת"}</p>
                <p className="mt-1 text-muted-foreground">
                  יעד צעדים:{" "}
                  {row.step_target === null
                    ? "—"
                    : `${formatSteps(row.step_target)}/יום`}
                </p>
              </td>
              <td className="max-w-72 space-y-1 whitespace-pre-wrap break-words p-3">
                {!row.needs_attention && "—"}
                {/* Only unresolved occurrences are listed as actions. */}
                {row.call_missing && !row.call_resolved_by_admin && (
                  <div className="space-y-1">
                    <p>
                      {row.call_overdue
                        ? "שיחה שבועית חסרה באיחור"
                        : "שיחה שבועית ממתינה"}
                    </p>
                    {row.week_end < today && (
                      <ResolveAlert
                        traineeId={row.trainee_id}
                        date={row.week_start}
                        types={["missing_conversation"]}
                        label="סימון כמטופל"
                        description="השיחה תישאר לא מתועדת ולא תיספר כשיחה שהתקיימה. ההתראה תוסר מרשימת הטיפול."
                      />
                    )}
                  </div>
                )}
                {row.prior_call_overdue && row.prior_overdue_week && (
                  <div className="space-y-1">
                    <p>
                      שיחה משבוע קודם חסרה ({formatDate(row.prior_overdue_week)}
                      )
                    </p>
                    <ResolveAlert
                      traineeId={row.trainee_id}
                      date={row.prior_overdue_week}
                      types={["missing_conversation"]}
                      label="סימון כמטופל"
                      description="השיחה של אותו שבוע תישאר לא מתועדת. ההתראה תוסר מרשימת הטיפול."
                    />
                  </div>
                )}
                {row.coach_id === null && (
                  <p className="font-semibold">אין סטודנט מלווה משויך</p>
                )}
                {row.missing_report_days - row.approved_missing_days >= 3 && (
                  <p>
                    {row.missing_report_days - row.approved_missing_days} ימי
                    דיווח חסרים מתוך חלון של עד 7 ימים ·{" "}
                    <Link
                      href={`/admin/pilot/${row.trainee_id}?reportWeek=${row.week_start}`}
                      className="underline"
                    >
                      טיפול לפי יום
                    </Link>
                  </p>
                )}
                {row.attention_week && (
                  <div className="space-y-1">
                    <p className="font-semibold">
                      הסטודנט המלווה ביקש תשומת לב (
                      {formatDate(row.attention_week)}):{" "}
                      {row.attention_reason || "ללא סיבה נוספת"}
                    </p>
                    <ResolveAlert
                      traineeId={row.trainee_id}
                      date={row.attention_week}
                      types={["coach_attention"]}
                      label="סימון כמטופל"
                      description="הבקשה המקורית של הסטודנט המלווה נשמרת. ההתראה תוסר מרשימת הטיפול; בקשה חדשה בשבוע אחר תופיע שוב."
                    />
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
