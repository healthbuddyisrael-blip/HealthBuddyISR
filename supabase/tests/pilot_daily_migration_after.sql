-- Local harness only. Compare full legacy rows, including relationships and timestamps.
begin;
do $$ declare s record; v jsonb;
begin
  for s in select * from public.local_daily_migration_snapshot loop
    if s.name='storage.objects' then
      select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) into v from storage.objects t;
    elsif s.name='daily_steps' then
      select coalesce(jsonb_agg(to_jsonb(t)-array['screenshot_path','revision','expected_revision','created_by','created_by_role','updated_by','updated_by_role','created_by_name','updated_by_name'] order by (to_jsonb(t)-array['screenshot_path','revision','expected_revision','created_by','created_by_role','updated_by','updated_by_role','created_by_name','updated_by_name'])::text),'[]'::jsonb) into v from public.daily_steps t;
    else
      execute format('select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]''::jsonb) from public.%I t',s.name) into v;
    end if;
    if v is distinct from s.rows then raise exception 'Migration changed historical data in %',s.name; end if;
  end loop;
  if exists(select 1 from public.daily_report_revisions) or exists(select 1 from public.daily_evidence_reviews) then
    raise exception 'Migration fabricated daily reports'; end if;
  if (select manual_week_cutover from public.daily_reporting_config)<=public.business_date() then
    raise exception 'Rollout must be future dated'; end if;
end $$;
drop table public.local_daily_migration_snapshot;
-- Remove only the above local-only fixture, after preservation was asserted.
delete from public.pilot_weekly_reports where trainee_id='b9000000-0000-4000-8000-000000000004';
delete from storage.objects where name like 'b9000000-0000-4000-8000-000000000004/%';
delete from public.pilot_participants where trainee_id='b9000000-0000-4000-8000-000000000004';
delete from public.profiles where id='b9000000-0000-4000-8000-000000000004';
delete from public.profiles where id in ('b9000000-0000-4000-8000-000000000001','b9000000-0000-4000-8000-000000000002');
delete from auth.users where id::text like 'b9000000%';
commit;
\echo 'Historical rows, enrollments, assignments, call records and screenshots unchanged; no fabricated daily reports.'
