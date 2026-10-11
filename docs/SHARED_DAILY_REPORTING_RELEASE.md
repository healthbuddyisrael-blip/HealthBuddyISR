# Shared daily reporting — implementation and release handoff

**Release update:** the implementation is now verified on isolated managed staging.
Production requires migrations `20261011000200` **and** `20261011000300`, and
reporting capability **3**, following the current
[managed verification and release procedure](MANAGED_STAGING_VERIFICATION.md).
The sections below preserve the original local version-2 handoff; its one-migration
release instructions are superseded. Nothing has been deployed to production.

Date: October 11, 2026. **Original local implementation record.** No production
migration, configuration, account, enrollment, assignment, report, or screenshot
was changed during this implementation. Both the trainee and their currently
assigned coach can report and correct the same trainee/date activity record.

## Baseline and isolation

The read-only baseline was Vercel production deployment
`dpl_FRgSMjxcVDYhgRFGU2KjfQtWoKUr`, READY, at
`health-buddy-israel.vercel.app`. The preserved release checkout is
`.local-postgres/healthbuddyisr-deployment-repo`, commit
`6a43ce4a7000ca57b836b99e2f7afe12dbdbe98f`. This is a recorded baseline,
not a claim that production now runs this implementation.

The audit found 14 applied production migrations through
`20261011000100_pilot_weekly_reporting`, two pilot enrollments, two assignments,
three legacy daily rows, and no manual weekly pilot reports. The next daily
migration was unapplied. The 14 applied migration files match the preserved
checkout byte for byte; their SHA-256 hashes are checked by
`scripts/check-daily-compatibility.mjs` against
`tests/isolated/applied-migration-hashes.json`.

`scripts/setup-isolated.mjs` replaced local production-facing configuration with
loopback URLs and test placeholders, without copying or logging credentials.
Development/build configuration rejects hosted Supabase by default and always
rejects the known production project outside Vercel production. An explicitly
separate hosted staging project requires `HEALTHBUDDY_ENVIRONMENT=staging`.
Existing provider scripts under `.local-postgres` are not used by these tests.

The test runner creates a new database named `healthbuddy_integration_<random>`
on PostgreSQL 17 at `127.0.0.1:55439`. It never resets or reuses a database and
rejects remote hosts and PostgreSQL service overrides. The test gateway binds
only `127.0.0.1:54321`; the built Next application binds `127.0.0.1:3114`.
Only synthetic `example.test` accounts and synthetic PNGs are used locally.

## Implemented behavior and components

| Area                | Implemented behavior                                                                                                                                                  | Main evidence                                                                                   |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Canonical activity  | Existing `daily_steps` remains the sole current daily activity table; existing unique trainee/date constraint prevents double counting                                | `supabase/migrations/20261011000200_pilot_daily_reporting.sql`, `public.save_daily_report`      |
| Shared permission   | Own trainee or currently assigned coach; administrator reads/reviews activity but does not edit it                                                                    | `private.can_report_daily`, coach INSERT/UPDATE RLS policies, `src/app/pilot/actions.ts`        |
| Daily interface     | Today, eligible backfill from enrollment, zero steps, screenshot, explicit strength/aerobic answers, corrections, calendar/history, missing-day navigation            | `src/components/pilot/daily-workspace.tsx`, trainee `/app`, coach `/coach/trainees/[traineeId]` |
| Date validation     | No future dates; server and SQL use Asia/Jerusalem; enrollment start/end enforced                                                                                     | `dailyDateAllowed`, `public.business_date`, enrollment lock helper                              |
| Attribution         | Creator and latest editor IDs, roles and name snapshots; each revision identifies its actor and timestamp                                                             | New `daily_steps` attribution columns and `daily_report_revisions`                              |
| Concurrency         | Caller supplies expected revision; stale creation/correction raises SQLSTATE `40001`; row/advisory locks serialize edits and reviews                                  | `save_daily_report`, write/review triggers                                                      |
| Evidence            | Private 3MB PNG/JPEG/WebP bucket; authorization for trainee/assigned coach/admin; no application UPDATE/DELETE; short-lived signed URLs                               | `trainee-daily-evidence`, Storage policies, `imageExtension`, server signed URLs                |
| Verification        | Pending is absence of a review; only admin records verified/rejected; rejection requires a reason; decision belongs to report/revision                                | `daily_evidence_reviews`, `review_daily_evidence`, current-revision guard                       |
| Revision history    | Immutable snapshots retain values and evidence; corrections always require renewed review, even when reusing the image                                                | Revision append trigger; selected-day history UI; paginated audit/review reads                  |
| Weekly aggregation  | Sunday–Saturday, reported/7, eligible missing days, average over existing rows, explicit partial-week label, goals/progress, known workout coverage and review counts | `dailySummary`, `get_trainee_daily_overview`, server goal resolution                            |
| Admin monitoring    | Daily/weekly completeness, missing dates, steps and goals, workouts, pending/verified/rejected/no-evidence, original reporter and correction counts                   | `/admin/pilot`, `/admin/pilot/[traineeId]`, `daily-overview.tsx`                                |
| Weekly preservation | Existing coaching-call dialog, notes/goals, manual weekly reports, assignments and enrollment continue                                                                | Existing weekly RPCs unchanged; nested historical workspace; SQL and browser regressions        |
| Compatibility       | Daily loaders/actions fail closed if capability RPC is absent or version differs; malformed aggregate shape also fails validation                                     | `reportingSchemaCompatible`, Zod overview/audit schemas, compatibility script and tests         |

