-- Disposable local database only; all fixtures roll back.
-- 20261213000100: saving the mandatory baseline enrolls the trainee for exactly
-- program_start .. program_end; explicit admin enrollments are kept. The
-- Sunday-Saturday week only navigates and aggregates.
-- Regression for a companion who saw no daily-report option for a new trainee.
begin;
create function pg_temp.assert_true(v boolean,label text) returns void language plpgsql as $$begin if v is distinct from true then raise exception 'FAILED: %',label;end if;end$$;
create function pg_temp.expect_error(q text,expected text) returns void language plpgsql as $$begin begin execute q;exception when others then if sqlstate=expected then return;end if;raise exception 'Expected %, got %: % (%)',expected,sqlstate,sqlerrm,q;end;raise exception 'Expected rejection %: %',expected,q;end$$;
-- Sunday 2026-12-13.
create or replace function public.business_date(p_timestamp timestamptz default statement_timestamp()) returns date language sql stable security invoker set search_path='' as $$select date '2026-12-13'$$;
-- 1 admin · 2 companion (trainees 3,4,7,8,9,a,b) · 6 other companion (trainee 5)
insert into auth.users(id,email,email_confirmed_at) select ('f1000000-0000-4000-8000-00000000000'||n)::uuid,'enroll-'||n||'@example.test',now() from unnest(array['1','2','3','4','5','6','7','8','9','a','b']) n;
insert into public.profiles(id,email,full_name,role) select id,email,'User '||right(id::text,1),case right(id::text,1) when '1' then 'admin' when '2' then 'coach' when '6' then 'coach' else 'trainee' end::public.user_role from auth.users where id::text like 'f1000000%';
insert into public.coach_trainees(coach_id,trainee_id) select 'f1000000-0000-4000-8000-000000000002',id from public.profiles where id::text like 'f1000000%' and role='trainee' and right(id::text,1)<>'5';
insert into public.coach_trainees(coach_id,trainee_id) values('f1000000-0000-4000-8000-000000000006','f1000000-0000-4000-8000-000000000005');
insert into public.step_targets(trainee_id,created_by,effective_from,target_steps) select trainee_id,coach_id,public.business_date(),6000 from public.coach_trainees where trainee_id::text like 'f1000000%';
set constraints all immediate;
-- A legacy self-report before the programme (kept as history).
insert into public.daily_steps(trainee_id,date,steps,strength_workout_completed,cardio_workout_completed) values('f1000000-0000-4000-8000-000000000003','2026-12-02',12345,false,false);

select pg_temp.assert_true((select count(*)=0 from public.pilot_participants where trainee_id='f1000000-0000-4000-8000-000000000003'),'not enrolled before baseline');
-- Enrollment dates are calendar dates now (no Sunday-only rule).
select pg_temp.assert_true((select count(*)=0 from pg_constraint where conrelid='public.pilot_participants'::regclass and pg_get_constraintdef(oid) like '%dow%'),'no Sunday-only constraint');

-- Admin enrolled trainee 7 explicitly earlier (mid-week date); that choice must survive.
set local role authenticated;
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select public.set_pilot_enrollment('f1000000-0000-4000-8000-000000000007','2026-11-17',null);

-- MID-WEEK START (the reported case): programme Friday 2026-12-04.
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000002',true);
select pg_temp.expect_error($q$select public.save_daily_report('f1000000-0000-4000-8000-000000000003','2026-12-13',5000,false,false,null,null)$q$,'23514');
select public.create_activity_baseline('f1000000-0000-4000-8000-000000000003','2026-12-04','2027-03-04',4000,0,0);
select public.create_activity_baseline('f1000000-0000-4000-8000-000000000007','2026-12-06','2027-03-06',4000,0,0);
-- SUNDAY START, and DELAYED BASELINE (programme started four weeks ago, saved today).
select public.create_activity_baseline('f1000000-0000-4000-8000-000000000008','2026-12-06','2027-03-06',4000,0,0);
select public.create_activity_baseline('f1000000-0000-4000-8000-000000000009','2026-11-16','2027-02-16',4000,0,0);
reset role;
select pg_temp.assert_true((select starts_on='2026-12-04' and ends_on='2027-03-04' and created_by='f1000000-0000-4000-8000-000000000002'
  from public.pilot_participants where trainee_id='f1000000-0000-4000-8000-000000000003'),'enrolled for exactly the programme, attributed to companion');
select pg_temp.assert_true((select starts_on='2026-11-17' and ends_on is null and created_by='f1000000-0000-4000-8000-000000000001'
  from public.pilot_participants where trainee_id='f1000000-0000-4000-8000-000000000007'),'explicit admin enrollment kept');
select pg_temp.assert_true((select starts_on='2026-11-16' from public.pilot_participants where trainee_id='f1000000-0000-4000-8000-000000000009'),'delayed baseline enrolls from the programme start, not the save date');
-- MID-WEEK END: programme ended Wednesday 2026-12-09, saved by an owner (no app author).
insert into public.activity_baselines(trainee_id,baseline_average_daily_steps,baseline_strength_sessions_per_week,baseline_cardio_sessions_per_week,baseline_period_start,baseline_period_end,program_start,program_end,steps_source)
 values('f1000000-0000-4000-8000-00000000000a',3000,0,0,'2026-10-25','2026-10-31','2026-11-01','2026-12-09','manual');
