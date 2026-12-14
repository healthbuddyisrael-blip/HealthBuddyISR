-- Isolated PostgreSQL only. All fixture/clock mutations roll back.
-- Alert lifecycle (admin resolutions), coach-call/reporting-week alignment and
-- Realtime change-signal authorization (20261025000100, 20261025000200).
begin;
create function pg_temp.assert_true(v boolean,label text) returns void language plpgsql as $$begin if v is distinct from true then raise exception 'FAILED: %',label;end if;end$$;
create function pg_temp.expect_error(q text,expected text) returns void language plpgsql as $$begin begin execute q;exception when others then if sqlstate=expected then return;end if;raise exception 'Expected %, got %: %',expected,sqlstate,sqlerrm;end;raise exception 'Expected rejection: %',q;end$$;
-- Sunday 2026-10-25 (Asia/Jerusalem business date): the last reporting week is 2026-10-18..24.
create or replace function public.business_date(p_timestamp timestamptz default statement_timestamp()) returns date language sql stable security invoker set search_path='' as $$select date '2026-10-25'$$;
-- 1 admin, 2 coach "Adam", 3 other coach, 4 trainee "Batya" (Adam), 5 trainee (coach 3).
insert into auth.users(id,email,email_confirmed_at) select ('e8000000-0000-4000-8000-00000000000'||n)::uuid,'alerts-'||n||'@example.test',now() from generate_series(1,5)n;
insert into public.profiles(id,email,full_name,role) select id,email,'User '||right(id::text,1),case right(id::text,1) when '1' then 'admin' when '2' then 'coach' when '3' then 'coach' else 'trainee' end::public.user_role from auth.users where id::text like 'e8000000%';
insert into public.coach_trainees(coach_id,trainee_id) values('e8000000-0000-4000-8000-000000000002','e8000000-0000-4000-8000-000000000004'),
 ('e8000000-0000-4000-8000-000000000003','e8000000-0000-4000-8000-000000000005');
insert into public.pilot_participants(trainee_id,starts_on,created_by) values('e8000000-0000-4000-8000-000000000004','2026-10-04','e8000000-0000-4000-8000-000000000001'),
 ('e8000000-0000-4000-8000-000000000005','2026-10-11','e8000000-0000-4000-8000-000000000001');
set local role authenticated;
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000001',true);
select public.create_activity_baseline('e8000000-0000-4000-8000-000000000004','2026-10-04','2026-12-31',3000,1,0);
select public.create_activity_baseline('e8000000-0000-4000-8000-000000000005','2026-10-11','2026-12-31',3000,1,0);
reset role; delete from public.pilot_participants where trainee_id='e8000000-0000-4000-8000-000000000005'; set local role authenticated; -- legacy (non-enrolled) fixture: undo 20261213000100 auto-enrollment

-- Production-shaped history: a legacy draft (week 10-04), a legacy call made on
-- Saturday 10-17 for week 10-11, and a structured conversation for reporting
-- week 10-18 held on 10-25 (stored on the check-in of 10-25).
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000002',true);
select public.save_weekly_checkin('e8000000-0000-4000-8000-000000000004','2026-10-04',false,null,'','','','',false,'');
select public.save_weekly_checkin('e8000000-0000-4000-8000-000000000004','2026-10-11',true,'2026-10-17','ok','none','walk','8000',false,'');
select public.save_weekly_conversation('e8000000-0000-4000-8000-000000000004','2026-10-18','held','2026-10-25','phone',20,'Walks','Rain','9000/day',false,'',null,null);
select public.save_daily_report('e8000000-0000-4000-8000-000000000004','2026-10-19',4100,false,true,null,null);
select public.save_daily_report('e8000000-0000-4000-8000-000000000004','2026-10-20',5200,true,false,null,null);
select pg_temp.assert_true((select array_agg(reporting_week::text||':'||week_start::text order by reporting_week)='{2026-10-04:2026-10-04,2026-10-11:2026-10-11,2026-10-18:2026-10-25}'
  from public.reporting_week_conversations where trainee_id='e8000000-0000-4000-8000-000000000004'),'each check-in documents exactly one reporting week');

-- Issue 2: coach and admin read the same documenting record for every week.
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000001',true);
select pg_temp.assert_true((select (x->'conversation'->>'call_completed')::boolean and x->'conversation'->>'call_date'='2026-10-17'
  from jsonb_array_elements(public.get_weekly_report_statuses('2026-10-11')->'trainees') x where x->>'trainee_id' like '%4'),'legacy 10-17 call documents week 10-11 (not 10-04)');
