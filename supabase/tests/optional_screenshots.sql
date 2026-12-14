-- Isolated PostgreSQL only. All fixture/clock mutations roll back.
-- 20261214000100: screenshots are optional for closing a weekly report.
-- Acceptance: 7/7 reported days + documented call close with 0/7, 1/7, 7/7
-- screenshots; missing screenshots stay derivable after closing; retroactive
-- uploads work without reopening; every non-screenshot rule is still enforced.
begin;
create function pg_temp.assert_true(v boolean,label text) returns void language plpgsql as $$begin if v is distinct from true then raise exception 'FAILED: %',label;end if;end$$;
create function pg_temp.expect_error(q text,expected text) returns void language plpgsql as $$begin begin execute q;exception when others then if sqlstate=expected then return;end if;raise exception 'Expected %, got %: %',expected,sqlstate,sqlerrm;end;raise exception 'Expected rejection: %',q;end$$;
-- Sunday 2026-10-25: reporting week 2026-10-18..24.
create or replace function public.business_date(p_timestamp timestamptz default statement_timestamp()) returns date language sql stable security invoker set search_path='' as $$select date '2026-10-25'$$;
-- 1 admin, 2 coach, 3 unrelated coach; trainees 4 (0/7), 5 (1/7), 6 (7/7),
-- 7 (7/7, no conversation), 8 (6/7, one unreported day).
insert into auth.users(id,email,email_confirmed_at) select ('f1400000-0000-4000-8000-00000000000'||n)::uuid,'optional-shots-'||n||'@example.test',now() from generate_series(1,8)n;
insert into public.profiles(id,email,full_name,role) select id,email,'Shots '||right(id::text,1),case right(id::text,1) when '1' then 'admin' when '2' then 'coach' when '3' then 'coach' else 'trainee' end::public.user_role from auth.users where id::text like 'f1400000%';
insert into public.coach_trainees(coach_id,trainee_id) select 'f1400000-0000-4000-8000-000000000002',('f1400000-0000-4000-8000-00000000000'||n)::uuid from generate_series(4,8)n;
insert into public.pilot_participants(trainee_id,starts_on,created_by) select ('f1400000-0000-4000-8000-00000000000'||n)::uuid,'2026-10-11','f1400000-0000-4000-8000-000000000001' from generate_series(4,8)n;
set local role authenticated;
select set_config('request.jwt.claim.sub','f1400000-0000-4000-8000-000000000001',true);
select public.create_activity_baseline(('f1400000-0000-4000-8000-00000000000'||n)::uuid,'2026-10-11','2026-12-31',3000,1,0) from generate_series(4,8)n;
select pg_temp.assert_true((public.reporting_capabilities()->>'optional_screenshots')='1' and (public.reporting_capabilities()->>'weekly_workflow')='1'
  and (public.reporting_capabilities()->>'person_delete')='1','capability flag present, previous flags kept');

-- Coach reports every day of 10-18..24 (trainee 8 skips 10-24), without screenshots.
select set_config('request.jwt.claim.sub','f1400000-0000-4000-8000-000000000002',true);
select public.save_daily_report(('f1400000-0000-4000-8000-00000000000'||n)::uuid,d::date,4000+n,true,false,null,null)
  from generate_series(4,8)n,generate_series('2026-10-18'::timestamp,'2026-10-24'::timestamp,interval '1 day')d where not(n=8 and d::date='2026-10-24');
select pg_temp.assert_true((select count(*)=34 and bool_and(screenshot_path is null) from public.daily_steps where trainee_id::text like 'f1400000%'),'daily reports saved with zero screenshots');
-- Screenshots: trainee 5 gets one (10-18), trainee 6 all seven.
insert into storage.objects(bucket_id,name) values('trainee-daily-evidence','f1400000-0000-4000-8000-000000000005/2026-10-18/f1500000-0000-4000-8000-000000000011.png');
insert into storage.objects(bucket_id,name) select 'trainee-daily-evidence','f1400000-0000-4000-8000-000000000006/'||d::date||'/f1500000-0000-4000-8000-0000000000'||(20+extract(dow from d))::int||'.png'
  from generate_series('2026-10-18'::timestamp,'2026-10-24'::timestamp,interval '1 day') d;
select public.set_daily_evidence('f1400000-0000-4000-8000-000000000005','2026-10-18','f1400000-0000-4000-8000-000000000005/2026-10-18/f1500000-0000-4000-8000-000000000011.png',1);
select public.set_daily_evidence('f1400000-0000-4000-8000-000000000006',d::date,'f1400000-0000-4000-8000-000000000006/'||d::date||'/f1500000-0000-4000-8000-0000000000'||(20+extract(dow from d))::int||'.png',1)
  from generate_series('2026-10-18'::timestamp,'2026-10-24'::timestamp,interval '1 day') d;
