begin;

-- Alert lifecycle and coach-call/report-week alignment (additive; no stored
-- activity, evidence, call or finalization row is inserted, changed or deleted).
--
-- 1. One definition of "the conversation that documents reporting week W":
--    * structured weekly-workflow rows (conversation_status set) are stored on
--      the check-in of W+7, so they document W = week_start-7;
--    * legacy check-ins (status null) document the Israeli week of their call
--      (or of their own week for drafts) — the rule compliance already used.
--    Every coach/admin read path (weekly report, statuses, finalization, alerts,
--    compliance/oversight, detailed daily overview) now uses this mapping.
--    Before, the weekly report read W+7 while the compliance view and the daily
--    overview read W, so a saved call could show as missing on admin screens.
-- 2. Persisted administrator resolutions of derived alerts. Alerts stay derived
--    from data (open / resolved_by_data); an explicit admin decision is stored
--    once per occurrence (trainee, alert type, date/reporting week) and every
--    alert-generating path excludes it (resolved_by_admin). Missing data stays
--    missing: nothing is written to daily_steps and no value is inferred.

-- 1a. Mapping, shared by SQL and mirrored in src/lib/weekly/model.ts.
create function private.checkin_reporting_week(p_status text,p_week_start date,p_call_date date)
returns date language sql immutable security invoker set search_path='' as $$
  select case when p_status is not null then p_week_start-7
    else public.coaching_week_start(coalesce(p_call_date,p_week_start)) end
$$;
revoke all on function private.checkin_reporting_week(text,date,date) from public,anon,service_role,supabase_auth_admin;
grant execute on function private.checkin_reporting_week(text,date,date) to authenticated;
create index weekly_checkins_reporting_week_idx on public.weekly_coaching_checkins
  (trainee_id,private.checkin_reporting_week(conversation_status,week_start,call_date));

-- One documenting check-in per trainee/reporting week. A structured record wins
-- over a legacy one; otherwise the previous compliance ordering applies.
create view public.reporting_week_conversations with (security_invoker=true) as
select distinct on (r.trainee_id,private.checkin_reporting_week(r.conversation_status,r.week_start,r.call_date))
  r.*,private.checkin_reporting_week(r.conversation_status,r.week_start,r.call_date) as reporting_week
from public.weekly_coaching_checkins r
order by r.trainee_id,private.checkin_reporting_week(r.conversation_status,r.week_start,r.call_date),
  (r.conversation_status is not null) desc,r.call_completed desc,r.call_date desc nulls last,r.week_start desc;
revoke all on public.reporting_week_conversations from public,anon,authenticated,service_role;
grant select on public.reporting_week_conversations to authenticated;

-- 2a. Administrator resolutions (no table write grants; only resolve_alerts writes).
create table public.alert_resolutions(
  trainee_id uuid not null references public.profiles(id) on delete restrict,
  alert_type text not null check(alert_type in('missing_steps','missing_screenshot','missing_conversation','medical_issue','conversation_not_held')),
  -- Day for daily alerts; reporting-week Sunday for weekly alerts.
  occurrence_date date not null check(isfinite(occurrence_date)),
  source_id uuid,
  source_revision integer,
  reason text not null default '' check(length(reason)<=500),
  resolved_by uuid not null references public.profiles(id) on delete restrict,
  resolved_by_name text not null,
  resolved_at timestamptz not null default statement_timestamp(),
  primary key(trainee_id,alert_type,occurrence_date),
  check(alert_type in('missing_steps','missing_screenshot') or extract(dow from occurrence_date)=0)
);
comment on table public.alert_resolutions is
  'Persisted administrator resolution of a derived alert occurrence. Never fabricates data; the underlying record stays missing.';
alter table public.alert_resolutions enable row level security;
revoke all on public.alert_resolutions from public,anon,authenticated,service_role;
grant select on public.alert_resolutions to authenticated;
-- Trainees see approvals of their own missing days, never conversation alerts.
create policy alert_resolutions_read on public.alert_resolutions for select to authenticated using(
  (select private.current_role())='admin' or private.is_assigned_trainee(trainee_id)
  or (trainee_id=(select auth.uid()) and (select private.current_role())='trainee'
      and alert_type in('missing_steps','missing_screenshot')));

-- Idempotent and concurrency-safe: one row per occurrence (first resolution
-- wins and is returned on retry). The alert condition must currently hold for
-- a new resolution, so nothing can be pre-approved for data that exists.
create function public.resolve_alerts(p_trainee_id uuid,p_occurrence_date date,p_alert_types text[],p_reason text default '')
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_type text; v_name text; v_reason text:=btrim(coalesce(p_reason,'')); v_today date:=public.business_date();
  v_day public.daily_steps; v_call public.weekly_coaching_checkins; v_source uuid; v_revision integer; v_ok boolean;
