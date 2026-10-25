-- Rollback for 20261025000100_alert_lifecycle.sql. Generated from the released
-- definitions (20261004000200/000300, 20261020000100). Data-preserving: the
-- alert_resolutions rows are kept (read-only, no RPC) for a later re-apply.
-- Redeploy the previous application first; it never reads the new objects.
begin;
create or replace function public.save_weekly_conversation(p_trainee_id uuid,p_reporting_week date,p_status text,p_call_date date,
  p_method text,p_duration integer,p_what_worked text,p_difficulties text,p_next_week_goal text,p_medical_issue boolean,
  p_note text,p_not_held_reason text,p_expected_revision integer default null)
returns public.weekly_coaching_checkins language plpgsql security invoker set search_path='' as $$
declare v public.weekly_coaching_checkins; v_week date; v_held boolean;
begin
  if (select private.current_role()) is distinct from 'coach'::public.user_role or not private.is_assigned_trainee(p_trainee_id) then
    raise exception 'Assigned coach required' using errcode='42501';
  end if;
  if p_reporting_week is null or not isfinite(p_reporting_week) or extract(dow from p_reporting_week)<>0
    or p_reporting_week+6>=public.business_date() then
    raise exception 'Completed reporting week required' using errcode='23514';
  end if;
  if p_status is null or p_status not in('held','not_held') then raise exception 'Conversation status required' using errcode='23514'; end if;
  v_week:=p_reporting_week+7; v_held:=p_status='held';
  if v_held and (p_call_date is null or p_call_date<v_week or p_call_date>v_week+6 or p_call_date>public.business_date()) then
    raise exception 'Conversation date must be in the week after the reporting week' using errcode='23514';
  end if;
  select * into v from public.weekly_coaching_checkins where trainee_id=p_trainee_id and week_start=v_week for update;
  if (found and p_expected_revision is distinct from v.revision) or (not found and p_expected_revision is not null) then
    raise exception 'Conversation changed; reload' using errcode='PT409';
  end if;
  if v.id is null then
    insert into public.weekly_coaching_checkins(trainee_id,coach_id,week_start,call_completed,call_date,difficulties,next_week_goal,
      conversation_status,conversation_method,duration_minutes,what_worked,medical_issue,additional_note,not_held_reason)
    values(p_trainee_id,(select auth.uid()),v_week,v_held,case when v_held then p_call_date end,
      case when v_held then btrim(coalesce(p_difficulties,'')) else '' end,case when v_held then btrim(coalesce(p_next_week_goal,'')) else '' end,
      p_status,case when v_held then p_method end,case when v_held then p_duration end,
      case when v_held then btrim(coalesce(p_what_worked,'')) else '' end,case when v_held then p_medical_issue end,
      btrim(coalesce(p_note,'')),case when v_held then '' else btrim(coalesce(p_not_held_reason,'')) end)
    on conflict(trainee_id,week_start) do nothing returning * into v;
    if v.id is null then raise exception 'Concurrent conversation creation; reload' using errcode='PT409'; end if;
  else
    update public.weekly_coaching_checkins set call_completed=v_held,call_date=case when v_held then p_call_date end,
      difficulties=case when v_held then btrim(coalesce(p_difficulties,'')) else '' end,
      next_week_goal=case when v_held then btrim(coalesce(p_next_week_goal,'')) else '' end,
      conversation_status=p_status,conversation_method=case when v_held then p_method end,
      duration_minutes=case when v_held then p_duration end,
      what_worked=case when v_held then btrim(coalesce(p_what_worked,'')) else '' end,
      medical_issue=case when v_held then p_medical_issue end,additional_note=btrim(coalesce(p_note,'')),
      not_held_reason=case when v_held then '' else btrim(coalesce(p_not_held_reason,'')) end
    where id=v.id returning * into v;
    if v.id is null then raise exception 'Only the documenting coach can edit this conversation' using errcode='42501'; end if;
  end if;
  return v;
