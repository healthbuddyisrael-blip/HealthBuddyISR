import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
export const bin='C:/Program Files/PostgreSQL/17/bin/';
export function stagingConnection(){
 const secrets=JSON.parse(readFileSync('.local-postgres/managed-staging-verification/staging-secrets.json'));
 if(secrets.projectRef!=='aemholwekauwfaiotjqg')throw Error('Staging identity mismatch');
 const configs=JSON.parse(readFileSync('.local-postgres/release-recovery/staging-pooler-private.json'));
 const c=configs[0];
 return {ref:secrets.projectRef,host:c.db_host,port:'5432',user:c.db_user,database:c.db_name,password:secrets.databasePassword};
}
export function productionConnection(){
 if(!process.env.SUPABASE_DB_PASSWORD)throw Error('BLOCKED: approved existing production PostgreSQL password unavailable; no reset or role creation attempted');
 const c=JSON.parse(readFileSync('.local-postgres/release-recovery/production-pooler-private.json'))[0];
 return {ref:'jvfevkatchjmajrioxod',host:c.db_host,port:'5432',user:c.db_user,database:c.db_name,password:process.env.SUPABASE_DB_PASSWORD};
}
export function runPG(program,args,{connection,input,readOnly=true}={}){
 if(!connection)throw Error('Explicit database connection required');
 if(!['aemholwekauwfaiotjqg','jvfevkatchjmajrioxod','local-recovery'].includes(connection.ref))throw Error('Unapproved database reference');
 if(connection.ref==='jvfevkatchjmajrioxod'&&!readOnly)throw Error('Production writes forbidden');
 if(!readOnly&&connection.ref!=='local-recovery')throw Error('PostgreSQL restore writes are restricted to the isolated local recovery cluster');
 if(connection.ref==='jvfevkatchjmajrioxod'&&!['pg_dump','pg_dumpall','psql'].includes(program))throw Error('Production export/read tools only');
 if(program==='psql'&&readOnly)args=['-c','begin read only;','-c',"set local timezone='UTC';",...args,'-c','commit;'];
 const environment={...process.env,PGHOST:connection.host,PGPORT:connection.port,PGUSER:connection.user,PGDATABASE:connection.database,PGPASSWORD:connection.password??'',PGCONNECT_TIMEOUT:'15',PGSSLMODE:connection.ref==='local-recovery'?'disable':'require',PGOPTIONS:readOnly?'-c default_transaction_read_only=on':''};
 delete environment.PGSERVICE;delete environment.PGSERVICEFILE;
 const r=spawnSync(bin+program+'.exe',args,{input,env:environment,stdio:['pipe','pipe','pipe'],windowsHide:true,maxBuffer:100*1024*1024,timeout:program==='pg_dump'?240000:60000});
 if(r.status!==0){const stderr=(r.stderr??Buffer.alloc(0)).toString();const safe=connection.ref==='jvfevkatchjmajrioxod'?'Production error details suppressed to protect records and credentials':stderr.replaceAll(connection.password??'impossible-private-token','[REDACTED]').slice(0,700);throw Error('PostgreSQL '+program+' failed ('+(r.error?.code??r.status)+'): '+safe);}
 return r.stdout;
}
export function localConnection(database){if(!/^healthbuddy_recovery_[a-f0-9]+$/.test(database))throw Error('Fresh local recovery database required');return {ref:'local-recovery',host:'127.0.0.1',port:'55441',user:'postgres',database};}
