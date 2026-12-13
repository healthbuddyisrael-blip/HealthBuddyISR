begin;

-- Root cause (2026-12-13): pilot_participants was only ever written by the
-- admin RPC set_pilot_enrollment (the original cohort by a one-off script on
-- 2026-10-04). Trainees who joined later passed baseline onboarding but were
-- never enrolled, so every reporting surface (companion daily reports,
-- screenshots, weekly summaries, admin overview) stayed hidden for them and
-- the companion saw only the legacy read-only trainee page.
--
-- Daily reporting is now the default for every trainee: saving the mandatory
-- baseline enrolls the trainee from the calendar week of program_start - the
-- same Sunday an admin would choose in /admin/pilot. An explicit admin
-- enrollment is never overwritten, and admins can still adjust the dates
-- through set_pilot_enrollment.

create function private.enroll_after_baseline() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_by uuid;
begin
  -- Author: the companion/admin who saved the baseline; an owner-maintenance
  -- baseline has no app author, so attribute it to the earliest admin.
  v_by := coalesce(new.created_by,
    (select id from public.profiles where role = 'admin' order by created_at, id limit 1));
  if v_by is null then
    raise warning 'baseline auto-enrollment skipped for %: no author', new.trainee_id;
    return null;
  end if;
  insert into public.pilot_participants(trainee_id, starts_on, ends_on, created_by)
  values (new.trainee_id, public.coaching_week_start(new.program_start), null, v_by)
  on conflict (trainee_id) do nothing;
  return null;
end $$;
revoke all on function private.enroll_after_baseline() from public, anon, authenticated, service_role;
create trigger activity_baseline_enroll after insert on public.activity_baselines
  for each row execute function private.enroll_after_baseline();

-- Backfill: trainees who already completed onboarding, whose programme has
-- not ended, and who were never enrolled. Same rule as the trigger. Existing
-- enrollments, reports, screenshots and reviews are untouched.
insert into public.pilot_participants(trainee_id, starts_on, ends_on, created_by)
select b.trainee_id, public.coaching_week_start(b.program_start), null,
  coalesce(b.created_by,
    (select id from public.profiles where role = 'admin' order by created_at, id limit 1))
from public.activity_baselines b
join public.profiles p on p.id = b.trainee_id and p.role = 'trainee'
where b.program_end >= public.business_date()
  and not exists (select 1 from public.pilot_participants m where m.trainee_id = b.trainee_id)
  and coalesce(b.created_by,
    (select id from public.profiles where role = 'admin' order by created_at, id limit 1)) is not null
on conflict (trainee_id) do nothing;

commit;