Application actions repeat ownership/assignment/date/revision checks before
uploading. Database invoker functions, RLS, column grants and triggers remain
the authority. Clients cannot supply creator/editor identity or append arbitrary
audit rows. Narrow definer helpers lock enrollment/assignment and Storage
metadata; the definer audit trigger only appends immutable snapshots. None of
the activity RPCs bypass RLS.

### Historical data and source precedence

1. Daily compliance, activity statistics and evidence monitoring use only current
   `daily_steps` rows. Each date contributes once, regardless of actor, revision
   count or verification status. Reviews describe trust in submitted data; they
   do not erase activity or silently replace rejected steps with zero.
2. Missing dates contribute no invented steps or workout answers. Legacy rows
   remain actual recorded activity but show unknown actor and/or no evidence.
   Null workout answers remain unknown and appear in coverage counts.
3. Creator-role counts measure who first submitted each canonical report.
   Correction counts measure attributed revision events, including the first
   correction of a legacy row. Coach submissions count as activity compliance.
4. Existing `pilot_weekly_figures` retains its established historical precedence:
   a submitted manual weekly report wins in the historical summary; otherwise
   daily-derived figures are used. It is shown separately from the canonical
   daily summary. The two values are never added or copied into daily rows.
   Manual draft/submission and coaching-call functions remain available.
   Call/goal monitoring uses the dedicated weekly check-in when one exists,
   otherwise a submitted manual weekly coaching report. A call is counted once;
   this fallback never imports manual activity numbers into daily aggregates.
5. Migration adds no reports or revisions for legacy records. On the first
   correction, revision 0 preserves the original legacy values and timestamp,
   with unknown original author; revision 1 records the correcting actor.
   The original canonical creator remains unknown instead of inventing one.
6. `manual_week_cutover` is a schema-contract/rollout marker, not permission to
   overwrite or prohibit the preserved weekly workflow. No daily data is
   manufactured at this date.

## Verification evidence

Commands are reproducible from the workspace root after installing dependencies
and starting the loopback PostgreSQL instance:

```powershell
node scripts/setup-isolated.mjs
npm run test:daily:compatibility
npm test
$env:TEST_PSQL_PATH='C:\Program Files\PostgreSQL\17\bin\psql.exe'
npm run test:release:db
npm run lint
npm run typecheck
npm run build
npm run test:daily:isolated
```

