# Health Buddy production readiness — pre-release review

Reviewed October 11, 2026. **NO-GO for production execution.** The shared-reporting
candidate has passed managed staging verification and the read-only release
review, but validated production backups/recovery and a frozen candidate Git
commit are still missing. Final production authorization has not been granted.
The latest instruction authorizes prerequisite verification only and supersedes
any earlier interpretation of “continue” as release authorization.

No production application, database, Auth configuration, records, Storage,
environment variables or deployment were changed. Production inspection used
GET requests and constant SELECTs in explicit READ ONLY transactions. No real
participant data was copied to staging. No infrastructure upgrade was made.

## Readiness gates and current production baseline

| Gate                                     | Result                         | Concrete evidence                                                                                                                                       |
| ---------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Production migration baseline            | PASS                           | Fourteen exact versions through `20261011000100`; no capability function or daily revision table; PostgreSQL 17.11; READ ONLY confirmed                 |
| Production deployment                    | PASS                           | `dpl_FRgSMjxcVDYhgRFGU2KjfQtWoKUr`, READY, target production, existing app aliases                                                                      |
| Source baseline correspondence           | PASS for application           | All 139 compared deployed app/config file UIDs match preserved checkout `6a43ce4a7000ca57b836b99e2f7afe12dbdbe98f`                                      |
| Reviewed migrations / capability 3       | PASS                           | Exact file/bundle hashes; four actual staging function definitions compared with reviewed migration and live production weekly function                 |
| Managed reporting / weekly compatibility | PASS in staging                | Actual Auth/RLS/Storage/API/browser/race/migration/rollback evidence below                                                                              |
| Candidate equals tested source           | PASS for application bytes     | All 144 compared staging app/config files match staged source; current root matches except intentionally excluded staging preflight wrapper             |
| Exact tested candidate commit            | NOT SATISFIED                  | Staging was CLI-deployed from unversioned source; root has no Git repository; no candidate commit exists; deployment metadata has no Git SHA            |
| Production managed database backups      | NOT AVAILABLE in inspected API | GET backups HTTP 200, `backups: []`, `pitr_enabled: false`; scheduling, retention and restore-to-new-project entitlements disabled                      |
| Independent database backup              | UNVERIFIED / BLOCKING          | No backup archive found in inspected local artifact directories; no off-site archive or validated operator recovery access provided                     |
| Production evidence inventory            | PASS for current inventory     | Zero Storage objects and zero weekly evidence references; only existing private weekly bucket; daily bucket not installed                               |
| Storage backup/restore readiness         | UNVERIFIED / BLOCKING          | No established object-backup automation/archive; full byte restoration not rehearsed; empty production inventory does not prove future coverage         |
| Production environment                   | PARTIALLY VERIFIED             | Public database/app origins match production; staging flags and local WASM override absent; required server fields exist but are sensitive/write-only   |
| Recovery of sensitive configuration      | UNVERIFIED                     | No verified separate recovery source for context, SMTP, service credentials or Auth provider configuration; GET cannot retrieve Vercel sensitive values |
| Final authorization                      | REQUIRED                       | No migration, production build/deploy, restore, password reset, key rotation or paid resource authorized by this review                                 |

Database inspection at `2026-10-11T17:45:27.665Z` found five profiles/Auth users,
two assignments, two pilot enrollments, three legacy daily rows, no manual pilot
weekly rows and no Storage objects. These counts are an inventory, not a backup
or a full real-data preservation fingerprint. RLS is enabled on inspected
daily, enrollment, assignment and weekly tables. Existing daily constraints
include `UNIQUE (trainee_id, date)`, finite dates and non-negative steps.
Auth's admission hook is enabled and its site URL remains the production app.

Sanitized inspection artifacts are under
`.local-postgres/production-prerequisites/`: `provider-readonly.json`,
`deployed-source-comparison.json`, `extended-source-review.json`,
`live-function-review.json`, `local-readonly.json`, `secret-readability.json`
and `secret-coverage.json`. Existing operator credentials stayed in memory.
The production SQL-query endpoint uses POST, but every submitted query was
constant SELECT SQL enclosed by `BEGIN READ ONLY` / `COMMIT`.

