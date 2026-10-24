begin;

-- Weekly reporting workflow (local candidate, NOT applied to production).
-- 1. Daily reports become saveable drafts before evidence is attached.
-- 2. Evidence can be attached/replaced/detached per day as an attributed revision.
-- 3. The weekly conversation for reporting week W is the check-in of week W+7
--    (the Sunday after W), extended with structured held / not-held fields.
-- 4. A minimal persisted weekly finalization with an append-only event log.
-- daily_steps stays the single source of truth for daily activity and evidence.
-- Nothing here inserts, deletes or rewrites existing activity, evidence or calls.

-- 1. Revisions of drafts have no evidence but are always attributed.
do $$
declare v_name text;
begin
  select conname into v_name from pg_constraint
  where conrelid='public.daily_report_revisions'::regclass and contype='c'
    and pg_get_constraintdef(oid) like '%screenshot_path IS NOT NULL%';
  if v_name is null then raise exception 'Expected revision evidence constraint is missing'; end if;
  execute format('alter table public.daily_report_revisions drop constraint %I',v_name);
end $$;
alter table public.daily_report_revisions add constraint daily_report_revisions_attributed
  check(revision=0 or submitted_by is not null);

-- Pilot writes by trainees/coaches are always tracked (revision, attribution,
-- stale-edit rejection). Evidence is validated whenever present, never required.
create or replace function private.pilot_daily_write_guard() returns trigger language plpgsql security invoker set search_path='' as $$
declare v_tracked boolean:=false;
begin
 if current_user<>'authenticated' and new.screenshot_path is null then return new;end if;
 if exists(select 1 from public.pilot_participants where trainee_id=new.trainee_id and new.date>=starts_on and (ends_on is null or new.date<=ends_on))
 and (select private.current_role()) in('trainee','coach') then
  if new.strength_workout_completed is null or new.cardio_workout_completed is null then
   raise exception 'Explicit workout answers required' using errcode='42501';end if;
  v_tracked:=true;
  -- Evidence-less writes only through save_daily_report/set_daily_evidence;
  -- legacy activity RPCs and direct table writes stay blocked for pilot dates.
  if new.screenshot_path is null and coalesce(current_setting('healthbuddy.daily_report_rpc',true),'')<>'on' then
   raise exception 'Daily reports are saved through the reporting RPC' using errcode='42501';end if;
 end if;
 if new.screenshot_path is not null or v_tracked then
  if new.strength_workout_completed is null or new.cardio_workout_completed is null then raise exception 'Explicit workout answers required' using errcode='23514';end if;
  if not private.lock_daily_enrollment(new.trainee_id,new.date) then raise exception 'Eligible assigned reporting actor required' using errcode='42501';end if;
  if tg_op='UPDATE' and new.expected_revision is distinct from old.revision then raise exception 'Report changed; reload' using errcode='PT409';end if;
  if tg_op='INSERT' and new.expected_revision is not null then raise exception 'Concurrent creation; reload' using errcode='PT409';end if;
  if new.screenshot_path is not null then
   if not private.trainee_evidence_access(new.screenshot_path,true)
    or split_part(new.screenshot_path,'/',1)<>new.trainee_id::text or split_part(new.screenshot_path,'/',2)<>new.date::text then
    raise exception 'Own-date evidence required' using errcode='42501';end if;
   if not private.lock_daily_evidence(new.screenshot_path) then raise exception 'Uploaded evidence required' using errcode='23514';end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.id::text,0));
  new.revision:=case when tg_op='UPDATE' then old.revision+1 else 1 end;
  new.expected_revision:=null;
  new.updated_by:=(select auth.uid());new.updated_by_role:=(select private.current_role());
  new.updated_by_name:=(select full_name from public.profiles where id=(select auth.uid()));
  if tg_op='INSERT' then new.created_by:=new.updated_by;new.created_by_role:=new.updated_by_role;new.created_by_name:=new.updated_by_name;
  else new.created_by:=old.created_by;new.created_by_role:=old.created_by_role;new.created_by_name:=old.created_by_name;end if;
 end if;return new;
end $$;

