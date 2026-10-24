-- Local rollback rehearsal: data retained, released (capability 3) rules restored.
begin;
create function pg_temp.assert_true(v boolean,label text) returns void language plpgsql as $$begin if v is distinct from true then raise exception 'FAILED: %',label;end if;end$$;
create function pg_temp.expect_error(q text,expected text) returns void language plpgsql as $$begin begin execute q;exception when others then if sqlstate=expected then return;end if;raise exception 'Expected %, got %: %',expected,sqlstate,sqlerrm;end;raise exception 'Expected rejection: %',q;end$$;
select pg_temp.assert_true((select count(*)=1 from public.daily_steps where trainee_id='d6000000-0000-4000-8000-000000000004' and screenshot_path is null and revision=1),'draft retained');
select pg_temp.assert_true((select count(*)=1 from public.daily_report_revisions where trainee_id='d6000000-0000-4000-8000-000000000004'),'draft revision retained');
select pg_temp.assert_true((select count(*)=1 from public.weekly_coaching_checkins where trainee_id='d6000000-0000-4000-8000-000000000004' and conversation_status='not_held' and not_held_reason='Away'),'conversation retained');
select pg_temp.assert_true((select count(*)=1 from public.weekly_report_finalizations) and (select count(*)=1 from public.weekly_report_finalization_events),'finalization retained');
set local role authenticated;
select set_config('request.jwt.claim.sub','d6000000-0000-4000-8000-000000000002',true);
select pg_temp.assert_true(public.reporting_capabilities()->>'weekly_workflow' is null and (public.reporting_capabilities()->>'version')::int=3,'released capability contract');
select pg_temp.expect_error($q$select public.save_daily_report('d6000000-0000-4000-8000-000000000004',public.business_date(),10,true,false,null,1)$q$,'23514');
select pg_temp.expect_error($q$select public.get_weekly_report_statuses(public.coaching_week_start(public.business_date())-7)$q$,'42501');
rollback;
\echo 'PASS rollback keeps drafts, conversations and finalizations; released evidence rule and capability restored'
