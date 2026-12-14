-- After 20261214000100's rollback: the screenshot gate is back, the capability
-- flag is gone, and nothing was deleted.
begin;
create function pg_temp.assert_true(v boolean,label text) returns void language plpgsql as $$begin if v is distinct from true then raise exception 'FAILED: %',label;end if;end$$;
select pg_temp.assert_true(public.reporting_capabilities()->'optional_screenshots' is null
  and (public.reporting_capabilities()->>'person_delete')='1','capability flag removed, others kept');
select pg_temp.assert_true(pg_get_functiondef('public.finalize_weekly_report(uuid,date,date[],integer)'::regprocedure) like '%Evidence missing for reported days%','screenshot gate restored');
select pg_temp.assert_true(has_function_privilege('authenticated','public.finalize_weekly_report(uuid,date,date[],integer)','execute')
  and not has_function_privilege('anon','public.finalize_weekly_report(uuid,date,date[],integer)','execute'),'grants unchanged');
rollback;
\echo 'PASS 20261214000100 rollback'