-- Every tracked revision is appended, with or without evidence.
create or replace function private.record_daily_revision() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.revision>0 and (tg_op='INSERT' or new.revision is distinct from old.revision) then
 if tg_op='UPDATE' and old.revision=0 then
 insert into public.daily_report_revisions(report_id,revision,trainee_id,reporting_date,steps,strength_completed,aerobic_completed,screenshot_path,submitted_by,submitted_by_role,submitted_by_name,recorded_at)
 values(old.id,0,old.trainee_id,old.date,old.steps,old.strength_workout_completed,old.cardio_workout_completed,old.screenshot_path,old.created_by,old.created_by_role,old.created_by_name,old.created_at);
 end if;
 insert into public.daily_report_revisions(report_id,revision,trainee_id,reporting_date,steps,strength_completed,aerobic_completed,screenshot_path,submitted_by,submitted_by_role,submitted_by_name)
 values(new.id,new.revision,new.trainee_id,new.date,new.steps,new.strength_workout_completed,new.cardio_workout_completed,new.screenshot_path,new.updated_by,new.updated_by_role,new.updated_by_name);
 end if;return new;
end $$;

-- Same signature and permissions. A null screenshot keeps the current evidence
-- (or creates a draft without evidence); evidence is changed with set_daily_evidence.
create or replace function public.save_daily_report(p_trainee_id uuid,p_date date,p_steps integer,p_strength boolean,p_aerobic boolean,p_screenshot_path text,p_expected_revision integer default null)
returns public.daily_steps language plpgsql security invoker set search_path='' as $$
declare v public.daily_steps;
begin
 if not coalesce(private.can_report_daily(p_trainee_id),false) then raise exception 'Own trainee or assigned coach required' using errcode='42501';end if;
 if not private.lock_daily_enrollment(p_trainee_id,p_date) or p_date is null or not isfinite(p_date) or p_date>public.business_date() or p_steps is null or p_strength is null or p_aerobic is null then
 raise exception 'Eligible date and explicit activity required' using errcode='23514';end if;
 select * into v from public.daily_steps where trainee_id=p_trainee_id and date=p_date for update;
 if (found and p_expected_revision is distinct from v.revision) or (not found and p_expected_revision is not null) then
 raise exception 'Report changed; reload' using errcode='PT409';end if;
 perform set_config('healthbuddy.daily_report_rpc','on',true);
 if v.id is null then
 insert into public.daily_steps(trainee_id,date,steps,strength_workout_completed,cardio_workout_completed,screenshot_path,expected_revision)
 values(p_trainee_id,p_date,p_steps,p_strength,p_aerobic,p_screenshot_path,p_expected_revision)
 on conflict(trainee_id,date) do nothing returning * into v;
 if v.id is null then raise exception 'Concurrent creation; reload' using errcode='PT409';end if;
 else
 update public.daily_steps set steps=p_steps,strength_workout_completed=p_strength,cardio_workout_completed=p_aerobic,
 screenshot_path=coalesce(p_screenshot_path,v.screenshot_path),expected_revision=p_expected_revision
 where id=v.id returning * into v;
 end if;
 perform set_config('healthbuddy.daily_report_rpc','',true);
 return v;
end $$;

-- Attach, replace (explicitly) or detach the evidence of an existing daily
-- report. Idempotent for a retried attach of the same uploaded object.
create function public.set_daily_evidence(p_trainee_id uuid,p_date date,p_screenshot_path text,p_expected_revision integer,p_replace boolean default false)
returns public.daily_steps language plpgsql security invoker set search_path='' as $$
declare v public.daily_steps;
begin
 if not coalesce(private.can_report_daily(p_trainee_id),false) then raise exception 'Own trainee or assigned coach required' using errcode='42501';end if;
 if p_date is null or not isfinite(p_date) or p_date>public.business_date() or not private.lock_daily_enrollment(p_trainee_id,p_date) then
 raise exception 'Eligible date required' using errcode='23514';end if;
 select * into v from public.daily_steps where trainee_id=p_trainee_id and date=p_date for update;
 if not found then raise exception 'Saved daily report required before evidence' using errcode='23514';end if;
 if p_screenshot_path is not null and v.screenshot_path=p_screenshot_path then return v;end if;
 if p_expected_revision is distinct from v.revision then raise exception 'Report changed; reload' using errcode='PT409';end if;
 if p_screenshot_path is null and v.screenshot_path is null then return v;end if;
 if p_screenshot_path is not null and v.screenshot_path is not null and not coalesce(p_replace,false) then
 raise exception 'Existing evidence requires explicit replacement' using errcode='23514';end if;
 perform set_config('healthbuddy.daily_report_rpc','on',true);
 update public.daily_steps set screenshot_path=p_screenshot_path,expected_revision=p_expected_revision where id=v.id returning * into v;
 perform set_config('healthbuddy.daily_report_rpc','',true);
 if v.id is null then raise exception 'Daily report not writable' using errcode='42501';end if;
 return v;
