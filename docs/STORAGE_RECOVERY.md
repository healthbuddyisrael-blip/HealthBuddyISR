# Health Buddy private screenshot recovery procedure

**Read-only production check, October 11, 2026:** `storage.objects` contains zero
objects and there are zero weekly screenshot references. Only private
`pilot-step-evidence` exists; `trainee-daily-evidence` awaits the pending migration.
No production image archive exists in inspected local artifacts, and no full
Storage restore was validated. Off-site archives remain unknown. Re-enumerate
before any approved release; today's empty inventory does not establish future
backup coverage. See [production readiness](PRODUCTION_READINESS.md).

This procedure is separate from database recovery. Supabase database backups
include Storage metadata, **not the uploaded file contents**.
[Supabase backup documentation](https://supabase.com/docs/guides/platform/backups).
No production images were copied or restored during staging verification.

## Backup

Use a designated authorized operator to export bytes from both private buckets:
`trainee-daily-evidence` and historical `pilot-step-evidence`. List all objects
with pagination, including older revision images and unreferenced uploads.
Retaining only the current report's image loses correction history.

Keep an encrypted, access-controlled object archive and manifest containing:

- Bucket and exact object key; trainee/date association comes from the key and
  database references, not a filename supplied by an end user.
- Byte count, MIME type, SHA-256, available object identifiers/metadata and the
  export's UTC recovery point.
- The associated database backup identifier and report/revision references.

Do not archive signed URLs as permanent evidence links: they expire and contain
bearer tokens. Download bytes through authenticated access; redact tokens from
logs. Validate archive checksums and record export failures. Protect credentials
separately and never commit image archives or participant manifests.

## Restore

1. Restore into an approved isolated recovery project with the matching database
   recovery point. Confirm both buckets are private, their limits/MIME rules are
   correct, and the application's custom policies are installed.
2. Restore objects through the supported Storage API to their original bucket
   and object key. Coordinate metadata restoration with the database procedure;
   do not insert/delete `storage.objects` rows to emulate file restoration.
   Never use a public bucket as a recovery shortcut.
3. If a destination key already exists, download and compare it. Preserve a
   differing object for reconciliation; do not silently overwrite historical
   evidence. Application roles retain no image update/delete permissions.
4. Enumerate canonical and historical revision paths plus manual weekly paths.
   Verify every referenced file's bytes/MIME/checksum, and identify missing files
   and retained orphans separately. Restored screenshots keep their existing
   review status/revision; restoration must not invent verification decisions.
5. Test signed reads for the trainee, current assigned coach and admin; deny
   unrelated users and anonymous/public access. Exercise a fresh upload/save and
   correction with actual managed Auth while keeping historical images intact.
6. Approve a reconciled recovery manifest before any production cutover. Keep the
   original archive until recovery and the retention policy are signed off.

Executed staging evidence: twelve synthetic private objects were downloaded and
hashed before/after application rollback. Their bytes and metadata matched.
That proves retention through the rehearsal; it is **not** a completed full
Storage restore or disaster-recovery rehearsal.
