# Weekly progress, role terminology and admin calendar weeks — local release candidate

**Status (October 21, 2026): implemented and verified locally only.** Nothing here
has been applied to managed staging or production. It builds on the still-pending
`20261020000100_weekly_report_workflow.sql` release (docs/WEEKLY_REPORT_WORKFLOW.md).

## 1. Terminology ("Coach" → "סטודנט מלווה")

Display names only: מנהל / סטודנט מלווה (pl. סטודנטים מלווים) / מתאמן, centralised in
`src/types/domain.ts` (`roleLabels`, `roleLabelsPlural`). All UI strings, the
invitation email, server-action messages, navigation, the role chip in the app
shell (now shown for every role) and pilot/oversight tables were updated.
Role-label uses of "משתתף" (e.g. report actor) became "מתאמן"; "משתתפי הפיילוט"
(programme membership) was kept. **Unchanged:** the `coach` enum value, tables,
RLS policies, RPC/API field names, URLs (`/coach`, `/admin/coaches`) and all
assignments. `tests/progress.test.mts` fails if "מאמן" reappears in `src/`.

## 2. Weekly progress ("ההתקדמות שלי")

Authoritative sources (no new storage, no parallel reporting):

| Data       | Source                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------- |
| Weekly     | existing `weekly_activity` view over `daily_steps` (security-invoker, RLS)                        |
| Baseline   | existing frozen `activity_baselines` row (created only via the existing flow)                     |
| Start week | `activity_baselines.program_start`, else `pilot_participants.starts_on`, else first reported week |

`src/lib/progress/model.ts` (`buildWeeklyProgress`) is the only calculation; the
trainee, student-companion and admin screens all render
`components/progress/weekly-progress-section.tsx` → identical numbers, differing
only in wording and an extra "איך מחושב?" panel for staff.

Definitions:

- **Week** = Sunday–Saturday business dates (Asia/Jerusalem). Reports belong to
  their activity date, so retrospective entries and later edits change their own
  week; pages are dynamic, so edits show on the next load.
- **Steps per week** = existing recorded-day mean (`avg(steps)` over reported
  days, explicit 0 included). Denominator = reported days, shown as `X/7 ימים`
  under the bar when incomplete.
- **Strength / aerobic per week** = existing count of `true` daily flags (max one
  of each type per day). `null` when no day has a known answer.
- **Missing week** = no reports → "אין דיווח" (never a zero bar).
- **States:** `current` (contains today; striped, labelled "השבוע", excluded from
  summaries), `program_start` (programme started mid-week; striped, excluded),
  `complete`. Weeks before the programme start (the baseline period) are not charted.
- **"כיום" (current)** = equal-weight mean of the latest **3** qualifying completed
  weeks; fewer are used and stated when not available. Qualifying: steps — ≥1
  reported day (the existing definition; coverage `דווחו X מתוך Y ימים` is shown);
  workouts — a known answer on all 7 days (the existing conservative
  `activity_window` rule: an unknown day is never "no workout").
- **Change:** steps → percentage when the baseline > 0, otherwise absolute steps;
  workouts → absolute sessions per week (as before, no workout percentages).
  "בערך כמו בתחילת התוכנית" when |Δ| < 5% (steps), < 200 steps (zero baseline) or
  < 0.25 sessions/week. No baseline → Hebrew unavailable message, no comparison.

Chart (steps only, by request on Oct 21 — strength/aerobic are shown in the summary cards, not charted): plain HTML/CSS (no new library), one colour (`--primary`), values printed
on bars, dashed baseline line named in the caption, stripes + text for partial
weeks, a screen-reader table per chart, six weeks per view with large
"שבועות קודמים / שבועות מאוחרים / חזרה לשבועות האחרונים" buttons. Earliest week
on the right (RTL), same as `WeekNav`. The y-scale is fixed for the whole history
so bars do not jump while browsing. Payload is one row per week (≈52/year), so
the full history is loaded once; no pagination needed.

Placement: trainee `/app` (pilot and non-pilot; a "לצפייה בהתקדמות שלי" link at the
top), student companion `/coach/trainees/{id}` (after the existing assignment
check), admin `/admin/pilot/{id}` and `/admin/coaches/{c}/trainees/{id}`. The
older 14-day `ActivityProgress` table was removed from the trainee's own dashboard
(two different "current" numbers would confuse); staff pages keep it because it
is the programme-outcome window used by the cohort summary.

