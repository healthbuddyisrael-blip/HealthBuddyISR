-- Rollback for 20261214000100_optional_weekly_screenshots.sql (function-only).
-- Redeploy the previous application first.
--
-- Restores the 20261025000100 rule: an open (not admin-approved) missing
-- screenshot blocks closing again. Nothing is deleted: weeks that were closed
-- with missing screenshots keep their finalization rows and events. The
-- previous app shows such weeks as "נדרשת סגירה מחדש" until the screenshots
-- are uploaded or an administrator approves the missing ones.
begin;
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
create or replace function public.reporting_capabilities() returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object('version',schema_version,'manual_week_cutover',manual_week_cutover,'weekly_workflow',1,'alert_lifecycle',1,
  'alert_coverage',1,'day_check',1,'person_delete',1,'evidence_review_required',evidence_review_required) from public.daily_reporting_config
$$;
notify pgrst, 'reload schema';
commit;
