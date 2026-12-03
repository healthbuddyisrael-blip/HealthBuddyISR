begin;

-- Restores the 20261004000100 trigger: every baseline week must have ended.
-- Baselines saved with a future start in the meantime are kept.
create or replace function private.validate_activity_baseline() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare v_days integer; v_average numeric;
begin
  if tg_op = 'UPDATE' then
    raise exception 'Activity baseline is frozen' using errcode = '23514';
  end if;
  if not exists (select 1 from public.profiles where id=new.trainee_id and role='trainee') then
    raise exception 'Baseline must belong to a trainee' using errcode = '23514';
  end if;
  if new.baseline_period_end > public.business_date() then
    raise exception 'Baseline period must have ended' using errcode = '23514';
  end if;
  if new.steps_source = 'historical' then
    select count(*),avg(steps) into v_days,v_average from public.daily_steps
      where trainee_id=new.trainee_id and date between new.baseline_period_start and new.baseline_period_end;
    if v_days <> 7 then
      raise exception 'Seven recorded baseline days required; use manual entry' using errcode = '23514';
    end if;
    new.baseline_average_daily_steps := v_average;
  end if;
  return new;
end $$;
revoke all on function private.validate_activity_baseline() from public, anon, authenticated, service_role;

commit;
