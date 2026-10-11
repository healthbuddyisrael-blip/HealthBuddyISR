begin;
alter table public.daily_steps add column screenshot_path text unique;
alter table public.daily_steps add column revision integer not null default 0 check(revision>=0);
alter table public.daily_steps add column expected_revision integer;
alter table public.daily_steps add column created_by uuid references public.profiles(id) on delete restrict;
alter table public.daily_steps add column created_by_role public.user_role;
alter table public.daily_steps add column updated_by uuid references public.profiles(id) on delete restrict;
alter table public.daily_steps add column updated_by_role public.user_role;
alter table public.daily_steps add column created_by_name text;
alter table public.daily_steps add column updated_by_name text;
grant insert(screenshot_path,expected_revision),update(screenshot_path,expected_revision) on public.daily_steps to authenticated;
create function private.can_report_daily(p_trainee_id uuid) returns boolean language sql stable security invoker set search_path='' as $$
 select ((select private.current_role())='trainee' and p_trainee_id=(select auth.uid()))
 or ((select private.current_role())='coach' and private.is_assigned_trainee(p_trainee_id))
$$;
revoke all on function private.can_report_daily(uuid) from public,anon,service_role;
grant execute on function private.can_report_daily(uuid) to authenticated;
create policy coach_daily_insert on public.daily_steps for insert to authenticated with check(
 (select private.current_role())='coach' and private.is_assigned_trainee(trainee_id)
 and exists(select 1 from public.pilot_participants where trainee_id=daily_steps.trainee_id and daily_steps.date>=starts_on and (ends_on is null or daily_steps.date<=ends_on)));
create policy coach_daily_update on public.daily_steps for update to authenticated using(
 (select private.current_role())='coach' and private.is_assigned_trainee(trainee_id)
 and exists(select 1 from public.pilot_participants where trainee_id=daily_steps.trainee_id and daily_steps.date>=starts_on and (ends_on is null or daily_steps.date<=ends_on))) with check(
 (select private.current_role())='coach' and private.is_assigned_trainee(trainee_id)
 and exists(select 1 from public.pilot_participants where trainee_id=daily_steps.trainee_id and daily_steps.date>=starts_on and (ends_on is null or daily_steps.date<=ends_on)));
create table public.daily_reporting_config(id boolean primary key default true check(id),schema_version integer not null check(schema_version=2),manual_week_cutover date not null);
insert into public.daily_reporting_config values(true,2,public.coaching_week_start(public.business_date())+7);
alter table public.daily_reporting_config enable row level security;
revoke all on public.daily_reporting_config from public,anon,authenticated,service_role;
grant select on public.daily_reporting_config to authenticated;
create policy daily_config_read on public.daily_reporting_config for select to authenticated using((select private.current_role()) is not null);
create function public.reporting_capabilities() returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object('version',schema_version,'manual_week_cutover',manual_week_cutover) from public.daily_reporting_config
$$;
revoke all on function public.reporting_capabilities() from public,anon,service_role;
grant execute on function public.reporting_capabilities() to authenticated;

create table public.daily_report_revisions(
 report_id uuid not null references public.daily_steps(id) on delete restrict,revision integer not null check(revision>=0),
 trainee_id uuid not null references public.profiles(id) on delete restrict,reporting_date date not null,
 steps integer not null check(steps>=0),strength_completed boolean,aerobic_completed boolean,screenshot_path text,
 submitted_by uuid references public.profiles(id) on delete restrict,submitted_by_role public.user_role,submitted_by_name text,recorded_at timestamptz not null default statement_timestamp(),
 check((submitted_by is null)=(submitted_by_role is null)),check(revision=0 or (screenshot_path is not null and submitted_by is not null)),
 primary key(report_id,revision));