end $$;
create or replace function public.finalize_weekly_report(p_trainee_id uuid,p_week_start date,p_acknowledged_missing date[],p_expected_revision integer default null)
returns public.weekly_report_finalizations language plpgsql security definer set search_path='' as $$
declare v public.weekly_report_finalizations; m public.pilot_participants; c public.weekly_coaching_checkins;
  v_first date; v_last date; v_expected integer; v_reported integer; v_missing_evidence date[]; v_unreported date[];
  v_ack date[]:=coalesce(p_acknowledged_missing,'{}'); v_conversation text; v_name text;
begin
  if (select private.current_role()) is distinct from 'coach'::public.user_role then raise exception 'Assigned coach required' using errcode='42501'; end if;
  perform 1 from public.coach_trainees where trainee_id=p_trainee_id and coach_id=(select auth.uid()) for share;
  if not found then raise exception 'Assigned coach required' using errcode='42501'; end if;
  if p_week_start is null or not isfinite(p_week_start) or extract(dow from p_week_start)<>0 or p_week_start+6>=public.business_date() then
    raise exception 'Completed reporting week required' using errcode='23514';
  end if;
  select * into m from public.pilot_participants where trainee_id=p_trainee_id and starts_on<=p_week_start+6
    and (ends_on is null or ends_on>=p_week_start) for share;
  if not found then raise exception 'Reporting period required' using errcode='23514'; end if;
  v_first:=greatest(p_week_start,m.starts_on); v_last:=least(p_week_start+6,coalesce(m.ends_on,p_week_start+6));
  perform 1 from public.daily_steps where trainee_id=p_trainee_id and date between p_week_start and p_week_start+6 for share;
  v_expected:=v_last-v_first+1;
  select count(*),coalesce(array_agg(date order by date) filter(where screenshot_path is null),'{}')
    into v_reported,v_missing_evidence from public.daily_steps where trainee_id=p_trainee_id and date between v_first and v_last;
  if cardinality(v_missing_evidence)>0 then
    raise exception 'Evidence missing for reported days' using errcode='23514',detail=array_to_string(v_missing_evidence,',');
  end if;
  v_unreported:=array(select d::date from generate_series(v_first::timestamp,v_last::timestamp,interval '1 day') d
    where not exists(select 1 from public.daily_steps s where s.trainee_id=p_trainee_id and s.date=d::date) order by 1);
  if not (v_unreported<@v_ack and v_ack<@v_unreported) then
    raise exception 'Unreported days must be acknowledged' using errcode='23514',detail=array_to_string(v_unreported,',');
  end if;
  select * into c from public.weekly_coaching_checkins where trainee_id=p_trainee_id and week_start=p_week_start+7 for share;
  v_conversation:=case when c.conversation_status is not null then c.conversation_status when c.call_completed then 'held' end;
  if v_conversation is null then raise exception 'Weekly conversation documentation required' using errcode='23514'; end if;
  select * into v from public.weekly_report_finalizations where trainee_id=p_trainee_id and week_start=p_week_start for update;
  if (found and p_expected_revision is distinct from v.revision) or (not found and p_expected_revision is not null) then
    raise exception 'Weekly report changed; reload' using errcode='PT409';
  end if;
  select full_name into v_name from public.profiles where id=(select auth.uid());
  if v.trainee_id is null then
    insert into public.weekly_report_finalizations(trainee_id,week_start,finalized_by,finalized_by_name,expected_days,reported_days,acknowledged_missing_dates,conversation_status)
    values(p_trainee_id,p_week_start,(select auth.uid()),v_name,v_expected,v_reported,v_unreported,v_conversation)
    on conflict(trainee_id,week_start) do nothing returning * into v;
    if v.trainee_id is null then raise exception 'Concurrent finalization; reload' using errcode='PT409'; end if;
  else
    update public.weekly_report_finalizations set revision=revision+1,finalized_by=(select auth.uid()),finalized_by_name=v_name,
      finalized_at=statement_timestamp(),expected_days=v_expected,reported_days=v_reported,
      acknowledged_missing_dates=v_unreported,conversation_status=v_conversation
    where trainee_id=p_trainee_id and week_start=p_week_start returning * into v;
  end if;
  insert into public.weekly_report_finalization_events(trainee_id,week_start,revision,finalized_by,finalized_by_name,finalized_at,expected_days,reported_days,acknowledged_missing_dates,conversation_status)
  values(v.trainee_id,v.week_start,v.revision,v.finalized_by,v.finalized_by_name,v.finalized_at,v.expected_days,v.reported_days,v.acknowledged_missing_dates,v.conversation_status);
  return v;
