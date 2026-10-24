-- After the 20261022000200 and 20261022000100 rollbacks: prerequisite and weekly
-- detail functions are gone; tables, data and earlier functions remain.
do $$ begin
  if exists(select 1 from pg_trigger where tgname in ('require_trainee_baseline','activity_baseline_stamp'))
    or exists(select 1 from pg_policies where policyname='evidence_upload_requires_baseline')
    or to_regprocedure('private.require_trainee_baseline()') is not null
    or to_regprocedure('private.trainee_baseline_ready(uuid)') is not null
    or to_regprocedure('public.get_admin_coach_week_detail(uuid,date,integer,text)') is not null
    or to_regprocedure('public.get_admin_trainee_week_analytics(uuid,uuid,date)') is not null then
    raise exception 'FAILED: baseline prerequisite / weekly detail objects still present';
  end if;
  -- Audit columns are kept (no audit history is dropped by the rollback).
  if not exists(select 1 from information_schema.columns where table_schema='public' and table_name='activity_baselines' and column_name='created_by_role')
    or to_regclass('public.activity_baselines') is null
    or to_regprocedure('public.get_admin_week_analytics(date,text,integer)') is null then
    raise exception 'FAILED: rollback removed objects it must keep';
  end if;
end $$;
\echo 'Baseline prerequisite and admin weekly detail rollbacks verified.'
