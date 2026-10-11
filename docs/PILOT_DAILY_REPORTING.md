# Pilot daily reporting release

The existing pilot entered one manual weekly average, workout counts, weekly
screenshot and call together. This release keeps those historical records and
uses daily coach entries for new reporting periods. Participants keep a read-only
pilot dashboard and have no daily submission obligation.

## Rollout and migration

Apply `supabase/migrations/20261011000200_pilot_daily_reporting.sql` after all
existing migrations, before deploying this application build. The migration is
transactional. It creates daily report/audit tables, a private evidence bucket,
restricted write RPC, RLS policies, and extends the existing weekly figures view.
It does not insert daily activity, change enrollments, delete screenshots or
rewrite historical reports.

`pilot_daily_rollout.starts_on` is the later of October 18, 2026 and the Sunday
following the migration's actual Jerusalem calendar date. Read the stored date
after migration; do not assume October 18 when deploying later. Required dates
begin at the later of enrollment and rollout, end at enrollment end, and exclude
future days. Earlier periods retain the existing weekly workflow. A database
trigger prevents new manual weekly activity records for daily-reporting weeks,
so the coach has no second weekly activity form. Enrollment edits cannot exclude
already reported daily dates.

## Coach and participant workflow

Open an assigned participant through `/coach/pilot` or the existing participant
detail route. The default summary covers the last completed Sunday–Saturday
period; October 11 displays October 4–10. A prominent current-week link opens
today's reporting week after rollout. Select any required past or present day,
enter steps and explicit Yes/No workout flags, attach Apple Health evidence, and
save. Completed and missing dates are labelled, with a next-missing-date control.
Corrections reuse the same participant/date record and check its revision to
reject stale saves and concurrent duplicate creation.

The actual reporting date, original submission timestamp and last update are
separate. Every saved revision records the responsible coach, values, evidence
path and timestamp. Replacements retain prior evidence for the audit trail.
Late means the original submission's Jerusalem calendar date is after the
reporting date; a later correction does not turn a timely original into a late
submission. Administrators can see later corrections in the audit history.

Weekly averages use the seven daily values when complete. Partial averages use
only available values and show the contributing count; missing values never
become zero. Strength and aerobic indicators aggregate independently. Summaries
and missing counts update on reload after every successful save. Comparison of
weekly averages is displayed only when both weeks have all seven daily values.

The existing `weekly_coaching_checkins` workflow is used for calls after rollout,
with general status, difficulties, agreements and next-week goal unchanged. Its
unique participant/week constraint prevents duplicate calls. Call completion is
independent of activity/evidence completeness. Historical pilot calls remain in
their original weekly records and can still be inspected there.

The existing call dialog's recent activity and shared progress windows also use
coach daily data after rollout. A security-invoker view selects a single source
for each date, retaining legacy activity for earlier and non-pilot dates. The
existing minimum seven-day coverage rule for workout frequency stays intact.

## Admin monitoring and evidence

`/admin/pilot` shows coach totals across the entire selected week, independently
of participant pagination. Click a coach to filter their assigned participants,
then open a participant to inspect daily values, submission/update timestamps,
coach attribution, current evidence and every retained correction.

Completeness shows completed/expected, missing dates and percentage. Timeliness
shows retroactive original submissions. Progress shows partial/full average,
workout indicators, the weekly step target, days attaining their date-specific
target and comparable weekly change. Engagement shows completed calls separately.
These indicators are not a coaching quality score.

`pilot-daily-evidence` is private. PNG/JPEG/WebP uploads are limited to 3MB; the
server checks size, MIME and byte signatures. Object paths contain the exact
participant and reporting date plus a unique filename. RPCs verify a real object
exists at that path. Coaches can access only currently assigned participants;
admins can inspect all daily evidence, including historical corrected images.
Participants cannot sign evidence URLs or access other participants' records.
Authorized views use 120-second signed URLs and provide a refresh control.
There is no public URL, automatic Apple Health integration or authenticity claim.

Uploaded objects whose save fails are eligible for cleanup. Objects referenced
by current reports or audit revisions cannot be deleted by application callers.
Do not remove audit evidence during operational cleanup. Managed Storage upload
and signed-URL behavior still require authenticated hosted verification.

## Validation and deployment status

Local verification covers today/past/future dates, seven retrospective entries,
corrections and retained evidence, stale/duplicate rejection, average and workout
aggregation, partial weeks, Jerusalem boundaries, late reporting, RLS isolation,
coach/admin metrics and existing weekly calls. Migration tests compare complete
legacy rows and Storage references before/after, including timestamps and
relationships, and reject any fabricated daily records.

Application tests: 102 passed. Database: 11 SQL/RLS suites, migration preservation
checks and 3 existing concurrency scenarios passed in a fresh local PostgreSQL
harness. Responsive checks use rendered SSR fixtures for protected views and
real public routes at 320, 375, 390, 430, 768, 1024 and 1440 pixels (105 checks); they do not
claim authenticated end-to-end reporting verification.

Lint, typecheck, production build, changed-file formatting and credential-pattern
scanning passed. Known production secret comparison was unavailable because
real production credentials were not configured in this session.

Production has not been modified or deployed by this release. The existing
Supabase CLI credential was unavailable, so live schema drift and production
fingerprints could not be checked. Before release, restore authorized management
access, compare the live schema/policies with the migration prerequisites, record
historical row and evidence fingerprints, apply the migration, verify those
fingerprints, then deploy the application. Confirm the stored rollout date and
announce it to coaches. Verify a real authorized coach upload/correction and an
admin's private evidence/audit access without creating fake production activity,
screenshots or enrollments. An existing authorized participant should remain
read-only and be unable to access another participant's data.
