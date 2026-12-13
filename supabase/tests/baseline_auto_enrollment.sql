-- Disposable local database only; all fixtures roll back.
-- 20261213000100: saving the mandatory baseline enrolls the trainee in daily
-- reporting (week of program_start); explicit admin enrollments are kept.
-- Regression for a companion who saw no daily-report option for a new trainee.
begin;
create function pg_temp.assert_true(v boolean,label text) returns void language plpgsql as $$begin if v is distinct from true then raise exception 'FAILED: %',label;end if;end$$;
create function pg_temp.expect_error(q text,expected text) returns void language plpgsql as $$begin begin execute q;exception when others then if sqlstate=expected then return;end if;raise exception 'Expected %, got %: % (%)',expected,sqlstate,sqlerrm,q;end;raise exception 'Expected rejection %: %',expected,q;end$$;
-- Sunday 2026-12-13.
create or replace function public.business_date(p_timestamp timestamptz default statement_timestamp()) returns date language sql stable security invoker set search_path='' as $$select date '2026-12-13'$$;
-- 1 admin · 2 companion (new trainees 3, 4; pre-enrolled trainee 7) · 6 other companion (trainee 5)
insert into auth.users(id,email,email_confirmed_at) select ('f1000000-0000-4000-8000-00000000000'||n)::uuid,'enroll-'||n||'@example.test',now() from generate_series(1,7)n;
insert into public.profiles(id,email,full_name,role) select id,email,'User '||right(id::text,1),case right(id::text,1) when '1' then 'admin' when '2' then 'coach' when '6' then 'coach' else 'trainee' end::public.user_role from auth.users where id::text like 'f1000000%';
insert into public.coach_trainees(coach_id,trainee_id) values
 ('f1000000-0000-4000-8000-000000000002','f1000000-0000-4000-8000-000000000003'),
 ('f1000000-0000-4000-8000-000000000002','f1000000-0000-4000-8000-000000000004'),
 ('f1000000-0000-4000-8000-000000000002','f1000000-0000-4000-8000-000000000007'),
 ('f1000000-0000-4000-8000-000000000006','f1000000-0000-4000-8000-000000000005');
insert into public.step_targets(trainee_id,created_by,effective_from,target_steps) select trainee_id,coach_id,public.business_date(),6000 from public.coach_trainees where trainee_id::text like 'f1000000%';
set constraints all immediate;

-- Before onboarding: a new trainee is not enrolled and cannot be reported for.
select pg_temp.assert_true((select count(*)=0 from public.pilot_participants where trainee_id='f1000000-0000-4000-8000-000000000003'),'not enrolled before baseline');

-- Admin enrolled trainee 7 explicitly earlier; that choice must survive.
set local role authenticated;
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select public.set_pilot_enrollment('f1000000-0000-4000-8000-000000000007','2026-11-15',null);

-- Companion saves the baseline (programme start Friday 2026-12-04, as for the
-- reported trainee). The trainee is enrolled from that week's Sunday.
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000002',true);
select pg_temp.expect_error($q$select public.save_daily_report('f1000000-0000-4000-8000-000000000003','2026-12-13',5000,false,false,null,null)$q$,'23514');
select public.create_activity_baseline('f1000000-0000-4000-8000-000000000003','2026-12-04','2027-03-04',4000,0,0);
select public.create_activity_baseline('f1000000-0000-4000-8000-000000000007','2026-12-06','2027-03-06',4000,0,0);
reset role;
select pg_temp.assert_true((select starts_on='2026-11-29' and ends_on is null and created_by='f1000000-0000-4000-8000-000000000002'
  from public.pilot_participants where trainee_id='f1000000-0000-4000-8000-000000000003'),'baseline enrolls from week of programme start, attributed to companion');
select pg_temp.assert_true((select starts_on='2026-11-15' and created_by='f1000000-0000-4000-8000-000000000001'
  from public.pilot_participants where trainee_id='f1000000-0000-4000-8000-000000000007'),'explicit admin enrollment kept');

-- Companion: current-day and retroactive reports; screenshot evidence.
set local role authenticated;
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000002',true);
select public.save_daily_report('f1000000-0000-4000-8000-000000000003','2026-12-13',7100,true,false,null,null);
select public.save_daily_report('f1000000-0000-4000-8000-000000000003','2026-12-07',6200,false,true,null,null);
select public.save_daily_report('f1000000-0000-4000-8000-000000000003','2026-12-01',5000,false,false,null,null);
-- Screenshot: the companion uploads under Storage RLS, then attaches it.
insert into storage.objects(bucket_id,name) values('trainee-daily-evidence','f1000000-0000-4000-8000-000000000003/2026-12-07/f2000000-0000-4000-8000-000000000001.jpg');
select public.set_daily_evidence('f1000000-0000-4000-8000-000000000003','2026-12-07','f1000000-0000-4000-8000-000000000003/2026-12-07/f2000000-0000-4000-8000-000000000001.jpg',
  (select revision from public.daily_steps where trainee_id='f1000000-0000-4000-8000-000000000003' and date='2026-12-07'),false);
