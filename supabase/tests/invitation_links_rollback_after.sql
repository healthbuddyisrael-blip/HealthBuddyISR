-- After 20261206000100 rollback: original signatures work, link functions are gone.
begin;
create function pg_temp.assert_true(p_value boolean,p_label text) returns void language plpgsql as $$
begin if p_value is distinct from true then raise exception 'FAILED: %',p_label; end if; end $$;
select pg_temp.assert_true(to_regprocedure('public.invitation_link_nonce(uuid)') is null,'nonce lookup removed');
select pg_temp.assert_true(to_regprocedure('public.reissue_expired_invitation(uuid,text,text)') is null,'re-issue removed');
select pg_temp.assert_true(to_regprocedure('public.create_coach_invitation(text,text)') is not null,'coach issuance restored');
select pg_temp.assert_true(to_regprocedure('public.create_trainee_invitation(text,integer,text)') is not null,'trainee issuance restored');
select pg_temp.assert_true(to_regprocedure('public.rotate_invitation(uuid,text)') is not null,'rotation restored');
select pg_temp.assert_true(not exists(select 1 from information_schema.columns where table_schema='public' and table_name='invitations' and column_name='link_nonce'),'nonce column dropped');
select pg_temp.assert_true(has_function_privilege('authenticated','public.create_coach_invitation(text,text)','execute')
  and not has_function_privilege('anon','public.create_coach_invitation(text,text)','execute'),'issuance grants restored');
rollback;
\echo 'Invitation link rollback verified.'
