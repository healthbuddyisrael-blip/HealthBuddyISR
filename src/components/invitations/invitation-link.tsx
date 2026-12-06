"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, LoaderCircle } from "lucide-react";
import {
  copyInvitationLink,
  reissueExpiredInvitation,
} from "@/app/invitations/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorState, SuccessFeedback } from "@/components/shared/feedback";
import {
  LINK_COPIED_MESSAGE,
  type InvitationActionState,
} from "@/lib/invitations/model";

type CreatedInvitation = NonNullable<InvitationActionState["invitation"]>;

/**
 * Copies the existing registration link (no new token). The server action is
 * started inside the click so Safari keeps the user gesture for the clipboard
 * write (a promise-valued ClipboardItem). If the browser refuses clipboard
 * access, the link is shown in a read-only field for manual copying.
 */
export function CopyInvitationLinkButton({
  invitationId,
  variant = "outline",
  className,
}: {
  invitationId: string;
  variant?: "default" | "outline";
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "copied" }
    | { kind: "manual"; url: string }
    | { kind: "error"; message: string; expired: boolean }
  >({ kind: "idle" });
  const manualId = useId();
  const router = useRouter();

  async function copy() {
    if (busy) return;
    setBusy(true);
    setState({ kind: "idle" });
    const result = copyInvitationLink(invitationId);
    let copied = false;
    if (
      typeof ClipboardItem !== "undefined" &&
      typeof navigator.clipboard?.write === "function"
    ) {
      const blob = result.then((r) =>
        "url" in r
          ? new Blob([r.url], { type: "text/plain" })
          : Promise.reject(new Error("unavailable")),
      );
      blob.catch(() => {});
      try {
        await navigator.clipboard.write([
          new ClipboardItem({ "text/plain": blob }),
        ]);
        copied = true;
      } catch {
        // Unsupported promise items, denied permission, or an action error.
      }
    }
    try {
      const outcome = await result;
      if ("error" in outcome) {
        setState({
          kind: "error",
          message: outcome.error,
          expired: outcome.expired === true,
        });
        // Expired since the page loaded: re-render the list so the row shows
        // its explicit "new invitation" option.
        if (outcome.expired) router.refresh();
        return;
      }
      if (!copied && typeof navigator.clipboard?.writeText === "function") {
        try {
          await navigator.clipboard.writeText(outcome.url);
          copied = true;
        } catch {
          // Fall through to manual copy.
        }
      }
      setState(
        copied ? { kind: "copied" } : { kind: "manual", url: outcome.url },
      );
    } catch {
      setState({
        kind: "error",
        message: "לא ניתן להעתיק את הקישור כרגע. נסו שוב.",
        expired: false,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <Button
        type="button"
        variant={variant}
        onClick={copy}
        disabled={busy}
        aria-busy={busy}
        className={className}
      >
        {busy ? (
          <LoaderCircle
            aria-hidden="true"
            className="animate-spin motion-reduce:animate-none"
          />
        ) : (
          <Copy aria-hidden="true" />
        )}
        העתקת קישור להזמנה
      </Button>
      <div aria-live="polite">
        {state.kind === "copied" ? (
          <SuccessFeedback message={LINK_COPIED_MESSAGE} />
        ) : null}
        {state.kind === "manual" ? (
          <div className="space-y-2 rounded-xl border p-3">
            <label htmlFor={manualId} className="block text-sm font-semibold">
              לא ניתן להעתיק אוטומטית בדפדפן הזה. יש לסמן ולהעתיק את הקישור:
            </label>
            <Input
              id={manualId}
              readOnly
              dir="ltr"
              value={state.url}
              autoFocus
              onFocus={(event) => event.currentTarget.select()}
            />
          </div>
        ) : null}
      </div>
      {state.kind === "error" ? <ErrorState message={state.message} /> : null}
    </div>
  );
}

/** Explicit "new invitation" for an expired one; opens the share dialog on success. */
export function ReissueInvitationButton({
  invitationId,
  showButton = true,
}: {
  invitationId: string;
  /** Hidden once superseded; stays mounted so its dialog survives the refresh. */
  showButton?: boolean;
}) {
  const [state, action, pending] = useActionState(reissueExpiredInvitation, {});
  const [dismissed, setDismissed] = useState<InvitationActionState | null>(
    null,
  );
  return (
    <div className="space-y-3">
      {showButton ? (
        <form action={action}>
          <input type="hidden" name="invitationId" value={invitationId} />
          <Button type="submit" variant="outline" disabled={pending}>
            {pending ? "יוצרים…" : "יצירת הזמנה חדשה"}
          </Button>
        </form>
      ) : null}
      {state.error && !state.invitation ? (
        <ErrorState message={state.error} />
      ) : null}
      <InvitationLinkDialog
        invitation={dismissed === state ? undefined : state.invitation}
        onClose={() => setDismissed(state)}
      />
    </div>
  );
}

/**
 * Shown after an invitation row was committed (created, re-sent or re-issued).
 * Email failure still offers the link, because the invitation exists.
 */
export function InvitationLinkDialog({
  invitation,
  onClose,
}: {
  invitation: CreatedInvitation | undefined;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  // Native listener: fires for the close button, Escape and programmatic close.
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const handle = () => onCloseRef.current();
    dialog.addEventListener("close", handle);
    return () => dialog.removeEventListener("close", handle);
  }, []);
  useEffect(() => {
    const dialog = ref.current;
    if (invitation && dialog && !dialog.open) dialog.showModal();
    if (!invitation && dialog?.open) dialog.close();
  }, [invitation]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] max-w-none rounded-2xl border bg-card p-0 text-foreground shadow-lg backdrop:bg-black/50"
    >
      {invitation ? (
        <div className="space-y-5 p-5 sm:p-6">
          <h2 id={titleId} className="text-xl font-bold">
            {invitation.emailSent ? "ההזמנה נשלחה" : "ההזמנה נוצרה"}
          </h2>
          <p className="leading-7">
            {invitation.emailSent
              ? "נשלח מייל הזמנה לכתובת "
              : "ההזמנה לכתובת "}
            <bdi dir="ltr" className="break-all font-semibold">
              {invitation.email}
            </bdi>
            {invitation.emailSent ? "." : " נוצרה, אך שליחת המייל נכשלה."}
          </p>
          <p className="text-sm leading-6 text-muted-foreground">
            אפשר גם להעתיק את קישור ההרשמה ולשלוח אותו ידנית, למשל ב-WhatsApp.
            זה אותו קישור שבמייל, והוא מיועד רק לנמען — כל מי שמקבל אותו יכול
            להשלים את ההרשמה.
          </p>
          <CopyInvitationLinkButton
            invitationId={invitation.id}
            variant="default"
            className="w-full sm:w-auto"
          />
          <div className="flex justify-end">
            <Button
              type="button"
              variant="ghost"
              onClick={() => ref.current?.close()}
            >
              סגירה
            </Button>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
