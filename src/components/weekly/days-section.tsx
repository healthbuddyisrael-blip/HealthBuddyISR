"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Camera,
  CheckCheck,
  Dumbbell,
  HeartPulse,
  Info,
  Pencil,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { ChoiceGroup } from "@/components/ui/choice-group";
import { cn } from "@/lib/utils";
import { formatSteps } from "@/lib/steps/model";
import type { DailyReport } from "@/lib/pilot/daily";
import {
  dayLetter,
  dayName,
  dayStateLabel,
  formatDayMonth,
  type DayState,
  type DayStatus,
} from "@/lib/weekly/model";
import { DayMark } from "./day-strip";
import { DayDetails } from "./day-details";
import { EvidenceViewer } from "./evidence-viewer";
import { compressScreenshot } from "@/lib/pilot/image";
import { formatDateTime } from "@/lib/weekly/model";
import { ResolveAlert } from "./resolve-alert";
import { DayCheck } from "./day-check";
import { useHydrated } from "@/lib/use-hydrated";

const stateTone = {
  complete: "success",
  missing_evidence: "warning",
  missing_evidence_approved: "neutral",
  not_reported: "neutral",
  not_reported_approved: "neutral",
  not_required: "neutral",
  future: "neutral",
} as const;
const rowAccent: Record<DayState, string> = {
  complete: "border-s-success",
  missing_evidence: "border-s-warning",
  missing_evidence_approved: "border-s-input",
  not_reported: "border-s-input/40",
  not_reported_approved: "border-s-input",
  not_required: "border-s-transparent",
  future: "border-s-transparent",
};
const yesNo = (v: boolean | null | undefined) =>
  v == null ? "—" : v ? "כן" : "לא";

