-- Disposable local database only; all fixtures roll back.
-- 20261022000200: a student companion ("coach") writes trainee programme data
-- only after the trainee's pre-program baseline exists. 20261022000100: admin
-- calendar-week detail functions.
begin;
create function pg_temp.assert_true(v boolean,label text) returns void language plpgsql as $$begin if v is distinct from true then raise exception 'FAILED: %',label;end if;end$$;
create function pg_temp.expect_error(q text,expected text) returns void language plpgsql as $$begin begin execute q;exception when others then if sqlstate=expected then return;end if;raise exception 'Expected %, got %: % (%)',expected,sqlstate,sqlerrm,q;end;raise exception 'Expected rejection %: %',expected,q;end$$;
-- Direct table writes are refused by the existing guard (42501) or the baseline trigger (PT428).
create function pg_temp.expect_refused(q text) returns void language plpgsql as $$begin begin execute q;exception when others then if sqlstate in ('42501','PT428') then return;end if;raise exception 'Expected refusal, got %: %',sqlstate,sqlerrm;end;raise exception 'Expected refusal: %',q;end$$;
-- Sunday 2026-10-25.
create or replace function public.business_date(p_timestamp timestamptz default statement_timestamp()) returns date language sql stable security invoker set search_path='' as $$select date '2026-10-25'$$;
-- 1 admin · 2 companion (trainees 4 = no baseline, 5 = baseline) · 3 other companion (trainee 6)
insert into auth.users(id,email,email_confirmed_at) select ('b8000000-0000-4000-8000-00000000000'||n)::uuid,'baseline-'||n||'@example.test',now() from generate_series(1,6)n;
insert into public.profiles(id,email,full_name,role) select id,email,'User '||right(id::text,1),case right(id::text,1) when '1' then 'admin' when '2' then 'coach' when '3' then 'coach' else 'trainee' end::public.user_role from auth.users where id::text like 'b8000000%';
insert into public.coach_trainees(coach_id,trainee_id) values
 ('b8000000-0000-4000-8000-000000000002','b8000000-0000-4000-8000-000000000004'),
 ('b8000000-0000-4000-8000-000000000002','b8000000-0000-4000-8000-000000000005'),
 ('b8000000-0000-4000-8000-000000000003','b8000000-0000-4000-8000-000000000006');
insert into public.step_targets(trainee_id,created_by,effective_from,target_steps) select trainee_id,coach_id,public.business_date(),6000 from public.coach_trainees where trainee_id::text like 'b8000000%';
insert into public.pilot_participants(trainee_id,starts_on,created_by) select ('b8000000-0000-4000-8000-00000000000'||n)::uuid,'2026-10-04','b8000000-0000-4000-8000-000000000001' from generate_series(4,6)n;
-- Legacy history for trainee 4, as already exists for one production participant.
insert into public.daily_steps(trainee_id,date,steps,strength_workout_completed,cardio_workout_completed)
select 'b8000000-0000-4000-8000-000000000004',d::date,5000,false,true from generate_series('2026-10-04'::date,'2026-10-06'::date,interval '1 day') d;
create temporary table before_rows as select * from public.daily_steps where trainee_id='b8000000-0000-4000-8000-000000000004';
grant select on before_rows to authenticated;
create function pg_temp.pilot(trainee text) returns jsonb language sql as $$
select jsonb_build_object('trainee_id',trainee,'week_start','2026-10-04','status','draft','average_daily_steps',5000,'strength_workouts',0,'aerobic_workouts',1,
  'screenshot_path',null,'call_completed',true,'call_date','2026-10-11','general_feeling','Good','difficulties','None','progress','x','agreements','y','next_week_goal','z','attention_required',false)
$$;
grant execute on function pg_temp.pilot(text) to authenticated;
set constraints all immediate;
set local role authenticated;

-- Companion 2 → trainee 5 gets a baseline (zero workouts are genuine values).
select set_config('request.jwt.claim.sub','b8000000-0000-4000-8000-000000000002',true);
select public.create_activity_baseline('b8000000-0000-4000-8000-000000000005','2026-10-04','2026-12-31',4300,0,1);
select pg_temp.assert_true((select baseline_strength_sessions_per_week=0 and baseline_cardio_sessions_per_week=1 and steps_source='manual' from public.activity_baselines where trainee_id='b8000000-0000-4000-8000-000000000005'),'zero is stored as a value, not missing');

