-- Isolated PostgreSQL only. All fixture/clock mutations roll back.
-- Universal alert resolution (coach_attention, earlier overdue calls)
-- and the optional screenshot-verification policy (20261026000100).
begin;
create function pg_temp.assert_true(v boolean,label text) returns void language plpgsql as $$begin if v is distinct from true then raise exception 'FAILED: %',label;end if;end$$;
create function pg_temp.expect_error(q text,expected text) returns void language plpgsql as $$begin begin execute q;exception when others then if sqlstate=expected then return;end if;raise exception 'Expected %, got %: %',expected,sqlstate,sqlerrm;end;raise exception 'Expected rejection: %',q;end$$;
create function pg_temp.row_of(p_week date,p_suffix text) returns jsonb language sql as $$
  select t from jsonb_array_elements(public.get_weekly_coaching_overview(p_week,'all',1)->'trainees') t where t->>'trainee_id' like '%'||p_suffix$$;
create or replace function public.business_date(p_timestamp timestamptz default statement_timestamp()) returns date language sql stable security invoker set search_path='' as $$select date '2026-10-25'$$;
-- 1 admin, 2 coach, 3 other coach, 4 trainee (coach 2, flagged), 6 trainee (coach 2, no calls), 7 trainee (coach 3).
insert into auth.users(id,email,email_confirmed_at) select ('e9000000-0000-4000-8000-00000000000'||n)::uuid,'coverage-'||n||'@example.test',now() from unnest(array[1,2,3,4,6,7])n;
insert into public.profiles(id,email,full_name,role) select id,email,'User '||right(id::text,1),case right(id::text,1) when '1' then 'admin' when '2' then 'coach' when '3' then 'coach' else 'trainee' end::public.user_role from auth.users where id::text like 'e9000000%';
insert into public.coach_trainees(coach_id,trainee_id) values('e9000000-0000-4000-8000-000000000002','e9000000-0000-4000-8000-000000000004'),
 ('e9000000-0000-4000-8000-000000000002','e9000000-0000-4000-8000-000000000006'),('e9000000-0000-4000-8000-000000000003','e9000000-0000-4000-8000-000000000007');
insert into public.pilot_participants(trainee_id,starts_on,created_by) values('e9000000-0000-4000-8000-000000000004','2026-10-04','e9000000-0000-4000-8000-000000000001'),
 ('e9000000-0000-4000-8000-000000000006','2026-10-04','e9000000-0000-4000-8000-000000000001');
set local role authenticated;
select set_config('request.jwt.claim.sub','e9000000-0000-4000-8000-000000000001',true);
select public.create_activity_baseline(('e9000000-0000-4000-8000-00000000000'||n)::uuid,'2026-10-04','2026-12-31',3000,1,0) from unnest(array[4,6]) n;
select pg_temp.assert_true((select (public.reporting_capabilities()->>'alert_coverage')::int=1),'capability flag');

-- Coach attention requests on two different reporting weeks (two occurrences).
select set_config('request.jwt.claim.sub','e9000000-0000-4000-8000-000000000002',true);
select public.save_weekly_checkin('e9000000-0000-4000-8000-000000000004','2026-10-04',true,'2026-10-06','ok','knee','rest','6000',true,'Knee pain');
select public.save_weekly_checkin('e9000000-0000-4000-8000-000000000004','2026-10-11',true,'2026-10-13','ok','none','walk','7000',true,'Schedule');
select public.save_weekly_conversation('e9000000-0000-4000-8000-000000000004','2026-10-18','held','2026-10-25','phone',15,'Walks','Rain','8000',false,'',null,null);
select public.save_daily_report('e9000000-0000-4000-8000-000000000004',d::date,5000,false,true,null,null) from generate_series('2026-10-18'::date,'2026-10-24','1 day') d;
create temp table checkins_before as select * from public.weekly_coaching_checkins;

select set_config('request.jwt.claim.sub','e9000000-0000-4000-8000-000000000001',true);
select pg_temp.assert_true((select r->>'attention_week'='2026-10-11' and r->>'attention_reason'='Schedule' and (r->>'needs_attention')::boolean
  from pg_temp.row_of('2026-10-18','4') r),'latest coach request is actionable');
-- Admin-only at the database boundary; trainees cannot write either.
select set_config('request.jwt.claim.sub','e9000000-0000-4000-8000-000000000002',true);
select pg_temp.expect_error($q$select public.resolve_alerts('e9000000-0000-4000-8000-000000000004','2026-10-11',array['coach_attention'],'')$q$,'42501');
select set_config('request.jwt.claim.sub','e9000000-0000-4000-8000-000000000004',true);
select pg_temp.expect_error($q$select public.resolve_alerts('e9000000-0000-4000-8000-000000000004','2026-10-11',array['coach_attention'],'')$q$,'42501');
select set_config('request.jwt.claim.sub','e9000000-0000-4000-8000-000000000001',true);
-- Only an existing request can be resolved; identity is the reporting-week Sunday.
select pg_temp.expect_error($q$select public.resolve_alerts('e9000000-0000-4000-8000-000000000004','2026-10-18',array['coach_attention'],'')$q$,'23514');
select pg_temp.expect_error($q$select public.resolve_alerts('e9000000-0000-4000-8000-000000000004','2026-10-12',array['coach_attention'],'')$q$,'23514');
select public.resolve_alerts('e9000000-0000-4000-8000-000000000004','2026-10-11',array['coach_attention'],'Called the coach');
select pg_temp.assert_true((select source_id=(select id from public.weekly_coaching_checkins where trainee_id::text like 'e9%4' and week_start='2026-10-11')
  and reason='Called the coach' and resolved_by_name='User 1' from public.alert_resolutions where alert_type='coach_attention' and occurrence_date='2026-10-11'),'audit row with source check-in');
