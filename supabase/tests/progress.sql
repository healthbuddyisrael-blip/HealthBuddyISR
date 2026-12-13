-- Weekly progress + admin weekly KPIs. Disposable local database; all fixtures roll back.
begin;
create function pg_temp.assert_true(value boolean,label text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception 'FAILED: %',label; end if; end $$;
create function pg_temp.expect_error(query text,expected text) returns void language plpgsql as $$
begin
  begin execute query; exception when others then
    if sqlstate=expected then return; end if;
    raise exception 'Expected %, got %: %',expected,sqlstate,sqlerrm;
  end;
  raise exception 'Expected rejection: %',query;
end $$;
create or replace function public.business_date(p_timestamp timestamptz default statement_timestamp()) returns date
language sql stable security invoker set search_path='' as $$
 select (coalesce(case when p_timestamp=statement_timestamp() then nullif(current_setting('test.business_timestamp',true),'')::timestamptz end,p_timestamp) at time zone 'Asia/Jerusalem')::date
$$;
-- The exact weekly rows a caller can read for T1, as one comparable value.
create function pg_temp.t1_weeks() returns jsonb language sql as $$
  select coalesce(jsonb_agg(to_jsonb(w) order by week_start),'[]'::jsonb) from public.weekly_activity w
  where trainee_id='a1000000-0000-4000-8000-000000000004'
$$;
grant execute on function pg_temp.t1_weeks() to authenticated;

select set_config('test.business_timestamp','2026-10-01T09:00:00Z',true);
insert into auth.users(id,email,email_confirmed_at)
select ('a1000000-0000-4000-8000-00000000000'||n)::uuid,'progress-'||n||'@example.test',now() from generate_series(1,5) n;
insert into public.profiles(id,email,full_name,role,created_at) values
('a1000000-0000-4000-8000-000000000001','progress-1@example.test','progress-admin','admin','2026-10-01T09:00:00Z'),
('a1000000-0000-4000-8000-000000000002','progress-2@example.test','progress-coach-one','coach','2026-10-01T09:00:00Z'),
('a1000000-0000-4000-8000-000000000003','progress-3@example.test','progress-coach-two','coach','2026-10-01T09:00:00Z'),
('a1000000-0000-4000-8000-000000000004','progress-4@example.test','progress-trainee-one','trainee','2026-10-01T09:00:00Z'),
('a1000000-0000-4000-8000-000000000005','progress-5@example.test','progress-trainee-two','trainee','2026-10-01T09:00:00Z');
insert into public.coach_trainees(coach_id,trainee_id,created_at) values
('a1000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000004','2026-10-01T09:00:00Z'),
('a1000000-0000-4000-8000-000000000003','a1000000-0000-4000-8000-000000000005','2026-10-01T09:00:00Z');
insert into public.step_targets(trainee_id,created_by,effective_from,target_steps) values
('a1000000-0000-4000-8000-000000000004','a1000000-0000-4000-8000-000000000002','2026-10-01',8000),
('a1000000-0000-4000-8000-000000000005','a1000000-0000-4000-8000-000000000003','2026-10-01',10000);
set constraints all immediate;

-- "Today" is Wednesday 2026-10-21. Week 2026-09-27 has no reports.
select set_config('test.business_timestamp','2026-10-21T09:00:00Z',true);
insert into public.daily_steps(trainee_id,date,steps,strength_workout_completed,cardio_workout_completed)
select 'a1000000-0000-4000-8000-000000000004',d::date,5000,extract(dow from d)=1,extract(dow from d) in (2,4)
from generate_series('2026-10-04'::date,'2026-10-10'::date,interval '1 day') d;
insert into public.daily_steps(trainee_id,date,steps,strength_workout_completed,cardio_workout_completed) values
('a1000000-0000-4000-8000-000000000004','2026-10-11',0,false,false),
('a1000000-0000-4000-8000-000000000004','2026-10-12',8000,true,false),
('a1000000-0000-4000-8000-000000000004','2026-10-13',9000,null,null),
('a1000000-0000-4000-8000-000000000004','2026-10-14',4000,false,true),
('a1000000-0000-4000-8000-000000000004','2026-10-15',6000,false,false),
('a1000000-0000-4000-8000-000000000004','2026-10-19',7000,true,false),
('a1000000-0000-4000-8000-000000000005','2026-10-11',10000,true,true),
('a1000000-0000-4000-8000-000000000005','2026-10-12',5000,false,false);

-- Baseline through the existing authorized workflow (assigned student companion).
set local role authenticated;
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000002',true);
select public.create_activity_baseline('a1000000-0000-4000-8000-000000000004','2026-10-04','2026-12-31',4300,1,2);
reset role;
delete from public.pilot_participants where trainee_id='a1000000-0000-4000-8000-000000000004'; -- legacy (non-enrolled) fixture: undo 20261213000100 auto-enrollment
select pg_temp.assert_true((select steps_source='manual' and baseline_average_daily_steps=4300 from public.activity_baselines where trainee_id='a1000000-0000-4000-8000-000000000004'),'baseline stored as supplied, not inferred');

-- Weekly values: missing week absent, explicit zero kept, unknown flags not false.
select pg_temp.assert_true((select count(*)=3 from public.weekly_activity where trainee_id='a1000000-0000-4000-8000-000000000004'),'three reported weeks; the unreported week has no row');
select pg_temp.assert_true((select step_days=5 and average_daily_steps=5400 and strength_days=4 and strength_sessions=1 and cardio_sessions=1
  from public.weekly_activity where trainee_id='a1000000-0000-4000-8000-000000000004' and week_start='2026-10-11'),'partial week: recorded-day mean incl. zero; one unknown workout day');
select pg_temp.assert_true((select step_days=7 and strength_days=7 and strength_sessions=1 and cardio_sessions=2
  from public.weekly_activity where trainee_id='a1000000-0000-4000-8000-000000000004' and week_start='2026-10-04'),'complete week counts each true flag once');
select pg_temp.assert_true((select step_days=1 from public.weekly_activity where trainee_id='a1000000-0000-4000-8000-000000000004' and week_start='2026-10-18'),'current week grouped by activity date');

-- Same rows for every authorized role; nothing for others.
create temporary table progress_seen(role text,weeks jsonb,baseline_rows bigint) on commit drop;
grant all on progress_seen to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000004',true);
insert into progress_seen select 'trainee',pg_temp.t1_weeks(),(select count(*) from public.activity_baselines);
select pg_temp.assert_true((select count(*)=0 from public.weekly_activity where trainee_id<>'a1000000-0000-4000-8000-000000000004'),'trainee sees only own weeks');
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000002',true);
insert into progress_seen select 'coach',pg_temp.t1_weeks(),(select count(*) from public.activity_baselines where trainee_id='a1000000-0000-4000-8000-000000000004');
select pg_temp.assert_true((select count(*)=0 from public.weekly_activity where trainee_id='a1000000-0000-4000-8000-000000000005'),'student companion cannot read an unassigned trainee');
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000001',true);
insert into progress_seen select 'admin',pg_temp.t1_weeks(),(select count(*) from public.activity_baselines where trainee_id='a1000000-0000-4000-8000-000000000004');
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000003',true);
insert into progress_seen select 'other_coach',pg_temp.t1_weeks(),(select count(*) from public.activity_baselines where trainee_id='a1000000-0000-4000-8000-000000000004');
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000005',true);
insert into progress_seen select 'other_trainee',pg_temp.t1_weeks(),(select count(*) from public.activity_baselines where trainee_id='a1000000-0000-4000-8000-000000000004');
reset role;
select pg_temp.assert_true((select count(distinct weeks)=1 and min(baseline_rows)=1 and jsonb_array_length(min(weeks::text)::jsonb)=3
  from progress_seen where role in ('trainee','coach','admin')),'trainee, assigned student companion and admin read identical weekly values and the baseline');
select pg_temp.assert_true((select bool_and(weeks='[]'::jsonb and baseline_rows=0) from progress_seen where role in ('other_coach','other_trainee')),'unassigned student companion and other trainee read nothing');

-- Retrospective entry and edits go to the activity week, through the existing RPC.
set local role authenticated;
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000004',true);
select public.save_daily_activity('2026-10-16',6000,true,false);
select public.save_daily_activity('2026-10-13',9000,true,false);
reset role;
select pg_temp.assert_true((select step_days=6 and average_daily_steps=5500 and strength_days=6 and strength_sessions=3
  from public.weekly_activity where trainee_id='a1000000-0000-4000-8000-000000000004' and week_start='2026-10-11'),'retrospective/edited days update their own week');
select pg_temp.assert_true((select step_days=1 and average_daily_steps=7000 from public.weekly_activity where trainee_id='a1000000-0000-4000-8000-000000000004' and week_start='2026-10-18'),'the week of entry is unchanged');
select pg_temp.assert_true((select baseline_average_daily_steps=4300 from public.activity_baselines where trainee_id='a1000000-0000-4000-8000-000000000004'),'later reports never alter the baseline');

-- Admin weekly KPIs.
set local role authenticated;
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000001',true);
select pg_temp.assert_true((select r->>'week_end'='2026-10-17' and r->>'window_end'='2026-10-17' and (r->>'complete')::boolean
  from public.get_admin_week_analytics('2026-10-11') r),'completed week bounds');
-- T1 week 10-11: 6 reports (incl. zero) out of 7 expected; target 8000 reached on 10-12 and 10-13.
select pg_temp.assert_true((select c->>'trainee_count'='1' and c->>'active_trainee_count'='1' and c->>'reported_days'='6' and c->>'expected_days'='7'
  and c->>'eligible_reported_days'='6' and c->>'target_reached_days'='2'
  and round((c->>'target_attainment_rate')::numeric,4)=round(200/6.0,4)
  and (c->>'average_completion')::numeric=(0+100+112.5+50+75+75)/6.0
  from jsonb_array_elements(public.get_admin_week_analytics('2026-10-11','progress-coach-one')->'coaches') c),'weekly coach KPIs use activity dates and documented denominators');
select pg_temp.assert_true((select c->>'reported_days'='2' and c->>'target_reached_days'='1' and (c->>'average_completion')::numeric=75
  from jsonb_array_elements(public.get_admin_week_analytics('2026-10-11','progress-coach-two')->'coaches') c),'second coach isolated');
-- A week with no reports: inactive, rates over expected days, no invented attainment.
select pg_temp.assert_true((select c->>'active_trainee_count'='0' and c->>'reported_days'='0' and c->>'expected_days'='7'
  and (c->>'reporting_rate')::numeric=0 and c->'target_attainment_rate'='null'::jsonb and c->'average_completion'='null'::jsonb
  from jsonb_array_elements(public.get_admin_week_analytics('2026-10-04','progress-coach-two')->'coaches') c),'missing reports are not zero activity');
-- Before assignment/targets: no expected days, null rates (division by zero handled).
select pg_temp.assert_true((select c->>'expected_days'='0' and c->'reporting_rate'='null'::jsonb
  from jsonb_array_elements(public.get_admin_week_analytics('2026-09-20','progress-coach-one')->'coaches') c),'pre-program week has no denominator');
-- Current week: incomplete, measured through today (Sun–Wed = 4 expected days).
select pg_temp.assert_true((select r->>'window_end'='2026-10-21' and not (r->>'complete')::boolean
  and (select c->>'expected_days'='4' and c->>'reported_days'='1' from jsonb_array_elements(r->'coaches') c)
  from public.get_admin_week_analytics('2026-10-18','progress-coach-one') r),'current week is partial through today');
-- Old history is available (not limited to 30 days).
select pg_temp.assert_true((select r->>'week_start'='2025-01-05' from public.get_admin_week_analytics('2025-01-05') r),'older weeks allowed');
select pg_temp.assert_true((select (r->'summary'->>'trainee_count')::bigint=(select count(*) from public.profiles where role='trainee')
  and (r->'summary'->>'coach_count')::bigint=(select count(*) from public.profiles where role='coach') from public.get_admin_week_analytics('2025-01-05') r),'trainee/student companion counts are current totals');
select pg_temp.expect_error($q$select public.get_admin_week_analytics('2026-10-25')$q$,'22023');
select pg_temp.expect_error($q$select public.get_admin_week_analytics('2026-10-12')$q$,'22023');
select pg_temp.expect_error($q$select public.get_admin_week_analytics(null)$q$,'22023');
select pg_temp.expect_error($q$select public.get_admin_week_analytics('2026-10-11','',0)$q$,'22023');
-- The rolling 7/30-day RPCs keep their exact results (shared window definition).
select pg_temp.assert_true((select jsonb_agg(to_jsonb(m) order by trainee_id) from private.admin_trainee_metrics(7) m)
  =(select jsonb_agg(to_jsonb(m) order by trainee_id) from private.admin_trainee_metrics_window(public.business_date()-6,public.business_date()) m),'7-day RPC equals its window');
select pg_temp.assert_true((select (c->>'reported_days')::int=3 and (c->>'expected_days')::int=7
  from jsonb_array_elements(public.get_admin_coach_analytics(7,'progress-coach-one')->'coaches') c),'rolling 7-day coach metrics unchanged (10-15..10-21)');
select pg_temp.expect_error($q$select * from private.admin_trainee_metrics_window('2026-10-11','2026-10-30')$q$,'22023');
select pg_temp.expect_error($q$select * from private.admin_trainee_metrics_window('2026-10-17','2026-10-11')$q$,'22023');
-- Only admins.
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000002',true);
select pg_temp.expect_error($q$select public.get_admin_week_analytics('2026-10-11')$q$,'42501');
select pg_temp.expect_error($q$select * from private.admin_trainee_metrics_window('2026-10-11','2026-10-17')$q$,'42501');
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000004',true);
select pg_temp.expect_error($q$select public.get_admin_week_analytics('2026-10-11')$q$,'42501');
reset role;
select pg_temp.assert_true(not has_function_privilege('anon','public.get_admin_week_analytics(date,text,integer)','execute')
  and not has_function_privilege('service_role','public.get_admin_week_analytics(date,text,integer)','execute'),'no anonymous/service execution');
select pg_temp.assert_true((select prosecdef=false from pg_proc where oid='public.get_admin_week_analytics(date,text,integer)'::regprocedure)
  and (select prosecdef=false from pg_proc where oid='private.admin_trainee_metrics_window(date,date,uuid,uuid)'::regprocedure),'security invoker');
rollback;
\echo 'Weekly progress, role isolation, retrospective edits and admin weekly KPI assertions passed.'
