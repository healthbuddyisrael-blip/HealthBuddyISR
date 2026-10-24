# Health Buddy — final pilot release gate

October 11, 2026, refreshed production inspection at 18:46 UTC. **GO pending explicit production migration/deployment approval; encrypted production backup verified October 12.** The October 11 pre-reset review is preserved below as historical context. On October 12 only the separately authorized PostgreSQL credential reset and read-only backup were completed; no application change, migration, deployment, record write, export to staging or paid infrastructure occurred.

## Release candidate and evidence

The frozen candidate is the local branch `release/shared-daily-reporting` in
`C:/Work/Longivity/.local-postgres/healthbuddy-release-candidate`.
The exact final commit SHA, bundle path/checksum and staging build identity are recorded in
`.local-postgres/release-recovery/release-candidate.json`; independently checked in
`frozen-verification.json` in that directory. The final release handoff records the SHA below this report. GitHub push is unnecessary for the CLI release; an offline Git bundle is preserved outside the application repository in `C:/Work/HealthBuddyBackups` with owner-only Windows access.

All 141 manifest application/package/build files match successful managed staging deployment
`dpl_BrMiaubYGP9pZ3M5U2nHJguEZFkp`. The stage-only preflight wrapper is excluded.
Manifest SHA-256: `267fe408b13e5dbc1be29610fa9f60bb78a2673bd1b17143691122b8d91fb110`.
Lockfile SHA-256: `8487e84ee3476b8aadd5b058d811327aa412c8da4ddedec4f6d6382913c2ad55`.
No functional changes or repeated managed tests were made during this fast-track review.
Git line-ending normalization of migrations was caught during final verification and corrected with
`.gitattributes`; committed migration bytes must match all 16 reviewed source hashes.

| Essential gate | Result | Evidence |
| --- | --- | --- |
| Frozen candidate matches tested application | PASS after final byte verification | Git blobs against 141 manifest entries, both pending migrations, lockfile and offline bundle |
| Production baseline unchanged | PASS | Deployment `dpl_FRgSMjxcVDYhgRFGU2KjfQtWoKUr` READY; exact 14 versions through `20261011000100`; capability/revision tables absent; inspected catalog and weekly function remain baseline |
| Managed reporting/security tests | PASS, previously executed | 18 managed checkpoints, 12 browser groups, 4 boundary groups; actual Auth/RLS/Storage, shared edits, conflicts, revisions, reviews, summaries and weekly workflows |
| Migration preservation / capability 3 | PASS, previously executed | Atomic bundle on populated reconstructed managed baseline; guard rejects wrong baseline; original values retained; live function review passed |
| Application rollback on migrated schema | PASS, previously executed | Old weekly app reads/saves on schema 16; new weekly draft survives return to daily app; reports, revisions, reviews and evidence retained |
| Empty production Storage | PASS | Fresh production catalog: 0 objects, 0 weekly screenshot references; private weekly bucket unchanged |
| Encrypted production database backup | PASS | Authorized credential reset followed by encrypted native export, stable 45-table fingerprints, authenticated reopening/checksums and readable PostgreSQL archive; October 12 completion below |
| Production origin/configuration routing | PASS for inspected fields | Production Vercel/Supabase origins correct; staging flags/compiler override absent; required server variable names present |
| Final production execution approval | REQUIRED after backup | Preparation only is authorized |

Production inventory: 5 profiles/Auth users, 2 assignments, 2 pilot enrollments,
3 legacy daily rows, 0 manual pilot weekly rows. Counts/catalog checks are not a full
real-data fingerprint or backup. Provider evidence is in
`.local-postgres/production-prerequisites/provider-readonly.json`.

## Reviewed source and migrations

