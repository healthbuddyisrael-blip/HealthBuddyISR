-- Rollback for 20261022000100_admin_weekly_detail.sql (function-only).
-- Redeploy the previous application first; it never calls these functions.
begin;
drop function public.get_admin_coach_week_detail(uuid,date,integer,text);
drop function public.get_admin_trainee_week_analytics(uuid,uuid,date);
commit;