select pg_temp.assert_true((select x->'conversation'->>'status'='held' from jsonb_array_elements(public.get_weekly_report_statuses('2026-10-18')->'trainees') x where x->>'trainee_id' like '%4'),'structured conversation documents week 10-18');
select pg_temp.assert_true((select not (x->'conversation'->>'call_completed')::boolean from jsonb_array_elements(public.get_weekly_report_statuses('2026-10-04')->'trainees') x where x->>'trainee_id' like '%4'),'week 10-04 has only the draft');
select pg_temp.assert_true((select array_agg(week_start::text||'='||call_completed order by week_start)='{2026-10-04=false,2026-10-11=true,2026-10-18=true,2026-10-25=false}'
  from public.weekly_coaching_compliance where trainee_id='e8000000-0000-4000-8000-000000000004'),'compliance uses the same reporting-week mapping');
select pg_temp.assert_true((select (t->>'call_completed')::boolean and not (t->>'call_missing')::boolean and not (t->>'call_overdue')::boolean
  from jsonb_array_elements(public.get_weekly_coaching_overview('2026-10-18','all',1)->'trainees') t where t->>'trainee_id' like '%4'),'admin oversight shows the 10-18 call as completed');
select pg_temp.assert_true((select (public.get_weekly_coaching_overview('2026-10-18','all',1)->'summary'->>'calls_completed')::int=1),'oversight summary count agrees with the record');
select pg_temp.assert_true((select (p->>'call_completed')::boolean from jsonb_array_elements(public.get_trainee_daily_overview('2026-10-18',1,null)->'participants') p where p->>'trainee_id' like '%4'),'detailed daily overview agrees');
-- Current week (10-25): its conversation is not possible yet -> pending, not attention;
-- the genuinely undocumented week 10-04 is overdue and raises attention.
select pg_temp.assert_true((select not (t->>'call_completed')::boolean and not (t->>'call_overdue')::boolean and (t->>'prior_call_overdue')::boolean and (t->>'needs_attention')::boolean
  from jsonb_array_elements(public.get_weekly_coaching_overview('2026-10-25','all',1)->'trainees') t where t->>'trainee_id' like '%4'),'current week pending; prior gap overdue');
-- Structured save cannot overwrite the legacy call that documents week 10-11.
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000002',true);
select pg_temp.expect_error($q$select public.save_weekly_conversation('e8000000-0000-4000-8000-000000000004','2026-10-04','not_held',null,null,null,null,null,null,null,null,'x',1)$q$,'23514');
select pg_temp.assert_true((select call_completed and call_date='2026-10-17' and conversation_status is null from public.weekly_coaching_checkins where week_start='2026-10-11'),'legacy call preserved');
-- Coach sees the same facts as the admin.
select pg_temp.assert_true((select x->'conversation'->>'status'='held' from jsonb_array_elements(public.get_weekly_report_statuses('2026-10-18')->'trainees') x where x->>'trainee_id' like '%4'),'coach reads the same record');

