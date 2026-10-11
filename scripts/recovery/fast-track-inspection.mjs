// Provider reads and credential-name inspection only. No reset or production writes.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { token } from '../supabase-management-auth.mjs';
const ref = 'jvfevkatchjmajrioxod';
const project = 'prj_bklAVENLvlS19AuDlcxoiXQqYNaX';
const credential = token();
const cli = '.npm-cache/_npx/69f9afb961c37556/node_modules/vercel/dist/vc.js';
const vercel = path => JSON.parse(execFileSync(process.execPath, [cli, 'api', path, '-X', 'GET', '--scope', 'hb-95c1'], {encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true,timeout:30000}));
const result = {at:new Date().toISOString(),productionModified:false,readOnly:true,credentialSources:[],limitations:[]};
const envs = vercel('/v9/projects/'+project+'/env').envs.filter(e=>e.target?.includes('production'));
result.productionEnvironmentNames = envs.map(e=>e.key).sort();
result.databaseEnvironmentNames = result.productionEnvironmentNames.filter(n=>/DATABASE_URL|DIRECT_URL|SUPABASE_DB|PGPASSWORD|PGHOST|POSTGRES/i.test(n));
result.credentialSources.push({source:'Vercel production environment',databaseNames:result.databaseEnvironmentNames});
const deployment = vercel('/v13/deployments/dpl_FRgSMjxcVDYhgRFGU2KjfQtWoKUr');
result.deployment = {id:deployment.id,state:deployment.readyState,cronCount:deployment.crons?.length??null};
const configuration = vercel('/v9/projects/'+project);
result.project = {id:configuration.id,buildCommand:configuration.buildCommand,installCommand:configuration.installCommand};
for(const file of ['.env.local','.env.production','.env.production.local','.env','.local-postgres/.env.production']) {
 if(!existsSync(file))continue;
 const names = readFileSync(file,'utf8').split(/\r?\n/).map(line=>line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1]).filter(Boolean);
 result.credentialSources.push({source:file,databaseNames:names.filter(n=>/DATABASE_URL|DIRECT_URL|SUPABASE_DB|PGPASSWORD|POSTGRES/i.test(n))});
}
result.credentialSources.push({source:'process environment',databaseNames:Object.keys(process.env).filter(n=>/DATABASE_URL|DIRECT_URL|SUPABASE_DB|PGPASSWORD|POSTGRES/i.test(n))});
const targets=JSON.parse(execFileSync('powershell.exe',['-NoProfile','-File','.local-postgres/list-supabase-credential-targets.ps1'],{encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true}));
result.credentialSources.push({source:'Windows Supabase CLI credential targets',targets});
async function get(path){const r=await fetch('https://api.supabase.com/v1'+path,{headers:{Authorization:'Bearer '+credential},signal:AbortSignal.timeout(25000)});return {httpStatus:r.status,data:r.ok?await r.json():null};}
const functions=await get('/projects/'+ref+'/functions');
result.edgeFunctions={httpStatus:functions.httpStatus,count:Array.isArray(functions.data)?functions.data.length:null};
const query="select jsonb_build_object('extensions',(select jsonb_agg(extname order by extname) from pg_extension),'cron_schema_present',to_regnamespace('cron') is not null,'connections',(select jsonb_agg(x) from (select usename,application_name,count(*) sessions from pg_stat_activity where datname=current_database() group by usename,application_name order by usename,application_name)x)) dependencies";
const r=await fetch('https://api.supabase.com/v1/projects/'+ref+'/database/query',{method:'POST',headers:{Authorization:'Bearer '+credential,'Content-Type':'application/json'},body:JSON.stringify({query:'begin read only;'+query+';commit;'}),signal:AbortSignal.timeout(25000)});
result.databaseDependencies={httpStatus:r.status,data:r.ok?await r.json():null};
result.limitations.push('A point-in-time session inventory cannot rule out dormant external SQL clients or credentials held by another operator.');
writeFileSync('.local-postgres/release-recovery/fast-track-inspection.json',JSON.stringify(result,null,2));
console.log(JSON.stringify(result,null,2));
