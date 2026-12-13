-- Disposable local database only. STAGING upgrade path: the database already
-- ran the unreleased Sunday-based draft of 20261213000100 (98c79da) and has an
-- enrollment that draft created; then the final 20261213000100 runs.
begin;
create function pg_temp.assert_true(v boolean,label text) returns void language plpgsql as $$begin if v is distinct from true then raise exception 'FAILED: %',label;end if;end$$;
-- The draft's row is preserved exactly (never silently rewritten).
select pg_temp.assert_true((select starts_on=public.coaching_week_start(public.business_date()-4) and ends_on is null
  from public.pilot_participants where trainee_id='e3000000-0000-4000-8000-000000000003'),'draft-created enrollment preserved');
select pg_temp.assert_true((select count(*)=0 from pg_constraint where conrelid='public.pilot_participants'::regclass and pg_get_constraintdef(oid) like '%dow%'),'Sunday-only constraint removed on upgrade');
select pg_temp.assert_true((select count(*)=1 from pg_trigger where tgname='activity_baseline_enroll' and not tgisinternal),'single trigger after upgrade');
-- A baseline saved after the upgrade is enrolled for its exact programme dates.
insert into public.activity_baselines(trainee_id,baseline_average_daily_steps,baseline_strength_sessions_per_week,baseline_cardio_sessions_per_week,baseline_period_start,baseline_period_end,program_start,program_end,steps_source)
 values('e3000000-0000-4000-8000-000000000004',3000,0,0,public.business_date()-10,public.business_date()-4,public.business_date()-3,public.business_date()+60,'manual');
select pg_temp.assert_true((select starts_on=public.business_date()-3 and ends_on=public.business_date()+60
  from public.pilot_participants where trainee_id='e3000000-0000-4000-8000-000000000004'),'post-upgrade baseline enrolled for exact dates');
rollback;
\echo 'Staging upgrade-path assertions passed.'