## Migration review and exact order

Dependencies are the original fourteen migrations, existing profiles/roles,
assignments/enrollment, `daily_steps`, Jerusalem calendar functions, targets,
weekly coaching/manual reporting and managed Storage schemas. Do not deploy the
superseded coach-only extension or merge it heuristically into this migration.

| Order | Migration                                    | Changes and preservation                                                                                                                                                                                                                                                                  |
| ----- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 15    | `20261011000200_pilot_daily_reporting.sql`   | Extends canonical `daily_steps` with screenshot, revision and creator/editor snapshots; adds immutable revision/review tables, assigned-coach policies, eligible-date/evidence locks, shared save and admin-review RPCs, private daily bucket and daily overview; introduces capability 2 |
| 16    | `20261011000300_reporting_conflict_http.sql` | Replaces explicit business-conflict SQLSTATE `40001` with `PT409` in four existing functions; updates only the new reporting configuration row to capability 3; notifies PostgREST to reload schema                                                                                       |

Migration 15 does not insert synthetic activity, derive days from weekly averages,
rewrite old activity fields or change historical coaching/manual weekly rows.
Existing daily rows acquire revision 0 and nullable unknown attribution/evidence.
Their original values are captured as revision 0 when first corrected, without
inventing the original reporter. Foreign keys restrict removal of audited
history. New images have immutable unique keys; no application UPDATE/DELETE
policy is added for daily evidence. Current assignment and trainee ownership
are enforced in SQL, not just UI. Explicit answers and evidence are required for
eligible pilot daily submissions; zero steps is valid.

