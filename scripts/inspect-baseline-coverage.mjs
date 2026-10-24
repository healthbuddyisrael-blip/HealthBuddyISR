// Read-only. One constant aggregate SELECT per explicitly named project; no
// identities, names, emails or activity values are returned or printed.
import { mkdirSync, writeFileSync } from "node:fs";
import { token } from "./supabase-management-auth.mjs";

const projects = {
  production: "jvfevkatchjmajrioxod",
  staging: "aemholwekauwfaiotjqg",
};
const query = `select
  (select count(*) from public.profiles where role='trainee')::int as trainees,
  (select count(*) from public.activity_baselines)::int as baselines,
  (select count(*) from public.profiles p where p.role='trainee'
     and not exists(select 1 from public.activity_baselines b where b.trainee_id=p.id))::int as trainees_without_baseline,
  (select count(*) from public.profiles p where p.role='trainee'
     and exists(select 1 from public.coach_trainees c where c.trainee_id=p.id)
     and not exists(select 1 from public.activity_baselines b where b.trainee_id=p.id))::int as assigned_without_baseline,
  (select count(*) from public.profiles p where p.role='trainee'
     and exists(select 1 from public.daily_steps d where d.trainee_id=p.id)
     and not exists(select 1 from public.activity_baselines b where b.trainee_id=p.id))::int as reporting_without_baseline,
  (select count(*) from public.pilot_participants m
     where not exists(select 1 from public.activity_baselines b where b.trainee_id=m.trainee_id))::int as pilot_without_baseline,
  (select count(*) from public.activity_baselines where baseline_average_daily_steps is null
     or baseline_strength_sessions_per_week is null or baseline_cardio_sessions_per_week is null)::int as incomplete_baseline_rows,
  (select count(*) from public.daily_steps)::int as daily_reports`;
const credential = token();
const result = { checkedAt: new Date().toISOString(), readOnly: true };
for (const [name, ref] of Object.entries(projects)) {
  const response = await fetch(
    `https://api.supabase.com/v1/projects/${ref}/database/query`,
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + credential,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(60000),
    },
  );
  result[name] = response.ok
    ? (await response.json())[0]
    : { error: "HTTP " + response.status };
}
mkdirSync(".local-postgres/production-prerequisites", { recursive: true });
writeFileSync(
  ".local-postgres/production-prerequisites/baseline-coverage.json",
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result, null, 2));
