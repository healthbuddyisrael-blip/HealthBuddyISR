begin;

-- Root cause (2026-12-13): pilot_participants was only ever written by the
-- admin RPC set_pilot_enrollment (the original cohort by a one-off script on
-- 2026-10-04). Trainees who joined later passed baseline onboarding but were
-- never enrolled, so every reporting surface (companion daily reports,
-- screenshots, weekly summaries, admin overview) stayed hidden for them and
-- the companion saw only the legacy read-only trainee page.
--
-- Reporting obligations follow the programme dates exactly; the Sunday-Saturday
-- calendar week is only for navigation and aggregation. Saving the mandatory
-- baseline enrolls the trainee for exactly program_start .. program_end. Every
-- reporting path already bounds required days by starts_on/ends_on day by day
-- (greatest(week,starts_on) .. least(week+6,ends_on)); only the legacy manual
-- weekly reports (weeks before manual_week_cutover) still need whole weeks,
-- and no automatic enrollment has such weeks.
--
-- Idempotent: safe to re-run (also over the earlier unreleased draft of this
-- version that enrolled from the preceding Sunday).

-- 1. Enrollment dates are calendar dates, not week starts.
alter table public.pilot_participants drop constraint if exists pilot_participants_starts_on_check;
alter table public.pilot_participants add constraint pilot_participants_starts_on_check check (isfinite(starts_on));

-- 2. Automatic enrollment when the baseline is saved. An existing (explicit
--    admin) enrollment is never overwritten.
create or replace function private.enroll_after_baseline() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_by uuid;
begin
  -- Author: the companion/admin who saved the baseline; an owner-maintenance
  -- baseline has no app author, so attribute it to the earliest admin.
  v_by := coalesce(new.created_by,
    (select id from public.profiles where role = 'admin' order by created_at, id limit 1));
  if v_by is null then
    raise warning 'baseline auto-enrollment skipped for %: no author', new.trainee_id;
    return null;
  end if;
  insert into public.pilot_participants(trainee_id, starts_on, ends_on, created_by)
  values (new.trainee_id, new.program_start, new.program_end, v_by)
  on conflict (trainee_id) do nothing;
  return null;
end $$;
revoke all on function private.enroll_after_baseline() from public, anon, authenticated, service_role;
drop trigger if exists activity_baseline_enroll on public.activity_baselines;
create trigger activity_baseline_enroll after insert on public.activity_baselines
  for each row execute function private.enroll_after_baseline();

-- 3. Backfill: onboarded trainees whose programme has not ended and who were
--    never enrolled. Same rule as the trigger. Existing enrollments, reports,
--    screenshots and reviews are untouched; reports dated outside the
--    programme stay stored and visible as history but are not required.
insert into public.pilot_participants(trainee_id, starts_on, ends_on, created_by)
select b.trainee_id, b.program_start, b.program_end,
  coalesce(b.created_by,
    (select id from public.profiles where role = 'admin' order by created_at, id limit 1))
from public.activity_baselines b
join public.profiles p on p.id = b.trainee_id and p.role = 'trainee'
where b.program_end >= public.business_date()
  and not exists (select 1 from public.pilot_participants m where m.trainee_id = b.trainee_id)
  and coalesce(b.created_by,
    (select id from public.profiles where role = 'admin' order by created_at, id limit 1)) is not null
on conflict (trainee_id) do nothing;

-- 4. Admin coaching overview: the rolling missing-day window already starts at
--    program_start; it now also stops at program_end. Otherwise unchanged
--    from 20261026000100.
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
        -- Programme end bounds obligations like programme start (20261213000100).
        least(p_week_start+6,public.business_date(),coalesce(b.program_end,p_week_start+6))::timestamp,interval '1 day') d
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

commit;