Migration 16 reconstructs four functions with `pg_get_functiondef`, replacing
only the two supported spellings of explicit conflict raises. It aborts on an
unconverted `40001`. Actual staging function bodies for daily write/save/review
match migration 15 with that substitution. The entire staging weekly save
definition matches the live production definition with only that substitution;
production's current body matches migration 14. Signatures, security mode,
ownership and grants remain intact. Business conflicts return HTTP 409 instead
of provoking the hosted retry loop documented by
[Supabase](https://supabase.com/docs/guides/troubleshooting/high-cpu-and-infinite-transaction-retries-when-using-custom-error-codes-in-rpc-functions-77326b).

The app's `src/lib/pilot/compatibility.ts` requires exactly capability **3**.
`loadPilotOverview`, `loadPilotDetail` and daily save fail closed for absent,
version-2 or otherwise incompatible capabilities. Applying only migration 15
is insufficient. Migration-first ordering is mandatory; the old weekly app
continues operating after both additive migrations, as rehearsed in staging.

Reviewed SHA-256 values:

| Artifact              | SHA-256                                                            |
| --------------------- | ------------------------------------------------------------------ |
| Migration 15          | `2b23aab97a7f4bb22901120fa93ae8bb690c481c53913e9ae71c7804e53c7bb2` |
| Migration 16          | `090af40b85836db37d9b7362d91739a7857fa2d778c867214e77cb05e9ce0ec7` |
| Atomic release bundle | `a3d78c22800b6036ee7b0cf16c49485dc208ede375a4aa1fbccb5b0907bf0066` |

The prepared bundle is
`.local-postgres/managed-staging-verification/approved-baseline-release.sql`.
`scripts/build-daily-release-bundle.mjs` generates it offline after checking all
original and pending migration hashes. It strips the daily file's leading UTF-8
BOM only from submitted SQL, combines both bodies/history inserts in one outer
transaction, and rejects anything except the exact fourteen migration versions
with no existing capability function. The guard is a version check, not a full
schema-drift proof: repeat the reviewed live catalog/function preflight before
execution. Do not rerun original migrations or use a reset command.

All existing rows' original columns and identifiers should remain unchanged.
The new configuration row, new columns and migration history are intended
differences. A migration failure before commit rolls back through the transaction;
for a network timeout, inspect history/capability before deciding whether the
transaction committed. Never blindly retry after an ambiguous outcome.
DDL briefly locks existing daily tables; production currently has three rows,
but sustained load and lock contention have not been measured.

## Source review since deployed baseline

Vercel's GET-only deployment file tree was compared with local SHA-1 content
hashes. Every compared production app/config file matches the preserved clean
checkout. Across all 177 uploaded production source files, 176 match that
checkout; the sole discrepancy is `docs/PILOT_WEEKLY_REPORTING.md`. Its actual
deployed content was retrieved and reviewed: the checkout contains later
verification/publication notes and deployment-ID corrections. This is a
documentation difference, not an application difference.

Nineteen source files changed: fifteen modified and four added. Reviewed scope:

| Files                                                                                                                           | Review result                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/app/page.tsx`, `src/app/admin/pilot/page.tsx`, `src/app/coach/page.tsx`, `src/app/coach/trainees/[traineeId]/page.tsx` | Daily routing/current-week selection, validated admin coach filter and labels; existing role guards retained                                                                                       |
| `src/app/pilot/actions.ts`                                                                                                      | Own trainee/current assigned coach checks, strict input/date/evidence checks, user-session uploads/RPCs, expected revision and PT409 handling; admin-only review; no daily service-role write path |
| `src/lib/pilot/server.ts`, `model.ts`, new `daily.ts`, new `compatibility.ts`                                                   | Capability gate, canonical daily loads, nullable legacy values, paginated revisions/reviews, private 120-second URLs, target/day aggregation and separate manual history                           |
| New `src/components/pilot/daily-workspace.tsx`, new `daily-overview.tsx`, existing `report-workspace.tsx`, `overview.tsx`       | Shared editor, backfill/history, creator/editor attribution, admin-only review controls, activity versus responsibility statistics, partial averages and missing/evidence coverage                 |
| `src/components/coach/trainee-list.tsx`, `src/components/layout/role-navigation.tsx`                                            | Updated descriptions/navigation for both reporting actors                                                                                                                                          |
| `src/components/coaching/checkin-dialog.tsx`, `coach-weekly-calls.tsx`                                                          | Deferred server-action import and Sunday–Saturday label; existing coaching save action/database model unchanged                                                                                    |
| `src/lib/env/schema.ts`, `server.ts`                                                                                            | Loopback-by-default development; exact separate staging reference matching and production origin guards; no relaxation of Auth or RLS                                                              |

`package.json` changes test scripts only. Dependency declarations and lockfile
are unchanged. Existing Auth/invitation, coaching action and non-pilot activity
implementations remain unchanged. Tests add daily scenarios, migration
preservation and capability checks, and update old UI/environment assertions.
Local fixture/gateway tools use explicit loopback targets. Managed fixture,
verification, snapshot and rehearsal tools use an exact staging allowlist and
identity check; they are never production operators. Reconstruction scripts
contain staging-only DDL in rolled-back transactions and must never be used
as a production rollback. Provision/deploy helpers are staging-only; new
prerequisite helpers contain GET/READ ONLY inspections only.

Current application bytes match the tested staging deployment
`dpl_BrMiaubYGP9pZ3M5U2nHJguEZFkp`. Its manifest SHA-256 is
`267fe408b13e5dbc1be29610fa9f60bb78a2673bd1b17143691122b8d91fb110`.
The 142-file manifest comprises 136 source files, five package/build files and
the staging preflight wrapper. The broader deployed comparison also includes
unchanged `.npmrc` and `components.json`. All 144 match the staging source copy;
all production-candidate counterparts match except the excluded wrapper.
Generated `next-env.d.ts` and deployment ignore/config files are tracked
separately from this application equivalence claim.

**This is not a staging-tested commit.** Neither CLI deployment carries a Git
SHA and no new candidate commit exists. Freeze a reviewed, versioned source
tree, record its commit and compare its application/migration hashes with this
tested candidate before approval. Exclude private `.env`/artifact directories,
generated builds, staging wrapper/configuration and production-linked
`supabase/.temp` metadata. A fresh production build must use production values;
do not promote the staging or loopback compiled artifact.

## Executed test evidence

Full results are in [managed staging verification](MANAGED_STAGING_VERIFICATION.md).
These tests were executed earlier in this session against actual managed
Supabase and Next.js; they were not rerun as production tests during this review.

| Evidence                        | Actual result                                                                                                                                                                                                      |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `managed-results.json`          | 18 passed checkpoints: 17 final scenarios plus earlier capability-2 discovery; real Auth, both creators/edit directions, RLS denials, upload restrictions, history, reviews, concurrency and canonical aggregation |
| `browser-results.json`          | 12 passed groups including trainee/coach server-action uploads/edits, renewed verification, admin dashboard, unrelated-coach denial and existing weekly coaching/manual saves                                      |
| `boundary-results.json`         | 4 passed groups: realistic full synthetic week, URL expiry, direct REST/role-escalation/anonymous denials and evidence date binding                                                                                |
| `release-bundle-rehearsal.json` | Exact atomic two-migration bundle on reconstructed populated managed baseline; original values preserved and entire rehearsal rolled back                                                                          |
| `release-guard-results.json`    | Wrong/already-migrated baseline rejected before DDL; history/capability unchanged                                                                                                                                  |
| Rollback/restoration evidence   | Old weekly staging app reads/saves; 12 screenshot byte/metadata hashes and original rows unchanged; new weekly draft retained after daily app restored                                                             |
| Fresh local review checks       | 102 tests passed, zero skipped/failed; typecheck, all-runtime-source ESLint, original-migration compatibility and credential-pattern scan passed                                                                   |
| Fresh live function review      | All four conflict-handler comparisons passed; actual staging capability is 3                                                                                                                                       |

Fresh local logs: `unit-tests.log`, `typecheck.log`, `source-lint.log` under
`.local-postgres/production-prerequisites/`. The 351-file credential-pattern
scan passed; it is not a comparison with actual production secret values.
Vercel GET confirms six required server fields are configured as `sensitive`
and deliberately omits their values. Full production configuration validation,
actual-secret comparison and secret recovery access remain UNKNOWN. This does
not mean deployed credentials are absent or invalid.

## Database and Storage recovery coverage

The actual production backup listing is empty and PITR is false. The inspected
organization has no backup schedule/retention or restore-to-new-project
entitlement. Supabase recommends independent exports for Free projects;
database backups do not contain uploaded Storage bytes.
[Official backup documentation](https://supabase.com/docs/guides/platform/backups).
No accessible production recovery point has been established. Off-site backup
existence is unknown, not disproved by a workspace search.

The [database procedure](DATABASE_RECOVERY.md) requires a consistent encrypted
logical backup, Auth identities, application and custom private schema,
roles/grants/RLS/functions/triggers, custom managed-schema policies, migration
history and separate configuration/secret recovery. The provider-compatible
export/restore treatment of managed schemas must be validated; a plain public
schema dump or JSON inventory is insufficient. Use PostgreSQL tooling compatible
with 17.11 and an approved direct/session connection with secrets outside command
arguments. No database-password reset or privileged temporary-role creation was
attempted to obtain that connection. Recovery must preserve authentication and
foreign-key identities, with no permission weakening for validation.
[Official logical recovery guide](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore).

Production currently has no screenshot objects to export. Nevertheless,
[Storage recovery](STORAGE_RECOVERY.md) needs an independent encrypted byte
archive for both weekly and future daily buckets, all pages/keys including old
revisions and orphans, MIME/size/SHA-256 manifest and a coordinated database
recovery point. Re-list immediately before release because this inventory can
change. Bucket metadata alone is insufficient. Restore through supported
Storage APIs to exact private keys, never by fabricating metadata rows or
silently overwriting differing evidence.

No full database/Auth backup restore or Storage archive re-upload was executed.
The application rollback and transactional migration rehearsals establish
retention, not disaster recovery. Recovery-point objective, recovery time,
retention, archive encryption/access, off-site copies, recovery operator access
and reconciliation of later writes remain unverified. Real participant data
must not be restored into the synthetic staging project. A separately approved
protected recovery target is required for real-data recovery; paid resources
need separate cost approval. Synthetic restoration can test procedures, but
cannot establish coverage of an unvalidated production export.

## Rollback and eventual release procedure — not executed

1. Resolve backup/recovery and candidate-commit gates. Record protected exports,
   verified restore results, operator access and commit-to-staging hash mapping.
   Accept residual product limitations below. Obtain explicit final approval
   naming production project, candidate commit, both migrations and smoke scope.
2. Immediately recheck production Vercel ID, exact fourteen migration versions,
   relevant catalog/function signatures/policies, current evidence inventory and
   backup freshness. Capture protected original-column data fingerprints for
   profiles, assignments, enrollment, activity, goals and coaching/manual history.
3. Verify both file hashes and atomic bundle hash/target. Execute the bundle once
   only through the approved operator. It records migrations 15 then 16 inside
   one transaction. Do not reset/link-and-push blindly from the root workspace.
4. Before deploying, verify sixteen history entries, capability 3 as an authorized
   user, PostgREST cache/grants/signatures, RLS and private evidence policies.
   Compare protected before/after values excluding intended added columns.
   Stop on any unexpected change or ambiguous transaction outcome.
5. Build the frozen source fresh for production Vercel
   `prj_bklAVENLvlS19AuDlcxoiXQqYNaX` using existing protected production settings.
   Keep staging flags/wrapper, local compiler override and test data out. Validate
   environment compatibility and the new build's credential exposure. Deployment
   to Supabase `jvfevkatchjmajrioxod`/production Vercel remains approval-gated.
6. Perform approved read-only smoke checks and monitor weekly compatibility,
   daily reads, conflicts, authorization failures and pending reviews. Synthetic
   production accounts, evidence uploads and real reporting writes need separate
   explicit scope; staging test runners must not run against production.

If the bundle fails, retain the old app and verify rollback of its transaction.
If app behavior regresses after a successful migration, restore the existing
production deployment `dpl_FRgSMjxcVDYhgRFGU2KjfQtWoKUr` and keep capability 3,
daily rows, revisions, reviews and images. The old app may show a generic message
for a server-side PT409 weekly race; safe rejection is retained. Restoring an app
does not undo database data and does not automatically revoke new RPC access.

There is no destructive down migration. Any required write freeze must be
separately reviewed/authorized for RPCs, direct daily writes and uploads without
disabling RLS or deleting history. For corruption or full recovery, preserve
current state, restore database and bytes into the approved recovery target,
validate Auth/RLS and reconcile post-backup writes before separately authorized
cutover. An in-place production restore was neither performed nor authorized.

## Remaining risks and decision

| Priority | Outstanding item                                                                                 | Required resolution                                                                                                           |
| -------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| P0       | No validated production database recovery point                                                  | Establish protected consistent backup and verified recovery; define retention/RPO/RTO and operator access                     |
| P0       | Storage/configuration recovery not established                                                   | Approve independent byte backup and secret recovery; test restore procedure without using real data in staging                |
| P0       | No frozen staging-tested candidate commit                                                        | Create/review versioned candidate, record exact SHA and verify app/migration equivalence; production build remains unexecuted |
| P1       | Upload/save are separate; private orphans possible                                               | Retention/monitoring policy; future cleanup must preserve every revision reference                                            |
| P1       | One immutable final review per revision                                                          | No review reversal; a new correction/revision requires new review                                                             |
| P1       | Legacy authors/workouts/evidence unknown; pending/rejected activity remains in reported averages | Preserve explicit unknown/review labels; administrators must use verification coverage alongside averages                     |
| P2       | Large histories, signed-URL batches, shared Free quotas/pause and sustained load                 | Scale/soak and pagination/signing review before expanding beyond pilot                                                        |
| P2       | Broader OAuth/email/device and screenshot authenticity                                           | Not part of daily managed suite; no OCR/authenticity automation claimed                                                       |

**Decision: NO-GO now.** Application/migration evidence supports the candidate;
release control and recoverability do not yet meet the gates. Do not request or
execute final production approval as though those checks passed. After the
blocking prerequisites are resolved and this report is refreshed, stop for the
user's explicit final migration/deployment approval.