create index daily_revision_evidence on public.daily_report_revisions(screenshot_path);
create table public.daily_evidence_reviews(
 report_id uuid not null,revision integer not null,status text not null check(status in('verified','rejected')),
 reason text not null default '' check(length(reason)<=500),reviewed_by uuid not null references public.profiles(id) on delete restrict,
 reviewed_at timestamptz not null default statement_timestamp(),primary key(report_id,revision),
 foreign key(report_id,revision) references public.daily_report_revisions(report_id,revision) on delete restrict,
 check(status<>'rejected' or length(btrim(reason))>0));
alter table public.daily_report_revisions enable row level security;
alter table public.daily_evidence_reviews enable row level security;
revoke all on public.daily_report_revisions,public.daily_evidence_reviews from public,anon,authenticated,service_role;
grant select on public.daily_report_revisions,public.daily_evidence_reviews to authenticated;
grant insert(report_id,revision,status,reason,reviewed_by) on public.daily_evidence_reviews to authenticated;
create policy daily_revisions_read on public.daily_report_revisions for select to authenticated using(
 trainee_id=(select auth.uid()) or private.is_assigned_trainee(trainee_id) or (select private.current_role())='admin');
create policy daily_reviews_read on public.daily_evidence_reviews for select to authenticated using(
 exists(select 1 from public.daily_report_revisions r where r.report_id=daily_evidence_reviews.report_id and r.revision=daily_evidence_reviews.revision));
create policy daily_reviews_insert on public.daily_evidence_reviews for insert to authenticated with check(
 (select private.current_role())='admin' and reviewed_by=(select auth.uid()));

create function private.trainee_evidence_access(p_name text,p_write boolean default false) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare v_id uuid;v_date date;
begin
 if p_name is null or p_name !~ '^[0-9a-f-]{36}/[0-9]{4}-[0-9]{2}-[0-9]{2}/[0-9a-f-]{36}\.(png|jpg|webp)$' then return false;end if;
 begin v_id:=split_part(p_name,'/',1)::uuid;v_date:=split_part(p_name,'/',2)::date;
 exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format then return false;end;
 if p_write then return private.can_report_daily(v_id)
 and exists(select 1 from public.pilot_participants where trainee_id=v_id and v_date>=starts_on and (ends_on is null or v_date<=ends_on))
 and v_date<=public.business_date();end if;
 return (v_id=(select auth.uid()) and (select private.current_role())='trainee')
 or private.is_assigned_trainee(v_id) or (select private.current_role())='admin';
end $$;
revoke all on function private.trainee_evidence_access(text,boolean) from public,anon,service_role;
grant execute on function private.trainee_evidence_access(text,boolean) to authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('trainee-daily-evidence','trainee-daily-evidence',false,3145728,array['image/png','image/jpeg','image/webp']);
create policy trainee_evidence_read on storage.objects for select to authenticated using(bucket_id='trainee-daily-evidence' and private.trainee_evidence_access(name));
create policy trainee_evidence_insert on storage.objects for insert to authenticated with check(bucket_id='trainee-daily-evidence' and private.trainee_evidence_access(name,true));
-- No application DELETE or UPDATE policy: every image remains immutable.

-- Caller-bound lock helpers: no activity write privileges and no arbitrary identity.
create function private.lock_daily_enrollment(p_trainee_id uuid,p_date date) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not coalesce(private.can_report_daily(p_trainee_id),false) then return false;end if;
 perform 1 from public.pilot_participants m join public.coach_trainees ct on ct.trainee_id=m.trainee_id
 where m.trainee_id=p_trainee_id and p_date>=m.starts_on and (m.ends_on is null or p_date<=m.ends_on)
 and (p_trainee_id=(select auth.uid()) or ct.coach_id=(select auth.uid())) for share of m,ct;
 return found;
