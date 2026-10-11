begin;

-- PostgREST 14 retries serialization_failure indefinitely. Optimistic revision
-- conflicts are business conflicts, not retryable database serialization errors.
-- Keep existing function signatures, permissions, ownership and all other logic.
do $$
declare signature text; definition text;
begin
  foreach signature in array array[
    'private.pilot_daily_write_guard()',
    'public.save_daily_report(uuid,date,integer,boolean,boolean,text,integer)',
    'private.review_current_revision()',
    'public.save_pilot_weekly_report(jsonb,integer)'
  ] loop
    definition := pg_get_functiondef(signature::regprocedure);
    definition := replace(definition, 'errcode=''40001''', 'errcode=''PT409''');
    definition := replace(definition, 'errcode = ''40001''', 'errcode = ''PT409''');
    if position('40001' in definition) > 0 then
      raise exception 'Unconverted reporting conflict in %', signature;
    end if;
    execute definition;
  end loop;
end $$;

alter table public.daily_reporting_config drop constraint daily_reporting_config_schema_version_check;
update public.daily_reporting_config set schema_version=3;
alter table public.daily_reporting_config add constraint daily_reporting_config_schema_version_check check(schema_version=3);

notify pgrst, 'reload schema';
commit;