-- Trainee 4 has no baseline: every companion write path is refused with PT428.
select pg_temp.expect_error($q$select public.save_daily_report('b8000000-0000-4000-8000-000000000004','2026-10-20',6000,true,false,null,null)$q$,'PT428');
select pg_temp.expect_error($q$select public.save_daily_report('b8000000-0000-4000-8000-000000000004','2026-10-12',6000,true,false,null,null)$q$,'PT428');
select pg_temp.expect_error($q$select public.save_daily_report('b8000000-0000-4000-8000-000000000004','2026-10-05',7000,true,true,null,(select revision from public.daily_steps where trainee_id='b8000000-0000-4000-8000-000000000004' and date='2026-10-05'))$q$,'PT428');
select pg_temp.expect_refused($q$insert into public.daily_steps(trainee_id,date,steps,strength_workout_completed,cardio_workout_completed) values('b8000000-0000-4000-8000-000000000004','2026-10-13',1,false,false)$q$);
select pg_temp.expect_refused($q$update public.daily_steps set steps=1 where trainee_id='b8000000-0000-4000-8000-000000000004'$q$);
select pg_temp.expect_error($q$insert into storage.objects(bucket_id,name) values('trainee-daily-evidence','b8000000-0000-4000-8000-000000000004/2026-10-05/c8000000-0000-4000-8000-000000000001.png')$q$,'42501');
select pg_temp.expect_error($q$select public.set_today_step_target('b8000000-0000-4000-8000-000000000004',9000)$q$,'PT428');
select pg_temp.expect_error($q$select public.save_weekly_conversation('b8000000-0000-4000-8000-000000000004','2026-10-18','not_held',null,null,null,null,null,null,null,'','unavailable',null)$q$,'PT428');
select pg_temp.expect_error($q$select public.save_weekly_checkin('b8000000-0000-4000-8000-000000000004','2026-10-18',true,'2026-10-19','ok','none','walk','8000',false,'')$q$,'PT428');
select pg_temp.expect_error($q$select public.save_pilot_weekly_report(pg_temp.pilot('b8000000-0000-4000-8000-000000000004'))$q$,'PT428');
-- Finalization checks its rules first (its conversation is itself blocked); the
-- trigger on weekly_report_finalizations is the backstop. Either way nothing is stored.
do $$ begin
  begin perform public.finalize_weekly_report('b8000000-0000-4000-8000-000000000004','2026-10-04','{2026-10-07,2026-10-08,2026-10-09,2026-10-10}',null);
  exception when others then return; end;
  raise exception 'FAILED: finalization accepted without baseline';
end $$;
select pg_temp.assert_true((select count(*)=0 from public.weekly_report_finalizations where trainee_id='b8000000-0000-4000-8000-000000000004'),'no finalization recorded');
-- Reads stay available.
select pg_temp.assert_true((select count(*)=3 from public.daily_steps where trainee_id='b8000000-0000-4000-8000-000000000004'),'companion still reads existing reports');
select pg_temp.assert_true((select count(*)=1 from public.weekly_activity where trainee_id='b8000000-0000-4000-8000-000000000004'),'companion still reads weekly activity');
-- The other assigned trainee (with a baseline) is unaffected.
select public.save_daily_report('b8000000-0000-4000-8000-000000000005','2026-10-20',4800,false,true,null,null);
select public.set_today_step_target('b8000000-0000-4000-8000-000000000005',7000);
insert into storage.objects(bucket_id,name) values('trainee-daily-evidence','b8000000-0000-4000-8000-000000000005/2026-10-20/c8000000-0000-4000-8000-000000000002.png');
select public.save_weekly_conversation('b8000000-0000-4000-8000-000000000005','2026-10-18','not_held',null,null,null,null,null,null,null,'','unavailable',null);
select pg_temp.assert_true((select count(*)=1 from public.daily_steps where trainee_id='b8000000-0000-4000-8000-000000000005'),'other trainee writes succeed');