The build uses isolated values and **does not constitute a production artifact
ready to upload**: Next.js embeds public environment values at build time.
The browser runner requires Edge, ports 3114/54321/9341 to be free, and a prior
successful build. Edge uses its own disposable profile. Its test-only sandbox
flags accommodate Windows renderer restrictions; application authentication,
authorization and RLS are not disabled.

| Check                     | Result / scope                                                                                                                                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Domain/rendering suite    | 102 tests passed, including zero/missing/unknown workouts, enrollment dates, role-specific daily forms, schema mismatch and preserved weekly forms                                                                                                     |
| Fresh migration chain     | All 15 migrations applied to a new local database; previous 14 unchanged                                                                                                                                                                               |
| Historical preservation   | Full pre/post row JSON comparison across profiles, assignments, enrollment, steps, targets, baselines, coaching calls, manual reports and Storage metadata passed; no synthetic daily backfill                                                         |
| SQL suites                | Eleven suites passed: integrity, auth RLS, invitations, steps, coach, admin, activity, workout counts, pilot weekly, pilot daily, coaching calls                                                                                                       |
| Existing races            | Invitation acceptance, invitation rotation, target correction concurrency passed                                                                                                                                                                       |
| Shared reporting SDK/HTTP | Trainee/coach creation, cross-role correction, stale revision denial, cross-user RLS, evidence access, admin review, retained history, partial averages and attribution passed                                                                         |
| Genuine daily races       | Overlapping coach/trainee update and creation transactions: exactly one commit; competing write rejected with `40001`; one canonical row retained                                                                                                      |
| Browser                   | Real Next routes, password-login form and server actions exercised with Edge: trainee zero/image, coach correction/backfill, trainee correction, admin review, renewed pending status, unrelated-coach denial, weekly coaching save, responsive layout |
| Static/build checks       | ESLint, TypeScript and optimized Next build passed                                                                                                                                                                                                     |

Evidence files are local under `.local-postgres/shared-daily/`:
each successful run retains its database, `results.json`, screenshots, and an
Edge diagnostic log. The final successful run path and any added regression
results are recorded in `docs/SHARED_DAILY_VERIFICATION.md`.

**Boundary:** These integration tests execute actual PostgreSQL RLS and the
actual Next application and server actions. The local gateway implements the
subset of Auth/PostgREST/Storage HTTP needed for tests. Managed Supabase Auth,
PostgREST schema caching, hosted Storage signing/upload limits, Google login,
SMTP and production browser sessions were not verified by this implementation.
Local passes must not be described as production verification.

## Migration and compatibility plan

The replacement migration is
`20261011000200_pilot_daily_reporting.sql`. It adapts the established daily
table; the rejected coach-only extension's `pilot_daily_reports`,
`pilot_daily_audit`, `pilot_daily_rollout`, bucket and RPC dependencies are gone
from application code. Do not apply that old extension followed by this file.

Dependencies: the original 14 migrations, existing roles/profiles/assignments,
`daily_steps`, pilot enrollment, Storage metadata/buckets, Jerusalem calendar
functions and weekly coaching/report functions. The migration runs inside one
transaction. Failure rolls back its DDL. It adds columns/tables/policies/RPCs,
changes the pilot daily write guard, and protects audited enrollment dates.
It does not delete/rename the existing weekly model or rewrite legacy records.

**Before any authorized production change:**

1. Re-read live migration history/catalog and Vercel deployment SHA. Confirm the
   14-migration baseline and that the old coach-only extension remains unapplied.
   If it was applied elsewhere, stop and design an explicit reconciliation
   migration; this file intentionally does not guess how to merge that data.
2. Capture a provider backup/PITR recovery point and a read-only inventory of
   participant IDs, enrollment, assignments, row counts, weekly records and
   Storage metadata. Use access-controlled artifacts, not this public report.
3. Rehearse this exact migration on an independent managed Supabase staging
   project with synthetic users. Verify real password/OAuth sessions, RLS,
   anonymous denial, storage signatures/expiration, uploads, version mismatch,
   concurrent edits/reviews and weekly regressions.
4. Build the reviewed commit with the intended target environment. Record its
   hash and migration checksum; do not copy the local loopback build to Vercel.