select pg_temp.assert_true((select count(*) filter(where screenshot_path is not null)=0 from public.daily_steps where trainee_id='f1400000-0000-4000-8000-000000000004')
  and (select count(*) filter(where screenshot_path is not null)=1 from public.daily_steps where trainee_id='f1400000-0000-4000-8000-000000000005')
  and (select count(*) filter(where screenshot_path is not null)=7 from public.daily_steps where trainee_id='f1400000-0000-4000-8000-000000000006'),'fixture: 0/7, 1/7, 7/7 screenshots');
-- Documented weekly conversation for 4, 5, 6, 8 (not 7).
select public.save_weekly_conversation(('f1400000-0000-4000-8000-00000000000'||n)::uuid,'2026-10-18','held','2026-10-25','phone',20,'Walks','Rain','9000/day',false,'',null,null) from unnest(array[4,5,6,8])n;

-- Non-screenshot requirements are still enforced (before any successful close).
select pg_temp.expect_error($q$select public.finalize_weekly_report('f1400000-0000-4000-8000-000000000004','2026-10-25','{}',null)$q$,'23514'); -- week not ended
select pg_temp.expect_error($q$select public.finalize_weekly_report('f1400000-0000-4000-8000-000000000004','2026-10-19','{}',null)$q$,'23514'); -- not a Sunday
select pg_temp.expect_error($q$select public.finalize_weekly_report('f1400000-0000-4000-8000-000000000007','2026-10-18','{}',null)$q$,'23514'); -- no conversation
select pg_temp.expect_error($q$select public.finalize_weekly_report('f1400000-0000-4000-8000-000000000008','2026-10-18','{}',null)$q$,'23514'); -- unacknowledged gap
select pg_temp.expect_error($q$select public.finalize_weekly_report('f1400000-0000-4000-8000-000000000008','2026-10-18','{2026-10-23}',null)$q$,'23514'); -- wrong gap set
select pg_temp.expect_error($q$select public.finalize_weekly_report('f1400000-0000-4000-8000-000000000004','2026-10-18','{}',1)$q$,'PT409'); -- stale revision
select set_config('request.jwt.claim.sub','f1400000-0000-4000-8000-000000000003',true);
select pg_temp.expect_error($q$select public.finalize_weekly_report('f1400000-0000-4000-8000-000000000004','2026-10-18','{}',null)$q$,'42501'); -- unrelated coach
select set_config('request.jwt.claim.sub','f1400000-0000-4000-8000-000000000001',true);
select pg_temp.expect_error($q$select public.finalize_weekly_report('f1400000-0000-4000-8000-000000000004','2026-10-18','{}',null)$q$,'42501'); -- admin
select set_config('request.jwt.claim.sub','f1400000-0000-4000-8000-000000000004',true);
select pg_temp.expect_error($q$select public.finalize_weekly_report('f1400000-0000-4000-8000-000000000004','2026-10-18','{}',null)$q$,'42501'); -- trainee
reset role;
select pg_temp.assert_true((select count(*)=0 from public.weekly_report_finalizations where trainee_id::text like 'f1400000%'),'no rejected attempt was recorded');
set local role authenticated;

-- Acceptance: 0/7, 1/7 and 7/7 screenshots all close; no admin approval exists.
select set_config('request.jwt.claim.sub','f1400000-0000-4000-8000-000000000002',true);
select pg_temp.assert_true((select count(*)=0 from public.alert_resolutions where trainee_id::text like 'f1400000%'),'no administrator approvals');
select public.finalize_weekly_report(('f1400000-0000-4000-8000-00000000000'||n)::uuid,'2026-10-18','{}',null) from generate_series(4,6)n;
select public.finalize_weekly_report('f1400000-0000-4000-8000-000000000008','2026-10-18','{2026-10-24}',null);
select pg_temp.assert_true((select count(*)=4 and bool_and(revision=1 and conversation_status='held' and finalized_by_name='Shots 2')
  and bool_and(reported_days=case trainee_id when 'f1400000-0000-4000-8000-000000000008' then 6 else 7 end and expected_days=7)
  from public.weekly_report_finalizations where trainee_id::text like 'f1400000%'),'0/7, 1/7, 7/7 (and 6/7 acknowledged) closed');
reset role;
select pg_temp.assert_true((select count(*)=4 from public.weekly_report_finalization_events where trainee_id::text like 'f1400000%'),'one audit event per close');
set local role authenticated;
select set_config('request.jwt.claim.sub','f1400000-0000-4000-8000-000000000002',true);

-- Missing screenshots remain visible after closing (status read model).
select pg_temp.assert_true((select count(*) filter(where not (d->>'evidence')::boolean)=7 and x->'finalization'->>'revision'='1'
  from jsonb_array_elements(public.get_weekly_report_statuses('2026-10-18')->'trainees') x,jsonb_array_elements(x->'days') d
  where x->>'trainee_id'='f1400000-0000-4000-8000-000000000004' group by x),'0/7: seven days still without screenshot after closing');
select pg_temp.assert_true((select count(*) filter(where not (d->>'evidence')::boolean)=6
  from jsonb_array_elements(public.get_weekly_report_statuses('2026-10-18')->'trainees') x,jsonb_array_elements(x->'days') d
  where x->>'trainee_id'='f1400000-0000-4000-8000-000000000005'),'1/7: six days still without screenshot after closing');