end $$;
create function private.lock_daily_evidence(p_path text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not private.trainee_evidence_access(p_path,true) then return false;end if;
 perform 1 from storage.objects where bucket_id='trainee-daily-evidence' and name=p_path for share;
 return found;
end $$;
revoke all on function private.lock_daily_enrollment(uuid,date),private.lock_daily_evidence(text) from public,anon,service_role;
grant execute on function private.lock_daily_enrollment(uuid,date),private.lock_daily_evidence(text) to authenticated;

-- Activity writes use invoker security and existing trainee ownership RLS.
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
  if tg_op='UPDATE' and new.expected_revision is distinct from old.revision then raise exception 'Report changed; reload' using errcode='40001';end if;
  if tg_op='INSERT' and new.expected_revision is not null then raise exception 'Concurrent creation; reload' using errcode='40001';end if;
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
-- Definer privileges are limited to immutable audit side effects.
create function private.record_daily_revision() returns trigger language plpgsql security definer set search_path='' as $$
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
revoke all on function private.record_daily_revision() from public,anon,authenticated,service_role;
create trigger daily_revision_append after insert or update on public.daily_steps for each row execute function private.record_daily_revision();

create function public.save_daily_report(p_trainee_id uuid,p_date date,p_steps integer,p_strength boolean,p_aerobic boolean,p_screenshot_path text,p_expected_revision integer default null)
returns public.daily_steps language plpgsql security invoker set search_path='' as $$
declare v public.daily_steps;
begin
 if not coalesce(private.can_report_daily(p_trainee_id),false) then raise exception 'Own trainee or assigned coach required' using errcode='42501';end if;
 if not private.lock_daily_enrollment(p_trainee_id,p_date) or p_date is null or not isfinite(p_date) or p_date>public.business_date() or p_strength is null or p_aerobic is null or p_screenshot_path is null then
 raise exception 'Eligible date, activity and evidence required' using errcode='23514';end if;
 select * into v from public.daily_steps where trainee_id=p_trainee_id and date=p_date for update;
 if (found and p_expected_revision is distinct from v.revision) or (not found and p_expected_revision is not null) then
 raise exception 'Report changed; reload' using errcode='40001';end if;
 if v.id is null then
 insert into public.daily_steps(trainee_id,date,steps,strength_workout_completed,cardio_workout_completed,screenshot_path,expected_revision)
 values(p_trainee_id,p_date,p_steps,p_strength,p_aerobic,p_screenshot_path,p_expected_revision)
 on conflict(trainee_id,date) do nothing returning * into v;
 if v.id is null then raise exception 'Concurrent creation; reload' using errcode='40001';end if;
 else
 update public.daily_steps set steps=p_steps,strength_workout_completed=p_strength,cardio_workout_completed=p_aerobic,screenshot_path=p_screenshot_path,expected_revision=p_expected_revision
 where id=v.id returning * into v;
 end if;return v;
end $$;
revoke all on function public.save_daily_report(uuid,date,integer,boolean,boolean,text,integer) from public,anon,service_role;
grant execute on function public.save_daily_report(uuid,date,integer,boolean,boolean,text,integer) to authenticated;

create function private.review_current_revision() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(new.report_id::text,0));
 perform 1 from public.daily_steps where id=new.report_id and revision=new.revision and screenshot_path is not null;
 if not found then raise exception 'Current evidence revision required' using errcode='40001';end if;return new;
end $$;
revoke all on function private.review_current_revision() from public,anon,authenticated,service_role;
create trigger review_current_revision before insert on public.daily_evidence_reviews for each row execute function private.review_current_revision();
create function public.review_daily_evidence(p_report_id uuid,p_revision integer,p_status text,p_reason text default '')
returns void language plpgsql security invoker set search_path='' as $$
begin
 if (select private.current_role()) is distinct from 'admin'::public.user_role then raise exception 'Admin required' using errcode='42501';end if;
 insert into public.daily_evidence_reviews(report_id,revision,status,reason,reviewed_by)
 values(p_report_id,p_revision,p_status,btrim(coalesce(p_reason,'')),(select auth.uid()));
