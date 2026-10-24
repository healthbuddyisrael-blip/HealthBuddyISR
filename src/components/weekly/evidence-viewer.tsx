"use client";
/* eslint-disable @next/next/no-img-element -- Evidence uses private short-lived URLs. */
import { useEffect, useRef, useState } from "react";
import { Camera, ExternalLink, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dayName, formatDayMonth } from "@/lib/weekly/model";

/**
 * One tap from the day row to the day's screenshot. The link is requested when
 * opened (fresh, short-lived), so it never shows an expired image.
 */
export function EvidenceViewer({
  traineeId,
  date,
}: {
  traineeId: string;
  date: string;
}) {
  const [open, setOpen] = useState(false);
  const label = `צילום של יום ${dayName(date)} ${formatDayMonth(date)}`;
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="px-2"
        aria-label={`צפייה ב${label}`}
        onClick={() => setOpen(true)}
      >
        <Camera aria-hidden="true" />
        <span className="hidden md:inline">צילום</span>
      </Button>
      {open && (
        <EvidenceDialog
          traineeId={traineeId}
          date={date}
          label={label}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function EvidenceDialog({
  traineeId,
  date,
  label,
  onClose,
}: {
  traineeId: string;
  date: string;
  label: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const element = ref.current;
    const previous = document.activeElement as HTMLElement | null;
    element?.showModal();
    let active = true;
    import("@/app/weekly/actions")
      .then(({ dayEvidenceUrl }) =>
        dayEvidenceUrl({ trainee_id: traineeId, date }),
      )
      .then((r) => {
        if (!active) return;
        if (r.ok) setUrl(r.url);
        else setError(r.message);
      })
      .catch(() => active && setError("לא הצלחנו לטעון את הצילום. נסו שוב."));
    return () => {
      active = false;
      element?.close();
      previous?.focus();
    };
  }, [traineeId, date]);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={onClose}
      className="entry-dialog sm:max-w-lg"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold">{label}</h2>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="סגירה"
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : !url ? (
        <p role="status" className="py-10 text-center text-muted-foreground">
          טוענים את הצילום…
        </p>
      ) : (
        <>
          <img
            src={url}
            alt={label}
            className="max-h-[70dvh] w-full rounded-lg border bg-muted object-contain"
          />
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary underline"
          >
            <ExternalLink className="size-4" aria-hidden="true" />
            פתיחה בגודל מלא
          </a>
        </>
      )}
    </dialog>
  );
}
