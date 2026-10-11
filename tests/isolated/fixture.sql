-- Disposable localhost only; never execute on hosted Supabase.
begin;
insert into auth.users(id,email,email_confirmed_at) select ('f1000000-0000-4000-8000-00000000000'||n)::uuid,'isolated-'||n||'@example.test',now() from generate_series(1,6)n;
insert into public.profiles(id,email,full_name,role) select id,email,'Isolated '||right(id::text,1),case right(id::text,1) when '1' then 'admin' when '2' then 'coach' when '3' then 'coach' else 'trainee' end::public.user_role from auth.users where id::text like 'f1000000%';
insert into public.coach_trainees(coach_id,trainee_id) values('f1000000-0000-4000-8000-000000000002','f1000000-0000-4000-8000-000000000004'),('f1000000-0000-4000-8000-000000000002','f1000000-0000-4000-8000-000000000005'),('f1000000-0000-4000-8000-000000000003','f1000000-0000-4000-8000-000000000006');
insert into public.step_targets(trainee_id,created_by,effective_from,target_steps) select trainee_id,coach_id,public.business_date(),8000 from public.coach_trainees where trainee_id::text like 'f1000000%';
insert into public.pilot_participants(trainee_id,starts_on,created_by) select trainee_id,public.coaching_week_start(public.business_date())-14,'f1000000-0000-4000-8000-000000000001' from public.coach_trainees where trainee_id::text like 'f1000000%';
commit;