end $$;
revoke all on function public.review_daily_evidence(uuid,integer,text,text) from public,anon,service_role;
grant execute on function public.review_daily_evidence(uuid,integer,text,text) to authenticated;
create function private.daily_enrollment_history_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.daily_report_revisions where trainee_id=new.trainee_id and
 (reporting_date<new.starts_on or (new.ends_on is not null and reporting_date>new.ends_on))) then
 raise exception 'Enrollment must retain daily history' using errcode='23514';end if;return new;
end $$;
revoke all on function private.daily_enrollment_history_guard() from public,anon,authenticated,service_role;
create trigger daily_enrollment_history_guard before update on public.pilot_participants for each row execute function private.daily_enrollment_history_guard();
-- weekly_activity/pilot_weekly_figures stay intact: historical submitted manual > daily,
-- never additive. daily_steps remains the single canonical daily activity table.
create function public.get_trainee_daily_overview(p_week_start date,p_page integer default 1,p_coach_id uuid default null)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
 if not coalesce((select private.current_role()) in('admin','coach'),false) then raise exception 'Coach or admin required' using errcode='42501';end if;
 if p_week_start is null or not isfinite(p_week_start) or extract(dow from p_week_start)<>0 or p_week_start>public.coaching_week_start(public.business_date()) or p_page is null or p_page<1 then raise exception 'Invalid week' using errcode='22023';end if;
 with facts as materialized(
 select m.trainee_id,p.full_name as trainee_name,ct.coach_id,c.full_name as coach_name,
 greatest(0,least(p_week_start+6,coalesce(m.ends_on,p_week_start+6),public.business_date())-greatest(p_week_start,m.starts_on)+1) as expected,
 coalesce(s.completed,0) as completed,coalesce(s.late,0) as late,coalesce(s.evidence,0) as evidence,s.average_daily_steps,
 coalesce(s.strength_count,0)>0 as strength,coalesce(s.aerobic_count,0)>0 as aerobic,
 coalesce(s.strength_count,0) as "strengthCount",coalesce(s.aerobic_count,0) as "aerobicCount",
 coalesce(s.strength_known,0) as "strengthKnown",coalesce(s.aerobic_known,0) as "aerobicKnown",
 coalesce(s.pending,0) as pending,coalesce(s.verified,0) as verified,coalesce(s.rejected,0) as rejected,
 coalesce(s.completed,0)-coalesce(s.evidence,0) as "unknownEvidence",
 coalesce(s.trainee_reports,0) as "traineeReports",coalesce(s.coach_reports,0) as "coachReports",coalesce(s.unknown_actor,0) as "unknownActor",
 coalesce(s.trainee_edits,0) as "traineeEdits",coalesce(s.coach_edits,0) as "coachEdits",
 coalesce(s.reported_steps,0) as "reportedSteps",
 (select case when count(*)=count(public.get_step_target(m.trainee_id,p_week_start+n)) then sum(public.get_step_target(m.trainee_id,p_week_start+n)) end
  from generate_series(0,6)n where p_week_start+n>=m.starts_on and (m.ends_on is null or p_week_start+n<=m.ends_on)) as "weeklyGoal",
 array(select (p_week_start+n)::text from generate_series(0,6)n where p_week_start+n between greatest(p_week_start,m.starts_on) and least(p_week_start+6,coalesce(m.ends_on,p_week_start+6),public.business_date())
  and not exists(select 1 from public.daily_steps d where d.trainee_id=m.trainee_id and d.date=p_week_start+n)) as "missingDates",
 coalesce(h.call_completed,w.call_completed,false) as call_completed,
 case when h.id is not null then h.call_date else w.call_date end as call_date,
 case when h.id is not null then h.next_week_goal else w.next_week_goal end as next_week_goal,
 public.get_step_target(m.trainee_id,p_week_start+6) as step_target,coalesce(s.target_days,0) as target_days,
 case when s.completed=7 then s.average_daily_steps-(select avg(d.steps) from public.daily_steps d where d.trainee_id=m.trainee_id and d.date between p_week_start-7 and p_week_start-1 having count(*)=7) end as step_change
 from public.pilot_participants m join public.profiles p on p.id=m.trainee_id
 left join public.coach_trainees ct on ct.trainee_id=m.trainee_id left join public.profiles c on c.id=ct.coach_id
 left join public.weekly_coaching_checkins h on h.trainee_id=m.trainee_id and h.week_start=p_week_start
 left join public.pilot_weekly_reports w on w.trainee_id=m.trainee_id and w.week_start=p_week_start and w.status='submitted'
 left join lateral(
 select count(*) as completed,count(*) filter(where public.business_date(d.created_at)>d.date) as late,
 count(*) filter(where d.screenshot_path is not null) as evidence,avg(d.steps) as average_daily_steps,sum(d.steps) as reported_steps,
 count(*) filter(where d.strength_workout_completed) as strength_count,count(*) filter(where d.cardio_workout_completed) as aerobic_count,
 count(d.strength_workout_completed) as strength_known,count(d.cardio_workout_completed) as aerobic_known,
 count(*) filter(where d.screenshot_path is not null and r.status is null) as pending,
 count(*) filter(where r.status='verified') as verified,count(*) filter(where r.status='rejected') as rejected,
 count(*) filter(where d.created_by_role='trainee') as trainee_reports,count(*) filter(where d.created_by_role='coach') as coach_reports,count(*) filter(where d.created_by is null) as unknown_actor,
 (select count(*) from public.daily_report_revisions a where a.trainee_id=m.trainee_id and a.reporting_date between p_week_start and p_week_start+6
  and (a.revision>1 or (a.revision=1 and exists(select 1 from public.daily_report_revisions previous where previous.report_id=a.report_id and previous.revision=0))) and a.submitted_by_role='trainee') as trainee_edits,
 (select count(*) from public.daily_report_revisions a where a.trainee_id=m.trainee_id and a.reporting_date between p_week_start and p_week_start+6
  and (a.revision>1 or (a.revision=1 and exists(select 1 from public.daily_report_revisions previous where previous.report_id=a.report_id and previous.revision=0))) and a.submitted_by_role='coach') as coach_edits,
 count(*) filter(where d.steps>=public.get_step_target(m.trainee_id,d.date)) as target_days
 from public.daily_steps d left join public.daily_evidence_reviews r on r.report_id=d.id and r.revision=d.revision
 where d.trainee_id=m.trainee_id and d.date between greatest(p_week_start,m.starts_on) and least(p_week_start+6,coalesce(m.ends_on,p_week_start+6),public.business_date())
 )s on true where m.starts_on<=p_week_start+6 and (m.ends_on is null or m.ends_on>=p_week_start)
 ),marked as materialized(select *,greatest(0,expected-completed) as missing,100.0*completed/nullif(expected,0) as completion_rate from facts),
 coaches as(select coach_id,max(coach_name) as coach_name,count(*) as participants,sum(expected) as expected,sum(completed) as completed,sum(missing) as missing,sum(late) as late,sum(evidence) as evidence,count(*) filter(where call_completed) as calls,100.0*sum(completed)/nullif(sum(expected),0) as completion_rate from marked where coach_id is not null group by coach_id),
 matched as(select * from marked where p_coach_id is null or coach_id=p_coach_id),
 page as(select * from matched order by coach_name,trainee_name,trainee_id limit 25 offset(p_page::bigint-1)*25)
 select jsonb_build_object('week_start',p_week_start,'total',(select count(*) from matched),'coaches',coalesce((select jsonb_agg(to_jsonb(coaches) order by coach_name) from coaches),'[]'::jsonb),'participants',coalesce((select jsonb_agg(to_jsonb(page) order by trainee_name) from page),'[]'::jsonb)) into result;
 return result;
end $$;
revoke all on function public.get_trainee_daily_overview(date,integer,uuid) from public,anon,service_role;
grant execute on function public.get_trainee_daily_overview(date,integer,uuid) to authenticated;
commit;

