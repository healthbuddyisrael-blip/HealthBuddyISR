// Read-only provider inspection. No migration, deployment, restore or data writes.
import { token } from "./supabase-management-auth.mjs";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
const ref = "jvfevkatchjmajrioxod";
const project = "prj_bklAVENLvlS19AuDlcxoiXQqYNaX";
const directory = ".local-postgres/production-prerequisites";
mkdirSync(directory, { recursive: true });
const result = {
  at: new Date().toISOString(),
  productionRef: ref,
  productionProject: project,
  readOnly: true,
  productionModified: false,
  checks: {},
  limitations: [],
};
const credential = token();
async function get(path) {
  const r = await fetch("https://api.supabase.com/v1" + path, {
    headers: { Authorization: "Bearer " + credential },
    signal: AbortSignal.timeout(25000),
  });
  return { status: r.status, data: r.ok ? await r.json() : null };
}
const queries = {
  inventory: `select jsonb_build_object('server_version',current_setting('server_version'),'transaction_read_only',current_setting('transaction_read_only'), 'migrations',(select jsonb_agg(version order by version) from supabase_migrations.schema_migrations),'capability_function_present',to_regprocedure('public.reporting_capabilities()') is not null,'daily_revision_table_present',to_regclass('public.daily_report_revisions') is not null,'counts',jsonb_build_object('profiles',(select count(*) from public.profiles),'assignments',(select count(*) from public.coach_trainees),'enrollments',(select count(*) from public.pilot_participants),'daily',(select count(*) from public.daily_steps),'weekly',(select count(*) from public.pilot_weekly_reports),'auth_users',(select count(*) from auth.users),'storage_objects',(select count(*) from storage.objects)), 'buckets',(select jsonb_agg(jsonb_build_object('id',id,'public',public,'file_size_limit',file_size_limit,'allowed_mime_types',allowed_mime_types) order by id) from storage.buckets),'object_counts',(select jsonb_agg(x) from (select bucket_id,count(*) objects,sum(coalesce((metadata->>'size')::bigint,0)) bytes from storage.objects group by bucket_id order by bucket_id)x),'weekly_evidence_references',(select count(*) from public.pilot_weekly_reports where screenshot_path is not null),'weekly_missing_object_references',(select count(*) from public.pilot_weekly_reports w where screenshot_path is not null and not exists(select 1 from storage.objects o where o.bucket_id='pilot-step-evidence' and o.name=w.screenshot_path)),'conflict_function_sha_baseline',md5(pg_get_functiondef('public.save_pilot_weekly_report(jsonb,integer)'::regprocedure))) inspection`,
  policies: `select schemaname,tablename,policyname,roles,cmd,qual,with_check from pg_policies where (schemaname='public' and tablename in ('daily_steps','pilot_participants','pilot_weekly_reports','coach_trainees')) or (schemaname='storage' and tablename='objects') order by schemaname,tablename,policyname`,
  catalog: `select n.nspname schema,c.relname table_name,c.relrowsecurity rls, (select jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'nullable',not a.attnotnull) order by a.attnum) from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped) columns,(select jsonb_agg(pg_get_constraintdef(oid) order by conname) from pg_constraint where conrelid=c.oid) constraints from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in ('daily_steps','pilot_participants','pilot_weekly_reports','coach_trainees') order by c.relname`,
  conflict_definition: `select pg_get_functiondef('public.save_pilot_weekly_report(jsonb,integer)'::regprocedure) definition`,
};
for (const [name, query] of Object.entries(queries)) {
  // The sole POST is a constant SELECT enclosed in a READ ONLY transaction.
  const r = await fetch(
    "https://api.supabase.com/v1/projects/" + ref + "/database/query",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + credential,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: "begin read only;\n" + query + ";\ncommit;",
      }),
      signal: AbortSignal.timeout(25000),
    },
  );
  result.checks[name] = { httpStatus: r.status };
  if (r.ok) result.checks[name].data = await r.json();
  else
    result.limitations.push(
      name +
        " read-only query unavailable (HTTP " +
        r.status +
        "); response suppressed.",
    );
}
const backups = await get("/projects/" + ref + "/database/backups");
const b = backups.data;
result.checks.backups = {
  httpStatus: backups.status,
  fields: b ? Object.keys(b) : [],
  physicalBackupEnabled:
    b?.physical_backup_data?.enabled ?? b?.physical_backup_enabled ?? null,
  pitrEnabled: b?.pitr_enabled ?? b?.pitr_data?.enabled ?? null,
  backups: Array.isArray(b?.backups)
    ? b.backups.map((x) => ({
        status: x.status,
        inserted_at: x.inserted_at,
        is_physical_backup: x.is_physical_backup,
      }))
    : null,
};
const entitlements = await get(
  "/organizations/cirbnzaxtdbddpsoesit/entitlements",
);
result.checks.entitlements = {
  httpStatus: entitlements.status,
  backupEntitlements:
    entitlements.data?.entitlements?.filter((e) =>
      /backup|pitr/.test(e.feature?.key ?? ""),
    ) ?? null,
};
const auth = await get("/projects/" + ref + "/config/auth");
result.checks.auth = {
  httpStatus: auth.status,
  siteURL: auth.data?.site_url,
  admissionHookEnabled: auth.data?.hook_before_user_created_enabled,
};
const cli = ".npm-cache/_npx/69f9afb961c37556/node_modules/vercel/dist/vc.js";
function vercel(path) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      [cli, "api", path, "-X", "GET", "--scope", "hb-95c1"],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        timeout: 30000,
      },
    ),
  );
}
try {
  const list = vercel("/v6/deployments?projectId=" + project + "&limit=5");
  result.checks.deployments = list.deployments.map((d) => ({
    id: d.uid,
    state: d.state,
    url: d.url,
    target: d.target,
    created: d.created,
  }));
  const latest = list.deployments[0];
  const d = vercel("/v13/deployments/" + latest.uid);
  result.checks.deployment = {
    id: d.id,
    projectId: d.projectId,
    readyState: d.readyState,
    target: d.target,
    aliases: d.alias,
    source: d.source,
    gitSource: d.gitSource
      ? { type: d.gitSource.type, sha: d.gitSource.sha, ref: d.gitSource.ref }
      : null,
    gitCommitSHA: d.meta?.githubCommitSha ?? d.meta?.gitCommitSha ?? null,
    matchesRecordedBaseline: d.id === "dpl_FRgSMjxcVDYhgRFGU2KjfQtWoKUr",
  };
  const envs = vercel("/v9/projects/" + project + "/env").envs.filter((e) =>
    e.target?.includes("production"),
  );
  const keys = [
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_APP_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "AUTH_CONTEXT_SECRET",
    "HEALTHBUDDY_ENVIRONMENT",
    "HEALTHBUDDY_STAGING_PROJECT_REF",
    "NEXT_TEST_WASM_DIR",
  ];
  result.checks.environment = {};
  for (const key of keys) {
    const e = envs.find((e) => e.key === key);
    let value;
    if (e) value = vercel("/v9/projects/" + project + "/env/" + e.id).value;
    const checks = { configured: !!e };
    if (key === "NEXT_PUBLIC_SUPABASE_URL")
      checks.matchesProduction = value === "https://" + ref + ".supabase.co";
    if (key === "NEXT_PUBLIC_APP_URL")
      checks.matchesProduction =
        value === "https://health-buddy-israel.vercel.app";
    if (key === "HEALTHBUDDY_ENVIRONMENT")
      checks.notStaging = value !== "staging";
    if (
      key === "HEALTHBUDDY_STAGING_PROJECT_REF" ||
      key === "NEXT_TEST_WASM_DIR"
    )
      checks.absent = !e;
    result.checks.environment[key] = checks;
  }
} catch {
  result.limitations.push(
    "Some Vercel GET-only checks unavailable; private CLI errors suppressed.",
  );
}
writeFileSync(
  directory + "/provider-readonly.json",
  JSON.stringify(result, null, 2) + "\n",
);
console.log(
  JSON.stringify(
    {
      at: result.at,
      readOnly: true,
      productionModified: false,
      inventory: result.checks.inventory,
      backups: result.checks.backups,
      deployment: result.checks.deployment,
      environment: result.checks.environment,
      limitations: result.limitations,
    },
    null,
    2,
  ),
);
