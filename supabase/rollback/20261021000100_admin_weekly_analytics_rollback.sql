-- Rollback for 20261021000100_admin_weekly_analytics.sql. Function-only; no
-- data is touched. Deploy the previous application first (it never calls
-- get_admin_week_analytics), then run this in one transaction.
begin;
drop function public.get_admin_week_analytics(date,text,integer);
-- Restore the released (pre-delegation) body verbatim.
create or replace function private.admin_trainee_metrics(p_range_days integer, p_coach_id uuid default null, p_trainee_id uuid default null)
returns table(trainee_id uuid,coach_id uuid,full_name text,email text,today_steps integer,today_target integer,last_reported_date date,
 active boolean,reported_days bigint,expected_days bigint,eligible_reported_days bigint,target_reached_days bigint,completion_sum numeric)
language plpgsql stable security invoker set search_path='' as $$
begin
  if (select private.current_role()) is distinct from 'admin'::public.user_role then
    raise exception 'Admin membership required' using errcode='42501';
  end if;
  if p_range_days is null or p_range_days not in (7,30) then
    raise exception 'Invalid range' using errcode='22023';
  end if;
  return query
  with bounds as (select public.business_date() as today,public.business_date()-(p_range_days-1) as start_date),
  trainees as (
    select p.id,p.full_name,p.email,ct.coach_id,
      case when ct.created_at is not null and first_target.date is not null then
        greatest(w.start_date,public.business_date(ct.created_at),first_target.date) end as eligibility_start,
      w.today,w.start_date
    from public.profiles p cross join bounds w
    left join public.coach_trainees ct on ct.trainee_id=p.id
    left join lateral (select min(t.effective_from) as date from public.step_targets t where t.trainee_id=p.id) first_target on true
    where p.role='trainee' and (p_coach_id is null or ct.coach_id=p_coach_id) and (p_trainee_id is null or p.id=p_trainee_id)
  )
  select p.id,p.coach_id,p.full_name,p.email,current_report.steps,current_target.target_steps,last_report.date,
    facts.all_reports>0,facts.reported,
    case when p.eligibility_start is null then 0::bigint else greatest(0,p.today-p.eligibility_start+1)::bigint end,
    facts.eligible,facts.reached,facts.completion_sum
  from trainees p
  left join public.daily_steps current_report on current_report.trainee_id=p.id and current_report.date=p.today
  left join lateral (select t.target_steps from public.step_targets t where t.trainee_id=p.id and t.effective_from<=p.today order by t.effective_from desc limit 1) current_target on true
  left join lateral (select s.date from public.daily_steps s where s.trainee_id=p.id order by s.date desc limit 1) last_report on true
  cross join lateral (
    select count(*) as all_reports,
      count(*) filter(where target.target_steps>0 and s.date>=p.eligibility_start) as reported,
      count(*) filter(where target.target_steps>0) as eligible,
      count(*) filter(where target.target_steps>0 and s.steps>=target.target_steps) as reached,
      coalesce(sum(s.steps::numeric*100/nullif(target.target_steps,0)) filter(where target.target_steps>0),0) as completion_sum
    from public.daily_steps s
    left join lateral (select t.target_steps from public.step_targets t where t.trainee_id=p.id and t.effective_from<=s.date order by t.effective_from desc limit 1) target on true
    where s.trainee_id=p.id and s.date between p.start_date and p.today
  ) facts;
end;
$$;
drop function private.admin_trainee_metrics_window(date,date,uuid,uuid);
commit;
