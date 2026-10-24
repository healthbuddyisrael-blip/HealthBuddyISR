begin;

-- Admin program-activity KPIs for an explicit Sunday–Saturday calendar week.
-- Function-only: no table, policy, grant on data, or stored row changes.
-- The existing 7/30-day RPCs keep their signatures and results; the rolling
-- function now delegates to the same windowed calculation so both share one
-- definition. Dates are business dates (Asia/Jerusalem), so DST cannot shift
-- a week boundary.
create function private.admin_trainee_metrics_window(p_start date,p_end date,p_coach_id uuid default null,p_trainee_id uuid default null)
returns table(trainee_id uuid,coach_id uuid,full_name text,email text,today_steps integer,today_target integer,last_reported_date date,
 active boolean,reported_days bigint,expected_days bigint,eligible_reported_days bigint,target_reached_days bigint,completion_sum numeric)
language plpgsql stable security invoker set search_path='' as $$
begin
  if (select private.current_role()) is distinct from 'admin'::public.user_role then
    raise exception 'Admin membership required' using errcode='42501';
  end if;
  if p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end) or p_start>p_end or p_end>public.business_date() then
    raise exception 'Invalid range' using errcode='22023';
  end if;
  return query
  with bounds as (select public.business_date() as today,p_start as start_date,p_end as end_date),
  trainees as (
    select p.id,p.full_name,p.email,ct.coach_id,
      case when ct.created_at is not null and first_target.date is not null then
        greatest(w.start_date,public.business_date(ct.created_at),first_target.date) end as eligibility_start,
      w.today,w.start_date,w.end_date
    from public.profiles p cross join bounds w
    left join public.coach_trainees ct on ct.trainee_id=p.id
    left join lateral (select min(t.effective_from) as date from public.step_targets t where t.trainee_id=p.id) first_target on true
    where p.role='trainee' and (p_coach_id is null or ct.coach_id=p_coach_id) and (p_trainee_id is null or p.id=p_trainee_id)
  )
  select p.id,p.coach_id,p.full_name,p.email,current_report.steps,current_target.target_steps,last_report.date,
    facts.all_reports>0,facts.reported,
    case when p.eligibility_start is null then 0::bigint else greatest(0,p.end_date-p.eligibility_start+1)::bigint end,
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
    where s.trainee_id=p.id and s.date between p.start_date and p.end_date
  ) facts;
end;
$$;
revoke all on function private.admin_trainee_metrics_window(date,date,uuid,uuid) from public,anon,service_role,supabase_auth_admin;
grant execute on function private.admin_trainee_metrics_window(date,date,uuid,uuid) to authenticated;

-- Same checks and results as before: the rolling window ends today.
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
  return query select * from private.admin_trainee_metrics_window(
    public.business_date()-(p_range_days-1),public.business_date(),p_coach_id,p_trainee_id);
end;
$$;

-- Weekly variant of get_admin_coach_analytics. Any past week and the current
-- (incomplete) week are allowed; the current week is measured through today.
-- trainee_count/coach_count are current totals (profiles keep no membership
-- history); activity, reporting and target metrics belong to the week.
create function public.get_admin_week_analytics(p_week_start date,p_search text default '',p_page integer default 1)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_result jsonb; v_end date;
begin
  if (select private.current_role()) is distinct from 'admin'::public.user_role then raise exception 'Admin membership required' using errcode='42501'; end if;
  if p_week_start is null or not isfinite(p_week_start) or extract(dow from p_week_start)<>0
    or p_week_start>public.coaching_week_start(public.business_date())
    or p_page is null or p_page<1 or p_search is null or length(p_search)>200 then
    raise exception 'Invalid query' using errcode='22023';
  end if;
  v_end:=least(p_week_start+6,public.business_date());
  with facts as materialized (select * from private.admin_trainee_metrics_window(p_week_start,v_end)),
  coaches as materialized (select p.id,p.full_name,p.email from public.profiles p where p.role='coach' and (p_search='' or strpos(lower(p.full_name),lower(btrim(p_search)))>0 or strpos(lower(p.email),lower(btrim(p_search)))>0)),
  page as (select * from coaches order by full_name,id limit 25 offset (p_page::bigint-1)*25),
  coach_rows as (
    select p.id,p.full_name,jsonb_build_object('coach_id',p.id,'full_name',p.full_name,'email',p.email) ||
      private.admin_metric_values(count(f.trainee_id),count(f.trainee_id) filter(where f.active),coalesce(sum(f.reported_days),0)::bigint,coalesce(sum(f.expected_days),0)::bigint,coalesce(sum(f.eligible_reported_days),0)::bigint,coalesce(sum(f.target_reached_days),0)::bigint,coalesce(sum(f.completion_sum),0)) as value
    from page p left join facts f on f.coach_id=p.id group by p.id,p.full_name,p.email
  ), summary as (
    select private.admin_metric_values(count(*),count(*) filter(where active),coalesce(sum(reported_days),0)::bigint,coalesce(sum(expected_days),0)::bigint,coalesce(sum(eligible_reported_days),0)::bigint,coalesce(sum(target_reached_days),0)::bigint,coalesce(sum(completion_sum),0)) as value from facts
  )
  select jsonb_build_object('today',public.business_date(),'week_start',p_week_start,'week_end',p_week_start+6,
    'window_end',v_end,'complete',p_week_start+6<public.business_date(),
    'summary',(select value from summary)||jsonb_build_object('coach_count',(select count(*) from public.profiles where role='coach')),
    'total',(select count(*) from coaches),'coaches',coalesce((select jsonb_agg(value order by full_name,id) from coach_rows),'[]'::jsonb)) into v_result;
  return v_result;
end;
$$;
revoke all on function public.get_admin_week_analytics(date,text,integer) from public,anon,service_role,supabase_auth_admin;
grant execute on function public.get_admin_week_analytics(date,text,integer) to authenticated;
commit;
