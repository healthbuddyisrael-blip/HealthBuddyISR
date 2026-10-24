-- Local harness only. Every pre-existing row must be byte-identical after the
-- weekly workflow migration; only the new check-in columns are added.
begin;
do $$ declare s record; v jsonb;
  added text[]:=array['conversation_status','conversation_method','duration_minutes','what_worked','medical_issue','additional_note','not_held_reason','revision'];
begin
  for s in select * from public.local_weekly_migration_snapshot loop
    if s.name='storage.objects' then
      select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) into v from storage.objects t;
    elsif s.name='weekly_coaching_checkins' then
      select coalesce(jsonb_agg(to_jsonb(t)-added order by (to_jsonb(t)-added)::text),'[]'::jsonb) into v from public.weekly_coaching_checkins t;
    else
      execute format('select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]''::jsonb) from public.%I t',s.name) into v;
    end if;
    if v is distinct from s.rows then raise exception 'Migration changed historical data in %',s.name; end if;
  end loop;
  if exists(select 1 from public.weekly_coaching_checkins where conversation_status is not null or medical_issue is not null or revision<>1) then
    raise exception 'Migration fabricated conversation documentation'; end if;
  if exists(select 1 from public.weekly_report_finalizations) or exists(select 1 from public.weekly_report_finalization_events) then
    raise exception 'Migration fabricated finalizations'; end if;
  if (select (public.reporting_capabilities()->>'version')::int)<>3 or (select (public.reporting_capabilities()->>'weekly_workflow')::int)<>1 then
    raise exception 'Capability contract changed unexpectedly'; end if;
end $$;
drop table public.local_weekly_migration_snapshot;
-- Remove only the above local-only fixture, after preservation was asserted.
-- Audit tables are append-only by design; fixture cleanup runs as the owner.
delete from public.daily_evidence_reviews where report_id in(select id from public.daily_steps where trainee_id='b8000000-0000-4000-8000-000000000004');
delete from public.daily_report_revisions where trainee_id='b8000000-0000-4000-8000-000000000004';
delete from public.daily_steps where trainee_id='b8000000-0000-4000-8000-000000000004';
delete from public.weekly_coaching_checkins where trainee_id='b8000000-0000-4000-8000-000000000004';
delete from storage.objects where name like 'b8000000-0000-4000-8000-000000000004/%';
delete from public.step_targets where trainee_id='b8000000-0000-4000-8000-000000000004';
delete from public.pilot_participants where trainee_id='b8000000-0000-4000-8000-000000000004';
delete from public.coach_trainees where trainee_id='b8000000-0000-4000-8000-000000000004';
delete from public.profiles where id::text like 'b8000000%';
delete from auth.users where id::text like 'b8000000%';
commit;
\echo 'Shared daily rows, revisions, reviews, calls, enrollments and evidence unchanged; nothing fabricated.'