export function DaysSection({
  traineeId,
  days,
  reports,
  audit,
  editable,
  admin,
  canEditDay,
  initialOpen,
  initialDetails,
  today,
}: {
  traineeId: string;
  days: DayStatus[];
  reports: DailyReport[];
  audit: import("@/lib/pilot/daily").DailyAudit[];
  editable: boolean;
  admin: boolean;
  canEditDay: (date: string) => boolean;
  initialOpen: string | null;
  initialDetails: string | null;
  /** Business date; admins can approve gaps of past and current days. */
  today?: string;
}) {
  const [open, setOpen] = useState<string | null>(initialOpen);
  const [details, setDetails] = useState<string | null>(initialDetails);
  const [announce, setAnnounce] = useState("");
  // Focus moves into the editor only after a user action, never on page load.
  const [userOpened, setUserOpened] = useState(false);
  // Bumped to reload an open editor with the latest revision on request.
  const [epoch, setEpoch] = useState(0);
  // Values confirmed by the server are shown immediately; the page data
  // refreshes in the background and replaces them once it arrives.
  const [saved, setSaved] = useState<
    Record<string, SavedDay & { replacedRevision: number | null }>
  >({});
  // A local value applies only until the refreshed report (a newer revision)
  // arrives, so it never hides a later change made by someone else.
  const localFor = (date: string) => {
    const local = saved[date];
    return local && (report(date)?.revision ?? null) === local.replacedRevision
      ? local
      : undefined;
  };
  const withSaved = (d: DayStatus): DayStatus => {
    const local = localFor(d.date);
    if (!local) return d;
    return {
      ...d,
      fact: {
        date: d.date,
        steps: local.steps,
        strength: local.strength,
        aerobic: local.aerobic,
        evidence: local.evidence,
      },
      state: local.evidence ? "complete" : "missing_evidence",
    };
  };
  const report = (date: string) =>
    reports.find((r) => r.reporting_date === date);
  const nextEditable = (after: string) =>
    days.find((d) => d.date > after && canEditDay(d.date) && !d.fact)?.date ??
    null;
  return (
    <div>
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
      <div
        className="hidden grid-cols-[minmax(8rem,1.3fr)_1fr_0.8fr_0.8fr_1.2fr_auto] gap-3 border-b px-4 pb-1.5 text-xs font-medium text-muted-foreground md:grid"
        aria-hidden="true"
      >
        <span>יום</span>
        <span>צעדים</span>
        <span>כוח</span>
        <span>אירובי</span>
        <span>צילום</span>
        <span className="w-20" />
      </div>
      <ul className="divide-y" aria-label="דיווחים יומיים">
        {days.map((original) => {
          const d = withSaved(original);
          const updating = !!localFor(d.date);
          const r = report(d.date);
          const editing = open === d.date && editable && canEditDay(d.date);
          return (
            <li
              key={d.date}
              id={`day-${d.date}`}
              className={cn(
                "border-s-4 px-3 py-1.5 sm:px-4",
                rowAccent[d.state],
                editing && "bg-accent/40",
              )}
            >
              {/* Clicking the row toggles its details, like the פרטים button
                  (which stays the keyboard path); the row's own controls keep
                  their action. */}
              <div
                className={cn(
                  "grid grid-cols-[minmax(3.75rem,auto)_1fr_auto_auto] items-center gap-x-2 md:grid-cols-[minmax(8rem,1.3fr)_1fr_0.8fr_0.8fr_1.2fr_auto] md:gap-x-3",
                  r && "cursor-pointer",
                )}
                onClick={(e) => {
                  if (
                    !r ||
                    (e.target as HTMLElement).closest(
                      "button,a,input,select,textarea,dialog,[role=dialog]",
                    )
                  )
                    return;
                  setDetails(details === d.date ? null : d.date);
                }}
              >
                <div className="flex items-baseline gap-1.5">
                  <span className="font-semibold">
                    <span aria-hidden="true" className="md:hidden">
                      {dayLetter(d.date)}
                    </span>
                    <span className="sr-only md:not-sr-only">
                      יום {dayName(d.date)}
                    </span>
                  </span>
                  <span className="num text-xs text-muted-foreground md:text-sm">
                    {formatDayMonth(d.date)}
                  </span>
                  {updating && (
                    <span className="text-[11px] text-muted-foreground">
                      נשמר · מתעדכן…
                    </span>
                  )}
                </div>
                {/* Mobile: steps and workouts share one cell; md: own columns. */}
                <div className="flex min-w-0 items-center gap-2.5 md:contents">
                  <span className="num font-semibold">
                    <span className="sr-only">צעדים </span>
                    {d.fact ? formatSteps(d.fact.steps) : "—"}
                  </span>
                  {[
                    ["כוח", Dumbbell, d.fact?.strength],
                    ["אירובי", HeartPulse, d.fact?.aerobic],
                  ].map(([label, Icon, value]) => {
                    const I = Icon as typeof Dumbbell;
                    return (
                      <span
                        key={label as string}
                        className={cn(
                          "flex items-center gap-0.5 text-xs md:text-sm",
                          !d.fact && "hidden md:flex",
                          value === false && "text-muted-foreground",
                        )}
                      >
                        <I className="size-3.5 md:hidden" aria-hidden="true" />
                        <span className="sr-only">{label as string} </span>
                        {yesNo(value as boolean | null | undefined)}
                      </span>
                    );
                  })}
                </div>
                <div>
                  <span
                    className={cn(
                      "flex size-6 items-center justify-center rounded-full border md:hidden",
                      d.state === "complete" &&
                        "border-success bg-success text-white",
                      d.state === "missing_evidence" &&
                        "border-warning bg-warning text-white",
                      d.state !== "complete" &&
                        d.state !== "missing_evidence" &&
                        "border-input/50 text-muted-foreground",
                    )}
                    title={dayStateLabel[d.state]}
                  >
                    <DayMark state={d.state} />
                    <span className="sr-only">{dayStateLabel[d.state]}</span>
                  </span>
                  <span className="hidden md:inline">
                    <Badge tone={stateTone[d.state]} icon={false}>
                      <span className="inline-flex items-center gap-1">
                        <span
                          className={cn(
                            "flex size-4 items-center justify-center rounded-full",
                            d.state === "complete" && "bg-success text-white",
                            d.state === "missing_evidence" &&
                              "bg-warning text-white",
                          )}
                          aria-hidden="true"
                        >
                          <DayMark state={d.state} />
                        </span>
                        {dayStateLabel[d.state]}
                      </span>
                    </Badge>
                  </span>
                </div>
                <div className="flex justify-end gap-1">
                  {/* Manual check of a reported day; also approves a missing photo. */}
                  {admin && today && d.date <= today && d.fact && (
                    <DayCheck
                      traineeId={traineeId}
                      date={d.date}
                      checked={d.checked}
                    />
                  )}
                  {r?.screenshot_path && (
                    <EvidenceViewer traineeId={traineeId} date={d.date} />
                  )}
                  {r && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="px-2"
                      aria-expanded={details === d.date}
                      onClick={() =>
                        setDetails(details === d.date ? null : d.date)
                      }
                    >
                      <Info className="md:hidden" aria-hidden="true" />
                      <span className="sr-only md:not-sr-only">פרטים</span>
                    </Button>
                  )}
                  {editable && canEditDay(d.date) && !editing && (
                    <Button
                      type="button"
                      size="sm"
                      variant={d.fact ? "outline" : "secondary"}
                      className="px-2 md:px-3"
                      onClick={() => {
                        setUserOpened(true);
                        setOpen(d.date);
                      }}
                      aria-label={`${d.fact ? "עריכת" : "דיווח"} יום ${dayName(d.date)}`}
                    >
                      <Pencil aria-hidden="true" />
                      <span className="hidden md:inline">
                        {d.fact ? "עריכה" : "דיווח"}
                      </span>
                    </Button>
                  )}
                </div>
              </div>
              {d.approval && !d.checked && (
                <p className="pb-1 ps-1 text-xs text-muted-foreground">
                  {d.state === "not_reported_approved"
                    ? "נתונים חסרים — אושר ע״י מנהל"
                    : "צילום חסר — אושר ע״י מנהל"}{" "}
                  · <bdi>{d.approval.resolved_by_name}</bdi> ·{" "}
                  <span className="num">
                    {formatDateTime(d.approval.resolved_at)}
                  </span>
                  {d.approval.reason && ` · ${d.approval.reason}`}
                </p>
              )}
              {d.checked && !admin && (
                <p className="flex items-center gap-1 pb-1 ps-1 text-xs text-muted-foreground">
                  <CheckCheck
                    className="size-3.5 text-success"
                    aria-hidden="true"
                  />
                  <span>
                    {d.state === "missing_evidence_approved"
                      ? "נבדק ע״י מנהל (ללא צילום)"
                      : "נבדק ע״י מנהל"}{" "}
                    · <bdi>{d.checked.resolved_by_name}</bdi> ·{" "}
                    <span className="num">
                      {formatDateTime(d.checked.resolved_at)}
                    </span>
                    {d.checked.reason && ` · ${d.checked.reason}`}
                  </span>
                </p>
              )}
              {admin &&
                today &&
                d.date <= today &&
                d.state === "not_reported" && (
                  <div className="flex pb-1.5">
                    <ResolveAlert
                      traineeId={traineeId}
                      date={d.date}
                      types={["missing_steps", "missing_screenshot"]}
                      label="אישור חוסר צעדים וצילום"
                      description="היום יישאר ללא דיווח (לא ייספר כאפס צעדים), וההתראה תיסגר. הפעולה נשמרת עם שמך והשעה."
                    />
                  </div>
                )}
              {editing && (
                <DayEditor
                  // Not keyed by revision: a live refresh must never discard
                  // what the user is typing (see DayEditor's base revision).
                  key={`${d.date}:${epoch}`}
                  traineeId={traineeId}
                  date={d.date}
                  report={r}
                  autoFocus={userOpened}
                  onCancel={() => setOpen(null)}
                  onReload={() => setEpoch((n) => n + 1)}
                  onSaved={(message, next, values) => {
                    setSaved((current) => ({
                      ...current,
                      [d.date]: {
                        ...values,
                        replacedRevision: r?.revision ?? null,
                      },
                    }));
                    setAnnounce(message);
                    // Live-region text must not outlive the state it describes.
                    setTimeout(() => setAnnounce(""), 5000);
                    setUserOpened(true);
                    setOpen(next ? nextEditable(d.date) : null);
                  }}
                />
              )}
              {details === d.date && r && (
                <DayDetails
                  report={r}
                  audit={audit.filter((a) => a.reporting_date === d.date)}
                  admin={admin}
                />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

type SavedDay = {
  steps: number;
  strength: boolean;
  aerobic: boolean;
  evidence: boolean;
};

function DayEditor({
  traineeId,
  date,
  report,
  autoFocus,
  onCancel,
  onReload,
  onSaved,
}: {
  traineeId: string;
  date: string;
  report?: DailyReport;
  autoFocus: boolean;
  onCancel: () => void;
  onReload: () => void;
  onSaved: (message: string, next: boolean, values: SavedDay) => void;
}) {
  const router = useRouter();
  // The revision this edit started from. Saving against it keeps the
  // server's stale-edit check meaningful when another session changes the day.
  const [baseRevision] = useState(report?.revision ?? null);
  const changedElsewhere = (report?.revision ?? null) !== baseRevision;
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const hydrated = useHydrated();
  const stepsRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!autoFocus) return;
    stepsRef.current?.focus({ preventScroll: true });
    stepsRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [autoFocus]);
  const submit = (form: FormData, next: boolean) => {
    const strength = form.get("strength");
    const aerobic = form.get("aerobic");
    const steps = String(form.get("steps") ?? "").trim();
    if (!/^\d+$/.test(steps)) {
      setError("יש להזין מספר צעדים (0 ומעלה).");
      return;
    }
    if (
      (strength !== "true" && strength !== "false") ||
      (aerobic !== "true" && aerobic !== "false")
    ) {
      setError("יש לענות על שתי שאלות האימון.");
      return;
    }
    form.set(
      "report",
      JSON.stringify({
        trainee_id: traineeId,
        reporting_date: date,
        steps: Number(steps),
        strength_completed: strength === "true",
        aerobic_completed: aerobic === "true",
        revision: baseRevision,
      }),
    );
    const file = form.get("screenshot");
    if (!(file instanceof File) || file.size === 0) form.delete("screenshot");
    setError("");
    startTransition(async () => {
      try {
        if (file instanceof File && file.size > 0)
          form.set("screenshot", await compressScreenshot(file));
        const { savePilotDailyReport } = await import("@/app/pilot/actions");
        const result = await savePilotDailyReport(form);
        if (!result.ok) {
          setError(result.message);
          return;
        }
        // Success is shown only after the server confirmed the write; the
        // row shows the confirmed values at once while the page refreshes.
        router.refresh();
        onSaved(result.message, next, {
          steps: Number(steps),
          strength: strength === "true",
          aerobic: aerobic === "true",
          evidence:
            (file instanceof File && file.size > 0) ||
            !!report?.screenshot_path,
        });
      } catch (e) {
        // Compression explains itself in Hebrew; anything else is generic.
        setError(
          e instanceof Error && /[֐-׿]/.test(e.message)
            ? e.message
            : "השמירה נכשלה. הנתונים נשארו בטופס; נסו שוב.",
        );
        console.error("day save failed", e instanceof Error ? e.message : e);
      }
    });
  };
  return (
    <form
      className="mt-3 rounded-xl border bg-card p-3 sm:p-4"
      onSubmit={(e) => {
        e.preventDefault();
        const submitter = (e.nativeEvent as SubmitEvent)
          .submitter as HTMLButtonElement | null;
        submit(new FormData(e.currentTarget), submitter?.value === "next");
      }}
    >
      {changedElsewhere && (
        <div
          role="status"
          className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning-soft p-2 text-sm text-warning-strong"
        >
          היום עודכן בינתיים על ידי משתמש אחר. הנתונים שהזנתם נשארו בטופס.
          <Button type="button" size="sm" variant="outline" onClick={onReload}>
            טעינת הגרסה העדכנית
          </Button>
        </div>
      )}
      <fieldset disabled={pending} className="grid gap-4 sm:grid-cols-3">
        <legend className="sr-only">
          דיווח ליום {dayName(date)} {formatDayMonth(date)}
        </legend>
        <label className="block">
          <span className="field-label">צעדים</span>
          <Input
            ref={stepsRef}
            name="steps"
            type="number"
            min="0"
            max="2147483647"
            step="1"
            inputMode="numeric"
            defaultValue={report?.steps ?? ""}
            required
          />
          <span className="field-hint">גם 0 הוא דיווח תקין.</span>
        </label>
        <ChoiceGroup
          name="strength"
          legend="אימון כוח"
          options={[
            ["true", "כן"],
            ["false", "לא"],
          ]}
          defaultValue={
            report?.strength_completed == null
              ? undefined
              : String(report.strength_completed)
          }
          required
        />
        <ChoiceGroup
          name="aerobic"
          legend="אימון אירובי"
          options={[
            ["true", "כן"],
            ["false", "לא"],
          ]}
          defaultValue={
            report?.aerobic_completed == null
              ? undefined
              : String(report.aerobic_completed)
          }
          required
        />
        <details className="sm:col-span-3">
          <summary className="inline-flex items-center gap-1.5 text-sm font-medium text-primary">
            <Camera className="size-4" aria-hidden="true" />
            {report?.screenshot_path
              ? "החלפת הצילום הקיים (לא חובה)"
              : "צירוף צילום ליום זה (לא חובה)"}
          </summary>
          <label className="mt-2 block">
            <span className="field-label">
              צילום מאפליקציית בריאות — PNG, JPEG או WebP עד 3MB
            </span>
            <Input
              type="file"
              name="screenshot"
              accept="image/png,image/jpeg,image/webp"
            />
            <span className="field-hint">
              אפשר גם לשמור עכשיו ולהעלות את כל צילומי השבוע יחד בהמשך.
            </span>
          </label>
        </details>
      </fieldset>
      {error && (
        <p role="alert" className="mt-3 text-sm font-medium text-destructive">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="submit" value="next" disabled={pending || !hydrated}>
          {pending ? "שומר…" : "שמירה ומעבר ליום הבא"}
        </Button>
        <Button
          type="submit"
          value="close"
          variant="outline"
          disabled={pending || !hydrated}
        >
          שמירה
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={pending}
          onClick={onCancel}
        >
          ביטול
        </Button>
      </div>
    </form>
  );
}