-- The other (older) request is a distinct occurrence and still alerts.
select pg_temp.assert_true((select r->>'attention_week'='2026-10-04' and (r->>'needs_attention')::boolean from pg_temp.row_of('2026-10-18','4') r),'older distinct request still actionable');
-- Idempotent retry: no change.
create temp table resolved_once as select * from public.alert_resolutions;
select public.resolve_alerts('e9000000-0000-4000-8000-000000000004','2026-10-11',array['coach_attention'],'different');
select pg_temp.assert_true(not exists(select * from public.alert_resolutions except select * from resolved_once)
  and (select count(*) from public.alert_resolutions)=(select count(*) from resolved_once),'retry changes nothing');
select public.resolve_alerts('e9000000-0000-4000-8000-000000000004','2026-10-04',array['coach_attention'],'');
select pg_temp.assert_true((select r->'attention_week'='null'::jsonb and not (r->>'needs_attention')::boolean from pg_temp.row_of('2026-10-18','4') r),'all requests resolved: no attention');
-- Earlier weeks recalculate to the same state (no regeneration).
select pg_temp.assert_true((select r->'attention_week'='null'::jsonb from pg_temp.row_of('2026-10-11','4') r),'resolved on every recalculated week');
-- Underlying coach records are untouched.
select pg_temp.assert_true(not exists(select * from public.weekly_coaching_checkins except select * from checkins_before)
  and not exists(select * from checkins_before except select * from public.weekly_coaching_checkins),'check-ins unchanged (flag still recorded)');

-- Earlier overdue calls: each missing week is its own resolvable occurrence.
select pg_temp.assert_true((select r->>'prior_overdue_week'='2026-10-11' and (r->>'prior_call_overdue')::boolean from pg_temp.row_of('2026-10-25','6') r),'latest overdue earlier week exposed');
select public.resolve_alerts('e9000000-0000-4000-8000-000000000006','2026-10-11',array['missing_conversation'],'');
select pg_temp.assert_true((select r->>'prior_overdue_week'='2026-10-04' from pg_temp.row_of('2026-10-25','6') r),'next older overdue week still alerts');
select public.resolve_alerts('e9000000-0000-4000-8000-000000000006','2026-10-04',array['missing_conversation'],'');
select pg_temp.assert_true((select not (r->>'prior_call_overdue')::boolean and r->'prior_overdue_week'='null'::jsonb from pg_temp.row_of('2026-10-25','6') r),'all earlier gaps resolved');
-- The fact stays: the call is still missing and compliance is unchanged; only the actionable count drops.
select pg_temp.assert_true((select (r->>'call_missing')::boolean and (r->>'call_resolved_by_admin')::boolean from pg_temp.row_of('2026-10-11','6') r),'call still missing, resolved');
select pg_temp.assert_true((select (s->>'calls_missing')::int=1 and (s->>'calls_missing_open')::int=0 and (s->>'compliance_percentage')::numeric=50
  from (select public.get_weekly_coaching_overview('2026-10-11','all',1)->'summary' s) x),'counters: fact vs open');
select pg_temp.assert_true((select count(*)=0 from public.weekly_coaching_checkins where trainee_id::text like 'e9%6'),'no call fabricated');

-- Visibility: trainees never see these; only the assigned coach does.
select set_config('request.jwt.claim.sub','e9000000-0000-4000-8000-000000000004',true);
select pg_temp.assert_true((select count(*)=0 from public.alert_resolutions),'trainee sees no oversight resolutions');
select set_config('request.jwt.claim.sub','e9000000-0000-4000-8000-000000000003',true);
select pg_temp.assert_true((select count(*)=0 from public.alert_resolutions),'unrelated coach sees nothing');
select pg_temp.expect_error($q$select public.get_weekly_coaching_overview('2026-10-18','all',1)$q$,'42501');
select set_config('request.jwt.claim.sub','e9000000-0000-4000-8000-000000000002',true);
select pg_temp.assert_true((select count(*)=4 and bool_and(trainee_id::text like '%4' or trainee_id::text like '%6') from public.alert_resolutions),'assigned coach sees own trainees');
select pg_temp.expect_error($q$update public.alert_resolutions set reason='x'$q$,'42501');
select pg_temp.expect_error($q$delete from public.alert_resolutions$q$,'42501');

-- Optional screenshot verification: configuration-controlled, default off.
select pg_temp.assert_true((select (public.reporting_capabilities()->>'evidence_review_required')::boolean=false),'verification not required by default');
reset role;
select pg_temp.assert_true((select not evidence_review_required from public.daily_reporting_config),'stored policy');
update public.daily_reporting_config set evidence_review_required=true;
set local role authenticated;
select pg_temp.assert_true((select (public.reporting_capabilities()->>'evidence_review_required')::boolean),'policy can be re-enabled');
-- Clients cannot change the policy.
select pg_temp.expect_error($q$update public.daily_reporting_config set evidence_review_required=false$q$,'42501');
rollback;