-- The trainee and the admin are blocked too (global restriction), and the
-- trainee cannot create their own baseline.
select set_config('request.jwt.claim.sub','b8000000-0000-4000-8000-000000000004',true);
select pg_temp.expect_error($q$select public.save_daily_report('b8000000-0000-4000-8000-000000000004','2026-10-20',5200,false,true,null,null)$q$,'PT428');
select pg_temp.expect_refused($q$select public.save_daily_activity('2026-10-20',5200,false,true)$q$);
select pg_temp.expect_error($q$insert into storage.objects(bucket_id,name) values('trainee-daily-evidence','b8000000-0000-4000-8000-000000000004/2026-10-20/c8000000-0000-4000-8000-000000000003.png')$q$,'42501');
select pg_temp.expect_error($q$select public.save_daily_report('b8000000-0000-4000-8000-000000000004','2026-10-05',5100,false,true,null,(select revision from public.daily_steps where trainee_id='b8000000-0000-4000-8000-000000000004' and date='2026-10-05'))$q$,'PT428');
select pg_temp.expect_error($q$select public.create_activity_baseline('b8000000-0000-4000-8000-000000000004','2026-10-11','2026-12-31',4300,0,1)$q$,'42501');
select pg_temp.expect_error($q$insert into public.activity_baselines(trainee_id,baseline_average_daily_steps,baseline_strength_sessions_per_week,baseline_cardio_sessions_per_week,baseline_period_start,baseline_period_end,program_start,program_end,steps_source) values('b8000000-0000-4000-8000-000000000004',1,0,0,'2026-10-04','2026-10-10','2026-10-11','2026-12-31','manual')$q$,'42501');
select set_config('request.jwt.claim.sub','b8000000-0000-4000-8000-000000000001',true);
select pg_temp.expect_error($q$select public.review_daily_evidence((select id from public.daily_steps where trainee_id='b8000000-0000-4000-8000-000000000004' and date='2026-10-05'),(select revision from public.daily_steps where trainee_id='b8000000-0000-4000-8000-000000000004' and date='2026-10-05'),'verified','')$q$,'PT428');
select pg_temp.assert_true((select count(*)=0 from public.daily_evidence_reviews r join public.daily_steps d on d.id=r.report_id where d.trainee_id='b8000000-0000-4000-8000-000000000004'),'admin verification refused before baseline');
select set_config('request.jwt.claim.sub','b8000000-0000-4000-8000-000000000002',true);
select pg_temp.assert_true((select count(*)=3 from public.daily_steps where trainee_id='b8000000-0000-4000-8000-000000000004'),'refused writes added nothing');
select pg_temp.assert_true((select count(*)=0 from (select * from public.daily_steps where trainee_id='b8000000-0000-4000-8000-000000000004' except select * from before_rows) d),'existing reports preserved byte-for-byte');
-- Only the database stamps the author: no client column privilege.
select pg_temp.expect_error($q$insert into public.activity_baselines(trainee_id,baseline_average_daily_steps,baseline_strength_sessions_per_week,baseline_cardio_sessions_per_week,baseline_period_start,baseline_period_end,program_start,program_end,steps_source,created_by,created_by_role) values('b8000000-0000-4000-8000-000000000004',1,0,0,'2026-10-04','2026-10-10','2026-10-11','2026-12-31','manual','b8000000-0000-4000-8000-000000000001','admin')$q$,'42501');

-- Baseline validation: all three values required; negatives/out-of-range refused; unrelated companion refused.
select pg_temp.expect_error($q$select public.create_activity_baseline('b8000000-0000-4000-8000-000000000004','2026-10-11','2026-12-31',null,0,0)$q$,'23514');
select pg_temp.expect_error($q$select public.create_activity_baseline('b8000000-0000-4000-8000-000000000004','2026-10-11','2026-12-31',-1,0,0)$q$,'23514');
select pg_temp.expect_error($q$select public.create_activity_baseline('b8000000-0000-4000-8000-000000000004','2026-10-11','2026-12-31',4300,-1,0)$q$,'23514');
select pg_temp.expect_error($q$select public.create_activity_baseline('b8000000-0000-4000-8000-000000000004','2026-10-11','2026-12-31',4300,0,8)$q$,'23514');
select pg_temp.expect_error($q$select public.create_activity_baseline('b8000000-0000-4000-8000-000000000004','2026-10-11','2026-12-31',4300,null,0)$q$,'23502');
select set_config('request.jwt.claim.sub','b8000000-0000-4000-8000-000000000003',true);
select pg_temp.expect_error($q$select public.create_activity_baseline('b8000000-0000-4000-8000-000000000004','2026-10-11','2026-12-31',4300,0,1)$q$,'42501');
select pg_temp.assert_true((select count(*)=0 from public.activity_baselines where trainee_id='b8000000-0000-4000-8000-000000000004'),'no partial or rejected baseline stored');