-- Retroactive report with its screenshot in one save.
insert into storage.objects(bucket_id,name) values('trainee-daily-evidence','f1000000-0000-4000-8000-000000000003/2026-12-02/f2000000-0000-4000-8000-000000000002.jpg');
select public.save_daily_report('f1000000-0000-4000-8000-000000000003','2026-12-02',8000,true,true,'f1000000-0000-4000-8000-000000000003/2026-12-02/f2000000-0000-4000-8000-000000000002.jpg',null);
-- The other companion cannot upload evidence for this trainee.
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000006',true);
select pg_temp.expect_error($q$insert into storage.objects(bucket_id,name) values('trainee-daily-evidence','f1000000-0000-4000-8000-000000000003/2026-12-08/f2000000-0000-4000-8000-000000000003.jpg')$q$,'42501');
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000002',true);
-- Future dates, dates before enrollment and other companions stay refused.
select pg_temp.expect_error($q$select public.save_daily_report('f1000000-0000-4000-8000-000000000003','2026-12-14',1,false,false,null,null)$q$,'23514');
select pg_temp.expect_error($q$select public.save_daily_report('f1000000-0000-4000-8000-000000000003','2026-11-28',1,false,false,null,null)$q$,'23514');
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000006',true);
select pg_temp.expect_error($q$select public.save_daily_report('f1000000-0000-4000-8000-000000000003','2026-12-12',1,false,false,null,null)$q$,'42501');
-- The trainee no longer writes legacy self-reports in the enrolled period.
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000003',true);
select pg_temp.expect_error($q$insert into public.daily_steps(trainee_id,date,steps,strength_workout_completed,cardio_workout_completed) values('f1000000-0000-4000-8000-000000000003','2026-12-10',1,false,false)$q$,'42501');
reset role;
select pg_temp.assert_true((select count(*)=4 and bool_and(created_by='f1000000-0000-4000-8000-000000000002' and created_by_role='coach')
  from public.daily_steps where trainee_id='f1000000-0000-4000-8000-000000000003'),'companion attribution on every report');
select pg_temp.assert_true((select count(*)=2 from public.daily_steps where trainee_id='f1000000-0000-4000-8000-000000000003' and screenshot_path is not null and date in ('2026-12-07','2026-12-02')),'screenshots attached');

-- Weekly summary and admin visibility come from the daily reports.
set local role authenticated;
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select pg_temp.assert_true((select count(*)=1 from jsonb_array_elements(public.get_trainee_daily_overview('2026-12-06')->'participants') t
  where t->>'trainee_id'='f1000000-0000-4000-8000-000000000003'),'admin overview lists the new trainee');
select pg_temp.assert_true((select count(*)=1 from jsonb_array_elements(public.get_weekly_report_statuses('2026-12-06')->'trainees') s, jsonb_array_elements(s->'days') d
  where s->>'trainee_id'='f1000000-0000-4000-8000-000000000003' and d->>'date'='2026-12-07' and (d->>'steps')::int=6200 and (d->>'evidence')::boolean),'weekly summary built from the daily report and its screenshot');
reset role;

-- An owner-maintenance baseline (no app author) is attributed to the admin.
insert into public.activity_baselines(trainee_id,baseline_average_daily_steps,baseline_strength_sessions_per_week,baseline_cardio_sessions_per_week,baseline_period_start,baseline_period_end,program_start,program_end,steps_source)
 values('f1000000-0000-4000-8000-000000000005',3000,0,0,'2026-12-13','2026-12-19','2026-12-20','2027-03-20','manual');
select pg_temp.assert_true((select starts_on='2026-12-20' and created_by='f1000000-0000-4000-8000-000000000001'
  from public.pilot_participants where trainee_id='f1000000-0000-4000-8000-000000000005'),'future programme start enrolls from its own week');
-- Trainee 4 has no baseline: still gated, still not enrolled.
select pg_temp.assert_true((select count(*)=0 from public.pilot_participants where trainee_id='f1000000-0000-4000-8000-000000000004'),'no baseline, no enrollment');
rollback;
\echo 'Baseline auto-enrollment assertions passed.'