5. After explicit authorization, apply the reviewed migration **before** serving
   the new daily application. Refresh/verify PostgREST function/schema exposure.
   Check `reporting_capabilities()` as an authenticated authorized member for
   version 2, and verify `save_daily_report` signature/column grants/policies.
6. Deploy only after the database preflight passes, then perform controlled
   authorized smoke checks. Do not invent daily history or modify pilot records
   just to demonstrate the feature.

The old application with the new additive schema should retain its weekly
behavior. The new application with the old schema is incompatible and fails
closed, so migration-first ordering is mandatory. Runtime compatibility checks
are not a substitute for this release gate.

### Rollback

If migration execution fails, its transaction rolls back. If the application
regresses after a successful migration, roll the application back to the
recorded weekly release and retain the additive schema, daily rows, revisions,
reviews and private objects. The old enrolled-trainee daily action cannot
silently overwrite an audited row because the new trigger requires evidence
and a correct revision. Coaching/manual weekly functions remain available.

There is deliberately no automatic destructive down migration. After daily
writes, dropping columns/audit/review tables or restoring an earlier backup
would lose history and newer data. Any database rollback needs a separately
reviewed, authorized data-preserving plan. For a full operational rollback,
explicitly freeze new daily RPC grants if required, without deleting records,
and retain review access through an approved compatible admin application.

## Outstanding limitations and risks

| Priority | Remaining issue                                                                                                 | Before safe release                                                                                                                                  |
| -------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0       | Managed Supabase provider behavior has not been tested here                                                     | Run the staging provider checks above before requesting production release authorization                                                             |
| P0       | Production still runs its recorded baseline and old schema                                                      | Reconfirm drift and deployment identity; migrate then build/deploy only after authorization                                                          |
| P1       | Upload and report save are separate operations; failed/conflicting saves can leave a private unreferenced image | Monitor orphan storage; define age-based cleanup that checks every current and historical reference and never deletes retained evidence              |
| P1       | Each revision permits one immutable final review decision                                                       | Current UI supports pending→verified/rejected; changing an admin decision requires a new report revision or a future append-only review-event design |
| P1       | Legacy author/evidence may be unknown                                                                           | Preserve unknown status; never infer a screenshot, author, workout or daily value from a weekly average                                              |
| P1       | SHA/file checks and local version RPC cannot prove the live deployment/catalog                                  | Use an authenticated, read-only managed staging/production preflight at release time                                                                 |
| P2       | Full audit/signing history can become large under extensive correction activity                                 | Audit reads are paginated; monitor signing batch size and consider user-facing revision pagination before larger-scale use                           |
| P2       | Test Storage/Auth gateway is intentionally partial                                                              | Keep its boundary explicit; real provider contract tests remain required                                                                             |

Signed URLs last 120 seconds and are bearer links during that interval, as with
Supabase signed URLs. Authorized users can refresh them. Current authorization
is based on the current assignment; former coaches lose access, newly assigned
coaches see the trainee's relevant history. Evidence type/signature checks do
not claim to prove an image's authenticity; that is the administrator's review.

## Production deployment checklist

- [ ] Independent managed staging verification completed and documented.
- [ ] Production release and schema drift rechecked; old daily extension unapplied.
- [ ] Backup/recovery point and protected read-only inventory recorded.
- [ ] Original migration fingerprints unchanged; new migration reviewed/checksummed.
- [ ] Tests, lint, types and target-environment build pass for the chosen commit.
- [ ] Storage bucket remains private; grants/RLS/definer helper scope reviewed.
- [ ] Source precedence, attribution, legacy unknowns and orphan handling accepted.
- [ ] Application rollback release and data-preserving recovery plan recorded.
- [ ] **Explicit user authorization obtained for production migration/deployment.**
- [ ] Authorized migration applied; capability/schema-cache preflight passes.
- [ ] Reviewed production application deployed and authorized smoke checks complete.
- [ ] Reporting conflicts, failed uploads, pending reviews and error rates monitored.

Implementation stops before every production database change and deployment.