-- Companion-created baseline unlocks the normal workflow for trainee 4.
select set_config('request.jwt.claim.sub','b8000000-0000-4000-8000-000000000002',true);
select public.create_activity_baseline('b8000000-0000-4000-8000-000000000004','2026-10-11','2026-12-31',4300,0,1);
select pg_temp.assert_true((select created_by='b8000000-0000-4000-8000-000000000002' and created_by_role='coach' and created_at is not null from public.activity_baselines where trainee_id='b8000000-0000-4000-8000-000000000004'),'companion author, role and time recorded');
select public.save_daily_report('b8000000-0000-4000-8000-000000000004','2026-10-21',6100,true,false,null,null);
select public.save_daily_report('b8000000-0000-4000-8000-000000000004','2026-10-12',5900,false,true,null,null);
select public.save_daily_report('b8000000-0000-4000-8000-000000000004','2026-10-20',5200,false,true,null,null);
select public.save_daily_report('b8000000-0000-4000-8000-000000000004','2026-10-20',5300,false,true,null,1);
insert into storage.objects(bucket_id,name) values('trainee-daily-evidence','b8000000-0000-4000-8000-000000000004/2026-10-21/c8000000-0000-4000-8000-000000000004.png');
select public.set_daily_evidence('b8000000-0000-4000-8000-000000000004','2026-10-21','b8000000-0000-4000-8000-000000000004/2026-10-21/c8000000-0000-4000-8000-000000000004.png',1);
select public.set_today_step_target('b8000000-0000-4000-8000-000000000004',9000);
select public.save_weekly_conversation('b8000000-0000-4000-8000-000000000004','2026-10-18','not_held',null,null,null,null,null,null,null,'','unavailable',null);
select public.save_pilot_weekly_report(pg_temp.pilot('b8000000-0000-4000-8000-000000000004'));
select set_config('request.jwt.claim.sub','b8000000-0000-4000-8000-000000000004',true);
select public.save_daily_report('b8000000-0000-4000-8000-000000000004','2026-10-22',4900,false,false,null,null);
select set_config('request.jwt.claim.sub','b8000000-0000-4000-8000-000000000001',true);
select public.review_daily_evidence((select id from public.daily_steps where trainee_id='b8000000-0000-4000-8000-000000000004' and date='2026-10-21'),2,'verified','');
select set_config('request.jwt.claim.sub','b8000000-0000-4000-8000-000000000002',true);
select pg_temp.assert_true((select count(*)=7 from public.daily_steps where trainee_id='b8000000-0000-4000-8000-000000000004'),'companion (new, retrospective, edited) and trainee reports saved');
select pg_temp.assert_true((select baseline_average_daily_steps=4300 and baseline_strength_sessions_per_week=0 and baseline_cardio_sessions_per_week=1 from public.activity_baselines where trainee_id='b8000000-0000-4000-8000-000000000004'),'baseline unchanged by later reports');
select pg_temp.assert_true((select step_days=3 from public.weekly_activity where trainee_id='b8000000-0000-4000-8000-000000000004' and week_start='2026-10-18'),'reports land in their activity week');
select pg_temp.expect_error($q$update public.activity_baselines set baseline_average_daily_steps=1 where trainee_id='b8000000-0000-4000-8000-000000000004'$q$,'42501');

-- Admin-created baseline (trainee 6, companion 3) unlocks it the same way.
select set_config('request.jwt.claim.sub','b8000000-0000-4000-8000-000000000003',true);
select pg_temp.expect_error($q$select public.set_today_step_target('b8000000-0000-4000-8000-000000000006',8000)$q$,'PT428');
select set_config('request.jwt.claim.sub','b8000000-0000-4000-8000-000000000006',true);
select pg_temp.expect_error($q$select public.save_daily_report('b8000000-0000-4000-8000-000000000006','2026-10-20',5000,false,false,null,null)$q$,'PT428');
select set_config('request.jwt.claim.sub','b8000000-0000-4000-8000-000000000001',true);
select public.create_activity_baseline('b8000000-0000-4000-8000-000000000006','2026-10-11','2026-12-31',0,0,0);
select pg_temp.assert_true((select created_by='b8000000-0000-4000-8000-000000000001' and created_by_role='admin' and baseline_average_daily_steps=0 from public.activity_baselines where trainee_id='b8000000-0000-4000-8000-000000000006'),'admin author/role recorded; all-zero baseline valid');
select set_config('request.jwt.claim.sub','b8000000-0000-4000-8000-000000000006',true);
select public.save_daily_report('b8000000-0000-4000-8000-000000000006','2026-10-20',5000,false,false,null,null);
select set_config('request.jwt.claim.sub','b8000000-0000-4000-8000-000000000003',true);
select public.set_today_step_target('b8000000-0000-4000-8000-000000000006',8000);
select pg_temp.assert_true((select count(*)=1 from public.daily_steps where trainee_id='b8000000-0000-4000-8000-000000000006'),'admin-created baseline unlocks trainee and companion');

