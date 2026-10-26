-- Universal alert resolution + optional screenshot verification (additive).
-- 1. The remaining actionable oversight exception becomes a resolvable
--    occurrence (identity = trainee + type + reporting-week Sunday):
--    coach_attention: a coach asked for admin attention on a check-in.
--    ("No coach" needs no resolution: every trainee has exactly one coach at
--    commit, enforced since 20261001000200.)
-- 2. The coaching overview excludes resolved occurrences from attention and
--    exposes which week an overdue earlier call belongs to (so it can be resolved).
-- 3. Manual screenshot verification becomes configuration-controlled (default
--    off). Reviews stay possible and historical reviews are untouched.
-- Underlying records (check-ins, reports, reviews) are never modified.
begin;

do $$
declare v_name text;
begin
  select conname into v_name from pg_constraint where conrelid='public.alert_resolutions'::regclass and contype='c'
    and pg_get_constraintdef(oid) like '%conversation_not_held%' and pg_get_constraintdef(oid) not like '%dow%';
  if v_name is null then raise exception 'alert_resolutions type constraint not found'; end if;
  execute format('alter table public.alert_resolutions drop constraint %I',v_name);
end $$;
alter table public.alert_resolutions add constraint alert_resolutions_alert_type_check check(alert_type in(
  'missing_steps','missing_screenshot','missing_conversation','medical_issue','conversation_not_held','coach_attention'));

create or replace function public.resolve_alerts(p_trainee_id uuid,p_occurrence_date date,p_alert_types text[],p_reason text default '')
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
    if v_type is null or v_type not in('missing_steps','missing_screenshot','missing_conversation','medical_issue',
      'conversation_not_held','coach_attention') then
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
    elsif v_type='coach_attention' then
      -- The flagged check-in documenting this reporting week (legacy coach flag).
      select * into v_call from public.weekly_coaching_checkins r where r.trainee_id=p_trainee_id and r.admin_attention_required
        and private.checkin_reporting_week(r.conversation_status,r.week_start,r.call_date)=p_occurrence_date
        order by r.call_date desc nulls last,r.week_start desc limit 1 for share;
      v_ok:=extract(dow from p_occurrence_date)=0 and v_call.id is not null;
      v_source:=v_call.id; v_revision:=v_call.revision;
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

-- Oversight: one effective alert state. Resolved occurrences no longer count
-- toward attention; the facts (call_missing, call_overdue, coach_id) are unchanged.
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
      attention.reporting_week as attention_week,attention.admin_attention_reason as attention_reason,
      attention.id as attention_checkin_id,public.get_step_target(f.trainee_id,least(p_week_start+6,public.business_date())) as step_target,
      prior.week_start as prior_overdue_week,prior.week_start is not null as prior_call_overdue,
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
    -- Latest earlier week whose call is overdue and not resolved by an admin.
    left join lateral (select previous.week_start from public.weekly_coaching_compliance previous where previous.trainee_id=f.trainee_id
        and previous.week_start<p_week_start and not previous.call_completed and previous.call_due<public.business_date()
        and not exists(select 1 from public.alert_resolutions a where a.trainee_id=f.trainee_id
          and a.alert_type='missing_conversation' and a.occurrence_date=previous.week_start)
      order by previous.week_start desc limit 1) prior on true
    -- Latest coach attention request up to this week that an admin has not resolved.
    left join lateral (select h.id,private.checkin_reporting_week(h.conversation_status,h.week_start,h.call_date) as reporting_week,h.admin_attention_reason
      from public.weekly_coaching_checkins h
      where h.trainee_id=f.trainee_id and h.admin_attention_required
        and private.checkin_reporting_week(h.conversation_status,h.week_start,h.call_date)<=p_week_start
        and not exists(select 1 from public.alert_resolutions a where a.trainee_id=h.trainee_id and a.alert_type='coach_attention'
          and a.occurrence_date=private.checkin_reporting_week(h.conversation_status,h.week_start,h.call_date))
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
      'calls_missing_open',(select count(*) from marked where call_missing and not call_resolved_by_admin),
      'attention_cases',(select count(*) from marked where needs_attention),
      'compliance_percentage',(select 100.0*(count(*) filter(where call_completed))/nullif(count(*),0) from marked)),
    'total',(select count(*) from matched),
    'trainees',coalesce((select jsonb_agg(to_jsonb(f) order by needs_attention desc,call_missing desc,trainee_name,trainee_id) from page f),'[]'::jsonb))
  into v_result;
  return v_result;
end $$;

-- Screenshot verification policy. Default off for the pilot: an uploaded
-- screenshot is evidence; unreviewed is not "pending", and is never "verified".
alter table public.daily_reporting_config add column evidence_review_required boolean not null default false;
comment on column public.daily_reporting_config.evidence_review_required is
  'When true, uploaded daily screenshots await individual admin verification (UI shows pending). Change only via a reviewed migration/DB update.';

create or replace function public.reporting_capabilities() returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object('version',schema_version,'manual_week_cutover',manual_week_cutover,'weekly_workflow',1,'alert_lifecycle',1,
  'alert_coverage',1,'evidence_review_required',evidence_review_required) from public.daily_reporting_config
$$;

notify pgrst, 'reload schema';
commit;