begin
  if (select private.current_role()) is distinct from 'admin'::public.user_role then raise exception 'Admin required' using errcode='42501'; end if;
  if p_trainee_id is null or p_occurrence_date is null or not isfinite(p_occurrence_date) or p_alert_types is null
    or cardinality(p_alert_types) not between 1 and 2 or length(v_reason)>500 then
    raise exception 'Invalid resolution' using errcode='22023';
  end if;
  select full_name into v_name from public.profiles where id=(select auth.uid());
  -- Serialize resolutions of the same trainee/date (idempotent retries, double clicks).
  perform pg_advisory_xact_lock(hashtextextended('alert:'||p_trainee_id||':'||p_occurrence_date,0));
  foreach v_type in array (select array_agg(distinct t) from unnest(p_alert_types) t) loop
    if v_type is null or v_type not in('missing_steps','missing_screenshot','missing_conversation','medical_issue','conversation_not_held') then
      raise exception 'Invalid alert type' using errcode='22023';
    end if;
    continue when exists(select 1 from public.alert_resolutions where trainee_id=p_trainee_id and alert_type=v_type and occurrence_date=p_occurrence_date);
    v_source:=null; v_revision:=null;
    if v_type in('missing_steps','missing_screenshot') then
      select * into v_day from public.daily_steps where trainee_id=p_trainee_id and date=p_occurrence_date for share;
      v_ok:=p_occurrence_date<=v_today and exists(select 1 from public.pilot_participants m where m.trainee_id=p_trainee_id
          and p_occurrence_date>=m.starts_on and (m.ends_on is null or p_occurrence_date<=m.ends_on))
        and case v_type when 'missing_steps' then v_day.id is null else v_day.screenshot_path is null end;
      v_source:=v_day.id; v_revision:=v_day.revision;
    else
      select * into v_call from public.weekly_coaching_checkins r where r.trainee_id=p_trainee_id
        and private.checkin_reporting_week(r.conversation_status,r.week_start,r.call_date)=p_occurrence_date
        order by (r.conversation_status is not null) desc,r.call_completed desc,r.call_date desc nulls last,r.week_start desc limit 1 for share;
      v_ok:=extract(dow from p_occurrence_date)=0 and case v_type
        when 'missing_conversation' then p_occurrence_date+6<v_today
          and exists(select 1 from public.pilot_participants m where m.trainee_id=p_trainee_id
            and m.starts_on<=p_occurrence_date+6 and (m.ends_on is null or m.ends_on>=p_occurrence_date))
          and coalesce(v_call.conversation_status is null and not v_call.call_completed,true)
        when 'medical_issue' then coalesce(v_call.medical_issue,false)
        else coalesce(v_call.conversation_status='not_held',false) end;
      v_source:=v_call.id; v_revision:=v_call.revision;
    end if;
    if not v_ok then raise exception 'Alert condition is not present' using errcode='23514',detail=v_type; end if;
    insert into public.alert_resolutions(trainee_id,alert_type,occurrence_date,source_id,source_revision,reason,resolved_by,resolved_by_name)
    values(p_trainee_id,v_type,p_occurrence_date,v_source,v_revision,v_reason,(select auth.uid()),coalesce(v_name,''))
    on conflict do nothing;
  end loop;
  return coalesce((select jsonb_agg(to_jsonb(a) order by a.alert_type) from public.alert_resolutions a
    where a.trainee_id=p_trainee_id and a.occurrence_date=p_occurrence_date and a.alert_type=any(p_alert_types)),'[]'::jsonb);
end $$;
revoke all on function public.resolve_alerts(uuid,date,text[],text) from public,anon,service_role,supabase_auth_admin;
grant execute on function public.resolve_alerts(uuid,date,text[],text) to authenticated;

-- 1b. Weekly conversation: same signature. A structured save for week W never
-- converts a completed legacy call stored on W+7 (that call documents W+7).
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
  if found and v.conversation_status is null and v.call_completed then
    raise exception 'Week holds a legacy call record' using errcode='23514',detail='legacy_call';
  end if;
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

