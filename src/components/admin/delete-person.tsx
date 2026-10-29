"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Administrator-only permanent deletion. Two steps (open → confirm); the page
 * leaves only after the server confirmed the deletion.
 */
export function DeletePerson({
  personId,
  name,
  kind,
  traineeCount = 0,
  redirectTo,
}: {
  personId: string;
  name: string;
  kind: "coach" | "trainee";
  traineeCount?: number;
  redirectTo: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const label = kind === "coach" ? "מחיקת הסטודנט המלווה" : "מחיקת המתאמן";
  return (
    <section
      aria-label={label}
      className="rounded-2xl border border-destructive/40 p-4"
    >
      {!open ? (
        <Button
          type="button"
          variant="outline"
          className="border-destructive text-destructive"
          onClick={() => {
            setError("");
            setOpen(true);
          }}
        >
          <Trash2 aria-hidden="true" />
          {label}
        </Button>
      ) : (
        <div className="space-y-3">
          <p className="font-semibold text-destructive">
            למחוק לצמיתות את <bdi>{name}</bdi>?
          </p>
          <p className="text-sm">
            {kind === "coach" && traineeCount > 0
              ? `יימחקו גם ${traineeCount === 1 ? "המתאמן המשויך" : `כל ${traineeCount} המתאמנים המשויכים`} אליו, `
              : ""}
            כל הדיווחים, הצילומים, השיחות והאישורים יימחקו והחשבון יוסר. לא ניתן
            לבטל פעולה זו.
          </p>
          {error && (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="destructive"
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  setError("");
                  try {
                    const { deletePerson } =
                      await import("@/app/admin/actions");
                    const result = await deletePerson(personId);
                    if (!result.ok) {
                      setError(result.message);
                      return;
                    }
                    router.replace(redirectTo);
                  } catch {
                    setError("המחיקה נכשלה. נסו שוב.");
                  }
                })
              }
            >
              {pending ? "מוחק…" : "כן, למחוק לצמיתות"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => setOpen(false)}
            >
              ביטול
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
