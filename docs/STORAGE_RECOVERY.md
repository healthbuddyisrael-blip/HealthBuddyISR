# Health Buddy — private evidence backup and recovery

Production read-only inspection at 18:46 UTC, October 11, 2026: **0 Storage objects, 0 weekly evidence
references**. The existing weekly bucket is private; the daily bucket awaits migration 15. No production
files were copied or altered. Refresh this inventory immediately before the approved release.

## Executed managed synthetic restoration

`scripts/recovery/storage.mjs` is explicitly allowlisted to staging `aemholwekauwfaiotjqg` and
asserts synthetic Auth users. It backs up all objects as encrypted bytes with exact bucket/key/MIME,
size/SHA-256, private bucket configuration, policies and report/revision references.
Archive: `C:/Work/HealthBuddyBackups/staging-storage-1791743708123.hbb`;
SHA-256 `e02c028f6a0fbe314547aa4eac27e5265be196283ff0e41e7e51e5917df8762f`.
AES-GCM reopening/checksums PASS. Owner-only access and DPAPI key limitations are described in
[database recovery](DATABASE_RECOVERY.md).

Managed Storage restore completed at 18:37:29 UTC: all 19 synthetic files were removed through the
authorized Storage API, absence checked, then restored from encrypted bytes to the exact keys/MIME.
All SHA-256 values match. All 19 database references resolve; daily/revision/review/weekly values,
bucket configuration and policies were preserved. Real managed Auth signed reads pass for trainee,
assigned coach and admin; unrelated coach, anonymous signing and public access are denied.
Provider object UUIDs/timestamps are recreated by the Storage API; exact file keys/bytes and report
references remain intact. This was a real restoration, beyond the earlier application rollback retention test.

Evidence: `.local-postgres/release-recovery/storage-backup.json` and `storage-restore.json`.

## Future production procedure — not executed

1. Use authorized Storage credentials to enumerate both private buckets with pagination, retaining
   current and historical revision evidence plus orphan uploads. Current-stage tool is staging-only;
   do not change its allowlist or use it as a production recovery runner.
2. Export encrypted bytes/manifests independently of the database snapshot and link recovery points.
   Signed URLs expire; store object keys, not bearer URLs. Never commit records/screenshots/credentials.
3. In an approved recovery target, restore supported private bucket configuration/custom RLS and
   upload bytes through Storage API to original keys. Do not fabricate `storage.objects` rows.
4. If a key already exists, compare its bytes. Never overwrite different evidence silently. Retain
   orphans and historical files until explicitly reviewed retention cleanup.
5. Validate every database reference and checksum; preserve existing review/revision attribution.
   Re-test authorized signed reads and unrelated/anonymous denials before cutover.

Empty production Storage means no screenshot bytes need exporting for this release. Ongoing object
backup automation/production recovery are documented but not configured or claimed verified. An operator
must establish independent byte snapshots once reporting begins; database metadata alone cannot recover
screenshots. [Official backup limitations](https://supabase.com/docs/guides/platform/backups).
