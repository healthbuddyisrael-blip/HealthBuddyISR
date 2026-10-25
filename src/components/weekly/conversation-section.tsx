"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Lock, Pencil, PhoneOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { ChoiceGroup } from "@/components/ui/choice-group";
import { useHydrated } from "@/lib/use-hydrated";
import { formatDate } from "@/lib/steps/model";
import {
  conversationWeek,
  methodLabel,
  type ConversationRecord,
} from "@/lib/weekly/model";

const fields = [
  ["what_worked", "מה עבד השבוע"],
  ["difficulties", "מה היה קשה"],
  ["next_week_goal", "יעד שסוכם לשבוע הבא"],
] as const;
const addDays = (date: string, n: number) =>
  new Date(new Date(`${date}T12:00:00Z`).getTime() + n * 86400000)
    .toISOString()
    .slice(0, 10);

export function ConversationSection({
  traineeId,
  week,
  today,
  record,
  canEdit,
  lockedReason,
}: {
  traineeId: string;
  week: string;
  today: string;
  record: ConversationRecord | null;
  canEdit: boolean;
  lockedReason?: string;
}) {
  const documented =
    !!record && (!!record.conversation_status || record.call_completed);
  const [editing, setEditing] = useState(canEdit && !documented);
  if (!editing || !canEdit)
    return (
      <div className="space-y-3">
        {documented && record ? (
          <SavedConversation record={record} />
        ) : (
          <p className="text-sm text-muted-foreground">
            {lockedReason ?? "השיחה השבועית טרם תועדה."}
          </p>
        )}
        {canEdit && (
          <Button
            type="button"
            variant="outline"
            onClick={() => setEditing(true)}
          >
            <Pencil aria-hidden="true" />
            עריכת התיעוד
          </Button>
        )}
      </div>
    );
  return (
    <ConversationForm
      traineeId={traineeId}
      week={week}
      today={today}
      record={record}
      onCancel={documented ? () => setEditing(false) : undefined}
      onSaved={() => setEditing(false)}
    />
  );
}

function SavedConversation({ record }: { record: ConversationRecord }) {
  if (record.conversation_status === "not_held")
    return (
      <div className="space-y-2">
        <Badge tone="warning">שיחה לא התקיימה</Badge>
        <p className="text-sm">
          <span className="font-medium">סיבה: </span>
          <span className="whitespace-pre-wrap break-words">
            {record.not_held_reason}
          </span>
        </p>
        {record.additional_note && (
          <p className="text-sm text-muted-foreground">
            הערה: {record.additional_note}
          </p>
        )}
      </div>
    );
  const legacy = !record.conversation_status;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="success">שיחה התקיימה</Badge>
        {record.medical_issue && (
          <Badge tone="critical">כאב או בעיה רפואית — הועבר למנהל</Badge>
        )}
        <span className="num text-sm text-muted-foreground">
          {record.call_date && formatDate(record.call_date)}
          {record.conversation_method &&
            ` · ${methodLabel[record.conversation_method]}`}
          {record.duration_minutes && ` · ${record.duration_minutes} דק׳`}
        </span>
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        {(legacy
          ? ([
              ["מצב כללי", record.general_status],
              ["קשיים", record.difficulties],
              ["יעד לשבוע הבא", record.next_week_goal],
            ] as const)
          : fields.map(([k, label]) => [label, record[k]] as const)
        ).map(([label, value]) => (
          <div key={label} className="rounded-xl bg-muted/60 p-3">
            <dt className="text-xs font-medium text-muted-foreground">
              {label}
            </dt>
            <dd className="mt-1 whitespace-pre-wrap break-words">
              {value || "—"}
            </dd>
          </div>
        ))}
      </dl>
      {record.additional_note && (
        <p className="text-sm text-muted-foreground">
          הערה נוספת: {record.additional_note}
        </p>
      )}
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        <Lock className="size-3.5" aria-hidden="true" />
        גלוי לסטודנט המלווה המשויך ולמנהלים בלבד.
      </p>
    </div>
  );
}