-- Admin calendar-week detail (20261022000100), consistent with the overview.
select set_config('request.jwt.claim.sub','b8000000-0000-4000-8000-000000000001',true);
select pg_temp.assert_true((select r->>'week_start'='2026-10-18' and r->>'week_end'='2026-10-24' and (r->>'complete')::boolean and r->'coach'->>'trainee_count'='2'
  from public.get_admin_coach_week_detail('b8000000-0000-4000-8000-000000000002','2026-10-18') r),'coach week detail bounds and trainees');
select pg_temp.assert_true((select (d->'coach')-'coach_id'-'full_name'-'email' = c-'coach_id'-'full_name'-'email'
  from public.get_admin_coach_week_detail('b8000000-0000-4000-8000-000000000002','2026-10-18') d,
       jsonb_array_elements(public.get_admin_week_analytics('2026-10-18','User 2')->'coaches') c),'detail summary equals the overview row for the same week');
-- Targets start today, so last week has activity but no expected (target) days.
select pg_temp.assert_true((select (r->>'active_trainee_count')::int=1 and (r->>'expected_days')::int=0 and r->'reporting_rate'='null'::jsonb from public.get_admin_trainee_week_analytics('b8000000-0000-4000-8000-000000000002','b8000000-0000-4000-8000-000000000004','2026-10-18') r),'trainee week analytics');
select pg_temp.assert_true((select not (r->>'complete')::boolean and r->>'window_end'='2026-10-25' from public.get_admin_coach_week_detail('b8000000-0000-4000-8000-000000000002','2026-10-25') r),'current week is partial');
select pg_temp.assert_true(public.get_admin_coach_week_detail('b8000000-0000-4000-8000-000000000004','2026-10-18') is null,'non-companion id returns null');
select pg_temp.expect_error($q$select public.get_admin_coach_week_detail('b8000000-0000-4000-8000-000000000002','2026-10-19')$q$,'22023');
select pg_temp.expect_error($q$select public.get_admin_coach_week_detail('b8000000-0000-4000-8000-000000000002','2026-11-01')$q$,'22023');
select pg_temp.expect_error($q$select public.get_admin_trainee_week_analytics('b8000000-0000-4000-8000-000000000002','b8000000-0000-4000-8000-000000000004','2026-11-01')$q$,'22023');
select set_config('request.jwt.claim.sub','b8000000-0000-4000-8000-000000000002',true);
select pg_temp.expect_error($q$select public.get_admin_coach_week_detail('b8000000-0000-4000-8000-000000000002','2026-10-18')$q$,'42501');
select pg_temp.expect_error($q$select public.get_admin_trainee_week_analytics('b8000000-0000-4000-8000-000000000002','b8000000-0000-4000-8000-000000000004','2026-10-18')$q$,'42501');
reset role;
select pg_temp.assert_true(not has_function_privilege('anon','public.get_admin_coach_week_detail(uuid,date,integer,text)','execute')
  and not has_function_privilege('anon','public.get_admin_trainee_week_analytics(uuid,uuid,date)','execute'),'no anonymous execution');
-- 20261022000300: 1MB per object in both evidence buckets (every upload path).
select pg_temp.assert_true((select bool_and(file_size_limit=1048576) and count(*)=2 from storage.buckets where id in ('trainee-daily-evidence','pilot-step-evidence')),'evidence buckets capped at 1MB');
rollback;
\echo 'Baseline prerequisite (all companion write paths, unlock, isolation, preservation) and admin weekly detail assertions passed.'