end $$;
create or replace function public.get_weekly_report_statuses(p_week_start date,p_coach_id uuid default null)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
  if not coalesce((select private.current_role()) in('admin','coach'),false) then raise exception 'Coach or admin required' using errcode='42501'; end if;
  if p_week_start is null or not isfinite(p_week_start) or extract(dow from p_week_start)<>0
    or p_week_start>public.coaching_week_start(public.business_date()) then
    raise exception 'Invalid week' using errcode='22023';
  end if;
  select coalesce(jsonb_agg(row_data order by row_data->>'trainee_name',row_data->>'trainee_id'),'[]'::jsonb) into result from (
    select jsonb_build_object(
      'trainee_id',m.trainee_id,'trainee_name',p.full_name,'coach_id',ct.coach_id,'coach_name',c.full_name,
      'starts_on',m.starts_on,'ends_on',m.ends_on,
      'days',coalesce((select jsonb_agg(jsonb_build_object('date',d.date,'steps',d.steps,'evidence',d.screenshot_path is not null,
          'strength',d.strength_workout_completed,'aerobic',d.cardio_workout_completed,'updated_at',d.updated_at) order by d.date)
        from public.daily_steps d where d.trainee_id=m.trainee_id and d.date between p_week_start and p_week_start+6),'[]'::jsonb),
      'step_target',public.get_step_target(m.trainee_id,least(p_week_start+6,public.business_date())),
      'conversation',case when h.id is null then null else jsonb_build_object('status',h.conversation_status,'call_completed',h.call_completed,
        'call_date',h.call_date,'medical_issue',h.medical_issue,'not_held_reason',h.not_held_reason,'updated_at',h.updated_at,'revision',h.revision) end,
      'finalization',case when f.trainee_id is null then null else jsonb_build_object('revision',f.revision,'finalized_at',f.finalized_at,
        'finalized_by_name',f.finalized_by_name,'reported_days',f.reported_days,'expected_days',f.expected_days,
        'conversation_status',f.conversation_status) end) as row_data
    from public.pilot_participants m join public.profiles p on p.id=m.trainee_id
    left join public.coach_trainees ct on ct.trainee_id=m.trainee_id left join public.profiles c on c.id=ct.coach_id
    left join public.weekly_coaching_checkins h on h.trainee_id=m.trainee_id and h.week_start=p_week_start+7
    left join public.weekly_report_finalizations f on f.trainee_id=m.trainee_id and f.week_start=p_week_start
    where m.starts_on<=p_week_start+6 and (m.ends_on is null or m.ends_on>=p_week_start)
      and ((select private.current_role())='admin' or private.is_assigned_trainee(m.trainee_id))
      and (p_coach_id is null or ct.coach_id=p_coach_id)
  ) x;
  return jsonb_build_object('week_start',p_week_start,'today',public.business_date(),'trainees',result);
