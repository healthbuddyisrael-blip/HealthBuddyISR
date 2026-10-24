-- After supabase/rollback/20261021000100_admin_weekly_analytics_rollback.sql.
do $$ begin
  if to_regprocedure('public.get_admin_week_analytics(date,text,integer)') is not null
    or to_regprocedure('private.admin_trainee_metrics_window(date,date,uuid,uuid)') is not null then
    raise exception 'FAILED: weekly analytics functions still present';
  end if;
  if pg_get_functiondef('private.admin_trainee_metrics(integer,uuid,uuid)'::regprocedure) like '%admin_trainee_metrics_window%'
    or to_regprocedure('public.get_admin_coach_analytics(integer,text,integer)') is null then
    raise exception 'FAILED: released 7/30-day analytics not restored';
  end if;
end $$;
\echo 'Admin weekly analytics rollback restored the released 7/30-day functions.'
