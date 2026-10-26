import Link from "next/link";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  adjacentWeek,
  formatDate,
  formatSteps,
  weekStart,
  weekBounds,
} from "@/lib/steps/model";
import type { DailyOverview } from "@/lib/pilot/daily";

export function DailyOverviewTable({
  data,
  admin,
  today,
  page,
  embedded = false,
}: {
  data: DailyOverview;
  admin: boolean;
  today: string;
  page: number;
  embedded?: boolean;
}) {
  const Heading = embedded ? "h2" : "h1";
  const path = admin ? "/admin/pilot" : "/coach/pilot";
  const coachQuery = data.coachFilter ? `&coach=${data.coachFilter}` : "";
  const percentage = (n: number | null) =>
    n === null ? "לא נדרש" : `${Math.round(n)}%`;
  return (
    <section className="space-y-5">
      <Heading className="text-xl font-bold">
        מעקב דיווחים יומיים ושיחות
      </Heading>
      <p>
        שבוע {formatDate(data.week_start)}–
        {formatDate(weekBounds(data.week_start).end)} · ראשון–שבת
      </p>
      <p>
        שלמות דיווחים, מועד ההגשה, התקדמות המשתתף ושיחות מוצגים בנפרד. הם אינם
        דירוג איכות אימון. ביום ראשון מוצג השבוע הקודם.
      </p>
      <form action={path} className="flex flex-wrap items-end gap-3">
        <label>
          שבוע
          <Input
            name="reportWeek"
            type="date"
            defaultValue={data.week_start}
            max={today}
            required
          />
        </label>
        <Button variant="outline">הצגה</Button>
        <Link
          className="underline"
          href={`${path}?reportWeek=${weekStart(today)}`}
        >
          השבוע הנוכחי
        </Link>
        <Link
          className="underline"
          href={`${path}?reportWeek=${adjacentWeek(data.week_start, -1)}`}
        >
          שבוע קודם
        </Link>
      </form>
      <section className="space-y-4" aria-label="מעקב סטודנטים מלווים">
        <h2 className="text-xl font-bold">אחריות סטודנטים מלווים</h2>
        {data.coaches.map((c) => (
          <article
            key={c.coach_id}
            className="space-y-2 rounded-2xl border p-4"
          >
            <h3 className="text-lg font-bold">
              {c.coach_name} · {c.participants} משתתפים
            </h3>
            <p>
              שלמות: {c.completed}/{c.expected} דיווחים · חסרים: {c.missing} ·{" "}
              {percentage(c.completion_rate)}
            </p>
            <p>
              מועד ההגשה: {c.late} הגשות בדיעבד · צילומים: {c.evidence}/
              {c.completed}
            </p>
            <p>
              מעורבות: שיחות שהושלמו {c.calls}/{c.participants}
            </p>
            <Link
              className="underline"
              href={`${path}?reportWeek=${data.week_start}&coach=${c.coach_id}`}
            >
              משתתפים משויכים ופרטי דיווח
            </Link>
          </article>
        ))}
      </section>
      <div className="grid gap-4 md:grid-cols-2">
        {data.participants.map((p, i) => (
          <article
            key={p.trainee_id}
            id={
              data.participants.findIndex((r) => r.coach_id === p.coach_id) ===
              i
                ? `coach-${p.coach_id}`
                : undefined
            }
            className="space-y-2 rounded-2xl border p-4"
          >
            <h2 className="text-lg font-bold">
              {p.trainee_name} · {p.coach_name ?? "לא משויך"}
            </h2>
            <p>
              שלמות: {p.completed}/{p.expected} נדרשים ({p.completed}/7 ימים) ·
              חסרים: {p.missing} · {percentage(p.completion_rate)}
            </p>
            <p>
              מועד ההגשה: {p.late} בדיעבד · צילומים: {p.evidence}/{p.completed}
            </p>
            <p>
              התקדמות: ממוצע צעדים{" "}
              {p.average_daily_steps === null
                ? "אין נתונים"
                : formatSteps(p.average_daily_steps)}{" "}
              {p.completed < 7 ? `· חלקי (${p.completed}/7 ימים)` : ""}
            </p>
            <p>
              אימוני כוח: {p.strengthCount ?? 0} · מידע ידוע:{" "}
              {p.strengthKnown ?? 0}/{p.completed} · אימוני אירובי:{" "}
              {p.aerobicCount ?? 0} · מידע ידוע: {p.aerobicKnown ?? 0}/
              {p.completed}
            </p>
            <p>
              יעד שבועי:{" "}
              {p.weeklyGoal == null ? "אין יעד מלא" : formatSteps(p.weeklyGoal)}{" "}
              · צעדים שדווחו: {formatSteps(p.reportedSteps ?? 0)}
              {p.weeklyGoal
                ? " · " +
                  Math.round(((p.reportedSteps ?? 0) * 100) / p.weeklyGoal) +
                  "%"
                : ""}
            </p>
            <p>
              תאריכים חסרים:{" "}
              {p.missingDates?.length
                ? p.missingDates.map((d) => formatDate(d)).join(", ")
                : "אין"}
            </p>
            <p>
              אחריות לדיווח: {p.traineeReports ?? 0} הגשות מתאמן ·{" "}
              {p.coachReports ?? 0} הגשות סטודנט מלווה · {p.unknownActor ?? 0}{" "}
              יוצר לא ידוע · תיקוני מתאמן: {p.traineeEdits ?? 0} · תיקוני סטודנט
              מלווה: {p.coachEdits ?? 0}
            </p>
            <p>
              {data.reviewRequired
                ? "ראיות ממתינות"
                : "צילומים שלא נבדקו ידנית"}
              : {p.pending ?? 0} · אומתו: {p.verified ?? 0} · נדחו:{" "}
              {p.rejected ?? 0} · ללא ראיה: {p.unknownEvidence ?? 0}
            </p>
            <p>
              יעד צעדים:{" "}
              {p.step_target === null
                ? "טרם הוגדר"
                : formatSteps(p.step_target)}{" "}
              · ימים שהגיעו ליעד: {p.target_days}/{p.completed}
            </p>
            <p>
              שינוי ממוצע מהשבוע הקודם:{" "}
              {p.completed === 7 && p.step_change !== null
                ? formatSteps(p.step_change)
                : "דרושים שני שבועות מלאים"}
            </p>
            <p>
              מעורבות: {p.call_completed ? "שיחה הושלמה" : "שיחה חסרה"}
              {p.call_date ? ` · ${formatDate(p.call_date)}` : ""}
            </p>
            <p className="whitespace-pre-wrap break-words">
              יעד לשבוע הבא: {p.next_week_goal || "טרם תועד"}
            </p>
            <Link
              className="underline"
              href={`${admin ? "/admin/pilot" : "/coach/trainees"}/${p.trainee_id}?reportWeek=${data.week_start}`}
            >
              פתיחת ימים, תמונות והיסטוריית תיקונים
            </Link>
          </article>
        ))}
      </div>
      {!data.total && <p>אין דיווחים יומיים נדרשים בתקופה זו.</p>}
      {data.coachFilter && (
        <Link
          className="underline"
          href={`${path}?reportWeek=${data.week_start}`}
        >
          כל הסטודנטים המלווים
        </Link>
      )}
      <nav className="flex gap-4">
        {page > 1 && (
          <Link
            href={`${path}?reportWeek=${data.week_start}&page=${page - 1}${coachQuery}`}
          >
            הקודם
          </Link>
        )}
        {data.total > page * 25 && (
          <Link
            href={`${path}?reportWeek=${data.week_start}&page=${page + 1}${coachQuery}`}
          >
            הבא
          </Link>
        )}
      </nav>
    </section>
  );
}
