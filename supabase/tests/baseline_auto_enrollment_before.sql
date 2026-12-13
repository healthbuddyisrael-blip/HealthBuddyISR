-- Disposable local database only. State before 20261213000100: trainees who
-- completed onboarding after the pilot launch but were never enrolled.
-- e2…01 admin · e2…02 companion · trainees: 03 companion baseline, 04 owner
-- baseline, 05 admin-enrolled, 06 programme ended, 07 no baseline.
begin;
insert into auth.users(id,email,email_confirmed_at) select ('e2000000-0000-4000-8000-00000000000'||n)::uuid,'backfill-'||n||'@example.test',now() from generate_series(1,7)n;
insert into public.profiles(id,email,full_name,role) select id,email,'Backfill '||right(id::text,1),case right(id::text,1) when '1' then 'admin' when '2' then 'coach' else 'trainee' end::public.user_role from auth.users where id::text like 'e2000000%';
insert into public.coach_trainees(coach_id,trainee_id) select 'e2000000-0000-4000-8000-000000000002',id from public.profiles where id::text like 'e2000000%' and role='trainee';
insert into public.step_targets(trainee_id,created_by,effective_from,target_steps) select trainee_id,coach_id,public.business_date(),6000 from public.coach_trainees where trainee_id::text like 'e2000000%';
insert into public.pilot_participants(trainee_id,starts_on,created_by) values('e2000000-0000-4000-8000-000000000005',public.coaching_week_start(public.business_date())-21,'e2000000-0000-4000-8000-000000000001');
-- Historical rows as the app stored them (author stamped by the trigger at the time).
set local session_replication_role = replica;
insert into public.activity_baselines(trainee_id,baseline_average_daily_steps,baseline_strength_sessions_per_week,baseline_cardio_sessions_per_week,baseline_period_start,baseline_period_end,program_start,program_end,steps_source,created_by,created_by_role)
select t.id,4000,0,0,s-7,s-1,s,e,'manual',a,r::public.user_role from (values
 ('e2000000-0000-4000-8000-000000000003'::uuid,public.business_date()-9,public.business_date()+80,'e2000000-0000-4000-8000-000000000002'::uuid,'coach'),
 ('e2000000-0000-4000-8000-000000000004'::uuid,public.business_date()+10,public.business_date()+100,null,null),
 ('e2000000-0000-4000-8000-000000000005'::uuid,public.business_date()-9,public.business_date()+80,'e2000000-0000-4000-8000-000000000002'::uuid,'coach'),
 ('e2000000-0000-4000-8000-000000000006'::uuid,public.business_date()-120,public.business_date()-1,'e2000000-0000-4000-8000-000000000002'::uuid,'coach')
) v(id,s,e,a,r) join public.profiles t on t.id=v.id;
commit;
