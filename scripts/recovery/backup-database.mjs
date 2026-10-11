import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {archive,hash} from './archive.mjs';
import {runPG,stagingConnection,productionConnection} from './postgres.mjs';
const mode=process.argv[2];
if(!['staging','production'].includes(mode))throw Error('Explicit backup target required');
const directory='.local-postgres/release-recovery';mkdirSync(directory,{recursive:true});
const result={at:new Date().toISOString(),target:mode,productionModified:false,status:'BLOCKED'};
try {
 const connection=mode==='staging'?stagingConnection():productionConnection();
 function select(sql){const output=runPG('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-c',sql],{connection});return JSON.parse(output.toString().trim());}
 if(mode==='staging'&&select("select to_json(coalesce(bool_and(email like '%@example.test'),false)) from auth.users;")!==true)throw Error('Staging contains non-synthetic Auth data; recovery export stopped');
 console.log(mode+' backup: inspect protected schema inventory');
 const schemas=['public','private','auth','storage','supabase_migrations'];
 const inventory=()=>{
  const tables=select("select coalesce(json_agg(json_build_object('schema',schemaname,'table',tablename) order by schemaname,tablename),'[]'::json) from pg_tables where schemaname in ('public','private','auth','storage','supabase_migrations');");
  const ident=s=>'"'+s.replaceAll('"','""')+'"';
  const query=tables.map(t=>`select '${t.schema}.${t.table}' name,count(*)::int count,encode(extensions.digest(coalesce(string_agg(to_jsonb(t)::text,chr(10) order by to_jsonb(t)::text),''),'sha256'),'hex') sha256 from ${ident(t.schema)}.${ident(t.table)} t`).join(' union all ');
  return select('select json_agg(x order by name) from('+query+')x;');
 };
 const before=inventory();
 const info=select("select json_build_object('version',current_setting('server_version'),'read_only',current_setting('transaction_read_only'),'extensions',(select json_agg(json_build_object('name',extname,'version',extversion,'schema',n.nspname) order by extname) from pg_extension e join pg_namespace n on n.oid=e.extnamespace),'schemas',(select json_agg(nspname order by nspname) from pg_namespace where nspname not like 'pg_%' and nspname<>'information_schema'),'migration_versions',(select json_agg(version order by version) from supabase_migrations.schema_migrations));");
 if(info.read_only!=='on')throw Error('Operator SQL is not read-only');
 const startedAt=new Date().toISOString();
 console.log(mode+' backup: read-only pg_dump snapshot');
 // pg_dump itself uses a single consistent READ ONLY database snapshot.
 const dump=runPG('pg_dump',['--format=custom','--no-owner','--quote-all-identifiers'],{connection});
 const roles=runPG('pg_dumpall',['--roles-only','--no-role-passwords'],{connection});
 console.log(mode+' backup: verify fingerprints and encrypt archive');
 const finishedAt=new Date().toISOString();
 const after=inventory();
 if(JSON.stringify(before)!==JSON.stringify(after))throw Error('Protected table fingerprints changed across export; retry at a stable recovery point');
 const name=mode+'-database-'+Date.now();
 const manifest={formatVersion:1,projectRef:connection.ref,startedAt,finishedAt,readOnly:true,productionModified:false,export:'PostgreSQL pg_dump 17 custom archive, all dumpable schemas/data/ACLs, no owner replay; separate password-free role definitions',info,protectedSchemas:schemas,tableFingerprints:before,databaseSHA256:hash(dump),rolesSHA256:hash(roles),limitations:['Not PITR: writes after the dump snapshot are outside the recovery point.','Roles and project configuration are separate from the consistent database snapshot.','Storage byte content and provider keys/configuration require independent archives.','Provider superuser/internal encryption-root material is not obtainable through a logical export.']};
 const encrypted=archive(name,{'database.dump':dump,'roles.sql':roles,'manifest.json':Buffer.from(JSON.stringify(manifest))},manifest);
 dump.fill(0);roles.fill(0);
 result.status='PASS';result.backup=encrypted;result.rowTableCount=before.length;result.databaseVersion=info.version;result.start=startedAt;result.finish=finishedAt;result.managedRestoreValidated=false;
} catch(error) {
 // PostgreSQL helper suppresses credential values; do not print data payloads.
 result.reason=String(error.message).slice(0,1000);
}
writeFileSync(directory+'/'+mode+'-database-backup.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
if(result.status!=='PASS')process.exitCode=2;
