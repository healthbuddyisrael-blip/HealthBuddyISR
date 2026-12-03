-- Disposable local database only; all fixtures roll back.
-- 20261203000100: a manual baseline may be saved before the programme starts;
-- a historical baseline still needs its seven days to have ended.
begin;
create function pg_temp.assert_true(v boolean,label text) returns void language plpgsql as $$begin if v is distinct from true then raise exception 'FAILED: %',label;end if;end$$;
create function pg_temp.expect_error(q text,expected text) returns void language plpgsql as $$begin begin execute q;exception when others then if sqlstate=expected then return;end if;raise exception 'Expected %, got %: % (%)',expected,sqlstate,sqlerrm,q;end;raise exception 'Expected rejection %: %',expected,q;end$$;
-- Thursday 2026-12-03.
create or replace function public.business_date(p_timestamp timestamptz default statement_timestamp()) returns date language sql stable security invoker set search_path='' as $$select date '2026-12-03'$$;
-- 1 admin · 2 companion (trainees 3, 4) · 6 other companion (trainee 5)
insert into auth.users(id,email,email_confirmed_at) select ('f1000000-0000-4000-8000-00000000000'||n)::uuid,'future-'||n||'@example.test',now() from generate_series(1,6)n;
insert into public.profiles(id,email,full_name,role) select id,email,'User '||right(id::text,1),case right(id::text,1) when '1' then 'admin' when '2' then 'coach' when '6' then 'coach' else 'trainee' end::public.user_role from auth.users where id::text like 'f1000000%';
insert into public.coach_trainees(coach_id,trainee_id) values
 ('f1000000-0000-4000-8000-000000000002','f1000000-0000-4000-8000-000000000003'),
 ('f1000000-0000-4000-8000-000000000002','f1000000-0000-4000-8000-000000000004'),
 ('f1000000-0000-4000-8000-000000000006','f1000000-0000-4000-8000-000000000005');
insert into public.step_targets(trainee_id,created_by,effective_from,target_steps) select trainee_id,coach_id,public.business_date(),6000 from public.coach_trainees where trainee_id::text like 'f1000000%';
set constraints all immediate;
set local role authenticated;

-- Companion saves a manual baseline for a programme starting in three days.
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000002',true);
select public.create_activity_baseline('f1000000-0000-4000-8000-000000000003','2026-12-06','2027-03-07',4023,0,0);
select pg_temp.assert_true((select steps_source='manual' and baseline_average_daily_steps=4023 and baseline_period_start='2026-11-29' and baseline_period_end='2026-12-05' and created_by_role='coach'
  from public.activity_baselines where trainee_id='f1000000-0000-4000-8000-000000000003'),'future-start manual baseline stored with its week');
-- Progress before the programme starts is empty, not an error.
select pg_temp.assert_true((select (p->>'completed')::boolean=false and (p->'current'->>'step_days')::int=0
  from public.get_activity_progress('f1000000-0000-4000-8000-000000000003') p),'progress before start is empty');
-- The 14-day minimum, freezing and authorization still apply.
select pg_temp.expect_error($q$select public.create_activity_baseline('f1000000-0000-4000-8000-000000000004','2026-12-20','2027-01-01',4000,0,0)$q$,'23514');
select pg_temp.expect_error($q$select public.create_activity_baseline('f1000000-0000-4000-8000-000000000003','2026-12-06','2027-03-07',1,0,0)$q$,'23505');
select pg_temp.expect_error($q$select public.create_activity_baseline('f1000000-0000-4000-8000-000000000005','2026-12-06','2027-03-07',1,0,0)$q$,'42501');
select pg_temp.expect_error($q$update public.activity_baselines set baseline_average_daily_steps=1 where trainee_id='f1000000-0000-4000-8000-000000000003'$q$,'42501');

-- A historical baseline still needs its week to have ended (direct insert, owner role).
reset role;
select pg_temp.expect_error($q$insert into public.activity_baselines(trainee_id,baseline_average_daily_steps,baseline_strength_sessions_per_week,baseline_cardio_sessions_per_week,baseline_period_start,baseline_period_end,program_start,program_end,steps_source) values('f1000000-0000-4000-8000-000000000004',1,0,0,'2026-11-29','2026-12-05','2026-12-06','2027-03-07','historical')$q$,'23514');
select pg_temp.assert_true((select count(*)=0 from public.activity_baselines where trainee_id='f1000000-0000-4000-8000-000000000004'),'nothing stored for refused baselines');

-- Admin may also save a future-start baseline.
set local role authenticated;
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select public.create_activity_baseline('f1000000-0000-4000-8000-000000000004','2027-01-03','2027-04-04',0,1,2);
select pg_temp.assert_true((select steps_source='manual' and created_by_role='admin' from public.activity_baselines where trainee_id='f1000000-0000-4000-8000-000000000004'),'admin future-start baseline');
rollback;
\echo 'Future-start baseline assertions passed.'