## 3. Admin dashboard: calendar weeks

`/admin?week=YYYY-MM-DD` replaces `range=7|30` in "פעילות התוכנית" (the same
`WeekNav`: previous/next arrows, "השבוע הקודם" = latest completed week (default),
"השבוע הנוכחי" with an "עדיין לא הסתיים" badge, any older week by arrows/URL; no
30-day limit). Search and pagination carry the week. Coach detail pages
(`/admin/coaches/{id}`) still use 7/30 days (out of scope).

The six KPIs and their existing definitions are preserved
(`private.admin_trainee_metrics`), only the window changes:

| KPI             | Meaning for the selected week                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------- |
| מתאמנים         | **current total** (profiles have no membership history) — labelled                             |
| סטודנטים מלווים | **current total** — labelled                                                                   |
| מתאמנים פעילים  | trainees with ≥1 report (incl. 0 steps) dated in the week                                      |
| אחוז דיווח      | reported days ÷ expected days (days in week, through today, after assignment and first target) |
| אחוז עמידה ביעד | days reaching the target ÷ reported days with a target                                         |
| ממוצע השלמת יעד | mean of steps/target over reported days with a target                                          |

Empty denominators return `null` → "—". Hints under each KPI show the numerator
and denominator.

**Ambiguity:** the request lists KPI 3 as "סטודנטים מלווים פעילים", but the existing
metric is **active trainees** (`active_trainee_count`). It was kept as is; an
"active student companions" metric would be new and needs a definition.

## 4. Migration `20261021000100_admin_weekly_analytics.sql` (pending)

Required because the existing RPCs only accept `7|30` days ending today.
Function-only, no data/table/policy changes:

- `private.admin_trainee_metrics_window(start, end, coach, trainee)` — the
  existing body with explicit bounds (`end ≤ today`).
- `private.admin_trainee_metrics(range, …)` now delegates with
  `(today − range + 1, today)`: identical results (asserted in SQL).
- `public.get_admin_week_analytics(week_start, search, page)` — admin-only,
  security invoker, Sunday weeks up to the current week; returns the old overview
  shape plus `week_start/week_end/window_end/complete`.

Compatibility: the deployed app never calls the new function and the old RPCs
are unchanged, so **migration first, then app** (the new app shows a data-load
error on `/admin` without it). Rollback:
`supabase/rollback/20261021000100_admin_weekly_analytics_rollback.sql` restores
the released function body verbatim and drops the two new functions (rehearsed
in `npm run test:release:db`). The weekly progress feature itself needs no
migration.

## Verification (local only)

```powershell
npm test                          # 136 unit/render tests (23 new in tests/progress.test.mts)
$env:TEST_PSQL_PATH='C:\Program Files\PostgreSQL\17\bin\psql.exe'
npm run test:release:db           # 18 migrations, 13 SQL suites (new supabase/tests/progress.sql), rollback rehearsals
npm run test:daily:compatibility
npx eslint src tests --max-warnings=0; npm run typecheck; npm run build
npm run test:progress:isolated    # 12 browser checks, Edge, 320–1440px, screenshots
npm run test:weekly:isolated; npm run test:daily:isolated   # regressions
```

`supabase/tests/progress.sql` (real RLS): trainee/assigned companion/admin read
byte-identical weekly rows and the baseline; unassigned companion and other
trainee read nothing; explicit zero vs missing week; unknown flags; retrospective
and edited reports via `save_daily_activity` land in their activity week and never
alter the baseline; weekly KPIs, denominators, current/old/future/Monday weeks,
role and grant checks, 7-day RPC equivalence.

`tests/isolated/progress.mjs`: seeds legacy history directly plus pilot weeks
through `save_daily_report`, then checks in headless Edge that the trainee's cards
equal `buildWeeklyProgress` over the database rows, the companion and admin see
the same values, a historical edit updates them, an unassigned companion is
denied, the admin KPIs equal `get_admin_week_analytics`, week navigation works,
no overflow 320–1440px and no console errors. Screenshots are written under
`.local-postgres/weekly-progress/<db>/`.

