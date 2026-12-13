begin;

-- Stops automatic enrollment on baseline save. Enrollments created by the
-- trigger or the backfill are KEPT: removing them would hide reports,
-- screenshots and reviews already written for those trainees.
drop trigger if exists activity_baseline_enroll on public.activity_baselines;
drop function if exists private.enroll_after_baseline();

commit;
