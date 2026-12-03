"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ClipboardList } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useHydrated } from "@/lib/use-hydrated";
import { latestProgramStart } from "@/lib/activity/model";
import { formatDate } from "@/lib/steps/model";

type Field =
  "manualSteps" | "strength" | "cardio" | "programStart" | "programEnd";
const fields: {
  name: "manualSteps" | "strength" | "cardio";
  label: string;
  unit: string;
  max: number;
  hint: string;
}[] = [
  {
    name: "manualSteps",
    label: "ממוצע צעדים ביום לפני תחילת התוכנית",
    unit: "צעדים ביום",
    max: 2147483647,
    hint: "לפי שיחה עם המתאמן ולפי היסטוריית הצעדים בטלפון שלו. לדוגמה: 4300.",
  },
  {
    name: "strength",
    label: "מספר אימוני כוח בשבוע לפני תחילת התוכנית",
    unit: "אימונים בשבוע",
    max: 7,
    hint: "אפשר להזין 0. מותר גם ממוצע, למשל 0.5.",
  },
  {
    name: "cardio",
    label: "מספר אימונים אירוביים בשבוע לפני תחילת התוכנית",
    unit: "אימונים בשבוע",
    max: 7,
    hint: "אפשר להזין 0. מותר גם ממוצע, למשל 1.5.",
  },
];

/** Parses one required non-negative number; empty is "missing", never zero. */
function numberField(raw: FormDataEntryValue | null, max: number) {
  const text = String(raw ?? "").trim();
  if (text === "") return { error: "שדה חובה." };
  const value = Number(text);
  if (!Number.isFinite(value)) return { error: "יש להזין מספר." };
  if (value < 0) return { error: "לא ניתן להזין מספר שלילי." };
  if (value > max) return { error: `הערך המרבי הוא ${max}.` };
  return { value };
}

/**
 * "הגדרת נתוני בסיס": the trainee's activity before joining the programme.
 * Required once per trainee before the student companion can enter any
 * programme data (enforced by the database, 20261022000200). Saved values are
 * frozen; the comparison charts use them as the reference.
 */
export function BaselineForm({
  traineeId,
  traineeName,
  defaultStart,
  defaultEnd,
}: {
  traineeId: string;
  traineeName?: string;
  defaultStart?: string;
  defaultEnd?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const hydrated = useHydrated();
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  return (
    <Card>
      <CardHeader
        as="h2"
        title={
          <span className="flex items-center gap-2 text-xl">
            <ClipboardList className="size-5 text-primary" aria-hidden="true" />
            הגדרת נתוני בסיס
            {traineeName && (
              <span className="font-normal text-muted-foreground">
                · <bdi>{traineeName}</bdi>
              </span>
            )}
          </span>
        }
        description="יש להזין את רמת הפעילות של המתאמן לפני שהצטרף לתוכנית. נתונים אלה ישמשו להשוואת ההתקדמות לאורך התוכנית."
      />
      <CardBody>
        <form
          noValidate
          className="space-y-5"
          aria-busy={pending}
          onSubmit={(event) => {
            event.preventDefault();
            if (pending) return;
            const data = new FormData(event.currentTarget);
            const next: Partial<Record<Field, string>> = {};
            const values: Partial<Record<Field, number>> = {};
            for (const f of fields) {
              const r = numberField(data.get(f.name), f.max);
              if ("error" in r) next[f.name] = r.error;
              else values[f.name] = r.value;
            }
            const programStart = String(data.get("programStart") ?? "");
            const programEnd = String(data.get("programEnd") ?? "");
            const latestStart = latestProgramStart();
            if (!programStart) next.programStart = "שדה חובה.";
            else if (programStart > latestStart)
              next.programStart = `נתוני הבסיס הם השבוע שלפני תחילת התוכנית, ולכן ניתן לבחור עד ${formatDate(latestStart)}. אם התוכנית מתחילה מאוחר יותר, יש לשמור ביום שלפני תחילתה.`;
            if (!programEnd) next.programEnd = "שדה חובה.";
            else if (
              programStart &&
              Date.parse(programEnd) - Date.parse(programStart) < 13 * 864e5
            )
              next.programEnd = "התוכנית נמשכת לפחות 14 ימים.";
            setErrors(next);
            setMessage("");
            if (Object.keys(next).length) {
              setMessage("יש להשלים את השדות המסומנים.");
              return;
            }
            startTransition(async () => {
              try {
                const { createActivityBaseline } =
                  await import("@/app/activity/actions");
                const result = await createActivityBaseline({
                  traineeId,
                  programStart,
                  programEnd,
                  manualSteps: values.manualSteps,
                  strength: values.strength,
                  cardio: values.cardio,
                });
                setMessage(result.message);
                if (result.ok) router.refresh();
              } catch {
                setMessage("השמירה נכשלה. נסו שוב.");
              }
            });
          }}
        >
          <fieldset disabled={pending} className="space-y-5">
            <legend className="sr-only">נתוני פעילות לפני התוכנית</legend>
            {fields.map((f) => (
              <label key={f.name} className="block">
                <span className="field-label text-base">{f.label}</span>
                <span className="flex items-center gap-2">
                  <Input
                    name={f.name}
                    type="number"
                    inputMode="decimal"
                    min="0"
                    max={f.max}
                    step="any"
                    required
                    aria-invalid={errors[f.name] ? true : undefined}
                    aria-describedby={`${f.name}-hint`}
                    className="max-w-48 text-base"
                  />
                  <span className="text-sm text-muted-foreground">
                    {f.unit}
                  </span>
                </span>
                <span id={`${f.name}-hint`} className="field-hint">
                  {f.hint}
                </span>
                {errors[f.name] && (
                  <span className="mt-1 block text-sm font-medium text-destructive">
                    {errors[f.name]}
                  </span>
                )}
              </label>
            ))}
            <div className="grid gap-4 rounded-xl bg-muted/60 p-3 sm:grid-cols-2">
              <p className="text-sm font-medium sm:col-span-2">תקופת התוכנית</p>
              {(
                [
                  ["programStart", "תחילת התוכנית", defaultStart],
                  ["programEnd", "סיום התוכנית (לפחות 14 ימים)", defaultEnd],
                ] as const
              ).map(([name, label, value]) => (
                <label key={name} className="block">
                  <span className="field-label">{label}</span>
                  <Input
                    name={name}
                    type="date"
                    required
                    defaultValue={value}
                    // Client-only: the business date may differ from the
                    // server render around midnight.
                    max={
                      name === "programStart" && hydrated
                        ? latestProgramStart()
                        : undefined
                    }
                    aria-invalid={errors[name] ? true : undefined}
                  />
                  {errors[name] && (
                    <span className="mt-1 block text-sm font-medium text-destructive">
                      {errors[name]}
                    </span>
                  )}
                </label>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              הנתונים נשמרים פעם אחת ואינם משתנים בעקבות דיווחים מאוחרים יותר.
              אם במערכת כבר קיימים כל 7 דיווחי הצעדים מהשבוע שלפני תחילת
              התוכנית, יישמר הממוצע המדויק שלהם.
            </p>
            <Button
              type="submit"
              size="lg"
              className="w-full sm:w-auto"
              disabled={!hydrated}
            >
              {pending ? "שומרים…" : "שמירת נתוני הבסיס"}
            </Button>
          </fieldset>
          <p role="status" aria-live="polite" className="text-sm font-medium">
            {message}
          </p>
        </form>
      </CardBody>
    </Card>
  );
}
