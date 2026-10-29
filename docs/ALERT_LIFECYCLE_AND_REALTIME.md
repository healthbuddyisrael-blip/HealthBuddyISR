# Alert lifecycle, coach-call alignment and real-time sync

> **Update (20261026000100, staging-verified 2026-10-25, NOT applied to
> production):** universal alert resolution and optional screenshot
> verification. See "Alert coverage and optional verification" below.

**Status (October 25, 2026): verified locally and on managed staging. NOT applied
to production.** Migrations `20261025000100_alert_lifecycle.sql` and
`20261025000200_realtime_change_signals.sql`; staging deployment
`dpl_FFRx9gEbftxGXSfCAkxDeeuHdPCp`.

## Root causes

1. **Coach call shown as missing to the admin (Adam → Batya).** The weekly
   workflow (`20261020000100`) stores the conversation about reporting week W on
   the check-in of **W+7**. Other read paths still read the check-in of **W**
   (`get_trainee_daily_overview`) or of the call's calendar week
   (`weekly_coaching_compliance` → `/admin/coaching`, the admin home "מצב שיחות
   שבועיות" card, prior-overdue attention). Read-only production metadata
   (2026-10-25) showed exactly this: a legacy call on 10-17 (check-in 10-11) was
   displayed as reporting week 10-04's conversation, so week 10-11 showed "ממתין
   לשיחה". The structured conversation for week 10-18 (saved 10-25, stored on
   10-25) was missing in the detailed overview and in `/admin/coaching` for 10-18.
   This was not a cache, RLS or timezone problem: refreshing could not fix it.
2. **Missing steps/screenshots kept alerting.** Alerts were derived from data on
   every load. No persisted admin decision existed, so nothing could suppress
   them.
3. **No cross-session updates.** Pages refreshed only after the user's own save
   (`router.refresh()` + `revalidatePath`). Other open sessions never re-read.

## Coach-call alignment (one mapping everywhere)

`private.checkin_reporting_week(status, week_start, call_date)` decides which
reporting week a check-in documents:

- structured rows (`conversation_status` set) document `week_start − 7`;
- legacy rows document the Israeli week of their call (or their own week for
  drafts). This is the rule compliance already used, so legacy-only data gives
  identical results.

The view `reporting_week_conversations` picks one documenting record per
trainee and week (structured first). The weekly report, statuses, finalization,
alerts, compliance view, `/admin/coaching` and the detailed daily overview all
use it. For pilot weeks a missing call is overdue only after its conversation
week (`call_due = W+13`). The admin home card now shows the last reporting week.
A structured save never overwrites a completed legacy call. Instead it returns a
clear message, and an admin can approve the gap.

## Alert lifecycle

| State               | Meaning                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------ |
| `open`              | Condition holds; no resolution row                                                                           |
| `resolved_by_data`  | Condition no longer holds (derived; e.g. the screenshot or the call was recorded)                            |
| `resolved_by_admin` | A row exists in `alert_resolutions` for (trainee, alert_type, occurrence_date) and the condition still holds |

- **Alert types:** `missing_steps`, `missing_screenshot` (day), and
  `missing_conversation`, `medical_issue`, `conversation_not_held` (reporting-week
  Sunday).
- **Writes:** only `resolve_alerts(trainee, date, types[], reason)`. It is SECURITY
  DEFINER and admin-only, with no table write grants. It requires that the
  condition currently holds. It is idempotent and concurrency-safe (primary key
  plus an advisory lock; the first resolution wins and is returned on retry). It
  stores the admin, admin name, time, reason, and source record/revision.
- **Effect:** every alert path excludes resolved occurrences. That covers
  `get_weekly_alerts`, statuses (`resolutions`), JS `weeklyStatus`,
  `cohortSummary`, filters, finalization (an approved missing screenshot no longer
  blocks), and oversight attention (`approved_missing_days`, a resolved
  prior-overdue gap). Reloads and recalculation re-read the same row, so a
  resolved alert never reopens. Other dates and weeks are new occurrences and
  still alert.