end $$;
revoke all on function public.set_daily_evidence(uuid,date,text,integer,boolean) from public,anon,service_role;
grant execute on function public.set_daily_evidence(uuid,date,text,integer,boolean) to authenticated;

-- 2. Structured weekly conversation on the existing check-in record.
alter table public.weekly_coaching_checkins
  add column conversation_status text check(conversation_status in('held','not_held')),
  add column conversation_method text check(conversation_method in('phone','video','meeting')),
  add column duration_minutes integer check(duration_minutes between 1 and 600),
  add column what_worked text not null default '' check(length(what_worked)<=500),
  add column medical_issue boolean,
  add column additional_note text not null default '' check(length(additional_note)<=500),
  add column not_held_reason text not null default '' check(length(not_held_reason)<=500),
  add column revision integer not null default 1 check(revision>0);
do $$
declare v_name text;
begin
  select conname into v_name from pg_constraint
  where conrelid='public.weekly_coaching_checkins'::regclass and contype='c'
    and pg_get_constraintdef(oid) like '%general_status%' and pg_get_constraintdef(oid) like '%call_completed%';
  if v_name is null then raise exception 'Expected check-in documentation constraint is missing'; end if;
  execute format('alter table public.weekly_coaching_checkins drop constraint %I',v_name);
end $$;
-- Legacy rows keep their exact original rule. Held/not-held rows are documented
-- conversations; only "held" is a conducted call (call_completed).
alter table public.weekly_coaching_checkins add constraint weekly_checkins_documentation check(
  (conversation_status is null and conversation_method is null and duration_minutes is null and medical_issue is null
    and what_worked='' and additional_note='' and not_held_reason=''
    and ((call_completed and call_date is not null and call_date between week_start and week_start+6
      and length(btrim(general_status))>0 and length(btrim(difficulties))>0
      and length(btrim(agreements))>0 and length(btrim(next_week_goal))>0)
      or (not call_completed and call_date is null)))
  or (conversation_status='held' and call_completed and call_date is not null and call_date between week_start and week_start+6
    and conversation_method is not null and duration_minutes is not null and medical_issue is not null
    and length(btrim(what_worked))>0 and length(btrim(difficulties))>0 and length(btrim(next_week_goal))>0
    and not_held_reason='')
  or (conversation_status='not_held' and not call_completed and call_date is null and conversation_method is null
    and duration_minutes is null and medical_issue is null and what_worked='' and length(btrim(not_held_reason))>0)
);
create index weekly_checkins_alerts_idx on public.weekly_coaching_checkins(week_start desc)
  where medical_issue or conversation_status='not_held';
grant insert(conversation_status,conversation_method,duration_minutes,what_worked,medical_issue,additional_note,not_held_reason),
  update(conversation_status,conversation_method,duration_minutes,what_worked,medical_issue,additional_note,not_held_reason)
  on public.weekly_coaching_checkins to authenticated;
create function private.bump_checkin_revision() returns trigger language plpgsql security invoker set search_path='' as $$
begin new.revision:=old.revision+1; return new; end $$;
revoke all on function private.bump_checkin_revision() from public,anon,authenticated,service_role;
create trigger weekly_checkins_revision before update on public.weekly_coaching_checkins
  for each row execute function private.bump_checkin_revision();