-- The administrator approval of a missing-screenshot alert is preserved and works after closing.
select set_config('request.jwt.claim.sub','f1400000-0000-4000-8000-000000000001',true);
select public.resolve_alerts('f1400000-0000-4000-8000-000000000005','2026-10-24',array['missing_screenshot'],'Phone lost');
select pg_temp.assert_true((select count(*)=1 from public.alert_resolutions where trainee_id='f1400000-0000-4000-8000-000000000005' and alert_type='missing_screenshot'),'admin approval recorded');
select pg_temp.expect_error($q$select public.resolve_alerts('f1400000-0000-4000-8000-000000000006','2026-10-20',array['missing_screenshot'],'')$q$,'23514'); -- nothing to approve
select pg_temp.expect_error($q$select public.set_daily_evidence('f1400000-0000-4000-8000-000000000004','2026-10-19',null,1)$q$,'42501'); -- admins still cannot edit days

-- Retroactive uploads after closing: trainee (own day) and assigned coach.
select set_config('request.jwt.claim.sub','f1400000-0000-4000-8000-000000000004',true);
insert into storage.objects(bucket_id,name) values('trainee-daily-evidence','f1400000-0000-4000-8000-000000000004/2026-10-19/f1500000-0000-4000-8000-000000000041.png');
select public.set_daily_evidence('f1400000-0000-4000-8000-000000000004','2026-10-19','f1400000-0000-4000-8000-000000000004/2026-10-19/f1500000-0000-4000-8000-000000000041.png',1);
select set_config('request.jwt.claim.sub','f1400000-0000-4000-8000-000000000002',true);
insert into storage.objects(bucket_id,name) values('trainee-daily-evidence','f1400000-0000-4000-8000-000000000004/2026-10-20/f1500000-0000-4000-8000-000000000042.png');
select public.set_daily_evidence('f1400000-0000-4000-8000-000000000004','2026-10-20','f1400000-0000-4000-8000-000000000004/2026-10-20/f1500000-0000-4000-8000-000000000042.png',1);
select pg_temp.assert_true((select count(*)=2 and bool_and(revision=2) and bool_and(updated_by_role=case date when '2026-10-19' then 'trainee' else 'coach' end::public.user_role)
  from public.daily_steps where trainee_id='f1400000-0000-4000-8000-000000000004' and screenshot_path is not null),'retroactive uploads attributed as new revisions');
select pg_temp.assert_true((select count(*)=2 from public.daily_report_revisions where trainee_id='f1400000-0000-4000-8000-000000000004' and screenshot_path is not null),'retroactive uploads in the revision audit');
select pg_temp.assert_true((select revision=1 from public.weekly_report_finalizations where trainee_id='f1400000-0000-4000-8000-000000000004'),'week not reopened or re-closed');
select pg_temp.assert_true((select count(*) filter(where not (d->>'evidence')::boolean)=5 and x->'finalization'->>'revision'='1'
  from jsonb_array_elements(public.get_weekly_report_statuses('2026-10-18')->'trainees') x,jsonb_array_elements(x->'days') d
  where x->>'trainee_id'='f1400000-0000-4000-8000-000000000004' group by x),'warnings updated: five days still missing');
-- Uploads stay limited to authorized users.
select set_config('request.jwt.claim.sub','f1400000-0000-4000-8000-000000000003',true);
select pg_temp.expect_error($q$insert into storage.objects(bucket_id,name) values('trainee-daily-evidence','f1400000-0000-4000-8000-000000000004/2026-10-21/f1500000-0000-4000-8000-000000000043.png')$q$,'42501');
select pg_temp.expect_error($q$select public.set_daily_evidence('f1400000-0000-4000-8000-000000000004','2026-10-21','f1400000-0000-4000-8000-000000000004/2026-10-20/f1500000-0000-4000-8000-000000000042.png',1)$q$,'42501');
select set_config('request.jwt.claim.sub','f1400000-0000-4000-8000-000000000005',true);
select pg_temp.expect_error($q$select public.set_daily_evidence('f1400000-0000-4000-8000-000000000004','2026-10-21','f1400000-0000-4000-8000-000000000004/2026-10-20/f1500000-0000-4000-8000-000000000042.png',1)$q$,'42501');

-- Re-closing after the uploads still works and is audited.
select set_config('request.jwt.claim.sub','f1400000-0000-4000-8000-000000000002',true);
select public.finalize_weekly_report('f1400000-0000-4000-8000-000000000004','2026-10-18','{}',1);
reset role;
select pg_temp.assert_true((select count(*)=2 from public.weekly_report_finalization_events where trainee_id='f1400000-0000-4000-8000-000000000004'),'re-close appends an event');
rollback;
\echo 'PASS optional screenshots: 0/7, 1/7, 7/7 close; warnings persist; retroactive uploads; other rules enforced'
