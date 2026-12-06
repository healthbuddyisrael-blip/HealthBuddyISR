"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentProfile, requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import {
  generateInvitationCredentials,
  invitationTokenFromNonce,
} from "@/lib/invitations/tokens";
import { invitationUrl } from "@/lib/invitations/url";
import { getValidInvitation } from "@/lib/invitations/server";
import {
  createCoachInvitationSchema,
  createTraineeInvitationSchema,
  invitationSummarySchema,
  invitationOperationError,
  type CopyInvitationLinkResult,
  type InvitationActionState,
} from "@/lib/invitations/model";
import { sendInvitation } from "@/lib/email/send-invitation";
import type { AuthActionState } from "@/lib/validation/auth";

function revalidateInvitations() {
  revalidatePath("/admin");
  revalidatePath("/admin/invitations");
  revalidatePath("/coach");
  revalidatePath("/coach/invitations");
}

async function sendCreatedInvitation(
  data: unknown,
  error: { code?: string } | null,
  token: string,
  actorId: string,
): Promise<InvitationActionState> {
  if (error) return { error: invitationOperationError(error.code) };
  const invitation = invitationSummarySchema.safeParse(data);
  if (!invitation.success)
    return {
      error: "הפעולה לא הושלמה. יש לרענן את רשימת ההזמנות לפני ניסיון נוסף.",
    };
  // RPC has committed before external email. Revalidate even when delivery fails.
  revalidateInvitations();
  const delivery = await sendInvitation(invitation.data, token, actorId);
  // The invitation exists either way, so its link can still be copied and shared.
  const created = {
    id: invitation.data.id,
    email: invitation.data.email,
    emailSent: delivery.success,
  };
  return delivery.success
    ? { success: "ההזמנה נשלחה בהצלחה.", invitation: created }
    : { error: delivery.error, invitation: created };
}

export async function inviteCoach(
  _previous: InvitationActionState,
  form: FormData,
): Promise<InvitationActionState> {
  const profile = await requireRole("admin");
  const input = createCoachInvitationSchema.safeParse({
    email: form.get("email"),
  });
  if (!input.success) return { error: "יש להזין אימייל תקין." };
  const credentials = generateInvitationCredentials();
  const client = await createClient();
  const { data, error } = await client.rpc("create_coach_invitation", {
    p_email: input.data.email,
    p_token_hash: credentials.hash,
    p_link_nonce: credentials.nonce,
  });
  return sendCreatedInvitation(data, error, credentials.token, profile.id);
}

export async function inviteTrainee(
  _previous: InvitationActionState,
  form: FormData,
): Promise<InvitationActionState> {
  const profile = await requireRole("coach");
  const input = createTraineeInvitationSchema.safeParse({
    email: form.get("email"),
    initialTargetSteps: form.get("initialTargetSteps"),
  });
  if (!input.success)
    return {
      error: input.error.issues[0]?.message ?? "יש לבדוק את פרטי ההזמנה.",
    };
  const credentials = generateInvitationCredentials();
  const client = await createClient();
  const { data, error } = await client.rpc("create_trainee_invitation", {
    p_email: input.data.email,
    p_initial_target_steps: input.data.initialTargetSteps,
    p_token_hash: credentials.hash,
    p_link_nonce: credentials.nonce,
  });
  return sendCreatedInvitation(data, error, credentials.token, profile.id);
}

async function managerProfile() {
  const profile = await getCurrentProfile();
  return profile && (profile.role === "admin" || profile.role === "coach")
    ? profile
    : null;
}

export async function resendInvitation(
  _previous: InvitationActionState,
  form: FormData,
): Promise<InvitationActionState> {
  const profile = await managerProfile();
  if (!profile) return { error: "לא נמצאה הרשאה מתאימה לחשבון הזה." };
  const id = z.uuid().safeParse(form.get("invitationId"));
  if (!id.success) return { error: invitationOperationError() };
  const credentials = generateInvitationCredentials();
  const client = await createClient();
  const { data, error } = await client.rpc("rotate_invitation", {
    p_invitation_id: id.data,
    p_token_hash: credentials.hash,
    p_link_nonce: credentials.nonce,
  });
  return sendCreatedInvitation(data, error, credentials.token, profile.id);
}

/** Explicit new invitation for an expired one (same email, role and target). */
export async function reissueExpiredInvitation(
  _previous: InvitationActionState,
  form: FormData,
): Promise<InvitationActionState> {
  const profile = await managerProfile();
  if (!profile) return { error: "לא נמצאה הרשאה מתאימה לחשבון הזה." };
  const id = z.uuid().safeParse(form.get("invitationId"));
  if (!id.success) return { error: invitationOperationError() };
  const credentials = generateInvitationCredentials();
  const client = await createClient();
  const { data, error } = await client.rpc("reissue_expired_invitation", {
    p_invitation_id: id.data,
    p_token_hash: credentials.hash,
    p_link_nonce: credentials.nonce,
  });
  return sendCreatedInvitation(data, error, credentials.token, profile.id);
}

/**
 * Returns the SAME registration link that was emailed. Read-only: no new token,
 * no rotation, no email. Authorization is enforced in the database RPC from the
 * caller's session (admins: coach invitations; coaches: their own trainee
 * invitations). The URL is returned only to the authorized caller and never logged.
 */
export async function copyInvitationLink(
  invitationId: string,
): Promise<CopyInvitationLinkResult> {
  const profile = await managerProfile();
  if (!profile) return { error: "לא נמצאה הרשאה מתאימה לחשבון הזה." };
  const id = z.uuid().safeParse(invitationId);
  if (!id.success) return { error: invitationOperationError() };
  const client = await createClient();
  const { data, error } = await client.rpc("invitation_link_nonce", {
    p_invitation_id: id.data,
  });
  const nonce = z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .safeParse(data);
  if (error || !nonce.success) {
    console.info("invitation_link_copy", {
      invitationId: id.data,
      actorId: profile.id,
      result: error?.code ?? "invalid",
    });
    return {
      error: invitationOperationError(error?.code),
      expired: error?.code === "HB007",
    };
  }
  const token = invitationTokenFromNonce(nonce.data);
  // End-to-end check that this exact link opens a usable invitation right now
  // (also catches a rotated server secret, which would yield a different token).
  const usable = await getValidInvitation(token);
  console.info("invitation_link_copy", {
    invitationId: id.data,
    actorId: profile.id,
    result: usable ? "ok" : "unusable",
  });
  if (!usable) return { error: invitationOperationError("HB006") };
  return { url: invitationUrl(token) };
}

export async function revokeInvitation(
  _previous: AuthActionState,
  form: FormData,
): Promise<AuthActionState> {
  const profile = await managerProfile();
  if (!profile) return { error: "לא נמצאה הרשאה מתאימה לחשבון הזה." };
  const id = z.uuid().safeParse(form.get("invitationId"));
  if (!id.success) return { error: invitationOperationError() };
  const client = await createClient();
  const { error } = await client.rpc("revoke_invitation", {
    p_invitation_id: id.data,
  });
  if (error) return { error: invitationOperationError(error.code) };
  revalidateInvitations();
  return { success: "ההזמנה בוטלה. לא ניתן להשתמש בקישור שנשלח." };
}