create function public.save_weekly_conversation(p_trainee_id uuid,p_reporting_week date,p_status text,p_call_date date,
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
revoke all on function public.save_weekly_conversation(uuid,date,text,date,text,integer,text,text,text,boolean,text,text,integer) from public,anon,service_role;
grant execute on function public.save_weekly_conversation(uuid,date,text,date,text,integer,text,text,text,boolean,text,text,integer) to authenticated;

-- 3. Weekly finalization: one current row plus an append-only event history.
create table public.weekly_report_finalizations(
  trainee_id uuid not null references public.pilot_participants(trainee_id) on delete restrict,
  week_start date not null check(isfinite(week_start) and extract(dow from week_start)=0),
  revision integer not null default 1 check(revision>0),
  finalized_by uuid not null references public.profiles(id) on delete restrict,
  finalized_by_name text not null,
  first_finalized_at timestamptz not null default statement_timestamp(),
  finalized_at timestamptz not null default statement_timestamp(),
  expected_days integer not null check(expected_days between 0 and 7),
  reported_days integer not null check(reported_days between 0 and expected_days),
  acknowledged_missing_dates date[] not null default '{}',
  conversation_status text not null check(conversation_status in('held','not_held')),
  primary key(trainee_id,week_start)
);
create table public.weekly_report_finalization_events(
  trainee_id uuid not null,
  week_start date not null,
  revision integer not null check(revision>0),
  finalized_by uuid not null references public.profiles(id) on delete restrict,
  finalized_by_name text not null,
  finalized_at timestamptz not null default statement_timestamp(),
  expected_days integer not null,
  reported_days integer not null,
  acknowledged_missing_dates date[] not null,
  conversation_status text not null,
  primary key(trainee_id,week_start,revision),
  foreign key(trainee_id,week_start) references public.weekly_report_finalizations(trainee_id,week_start) on delete restrict
);
alter table public.weekly_report_finalizations enable row level security;
alter table public.weekly_report_finalization_events enable row level security;
revoke all on public.weekly_report_finalizations,public.weekly_report_finalization_events from public,anon,authenticated,service_role;
grant select on public.weekly_report_finalizations,public.weekly_report_finalization_events to authenticated;
create policy weekly_finalizations_read on public.weekly_report_finalizations for select to authenticated using(
  (select private.current_role())='admin' or private.is_assigned_trainee(trainee_id)
  or (trainee_id=(select auth.uid()) and (select private.current_role())='trainee'));
create policy weekly_finalization_events_read on public.weekly_report_finalization_events for select to authenticated using(
  (select private.current_role())='admin' or private.is_assigned_trainee(trainee_id));

-- Definer: no table write grants exist; caller identity/assignment is verified
-- here and every rule is re-validated against locked current records.
create function public.finalize_weekly_report(p_trainee_id uuid,p_week_start date,p_acknowledged_missing date[],p_expected_revision integer default null)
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
revoke all on function public.finalize_weekly_report(uuid,date,date[],integer) from public,anon,service_role;
grant execute on function public.finalize_weekly_report(uuid,date,date[],integer) to authenticated;

-- 4. Read model: per-trainee weekly facts for coach dashboard / admin overview.
-- Statuses are derived in the application from these facts; finalization rules
-- are enforced above. Medical/not-held details stay coach(assigned)/admin only.
create function public.get_weekly_report_statuses(p_week_start date,p_coach_id uuid default null)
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
revoke all on function public.get_weekly_report_statuses(date,uuid) from public,anon,service_role;
grant execute on function public.get_weekly_report_statuses(date,uuid) to authenticated;

-- Administrator alerts are derived from the single conversation row per
-- trainee/week, so repeated saves can never create duplicate alerts.
create function public.get_weekly_alerts(p_since date)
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
revoke all on function public.get_weekly_alerts(date) from public,anon,service_role;
grant execute on function public.get_weekly_alerts(date) to authenticated;

-- Additive capability flag: version stays 3 so the deployed application keeps
-- working against this schema (application-only rollback remains possible).
create or replace function public.reporting_capabilities() returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object('version',schema_version,'manual_week_cutover',manual_week_cutover,'weekly_workflow',1) from public.daily_reporting_config
$$;

notify pgrst, 'reload schema';
commit;
