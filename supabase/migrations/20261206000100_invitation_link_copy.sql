begin;

-- Manual invitation-link sharing (copy link for WhatsApp etc.).
--
-- The raw invitation token is still never stored. From this migration on, the
-- application derives every new token as HMAC(server-only key, link_nonce) and
-- stores only the random nonce next to sha256(token). An authorized inviter can
-- therefore re-derive the SAME link that was emailed, without issuing a new
-- token or invalidating the email. A database read alone (nonce + hash) can
-- never open an invitation: the derivation key exists only in the server
-- environment. Rows issued before this migration have no nonce and cannot be
-- copied; they keep working by email and can be re-sent (rotated) explicitly.

alter table public.invitations add column link_nonce text;
alter table public.invitations add constraint invitations_link_nonce_format
  check (link_nonce is null or link_nonce ~ '^[0-9a-f]{64}$');
comment on column public.invitations.link_nonce is
  'Random per-issuance nonce. Token = HMAC(server key, nonce); never selectable by authenticated or Auth roles.';
-- Column-level grants for authenticated/supabase_auth_admin deliberately omit link_nonce.

create function private.protect_invitation_link_nonce()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if new.link_nonce is distinct from old.link_nonce then
    raise exception 'Invitation link nonce is immutable' using errcode='23514';
  end if;
  return new;
end $$;
create trigger invitations_protect_link_nonce before update on public.invitations
  for each row execute function private.protect_invitation_link_nonce();
revoke all on function private.protect_invitation_link_nonce() from public,anon,authenticated,service_role;

-- Same gate as 20261001000600, plus the nonce. Old 5-argument form is replaced
-- (a defaulted 6th argument would otherwise make calls ambiguous).
drop function public.create_coach_invitation(text,text);
drop function public.create_trainee_invitation(text,integer,text);
drop function public.rotate_invitation(uuid,text);
drop function private.issue_invitation(text,text,public.user_role,integer,uuid);

create function private.issue_invitation(p_email text,p_hash text,p_role public.user_role,p_target integer,
  p_previous uuid default null,p_link_nonce text default null)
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
    or p_hash is null or p_hash !~ '^[0-9a-f]{64}$'
    or (p_link_nonce is not null and p_link_nonce !~ '^[0-9a-f]{64}$') then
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
    update public.invitations set revoked_at=v_now where email=v_email
      and accepted_at is null and revoked_at is null and expires_at>v_now;
  end if;
  insert into public.invitations(email,role,token_hash,coach_id,invited_by,initial_target_steps,created_at,expires_at,link_nonce)
    values(v_email,p_role,p_hash,case when p_role='trainee' then v_actor else null end,v_actor,p_target,
      v_now,v_now+pg_catalog.make_interval(hours=>v_limits.ttl_hours),p_link_nonce) returning * into v_new;
  return private.invitation_summary(v_new);
end $$;
revoke all on function private.issue_invitation(text,text,public.user_role,integer,uuid,text) from public,anon,authenticated,service_role;

create function public.create_coach_invitation(p_email text,p_token_hash text,p_link_nonce text default null)
returns jsonb language sql security definer set search_path='' as $$
  select private.issue_invitation(p_email,p_token_hash,'coach',null,null,p_link_nonce)
$$;
create function public.create_trainee_invitation(p_email text,p_initial_target_steps integer,p_token_hash text,p_link_nonce text default null)
returns jsonb language sql security definer set search_path='' as $$
  select private.issue_invitation(p_email,p_token_hash,'trainee',p_initial_target_steps,null,p_link_nonce)
