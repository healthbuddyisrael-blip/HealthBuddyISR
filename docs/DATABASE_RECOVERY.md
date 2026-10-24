# Health Buddy — pilot database backup and recovery

October 11, 2026. Production has no accessible managed backups/PITR. Independent encrypted export
is ready, but production capture is BLOCKED by unavailable PostgreSQL credentials. No reset or
production write occurred. Full disaster-recovery rehearsal is not a pilot release requirement.

## Implemented export

`node scripts/recovery/backup-database.mjs production` requires the authorized existing password
in `SUPABASE_DB_PASSWORD` and previously inspected production session-pooler metadata. Supply it
privately to the operator process; never in shell arguments, chat, Git or logs. The script does not reset
passwords/create roles. PostgreSQL 17 tools use TLS, explicit read-only inventory transactions and
pg_dump's consistent logical snapshot. Missing credentials fail before connection/export.

The archive includes full dumpable schema/data/ACLs, a separate password-free role-definition export,
extension inventory, ordered migration history and protected counts/SHA-256 fingerprints for
public/private/Auth/Storage/migration tables. This includes users/identities, profile relationships,
assignments/enrollment, daily/revision/review and historical weekly/coaching records; schema carries
RLS, policies, grants, functions, constraints and triggers. Before/after inventory must remain stable.
Roles and provider configuration are not part of the single data snapshot; provider role passwords,
internal encryption-root keys and secret settings require separate operator recovery.

`scripts/recovery/archive.mjs` encrypts with AES-256-GCM, authenticates decryption and checks each
entry's SHA-256. Archives/manifests are outside Git at `C:/Work/HealthBuddyBackups`, owner-only ACL.
The encryption key is wrapped with Windows DPAPI CurrentUser in `recovery-key.dpapi`. Preserve that
file and the authorized Windows profile. Host/profile loss is not covered by verified off-site escrow.
No scheduler, paid service or remote backup infrastructure was introduced.

Current recovery point: **none for production**. After capture, RPO is the dump snapshot; all later
writes are outside it. Recapture immediately before the release if it becomes stale or data changes.
For ongoing pilot operation, an operator should capture regular snapshots and independent evidence
bytes; no automatic daily guarantee or measured production RTO is claimed.

## Executed synthetic verification

Managed staging PostgreSQL archive:
`C:/Work/HealthBuddyBackups/staging-database-1791743638712.hbb`;
SHA-256 `728cbcdc2600dd064e870aa6bd4f102ef8fc57f4d4ed017cf06790e6463447c3`.
Authenticated reopening/integrity PASS. Snapshot window 18:31:31–18:33:52 UTC.
Native isolated PostgreSQL restore completed 18:39:08 UTC:

- All 48 protected table counts/fingerprints match.
- 6 Auth users/identities; 16 daily rows, 25 revisions, 3 reviews, 2 weekly reports and 2 coaching calls.
- No orphan profiles, missing current revisions, duplicate daily records or unvalidated application constraints.
- All 16 migrations, capability 3, 26 policies, trainee/assigned-coach reads and unrelated-coach denial retained.

Evidence: `.local-postgres/release-recovery/staging-database-backup.json` and `database-restore.json`.
No real participant data was exported to staging. Synthetic local replay adapts ownership and managed
role-grantor provenance; 10 Vault-owned entries were excluded only after asserting Vault data empty.
It is not a fresh managed GoTrue/Storage restoration or provider-wide disaster-recovery claim.

## Incident recovery — documented, not tested on production data

1. Preserve current state and identify the chosen snapshot/later writes. Obtain explicit recovery authorization.
2. Reopen the encrypted archive privately and verify authenticated integrity/checksums. Do not dump plaintext records to logs.
3. Restore into an approved protected isolated recovery target. Do not import real production records into synthetic staging.
4. Follow the current [Supabase logical recovery procedure](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)
   for managed roles/extensions/Auth/Storage ownership and custom policies. Do not blindly replay the local synthetic adaptations into managed production.
5. Check protected fingerprints, relationships, uniqueness, revision/review references, migrations, capability and actual Auth/RLS denial cases.
6. Recover evidence bytes separately; reconcile later activity/reviews/assignments and configure protected service settings.
7. Obtain explicit cutover approval. Avoid an in-place overwrite and never delete newer reporting history to roll back an application.

See [production readiness](PRODUCTION_READINESS.md) for application rollback and release commands.
Database dumps do not contain screenshot bytes. [Supabase backup documentation](https://supabase.com/docs/guides/platform/backups).

## Authorized backup completion ? October 12, 2026

**GO pending explicit final migration/deployment approval.** The existing password could not be recovered; the separately authorized PostgreSQL password reset succeeded. Its replacement is encrypted outside the repository. Application configuration, production records, migrations and deployments were not changed.

Encrypted production archive: `C:/Work/HealthBuddyBackups/production-database-1791783855149.hbb`; SHA-256 `66cfbb04feb2f61c4f58a53b0547eb669436f732c89f89fe87e600daf66fd37d`. Authenticated decryption, all entry checksums and PostgreSQL archive readability/required Auth, application, policies and migration entries PASS. All 45 protected table fingerprints were stable across export. Recovery window: 2026-10-12T05:41:45.235Z through 2026-10-12T05:44:07.470Z. Production Storage remains at zero objects; existing application login returned HTTP 200. No production-derived restoration was performed. Snapshot/PITR and Windows-profile key limitations remain as documented.

Frozen release commit remains `b5f61b9984746507161464099090494b3512554f`. Ordered migrations: `20261011000200` then `20261011000300`, required capability 3. Existing staging and rollback evidence remains valid; no tests were repeated. The archive integrity evidence is `.local-postgres/release-recovery/production-backup-verification.json`.