select pg_temp.assert_true((select starts_on='2026-11-01' and ends_on='2026-12-09' and created_by=(select id from public.profiles where role='admin' order by created_at,id limit 1)
  from public.pilot_participants where trainee_id='f1000000-0000-4000-8000-00000000000a'),'mid-week end enrolled to the programme end; owner baseline attributed to admin');
-- FUTURE START (a Wednesday ten days ahead).
insert into public.activity_baselines(trainee_id,baseline_average_daily_steps,baseline_strength_sessions_per_week,baseline_cardio_sessions_per_week,baseline_period_start,baseline_period_end,program_start,program_end,steps_source)
 values('f1000000-0000-4000-8000-000000000005',3000,0,0,'2026-12-16','2026-12-22','2026-12-23','2027-03-23','manual');
select pg_temp.assert_true((select starts_on='2026-12-23' from public.pilot_participants where trainee_id='f1000000-0000-4000-8000-000000000005'),'future programme start enrolls from its exact date');

-- Companion: current-day and retrospective reports inside the programme.
set local role authenticated;
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000002',true);
select public.save_daily_report('f1000000-0000-4000-8000-000000000003','2026-12-13',7100,true,false,null,null);
select public.save_daily_report('f1000000-0000-4000-8000-000000000003','2026-12-07',6200,false,true,null,null);
select public.save_daily_report('f1000000-0000-4000-8000-000000000003','2026-12-04',5000,false,false,null,null);
select public.save_daily_report('f1000000-0000-4000-8000-000000000009','2026-11-20',4800,false,false,null,null);
-- Screenshot: the companion uploads under Storage RLS, then attaches it.
insert into storage.objects(bucket_id,name) values('trainee-daily-evidence','f1000000-0000-4000-8000-000000000003/2026-12-07/f2000000-0000-4000-8000-000000000001.jpg');
select public.set_daily_evidence('f1000000-0000-4000-8000-000000000003','2026-12-07','f1000000-0000-4000-8000-000000000003/2026-12-07/f2000000-0000-4000-8000-000000000001.jpg',
  (select revision from public.daily_steps where trainee_id='f1000000-0000-4000-8000-000000000003' and date='2026-12-07'),false);
-- Retrospective report with its screenshot in one save.
insert into storage.objects(bucket_id,name) values('trainee-daily-evidence','f1000000-0000-4000-8000-000000000003/2026-12-05/f2000000-0000-4000-8000-000000000002.jpg');
select public.save_daily_report('f1000000-0000-4000-8000-000000000003','2026-12-05',8000,true,true,'f1000000-0000-4000-8000-000000000003/2026-12-05/f2000000-0000-4000-8000-000000000002.jpg',null);
-- Before the programme, after its end, in the future, and by other companions: refused.
select pg_temp.expect_error($q$select public.save_daily_report('f1000000-0000-4000-8000-000000000003','2026-12-03',1,false,false,null,null)$q$,'23514');
select pg_temp.expect_error($q$insert into storage.objects(bucket_id,name) values('trainee-daily-evidence','f1000000-0000-4000-8000-000000000003/2026-12-03/f2000000-0000-4000-8000-000000000004.jpg')$q$,'42501');
select pg_temp.expect_error($q$select public.save_daily_report('f1000000-0000-4000-8000-00000000000a','2026-12-10',1,false,false,null,null)$q$,'23514');
select public.save_daily_report('f1000000-0000-4000-8000-00000000000a','2026-12-09',3100,false,false,null,null);
select pg_temp.expect_error($q$select public.save_daily_report('f1000000-0000-4000-8000-000000000003','2026-12-14',1,false,false,null,null)$q$,'23514');
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000006',true);
select pg_temp.expect_error($q$select public.save_daily_report('f1000000-0000-4000-8000-000000000005','2026-12-13',1,false,false,null,null)$q$,'23514');
select pg_temp.expect_error($q$select public.save_daily_report('f1000000-0000-4000-8000-000000000003','2026-12-12',1,false,false,null,null)$q$,'42501');
select pg_temp.expect_error($q$insert into storage.objects(bucket_id,name) values('trainee-daily-evidence','f1000000-0000-4000-8000-000000000003/2026-12-08/f2000000-0000-4000-8000-000000000003.jpg')$q$,'42501');
-- The trainee no longer writes legacy self-reports inside the programme.
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000003',true);
select pg_temp.expect_error($q$insert into public.daily_steps(trainee_id,date,steps,strength_workout_completed,cardio_workout_completed) values('f1000000-0000-4000-8000-000000000003','2026-12-10',1,false,false)$q$,'42501');
-- History before the programme stays readable by the trainee.
select pg_temp.assert_true((select steps=12345 from public.daily_steps where trainee_id='f1000000-0000-4000-8000-000000000003' and date='2026-12-02'),'pre-programme history readable by trainee');
reset role;
select pg_temp.assert_true((select count(*)=4 and bool_and(created_by='f1000000-0000-4000-8000-000000000002' and created_by_role='coach')
  from public.daily_steps where trainee_id='f1000000-0000-4000-8000-000000000003' and date>='2026-12-04'),'companion attribution on every programme report');
