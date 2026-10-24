-- DATA-PRESERVING ROLLBACK for 20261020000100_weekly_report_workflow.sql.
-- Operator use only, after explicit authorization. Never run blindly.
-- Restores the released (capability 3) write rules: new pilot daily writes
-- require evidence again; the weekly workflow RPCs are no longer callable.
-- Nothing is deleted: drafts saved without evidence, conversation fields,
-- finalizations and their event history, revisions and Storage objects stay.
-- The relaxed revision constraint is kept because evidence-less revisions may
-- already exist. Re-applying the forward functions restores the workflow.
begin;

revoke execute on function public.set_daily_evidence(uuid,date,text,integer,boolean) from authenticated;
revoke execute on function public.save_weekly_conversation(uuid,date,text,date,text,integer,text,text,text,boolean,text,text,integer) from authenticated;
revoke execute on function public.finalize_weekly_report(uuid,date,date[],integer) from authenticated;
revoke execute on function public.get_weekly_report_statuses(date,uuid) from authenticated;
revoke execute on function public.get_weekly_alerts(date) from authenticated;
revoke insert(conversation_status,conversation_method,duration_minutes,what_worked,medical_issue,additional_note,not_held_reason),
  update(conversation_status,conversation_method,duration_minutes,what_worked,medical_issue,additional_note,not_held_reason)
  on public.weekly_coaching_checkins from authenticated;

-- Released definitions (20261011000200 with the 20261011000300 PT409 codes).
create or replace function private.pilot_daily_write_guard() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if current_user<>'authenticated' and new.screenshot_path is null then return new;end if;
 if exists(select 1 from public.pilot_participants where trainee_id=new.trainee_id and new.date>=starts_on and (ends_on is null or new.date<=ends_on))
 and (select private.current_role()) in('trainee','coach') then
  if new.screenshot_path is null or new.strength_workout_completed is null or new.cardio_workout_completed is null then
   raise exception 'Evidence and explicit workout answers required' using errcode='42501';end if;
 end if;
 if new.screenshot_path is not null then
  if new.strength_workout_completed is null or new.cardio_workout_completed is null then raise exception 'Explicit workout answers required' using errcode='23514';end if;
  if not private.lock_daily_enrollment(new.trainee_id,new.date) then raise exception 'Eligible assigned reporting actor required' using errcode='42501';end if;
  if tg_op='UPDATE' and new.expected_revision is distinct from old.revision then raise exception 'Report changed; reload' using errcode='PT409';end if;
  if tg_op='INSERT' and new.expected_revision is not null then raise exception 'Concurrent creation; reload' using errcode='PT409';end if;
  if not private.trainee_evidence_access(new.screenshot_path,true)
   or split_part(new.screenshot_path,'/',1)<>new.trainee_id::text or split_part(new.screenshot_path,'/',2)<>new.date::text then
   raise exception 'Own-date evidence required' using errcode='42501';end if;
  if not private.lock_daily_evidence(new.screenshot_path) then raise exception 'Uploaded evidence required' using errcode='23514';end if;
  perform pg_advisory_xact_lock(hashtextextended(new.id::text,0));
  new.revision:=case when tg_op='UPDATE' then old.revision+1 else 1 end;
  new.expected_revision:=null;
  new.updated_by:=(select auth.uid());new.updated_by_role:=(select private.current_role());
  new.updated_by_name:=(select full_name from public.profiles where id=(select auth.uid()));
  if tg_op='INSERT' then new.created_by:=new.updated_by;new.created_by_role:=new.updated_by_role;new.created_by_name:=new.updated_by_name;
  else new.created_by:=old.created_by;new.created_by_role:=old.created_by_role;new.created_by_name:=old.created_by_name;end if;
 end if;return new;
end $$;

create or replace function private.record_daily_revision() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.screenshot_path is not null then
 if tg_op='UPDATE' and old.revision=0 then
 insert into public.daily_report_revisions(report_id,revision,trainee_id,reporting_date,steps,strength_completed,aerobic_completed,screenshot_path,submitted_by,submitted_by_role,submitted_by_name,recorded_at)
 values(old.id,0,old.trainee_id,old.date,old.steps,old.strength_workout_completed,old.cardio_workout_completed,old.screenshot_path,old.created_by,old.created_by_role,old.created_by_name,old.created_at);
 end if;
 insert into public.daily_report_revisions(report_id,revision,trainee_id,reporting_date,steps,strength_completed,aerobic_completed,screenshot_path,submitted_by,submitted_by_role,submitted_by_name)
 values(new.id,new.revision,new.trainee_id,new.date,new.steps,new.strength_workout_completed,new.cardio_workout_completed,new.screenshot_path,new.updated_by,new.updated_by_role,new.updated_by_name);
 end if;return new;
end $$;

create or replace function public.save_daily_report(p_trainee_id uuid,p_date date,p_steps integer,p_strength boolean,p_aerobic boolean,p_screenshot_path text,p_expected_revision integer default null)
returns public.daily_steps language plpgsql security invoker set search_path='' as $$
declare v public.daily_steps;
begin
 if not coalesce(private.can_report_daily(p_trainee_id),false) then raise exception 'Own trainee or assigned coach required' using errcode='42501';end if;
 if not private.lock_daily_enrollment(p_trainee_id,p_date) or p_date is null or not isfinite(p_date) or p_date>public.business_date() or p_strength is null or p_aerobic is null or p_screenshot_path is null then
 raise exception 'Eligible date, activity and evidence required' using errcode='23514';end if;
 select * into v from public.daily_steps where trainee_id=p_trainee_id and date=p_date for update;
 if (found and p_expected_revision is distinct from v.revision) or (not found and p_expected_revision is not null) then
 raise exception 'Report changed; reload' using errcode='PT409';end if;
 if v.id is null then
 insert into public.daily_steps(trainee_id,date,steps,strength_workout_completed,cardio_workout_completed,screenshot_path,expected_revision)
 values(p_trainee_id,p_date,p_steps,p_strength,p_aerobic,p_screenshot_path,p_expected_revision)
 on conflict(trainee_id,date) do nothing returning * into v;
 if v.id is null then raise exception 'Concurrent creation; reload' using errcode='PT409';end if;
 else
 update public.daily_steps set steps=p_steps,strength_workout_completed=p_strength,cardio_workout_completed=p_aerobic,screenshot_path=p_screenshot_path,expected_revision=p_expected_revision
 where id=v.id returning * into v;
 end if;return v;
end $$;

create or replace function public.reporting_capabilities() returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object('version',schema_version,'manual_week_cutover',manual_week_cutover) from public.daily_reporting_config
$$;

notify pgrst, 'reload schema';
commit;