end $$;
create or replace function public.get_weekly_alerts(p_since date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
  if (select private.current_role()) is distinct from 'admin'::public.user_role then raise exception 'Admin required' using errcode='42501'; end if;
  if p_since is null or not isfinite(p_since) then raise exception 'Invalid date' using errcode='22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('trainee_id',h.trainee_id,'trainee_name',p.full_name,'coach_name',c.full_name,
      'reporting_week',h.week_start-7,'kind',case when h.medical_issue then 'medical' else 'not_held' end,
      'not_held_reason',h.not_held_reason,'call_date',h.call_date,'updated_at',h.updated_at)
      order by h.week_start desc,h.medical_issue desc,p.full_name)
    from public.weekly_coaching_checkins h join public.profiles p on p.id=h.trainee_id
    left join public.profiles c on c.id=h.coach_id
    where h.week_start>=p_since and (h.medical_issue or h.conversation_status='not_held')),'[]'::jsonb);
end $$;

create or replace function public.get_weekly_coaching_overview(p_week_start date default public.coaching_week_start(public.business_date()),
  p_filter text default 'all',p_page integer default 1)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_result jsonb;
begin
  if (select private.current_role()) is distinct from 'admin'::public.user_role then
    raise exception 'Admin required' using errcode='42501';
  end if;
  if p_week_start is null or not isfinite(p_week_start) or extract(dow from p_week_start)<>0
    or p_week_start>public.coaching_week_start(public.business_date()) or p_filter is null
    or p_filter not in ('all','missing','attention','completed') or p_page is null or p_page<1 then
    raise exception 'Invalid weekly query' using errcode='22023';
  end if;
  with facts as materialized (
    select f.*,last_call.call_date as last_call_date,goal.next_week_goal as current_goal,
      attention.week_start as attention_week,attention.admin_attention_reason as attention_reason,
      attention.id as attention_checkin_id,public.get_step_target(f.trainee_id,least(p_week_start+6,public.business_date())) as step_target,
      exists(select 1 from public.weekly_coaching_compliance previous where previous.trainee_id=f.trainee_id
        and previous.week_start<p_week_start and not previous.call_completed) as prior_call_overdue,
      greatest(0,least(p_week_start+6,public.business_date())-greatest(coalesce(b.program_start,public.business_date(p.created_at)),least(p_week_start+6,public.business_date())-6)+1)
        -(select count(*) from public.daily_steps s where s.trainee_id=f.trainee_id and s.date between
          greatest(coalesce(b.program_start,public.business_date(p.created_at)),least(p_week_start+6,public.business_date())-6)
          and least(p_week_start+6,public.business_date())) as missing_report_days
    from public.weekly_coaching_compliance f
    join public.profiles p on p.id=f.trainee_id
    left join public.activity_baselines b on b.trainee_id=f.trainee_id
    left join lateral (select h.call_date from public.weekly_coaching_checkins h where h.trainee_id=f.trainee_id
      and h.call_completed and public.coaching_week_start(coalesce(h.call_date,h.week_start))<=p_week_start order by h.call_date desc limit 1) last_call on true
    left join lateral (select h.next_week_goal from public.weekly_coaching_checkins h where h.trainee_id=f.trainee_id
      and h.call_completed and public.coaching_week_start(coalesce(h.call_date,h.week_start))<=p_week_start order by public.coaching_week_start(coalesce(h.call_date,h.week_start)) desc,h.call_date desc nulls last,h.week_start desc limit 1) goal on true
    left join lateral (select h.id,h.week_start,h.admin_attention_reason from public.weekly_coaching_checkins h
      where h.trainee_id=f.trainee_id and h.admin_attention_required and public.coaching_week_start(coalesce(h.call_date,h.week_start))<=p_week_start order by public.coaching_week_start(coalesce(h.call_date,h.week_start)) desc,h.call_date desc nulls last,h.week_start desc limit 1) attention on true
    where f.week_start=p_week_start
  ), marked as materialized (
    select f.*,not call_completed as call_missing,
      (not call_completed and week_end<public.business_date()) as call_overdue,
      not call_completed or prior_call_overdue or coach_id is null or attention_week is not null or missing_report_days>=3 as needs_attention
    from facts f
  ), matched as (
    select * from marked where p_filter='all' or (p_filter='missing' and call_missing)
      or (p_filter='completed' and call_completed) or (p_filter='attention' and needs_attention)
  ), page as (
    select * from matched order by needs_attention desc,call_missing desc,trainee_name,trainee_id
    limit 25 offset (p_page::bigint-1)*25
  )
  select jsonb_build_object('week_start',p_week_start,'week_end',p_week_start+6,
    'summary',jsonb_build_object('active_trainees',(select count(*) from marked),
      'calls_completed',(select count(*) from marked where call_completed),
      'calls_missing',(select count(*) from marked where call_missing),
      'attention_cases',(select count(*) from marked where needs_attention),
      'compliance_percentage',(select 100.0*(count(*) filter(where call_completed))/nullif(count(*),0) from marked)),
    'total',(select count(*) from matched),
    'trainees',coalesce((select jsonb_agg(to_jsonb(f) order by needs_attention desc,call_missing desc,trainee_name,trainee_id) from page f),'[]'::jsonb))
  into v_result;
  return v_result;
