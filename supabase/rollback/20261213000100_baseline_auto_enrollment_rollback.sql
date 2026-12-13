begin;

-- Stops automatic enrollment on baseline save. Enrollments created by the
-- trigger or the backfill are KEPT: removing them would hide reports,
-- screenshots and reviews already written for those trainees.
--
-- LIMITATIONS
-- * The Sunday-only check on pilot_participants.starts_on is NOT restored:
--   enrollments now carry exact programme dates and re-adding it would fail
--   (or force rewriting them). get_weekly_coaching_overview keeps its
--   programme-end bound (strictly fewer false missing days; data-neutral).
-- * This script does not undo the backfill or any trigger-created enrollment.
--   After it runs, new trainees are again NOT enrolled (the original defect
--   returns) until an admin enrolls them in /admin/pilot.
-- * Deleting an enrollment never deletes reports, but every report, screenshot
--   and review dated inside it disappears from the companion, trainee and
--   admin weekly views, and the trainee reverts to the legacy page.
-- * pilot_weekly_reports references pilot_participants (RESTRICT), and the
--   enrollment history guard blocks narrowing an enrollment past existing
--   daily report revisions: both refuse the unsafe change instead of hiding
--   data.
--
-- RECOVERY FOR AN INCORRECTLY CREATED ENROLLMENT (owner session, reviewed,
-- after a fresh verified backup; one trainee at a time):
-- 1. Identify automatic rows: created_by is the companion (or the earliest
--    admin for an owner-maintenance baseline) and created_at is the migration
--    time (backfill) or the baseline's created_at (trigger):
--      select m.*, b.created_at as baseline_at from public.pilot_participants m
--      join public.activity_baselines b using (trainee_id)
--      where m.created_at in (b.created_at, '<migration applied_at>');
-- 2. Wrong dates only: have an admin correct them with
--    set_pilot_enrollment(<trainee>, <programme start>, <programme end or null>)
--    (the /admin/pilot form; any calendar date). Never edit rows directly. It
--    refuses to exclude days that already have reports.
-- 3. Trainee must not be enrolled at all: delete ONLY if nothing was reported
--    inside the enrollment, otherwise stop and escalate:
--      delete from public.pilot_participants m where m.trainee_id = '<id>'
--        and not exists (select 1 from public.daily_steps d where d.trainee_id = m.trainee_id and d.date >= m.starts_on)
--        and not exists (select 1 from public.daily_report_revisions r where r.trainee_id = m.trainee_id)
--        and not exists (select 1 from public.pilot_weekly_reports w where w.trainee_id = m.trainee_id)
--        and not exists (select 1 from public.reporting_week_conversations c where c.trainee_id = m.trainee_id);
--    Expect exactly one row deleted; otherwise roll back.
drop trigger if exists activity_baseline_enroll on public.activity_baselines;
drop function if exists private.enroll_after_baseline();

commit;
