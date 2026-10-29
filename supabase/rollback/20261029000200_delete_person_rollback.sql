-- Rollback for 20261029000200_delete_person.sql (function-only). Deleted
-- people are not restored. Redeploy the previous application first.
begin;
drop function public.delete_person(uuid);
create or replace function public.reporting_capabilities() returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object('version',schema_version,'manual_week_cutover',manual_week_cutover,'weekly_workflow',1,'alert_lifecycle',1,
  'alert_coverage',1,'day_check',1,'evidence_review_required',evidence_review_required) from public.daily_reporting_config
$$;
notify pgrst, 'reload schema';
commit;
