-- Disposable local database only. Runs AFTER the unreleased draft of
-- 20261213000100 (98c79da): a companion saves a baseline, the draft trigger
-- enrolls the trainee from the preceding Sunday.
begin;
insert into auth.users(id,email,email_confirmed_at) select ('e3000000-0000-4000-8000-00000000000'||n)::uuid,'upgrade-'||n||'@example.test',now() from generate_series(1,4)n;
insert into public.profiles(id,email,full_name,role) select id,email,'Upgrade '||right(id::text,1),case right(id::text,1) when '1' then 'admin' when '2' then 'coach' else 'trainee' end::public.user_role from auth.users where id::text like 'e3000000%';
insert into public.coach_trainees(coach_id,trainee_id) values('e3000000-0000-4000-8000-000000000002','e3000000-0000-4000-8000-000000000003'),('e3000000-0000-4000-8000-000000000002','e3000000-0000-4000-8000-000000000004');
insert into public.step_targets(trainee_id,created_by,effective_from,target_steps) select trainee_id,coach_id,public.business_date(),6000 from public.coach_trainees where trainee_id::text like 'e3000000%';
set constraints all immediate;
set local role authenticated;
select set_config('request.jwt.claim.sub','e3000000-0000-4000-8000-000000000002',true);
select public.create_activity_baseline('e3000000-0000-4000-8000-000000000003',public.business_date()-4,public.business_date()+60,3000,0,0);
commit;