Boundary: as in the weekly workflow — real PostgreSQL RLS and Next.js build;
Auth/PostgREST simulated by the local gateway; managed staging and production
not exercised.

## Release plan (requires explicit authorization — not executed)

1. Managed staging: apply `20261020000100` then `20261021000100`; run the weekly
   and progress E2E against it with synthetic users.
2. Production: backup → verify migration baseline → apply both migrations →
   deploy the app → smoke-check `/admin`, a companion trainee page and `/app`
   with existing accounts only.

## Managed staging rehearsal — October 21, 2026 (authorized: staging only)

Target `health-buddy-staging` (`aemholwekauwfaiotjqg`) and Vercel
`health-buddy-staging`, identity-checked by `tests/managed/staging.mjs`. Staging
already had `20261020000100` (17 migrations, capability 3, `weekly_workflow: 1`).
All 13 Auth users are synthetic (`example.test`, plus the three `demo.test`
preview accounts from Oct 20). Production was not touched.

1. `node tests/managed/progress-rehearsal.mjs before|apply|after` — fingerprints
   12 application tables, applies `20261021000100` (SHA-256
   `51473b9e3ce4733d1561c34e2760d3402f2cac2da39f82c4dc4e24a63e4bd1b5`) with its
   migration-history row, reloads the PostgREST schema, then verifies: all tables
   byte-identical; released 7/30-day `get_admin_coach_analytics` results identical;
   new RPC security invoker, no anon/service_role execute; admin last/current
   week through hosted PostgREST; future week `22023`; companion/trainee `42501`;
   anonymous denied. Evidence: `progress-before.json`, `progress-migration-results.json`.
2. `node scripts/deploy-managed-staging.mjs current` — deployment
   `dpl_GWYpFoXvm4o7Ut34PL9MpoLRTEEY` READY, then redeployed with the compact steps-only chart as `dpl_5AvrTixwYmwWrrR97qtepPh6V38u` READY (browser checks re-run: 9/9 PASS), source SHA-256
   `31c345c16c8342f19ff7d19b8b2cba193de7045a43308047dd41a241727b5a21`.
   Previous deployment (rollback target): `dpl_7naMNkhMvkmPaHicWPo2hxoCVhUT`
   (`deployment-before-progress.json`).
3. `node tests/managed/progress-browser.mjs` — 9 checks in headless Edge on the
   deployed app: trainee cards equal `buildWeeklyProgress` over hosted
   `weekly_activity`; companion and admin identical; a historical-day edit via
   `save_daily_report` updates the week on the deployed app (then restored, both
   in revision history); unassigned companion denied; admin defaults to the last
   completed week with all six KPIs equal to the RPC; previous/current-week
   navigation; 390px without overflow; no console errors. Evidence:
   `progress-browser-results.json`, screenshots in `progress-browser/`.

Synthetic staging writes: one baseline for `managed-trainee` (via
`create_activity_baseline`, 4300 / 1 / 0) and two revisions of its 2026-10-05
report (edit and restore). Rollback if needed: redeploy
`dpl_7naMNkhMvkmPaHicWPo2hxoCVhUT`, then run
`supabase/rollback/20261021000100_admin_weekly_analytics_rollback.sql` and delete
its migration-history row (function-only; no data affected).
Not rehearsed on staging: the rollback script itself (rehearsed locally only).

## UI follow-ups — October 21, 2026 (user requests)

- Weekly progress moved to its own pages: `/app/progress` (also in the trainee
  navigation as "ההתקדמות שלי"), `/coach/trainees/{id}/progress` (same assignment
  check as the report page) and `/admin/pilot/{id}/progress`. Report pages show
  only a "התקדמות שבועית" / "ההתקדמות שלי" button.
- The bulk screenshot panel ("צילומי מסך לשבוע") is hidden until the
  "העלאת צילומי מסך" header button (or a `#evidence` link) is used; it has a
  "סגירה" button. The optional per-day screenshot inside a day editor remains
  collapsed as before.
- "דיווח יומי": one compact row per day on all widths (mobile: day letter,
  date, steps, strength/aerobic marks, status icon, icon-only actions).
- Staging redeployed: `dpl_75CuC5kpmYpueHcS1gszsqTxTjnf` (READY); staging
  browser checks 9/9 PASS. No database change.
