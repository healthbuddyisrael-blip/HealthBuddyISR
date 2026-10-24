"use client";
/* eslint-disable @next/next/no-img-element -- Local blob previews and private signed URLs must not use the image optimizer. */
import { compressScreenshot } from "@/lib/pilot/image";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CircleCheck,
  ImagePlus,
  LoaderCircle,
  RefreshCw,
  Trash2,
  TriangleAlert,
  Upload,
  Wand2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { DailyReport } from "@/lib/pilot/daily";
import {
  dayLetter,
  dayName,
  dayRef,
  defaultAssignments,
  formatDayMonth,
  planIssues,
  type DayOption,
  type DayStatus,
} from "@/lib/weekly/model";

type ItemState = "ready" | "uploading" | "done" | "failed";
type Item = {
  id: string;
  file: File;
  preview: string;
  date: string | null;
  replace: boolean;
  state: ItemState;
  error?: string;
};

export function BulkEvidence({
  traineeId,
  week,
  days,
  reports,
  canUseDay,
  onAttached,
}: {
  traineeId: string;
  week: string;
  days: DayStatus[];
  reports: DailyReport[];
  canUseDay: (date: string) => boolean;
  /** Called per saved screenshot with the report revision it replaced. */
  onAttached?: (date: string, revision: number) => void;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const replacing = useRef<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const latest = useRef(items);
  useEffect(() => {
    latest.current = items;
  }, [items]);
  useEffect(
    () => () => latest.current.forEach((i) => URL.revokeObjectURL(i.preview)),
    [],
  );
  const report = (date: string) =>
    reports.find((r) => r.reporting_date === date);
  const options: DayOption[] = days.map((d) => ({
    date: d.date,
    reported: !!d.fact,
    hasEvidence: !!d.fact?.evidence,
    selectable: canUseDay(d.date),
  }));
  const issues = planIssues(
    items.map((i) => ({ ...i, done: i.state === "done" })),
    options,
  );
  const pending = items.filter((i) => i.state !== "done");
  const update = (id: string, patch: Partial<Item>) =>
    setItems((list) => list.map((i) => (i.id === id ? { ...i, ...patch } : i)));

  const add = (files: FileList | null) => {
    if (!files?.length) return;
    // Deterministic: the picker's selection order → Sunday, Monday, …
    const list = Array.from(files);
    const dates = defaultAssignments(list.length, week);
    const added = list.map((file, i) => ({
      id: crypto.randomUUID(),
      file,
      preview: URL.createObjectURL(file),
      date: dates[i] && canUseDay(dates[i]!) ? dates[i]! : null,
      replace: false,
      state: "ready" as const,
    }));
    setItems((current) => [
      ...current.filter((i) => i.state !== "done"),
      ...added,
    ]);
    setNotice(
      list.length > 7
        ? `נבחרו ${list.length} תמונות. ${list.length - 7} התמונות האחרונות לא שויכו ליום — בחרו יום או הסירו אותן.`
        : "",
    );
  };
  const assignToMissing = () => {
    const free = days
      .filter((d) => d.fact && !d.fact.evidence && canUseDay(d.date))
      .map((d) => d.date);
    let n = 0;
    setItems((list) =>
      list.map((i) =>
        i.state === "done"
          ? i
          : { ...i, date: free[n++] ?? null, replace: false },
      ),
    );
  };
  const remove = (id: string) =>
    setItems((list) => {
      const target = list.find((i) => i.id === id);
      if (target) URL.revokeObjectURL(target.preview);
      return list.filter((i) => i.id !== id);
    });
  const swapFile = (files: FileList | null) => {
    const id = replacing.current;
    const file = files?.[0];
    if (!id || !file) return;
    setItems((list) =>
      list.map((i) => {
        if (i.id !== id) return i;
        URL.revokeObjectURL(i.preview);
        // A new image gets a new upload identity.
        return {
          ...i,
          id: crypto.randomUUID(),
          file,
          preview: URL.createObjectURL(file),
          state: "ready",
          error: undefined,
        };
      }),
    );
    replacing.current = null;
  };

  const upload = async () => {
    if (busy || issues.size || !pending.length) return;
    setBusy(true);
    setNotice("");
    const { attachDayEvidence } = await import("@/app/weekly/actions");
    let failures = 0;
    for (const item of pending) {
      update(item.id, { state: "uploading", error: undefined });
      try {
        // Always resized/re-encoded (see src/lib/pilot/image.ts).
        const file = await compressScreenshot(item.file);
        const form = new FormData();
        form.set(
          "meta",
          JSON.stringify({
            trainee_id: traineeId,
            date: item.date,
            revision: report(item.date!)?.revision ?? 0,
            upload_id: item.id,
            replace: item.replace,
          }),
        );
        form.set("file", file);
        const result = await attachDayEvidence(form);
        if (result.ok) {
          update(item.id, { state: "done" });
          onAttached?.(item.date!, report(item.date!)?.revision ?? 0);
        } else {
          failures++;
          update(item.id, { state: "failed", error: result.message });
        }
      } catch (e) {
        failures++;
        update(item.id, {
          state: "failed",
          error:
            e instanceof Error && /[֐-׿]/.test(e.message)
              ? e.message
              : "ההעלאה נכשלה (בעיית רשת?). אפשר לנסות שוב.",
        });
      }
    }
    setBusy(false);
    setNotice(
      failures
        ? `${pending.length - failures} צילומים נשמרו, ${failures} נכשלו. התמונות שנכשלו נשארו ברשימה — אפשר לנסות שוב בלי ליצור כפילויות.`
        : `כל ${pending.length} הצילומים נשמרו.`,
    );
    router.refresh();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-input/40 bg-muted/40 px-4 py-6 text-center">
        <ImagePlus className="size-8 text-primary" aria-hidden="true" />
        <div>
          <p className="font-semibold">העלאת צילומי מסך</p>
          <p className="text-sm text-muted-foreground">
            בחרו את כל צילומי השבוע יחד. הסדר שבו בחרתם קובע את השיוך: הראשונה
            ליום א׳, השנייה ליום ב׳ וכן הלאה — ואפשר לשנות לפני השמירה.
          </p>
        </div>
        <input
          ref={input}
          id="bulk-evidence-input"
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          onChange={(e) => {
            add(e.currentTarget.files);
            e.currentTarget.value = "";
          }}
        />
        <Button
          type="button"
          onClick={() => input.current?.click()}
          disabled={busy}
        >
          <Upload aria-hidden="true" />
          העלאת צילומי מסך
        </Button>
      </div>
      <input
        ref={replaceInput}
        id="bulk-evidence-replace"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          swapFile(e.currentTarget.files);
          e.currentTarget.value = "";
        }}
      />
      {notice && (
        <p
          role="status"
          className="rounded-xl bg-info-soft px-3 py-2 text-sm text-info"
        >
          {notice}
        </p>
      )}
      {items.length > 0 && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">
              {items.length} תמונות · {pending.length} ממתינות לשמירה
            </p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={assignToMissing}
              disabled={busy || !pending.length}
            >
              <Wand2 aria-hidden="true" />
              שיוך לימים שחסר בהם צילום
            </Button>
          </div>
          <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((item, index) => {
              const issue = issues.get(item.id);
              const day = item.date
                ? options.find((o) => o.date === item.date)
                : null;
              const locked =
                busy || item.state === "done" || item.state === "uploading";
              return (
                <li
                  key={item.id}
                  className={cn(
                    "flex gap-3 rounded-xl border bg-card p-3",
                    issue && "border-warning",
                    item.state === "failed" && "border-destructive/60",
                    item.state === "done" &&
                      "border-success/50 bg-success-soft/40",
                  )}
                >
                  <div className="relative h-28 w-20 shrink-0 overflow-hidden rounded-lg border bg-muted">
                    <img
                      src={item.preview}
                      alt={`תמונה ${index + 1}${item.date ? ` ל${dayRef(item.date)}` : ""}`}
                      className="size-full object-cover"
                    />
                    <span className="num absolute start-1 top-1 rounded bg-black/60 px-1.5 text-[11px] font-semibold text-white">
                      {index + 1}
                    </span>
                  </div>
                  <div className="min-w-0 flex-1 space-y-2">
                    <label className="block">
                      <span className="sr-only">
                        יום עבור תמונה {index + 1}
                      </span>
                      <select
                        className="select-field min-h-10 text-sm"
                        value={item.date ?? ""}
                        disabled={locked}
                        onChange={(e) =>
                          update(item.id, {
                            date: e.currentTarget.value || null,
                            replace: false,
                            state:
                              item.state === "failed" ? "ready" : item.state,
                          })
                        }
                      >
                        <option value="">לא משויך</option>
                        {options.map((o) => (
                          <option
                            key={o.date}
                            value={o.date}
                            disabled={!o.selectable}
                          >
                            {`יום ${dayName(o.date)} ${dayLetter(o.date)} · ${formatDayMonth(o.date)}${o.hasEvidence ? " · יש צילום" : !o.reported ? " · לא דווח" : ""}`}
                          </option>
                        ))}
                      </select>
                    </label>
                    {day?.hasEvidence && item.state !== "done" && (
                      <label className="flex items-start gap-2 text-xs">
                        <input
                          type="checkbox"
                          className="mt-0.5 size-4 accent-[var(--primary)]"
                          checked={item.replace}
                          disabled={locked}
                          onChange={(e) =>
                            update(item.id, {
                              replace: e.currentTarget.checked,
                            })
                          }
                        />
                        החלפת הצילום הקיים (הקודם נשמר בהיסטוריה)
                      </label>
                    )}
                    <ItemStatus
                      state={item.state}
                      error={item.error}
                      issue={issue}
                    />
                    {item.state !== "done" && (
                      <div className="flex flex-wrap gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={locked}
                          onClick={() => {
                            replacing.current = item.id;
                            replaceInput.current?.click();
                          }}
                        >
                          <RefreshCw aria-hidden="true" />
                          החלפה
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="text-destructive"
                          disabled={locked}
                          onClick={() => remove(item.id)}
                          aria-label={`הסרת תמונה ${index + 1}`}
                        >
                          <Trash2 aria-hidden="true" />
                          הסרה
                        </Button>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          <div className="flex flex-wrap items-center gap-3">
            {pending.length > 0 && (
              <Button
                type="button"
                onClick={upload}
                disabled={busy || issues.size > 0 || pending.length === 0}
              >
                {busy ? (
                  <LoaderCircle className="animate-spin" aria-hidden="true" />
                ) : (
                  <Upload aria-hidden="true" />
                )}
                {busy
                  ? "שומר צילומים…"
                  : items.some((i) => i.state === "failed")
                    ? `ניסיון חוזר (${pending.length})`
                    : `שמירת ${pending.length} צילומים`}
              </Button>
            )}
            {issues.size > 0 && (
              <p className="text-sm text-warning-strong">
                יש לתקן {issues.size} שיוכים לפני השמירה.
              </p>
            )}
            {!busy && items.length > 0 && pending.length === 0 && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  items.forEach((i) => URL.revokeObjectURL(i.preview));
                  setItems([]);
                }}
              >
                ניקוי הרשימה
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function ItemStatus({
  state,
  error,
  issue,
}: {
  state: ItemState;
  error?: string;
  issue?: string;
}) {
  if (state === "uploading")
    return (
      <p className="flex items-center gap-1 text-xs text-info" role="status">
        <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
        מעלה…
      </p>
    );
  if (state === "done")
    return (
      <p className="flex items-center gap-1 text-xs font-medium text-success-strong">
        <CircleCheck className="size-3.5" aria-hidden="true" />
        נשמר
      </p>
    );
  const text = state === "failed" ? error : issue;
  if (!text)
    return <p className="text-xs text-muted-foreground">מוכן לשמירה</p>;
  return (
    <p
      className={cn(
        "flex items-start gap-1 text-xs",
        state === "failed" ? "text-destructive" : "text-warning-strong",
      )}
    >
      <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      {text}
    </p>
  );
}