select pg_temp.assert_true((select count(*)=2 from public.daily_steps where trainee_id='f1000000-0000-4000-8000-000000000003' and screenshot_path is not null),'screenshots attached');

-- Obligations: only programme days count (admin daily overview).
set local role authenticated;
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
create temporary table ov on commit drop as
 select w,t->>'trainee_id' as id,(t->>'expected')::int as expected,(t->>'completed')::int as completed,(t->>'reportedSteps')::int as steps,
   array(select jsonb_array_elements_text(t->'missingDates')) as missing
 from unnest(array[date '2026-11-15',date '2026-11-29',date '2026-12-06',date '2026-12-13']) w,
   jsonb_array_elements(public.get_trainee_daily_overview(w)->'participants') t;
-- Mid-week start: week 29.11 requires only Fri 04.12 and Sat 05.12; the 02.12 history is not counted.
select pg_temp.assert_true((select expected=2 and completed=2 and steps=13000 and missing='{}' from ov where w='2026-11-29' and id='f1000000-0000-4000-8000-000000000003'),'mid-week start: two required days, history excluded');
select pg_temp.assert_true((select expected=7 and completed=1 and cardinality(missing)=6 from ov where w='2026-12-06' and id='f1000000-0000-4000-8000-000000000003'),'full week after start');
-- Sunday start: the whole week; delayed baseline: from Monday 16.11 (6 days), backfillable.
select pg_temp.assert_true((select expected=7 from ov where w='2026-12-06' and id='f1000000-0000-4000-8000-000000000008'),'Sunday start: seven required days');
select pg_temp.assert_true((select expected=6 and completed=1 from ov where w='2026-11-15' and id='f1000000-0000-4000-8000-000000000009'),'delayed baseline: required from programme start, backfillable');
-- Mid-week end: week 06.12 requires only Sun–Wed; nothing after its end week.
select pg_temp.assert_true((select expected=4 and completed=1 and missing=array['2026-12-06','2026-12-07','2026-12-08'] from ov where w='2026-12-06' and id='f1000000-0000-4000-8000-00000000000a'),'mid-week end: four required days');
select pg_temp.assert_true((select count(*)=0 from ov where w='2026-12-13' and id='f1000000-0000-4000-8000-00000000000a'),'no obligations after the programme end');
-- Future start: no row (no obligations) before its week.
select pg_temp.assert_true((select count(*)=0 from ov where id='f1000000-0000-4000-8000-000000000005'),'future start: no premature obligations');
-- Weekly statuses: exact programme dates; the day list carries the report and its screenshot.
select pg_temp.assert_true((select count(*)=1 from jsonb_array_elements(public.get_weekly_report_statuses('2026-12-06')->'trainees') s, jsonb_array_elements(s->'days') d
  where s->>'trainee_id'='f1000000-0000-4000-8000-000000000003' and s->>'starts_on'='2026-12-04' and d->>'date'='2026-12-07' and (d->>'steps')::int=6200 and (d->>'evidence')::boolean),'weekly statuses carry exact programme dates and the daily report');
-- Admin coaching overview: the missing-day window stops at the programme end (06.12–09.12, one reported → 3 missing).
select pg_temp.assert_true((select (t->>'missing_report_days')::int=3 from jsonb_array_elements(public.get_weekly_coaching_overview('2026-12-06')->'trainees') t
  where t->>'trainee_id'='f1000000-0000-4000-8000-00000000000a'),'coaching overview ignores days after programme end');
select pg_temp.assert_true((select (t->>'missing_report_days')::int=0 from jsonb_array_elements(public.get_weekly_coaching_overview('2026-11-29')->'trainees') t
  where t->>'trainee_id'='f1000000-0000-4000-8000-000000000003'),'coaching overview ignores days before programme start');
-- Admin may set exact (non-Sunday) dates; narrowing past a reported day is refused.
select public.set_pilot_enrollment('f1000000-0000-4000-8000-000000000008','2026-12-08','2027-03-06');
select pg_temp.expect_error($q$select public.set_pilot_enrollment('f1000000-0000-4000-8000-000000000003','2026-12-06',null)$q$,'23514');
reset role;
select pg_temp.assert_true((select starts_on='2026-12-08' from public.pilot_participants where trainee_id='f1000000-0000-4000-8000-000000000008'),'admin exact-date enrollment');
-- No baseline: still gated, still not enrolled.
select pg_temp.assert_true((select count(*)=0 from public.pilot_participants where trainee_id='f1000000-0000-4000-8000-000000000004'),'no baseline, no enrollment');
rollback;
\echo 'Baseline auto-enrollment assertions passed.'
