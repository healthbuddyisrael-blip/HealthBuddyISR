import {execFileSync} from 'node:child_process';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {token} from '../supabase-management-auth.mjs';
const credential=token();
const directory='.local-postgres/release-recovery';mkdirSync(directory,{recursive:true});
const result={at:new Date().toISOString(),productionModified:false,productionDBPasswordInEnvironment:!!process.env.SUPABASE_DB_PASSWORD,productionDatabaseURLInEnvironment:!!process.env.SUPABASE_DB_URL,credentialTargets:JSON.parse(execFileSync('powershell.exe',['-NoProfile','-File','.local-postgres/list-supabase-credential-targets.ps1'],{encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true})),projects:{}};
for(const [name,ref] of [['production','jvfevkatchjmajrioxod'],['staging','aemholwekauwfaiotjqg']]) {
  const r=await fetch('https://api.supabase.com/v1/projects/'+ref+'/config/database/pooler',{headers:{Authorization:'Bearer '+credential},signal:AbortSignal.timeout(25000)});
  const data=r.ok?await r.json():null;
  result.projects[name]={ref,httpStatus:r.status,poolerConfigs:data?Array.isArray(data)?data.length:1:0};
  if(data) {
    // Pooler metadata may contain credentials. Persist only endpoints, not values.
    const configs=Array.isArray(data)?data:[data];
    result.projects[name].connections=configs.map(c=>({fields:Object.keys(c),mode:c.pool_mode??c.mode,host:c.db_host??c.host,port:c.db_port??c.port,connectionStringPresent:typeof c.connection_string==='string'}));
    // Connection details remain private in an ignored operator file, no password output.
    writeFileSync(directory+'/'+name+'-pooler-private.json',JSON.stringify(data));
  }
}
const stage=JSON.parse(readFileSync('.local-postgres/managed-staging-verification/staging-secrets.json'));
result.stagingDBPasswordPresent=typeof stage.databasePassword==='string'&&stage.databasePassword.length>0;
writeFileSync(directory+'/access-inspection.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
