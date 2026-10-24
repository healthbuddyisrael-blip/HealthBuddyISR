-- Local rollback rehearsal: create weekly-workflow data, then the rollback runs.
begin;
insert into auth.users(id,email,email_confirmed_at) select ('d6000000-0000-4000-8000-00000000000'||n)::uuid,'rollback-'||n||'@example.test',now() from generate_series(1,4)n;
insert into public.profiles(id,email,full_name,role) select id,email,'R '||right(id::text,1),case right(id::text,1) when '1' then 'admin' when '2' then 'coach' else 'trainee' end::public.user_role from auth.users where id::text like 'd6000000%';
insert into public.coach_trainees(coach_id,trainee_id) values('d6000000-0000-4000-8000-000000000002','d6000000-0000-4000-8000-000000000004');
insert into public.step_targets(trainee_id,created_by,effective_from,target_steps) values('d6000000-0000-4000-8000-000000000004','d6000000-0000-4000-8000-000000000002',public.business_date(),8000);
insert into public.pilot_participants(trainee_id,starts_on,created_by) values('d6000000-0000-4000-8000-000000000004',public.coaching_week_start(public.business_date())-14,'d6000000-0000-4000-8000-000000000001');
set local role authenticated;
select set_config('request.jwt.claim.sub','d6000000-0000-4000-8000-000000000002',true);
select public.save_daily_report('d6000000-0000-4000-8000-000000000004',public.business_date(),4321,true,false,null,null);
select public.save_weekly_conversation('d6000000-0000-4000-8000-000000000004',public.coaching_week_start(public.business_date())-7,'not_held',null,null,null,null,null,null,null,'','Away',null);
select public.finalize_weekly_report('d6000000-0000-4000-8000-000000000004',public.coaching_week_start(public.business_date())-7,
  array(select (public.coaching_week_start(public.business_date())-7+n) from generate_series(0,6)n),null);
commit;
