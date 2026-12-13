-- Disposable local database only. Verifies the 20261213000100 backfill, then
-- removes its synthetic rows so later suites start from the same state.
begin;
create function pg_temp.assert_true(v boolean,label text) returns void language plpgsql as $$begin if v is distinct from true then raise exception 'FAILED: %',label;end if;end$$;
select pg_temp.assert_true((select starts_on=public.business_date()-9 and ends_on=public.business_date()+80 and created_by='e2000000-0000-4000-8000-000000000002'
  from public.pilot_participants where trainee_id='e2000000-0000-4000-8000-000000000003'),'backfill enrolls onboarded trainee, attributed to companion');
select pg_temp.assert_true((select starts_on=public.business_date()+10 and ends_on=public.business_date()+100 and created_by is not null
  from public.pilot_participants where trainee_id='e2000000-0000-4000-8000-000000000004'),'backfill for owner baseline uses an admin author');
select pg_temp.assert_true((select starts_on=public.coaching_week_start(public.business_date())-21 and created_by='e2000000-0000-4000-8000-000000000001'
  from public.pilot_participants where trainee_id='e2000000-0000-4000-8000-000000000005'),'existing enrollment untouched');
select pg_temp.assert_true((select count(*)=0 from public.pilot_participants where trainee_id in
  ('e2000000-0000-4000-8000-000000000006','e2000000-0000-4000-8000-000000000007')),'ended programme and missing baseline are not enrolled');
select pg_temp.assert_true((select count(*)=1 from pg_trigger where tgname='activity_baseline_enroll' and not tgisinternal),'trigger installed');
select pg_temp.assert_true((select count(*)=0 from pg_constraint where conrelid='public.pilot_participants'::regclass and pg_get_constraintdef(oid) like '%dow%'),'Sunday-only constraint removed');
set local session_replication_role = replica;
delete from public.pilot_participants where trainee_id::text like 'e2000000%';
delete from public.activity_baselines where trainee_id::text like 'e2000000%';
delete from public.step_targets where trainee_id::text like 'e2000000%';
delete from public.coach_trainees where trainee_id::text like 'e2000000%';
delete from public.profiles where id::text like 'e2000000%';
delete from auth.users where id::text like 'e2000000%';
commit;
\echo 'Baseline auto-enrollment backfill assertions passed.'
