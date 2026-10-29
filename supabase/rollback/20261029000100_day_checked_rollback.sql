-- Rollback for 20261029000100_day_checked.sql. Restores the 20261026000100
-- definitions verbatim. Data-preserving: day_checked resolutions are MOVED (not
-- deleted) to private.alert_resolutions_rolled_back. Their companion
-- missing_screenshot approvals stay (they are valid on their own).
-- Redeploy the previous application first.
begin;
drop function public.set_day_checked(uuid,date,boolean);
create table if not exists private.alert_resolutions_rolled_back(like public.alert_resolutions including all);
revoke all on private.alert_resolutions_rolled_back from public,anon,authenticated,service_role;
with moved as (delete from public.alert_resolutions where alert_type='day_checked' returning *)
insert into private.alert_resolutions_rolled_back select * from moved;
alter table public.alert_resolutions drop constraint alert_resolutions_occurrence_check;
alter table public.alert_resolutions drop constraint alert_resolutions_alert_type_check;
alter table public.alert_resolutions add constraint alert_resolutions_alert_type_check check(alert_type in(
  'missing_steps','missing_screenshot','missing_conversation','medical_issue','conversation_not_held','coach_attention'));
alter table public.alert_resolutions add constraint alert_resolutions_check check(
  alert_type in('missing_steps','missing_screenshot') or extract(dow from occurrence_date)=0);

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

create or replace function public.reporting_capabilities() returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object('version',schema_version,'manual_week_cutover',manual_week_cutover,'weekly_workflow',1,'alert_lifecycle',1,
  'alert_coverage',1,'evidence_review_required',evidence_review_required) from public.daily_reporting_config
$$;

notify pgrst, 'reload schema';
commit;
