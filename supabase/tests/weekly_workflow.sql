-- Isolated PostgreSQL only. All fixture/clock mutations roll back.
-- Weekly workflow: drafts without evidence, evidence attach/replace/detach,
-- structured conversation, alerts, finalization, statuses and authorization.
begin;
create function pg_temp.assert_true(v boolean,label text) returns void language plpgsql as $$begin if v is distinct from true then raise exception 'FAILED: %',label;end if;end$$;
create function pg_temp.expect_error(q text,expected text) returns void language plpgsql as $$begin begin execute q;exception when others then if sqlstate=expected then return;end if;raise exception 'Expected %, got %: %',expected,sqlstate,sqlerrm;end;raise exception 'Expected rejection: %',q;end$$;
-- Sunday 2026-10-25: reporting week 2026-10-18..24, its conversation week starts 2026-10-25.
create or replace function public.business_date(p_timestamp timestamptz default statement_timestamp()) returns date language sql stable security invoker set search_path='' as $$select date '2026-10-25'$$;
insert into auth.users(id,email,email_confirmed_at) select ('d7000000-0000-4000-8000-00000000000'||n)::uuid,'weekly-'||n||'@example.test',now() from generate_series(1,7)n;
insert into public.profiles(id,email,full_name,role) select id,email,'User '||right(id::text,1),case right(id::text,1) when '1' then 'admin' when '2' then 'coach' when '3' then 'coach' else 'trainee' end::public.user_role from auth.users where id::text like 'd7000000%';
-- coach 2 -> trainees 4,5 ; coach 3 -> trainee 6 ; trainee 7 is not enrolled.
insert into public.coach_trainees(coach_id,trainee_id) values('d7000000-0000-4000-8000-000000000002','d7000000-0000-4000-8000-000000000004'),
 ('d7000000-0000-4000-8000-000000000002','d7000000-0000-4000-8000-000000000005'),('d7000000-0000-4000-8000-000000000003','d7000000-0000-4000-8000-000000000006'),
 ('d7000000-0000-4000-8000-000000000003','d7000000-0000-4000-8000-000000000007');
insert into public.pilot_participants(trainee_id,starts_on,created_by) select ('d7000000-0000-4000-8000-00000000000'||n)::uuid,'2026-10-11','d7000000-0000-4000-8000-000000000001' from generate_series(4,6)n;
set local role authenticated;
-- Baseline prerequisite (20261022000200): saved by the admin through the authorized RPC.
select set_config('request.jwt.claim.sub','d7000000-0000-4000-8000-000000000001',true);
select public.create_activity_baseline('d7000000-0000-4000-8000-000000000004','2026-10-11','2026-12-31',3000,1,0);
select public.create_activity_baseline('d7000000-0000-4000-8000-000000000005','2026-10-11','2026-12-31',3000,1,0);
select public.create_activity_baseline('d7000000-0000-4000-8000-000000000006','2026-10-11','2026-12-31',3000,1,0);
select public.create_activity_baseline('d7000000-0000-4000-8000-000000000007','2026-10-11','2026-12-31',3000,1,0);
reset role; delete from public.pilot_participants where trainee_id='d7000000-0000-4000-8000-000000000007'; set local role authenticated; -- legacy (non-enrolled) fixture: undo 20261213000100 auto-enrollment