- **Data stays missing:** nothing is written to `daily_steps`. Coverage (`X/7`)
  and averages use reported days only. A week with an approved gap is "נסגר עם
  חוסרים", never "הושלם". A resolved missing call is still not a completed call.
- **Visibility (RLS):** admins see everything. The assigned coach sees their own
  trainees. Trainees see approvals of their own missing days only.
- **UI:** "אישור חוסר צעדים וצילום" / "אישור חוסר צילום" on day rows (admin),
  conversation-alert actions on the weekly report, and "סימון כמטופל" in the
  alerts panel. Approved days show "חסר — אושר ע״י מנהל" with who, when and why.

## Real-time propagation

Broadcast was chosen over Postgres Changes. Authorization is one policy on
`realtime.messages`, no row data leaves the database, and no publication change
is needed.

1. An AFTER trigger on 9 reporting tables calls `private.broadcast_change()`. It
   sends `{table, op, trainee_id, date}` to the private topics `hb:admin`,
   `hb:coach:<assigned coach>` and `hb:trainee:<id>`. It is best-effort: a
   failure logs a warning and never blocks the write.
2. The `healthbuddy_change_signals_receive` policy lets each user join only their
   own topic. There is no insert policy, so clients cannot send.
3. `LiveRefresh` (mounted once per role layout) subscribes with the user's JWT
   and debounces `router.refresh()`. That is the same mechanism used after the
   user's own saves, so every count, status and alert is re-derived by the
   server. There are no full-page reloads.
4. Recovery: it refreshes after a re-subscribe, on `online`, and when a tab
   returns after ≥5 s hidden (or when a signal arrived while hidden). It polls
   every 60 s while the channel is down. While it is healthy, a visible page
   still re-reads when 120 s have passed since its last refresh (checked every
   60 s), so a lost broadcast leaves a focused page stale for at most ~3 min.
5. Open editors are no longer keyed by revision. They keep the user's input,
   save against the revision they started from (so the stale-edit check `PT409`
   still applies), and show a "changed elsewhere" notice.

## Verification

- `npm test`: 149 unit and render tests, including the new status, resolution
  and mapping tests.
- `npm run test:release:db`: 23 migrations, 15 SQL suites including
  `alert_lifecycle.sql`, concurrency tests, and the rollback rehearsal (both new
  rollbacks restore byte-identical functions).
- `npm run test:daily:compatibility`, `npx eslint src tests`, `npm run typecheck`,
  `npm run build`.
- `npm run test:weekly:isolated` (16), `test:daily:isolated`,
  `test:progress:isolated`: no regressions.
- Staging: `node tests/managed/alert-lifecycle-apply.mjs` (data fingerprint of 12
  tables unchanged) and `node tests/managed/alert-realtime-browser.mjs`. Three
  independent Edge sessions (admin, coach, trainee):
  - the coach's call appeared on the open admin dashboard in about 5 s;
  - the admin's approval appeared in the coach and trainee views in about 4 s;
  - nothing was fabricated, and the approval persisted across reloads and week
    changes;
  - an offline change was recovered after reconnect;
  - foreign Realtime topics were refused, and RLS denied unauthorized resolution
    and reads;
  - aggregate counts equalled the facts;
  - there were no console errors.

## Release (requires explicit authorization)

1. Encrypted backup (port 5432 must be reachable; disconnect the VPN).
2. Apply `20261025000100` and then `20261025000200` (each is one transaction),
   using the same procedure as `tests/managed/alert-lifecycle-apply.mjs`. Check
   that `reporting_capabilities()->>'alert_lifecycle' = '1'`.
3. Deploy the application. The new app fails closed (data-load error) without
   the migration. The old app keeps working with it.
4. Rollback: redeploy the previous app, then run the `20261025000200` and
   `20261025000100` rollbacks. Resolution rows are kept.

## Limitations

- Resolutions cannot be revoked in the UI. A mistaken approval needs a DB fix.
  Follow-up task (tracked separately, not part of the 2026-10-26 release):
  admin-only reopen of a resolved alert, audited, restoring the occurrence.
- Reporting week 10-04 for the production trainee (a draft only) will correctly
  show as an undocumented call until an admin approves the gap.
