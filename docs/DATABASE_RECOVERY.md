# Health Buddy database recovery procedure

**Read-only production check, October 11, 2026:** the backup API returned HTTP 200
with no available backups and `pitr_enabled: false`. Backup scheduling/retention and
restore-to-new-project entitlements are disabled. PostgreSQL is 17.11; production
has fourteen application migrations. No independent archive or full restore was
validated. Vercel server variables are configured as sensitive/write-only, so
their presence does not prove secret recovery access. This procedure remains
unexecuted; see [production readiness](PRODUCTION_READINESS.md).

This is an operator procedure, not a completed production recovery. Production
backup, restore, write-freeze and cutover require explicit authorization. The
managed staging rehearsal verified migration and application rollback; it did
not restore a full database backup into another managed project.

## Required backup set

Record the source project reference, UTC recovery point, application deployment,
ordered migration versions/checksums and database version. Use an encrypted,
access-controlled archive outside Git and application deployment directories.
Store connection credentials separately in an owner-only password/service file
or approved secret manager; do not put a password in command arguments, logs,
screenshots or this document.

Capture a consistent logical database backup using the approved operator
connection and compatible PostgreSQL tools. Include application schema/data,
roles/grants/RLS/functions/triggers, Auth identities required by profile foreign
keys, custom Storage policies/metadata, and `supabase_migrations` history.
Preserve the following together:

- `profiles`, `coach_trainees`, invitations, targets and activity baselines.
- `pilot_participants`, `daily_steps`, `daily_report_revisions`,
  `daily_evidence_reviews`, `daily_reporting_config`.
- Historical `pilot_weekly_reports` and `weekly_coaching_checkins`.
- Auth identities, object metadata, private bucket configuration and custom
  authorization policies.

Check export exit status, archive integrity, table counts and recovery access.
An export is not validated until restored and checked. Retain configuration
inventory separately: Auth hook, redirect origins, provider settings, API key
mapping, Vercel environment names and application context-secret recovery plan.
Do not include secret values in that inventory.

If Vault or encrypted columns are used, establish protected recovery of the
provider encryption root key using the applicable official procedure; a logical
dump alone cannot recover encrypted values without it. Preserve required
authentication identities and secrets through an approved protected channel.
Do not attempt to weaken policies, rotate/reset production credentials or create
temporary privileged production roles merely to obtain backup access. Define
backup freshness/retention, an approved loss window and measured recovery time.

The account inspection showed Free-plan backup scheduling/retention unavailable;
there is no evidence that automatic backups or PITR protect this release. The
[official logical backup/restore guide](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)
also requires preserving migration history and custom managed-schema changes.
Use its current provider-compatible procedure; do not blindly replay managed
roles or overwrite a newer Auth/Storage schema.

## Recovery and validation

1. Identify the incident and recovery point. Preserve the latest database and
   Storage export before any rewind. Inventory writes after the proposed point.
2. Restore into a separate, approved recovery project first. Confirm its project
   reference is different from production and staging. A third project or paid
   recovery feature may require cost approval; never upgrade automatically.
3. Restore compatible schema/grants, Auth identities, application data and
   migration history. Restore the application's Storage policies separately
   where the provider procedure requires it. Keep the recovery app inaccessible
   to real participants during validation. Do not disable RLS for application
   testing or loosen the admission hook.
4. Verify profile/assignment/enrollment relationships, unique trainee/date keys,
   canonical revision pointers, immutable revision/review references and weekly
   records. Reconcile post-backup corrections, reviews, invitations, assignments
   and coaching interactions; do not replace a newer record with an older one.
5. Restore screenshot bytes using [Storage recovery](STORAGE_RECOVERY.md).
   Compare every referenced object and checksum. A successful database restore
   alone cannot establish that evidence is recoverable.
6. Reconfigure recovery-only Auth origins/hook and keys, then run real Auth/RLS/
   Storage/browser verification, including denial cases and weekly aggregation.
7. Obtain a reviewed reconciliation result and explicit production cutover
   authorization. Rebuild for the approved endpoint, monitor, and retain the
   pre-recovery archive. Avoid in-place destructive restore until the recovery
   result and loss window are understood and approved.

The staging JSON snapshots are useful test evidence for synthetic records; they
are **not** a complete PostgreSQL/Auth backup or a production recovery artifact.
