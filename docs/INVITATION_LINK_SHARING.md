# Invitation link sharing (manual, e.g. WhatsApp)

Admins (coach invitations) and companions (their own trainee invitations) can copy
an invitation's registration link to share it by hand. There is no WhatsApp integration.

## How it works
- The raw token is still never stored. Each issuance stores a random `link_nonce`;
  token = `HMAC(HKDF(AUTH_CONTEXT_SECRET, "invitation-link/v1"), nonce)`; the DB keeps
  `sha256(token)` as before. Email and copied link are the same token, the same row and the same lifecycle.
- Copying (`copyInvitationLink` → `invitation_link_nonce`) is read-only. It creates no
  token and no row, sends no email and revokes nothing. It is authorized in the database from the caller's session.
- Expired: not copyable (HB007). "יצירת הזמנה חדשה" calls `reissue_expired_invitation`,
  which uses the same terms and the same gate and hourly quota.
- Invitations issued before 20261206000100 have no nonce (HB006). Use "שליחה מחדש" to
  rotate; this retires the old emailed link.

## Operational notes
- Rotating `AUTH_CONTEXT_SECRET` makes pending links uncopyable. They still work by
  email, and the server's end-to-end check refuses to hand out a non-working link. Re-send to fix.
- Migration first, then app (the new app passes `p_link_nonce`; old app keeps working on the new DB).
- Rollback: `supabase/rollback/20261206000100_invitation_link_copy_rollback.sql` (tokens unaffected).
- Verification: `supabase/tests/invitation_links.sql`; staging `tests/managed/invitation-link-apply.mjs`
  and `tests/managed/invitation-link-browser.mjs`.
