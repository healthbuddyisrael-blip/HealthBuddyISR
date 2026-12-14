# Weekly report workflow and UI modernization — local release candidate

**Status (October 20, 2026): implemented and tested locally only.** Nothing in this
release has been applied to production or managed staging. Production still runs
commit `b5f61b99…` with 16 migrations (capability 3).

## What changed

One weekly page per trainee/week — the "תעודת זהות שבועית" — at
`/coach/trainees/{id}?reportWeek=…` (coach), `/admin/pilot/{id}?reportWeek=…`
(admin) and `/app?reportWeek=…` (trainee). It is a view over the existing shared
`daily_steps` records; no second reporting system was created.

Sunday workflow (default week = the last completed Sunday–Saturday week, Asia/Jerusalem):

1. Coach dashboard (`/coach`) → trainee card → "פתיחת דיווח שבועי".
2. The first unreported day's editor is open; "שמירה ומעבר ליום הבא" saves each day
   independently **without a screenshot** (zero steps is a valid value).
3. "העלאת צילומי מסך": select all images at once. Selection order assigns
   Sunday→Saturday; extra images stay unassigned. Each image can be reassigned,
   replaced or removed. Conflicts (two images for one day, a day without saved data,
   a day that already has evidence without explicit "replace") block saving with an
   explanation. Each image is uploaded and attached separately; failures stay in the
   list and can be retried without duplicates.
4. Weekly conversation form (held / not held, see below).
5. "סיום ובדיקה" lists missing requirements (e.g. `חסר צילום מסך ליום ג'`,
   `חסר תיעוד שיחה שבועית`) and closes the week.

`/coach/pilot` now redirects to `/coach`. Individual-day editing, historical weeks,
admin evidence verification, revision history and the manual weekly (historical)
report remain available (the latter two in collapsed sections).

## Data model (migration `20261020000100_weekly_report_workflow.sql`)

| Change                                                                                                                                                                                                                                                                                                        | Why                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `save_daily_report` accepts a null screenshot (keeps current evidence / creates a draft)                                                                                                                                                                                                                      | Drafts must not require evidence                                                                                             |
| `pilot_daily_write_guard`: every trainee/coach pilot write is tracked (revision, attribution, stale-edit `PT409`); evidence validated when present. Evidence-less writes are only accepted from the two reporting RPCs (transaction-local flag), so legacy activity RPCs and direct table writes stay blocked | Preserve concurrency/audit; no new bypass                                                                                    |
| `daily_report_revisions` check relaxed to "attributed" (evidence no longer required on revisions); revision trigger appends on every revision change                                                                                                                                                          | Drafts are audited too                                                                                                       |
| `set_daily_evidence(trainee, date, path, expected_revision, replace)`                                                                                                                                                                                                                                         | Attach / explicitly replace / detach evidence of an existing day; idempotent retry; old images stay in revisions and Storage |
| `weekly_coaching_checkins` + `conversation_status, conversation_method, duration_minutes, what_worked, medical_issue, additional_note, not_held_reason, revision` (+ new check constraint; legacy rows keep their exact old rule)                                                                             | Structured conversation on the existing record                                                                               |
| `save_weekly_conversation(...)`                                                                                                                                                                                                                                                                               | Validated upsert with optimistic revision                                                                                    |
| `weekly_report_finalizations` (one row per trainee/week) + append-only `weekly_report_finalization_events`; `finalize_weekly_report(...)` (definer, caller-verified)                                                                                                                                          | Server-side finalization, not browser state                                                                                  |
| `get_weekly_report_statuses(week, coach)`, `get_weekly_alerts(since)`                                                                                                                                                                                                                                         | Dashboard/oversight read model; derived alerts                                                                               |
| `reporting_capabilities()` adds `weekly_workflow: 1`; `version` stays 3                                                                                                                                                                                                                                       | Deployed app keeps working on the new schema                                                                                 |

