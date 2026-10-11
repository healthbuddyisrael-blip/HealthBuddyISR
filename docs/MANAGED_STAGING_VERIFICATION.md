# Health Buddy managed staging verification

**October 11 pre-release review update: production execution remains NO-GO.**
Read-only production checks now confirm the unchanged fourteen-migration baseline
and deployment, an empty provider backup listing and disabled PITR. Production
Storage currently contains no objects. Application bytes match the tested staging
source, but no candidate commit or validated database/Storage/configuration recovery
exists. See [the production-readiness report](PRODUCTION_READINESS.md) for source
review, exact migration sequence, recovery gaps and current release gates. The
latest user authorization covers verification only; final production approval is
still required. Earlier staging results below remain valid as historical evidence.

Verified October 11, 2026 using **actual managed Supabase Auth, PostgreSQL RLS,
PostgREST, private Storage and a separate Vercel Next.js deployment**. This
supersedes the earlier availability-only NO-GO report. Production data,
database, Auth, Storage, configuration and deployment were not modified.
No real participant data was copied; no paid plan, upgrade or add-on was created.

**Conditional GO for the tested candidate. Production execution remains NO-GO
until source review, current schema-baseline checks, validated backup/recovery
readiness and explicit production authorization.** A complete disaster-recovery
restore was not performed.

The production release guard also passed a negative managed test: running the
prepared bundle against the already-migrated staging schema was rejected before
DDL, with migration history and capability unchanged (`release-guard-results.json`).

## Environment and isolation