-- Coach: draft without evidence (incl. zero steps) is a tracked, attributed report.
select set_config('request.jwt.claim.sub','d7000000-0000-4000-8000-000000000002',true);
select public.save_daily_report('d7000000-0000-4000-8000-000000000004','2026-10-18',6500,true,false,null,null);
select public.save_daily_report('d7000000-0000-4000-8000-000000000004','2026-10-19',0,false,false,null,null);
select pg_temp.assert_true((select count(*)=2 and bool_and(screenshot_path is null) and bool_and(revision=1) and bool_and(created_by_role='coach') from public.daily_steps where trainee_id='d7000000-0000-4000-8000-000000000004'),'drafts saved without evidence, attributed');
select pg_temp.assert_true((select steps=0 from public.daily_steps where date='2026-10-19' and trainee_id='d7000000-0000-4000-8000-000000000004'),'zero steps is a reported value');
select pg_temp.assert_true((select count(*)=2 and bool_and(screenshot_path is null and submitted_by_role='coach') from public.daily_report_revisions where trainee_id='d7000000-0000-4000-8000-000000000004'),'draft revisions appended');
select pg_temp.expect_error($q$select public.save_daily_report('d7000000-0000-4000-8000-000000000004','2026-10-20',null,false,false,null,null)$q$,'23514');
select pg_temp.expect_error($q$select public.save_daily_report('d7000000-0000-4000-8000-000000000004','2026-10-26',10,false,false,null,null)$q$,'23514');
select pg_temp.expect_error($q$select public.save_daily_report('d7000000-0000-4000-8000-000000000004','2026-10-18',7000,true,false,null,null)$q$,'PT409');
-- Shared editing: trainee corrects the coach draft; creator retained; stale coach save rejected.
select set_config('request.jwt.claim.sub','d7000000-0000-4000-8000-000000000004',true);
select public.save_daily_report('d7000000-0000-4000-8000-000000000004','2026-10-18',6600,true,true,null,1);
select pg_temp.assert_true((select revision=2 and created_by_role='coach' and updated_by_role='trainee' and steps=6600 from public.daily_steps where date='2026-10-18'),'trainee edits same logical report');
select pg_temp.expect_error($q$select public.save_daily_steps('2026-10-20',100)$q$,'42501');
select pg_temp.expect_error($q$select public.save_daily_activity('2026-10-20',100,true,false)$q$,'42501');
select pg_temp.expect_error($q$insert into public.daily_steps(trainee_id,date,steps,strength_workout_completed,cardio_workout_completed) values('d7000000-0000-4000-8000-000000000004','2026-10-20',5,true,true)$q$,'42501');
select pg_temp.expect_error($q$update public.daily_steps set screenshot_path=null,expected_revision=2 where date='2026-10-18'$q$,'42501');
select set_config('request.jwt.claim.sub','d7000000-0000-4000-8000-000000000002',true);
select pg_temp.expect_error($q$select public.save_daily_report('d7000000-0000-4000-8000-000000000004','2026-10-18',1,true,true,null,1)$q$,'PT409');

-- Evidence: attach requires a saved report, is idempotent on retry, never silently replaces.
insert into storage.objects(bucket_id,name) select 'trainee-daily-evidence','d7000000-0000-4000-8000-000000000004/'||d||'/e7000000-0000-4000-8000-00000000000'||n||'.png'
 from (values('2026-10-18'::date,1),('2026-10-18',2),('2026-10-19',3),('2026-10-21',4))v(d,n);