**Week mapping.** The conversation about reporting week W happens on the Sunday
after it, so it is stored on the existing check-in of week **W+7** (call date
within W+7…W+13). This keeps the existing coaching-compliance semantics ("one call
per calendar week") unchanged.

## Rules (enforced in `finalize_weekly_report`; mirrored for display in `src/lib/weekly/model.ts`)

- The week must have ended. Only the currently assigned coach may finalize.
- ~~Every reported day inside the reporting period has a screenshot.~~ Removed
  by `20261214000100_optional_weekly_screenshots` (see below).
- Unreported days must be **explicitly acknowledged** (the exact set). A closed
  week with gaps is labelled **"נסגר עם חוסרים"**, never "הושלם".
- Conversation documented: `held` (method, 1–600 minutes, what worked, what was
  difficult, agreed goal, medical yes/no; optional note) or `not_held` (mandatory
  reason). `not_held` completes documentation but is **not** a conducted call
  (`call_completed=false`; compliance unchanged).
- **"הושלם"** = finalized + still valid + all expected days reported + conversation held.
- Editing after finalization updates the same records. If a rule breaks again the
  week shows "נדרשת סגירה מחדש"; otherwise "עודכן אחרי הסגירה". Re-finalizing
  increments the revision and appends an event.

Separate metrics: reporting completeness (finalized), reported-day coverage
(`X/7 ימים דווחו`, cohort %), conversation compliance (held / expected).
Day colours: green = steps + screenshot, amber = steps without screenshot, gray =
not reported (never red). Icons and text accompany every colour.

## Screenshots are optional for closing (migration `20261214000100`)

`finalize_weekly_report` no longer checks screenshots; a week closes with any
coverage (0/7 … 7/7) and no administrator approval is needed. All other rules
above are unchanged. The app requires the capability flag
`optional_screenshots: 1` before it calls finalization.

Three separate dimensions in `src/lib/weekly/model.ts`:

| Dimension               | Field                                                | Shown as                                      |
| ----------------------- | ---------------------------------------------------- | --------------------------------------------- |
| Reporting completeness  | `reported` / `expected`                              | `X/7 ימים דווחו`; "הושלם" vs "נסגר עם חוסרים" |
| Screenshot completeness | `screenshots` {reported, present, missing, approved} | amber days, `חסרים N צילומים` flag            |
| Weekly submission       | `submission` open / closed / reclose_required        | close panel, "נדרשת סגירה מחדש"               |

- Before closing, the panel shows a non-blocking warning with the count and
  days of missing screenshots.
- After closing, missing screenshots stay amber on the day level, in the
  header flag, coach cards and the admin table/summary ("חסרים צילומים"), and
  keep the week in "דורש טיפול" until uploaded or approved.
- Screenshots can be uploaded after closing by the trainee (own days) or the
  assigned coach; `set_daily_evidence` never checked finalization. The week is
  not reopened; the warning updates and the week shows "עודכן אחרי הסגירה".
- The administrator approval of `missing_screenshot` alerts is unchanged.
- "הושלם" now means every expected day reported and the call held; it no
  longer depends on screenshots (approved or missing).
- Rollback: `supabase/rollback/20261214000100_optional_weekly_screenshots_rollback.sql`
  (function-only; closed weeks are kept and the previous app shows weeks with
  open missing screenshots as "נדרשת סגירה מחדש").

## Alerts and authorization

Alerts are derived from the single conversation row per trainee/week, so repeated
saves cannot duplicate them: red "כאב או בעיה רפואית" and amber "שיחה לא התקיימה"
(with reason). `get_weekly_alerts` is admin-only. Conversation fields are readable
only by the assigned coach and admins (existing RLS); trainees and unrelated
coaches cannot read them. Admins read everything and keep only the existing
evidence-verification write; they cannot edit days, conversations or finalize.
Trainees can edit their own days and upload evidence; they can read their own
finalization state but not its event log. No table write grants were added for
finalizations.

## UI foundation

Tokens in `src/styles/globals.css` (background `#f7f9fc`, primary `#2563eb`,
text `#182437`, success `#16856a`, amber `#d97706` for marks only, borders
`#e7eaf0`; all text pairs AA). Heebo is self-hosted via `next/font`. Shared
components: `ui/card, badge, stat, page-header, empty-state, choice-group`,
`weekly/day-strip, week-nav`. Redesigned: app shell/navigation, coach dashboard
(3 summary cards, compact trainee cards with 7-day strip and one next action;
previous statistics in "פרטים נוספים"), weekly page (all roles), admin overview
and weekly table (filters, coach breakdown, attention panel; previous detailed
overview kept in a collapsed section).

## Verification (local only)

```powershell
npm test                                   # 113 unit/render tests
$env:TEST_PSQL_PATH='C:\Program Files\PostgreSQL\17\bin\psql.exe'
npm run test:release:db                    # 17 migrations, 12 SQL/RLS suites, preservation, races, rollback rehearsal
npm run test:daily:compatibility
npx eslint src tests --max-warnings=0; npm run typecheck; npm run build
npm run test:daily:isolated                # existing shared-daily E2E (21 checks, Edge)
npm run test:weekly:isolated               # weekly workflow E2E (14 checks, Edge, 320–1440px)
```

Boundary: real PostgreSQL RLS and the real Next.js build in headless Edge; Auth and
Storage HTTP are simulated by the local gateway. Managed Supabase (Auth, PostgREST,
Storage limits/signing), real phone galleries (HEIC conversion, large photos) and
production data were **not** exercised.

## Release plan (requires explicit authorization — not executed)

1. Rehearse on managed staging: apply `20261020000100` after the 16 released
   migrations; run the weekly E2E against it with synthetic users; verify Storage
   upload of real phone screenshots.
2. Production: backup → verify 16-migration baseline → apply the migration
   (single transaction) → check `reporting_capabilities()` returns
   `weekly_workflow: 1` → deploy the app. Migration first; the new app fails closed
   (data-load error) without it, the deployed app keeps working with it.
3. Smoke checks with existing accounts only.

## Rollback

- App only: redeploy the previous deployment; the schema is compatible with it.
- Database: `supabase/rollback/20261020000100_weekly_report_workflow_rollback.sql`
  restores the released write rules (evidence required, capability without the
  weekly flag) and revokes the new RPCs. It deletes nothing — drafts, conversation
  fields, finalizations, revisions and Storage objects remain. Rehearsed locally.

## Known limitations

- One screenshot per day (existing `daily_steps.screenshot_path` model).
- An upload whose attach fails leaves a private unreferenced object (no delete
  policy by design); retries reuse the same object name.
- Alerts have no acknowledge/resolve workflow; they are visible for 8 weeks.
- Images larger than 3MB or in unsupported formats are re-encoded to JPEG in the
  browser; HEIC relies on the phone's picker converting it.
- `npm run lint` (repo-wide) still reports two pre-existing warnings in
  `scripts/recovery/*` operator scripts, which were intentionally not modified.
