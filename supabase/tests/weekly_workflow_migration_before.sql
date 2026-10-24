-- Local release harness only: populate shared-daily era rows before the weekly
-- workflow migration, then snapshot them for an exact before/after comparison.
begin;
insert into auth.users(id,email,email_confirmed_at) values
('b8000000-0000-4000-8000-000000000001','weekly-migration-admin@example.test',now()),
('b8000000-0000-4000-8000-000000000002','weekly-migration-coach@example.test',now()),
('b8000000-0000-4000-8000-000000000004','weekly-migration-participant@example.test',now());
insert into public.profiles(id,email,full_name,role)
select id,email,email,case right(id::text,1) when '1' then 'admin' when '2' then 'coach' else 'trainee' end::public.user_role
from auth.users where id::text like 'b8000000%';
insert into public.coach_trainees(coach_id,trainee_id) values('b8000000-0000-4000-8000-000000000002','b8000000-0000-4000-8000-000000000004');
insert into public.step_targets(trainee_id,created_by,effective_from,target_steps)
values('b8000000-0000-4000-8000-000000000004','b8000000-0000-4000-8000-000000000002',public.business_date(),7000);
insert into public.pilot_participants(trainee_id,starts_on,created_by)
values('b8000000-0000-4000-8000-000000000004',public.coaching_week_start(public.business_date())-14,'b8000000-0000-4000-8000-000000000001');
-- A legacy untracked row (revision 0, unknown author, no evidence).
insert into public.daily_steps(trainee_id,date,steps)
values('b8000000-0000-4000-8000-000000000004',public.coaching_week_start(public.business_date())-14,1111);
-- Legacy-format completed call and a legacy draft.
insert into public.weekly_coaching_checkins(trainee_id,coach_id,week_start,call_completed,call_date,general_status,difficulties,agreements,next_week_goal)
values('b8000000-0000-4000-8000-000000000004','b8000000-0000-4000-8000-000000000002',public.coaching_week_start(public.business_date())-14,
  true,public.coaching_week_start(public.business_date())-14,'Good','Time','Walk','8000'),
  ('b8000000-0000-4000-8000-000000000004','b8000000-0000-4000-8000-000000000002',public.coaching_week_start(public.business_date())-7,
  false,null,'','','','');
insert into storage.objects(bucket_id,name) values
('trainee-daily-evidence','b8000000-0000-4000-8000-000000000004/'||(public.coaching_week_start(public.business_date())-13)||'/b8000000-0000-4000-8000-0000000000a1.png'),
('trainee-daily-evidence','b8000000-0000-4000-8000-000000000004/'||(public.coaching_week_start(public.business_date())-14)||'/b8000000-0000-4000-8000-0000000000a2.png');
-- Tracked shared reports created through the released RPC as the assigned coach.
set local role authenticated;
select set_config('request.jwt.claim.sub','b8000000-0000-4000-8000-000000000002',true);
select public.save_daily_report('b8000000-0000-4000-8000-000000000004',public.coaching_week_start(public.business_date())-13,5000,true,false,
  'b8000000-0000-4000-8000-000000000004/'||(public.coaching_week_start(public.business_date())-13)||'/b8000000-0000-4000-8000-0000000000a1.png',null);
select public.save_daily_report('b8000000-0000-4000-8000-000000000004',public.coaching_week_start(public.business_date())-14,1200,false,false,
  'b8000000-0000-4000-8000-000000000004/'||(public.coaching_week_start(public.business_date())-14)||'/b8000000-0000-4000-8000-0000000000a2.png',0);
select set_config('request.jwt.claim.sub','b8000000-0000-4000-8000-000000000001',true);
select public.review_daily_evidence((select id from public.daily_steps where trainee_id='b8000000-0000-4000-8000-000000000004'
  and date=public.coaching_week_start(public.business_date())-13),1,'verified','');
reset role;
create table public.local_weekly_migration_snapshot(name text primary key,rows jsonb);
revoke all on public.local_weekly_migration_snapshot from public,anon,authenticated,service_role;
do $$ declare t text; v jsonb;
begin
  foreach t in array array['profiles','coach_trainees','daily_steps','daily_report_revisions','daily_evidence_reviews','step_targets',
    'activity_baselines','weekly_coaching_checkins','pilot_participants','pilot_weekly_reports'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]''::jsonb) from public.%I t',t) into v;
    insert into public.local_weekly_migration_snapshot values(t,v);
  end loop;
  insert into public.local_weekly_migration_snapshot select 'storage.objects',coalesce(jsonb_agg(to_jsonb(o) order by to_jsonb(o)::text),'[]'::jsonb) from storage.objects o;
end $$;
commit;