select pg_temp.expect_error($q$select public.set_daily_evidence('d7000000-0000-4000-8000-000000000004','2026-10-21','d7000000-0000-4000-8000-000000000004/2026-10-21/e7000000-0000-4000-8000-000000000004.png',null)$q$,'23514');
select public.set_daily_evidence('d7000000-0000-4000-8000-000000000004','2026-10-18','d7000000-0000-4000-8000-000000000004/2026-10-18/e7000000-0000-4000-8000-000000000001.png',2);
select pg_temp.assert_true((select revision=3 and screenshot_path like '%01.png' and steps=6600 and updated_by_role='coach' from public.daily_steps where date='2026-10-18'),'evidence attached as new revision, values unchanged');
select public.set_daily_evidence('d7000000-0000-4000-8000-000000000004','2026-10-18','d7000000-0000-4000-8000-000000000004/2026-10-18/e7000000-0000-4000-8000-000000000001.png',2);
select pg_temp.assert_true((select revision=3 from public.daily_steps where date='2026-10-18') and (select count(*)=3 from public.daily_report_revisions where reporting_date='2026-10-18'),'retried attach is idempotent; no duplicate revision');
select pg_temp.expect_error($q$select public.set_daily_evidence('d7000000-0000-4000-8000-000000000004','2026-10-18','d7000000-0000-4000-8000-000000000004/2026-10-18/e7000000-0000-4000-8000-000000000002.png',3)$q$,'23514');
select pg_temp.expect_error($q$select public.set_daily_evidence('d7000000-0000-4000-8000-000000000004','2026-10-18','d7000000-0000-4000-8000-000000000004/2026-10-18/e7000000-0000-4000-8000-000000000002.png',2,true)$q$,'PT409');
select pg_temp.expect_error($q$select public.set_daily_evidence('d7000000-0000-4000-8000-000000000004','2026-10-19','d7000000-0000-4000-8000-000000000004/2026-10-18/e7000000-0000-4000-8000-000000000002.png',1)$q$,'42501');
select public.set_daily_evidence('d7000000-0000-4000-8000-000000000004','2026-10-18','d7000000-0000-4000-8000-000000000004/2026-10-18/e7000000-0000-4000-8000-000000000002.png',3,true);
select pg_temp.assert_true((select count(*)=1 from public.daily_report_revisions where reporting_date='2026-10-18' and screenshot_path like '%01.png'),'replaced evidence retained in audit');
-- A data-only correction keeps the evidence; detaching appends a revision and keeps the object.
select public.save_daily_report('d7000000-0000-4000-8000-000000000004','2026-10-18',6700,true,true,null,4);
select pg_temp.assert_true((select screenshot_path like '%02.png' and revision=5 from public.daily_steps where date='2026-10-18'),'data correction keeps current evidence');
select public.set_daily_evidence('d7000000-0000-4000-8000-000000000004','2026-10-19','d7000000-0000-4000-8000-000000000004/2026-10-19/e7000000-0000-4000-8000-000000000003.png',1);
select public.set_daily_evidence('d7000000-0000-4000-8000-000000000004','2026-10-19',null,2);
select pg_temp.assert_true((select screenshot_path is null and revision=3 from public.daily_steps where date='2026-10-19'),'evidence detached as revision');
select pg_temp.assert_true((select count(*)=1 from storage.objects where name like '%/2026-10-19/%') and (select count(*)=1 from public.daily_report_revisions where reporting_date='2026-10-19' and screenshot_path is not null),'detached evidence retained');
with gone as(delete from storage.objects returning *) select pg_temp.assert_true((select count(*)=0 from gone),'evidence objects cannot be deleted');
-- Unrelated coach and admin cannot write.
select set_config('request.jwt.claim.sub','d7000000-0000-4000-8000-000000000003',true);
select pg_temp.expect_error($q$select public.set_daily_evidence('d7000000-0000-4000-8000-000000000004','2026-10-19',null,3)$q$,'42501');
select pg_temp.expect_error($q$select public.save_daily_report('d7000000-0000-4000-8000-000000000004','2026-10-20',1,false,false,null,null)$q$,'42501');
select set_config('request.jwt.claim.sub','d7000000-0000-4000-8000-000000000001',true);
select pg_temp.expect_error($q$select public.set_daily_evidence('d7000000-0000-4000-8000-000000000004','2026-10-19',null,3)$q$,'42501');