-- 1c/2b. Finalization: documenting conversation via the shared mapping; days
-- whose missing screenshot an administrator approved no longer block closing.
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
  select count(*),coalesce(array_agg(d.date order by d.date) filter(where d.screenshot_path is null and not exists(
      select 1 from public.alert_resolutions a where a.trainee_id=p_trainee_id and a.alert_type='missing_screenshot' and a.occurrence_date=d.date)),'{}')
    into v_reported,v_missing_evidence from public.daily_steps d where d.trainee_id=p_trainee_id and d.date between v_first and v_last;
  if cardinality(v_missing_evidence)>0 then
    raise exception 'Evidence missing for reported days' using errcode='23514',detail=array_to_string(v_missing_evidence,',');
  end if;
  v_unreported:=array(select d::date from generate_series(v_first::timestamp,v_last::timestamp,interval '1 day') d
    where not exists(select 1 from public.daily_steps s where s.trainee_id=p_trainee_id and s.date=d::date) order by 1);
  if not (v_unreported<@v_ack and v_ack<@v_unreported) then
    raise exception 'Unreported days must be acknowledged' using errcode='23514',detail=array_to_string(v_unreported,',');
  end if;
  select * into c from public.weekly_coaching_checkins r where r.trainee_id=p_trainee_id
    and private.checkin_reporting_week(r.conversation_status,r.week_start,r.call_date)=p_week_start
    order by (r.conversation_status is not null) desc,r.call_completed desc,r.call_date desc nulls last,r.week_start desc limit 1 for share;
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

-- Read model: the documenting conversation plus this week's admin resolutions.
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
        'conversation_status',f.conversation_status) end,
      'resolutions',coalesce((select jsonb_agg(jsonb_build_object('alert_type',a.alert_type,'occurrence_date',a.occurrence_date,
          'resolved_by_name',a.resolved_by_name,'resolved_at',a.resolved_at,'reason',a.reason) order by a.occurrence_date,a.alert_type)
        from public.alert_resolutions a where a.trainee_id=m.trainee_id and (
          (a.alert_type in('missing_steps','missing_screenshot') and a.occurrence_date between p_week_start and p_week_start+6)
          or (a.alert_type not in('missing_steps','missing_screenshot') and a.occurrence_date=p_week_start))),'[]'::jsonb)) as row_data
    from public.pilot_participants m join public.profiles p on p.id=m.trainee_id
    left join public.coach_trainees ct on ct.trainee_id=m.trainee_id left join public.profiles c on c.id=ct.coach_id
    left join public.reporting_week_conversations h on h.trainee_id=m.trainee_id and h.reporting_week=p_week_start
    left join public.weekly_report_finalizations f on f.trainee_id=m.trainee_id and f.week_start=p_week_start
    where m.starts_on<=p_week_start+6 and (m.ends_on is null or m.ends_on>=p_week_start)
      and ((select private.current_role())='admin' or private.is_assigned_trainee(m.trainee_id))
      and (p_coach_id is null or ct.coach_id=p_coach_id)
  ) x;
  return jsonb_build_object('week_start',p_week_start,'today',public.business_date(),'trainees',result);
end $$;

-- Open administrator alerts only; resolved occurrences never reappear.
create or replace function public.get_weekly_alerts(p_since date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
  if (select private.current_role()) is distinct from 'admin'::public.user_role then raise exception 'Admin required' using errcode='42501'; end if;
  if p_since is null or not isfinite(p_since) then raise exception 'Invalid date' using errcode='22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('trainee_id',h.trainee_id,'trainee_name',p.full_name,'coach_name',c.full_name,
      'reporting_week',h.reporting_week,'kind',case when h.medical_issue then 'medical' else 'not_held' end,
      'not_held_reason',h.not_held_reason,'call_date',h.call_date,'updated_at',h.updated_at,'checkin_id',h.id)
      order by h.week_start desc,h.medical_issue desc,p.full_name)
    from public.reporting_week_conversations h join public.profiles p on p.id=h.trainee_id
    left join public.profiles c on c.id=h.coach_id
    where h.week_start>=p_since and (h.medical_issue or h.conversation_status='not_held')
      and not exists(select 1 from public.alert_resolutions a where a.trainee_id=h.trainee_id and a.occurrence_date=h.reporting_week
        and a.alert_type=case when h.medical_issue then 'medical_issue' else 'conversation_not_held' end)),'[]'::jsonb);
end $$;

-- 1d. Compliance facts: the call of week W is the conversation documenting W.
-- Same columns (plus two appended); legacy-only data gives identical results.
create or replace view public.weekly_coaching_compliance with (security_invoker=true) as
select p.id as trainee_id,p.full_name as trainee_name,ct.coach_id,c.full_name as coach_name,
  w.week_start,w.week_start+6 as week_end,coalesce(h.call_completed,false) as call_completed,
  h.call_date,h.next_week_goal,h.admin_attention_required,h.admin_attention_reason,h.id as checkin_id,
  -- Pilot weeks are discussed in the following week (Sunday workflow).
  pilot.trainee_id is not null as conversation_after_week,
  w.week_start+case when pilot.trainee_id is not null then 13 else 6 end as call_due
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
left join public.reporting_week_conversations h on h.trainee_id=p.id and h.reporting_week=w.week_start
left join lateral (select m.trainee_id from public.pilot_participants m where m.trainee_id=p.id
  and m.starts_on<=w.week_start+6 and (m.ends_on is null or m.ends_on>=w.week_start)) pilot on true