-- Issue 1: admin approval of missing data. Day 10-21 has neither steps nor a
-- screenshot; 10-19/10-20 have steps without screenshots.
select pg_temp.expect_error($q$select public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-21',array['missing_steps','missing_screenshot'],'')$q$,'42501');
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000004',true);
select pg_temp.expect_error($q$select public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-21',array['missing_steps'],'')$q$,'42501');
select pg_temp.expect_error($q$insert into public.alert_resolutions(trainee_id,alert_type,occurrence_date,resolved_by,resolved_by_name) values('e8000000-0000-4000-8000-000000000004','missing_steps','2026-10-22','e8000000-0000-4000-8000-000000000004','x')$q$,'42501');
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000001',true);
select public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-21',array['missing_steps','missing_screenshot'],' Phone lost ');
select pg_temp.assert_true((select count(*)=2 and bool_and(resolved_by_name='User 1' and reason='Phone lost' and source_id is null) from public.alert_resolutions where occurrence_date='2026-10-21'),'approval persisted with admin, time, reason');
select pg_temp.assert_true((select count(*)=0 from public.daily_steps where trainee_id='e8000000-0000-4000-8000-000000000004' and date='2026-10-21'),'missing steps are not fabricated');
-- Idempotent: a retry or a second admin returns the first resolution unchanged.
create temp table first_resolution as select * from public.alert_resolutions where occurrence_date='2026-10-21';
select pg_temp.assert_true((select jsonb_array_length(public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-21',array['missing_steps','missing_screenshot'],'again'))=2),'retry returns both');
select pg_temp.assert_true((select count(*)=2 from public.alert_resolutions where occurrence_date='2026-10-21')
  and not exists(select * from public.alert_resolutions where occurrence_date='2026-10-21' except select * from first_resolution),'retry creates nothing and changes nothing');
-- Only a currently present condition can be resolved.
select pg_temp.expect_error($q$select public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-19',array['missing_steps'],'')$q$,'23514');
select pg_temp.expect_error($q$select public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-26',array['missing_steps'],'')$q$,'23514');
select pg_temp.expect_error($q$select public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-01',array['missing_steps'],'')$q$,'23514');
select pg_temp.expect_error($q$select public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-18',array['medical_issue'],'')$q$,'23514');
select pg_temp.expect_error($q$select public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-21',array['bogus'],'')$q$,'22023');
select pg_temp.expect_error($q$select public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-21',array['missing_steps'],repeat('x',501))$q$,'22023');
select public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-19',array['missing_screenshot'],'');
select pg_temp.assert_true((select source_id is not null and source_revision=1 from public.alert_resolutions where occurrence_date='2026-10-19'),'source record captured');
-- Recalculating the read model never reopens it; an independent day stays open.
select pg_temp.assert_true((select jsonb_array_length(x->'resolutions')=3 and not (x->'resolutions' @> '[{"occurrence_date":"2026-10-22"}]')
  from jsonb_array_elements(public.get_weekly_report_statuses('2026-10-18')->'trainees') x where x->>'trainee_id' like '%4'),'statuses carry resolutions; 10-22 stays open');
select pg_temp.assert_true((select jsonb_array_length(x->'resolutions')=0 from jsonb_array_elements(public.get_weekly_report_statuses('2026-10-11')->'trainees') x where x->>'trainee_id' like '%4'),'other weeks unaffected');
-- Oversight: approved gaps counted separately; the raw missing count is unchanged.
select pg_temp.assert_true((select (t->>'missing_report_days')::int=5 and (t->>'approved_missing_days')::int=1
  from jsonb_array_elements(public.get_weekly_coaching_overview('2026-10-25','all',1)->'trainees') t where t->>'trainee_id' like '%4'),'oversight keeps missing data missing');
-- Weekly conversation alerts: open, then resolved and never shown again.
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000003',true);
select public.save_weekly_conversation('e8000000-0000-4000-8000-000000000005','2026-10-18','not_held',null,null,null,null,null,null,null,null,'Traveling',null);
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000001',true);
select pg_temp.assert_true((select jsonb_array_length(public.get_weekly_alerts('2026-10-01'))=1 and public.get_weekly_alerts('2026-10-01')->0->>'kind'='not_held'),'not-held alert open');
select public.resolve_alerts('e8000000-0000-4000-8000-000000000005','2026-10-18',array['conversation_not_held'],'Called on Monday');
select pg_temp.assert_true((select jsonb_array_length(public.get_weekly_alerts('2026-10-01'))=0),'resolved alert removed from the active list');
-- The same unchanged condition re-saved by the coach does not reopen it.
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000003',true);
select public.save_weekly_conversation('e8000000-0000-4000-8000-000000000005','2026-10-18','not_held',null,null,null,null,null,null,null,'note','Traveling',1);
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000001',true);
select pg_temp.assert_true((select jsonb_array_length(public.get_weekly_alerts('2026-10-01'))=0),'re-save does not reopen');
-- A new occurrence (medical issue for another week/trainee) still alerts.
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000002',true);
select public.save_weekly_conversation('e8000000-0000-4000-8000-000000000004','2026-10-18','held','2026-10-25','phone',20,'Walks','Rain','9000/day',true,'',null,1);
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000001',true);
select pg_temp.assert_true((select jsonb_array_length(public.get_weekly_alerts('2026-10-01'))=1 and public.get_weekly_alerts('2026-10-01')->0->>'kind'='medical'),'new occurrence alerts');
select public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-18',array['medical_issue'],'');
select pg_temp.assert_true((select jsonb_array_length(public.get_weekly_alerts('2026-10-01'))=0),'medical alert resolved');
-- Missing conversation for the undocumented week 10-04.
select pg_temp.expect_error($q$select public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-11',array['missing_conversation'],'')$q$,'23514');
select pg_temp.expect_error($q$select public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-25',array['missing_conversation'],'')$q$,'23514');
select public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-04',array['missing_conversation'],'Before workflow');
select pg_temp.assert_true((select not (t->>'prior_call_overdue')::boolean from jsonb_array_elements(public.get_weekly_coaching_overview('2026-10-25','all',1)->'trainees') t where t->>'trainee_id' like '%4'),'resolved gap no longer raises prior-overdue attention');
select pg_temp.assert_true((select not call_completed from public.weekly_coaching_compliance where trainee_id='e8000000-0000-4000-8000-000000000004' and week_start='2026-10-04'),'a resolved missing call is still not a completed call');

-- Finalization (20261214000100): an open missing screenshot (10-20) does not
-- block closing and needs no administrator approval.
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000002',true);
select pg_temp.assert_true((select screenshot_path is null from public.daily_steps where trainee_id='e8000000-0000-4000-8000-000000000004' and date='2026-10-20')
  and not exists(select 1 from public.alert_resolutions where alert_type='missing_screenshot' and occurrence_date='2026-10-20'),'10-20 screenshot missing and unapproved');
select public.finalize_weekly_report('e8000000-0000-4000-8000-000000000004','2026-10-18',array['2026-10-18','2026-10-21','2026-10-22','2026-10-23','2026-10-24']::date[],null);
select pg_temp.assert_true((select reported_days=2 and expected_days=7 from public.weekly_report_finalizations where trainee_id='e8000000-0000-4000-8000-000000000004'),'closed with gaps, coverage unchanged');
-- The administrator approval of the missing-screenshot alert still works after closing.
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000001',true);
select public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-20',array['missing_screenshot'],'');
select pg_temp.assert_true((select count(*)=1 from public.alert_resolutions where alert_type='missing_screenshot' and occurrence_date='2026-10-20'),'missing screenshot approved after closing');
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000002',true);
-- Data arriving later resolves by data; the approval stays in history.
select public.save_daily_report('e8000000-0000-4000-8000-000000000004','2026-10-21',3000,false,false,null,null);
select pg_temp.assert_true((select count(*)=2 from public.alert_resolutions where occurrence_date='2026-10-21'),'approval history kept after data arrives');

-- RLS: trainee sees own day approvals only; unrelated coach/trainee see nothing.
select pg_temp.assert_true((select count(*)=6 from public.alert_resolutions),'assigned coach reads own trainee approvals');
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000004',true);
select pg_temp.assert_true((select count(*)=4 and bool_and(alert_type in('missing_steps','missing_screenshot')) from public.alert_resolutions),'trainee reads own day approvals only');
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000005',true);
select pg_temp.assert_true((select count(*)=0 from public.alert_resolutions),'other trainee reads none of theirs');
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000003',true);
select pg_temp.assert_true((select count(*)=1 from public.alert_resolutions),'other coach reads only own trainee');
select pg_temp.expect_error($q$select public.resolve_alerts('e8000000-0000-4000-8000-000000000005','2026-10-22',array['missing_steps'],'')$q$,'42501');

-- Realtime: every change signals admin, assigned coach and trainee topics,
-- without row contents; topics are readable only by their audience.
reset role;
select pg_temp.assert_true((select count(*)>0 from realtime.messages where topic='hb:admin')
  and (select count(*)>0 from realtime.messages where topic='hb:coach:e8000000-0000-4000-8000-000000000002')
  and (select count(*)>0 from realtime.messages where topic='hb:trainee:e8000000-0000-4000-8000-000000000004'),'signals sent to all three audiences');
select pg_temp.assert_true((select bool_and(payload?|array['table','op','trainee_id','date'] and not payload?'steps' and not payload?'not_held_reason' and private and event='change')
  from realtime.messages where topic like 'hb:%'),'signal payload carries no row data');
select pg_temp.assert_true((select count(*)>0 from realtime.messages where topic='hb:coach:e8000000-0000-4000-8000-000000000002' and payload->>'table'='alert_resolutions'),'admin approval reaches the coach');
select pg_temp.assert_true((select count(*)>0 from realtime.messages where topic='hb:trainee:e8000000-0000-4000-8000-000000000004' and payload->>'table'='alert_resolutions'),'admin approval reaches the trainee');
select pg_temp.assert_true((select count(*)=0 from realtime.messages where topic='hb:coach:e8000000-0000-4000-8000-000000000003' and payload->>'trainee_id' like '%4'),'unrelated coach never signalled about Batya');
set local role authenticated;
create function pg_temp.visible(p_user text,p_topic text) returns bigint language plpgsql as $$
declare n bigint; begin perform set_config('request.jwt.claim.sub',p_user,true); perform set_config('realtime.topic',p_topic,true);
select count(*) into n from realtime.messages; return n; end $$;
select pg_temp.assert_true(pg_temp.visible('e8000000-0000-4000-8000-000000000001','hb:admin')>0,'admin receives admin topic');
select pg_temp.assert_true(pg_temp.visible('e8000000-0000-4000-8000-000000000002','hb:admin')=0,'coach cannot join admin topic');
select pg_temp.assert_true(pg_temp.visible('e8000000-0000-4000-8000-000000000002','hb:coach:e8000000-0000-4000-8000-000000000002')>0,'coach receives own topic');
select pg_temp.assert_true(pg_temp.visible('e8000000-0000-4000-8000-000000000003','hb:coach:e8000000-0000-4000-8000-000000000002')=0,'coach cannot join another coach topic');
select pg_temp.assert_true(pg_temp.visible('e8000000-0000-4000-8000-000000000004','hb:trainee:e8000000-0000-4000-8000-000000000004')>0,'trainee receives own topic');
select pg_temp.assert_true(pg_temp.visible('e8000000-0000-4000-8000-000000000005','hb:trainee:e8000000-0000-4000-8000-000000000004')=0,'trainee cannot join another trainee topic');
select pg_temp.assert_true(pg_temp.visible('e8000000-0000-4000-8000-000000000004','hb:admin')=0,'trainee cannot join admin topic');
select pg_temp.expect_error($q$insert into realtime.messages(topic,extension,payload,event,private) values('hb:admin','broadcast','{}','change',true)$q$,'42501');
-- A failing Realtime send never blocks or rolls back the write.
reset role;
create or replace function realtime.send(payload jsonb,event text,topic text,private boolean default true) returns void language plpgsql as $$begin raise exception 'realtime down';end$$;
set local role authenticated;
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000002',true);
select public.save_daily_report('e8000000-0000-4000-8000-000000000004','2026-10-22',2500,false,false,null,null);
select pg_temp.assert_true((select count(*)=1 from public.daily_steps where date='2026-10-22'),'write succeeds when Realtime fails');
-- Manual day check (20261029000100): admin-only, reported days only, idempotent;
-- submitted with missing_screenshot it also approves the missing photo.
select pg_temp.expect_error($q$select public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-22',array['day_checked'],'')$q$,'42501');
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000001',true);
select pg_temp.assert_true((public.reporting_capabilities()->>'day_check')::int=1,'day check capability');
select pg_temp.expect_error($q$select public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-23',array['day_checked'],'')$q$,'23514');
select pg_temp.assert_true((select jsonb_array_length(public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-22',array['day_checked','missing_screenshot'],'OK'))=2),'check + photo approval');
select pg_temp.assert_true((select jsonb_array_length(public.resolve_alerts('e8000000-0000-4000-8000-000000000004','2026-10-22',array['day_checked'],'again'))=1)
  and (select reason='OK' and source_id is not null from public.alert_resolutions where alert_type='day_checked'),'day check idempotent, linked to the report');
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000004',true);
select pg_temp.assert_true((select count(*)=0 from public.alert_resolutions where alert_type='day_checked'),'trainee does not see day checks');
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000002',true);
select pg_temp.assert_true((select count(*)=1 from public.alert_resolutions where alert_type='day_checked'),'assigned coach sees the day check');
select pg_temp.expect_error($q$select public.set_day_checked('e8000000-0000-4000-8000-000000000004','2026-10-22',false)$q$,'42501');
-- Toggle: unchecking removes the check and its own photo approval only.
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000001',true);
select public.set_day_checked('e8000000-0000-4000-8000-000000000004','2026-10-22',false);
select pg_temp.assert_true((select count(*)=0 from public.alert_resolutions where occurrence_date='2026-10-22'),'uncheck removes check and its photo approval');
select public.set_day_checked('e8000000-0000-4000-8000-000000000004','2026-10-22',true);
select pg_temp.assert_true((select count(*)=2 from public.alert_resolutions where occurrence_date='2026-10-22'),'re-check approves the photo again');
select pg_temp.assert_true(public.set_day_checked('e8000000-0000-4000-8000-000000000004','2026-10-22',true),'repeat check is harmless');
-- 10-21's photo approval predates its check, so unchecking keeps it.
select public.set_day_checked('e8000000-0000-4000-8000-000000000004','2026-10-21',true);
select public.set_day_checked('e8000000-0000-4000-8000-000000000004','2026-10-21',false);
select pg_temp.assert_true((select count(*)=2 and bool_and(alert_type<>'day_checked') from public.alert_resolutions where occurrence_date='2026-10-21'),'earlier approvals survive uncheck');
select pg_temp.expect_error($q$select public.set_day_checked('e8000000-0000-4000-8000-000000000004','2026-10-23',true)$q$,'23514');

-- Permanent deletion (20261029000200): admin only; a coach takes their trainees.
reset role;
insert into storage.objects(bucket_id,name,owner_id,metadata) values
  ('trainee-daily-evidence','e8000000-0000-4000-8000-000000000005/2026-10-19/00000000-0000-4000-8000-000000000001.png',null,'{}'),
  ('trainee-daily-evidence','e8000000-0000-4000-8000-000000000004/2026-10-19/00000000-0000-4000-8000-000000000002.png',null,'{}');
set local role authenticated;
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000002',true);
select pg_temp.expect_error($q$select public.delete_person('e8000000-0000-4000-8000-000000000004')$q$,'42501');
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000001',true);
select pg_temp.expect_error($q$select public.delete_person('e8000000-0000-4000-8000-000000000001')$q$,'22023');
select pg_temp.expect_error($q$select public.delete_person('e8000000-0000-4000-8000-0000000000ff')$q$,'P0002');
create temp table deleted_coach as select public.delete_person('e8000000-0000-4000-8000-000000000003') r;
select pg_temp.assert_true((select jsonb_array_length(r->'people')=2 and r->'files'=jsonb_build_array(jsonb_build_object('bucket','trainee-daily-evidence','name',
  'e8000000-0000-4000-8000-000000000005/2026-10-19/00000000-0000-4000-8000-000000000001.png')) from deleted_coach),'coach delete returns coach, trainee and their files');
reset role;
select pg_temp.assert_true((select count(*)=0 from public.profiles where id::text ~ '[35]$' and id::text like 'e8%')
  and not exists(select 1 from public.weekly_coaching_checkins where trainee_id::text like 'e8%5')
  and not exists(select 1 from public.alert_resolutions where trainee_id::text like 'e8%5')
  and not exists(select 1 from public.pilot_participants where trainee_id::text like 'e8%5')
  and not exists(select 1 from public.coach_trainees where coach_id::text like 'e8%3'),'coach and trainee records erased');
select pg_temp.assert_true((select count(*)>0 from public.daily_steps where trainee_id='e8000000-0000-4000-8000-000000000004')
  and (select count(*)>0 from public.alert_resolutions where trainee_id='e8000000-0000-4000-8000-000000000004'),'other trainees untouched');
set local role authenticated;
select public.delete_person('e8000000-0000-4000-8000-000000000004');
reset role;
select pg_temp.assert_true(not exists(select 1 from public.profiles where id='e8000000-0000-4000-8000-000000000004')
  and not exists(select 1 from public.daily_steps where trainee_id='e8000000-0000-4000-8000-000000000004')
  and not exists(select 1 from public.daily_report_revisions where trainee_id='e8000000-0000-4000-8000-000000000004')
  and not exists(select 1 from public.weekly_report_finalizations where trainee_id='e8000000-0000-4000-8000-000000000004')
  and exists(select 1 from public.profiles where id='e8000000-0000-4000-8000-000000000002'),'trainee delete keeps the coach');
reset role;
select pg_temp.assert_true(not has_function_privilege('anon','public.resolve_alerts(uuid,date,text[],text)','execute')
  and not has_table_privilege('authenticated','public.alert_resolutions','insert')
  and not has_table_privilege('authenticated','public.alert_resolutions','update')
  and not has_table_privilege('authenticated','public.alert_resolutions','delete')
  and not has_function_privilege('authenticated','private.broadcast_change()','execute'),'no direct writes; anonymous denied');
rollback;
\echo 'PASS alert resolutions (idempotent, persisted, never fabricated, RLS), call/report-week alignment, Realtime topic authorization'