-- Conversation: only after the week ends, structured validation, single row per week.
select set_config('request.jwt.claim.sub','d7000000-0000-4000-8000-000000000002',true);
select pg_temp.expect_error($q$select public.save_weekly_conversation('d7000000-0000-4000-8000-000000000004','2026-10-25','not_held',null,null,null,null,null,null,null,null,'x',null)$q$,'23514');
select pg_temp.expect_error($q$select public.save_weekly_conversation('d7000000-0000-4000-8000-000000000004','2026-10-18','held','2026-10-25',null,20,'a','b','c',false,null,null,null)$q$,'23514');
select pg_temp.expect_error($q$select public.save_weekly_conversation('d7000000-0000-4000-8000-000000000004','2026-10-18','held','2026-10-25','phone',0,'a','b','c',false,null,null,null)$q$,'23514');
select pg_temp.expect_error($q$select public.save_weekly_conversation('d7000000-0000-4000-8000-000000000004','2026-10-18','held','2026-10-24','phone',20,'a','b','c',false,null,null,null)$q$,'23514');
select pg_temp.expect_error($q$select public.save_weekly_conversation('d7000000-0000-4000-8000-000000000004','2026-10-18','held','2026-10-25','phone',20,'','b','c',false,null,null,null)$q$,'23514');
select pg_temp.expect_error($q$select public.save_weekly_conversation('d7000000-0000-4000-8000-000000000004','2026-10-18','not_held',null,null,null,null,null,null,null,null,'  ',null)$q$,'23514');
select pg_temp.expect_error($q$select public.save_weekly_conversation('d7000000-0000-4000-8000-000000000004','2026-10-18','maybe',null,null,null,null,null,null,null,null,'x',null)$q$,'23514');
select public.save_weekly_conversation('d7000000-0000-4000-8000-000000000004','2026-10-18','not_held',null,null,null,null,null,null,null,'',' Traveling ',null);
select pg_temp.assert_true((select count(*)=1 and min(conversation_status)='not_held' and bool_and(not call_completed) and min(not_held_reason)='Traveling' and min(revision)=1 and min(week_start)='2026-10-25' from public.weekly_coaching_checkins where trainee_id='d7000000-0000-4000-8000-000000000004'),'not held documented on the following week');
select pg_temp.assert_true((select not call_completed from public.weekly_coaching_compliance where trainee_id='d7000000-0000-4000-8000-000000000004' and week_start='2026-10-25'),'not held is not a conducted call');
select pg_temp.expect_error($q$select public.save_weekly_conversation('d7000000-0000-4000-8000-000000000004','2026-10-18','held','2026-10-25','video',25,'Walks','Rain','9000/day',true,'Knee',null,null)$q$,'PT409');
select public.save_weekly_conversation('d7000000-0000-4000-8000-000000000004','2026-10-18','held','2026-10-25','video',25,'Walks','Rain','9000/day',true,'Knee',null,1);
select pg_temp.assert_true((select count(*)=1 and min(revision)=2 and bool_and(call_completed and medical_issue and not_held_reason='') from public.weekly_coaching_checkins where trainee_id='d7000000-0000-4000-8000-000000000004'),'repeat save updates the same row');
select public.save_weekly_conversation('d7000000-0000-4000-8000-000000000004','2026-10-18','held','2026-10-25','video',25,'Walks','Rain','9000/day',true,'Knee',null,2);
select set_config('request.jwt.claim.sub','d7000000-0000-4000-8000-000000000003',true);
select pg_temp.expect_error($q$select public.save_weekly_conversation('d7000000-0000-4000-8000-000000000004','2026-10-18','not_held',null,null,null,null,null,null,null,null,'x',3)$q$,'42501');
select pg_temp.assert_true((select count(*)=0 from public.weekly_coaching_checkins where trainee_id='d7000000-0000-4000-8000-000000000004'),'unrelated coach cannot read medical documentation');
select pg_temp.expect_error($q$select public.get_weekly_alerts('2026-01-01')$q$,'42501');
select set_config('request.jwt.claim.sub','d7000000-0000-4000-8000-000000000004',true);
select pg_temp.assert_true((select count(*)=0 from public.weekly_coaching_checkins),'trainee cannot read conversation notes');
select pg_temp.expect_error($q$select public.get_weekly_report_statuses('2026-10-18')$q$,'42501');
-- Alerts: one derived alert per trainee/week regardless of repeated saves.
select set_config('request.jwt.claim.sub','d7000000-0000-4000-8000-000000000001',true);
select pg_temp.assert_true((select jsonb_array_length(public.get_weekly_alerts('2026-10-01'))=1 and public.get_weekly_alerts('2026-10-01')->0->>'kind'='medical'
  and public.get_weekly_alerts('2026-10-01')->0->>'reporting_week'='2026-10-18'),'single medical alert linked to reporting week');
