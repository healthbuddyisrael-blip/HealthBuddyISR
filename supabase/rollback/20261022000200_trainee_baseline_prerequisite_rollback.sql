-- Rollback for 20261022000200_trainee_baseline_prerequisite.sql. Removes the
-- prerequisite and the creator stamp trigger. No baseline or report is deleted;
-- the audit columns (created_by, created_by_role) are KEPT with their values so
-- no audit history is lost (the previous application ignores them).
begin;
drop policy evidence_upload_requires_baseline on storage.objects;
drop trigger require_trainee_baseline on public.daily_steps;
drop trigger require_trainee_baseline on public.step_targets;
drop trigger require_trainee_baseline on public.weekly_coaching_checkins;
drop trigger require_trainee_baseline on public.weekly_report_finalizations;
drop trigger require_trainee_baseline on public.pilot_weekly_reports;
drop trigger require_trainee_baseline on public.daily_evidence_reviews;
drop trigger activity_baseline_stamp on public.activity_baselines;
drop function private.require_trainee_baseline();
drop function private.evidence_upload_allowed(text);
drop function private.baseline_write_allowed(uuid,text);
drop function private.trainee_baseline_ready(uuid);
drop function private.stamp_activity_baseline();
commit;