Production application/configuration file hashes match preserved baseline commit
`6a43ce4a7000ca57b836b99e2f7afe12dbdbe98f`: 139 app/config files; across 177 uploaded source files,
176 match, with one documentation-only difference reviewed separately. Existing review artifacts
`extended-source-review.json`, `review.diff`, `live-function-review.json` retain the complete review.
Nineteen runtime files change: shared daily UI/actions, role routing, canonical reporting/aggregation,
revision-aware admin review, fail-closed compatibility and isolated development configuration.
Auth/invitations, existing weekly coaching actions and dependencies are preserved.
Daily submission uses the user's session, with ownership/current-assignment enforced in PostgreSQL;
admin-only review and private evidence policies were exercised against managed Supabase.
The hosted conflict fix was reviewed against actual staging and production function bodies.

| Order | File | SHA-256 |
| --- | --- | --- |
| 15 | `20261011000200_pilot_daily_reporting.sql` | `2b23aab97a7f4bb22901120fa93ae8bb690c481c53913e9ae71c7804e53c7bb2` |
| 16 | `20261011000300_reporting_conflict_http.sql` | `090af40b85836db37d9b7362d91739a7857fa2d778c867214e77cb05e9ce0ec7` |

Migration 15 extends canonical `daily_steps` and adds revisions, review history, private daily
evidence and shared save/review RPCs. Unique trainee/date, expected revision locking, assigned-coach
and trainee permissions, explicit workouts, zero steps and Jerusalem/enrollment date validation
are enforced. Legacy values remain unchanged, with revision 0 and unknown attribution/evidence;
historical weekly records are retained. It initially exposes capability 2.