select pg_temp.expect_error($q$select public.save_weekly_conversation('d7000000-0000-4000-8000-000000000004','2026-10-18','not_held',null,null,null,null,null,null,null,null,'x',3)$q$,'42501');

-- Finalization.
select set_config('request.jwt.claim.sub','d7000000-0000-4000-8000-000000000002',true);
select pg_temp.expect_error($q$select public.finalize_weekly_report('d7000000-0000-4000-8000-000000000004','2026-10-25','{}',null)$q$,'23514');
-- 20261214000100: a reported day without a screenshot (10-19) no longer blocks closing.
select pg_temp.assert_true((select screenshot_path is null from public.daily_steps where trainee_id='d7000000-0000-4000-8000-000000000004' and date='2026-10-19'),'10-19 reported without screenshot');
select pg_temp.expect_error($q$select public.finalize_weekly_report('d7000000-0000-4000-8000-000000000004','2026-10-18','{}',null)$q$,'23514');
select pg_temp.expect_error($q$select public.finalize_weekly_report('d7000000-0000-4000-8000-000000000004','2026-10-18',array['2026-10-20']::date[],null)$q$,'23514');
select public.finalize_weekly_report('d7000000-0000-4000-8000-000000000004','2026-10-18',array['2026-10-24','2026-10-20','2026-10-21','2026-10-22','2026-10-23']::date[],null);
select pg_temp.assert_true((select revision=1 and reported_days=2 and expected_days=7 and conversation_status='held' and finalized_by_name='User 2' from public.weekly_report_finalizations),'finalized with explicit partial coverage and a missing screenshot');
-- Retroactive upload after closing: no reopening, the closed record is untouched.
select public.set_daily_evidence('d7000000-0000-4000-8000-000000000004','2026-10-19','d7000000-0000-4000-8000-000000000004/2026-10-19/e7000000-0000-4000-8000-000000000003.png',3);
select pg_temp.assert_true((select screenshot_path like '%03.png' and revision=4 from public.daily_steps where trainee_id='d7000000-0000-4000-8000-000000000004' and date='2026-10-19')
  and (select count(*)=1 and min(revision)=1 from public.weekly_report_finalizations) and (select count(*)=1 from public.weekly_report_finalization_events),'screenshot attached after closing without reopening');
select pg_temp.expect_error($q$select public.finalize_weekly_report('d7000000-0000-4000-8000-000000000004','2026-10-18','{}',1)$q$,'23514');
select pg_temp.expect_error($q$select public.finalize_weekly_report('d7000000-0000-4000-8000-000000000004','2026-10-18',array['2026-10-20','2026-10-21','2026-10-22','2026-10-23','2026-10-24']::date[],null)$q$,'PT409');
select public.finalize_weekly_report('d7000000-0000-4000-8000-000000000004','2026-10-18',array['2026-10-20','2026-10-21','2026-10-22','2026-10-23','2026-10-24']::date[],1);
select pg_temp.assert_true((select count(*)=1 and min(revision)=2 from public.weekly_report_finalizations) and (select count(*)=2 from public.weekly_report_finalization_events),'re-finalization keeps one row and an event history');
select pg_temp.expect_error($q$select public.finalize_weekly_report('d7000000-0000-4000-8000-000000000005','2026-10-18','{2026-10-18,2026-10-19,2026-10-20,2026-10-21,2026-10-22,2026-10-23,2026-10-24}',null)$q$,'23514');
-- Statuses read model: assigned scope, evidence flags, conversation, finalization.
select pg_temp.assert_true((select jsonb_array_length(public.get_weekly_report_statuses('2026-10-18')->'trainees')=2),'coach sees only assigned pilot trainees');
select pg_temp.assert_true((select x->'finalization'->>'revision'='2' and jsonb_array_length(x->'days')=2 and (x->'days'->0->>'evidence')::boolean and x->'conversation'->>'status'='held'
  from jsonb_array_elements(public.get_weekly_report_statuses('2026-10-18')->'trainees') x where x->>'trainee_id'='d7000000-0000-4000-8000-000000000004'),'status facts');
