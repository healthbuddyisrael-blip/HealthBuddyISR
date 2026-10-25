begin;

-- Cross-session refresh signals via Supabase Realtime Broadcast (private
-- channels). A committed change to reporting data sends a small "something
-- changed for trainee X" message to three private topics:
--   hb:admin            every administrator
--   hb:coach:<coach>    the trainee's assigned coach
--   hb:trainee:<id>     the trainee
-- Payloads carry only table, operation, trainee id and date — never row
-- contents — so clients re-read authoritative data through their normal
-- RLS-protected queries. Broadcast was chosen over Postgres Changes because
-- authorization is one topic policy (no per-row RLS evaluation of the WAL and
-- no row data leaving the database), and it needs no publication changes.
-- Signals are best-effort: a failure is logged as a warning and never blocks
-- or rolls back the write. Clients also revalidate on reconnect/focus.

create function private.broadcast_change() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_row jsonb:=to_jsonb(coalesce(new,old)); v_old jsonb:=case when tg_op='UPDATE' then to_jsonb(old) end;
  v_trainees uuid[]; v_trainee uuid; v_coach uuid; v_payload jsonb;
begin
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null then return null; end if;
  v_trainees:=array_remove(array[
    coalesce((v_row->>'trainee_id')::uuid,(select d.trainee_id from public.daily_steps d where d.id=(v_row->>'report_id')::uuid)),
    (v_old->>'trainee_id')::uuid],null);
  foreach v_trainee in array (select array_agg(distinct t) from unnest(v_trainees) t) loop
    v_payload:=jsonb_build_object('table',tg_table_name,'op',lower(tg_op),'trainee_id',v_trainee,
      'date',coalesce(v_row->>'date',v_row->>'reporting_date',v_row->>'occurrence_date',v_row->>'week_start',v_row->>'effective_from'));
    perform realtime.send(v_payload,'change','hb:admin',true);
    for v_coach in select ct.coach_id from public.coach_trainees ct where ct.trainee_id=v_trainee
      union select (v_old->>'coach_id')::uuid where tg_table_name='coach_trainees' and v_old->>'coach_id' is not null loop
      perform realtime.send(v_payload,'change','hb:coach:'||v_coach,true);
    end loop;
    perform realtime.send(v_payload,'change','hb:trainee:'||v_trainee,true);
  end loop;
  return null;
exception when others then
  raise warning 'realtime change signal skipped (%)',sqlstate;
  return null;
end $$;
revoke all on function private.broadcast_change() from public,anon,authenticated,service_role,supabase_auth_admin;

do $$
declare v_table text;
begin
  foreach v_table in array array['daily_steps','daily_evidence_reviews','weekly_coaching_checkins','weekly_report_finalizations',
    'alert_resolutions','step_targets','activity_baselines','pilot_participants','coach_trainees'] loop
    execute format('create trigger broadcast_change after insert or update or delete on public.%I
      for each row execute function private.broadcast_change()',v_table);
  end loop;
end $$;

-- Receive-only authorization for the private topics (no insert policy, so
-- clients cannot send on them). Created only where Supabase Realtime exists.
do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute $p$create policy healthbuddy_change_signals_receive on realtime.messages for select to authenticated using (
      realtime.messages.extension='broadcast' and (
        (realtime.topic()='hb:admin' and (select private.current_role())='admin')
        or (realtime.topic()='hb:coach:'||(select auth.uid())::text and (select private.current_role())='coach')
        or (realtime.topic()='hb:trainee:'||(select auth.uid())::text and (select private.current_role())='trainee')))$p$;
  end if;
end $$;

commit;
