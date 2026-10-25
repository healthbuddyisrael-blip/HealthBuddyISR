-- Rollback for 20261025000200_realtime_change_signals.sql (triggers/policy only).
-- No data is touched. Clients fall back to refresh-on-focus/reconnect polling.
begin;
do $$
declare v_table text;
begin
  foreach v_table in array array['daily_steps','daily_evidence_reviews','weekly_coaching_checkins','weekly_report_finalizations',
    'alert_resolutions','step_targets','activity_baselines','pilot_participants','coach_trainees'] loop
    execute format('drop trigger if exists broadcast_change on public.%I',v_table);
  end loop;
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists healthbuddy_change_signals_receive on realtime.messages';
  end if;
end $$;
drop function private.broadcast_change();
commit;
