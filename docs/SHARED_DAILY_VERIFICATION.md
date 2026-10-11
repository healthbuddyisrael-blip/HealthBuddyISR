# Shared daily reporting — verification record

October 11, 2026. **Local verification only. Production was not changed.**

## Final integration/browser run

Command: `npm run test:daily:isolated`

- Fresh local database: `healthbuddy_integration_d14829fa969bba5b`.
- Recorded completion: `2026-10-11T15:22:40.797Z` (18:22 Asia/Jerusalem).
- Exit code: 0; all 21 verification groups passed.
- Machine-readable evidence:
  [results.json](../.local-postgres/shared-daily/healthbuddy_integration_d14829fa969bba5b/results.json).
- Screenshots:
  [trainee zero submission](../.local-postgres/shared-daily/healthbuddy_integration_d14829fa969bba5b/trainee-zero.png),
  [coach correction](../.local-postgres/shared-daily/healthbuddy_integration_d14829fa969bba5b/coach-correction.png),
  [coach backfill](../.local-postgres/shared-daily/healthbuddy_integration_d14829fa969bba5b/coach-backfill.png),
  [admin review](../.local-postgres/shared-daily/healthbuddy_integration_d14829fa969bba5b/admin-verified.png),
  [compliance dashboard](../.local-postgres/shared-daily/healthbuddy_integration_d14829fa969bba5b/admin-compliance.png),
  [weekly coaching](../.local-postgres/shared-daily/healthbuddy_integration_d14829fa969bba5b/weekly-coaching-preserved.png),
  [manual weekly report](../.local-postgres/shared-daily/healthbuddy_integration_d14829fa969bba5b/historical-weekly-preserved.png),
  [390px](../.local-postgres/shared-daily/healthbuddy_integration_d14829fa969bba5b/shared-daily-390.png),
  [1440px](../.local-postgres/shared-daily/healthbuddy_integration_d14829fa969bba5b/shared-daily-1440.png).

The browser used actual built Next routes and server actions, the normal
password-login form and Supabase SDK, and synthetic local accounts. PostgreSQL
queries ran under `authenticated` with actual RLS. The local gateway simulates
the Auth/Storage HTTP boundary and a subset of PostgREST. These results do not
verify managed Supabase provider behavior or production sessions.

Coverage includes trainee create, coach create, both directions of correction,
backfill, zero, screenshot submission/access, unrelated coach/trainee denial,
immutable actor/revision history, pending→verified/rejected, renewed pending
after correction, partial weekly averages, missing dates, reporting attribution,
weekly coaching save, manual weekly draft save and mobile/desktop layout.

Concurrent editing uses two independent overlapping PostgreSQL transactions,
not two sequential mock calls. In both correction and creation races exactly
one transaction commits; the other receives SQLSTATE `40001`. The final
canonical row and revision counts are checked.

After browser saves, database assertions confirm the weekly coaching row and
manual draft exist. The draft average of 12,345 does not change the current
daily aggregate of 23,000 / 3 reported days. Screenshot evidence is synthetic
and private; no participant's real health screenshot is used in these artifacts.

## Migration/regression run

Command: `npm run test:release:db` with the installed PostgreSQL 17 `psql`.

- Fresh local database: `healthbuddy_auth_release_9c7b32ad8dd56473`.
- Exit code: 0.
- All 15 migrations applied successfully.
- Full pre/post legacy-row preservation assertion passed.
- Eleven SQL suites passed, including existing weekly pilot/coaching regressions
  and canonical daily RLS, attribution, zero, dates, review and audit checks.
- Existing invitation acceptance, invitation rotation and target correction races
  passed.
- Added regression confirms submitted manual coaching information remains
  visible while manual activity numbers are excluded from canonical daily totals.

The databases are retained locally for inspection. Failed developmental runs
also remain under their own random local names; they are not release evidence.

## Static and compatibility checks

- `npm test`: 102 passed, 0 failed, 0 skipped.
- `npm run lint`: passed with zero warnings.
- `npm run typecheck`: passed.
- `npm run build`: optimized Next build passed with isolated environment values.
- `node scripts/check-daily-compatibility.mjs healthbuddy_integration_d14829fa969bba5b f1000000-0000-4000-8000-000000000001`:
  passed; 14 previously applied migration fingerprints unchanged, old daily
  extension dependencies absent, shared schema version 2 and RPC permission
  confirmed through an authenticated local read.
- `npm run test:release:secrets`: current source/config/build credential-pattern
  scan passed. Comparison against actual production secrets and Git history is
  unavailable; no secret values were printed.

Final coach-navigation/card wording was updated after the browser run to describe
both reporting actors. The subsequent domain/rendering suite and build cover
those copy-only changes; the recorded browser flow predates that final wording.

For migration ordering, data-preserving rollback, limitations and the explicit
production authorization gate, see
[the release handoff](SHARED_DAILY_REPORTING_RELEASE.md).