$$;
create function public.rotate_invitation(p_invitation_id uuid,p_token_hash text,p_link_nonce text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_previous public.invitations%rowtype;
begin
  select * into v_previous from public.invitations where id=p_invitation_id
    and (invited_by=auth.uid() or (role='coach' and private.current_role()='admin'));
  if not found then raise exception 'Invitation unavailable' using errcode='HB004'; end if;
  return private.issue_invitation(v_previous.email,p_token_hash,v_previous.role,v_previous.initial_target_steps,v_previous.id,p_link_nonce);
end $$;

-- Explicit "new invitation" for an EXPIRED invitation, reusing its stored terms.
-- Goes through the same gate (membership, conflicts, hourly quota); the expired
-- row stays as history. Never applies to pending, accepted or revoked rows.
create function public.reissue_expired_invitation(p_invitation_id uuid,p_token_hash text,p_link_nonce text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_previous public.invitations%rowtype; v_actor uuid:=auth.uid(); v_role public.user_role;
begin
  select role into v_role from public.profiles where id=v_actor;
  select * into v_previous from public.invitations where id=p_invitation_id;
  -- coalesce: a caller without a profile has a NULL role and must be denied.
  if not found or v_actor is null or not coalesce((v_role='admin' and v_previous.role='coach')
      or (v_role='coach' and v_previous.role='trainee' and v_previous.invited_by=v_actor),false) then
    raise exception 'Invitation unavailable' using errcode='HB004';
  end if;
  if v_previous.accepted_at is not null or v_previous.revoked_at is not null
    or v_previous.expires_at>clock_timestamp() then
    raise exception 'Invitation unavailable' using errcode='HB004';
  end if;
  if p_link_nonce is null then raise exception 'Invalid invitation input' using errcode='22023'; end if;
  return private.issue_invitation(v_previous.email,p_token_hash,v_previous.role,v_previous.initial_target_steps,null,p_link_nonce);
end $$;

-- Returns the nonce for a currently usable invitation the caller may manage.
-- Read-only: no token, no hash, no state change. Authorization mirrors the
-- management UI: admins manage coach invitations; a coach manages only the
-- trainee invitations they issued.
create function public.invitation_link_nonce(p_invitation_id uuid)
returns text language plpgsql stable security definer set search_path='' as $$
declare v_invitation public.invitations%rowtype; v_actor uuid:=auth.uid(); v_role public.user_role;
begin
  select role into v_role from public.profiles where id=v_actor;
  select * into v_invitation from public.invitations where id=p_invitation_id;
  -- coalesce: a caller without a profile has a NULL role and must be denied.
  if not found or v_actor is null or not coalesce((v_role='admin' and v_invitation.role='coach')
      or (v_role='coach' and v_invitation.role='trainee' and v_invitation.invited_by=v_actor),false) then
    raise exception 'Invitation unavailable' using errcode='HB004';
  end if;
  if v_invitation.accepted_at is not null or v_invitation.revoked_at is not null then
    raise exception 'Invitation unavailable' using errcode='HB004';
  end if;
  if v_invitation.expires_at<=clock_timestamp() then
    raise exception 'Invitation expired' using errcode='HB007';
  end if;
  if v_invitation.link_nonce is null then
    raise exception 'Invitation link not copyable' using errcode='HB006';
  end if;
  return v_invitation.link_nonce;
end $$;

revoke all on function public.create_coach_invitation(text,text,text),public.create_trainee_invitation(text,integer,text,text),
  public.rotate_invitation(uuid,text,text),public.reissue_expired_invitation(uuid,text,text),
  public.invitation_link_nonce(uuid) from public,anon,service_role,supabase_auth_admin;
grant execute on function public.create_coach_invitation(text,text,text),public.create_trainee_invitation(text,integer,text,text),
  public.rotate_invitation(uuid,text,text),public.reissue_expired_invitation(uuid,text,text),
  public.invitation_link_nonce(uuid) to authenticated;
comment on function public.rotate_invitation(uuid,text,text) is 'Caller-owned pending invitation only. Atomic revocation + fresh issuance, using stored terms and database TTL/quota. Never returns hashes.';
comment on function private.issue_invitation(text,text,public.user_role,integer,uuid,text) is 'Private shared gate: role from auth.uid(), normalized-email advisory lock, inviter rolling-hour quota. Called only by fixed-purpose privileged wrappers.';
comment on function public.invitation_link_nonce(uuid) is 'Read-only. Nonce of a pending, unexpired invitation the caller manages; useless without the server-only derivation key.';
comment on function public.reissue_expired_invitation(uuid,text,text) is 'Explicit new invitation for an expired one, same terms, same gate and quota.';

notify pgrst, 'reload schema';
commit;
