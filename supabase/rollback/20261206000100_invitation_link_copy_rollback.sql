begin;

-- Reverts 20261206000100. Invitations issued in the meantime keep working by
-- email (their token hashes are untouched); only link copying is removed.
drop function public.invitation_link_nonce(uuid);
drop function public.reissue_expired_invitation(uuid,text,text);
drop function public.create_coach_invitation(text,text,text);
drop function public.create_trainee_invitation(text,integer,text,text);
drop function public.rotate_invitation(uuid,text,text);
drop function private.issue_invitation(text,text,public.user_role,integer,uuid,text);
drop trigger invitations_protect_link_nonce on public.invitations;
drop function private.protect_invitation_link_nonce();
alter table public.invitations drop column link_nonce;

-- Restored verbatim from 20261001000600.
-- Called only by narrow DEFINER wrappers. Locks are transaction-scoped, never table-wide.
-- Inviter lock serializes quota accounting; email lock serializes cross-inviter conflicts.
create function private.issue_invitation(p_email text,p_hash text,p_role public.user_role,p_target integer,p_previous uuid default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_role public.user_role; v_email text:=lower(btrim(p_email));
  v_previous public.invitations%rowtype; v_new public.invitations%rowtype; v_limits record; v_now timestamptz;
begin
  select role into v_role from public.profiles where id=v_actor;
  if v_actor is null or not coalesce((v_role='admin' and p_role='coach' and p_target is null)
    or (v_role='coach' and p_role='trainee' and p_target>0),false) then
    raise exception 'Invitation permission denied' using errcode='42501';
  end if;
  if v_email is null or length(v_email)>254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid invitation input' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('inviter:'||v_actor::text,0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('invite-email:'||v_email,0));
  v_now:=clock_timestamp();
  if exists(select 1 from public.profiles where email=v_email) then
    raise exception 'Existing member' using errcode='HB001';
  end if;
  if p_previous is not null then
    select * into v_previous from public.invitations where id=p_previous for update;
    if not found or v_previous.email is distinct from v_email
      or not (v_previous.invited_by=v_actor or (v_role='admin' and v_previous.role='coach'))
      or v_previous.role is distinct from p_role or v_previous.initial_target_steps is distinct from p_target
      or v_previous.accepted_at is not null or v_previous.revoked_at is not null or v_previous.expires_at<=clock_timestamp() then
      raise exception 'Invitation unavailable' using errcode='HB004';
    end if;
  end if;
  if p_previous is null and exists(select 1 from public.invitations where email=v_email and accepted_at is null
    and revoked_at is null and expires_at>v_now and id is distinct from p_previous) then
    if exists(select 1 from public.invitations where email=v_email and accepted_at is null
      and revoked_at is null and expires_at>v_now and invited_by=v_actor and role=p_role) then
      raise exception 'Duplicate invitation' using errcode='HB002';
    end if;
    raise exception 'Invitation conflict' using errcode='HB003';
  end if;
  if p_previous is not null and exists(select 1 from public.invitations where email=v_email
    and accepted_at is null and revoked_at is null and expires_at>v_now
    and (role is distinct from p_role or not (invited_by=v_actor or (v_role='admin' and role='coach')))) then
    raise exception 'Invitation conflict' using errcode='HB003';
  end if;
  select * into v_limits from private.invitation_limits();
  if (select count(*) from public.invitations where invited_by=v_actor and created_at>v_now-interval '1 hour')>=v_limits.max_per_hour then
    raise exception 'Invitation rate limit' using errcode='HB005';
  end if;
  if p_previous is not null then
    -- Also retire legacy duplicate active rows for the same authorized purpose.
    update public.invitations set revoked_at=v_now where email=v_email
      and accepted_at is null and revoked_at is null and expires_at>v_now;
  end if;
  insert into public.invitations(email,role,token_hash,coach_id,invited_by,initial_target_steps,created_at,expires_at)
    values(v_email,p_role,p_hash,case when p_role='trainee' then v_actor else null end,v_actor,p_target,
      v_now,v_now+pg_catalog.make_interval(hours=>v_limits.ttl_hours)) returning * into v_new;
  return private.invitation_summary(v_new);
end $$;
revoke all on function private.issue_invitation(text,text,public.user_role,integer,uuid) from public,anon,authenticated,service_role;

create function public.create_coach_invitation(p_email text,p_token_hash text)
returns jsonb language sql security definer set search_path='' as $$
  select private.issue_invitation(p_email,p_token_hash,'coach',null)
$$;
create function public.create_trainee_invitation(p_email text,p_initial_target_steps integer,p_token_hash text)
returns jsonb language sql security definer set search_path='' as $$
  select private.issue_invitation(p_email,p_token_hash,'trainee',p_initial_target_steps)
$$;
create function public.rotate_invitation(p_invitation_id uuid,p_token_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_previous public.invitations%rowtype;
begin
  select * into v_previous from public.invitations where id=p_invitation_id
    and (invited_by=auth.uid() or (role='coach' and private.current_role()='admin'));
  if not found then raise exception 'Invitation unavailable' using errcode='HB004'; end if;
  return private.issue_invitation(v_previous.email,p_token_hash,v_previous.role,v_previous.initial_target_steps,v_previous.id);
end $$;
revoke all on function public.create_coach_invitation(text,text),public.create_trainee_invitation(text,integer,text),
  public.rotate_invitation(uuid,text) from public,anon,service_role,supabase_auth_admin;
grant execute on function public.create_coach_invitation(text,text),public.create_trainee_invitation(text,integer,text),
  public.rotate_invitation(uuid,text) to authenticated;
comment on function public.rotate_invitation(uuid,text) is 'Caller-owned pending invitation only. Atomic revocation + fresh issuance, using stored terms and database TTL/quota. Never returns hashes.';
comment on function private.issue_invitation(text,text,public.user_role,integer,uuid) is 'Private shared gate: role from auth.uid(), normalized-email advisory lock, inviter rolling-hour quota. Called only by fixed-purpose privileged wrappers.';


notify pgrst, 'reload schema';
commit;
