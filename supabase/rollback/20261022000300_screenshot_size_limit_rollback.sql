-- Rollback for 20261022000300_screenshot_size_limit.sql: restore the released
-- 3MB per-object limit. No object is touched.
begin;
update storage.buckets set file_size_limit = 3145728
where id in ('trainee-daily-evidence','pilot-step-evidence');
commit;
