begin;

-- Mandatory pre-program baseline (activity_baselines: steps/day,
-- strength/week, aerobic/week — all NOT NULL, zero allowed, so a row is
-- complete by definition). Until it exists, NO application role (trainee,
-- student companion = "coach", admin) may write trainee programme data; the
-- baseline itself may be created only by an admin or the assigned student
-- companion. Enforced in the database for every write path (RPCs, direct
-- REST, definer functions, Storage uploads). Reads, authentication,
-- invitations/acceptance, enrolment and assignments are unaffected.
-- No existing row is changed or deleted.

-- 1. Who saved the baseline, in which role, and when. Stamped by the database
--    (clients have no column grant); NULL only for rows created before this
--    migration, whose author was never recorded and is not invented.
alter table public.activity_baselines
  add column created_by uuid references public.profiles(id) on delete set null,
  add column created_by_role public.user_role
    check (created_by_role is null or created_by_role in ('admin','coach'));
comment on column public.activity_baselines.created_by is
  'Admin or assigned student companion who saved the baseline (NULL = created before 20261022000200, unknown).';

create function private.stamp_activity_baseline() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_role public.user_role;
begin
  if current_setting('role',true) = 'authenticated' then
    v_role := (select private.current_role());
    if v_role is distinct from 'admin'::public.user_role
      and not (v_role = 'coach'::public.user_role and private.is_assigned_trainee(new.trainee_id)) then
      raise exception 'Only an admin or the assigned student companion can save the baseline' using errcode='42501';
    end if;
    new.created_by := (select auth.uid());
    new.created_by_role := v_role;
  else
    -- Owner maintenance (e.g. a reviewed operator correction): no app identity.
    new.created_by := null;
    new.created_by_role := null;
  end if;
  new.created_at := statement_timestamp();
  return new;
end $$;
revoke all on function private.stamp_activity_baseline() from public,anon,authenticated,service_role;
create trigger activity_baseline_stamp before insert on public.activity_baselines
  for each row execute function private.stamp_activity_baseline();

-- 2. Prerequisite helpers.
create function private.trainee_baseline_ready(p_trainee_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.activity_baselines where trainee_id=p_trainee_id)
$$;
revoke all on function private.trainee_baseline_ready(uuid) from public,anon,service_role,supabase_auth_admin;
grant execute on function private.trainee_baseline_ready(uuid) to authenticated;

-- Application requests run as the "authenticated" role (also inside
-- security-definer RPCs: SET ROLE is unchanged by them). Owner maintenance and
-- trusted service_role operations are not application writes.
create function private.baseline_write_allowed(p_trainee_id uuid,p_table text)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
  if current_setting('role',true) is distinct from 'authenticated' then return true; end if;
  -- The only trainee-role path to step_targets is invitation acceptance, which
  -- stores the target chosen at invitation time (no baseline can exist yet).
  if p_table = 'step_targets' and (select private.current_role()) = 'trainee'::public.user_role then
    return true;
  end if;
  return private.trainee_baseline_ready(p_trainee_id);
end $$;
revoke all on function private.baseline_write_allowed(uuid,text) from public,anon,service_role,supabase_auth_admin;
grant execute on function private.baseline_write_allowed(uuid,text) to authenticated;

-- PT428 → HTTP 428 Precondition Required through PostgREST (not retried).
create function private.require_trainee_baseline() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_trainee uuid;
begin
  if tg_table_name = 'daily_evidence_reviews' then
    select trainee_id into v_trainee from public.daily_steps where id=new.report_id;
  else
    v_trainee := new.trainee_id;
  end if;
  if not private.baseline_write_allowed(v_trainee,tg_table_name) then
    raise exception 'Trainee baseline required' using errcode='PT428',
      hint='An admin or the assigned student companion must save the pre-program baseline first';
  end if;
  return new;
end $$;
revoke all on function private.require_trainee_baseline() from public,anon,authenticated,service_role;

create trigger require_trainee_baseline before insert or update on public.daily_steps
  for each row execute function private.require_trainee_baseline();
create trigger require_trainee_baseline before insert or update on public.step_targets
  for each row execute function private.require_trainee_baseline();
create trigger require_trainee_baseline before insert or update on public.weekly_coaching_checkins
  for each row execute function private.require_trainee_baseline();
create trigger require_trainee_baseline before insert or update on public.weekly_report_finalizations
  for each row execute function private.require_trainee_baseline();
create trigger require_trainee_baseline before insert or update on public.pilot_weekly_reports
  for each row execute function private.require_trainee_baseline();
create trigger require_trainee_baseline before insert or update on public.daily_evidence_reviews
  for each row execute function private.require_trainee_baseline();

-- 3. Evidence objects are named "<trainee uuid>/<date>/<file>" in both buckets.
create function private.evidence_upload_allowed(p_name text)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare v_id uuid;
begin
  begin
    v_id:=split_part(p_name,'/',1)::uuid;
  exception when others then return false;
  end;
  return private.baseline_write_allowed(v_id,'storage');
end $$;
revoke all on function private.evidence_upload_allowed(text) from public,anon,service_role,supabase_auth_admin;
grant execute on function private.evidence_upload_allowed(text) to authenticated;
-- Restrictive: ANDed with the existing permissive upload policies.
create policy evidence_upload_requires_baseline on storage.objects as restrictive
  for insert to authenticated with check (
    bucket_id not in ('trainee-daily-evidence','pilot-step-evidence')
    or private.evidence_upload_allowed(name)
  );

comment on function private.require_trainee_baseline() is
  'Programme data is written only after an admin or the assigned student companion saved the trainee baseline (20261022000200).';
commit;
