import "server-only";
import { createHash } from "node:crypto";
import { serverEnv } from "@/lib/env/server";
import { invitationTokenSchema } from "@/lib/validation/auth";
import {
  deriveInvitationToken,
  generateLinkNonce,
  invitationLinkKey,
} from "./link-token";

let key: Buffer | undefined;
function linkKey() {
  key ??= invitationLinkKey(serverEnv.AUTH_CONTEXT_SECRET);
  return key;
}

/** New issuance: the nonce is stored, the token goes only into the email/link. */
export function generateInvitationCredentials() {
  const nonce = generateLinkNonce();
  const token = deriveInvitationToken(nonce, linkKey());
  return { nonce, token, hash: hashInvitationToken(token) };
}
/** Re-derives the same token that was emailed. Never persisted or logged. */
export function invitationTokenFromNonce(nonce: string) {
  return deriveInvitationToken(nonce, linkKey());
}
export function hashInvitationToken(token: string) {
  return createHash("sha256")
    .update(invitationTokenSchema.parse(token))
    .digest("hex");
}
export function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}
