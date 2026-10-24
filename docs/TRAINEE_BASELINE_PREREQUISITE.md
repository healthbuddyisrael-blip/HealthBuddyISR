# Admin calendar weeks everywhere + mandatory trainee baseline

**Status (October 22, 2026):** implemented, verified locally and on managed
staging. **Not applied to production.** Pending production migrations in order:
`20261020000100`, `20261021000100`, `20261022000100`, `20261022000200`.

## 1. 7/30-day filters removed

The remaining selectors were on `/admin/coaches/{id}` and
`/admin/coaches/{id}/trainees/{id}`. Both now use the same `WeekNav` as the
overview (Sunday–Saturday, Asia/Jerusalem, default = last completed week,
previous/next, older weeks by arrows/URL, current week marked "עדיין לא
הסתיים"). One `?week=` drives KPIs, lists, search, pagination and the
trainee calendar. `RangeControls`, `AnalyticsRange`, `adminQuery`, `?range=`
and the 7/30 schemas were deleted; a stale `?range=` is ignored. Migration
`20261022000100` adds `get_admin_coach_week_detail` and
`get_admin_trainee_week_analytics` on the shared
`private.admin_trainee_metrics_window` (one KPI definition). The released
7/30-day RPCs remain only for the deployed production app/rollback; no UI
calls them. A unit test fails if any 7/30 remnant reappears in admin code.

## 2. Baseline representation

`public.activity_baselines` (one row per trainee, frozen):
`baseline_average_daily_steps` (≥0), `baseline_strength_sessions_per_week`
and `baseline_cardio_sessions_per_week` (0–7, fractional weekly averages
allowed) — all `NOT NULL`, so a row is complete by definition and zero is a
value, never "missing". Plus programme dates and `steps_source`. Migration
`20261022000200` adds `created_by` and `created_by_role` (`admin`|`coach`),
stamped with `created_at` by a trigger; clients have no column grant. Rows that
existed before carry NULL ("not recorded") — no author is invented. Production
read-only check (counts only): 2 trainees, 1 complete baseline, 1 enrolled
trainee with 13 reports and no baseline (must be completed before new data).

Who may create it: an admin (any trainee) or the assigned student companion —
RLS insert policy + `create_activity_baseline` + the stamp trigger (defense in
depth). The trainee cannot (42501). Updates/deletes: no grant (unchanged).
Known nuance: if all 7 days before `program_start` already have reports, the
existing function stores their exact mean (`historical`) instead of the typed
value; the form states this.

## 3. Backend enforcement (`20261022000200`)

`BEFORE INSERT OR UPDATE` trigger `require_trainee_baseline` on
`daily_steps`, `step_targets`, `weekly_coaching_checkins`,
`weekly_report_finalizations`, `pilot_weekly_reports`,
`daily_evidence_reviews`, and a restrictive Storage policy on both evidence
buckets. For application requests (`role = authenticated`, which also holds
inside security-definer RPCs) the write is refused with `PT428` (HTTP 428) until
the trainee's baseline exists — for trainees, student companions and admins
alike. Exceptions: the baseline itself; owner maintenance/service_role (not
application writes); the trainee-role `step_targets` insert performed by
invitation acceptance (stores the target chosen at invitation, before any
baseline can exist). Reads, auth, invitations, enrolment and assignments are
untouched. App actions map PT428 to one Hebrew message.

UI: student companion sees only "הגדרת נתוני בסיס" for that trainee (any URL);
dashboard cards flag "נדרשת הגדרת נתוני בסיס"; other trainees unaffected. The
trainee sees "הדיווח ייפתח בקרוב". Admin trainee pages show the same form above
read-only data. Progress: one chart with a צעדים / כוח / אירובי switch (steps by
default, as requested earlier); each draws its own stored baseline line; staff
see who saved it.

Rollback: `supabase/rollback/20261022000200_…` drops triggers/policy/functions
and keeps the audit columns and their values; `…20261022000100_…` drops the two
functions. Both rehearsed in `npm run test:release:db`. Deploy order: migrations
first, then the app (the new app reads `created_by_role`).

## 4. Verification

| Check                                                                                            | Result                                                                                                                    |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `npm test`                                                                                       | 142 pass (new `tests/baseline.test.mts`, updated admin tests)                                                             |
| `npm run test:release:db`                                                                        | 18+2 migrations, 14 SQL suites incl. new `baseline_prerequisite.sql`, rollbacks                                           |
| lint, typecheck, build, compatibility gate                                                       | pass                                                                                                                      |
| `node tests/isolated/baseline.mjs`                                                               | 16 browser checks (local PostgreSQL/RLS, Edge)                                                                            |
| weekly / daily / progress E2E                                                                    | pass (fixtures now complete onboarding)                                                                                   |
| Staging migration (`tests/managed/prerequisite-rehearsal.mjs`)                                   | data + Storage unchanged, released RPC results identical, hosted HTTP 428 refusals, admin-only RPCs                       |
| Staging browser (`tests/managed/prerequisite-browser.mjs`) on `dpl_CbwvdzBQAzXru1Gw2XdLbLiDX7w7` | 6 groups pass: admin weeks, trainee waiting, companion flow (stamped coach), admin flow (stamped admin), 3 baseline lines |

Existing test fixtures that write programme data now create a baseline first
(fixture setup only; assertions unchanged).

## Limitations

- Staging trainees without a baseline (incl. the `demo.test` preview trainee)
  are now blocked until a companion/admin enters one — intended.
- The production participant without a baseline will need it entered by the
  companion or an admin right after release before any new reports.
- Admin evidence verification of that participant's existing reports is also
  blocked until then (per the rules).
- The coach "7 ימים אחרונים" summary on the companion's own non-pilot view is
  not an admin filter and was left unchanged.

## Responsiveness fix (October 22, 2026)

Cause: Vercel functions ran in `iad1` (Washington) while both Supabase
projects are in `ap-southeast-2` (Sydney) — every query crossed the Pacific.
Measured on staging (weekly report, synthetic companion): page load 8.7 s;
"שמירה" → value visible without reload ~12 s.

- `vercel.json` `regions: ["syd1"]` (functions next to the database; included
  in the staging deploy bundle). Staging `dpl_5Up6zxijdUirAAg2b8o1eVVLeEFb`
  runs in `syd1`: page load ~2.8 s, save → visible ~1.6 s
  (`tests/managed/measure-save.mjs`).
- Day editor shows the server-confirmed values in the row immediately
  ("נשמר · מתעדכן…") until the refreshed report (newer revision) arrives.

Production has the same topology (`iad1` + Sydney) and will be equally slow
until it is deployed with `vercel.json` — part of the pending, unauthorized
production release.

## Screenshots: viewing and instant upload feedback (October 22, 2026)

- Each day row with a screenshot has a "צילום" button (camera icon on mobile)
  for the trainee, the assigned student companion and admins. It requests a
  fresh 5-minute signed link on demand (`dayEvidenceUrl`, RLS-scoped reads), so
  the image never shows as an expired link; the details panel image now falls
  back to a message instead of a broken image when its page-load link expires.
- Bulk upload ("העלאת צילומי מסך") marks each saved day as having a screenshot
  at once (row, day strip, counts, closing checklist) until the refreshed
  report arrives. Staging `dpl_3jVxSmwzBfffQ21CTFupyJHQqApp`: save → row
  updated ≈2.4 s including the upload (`tests/managed/measure-upload.mjs`).
- Weekly E2E now opens a screenshot from the day row (15 checks).

## Screenshot compression (October 22, 2026)

Before: any PNG/JPEG/WebP ≤3MB was stored unchanged (the day-editor path never
compressed), so phone screenshots were kept at full size (1–5MB).

- `src/lib/pilot/image.ts`: every upload path (bulk panel, day editor, legacy
  manual weekly report) resizes to ≤1600px on the long side and re-encodes as
  JPEG (quality 0.8, stepping down if needed). Small JPEGs (≤400KB, ≤1600px)
  are kept; files the browser cannot decode are sent only if already allowed
  and ≤1MB.
- Server actions refuse new uploads >1MB or >2000px (dimensions read from the
  file bytes: PNG/JPEG/WebP).
- Migration `20261022000300_screenshot_size_limit.sql`: both evidence buckets
  limited to 1MB per object (was 3MB), so direct Storage API uploads are capped
  too. Existing objects untouched. Rollback restores 3MB (rehearsed).
- Staging (`dpl_BMqecKitp8jtA78ZrNNE8Adq8JNr`, `tests/managed/compression-check.mjs`):
  a 4.9MB 1290×2796 PNG uploaded through the app was stored as a 279KB
  738×1600 JPEG; a direct >1MB Storage upload was refused.

Pending production migrations are now: `20261020000100`, `20261021000100`,
`20261022000100`, `20261022000200`, `20261022000300`.
