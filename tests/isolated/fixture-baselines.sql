-- Disposable localhost only. Completed onboarding for every synthetic fixture
-- trainee (20261022000200 requires a baseline before any programme write).
-- Owner-level fixture insert: no application author is recorded.
insert into public.activity_baselines(trainee_id,baseline_average_daily_steps,baseline_strength_sessions_per_week,
  baseline_cardio_sessions_per_week,baseline_period_start,baseline_period_end,program_start,program_end,steps_source)
select p.id,4000,1,1,m.starts_on-7,m.starts_on-1,m.starts_on,m.starts_on+90,'manual'
from public.profiles p join public.pilot_participants m on m.trainee_id=p.id
where p.role='trainee' and p.email like 'isolated-%@example.test'
on conflict (trainee_id) do nothing;