where p.role='trainee' and coalesce(b.program_start,public.business_date(p.created_at))<=public.business_date()
  and ((select private.current_role())='admin' or
    ((select private.current_role())='coach' and private.is_assigned_trainee(p.id)));

-- Same signature/result shape. Calls are matched by reporting week; a pilot
-- call is overdue only after its conversation week; admin-resolved missing
-- calls and admin-approved missing days no longer raise attention.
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
        and previous.week_start<p_week_start and not previous.call_completed and previous.call_due<public.business_date()
        and not exists(select 1 from public.alert_resolutions a where a.trainee_id=f.trainee_id
          and a.alert_type='missing_conversation' and a.occurrence_date=previous.week_start)) as prior_call_overdue,
      exists(select 1 from public.alert_resolutions a where a.trainee_id=f.trainee_id
        and a.alert_type='missing_conversation' and a.occurrence_date=p_week_start) as call_resolved_by_admin,
      gap.missing_report_days,gap.approved_missing_days
    from public.weekly_coaching_compliance f
    join public.profiles p on p.id=f.trainee_id
    left join public.activity_baselines b on b.trainee_id=f.trainee_id
    left join lateral (select h.call_date from public.reporting_week_conversations h where h.trainee_id=f.trainee_id
      and h.call_completed and h.reporting_week<=p_week_start order by h.call_date desc limit 1) last_call on true
    left join lateral (select h.next_week_goal from public.reporting_week_conversations h where h.trainee_id=f.trainee_id
      and h.call_completed and h.reporting_week<=p_week_start order by h.reporting_week desc,h.call_date desc nulls last,h.week_start desc limit 1) goal on true
    left join lateral (select h.id,h.week_start,h.admin_attention_reason from public.weekly_coaching_checkins h
      where h.trainee_id=f.trainee_id and h.admin_attention_required
        and private.checkin_reporting_week(h.conversation_status,h.week_start,h.call_date)<=p_week_start
      order by private.checkin_reporting_week(h.conversation_status,h.week_start,h.call_date) desc,h.call_date desc nulls last,h.week_start desc limit 1) attention on true
    -- Rolling up-to-seven-day reporting window (unchanged); approved gaps counted separately.
    cross join lateral (
      select count(*) filter(where s.id is null) as missing_report_days,
        count(*) filter(where s.id is null and a.trainee_id is not null) as approved_missing_days
      from generate_series(greatest(coalesce(b.program_start,public.business_date(p.created_at)),least(p_week_start+6,public.business_date())-6)::timestamp,
        least(p_week_start+6,public.business_date())::timestamp,interval '1 day') d
      left join public.daily_steps s on s.trainee_id=f.trainee_id and s.date=d::date
      left join public.alert_resolutions a on a.trainee_id=f.trainee_id and a.alert_type='missing_steps' and a.occurrence_date=d::date
    ) gap
    where f.week_start=p_week_start
  ), marked as materialized (
    select f.*,not call_completed as call_missing,
      (not call_completed and call_due<public.business_date()) as call_overdue,
      (not call_completed and not call_resolved_by_admin and (not conversation_after_week or week_start+7<=public.business_date()))
        or prior_call_overdue or coach_id is null or attention_week is not null
        or missing_report_days-approved_missing_days>=3 as needs_attention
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

-- Detailed daily overview: the week's call via the same mapping (was week_start=W).
do $$
declare v_sql text; v_old text:='left join public.weekly_coaching_checkins h on h.trainee_id=m.trainee_id and h.week_start=p_week_start';
begin
  v_sql:=pg_get_functiondef('public.get_trainee_daily_overview(date,integer,uuid)'::regprocedure);
  if strpos(v_sql,v_old)=0 then raise exception 'Expected daily overview call join is missing'; end if;
  execute replace(v_sql,v_old,'left join public.reporting_week_conversations h on h.trainee_id=m.trainee_id and h.reporting_week=p_week_start');
end $$;

-- The application requires this additive flag; version stays 3 so the
-- previously deployed application keeps working against this schema.
create or replace function public.reporting_capabilities() returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object('version',schema_version,'manual_week_cutover',manual_week_cutover,'weekly_workflow',1,'alert_lifecycle',1) from public.daily_reporting_config
$$;

notify pgrst, 'reload schema';
commit;