- A change that has already been delivered can still be overwritten by a
  conflicting edit only through the existing `PT409` path: the user sees the
  conflict message.

## Alert coverage and optional verification (20261026000100)

### Audit of admin alert sources

| Source (screen)                                          | Alert / highlight                      | Resolution (occurrence identity)                                                                  |
| -------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Weekly statuses (`/admin/pilot`, admin home, coach home) | day not reported                       | `missing_steps` (trainee, day)                                                                    |
| same                                                     | reported day without screenshot        | `missing_screenshot` (trainee, day)                                                               |
| same + `/admin/coaching`                                 | weekly conversation missing            | `missing_conversation` (trainee, reporting week)                                                  |
| same + alerts panel                                      | medical issue / call not held          | `medical_issue`, `conversation_not_held` (trainee, reporting week)                                |
| `/admin/coaching`                                        | earlier week's call overdue            | `missing_conversation` on that week (exposed as `prior_overdue_week`)                             |
| `/admin/coaching`                                        | coach asked for admin attention        | **new** `coach_attention` (trainee, reporting week of the flagged check-in; source = check-in id) |
| `/admin/coaching`                                        | ≥3 unreported days in the 7-day window | per day via `missing_steps` (link "טיפול לפי יום"); approved days no longer count                 |
| `/admin/coaching`                                        | no coach assigned                      | none needed: every trainee has exactly one coach at commit (20261001000200), so it cannot occur   |
| Day details / detailed data                              | "ממתין לאימות" screenshot review       | removed by the review policy (below), not an alert                                                |
| "Step decline", "missing physical activity"              | —                                      | no such alerts exist; step change and workout counts are neutral metrics and stay unchanged       |

Facts and alert state stay separate: `call_missing`, `call_overdue`,
`call_completed`, compliance %, coverage and the check-in flag itself never
change. The overview adds `call_resolved_by_admin`, `prior_overdue_week`,
`approved_missing_days` and `summary.calls_missing_open` (actionable count; the
card shows "4 (+2 אושרו)"). `needs_attention` (counter, ordering, filter)
excludes resolved occurrences. A later distinct occurrence (another day or
week, another flagged check-in) still alerts.

### Optional screenshot verification

`daily_reporting_config.evidence_review_required` (default **false**, exposed
by `reporting_capabilities()`). While false, an uploaded screenshot without a
review is `unreviewed` ("צילום הועלה · לא נבדק ידנית"), never `pending` and
never `verified`. Nothing auto-opens for review, counters read "צילומים שלא
נבדקו ידנית", and the save message no longer says "awaiting review". Admins can
still review through a collapsed "בדיקה ידנית של הצילום (לא חובה)" control.
Historical `daily_evidence_reviews` stay intact and are shown as recorded. A
missing screenshot is unrelated: it still raises `missing_screenshot`.
Re-enable with a reviewed DB change:
`update public.daily_reporting_config set evidence_review_required=true;`

### Verification

- Local: 151 unit/render tests; `test:release:db` (24 migrations, 16 SQL suites
  incl. `alert_coverage.sql`, 4 concurrency scenarios incl. five parallel admin
  resolutions of one occurrence → one audit row, rollback rehearsal);
  compatibility, lint, typecheck, build; isolated weekly/daily/progress E2E.
- Staging: `tests/managed/alert-coverage-apply.mjs` (13-table fingerprint
  unchanged), deployment `dpl_AiWVbTbo91nnjEWfiZPRkqoTQfwg`,
  `tests/managed/alert-coverage-browser.mjs`, `tests/managed/alert-evidence-browser.mjs`.

### Release / rollback

Apply `20261026000100` before deploying the app (the app fails closed without
`alert_coverage`). Rollback: redeploy the previous app, then run
`supabase/rollback/20261026000100_alert_coverage_optional_review_rollback.sql`.
It moves (never deletes) `coach_attention` resolutions to
`private.alert_resolutions_rolled_back` so the previous app keeps loading.

Released to production 2026-10-26: commit `ea0f6f3`, deployment
`dpl_4aW8GwGaGmEEaLXj6ShBR1HPT6GF`, 24 migrations.
