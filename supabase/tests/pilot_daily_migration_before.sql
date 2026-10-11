-- Local release harness only: populate legacy rows before the new migration.
begin;
insert into auth.users(id,email,email_confirmed_at) values
('b9000000-0000-4000-8000-000000000001','migration-admin@example.test',now()),
('b9000000-0000-4000-8000-000000000002','migration-coach@example.test',now()),
('b9000000-0000-4000-8000-000000000004','migration-participant@example.test',now());
insert into public.profiles(id,email,full_name,role)
select id,email,email,case right(id::text,1) when '1' then 'admin' when '2' then 'coach' else 'trainee' end::public.user_role
from auth.users where id::text like 'b9000000%';
insert into public.coach_trainees(coach_id,trainee_id) values('b9000000-0000-4000-8000-000000000002','b9000000-0000-4000-8000-000000000004');
insert into public.step_targets(trainee_id,created_by,effective_from,target_steps)
values('b9000000-0000-4000-8000-000000000004','b9000000-0000-4000-8000-000000000002',public.business_date(),8000);
insert into public.daily_steps(trainee_id,date,steps,strength_workout_completed,cardio_workout_completed)
values('b9000000-0000-4000-8000-000000000004','2026-10-04',4321,true,false);
insert into public.pilot_participants(trainee_id,starts_on,created_by)
values('b9000000-0000-4000-8000-000000000004','2026-10-04','b9000000-0000-4000-8000-000000000001');
insert into storage.objects(bucket_id,name) values('pilot-step-evidence','b9000000-0000-4000-8000-000000000004/2026-10-04/b9000000-0000-4000-8000-000000000009.png');
insert into public.pilot_weekly_reports(trainee_id,coach_id,week_start,average_daily_steps,screenshot_path)
values('b9000000-0000-4000-8000-000000000004','b9000000-0000-4000-8000-000000000002','2026-10-04',6123.45,'b9000000-0000-4000-8000-000000000004/2026-10-04/b9000000-0000-4000-8000-000000000009.png');
create table public.local_daily_migration_snapshot(name text primary key,rows jsonb);
revoke all on public.local_daily_migration_snapshot from public,anon,authenticated,service_role;
do $$ declare t text; v jsonb;
begin
  foreach t in array array['profiles','coach_trainees','daily_steps','step_targets','activity_baselines','weekly_coaching_checkins','pilot_participants','pilot_weekly_reports'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]''::jsonb) from public.%I t',t) into v;
    insert into public.local_daily_migration_snapshot values(t,v);
  end loop;
  insert into public.local_daily_migration_snapshot select 'storage.objects',coalesce(jsonb_agg(to_jsonb(o) order by to_jsonb(o)::text),'[]'::jsonb) from storage.objects o;
end $$;
commit;