function ConversationForm({
  traineeId,
  week,
  today,
  record,
  onCancel,
  onSaved,
}: {
  traineeId: string;
  week: string;
  today: string;
  record: ConversationRecord | null;
  onCancel?: () => void;
  onSaved: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const hydrated = useHydrated();
  const [error, setError] = useState("");
  const [status, setStatus] = useState<string>(
    record?.conversation_status ?? (record?.call_completed ? "held" : ""),
  );
  // Save against the revision the edit started from, so a concurrent change
  // that arrives through a live refresh is reported (PT409), not overwritten.
  const [baseRevision] = useState(record?.revision ?? null);
  const changedElsewhere = (record?.revision ?? null) !== baseRevision;
  const first = conversationWeek(week);
  const last = addDays(first, 6) < today ? addDays(first, 6) : today;
  const submit = (form: FormData) => {
    const value = (name: string) => String(form.get(name) ?? "").trim();
    if (status !== "held" && status !== "not_held") {
      setError("יש לבחור אם השיחה התקיימה.");
      return;
    }
    const base = {
      trainee_id: traineeId,
      reporting_week: week,
      revision: baseRevision,
      note: value("note"),
    };
    const duration = value("duration");
    const medical = form.get("medical_issue");
    const input =
      status === "held"
        ? {
            ...base,
            status,
            call_date: value("call_date"),
            method: value("method") || undefined,
            duration: /^\d+$/.test(duration) ? Number(duration) : undefined,
            what_worked: value("what_worked"),
            difficulties: value("difficulties"),
            next_week_goal: value("next_week_goal"),
            medical_issue:
              medical === "true"
                ? true
                : medical === "false"
                  ? false
                  : undefined,
          }
        : { ...base, status, reason: value("reason") };
    setError("");
    startTransition(async () => {
      try {
        const { saveWeeklyConversation } = await import("@/app/weekly/actions");
        const result = await saveWeeklyConversation(input);
        if (!result.ok) {
          setError(result.message);
          return;
        }
        router.refresh();
        onSaved();
      } catch {
        setError("השמירה נכשלה. הנתונים נשארו בטופס; נסו שוב.");
      }
    });
  };
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit(new FormData(e.currentTarget));
      }}
    >
      {changedElsewhere && (
        <p
          role="status"
          className="rounded-lg bg-warning-soft p-2 text-sm text-warning-strong"
        >
          התיעוד עודכן בינתיים במקום אחר. הנתונים שהזנתם נשארו בטופס; שמירה
          תדרוש טעינה מחדש.
        </p>
      )}
      <fieldset disabled={pending} className="space-y-4">
        <legend className="sr-only">תיעוד השיחה השבועית</legend>
        <ChoiceGroup
          name="status"
          legend="סטטוס השיחה"
          options={[
            ["held", "התקיימה"],
            ["not_held", "לא התקיימה"],
          ]}
          value={status}
          onChange={setStatus}
          required
        />
        {status === "held" && (
          <>
            <div className="grid gap-4 sm:grid-cols-[1fr_1fr_1.4fr]">
              <label className="block">
                <span className="field-label">תאריך השיחה</span>
                <Input
                  type="date"
                  name="call_date"
                  min={first}
                  max={last}
                  defaultValue={
                    record?.call_date ?? (first <= today ? first : "")
                  }
                  required
                />
              </label>
              <label className="block">
                <span className="field-label">משך (דקות)</span>
                <Input
                  type="number"
                  name="duration"
                  min="1"
                  max="600"
                  step="1"
                  inputMode="numeric"
                  defaultValue={record?.duration_minutes ?? ""}
                  required
                />
              </label>
              <ChoiceGroup
                name="method"
                legend="אופן השיחה"
                options={Object.entries(methodLabel)}
                defaultValue={record?.conversation_method ?? undefined}
                required
              />
            </div>
            {fields.map(([name, label]) => (
              <label key={name} className="block">
                <span className="field-label">{label}</span>
                <textarea
                  name={name}
                  maxLength={500}
                  rows={2}
                  className="textarea-field"
                  defaultValue={record?.[name] ?? ""}
                  required
                />
              </label>
            ))}
            <ChoiceGroup
              name="medical_issue"
              legend="כאב או בעיה רפואית"
              options={[
                ["false", "לא"],
                ["true", "כן"],
              ]}
              defaultValue={
                record?.medical_issue == null
                  ? undefined
                  : String(record.medical_issue)
              }
              required
            />
            <p className="-mt-2 text-xs text-muted-foreground">
              סימון ״כן״ יוצר התראה אדומה למנהל. אין לכתוב אבחנה או המלצה
              טיפולית.
            </p>
          </>
        )}
        {status === "not_held" && (
          <label className="block">
            <span className="field-label">
              <PhoneOff className="me-1 inline size-4" aria-hidden="true" />
              סיבה (חובה)
            </span>
            <textarea
              name="reason"
              maxLength={500}
              rows={2}
              className="textarea-field"
              defaultValue={record?.not_held_reason ?? ""}
              required
            />
          </label>
        )}
        {status && (
          <label className="block">
            <span className="field-label">הערה נוספת (לא חובה)</span>
            <textarea
              name="note"
              maxLength={500}
              rows={2}
              className="textarea-field"
              defaultValue={record?.additional_note ?? ""}
            />
          </label>
        )}
      </fieldset>
      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending || !status || !hydrated}>
          {pending ? "שומר…" : "שמירת תיעוד השיחה"}
        </Button>
        {onCancel && (
          <Button
            type="button"
            variant="ghost"
            onClick={onCancel}
            disabled={pending}
          >
            ביטול
          </Button>
        )}
      </div>
    </form>
  );
}