| Component               | Verified state                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Supabase                | Separate `health-buddy-staging`, reference `aemholwekauwfaiotjqg`, Free                                            |
| Organization            | `healthbuddyisrael`, `cirbnzaxtdbddpsoesit`                                                                        |
| Vercel                  | Separate `health-buddy-staging`, project `prj_JuC1hxmugfmEFb9tr0ws76Zg67uM`, Hobby, scope `hb-95c1`                |
| App                     | [Managed staging](https://health-buddy-staging.vercel.app)                                                         |
| Final deployment        | `dpl_BrMiaubYGP9pZ3M5U2nHJguEZFkp`, READY                                                                          |
| Source manifest SHA-256 | `267fe408b13e5dbc1be29610fa9f60bb78a2673bd1b17143691122b8d91fb110`                                                 |
| Schema                  | Sixteen ordered migrations; reporting capability **3**                                                             |
| Synthetic fixtures      | Six confirmed Auth users: admin, two coaches, three trainees; only `example.test` addresses                        |
| Final reporting data    | 16 canonical daily reports, 25 revisions, 3 reviews, 2 manual weekly reports, 2 coaching calls, 19 private objects |

Billing/entitlements were checked before provisioning: Supabase Free and Vercel
Hobby. Separate resources share account quotas but have independent databases,
Auth stores, keys, buckets, environment values and deployments. No automatic
production Git deployment was configured.

Credentials were privately captured, never printed or committed. The ignored
credential file has an owner-only Windows ACL. Vercel server values are encrypted.
Actual configured values were privately compared with staging credentials using
the single-variable endpoint; lists retain ciphertext for encrypted values.
Root `.env.local` stays loopback; staging builds use a source-only isolated copy.
Mail uses non-delivering placeholders, with no production mail credentials.

`tests/managed/staging.mjs` permits only the staging reference and verifies its
metadata before writes. `scripts/deploy-managed-staging.mjs` forbids the
production Vercel project. Current application validation requires the explicit
staging project reference to match its URL even when Vercel labels the staging
deployment target `production`. Its build also runs a separate isolation
preflight. Unit checks reject production Supabase/app origins, a production
reference and a missing staging reference. These guards protect configured
operations; an account owner could deliberately replace them.

All sanitized artifacts below are in
`.local-postgres/managed-staging-verification/`. Inventory evidence:
`billing-preflight.json`, `provisioning.json`, `environment-attestation.json`,
`deployment-current.json`, `source-current-manifest.json`, `final-inventory.json`.
No new release commit was created: review/freeze a versioned source before release.

## Actual test results

| Scenario                                            | Actual result                                                                                                                  | Evidence                                                                                            |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| Real Auth / schema compatibility                    | PASS; actual user sessions, capability 3 through PostgREST                                                                     | `managed-results.json`                                                                              |
| Trainee creation, zero and eligible backfill        | PASS; required screenshot and creator attribution                                                                              | API log; `browser-results.json`                                                                     |
| Assigned coach creation/upload                      | PASS; same canonical trainee/date source                                                                                       | Same                                                                                                |
| Both directions of shared editing                   | PASS; creator retained, editor and immutable revisions recorded                                                                | Same                                                                                                |
| Concurrent edits and concurrent creates             | PASS; one success, one PT409/HTTP 409, one current row                                                                         | API log                                                                                             |
| RLS, cross-user reads/writes, protected attribution | PASS; unrelated coach/trainee and forged actor/audit writes denied                                                             | API log                                                                                             |
| Dates and missing information                       | PASS; enrollment/Jerusalem future-date rules, required evidence/explicit answers; zero accepted                                | API log                                                                                             |
| Private evidence permissions                        | PASS; actual uploads/signed reads; anonymous/public/cross-user denial; update/delete denied, old images retained               | API log                                                                                             |
| MIME/3MB limits and signed-URL expiry               | PASS                                                                                                                           | API log; `boundary-results.json`                                                                    |
| Evidence date binding and role escalation           | PASS; direct REST cross-coach insert, anonymous RPC, role escalation and wrong-date evidence denied                            | Boundary log                                                                                        |
| Admin review                                        | PASS; admin-only verify/reject, rejection reason, stale-revision denial, correction pending again                              | API/browser logs                                                                                    |
| Partial/full weekly summaries                       | PASS; Sunday-Saturday averages/missing dates/zero/unknown legacy values/goal coverage/attribution, no double counting          | API log                                                                                             |
| Realistic synthetic week                            | PASS; seven reports, four trainee/three coach creators, two strength/three aerobic days, pending evidence                      | Boundary log                                                                                        |
| Existing weekly workflows                           | PASS; actual RPC and browser saves for coaching calls and historical manual reports; manual average separate from daily totals | API/browser logs                                                                                    |
| Auth admission                                      | PASS; public non-invited signup denied                                                                                         | API log                                                                                             |
| Migration preservation                              | PASS; baseline rows preserved; exact migrations on non-empty weekly data in rolled-back managed rehearsals                     | `migration-results.json`, `baseline-migration-rehearsal.json`, `populated-migration-rehearsal.json` |
| Exact release transaction                           | PASS in reconstructed managed baseline, fully rolled back                                                                      | `release-bundle-rehearsal.json`                                                                     |
| Browser layout                                      | PASS at 390px and 1440px                                                                                                       | Browser log/screenshots                                                                             |
| Rollback and restoration                            | PASS; old app reads/saves weekly draft, original rows/images preserved, daily app restored                                     | Artifacts below                                                                                     |

The main API log has eighteen passed checkpoints: seventeen final scenarios
plus earlier version-2 discovery before the correction. Other logs contain twelve
main browser groups, four boundary groups, five rollback checks and four restored
browser/read checks. These are scenario groups, not individual assertion counts.
The small valid PNG fixture is synthetic, not an Apple Health export. No OCR or
automatic screenshot-content validation is implemented or claimed.

Supplemental local checks passed: 102 unit/rendering tests, typecheck, targeted
ESLint, migration compatibility/hash checks, eleven fresh PostgreSQL SQL suites
and three concurrency scenarios. The managed Vercel build succeeded. These local
results are supplemental evidence, not substitutes for managed tests.

### Issue found and fixed

Hosted PostgREST 14.18 retried business conflicts raised as `40001` indefinitely,
so stale-edit calls timed out. Local PostgreSQL returned the error directly.
[Supabase documents this behavior](https://supabase.com/docs/guides/troubleshooting/high-cpu-and-infinite-transaction-retries-when-using-custom-error-codes-in-rpc-functions-77326b).

Additive migration `20261011000300_reporting_conflict_http.sql` changes explicit
revision-conflict raises to **PT409**, preserving signatures, grants and access
rules. It covers daily write/save, current-revision review and existing manual
weekly save. Application conflict handling recognizes PT409 and requires schema
capability 3. The original fourteen migrations and the daily migration are intact.

Runner corrections included BOM handling, Vercel bulk-array serialization,
encrypted-variable readback, and coaching-date/authorization-denial assertions.
Provider Storage deletion protection rejected an initial transactional rehearsal
setup. Protection was retained; the successful rehearsal used temporary metadata
moves within BEGIN/ROLLBACK, without disabling RLS or deletion guards.

## Application rollback evidence

Previous weekly source checkout:
`6a43ce4a7000ca57b836b99e2f7afe12dbdbe98f`.
Staging rollback deployment: `dpl_EdApXx1EhVvtT1rKsv5K6ikAjwBz`, READY.
Restored daily deployment: `dpl_BrMiaubYGP9pZ3M5U2nHJguEZFkp`, READY.

`before-rollback-result.json` and `after-rollback-result.json` have identical
complete row/object fingerprints:
`068783caa5e12f7e5ad4ba7d7087d20aa276ea22ad1f1414f301a6e178dd4127`.
This covered nine daily rows, eighteen revisions, three reviews, weekly records,
profiles/assignments/enrollment/targets and **twelve private images**, with
identical downloaded bytes and metadata. `browser-rollback-results.json` then
proved the old application saved one new synthetic weekly draft (7777 average).
`after-restore-result.json` proved every original row/image unchanged and that
new draft retained. The realistic week was added afterward; it is outside that
rollback snapshot. `browser-restored-results.json` confirms the restored daily UI.

Schema reconstruction rehearsals ran only in explicit rolled-back staging
transactions. Complete current history/metadata matched afterward. These are
test techniques, **not instructions for a production down migration**.

## Exact production sequence — plan only

1. Freeze/review the tested source. Recheck production has exactly fourteen
   migration versions through `20261011000100`, with no conflicting extension.
   Final GET-only Vercel metadata confirmed production
   `dpl_FRgSMjxcVDYhgRFGU2KjfQtWoKUr` remained READY and unchanged. Production
   database migration inventory was not requeried during staging verification.
2. Validate protected database and separate object backups, recovery access,
   retention and a recovery path; record real-data fingerprints privately.
   Confirm the previous production deployment remains available. See separate
   [database recovery](DATABASE_RECOVERY.md) and [Storage recovery](STORAGE_RECOVERY.md).
3. Obtain explicit authorization for production Supabase `jvfevkatchjmajrioxod`,
   Vercel `prj_bklAVENLvlS19AuDlcxoiXQqYNaX`, source, migrations and permitted
   smoke operations. Staging authorization is insufficient. Any paid recovery
   infrastructure needs separate cost approval. Prevent premature app promotion.
4. Verify the offline `approved-baseline-release.sql` checksum and target identity.
   It applies both pending migrations **in order in one transaction**, records
   migration history and rejects a baseline mismatch:

   | Migration                                | SHA-256                                                            |
   | ---------------------------------------- | ------------------------------------------------------------------ |
   | `20261011000200_pilot_daily_reporting`   | `2b23aab97a7f4bb22901120fa93ae8bb690c481c53913e9ae71c7804e53c7bb2` |
   | `20261011000300_reporting_conflict_http` | `090af40b85836db37d9b7362d91739a7857fa2d778c867214e77cb05e9ce0ec7` |

   Bundle SHA-256:
   `a3d78c22800b6036ee7b0cf16c49485dc208ede375a4aa1fbccb5b0907bf0066`.
   Reproduce offline with `node scripts/build-daily-release-bundle.mjs`. Execute
   through the approved credential-safe operator connection only after approval.
   Do not reset/reapply historical migrations or fabricate daily history.

5. Validate sixteen migration entries, capability 3, RLS/grants/triggers, private
   buckets, schema-cache refresh and unchanged real-data fingerprints. Stop
   before app deployment on unexpected differences.
6. Build a fresh production artifact from reviewed app source with production
   origins/keys and existing approved context/mail secrets. Exclude the staging
   preflight wrapper and staging environment flags. Do not promote a staging or
   loopback build containing embedded public variables. Deploy only to the
   approved production project; record source and deployment IDs.
7. Run authorized smoke checks, starting read-only. Test accounts or changes to
   real activity require specific authorization. Confirm weekly compatibility,
   daily reads and pending reviews, then monitor denials/conflicts/uploads,
   review workload, canonical counts and weekly summaries.

## Recovery and remaining risks

- Transaction failure: roll back both migrations and retain the old application.
- App regression: restore the actual prior production deployment, retaining the
  additive schema and all daily rows/revisions/reviews/images. This strategy was
  rehearsed in managed staging. Do not apply a destructive down migration.
- Unsafe writes: use an explicitly authorized reviewed database-side freeze of
  RPC/direct daily writes and uploads; never disable RLS or delete history.
- Full database/object restore was not rehearsed. Preserve current state and
  reconcile post-backup writes in isolated recovery before authorized cutover.
  JSON test snapshots are not complete PostgreSQL/Auth backups.
- Inspected Free-plan entitlements lacked automatic backup scheduling/retention.
  Do not assume PITR. Free staging can pause and shares quotas; no load/soak or
  quota-exhaustion tests were run.
- Upload/save failures can leave private orphan images; operator retention and
  cleanup policy remains needed. One final immutable review per revision remains
  intentional; review reversal is not implemented.
- Legacy attribution/evidence/workouts remain unknown where absent. Large audit
  histories may need further UI/signing pagination work.
- Email delivery, Google OAuth and broad device/performance coverage were outside
  this reporting verification. Password Auth/admission hook were tested; no mail
  was sent. No new release commit or production backup was created.

**Next authorization gate:** review this two-migration candidate and validate the
production backup/recovery plan before approving production changes. No
production release action has been taken.


## Final fast-track pilot release review — October 11, 2026, 18:46 UTC

This update supersedes earlier missing-commit/full-restore gate statements. No application changes
or repeated managed tests were introduced. The exact staging-tested source is frozen locally with
an offline Git bundle; final SHA/checksums are in `.local-postgres/release-recovery/release-candidate.json`
and `frozen-verification.json`. Migration line endings are preserved explicitly in Git so committed
bytes match reviewed migration checksums.

Additional already-executed recovery evidence: encrypted managed staging PostgreSQL export reopened
successfully; isolated native restoration matched all 48 protected table fingerprints, Auth relationships,
16 daily reports, 25 revisions, 3 reviews, weekly/coaching history, policies and capability 3. This is not a
fresh managed Auth-service/full-provider restore. All 19 synthetic Storage files were fully removed and
restored through actual managed Storage APIs, with exact key/byte checksums and authorized/denied
real Auth access. See `database-restore.json` and `storage-restore.json` in the recovery evidence directory.

Fresh production read-only preflight confirms the previous deployment, schema 14, existing pilot
counts, private bucket and zero Storage objects. No accessible managed backups/PITR. No existing
production PostgreSQL credential was found in inspected authorized configuration. The backup runner
failed closed before connecting/exporting. No password reset, production migration/deployment or real
participant data transfer to staging occurred.

Pilot release **NO-GO solely pending an encrypted production database backup**. Full disaster recovery,
new infrastructure and repeat tests are not required by the current fast-track scope. Password recovery
or separately approved controlled reset is the quickest remaining step. Exact release/rollback commands,
residual limitations and approval gates are in [production readiness](PRODUCTION_READINESS.md).
