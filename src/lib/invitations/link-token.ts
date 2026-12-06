import { createHmac, hkdfSync, randomBytes } from "node:crypto";

// Pure derivation for unit tests. The secret is supplied only by server-only tokens.ts.
// Token = HMAC-SHA256(HKDF(secret, "invitation-link/v1"), nonce) as 43-char base64url,
// the same shape as the previous random tokens. Domain separation keeps this key
// independent from the auth-context cookie signatures that use the same secret.
const NONCE = /^[0-9a-f]{64}$/;

export function generateLinkNonce() {
  return randomBytes(32).toString("hex");
}

export function invitationLinkKey(secret: string) {
  return Buffer.from(
    hkdfSync("sha256", secret, "healthbuddy", "invitation-link/v1", 32),
  );
}

export function deriveInvitationToken(nonce: string, key: Buffer) {
  if (!NONCE.test(nonce)) throw new Error("Invalid invitation link nonce");
  return createHmac("sha256", key).update(nonce).digest("base64url");
}
