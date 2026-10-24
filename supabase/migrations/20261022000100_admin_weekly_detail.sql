begin;

-- Calendar-week versions of the admin student-companion detail and trainee
-- analytics. Function-only; they reuse private.admin_trainee_metrics_window
-- (20261021000100) so every admin screen shares one definition. The released
-- 7/30-day functions stay for the previously deployed application.
create function public.get_admin_coach_week_detail(p_coach_id uuid,p_week_start date,p_page integer default 1,p_search text default '')
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_coach public.profiles%rowtype; v_result jsonb; v_end date;
begin
  if (select private.current_role()) is distinct from 'admin'::public.user_role then raise exception 'Admin membership required' using errcode='42501'; end if;
  if p_week_start is null or not isfinite(p_week_start) or extract(dow from p_week_start)<>0
    or p_week_start>public.coaching_week_start(public.business_date())
    or p_page is null or p_page<1 or p_search is null or length(p_search)>200 then
    raise exception 'Invalid query' using errcode='22023';
  end if;
  select * into v_coach from public.profiles where id=p_coach_id and role='coach';
  if not found then return null; end if;
  v_end:=least(p_week_start+6,public.business_date());
  with facts as materialized (select * from private.admin_trainee_metrics_window(p_week_start,v_end,p_coach_id)),
  matched as (select * from facts where p_search='' or strpos(lower(full_name),lower(btrim(p_search)))>0 or strpos(lower(email),lower(btrim(p_search)))>0),
  page as (select * from matched order by full_name,trainee_id limit 25 offset (p_page::bigint-1)*25),
  summary as (select private.admin_metric_values(count(*),count(*) filter(where active),coalesce(sum(reported_days),0)::bigint,coalesce(sum(expected_days),0)::bigint,coalesce(sum(eligible_reported_days),0)::bigint,coalesce(sum(target_reached_days),0)::bigint,coalesce(sum(completion_sum),0)) as value from facts)
  select jsonb_build_object('today',public.business_date(),'week_start',p_week_start,'week_end',p_week_start+6,
    'window_end',v_end,'complete',p_week_start+6<public.business_date(),
    'coach',jsonb_build_object('coach_id',v_coach.id,'full_name',v_coach.full_name,'email',v_coach.email)||(select value from summary),
    'total',(select count(*) from matched),'trainees',coalesce((select jsonb_agg(jsonb_build_object('trainee_id',p.trainee_id,'full_name',p.full_name,'today_steps',p.today_steps,'today_target',p.today_target,'last_reported_date',p.last_reported_date)||private.admin_metric_values(1,case when p.active then 1 else 0 end,p.reported_days,p.expected_days,p.eligible_reported_days,p.target_reached_days,p.completion_sum) order by p.full_name,p.trainee_id) from page p),'[]'::jsonb)) into v_result;
  return v_result;
end;
$$;

create function public.get_admin_trainee_week_analytics(p_coach_id uuid,p_trainee_id uuid,p_week_start date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_result jsonb; v_end date;
begin
  if (select private.current_role()) is distinct from 'admin'::public.user_role then raise exception 'Admin membership required' using errcode='42501'; end if;
  if p_week_start is null or not isfinite(p_week_start) or extract(dow from p_week_start)<>0
    or p_week_start>public.coaching_week_start(public.business_date()) then
    raise exception 'Invalid query' using errcode='22023';
  end if;
  v_end:=least(p_week_start+6,public.business_date());
  select jsonb_build_object('trainee_id',f.trainee_id,'full_name',f.full_name,'today',public.business_date(),
    'week_start',p_week_start,'week_end',p_week_start+6,'window_end',v_end,'complete',p_week_start+6<public.business_date())
    ||private.admin_metric_values(1,case when f.active then 1 else 0 end,f.reported_days,f.expected_days,f.eligible_reported_days,f.target_reached_days,f.completion_sum)
  into v_result from private.admin_trainee_metrics_window(p_week_start,v_end,p_coach_id,p_trainee_id) f
  where f.coach_id=p_coach_id and f.trainee_id=p_trainee_id and exists(select 1 from public.profiles where id=p_coach_id and role='coach');
  return v_result;
end;
$$;
revoke all on function public.get_admin_coach_week_detail(uuid,date,integer,text),public.get_admin_trainee_week_analytics(uuid,uuid,date) from public,anon,service_role,supabase_auth_admin;
grant execute on function public.get_admin_coach_week_detail(uuid,date,integer,text),public.get_admin_trainee_week_analytics(uuid,uuid,date) to authenticated;
commit;