select set_config('request.jwt.claim.sub','d7000000-0000-4000-8000-000000000003',true);
select pg_temp.expect_error($q$select public.finalize_weekly_report('d7000000-0000-4000-8000-000000000004','2026-10-18','{}',2)$q$,'42501');
select pg_temp.assert_true((select count(*)=0 from public.weekly_report_finalizations),'unrelated coach cannot read finalization');
select pg_temp.assert_true((select jsonb_array_length(public.get_weekly_report_statuses('2026-10-18')->'trainees')=1),'other coach scoped');
select set_config('request.jwt.claim.sub','d7000000-0000-4000-8000-000000000004',true);
select pg_temp.expect_error($q$select public.finalize_weekly_report('d7000000-0000-4000-8000-000000000004','2026-10-18','{}',2)$q$,'42501');
select pg_temp.assert_true((select count(*)=1 from public.weekly_report_finalizations),'trainee reads own finalization state');
select pg_temp.assert_true((select count(*)=0 from public.weekly_report_finalization_events),'trainee cannot read finalization audit');
select set_config('request.jwt.claim.sub','d7000000-0000-4000-8000-000000000001',true);
select pg_temp.expect_error($q$select public.finalize_weekly_report('d7000000-0000-4000-8000-000000000004','2026-10-18','{}',2)$q$,'42501');
select pg_temp.assert_true((select jsonb_array_length(public.get_weekly_report_statuses('2026-10-18')->'trainees')=3),'admin sees all enrolled trainees');
select pg_temp.expect_error($q$insert into public.weekly_report_finalizations(trainee_id,week_start,finalized_by,finalized_by_name,expected_days,reported_days,conversation_status) values('d7000000-0000-4000-8000-000000000005','2026-10-18','d7000000-0000-4000-8000-000000000001','x',7,7,'held')$q$,'42501');
-- After finalization, a correction is possible and visibly newer than the finalization.
select set_config('request.jwt.claim.sub','d7000000-0000-4000-8000-000000000002',true);
select public.save_daily_report('d7000000-0000-4000-8000-000000000004','2026-10-19',100,false,false,null,4);
select pg_temp.assert_true((select d.updated_at>=f.finalized_at from public.daily_steps d,public.weekly_report_finalizations f where d.date='2026-10-19' and d.trainee_id=f.trainee_id),'post-finalization edit detectable');
reset role;
select pg_temp.assert_true(not has_function_privilege('anon','public.finalize_weekly_report(uuid,date,date[],integer)','execute')
  and not has_function_privilege('anon','public.set_daily_evidence(uuid,date,text,integer,boolean)','execute')
  and not has_function_privilege('anon','public.save_weekly_conversation(uuid,date,text,date,text,integer,text,text,text,boolean,text,text,integer)','execute')
  and not has_table_privilege('authenticated','public.weekly_report_finalizations','insert')
  and not has_table_privilege('authenticated','public.weekly_report_finalizations','update'),'anonymous and direct writes denied');
rollback;
\echo 'PASS drafts without evidence, evidence attach/replace/detach/idempotency, conversation validation/alerts, finalization, statuses, RLS'
