-- Disposable migrated database only; all synthetic fixtures roll back.
-- 20261206000100: copyable invitation links (nonce lookup + explicit re-issue).
begin;
create function pg_temp.assert_true(p_value boolean,p_label text) returns void language plpgsql as $$
begin if p_value is distinct from true then raise exception 'FAILED: %',p_label; end if; end $$;
create function pg_temp.expect_error(p_sql text,p_state text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlstate=p_state then return; end if;
    raise exception 'Expected %, got %: %',p_state,sqlstate,sqlerrm;
  end;
  raise exception 'Expected failure: %',p_sql;
end $$;
insert into auth.users(id,email,email_confirmed_at) values
 ('41000000-0000-4000-8000-000000000001','link-admin@example.test',now()),
 ('41000000-0000-4000-8000-000000000002','link-coach@example.test',now()),
 ('41000000-0000-4000-8000-000000000003','link-other-coach@example.test',now()),
 ('41000000-0000-4000-8000-000000000004','link-trainee@example.test',now()),
 ('41000000-0000-4000-8000-000000000005','link-new-coach@example.test',now()),
 ('41000000-0000-4000-8000-000000000006','link-unprofiled@example.test',now());
insert into public.profiles(id,email,full_name,role) values
 ('41000000-0000-4000-8000-000000000001','link-admin@example.test','Admin','admin'),
 ('41000000-0000-4000-8000-000000000002','link-coach@example.test','Coach','coach'),
 ('41000000-0000-4000-8000-000000000003','link-other-coach@example.test','Other Coach','coach'),
 ('41000000-0000-4000-8000-000000000004','link-trainee@example.test','Trainee','trainee');
insert into public.coach_trainees(coach_id,trainee_id) values('41000000-0000-4000-8000-000000000002','41000000-0000-4000-8000-000000000004');
insert into public.step_targets(trainee_id,target_steps,effective_from,created_by) values('41000000-0000-4000-8000-000000000004',8000,public.business_date(),'41000000-0000-4000-8000-000000000002');
set constraints all immediate;
create temporary table ids(name text primary key,id uuid);
grant select,insert on ids to authenticated;

-- Issuance stores the nonce; summaries never expose it or the hash.
set local role authenticated;
select set_config('request.jwt.claim.sub','41000000-0000-4000-8000-000000000001',true);
select pg_temp.expect_error($$select public.create_coach_invitation('bad-nonce@example.test',repeat('a',64),'XYZ')$$,'22023');
select pg_temp.expect_error($$select public.create_coach_invitation('bad-nonce@example.test',repeat('a',64),repeat('A',64))$$,'22023');
do $$ declare v jsonb; begin
  v:=public.create_coach_invitation('link-new-coach@example.test',repeat('a',64),repeat('1',64));
  perform pg_temp.assert_true(not (v ? 'link_nonce') and not (v ? 'token_hash'),'summary hides nonce and hash');
  insert into ids values('coach_invite',(v->>'id')::uuid);
end $$;
select pg_temp.assert_true(public.invitation_link_nonce((select id from ids where name='coach_invite'))=repeat('1',64),'admin reads coach invitation nonce');
select pg_temp.assert_true(public.invitation_link_nonce((select id from ids where name='coach_invite'))=repeat('1',64),'repeat copy returns the same nonce');
select pg_temp.expect_error($$select link_nonce from public.invitations$$,'42501');
select pg_temp.expect_error($$select public.invitation_link_nonce('41000000-0000-4000-8000-0000000000ff')$$,'HB004');

-- Coach: own trainee invitations only.
select set_config('request.jwt.claim.sub','41000000-0000-4000-8000-000000000002',true);
select pg_temp.expect_error($$select public.invitation_link_nonce((select id from ids where name='coach_invite'))$$,'HB004');
do $$ declare v jsonb; begin
  v:=public.create_trainee_invitation('link-new-trainee@example.test',9000,repeat('b',64),repeat('2',64));
  insert into ids values('trainee_invite',(v->>'id')::uuid);
end $$;
select pg_temp.assert_true(public.invitation_link_nonce((select id from ids where name='trainee_invite'))=repeat('2',64),'coach reads own trainee nonce');
select set_config('request.jwt.claim.sub','41000000-0000-4000-8000-000000000003',true);
select pg_temp.expect_error($$select public.invitation_link_nonce((select id from ids where name='trainee_invite'))$$,'HB004');
select pg_temp.expect_error($$select public.reissue_expired_invitation((select id from ids where name='trainee_invite'),repeat('c',64),repeat('3',64))$$,'HB004');
select set_config('request.jwt.claim.sub','41000000-0000-4000-8000-000000000004',true);
select pg_temp.expect_error($$select public.invitation_link_nonce((select id from ids where name='trainee_invite'))$$,'HB004');
select pg_temp.expect_error($$select public.invitation_link_nonce((select id from ids where name='coach_invite'))$$,'HB004');
select set_config('request.jwt.claim.sub','41000000-0000-4000-8000-000000000006',true);
select pg_temp.expect_error($$select public.invitation_link_nonce((select id from ids where name='coach_invite'))$$,'HB004');
-- Admins manage coach invitations; trainee invitations belong to their coach.
select set_config('request.jwt.claim.sub','41000000-0000-4000-8000-000000000001',true);
select pg_temp.expect_error($$select public.invitation_link_nonce((select id from ids where name='trainee_invite'))$$,'HB004');
reset role;
set local role anon;
select pg_temp.expect_error($$select public.invitation_link_nonce('41000000-0000-4000-8000-0000000000ff')$$,'42501');
reset role;
set local role supabase_auth_admin;
select pg_temp.expect_error($$select link_nonce from public.invitations$$,'42501');
reset role;

-- Copying is read-only: no new rows, no token/state change.
select pg_temp.assert_true((select count(*)=2 and bool_and(revoked_at is null and accepted_at is null) from public.invitations where email like 'link-new-%'),'copy changed nothing');
select pg_temp.assert_true((select token_hash=repeat('a',64) from public.invitations where id=(select id from ids where name='coach_invite')),'hash unchanged');
select pg_temp.expect_error($$update public.invitations set link_nonce=repeat('9',64) where id=(select id from ids where name='coach_invite')$$,'23514');

-- Legacy (pre-migration) invitation: no nonce, explicit HB006.
insert into public.invitations(email,role,token_hash,invited_by,expires_at)
  values('link-legacy@example.test','coach',repeat('d',64),'41000000-0000-4000-8000-000000000001',now()+interval '7 days');
insert into ids select 'legacy',id from public.invitations where email='link-legacy@example.test';
set local role authenticated;
select set_config('request.jwt.claim.sub','41000000-0000-4000-8000-000000000001',true);
select pg_temp.expect_error($$select public.invitation_link_nonce((select id from public.invitations where email='link-legacy@example.test'))$$,'HB006');
-- Re-sending (rotation) gives a legacy row a copyable successor and retires the old link.
do $$ declare v jsonb; begin
  v:=public.rotate_invitation((select id from public.invitations where email='link-legacy@example.test'),repeat('e',64),repeat('4',64));
  insert into ids values('rotated',(v->>'id')::uuid);
end $$;
select pg_temp.assert_true(public.invitation_link_nonce((select id from ids where name='rotated'))=repeat('4',64),'rotated invitation copyable');
select pg_temp.expect_error($$select public.invitation_link_nonce((select id from ids where name='legacy'))$$,'HB004');
reset role;

-- Expired: copy says HB007; explicit re-issue creates a new invitation once.
insert into public.invitations(email,role,token_hash,invited_by,created_at,expires_at,link_nonce)
  values('link-expired@example.test','coach',repeat('f',64),'41000000-0000-4000-8000-000000000001',now()-interval '8 days',now()-interval '1 day',repeat('5',64));
insert into ids select 'expired',id from public.invitations where email='link-expired@example.test';
set local role authenticated;
select set_config('request.jwt.claim.sub','41000000-0000-4000-8000-000000000001',true);
select pg_temp.expect_error($$select public.invitation_link_nonce((select id from ids where name='expired'))$$,'HB007');
select pg_temp.expect_error($$select public.reissue_expired_invitation((select id from ids where name='coach_invite'),repeat('7',64),repeat('6',64))$$,'HB004');
select pg_temp.expect_error($$select public.reissue_expired_invitation((select id from ids where name='expired'),repeat('7',64),null)$$,'22023');
select set_config('request.jwt.claim.sub','41000000-0000-4000-8000-000000000002',true);
select pg_temp.expect_error($$select public.reissue_expired_invitation((select id from ids where name='expired'),repeat('7',64),repeat('6',64))$$,'HB004');
select set_config('request.jwt.claim.sub','41000000-0000-4000-8000-000000000001',true);
do $$ declare v jsonb; begin
  v:=public.reissue_expired_invitation((select id from ids where name='expired'),repeat('7',64),repeat('6',64));
  perform pg_temp.assert_true(v->>'email'='link-expired@example.test' and v->>'role'='coach' and (v->>'expires_at')::timestamptz>now(),'re-issue keeps terms with fresh TTL');
  perform pg_temp.assert_true(not (v ? 'link_nonce') and not (v ? 'token_hash'),'re-issue hides secrets');
  insert into ids values('reissued',(v->>'id')::uuid);
end $$;
select pg_temp.assert_true(public.invitation_link_nonce((select id from ids where name='reissued'))=repeat('6',64),'re-issued invitation copyable');
select pg_temp.expect_error($$select public.reissue_expired_invitation((select id from ids where name='expired'),repeat('8',64),repeat('8',64))$$,'HB002');
reset role;
select pg_temp.assert_true((select accepted_at is null and revoked_at is null from public.invitations where id=(select id from ids where name='expired')),'expired row kept as history');

-- Completed registration: the link stops working everywhere.
set local role service_role;
select pg_temp.assert_true(public.accept_invitation(repeat('a',64),'41000000-0000-4000-8000-000000000005','New Coach')='coach','copied/emailed token activates');
select pg_temp.expect_error($$select public.accept_invitation(repeat('a',64),'41000000-0000-4000-8000-000000000005','New Coach')$$,'P0001');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','41000000-0000-4000-8000-000000000001',true);
select pg_temp.expect_error($$select public.invitation_link_nonce((select id from ids where name='coach_invite'))$$,'HB004');
-- Revoked: not copyable.
select public.revoke_invitation((select id from ids where name='reissued'));
select pg_temp.expect_error($$select public.invitation_link_nonce((select id from ids where name='reissued'))$$,'HB004');
reset role;
set local role supabase_auth_admin;
select pg_temp.assert_true(private.before_user_created('{"user":{"email":"link-new-coach@example.test"}}') ? 'error','accepted invitation no longer allows signup');
reset role;
rollback;
\echo 'Invitation link copy, authorization, expiry re-issue, legacy and completion assertions passed.'