end $$;

-- The compliance view loses its two appended columns, so it is recreated.
drop view public.weekly_coaching_compliance;
create or replace view public.weekly_coaching_compliance with (security_invoker=true) as
select p.id as trainee_id,p.full_name as trainee_name,ct.coach_id,c.full_name as coach_name,
  w.week_start,w.week_start+6 as week_end,coalesce(h.call_completed,false) as call_completed,
  h.call_date,h.next_week_goal,h.admin_attention_required,h.admin_attention_reason,h.id as checkin_id
from public.profiles p
left join public.coach_trainees ct on ct.trainee_id=p.id
left join public.profiles c on c.id=ct.coach_id
left join public.activity_baselines b on b.trainee_id=p.id
cross join lateral (
  select d::date as week_start from generate_series(
    public.coaching_week_start(coalesce(b.program_start,public.business_date(p.created_at)))::timestamp,
    public.coaching_week_start(least(coalesce(b.program_end,public.business_date()),public.business_date()))::timestamp,
    interval '7 days') d
) w
left join lateral (
  select r.* from public.weekly_coaching_checkins r where r.trainee_id=p.id
    and public.coaching_week_start(coalesce(r.call_date,r.week_start))=w.week_start
  order by r.call_completed desc,r.call_date desc nulls last,r.week_start desc limit 1
) h on true
where p.role='trainee' and coalesce(b.program_start,public.business_date(p.created_at))<=public.business_date()
  and ((select private.current_role())='admin' or
    ((select private.current_role())='coach' and private.is_assigned_trainee(p.id)));
revoke all on public.weekly_coaching_compliance from public,anon,authenticated,service_role;
grant select on public.weekly_coaching_compliance to authenticated;

do $$
declare v_sql text; v_new text:='left join public.reporting_week_conversations h on h.trainee_id=m.trainee_id and h.reporting_week=p_week_start';
begin
  v_sql:=pg_get_functiondef('public.get_trainee_daily_overview(date,integer,uuid)'::regprocedure);
  if strpos(v_sql,v_new)=0 then raise exception 'Expected aligned daily overview join is missing'; end if;
  execute replace(v_sql,v_new,'left join public.weekly_coaching_checkins h on h.trainee_id=m.trainee_id and h.week_start=p_week_start');
end $$;

create or replace function public.reporting_capabilities() returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object('version',schema_version,'manual_week_cutover',manual_week_cutover,'weekly_workflow',1) from public.daily_reporting_config
$$;

revoke all on function public.resolve_alerts(uuid,date,text[],text) from authenticated;
drop function public.resolve_alerts(uuid,date,text[],text);
drop view public.reporting_week_conversations;
drop index public.weekly_checkins_reporting_week_idx;
drop function private.checkin_reporting_week(text,date,date);
notify pgrst, 'reload schema';
commit;
