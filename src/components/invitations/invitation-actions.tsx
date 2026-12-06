"use client";

import { useActionState, useState } from "react";
import { resendInvitation, revokeInvitation } from "@/app/invitations/actions";
import { Button } from "@/components/ui/button";
import { ErrorState, SuccessFeedback } from "@/components/shared/feedback";
import type { InvitationActionState } from "@/lib/invitations/model";
import {
  CopyInvitationLinkButton,
  InvitationLinkDialog,
  ReissueInvitationButton,
} from "./invitation-link";

/**
 * Rendered for EVERY row (keyed by id), whatever its status: after re-send or
 * re-issue the list re-renders and this row becomes revoked/superseded, and
 * the share dialog state must survive that.
 */
export function InvitationActions({
  id,
  status,
  canReissue = false,
}: {
  id: string;
  status: "pending" | "expired" | "revoked" | "accepted";
  /** Expired and not superseded by a newer invitation to the same address. */
  canReissue?: boolean;
}) {
  const pendingInvitation = status === "pending";
  const [resend, sendAction, sending] = useActionState(resendInvitation, {});
  const [revoke, revokeAction, revoking] = useActionState(revokeInvitation, {});
  const [dismissed, setDismissed] = useState<InvitationActionState | null>(
    null,
  );
  const busy = sending || revoking;
  return (
    <div className="space-y-3">
      {pendingInvitation ? (
        <CopyInvitationLinkButton invitationId={id} />
      ) : null}
      {status === "expired" ? (
        <ReissueInvitationButton invitationId={id} showButton={canReissue} />
      ) : null}
      <InvitationLinkDialog
        invitation={dismissed === resend ? undefined : resend.invitation}
        onClose={() => setDismissed(resend)}
      />
      {pendingInvitation || status === "expired" ? (
        <div className="flex flex-wrap items-start gap-3">
          {pendingInvitation ? (
            <form action={sendAction}>
              <input type="hidden" name="invitationId" value={id} />
              <Button type="submit" variant="outline" disabled={busy}>
                {sending ? "שולחים…" : "שליחה מחדש"}
              </Button>
            </form>
          ) : null}
          <details className="rounded-xl border p-3">
            <summary className="min-h-12 cursor-pointer content-center font-semibold text-destructive focus-visible:outline-2 focus-visible:outline-offset-4">
              ביטול הזמנה
            </summary>
            <form action={revokeAction} className="space-y-3 pt-3">
              <input type="hidden" name="invitationId" value={id} />
              <p className="font-semibold">לבטל את ההזמנה?</p>
              <p>לא ניתן יהיה להשתמש בקישור שנשלח.</p>
              <Button type="submit" variant="destructive" disabled={busy}>
                {revoking ? "מבטלים…" : "כן, ביטול הזמנה"}
              </Button>
            </form>
          </details>
        </div>
      ) : null}
      {resend.error || revoke.error ? (
        <ErrorState message={resend.error ?? revoke.error ?? ""} />
      ) : null}
      {resend.success || revoke.success ? (
        <SuccessFeedback message={resend.success ?? revoke.success ?? ""} />
      ) : null}
    </div>
  );
}
