-- Permanent deletion of a coach or trainee by an administrator (additive).
-- Deleting a coach also deletes every trainee assigned to that coach. All of
-- their records are erased; nothing is anonymised or kept. Administrators
-- cannot be deleted here. Records the deleted people wrote about anyone who is
-- NOT being deleted keep their RESTRICT foreign keys, so such a delete fails
-- (23503) instead of leaving dangling authors.
-- The database part runs atomically; the caller then removes the returned
-- Storage files and Auth accounts through the service APIs.
begin;

create function public.delete_person(p_person_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_role public.user_role; v_people uuid[]; v_trainees uuid[]; v_emails text[]; v_files jsonb;
begin
  if (select private.current_role()) is distinct from 'admin'::public.user_role then raise exception 'Admin required' using errcode='42501'; end if;
  if p_person_id is null or p_person_id=(select auth.uid()) then raise exception 'Invalid person' using errcode='22023'; end if;
  select role into v_role from public.profiles where id=p_person_id for update;
  if v_role is null then raise exception 'Person not found' using errcode='P0002'; end if;
  if v_role not in('coach','trainee') then raise exception 'Only coaches and trainees can be deleted' using errcode='22023'; end if;
  if v_role='coach' then
    select coalesce(array_agg(trainee_id),'{}') into v_trainees from public.coach_trainees where coach_id=p_person_id;
  else
    v_trainees:=array[p_person_id];
  end if;
  v_people:=array[p_person_id]||array(select unnest(v_trainees) except select p_person_id);
  perform 1 from public.profiles where id=any(v_people) order by id for update;
  select array_agg(email) into v_emails from public.profiles where id=any(v_people);
  select coalesce(jsonb_agg(jsonb_build_object('bucket',bucket_id,'name',name)),'[]') into v_files
    from storage.objects where split_part(name,'/',1)=any(v_trainees::text[]);

  delete from public.daily_evidence_reviews e using public.daily_report_revisions r
    where e.report_id=r.report_id and e.revision=r.revision and r.trainee_id=any(v_trainees);
  delete from public.daily_report_revisions where trainee_id=any(v_trainees);
  delete from public.weekly_report_finalization_events where trainee_id=any(v_trainees);
  delete from public.weekly_report_finalizations where trainee_id=any(v_trainees);
  delete from public.pilot_weekly_reports where trainee_id=any(v_trainees);
  delete from public.alert_resolutions where trainee_id=any(v_trainees);
  delete from public.weekly_coaching_checkins where trainee_id=any(v_trainees);
  delete from public.pilot_participants where trainee_id=any(v_trainees);
  delete from public.step_targets where trainee_id=any(v_trainees);
  delete from public.activity_baselines where trainee_id=any(v_trainees);
  delete from public.daily_steps where trainee_id=any(v_trainees);
  delete from public.coach_trainees where trainee_id=any(v_trainees) or coach_id=p_person_id;
  delete from public.invitations where lower(email)=any(select lower(unnest(v_emails)));
  delete from public.profiles where id=any(v_people);
  return jsonb_build_object('people',to_jsonb(v_people),'files',v_files);
end $$;
revoke all on function public.delete_person(uuid) from public,anon,service_role,supabase_auth_admin;
grant execute on function public.delete_person(uuid) to authenticated;

create or replace function public.reporting_capabilities() returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object('version',schema_version,'manual_week_cutover',manual_week_cutover,'weekly_workflow',1,'alert_lifecycle',1,
  'alert_coverage',1,'day_check',1,'person_delete',1,'evidence_review_required',evidence_review_required) from public.daily_reporting_config
$$;

notify pgrst, 'reload schema';
commit;