Migration 16 changes explicit business-conflict SQLSTATEs in four functions from `40001` to
`PT409`, retaining function security/grants, and exposes capability **3**. Both migrations are
required before the new app. The old app remains compatible; a weekly conflict may show a generic
error but remains safely rejected. Supabase documents the hosted retry issue in its
[troubleshooting guide](https://supabase.com/docs/guides/troubleshooting/high-cpu-and-infinite-transaction-retries-when-using-custom-error-codes-in-rpc-functions-77326b).

The offline builder `scripts/build-daily-release-bundle.mjs` checks all original/pending hashes
and creates `.local-postgres/managed-staging-verification/approved-baseline-release.sql`.
Bundle SHA-256: `a3d78c22800b6036ee7b0cf16c49485dc208ede375a4aa1fbccb5b0907bf0066`.
It has one outer transaction, exact schema-14 guard, ordered migrations/history inserts and cache reload.
Do not reset the database, replay original migrations or run a blind linked-project push.

## Backup and password resolution

Production backups API returned `backups: []`, `pitr_enabled: false`. Free is not assumed to
provide PITR. Existing Vercel production variables, local operator configuration, process environment
and Windows Supabase CLI credential targets contain no available production PostgreSQL password.
The CLI credential is a Management API access token, not a database password.
No remote backup was attempted without credentials. See [database recovery](DATABASE_RECOVERY.md).

The live application uses Supabase HTTPS clients with URL/publishable/service keys, not a
PostgreSQL password. There are no database URL/password variables in Vercel, no deployed Vercel
crons, no Edge Functions and no installed application cron schema. Inspected database sessions
were provider services/Management API; dormant external consumers cannot be excluded.
See [password reset review](DATABASE_PASSWORD_ROTATION_REVIEW.md).

Fastest safe resolution: an authorized owner retrieves the existing password from their password
manager and supplies it through a private operator prompt. If unavailable, separately approve
one controlled production PostgreSQL password reset after confirming any external SQL clients.
Update only direct/pooler SQL consumers and backup/migration tools. No Vercel app variable change
is indicated by this audit. Then run the encrypted backup and integrity verification, refresh the
empty Storage check, and request explicit release approval. Do not paste the password into chat.

## Exact prepared release sequence — NOT EXECUTED

From `C:/Work/Longivity`, with production password securely injected into the operator process
(never in command text), execute the authorized read-only backup:

~~~powershell
node scripts/recovery/backup-database.mjs production
node scripts/verify-production-prerequisites.mjs
node scripts/recovery/verify-frozen-release.mjs
node scripts/build-daily-release-bundle.mjs
Get-FileHash .local-postgres/managed-staging-verification/approved-baseline-release.sql -Algorithm SHA256
~~~

Proceed only when the production backup result is PASS and its encrypted archive exists outside
the repository. Recheck production baseline and reviewed catalog/function definitions; confirm no
unexpected drift. Final approval must identify the recorded commit and both migrations.

**Only after explicit migration/deployment approval**, use the privately inspected production
session-pooler metadata and password in the child environment. The following commands are prepared,
not executed; they avoid password arguments and do not disable RLS:

~~~powershell
$prodPooler = (Get-Content .local-postgres/release-recovery/production-pooler-private.json -Raw | ConvertFrom-Json)[0]
$env:PGHOST = $prodPooler.db_host
$env:PGPORT = '5432'
$env:PGUSER = $prodPooler.db_user
$env:PGDATABASE = $prodPooler.db_name
$env:PGSSLMODE = 'require'
$env:PGCONNECT_TIMEOUT = '15'
# SUPABASE_DB_PASSWORD must already have been supplied privately; never echo it.
$env:PGPASSWORD = $env:SUPABASE_DB_PASSWORD
try {
  & 'C:/Program Files/PostgreSQL/17/bin/psql.exe' -X -v ON_ERROR_STOP=1 -f .local-postgres/managed-staging-verification/approved-baseline-release.sql
  if ($LASTEXITCODE -ne 0) { throw 'Stop: inspect transaction outcome before retrying.' }
} finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
node scripts/verify-production-prerequisites.mjs
~~~

Confirm 16 exact migration entries, capability 3 through an existing authorized user's session,
RLS/private bucket policies and expected data preservation before deploying. Compare original-column
fingerprints with the protected backup manifest; added columns/config/history are intended differences.
A timeout has an ambiguous outcome: inspect history/capability, never blindly repeat the bundle.

Deploy a fresh build from the clean frozen checkout using existing production Vercel settings.
Do not promote the staging build or use root `.env.local` / staging project metadata:

~~~powershell
Set-Location C:/Work/Longivity/.local-postgres/healthbuddy-release-candidate
$env:VERCEL_PROJECT_ID = 'prj_bklAVENLvlS19AuDlcxoiXQqYNaX'
$env:VERCEL_ORG_ID = 'team_z0KETHp3VJgMrQmIl3xCpk9s'
# Confirm HEAD equals the approved SHA and git status is clean before this command.
& node 'C:/Work/Longivity/.npm-cache/_npx/69f9afb961c37556/node_modules/vercel/dist/vc.js' deploy --prod --yes --scope hb-95c1
~~~

The committed `.vercelignore` excludes local secrets, generated builds and test/operator artifacts.
Retain the new deployment ID. Approved smoke scope is existing-account read-only checks of routing,
weekly/daily pages, capability and authorization; do not create synthetic production accounts or reports.

## Rollback and pilot residual risks

After a successful migration, roll back only the application:

~~~powershell
& node 'C:/Work/Longivity/.npm-cache/_npx/69f9afb961c37556/node_modules/vercel/dist/vc.js' rollback dpl_FRgSMjxcVDYhgRFGU2KjfQtWoKUr --yes --scope hb-95c1
~~~

Before execution verify the target is the preserved production deployment
`dpl_FRgSMjxcVDYhgRFGU2KjfQtWoKUr`. The inspected Vercel CLI supports an explicit
deployment ID for rollback; use the pinned ID rather than the live application alias.
Keep the additive schema, daily rows, revisions, reviews and files. No destructive down migration.
App rollback does not revoke new reporting RPCs. Any incident write-freeze or database restore
requires separate reviewed authorization; preserve current state and reconcile writes after backup.

Pilot tradeoffs accepted in scope by the fast-track instruction: no PITR, no full production-derived
restore rehearsal, no new infrastructure or repeated passed tests. Synthetic database recovery already
matched all 48 protected table fingerprints; managed Storage recovery restored all 19 synthetic files.
These support the procedure but do not establish a production backup.

Remaining disclosed limitations: snapshot recovery loses later writes; local archive/key require this
Windows user's profile and have no verified off-site escrow; SMTP/context-secret recovery is not fully
rehearsed; screenshots are human-reviewed, not authenticated by OCR; partial/unverified activity remains
explicitly labelled; immutable reviews require a new revision to reconsider evidence; separate upload/save
can leave private orphan files. These are not additional mandatory release gates for this two-participant
pilot. Future screenshot bytes must be backed up independently of database metadata.

**Decision: GO pending final approval.** The encrypted production backup is now verified. Do not execute production migrations/deployment without explicit final authorization.

## Post-commit release seal

Final release commit: `b5f61b9984746507161464099090494b3512554f`. Clean local checkout and all 141 tested application files verified; both pending and all 14 original migration blobs preserve their reviewed bytes. This post-commit handoff annotation changes documentation only, not the frozen application.

Offline Git bundle: `C:/Work/HealthBuddyBackups/healthbuddy-release-b5f61b9984746507161464099090494b3512554f.bundle`; SHA-256 `58b5d261d32f5b75994af2d2f4e3b3318f9a5704e0b69f8f1a62715b2b527dbb`. Dependency lockfile and migration checksums are recorded above and in the protected operator release manifest. No production operation executed.

## Authorized backup completion ? October 12, 2026

**GO pending explicit final migration/deployment approval.** The existing password could not be recovered; the separately authorized PostgreSQL password reset succeeded. Its replacement is encrypted outside the repository. Application configuration, production records, migrations and deployments were not changed.

Encrypted production archive: `C:/Work/HealthBuddyBackups/production-database-1791783855149.hbb`; SHA-256 `66cfbb04feb2f61c4f58a53b0547eb669436f732c89f89fe87e600daf66fd37d`. Authenticated decryption, all entry checksums and PostgreSQL archive readability/required Auth, application, policies and migration entries PASS. All 45 protected table fingerprints were stable across export. Recovery window: 2026-10-12T05:41:45.235Z through 2026-10-12T05:44:07.470Z. Production Storage remains at zero objects; existing application login returned HTTP 200. No production-derived restoration was performed. Snapshot/PITR and Windows-profile key limitations remain as documented.

Frozen release commit remains `b5f61b9984746507161464099090494b3512554f`. Ordered migrations: `20261011000200` then `20261011000300`, required capability 3. Existing staging and rollback evidence remains valid; no tests were repeated. The archive integrity evidence is `.local-postgres/release-recovery/production-backup-verification.json`.

## Production release completed ? October 12, 2026

**DEPLOYED / VERIFIED.** Explicit release approval received. Accessible encrypted production backup authenticated before execution. Migrations `20261011000200` then `20261011000300` committed in the reviewed atomic transaction; capability 3, RLS and private daily evidence confirmed. Original-column fingerprints across all nine application tables match before migration and after smoke.

Production commit: `b5f61b9984746507161464099090494b3512554f`; Vercel deployment `dpl_ECHV2tPH4ypRjyZQaMPon5ZmpQWy`, READY, with the same recorded Git SHA. Live application: https://health-buddy-israel.vercel.app.

Focused production smoke: 11 PASS groups. Existing-user Supabase Auth sessions, trainee daily form/backfill/evidence inputs, assigned coach and admin pages, wrong-role routes, actual user-session RLS, cross-user/coach-review denials, rejection of submissions without evidence, anonymous/private-evidence checks and final data preservation. Test sessions signed out locally; no email, account creation, report save or evidence upload. Auth session/token metadata changes are normal smoke-login effects; pilot business records remain unchanged. Password/OAuth-specific login and successful production report writes were not exercised; successful writes/uploads remain covered by managed staging.

No critical failure or rollback. Prepared application-only rollback target remains `dpl_FRgSMjxcVDYhgRFGU2KjfQtWoKUr`; retain migrated schema/history/evidence. Sanitized evidence: `.local-postgres/release-recovery/production-release.json` and `production-smoke.json`. Earlier pending-approval sections are historical.
