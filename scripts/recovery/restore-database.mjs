import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {openArchive,backupRoot} from './archive.mjs';
import {runPG,localConnection} from './postgres.mjs';
const directory='.local-postgres/release-recovery';
const source=JSON.parse(readFileSync(directory+'/staging-database-backup.json'));
assert.equal(source.status,'PASS');
const saved=openArchive(source.backup.file);assert.equal(saved.manifest.projectRef,'aemholwekauwfaiotjqg');
const database='healthbuddy_recovery_'+randomBytes(8).toString('hex'),connection=localConnection(database);
const result={at:new Date().toISOString(),database,host:connection.host,port:connection.port,productionModified:false,syntheticOnly:true,status:'FAIL',checks:[],limitations:[]};
const select=q=>JSON.parse(runPG('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{connection}).toString().trim());
try {
 runPG('createdb',[database],{connection:{...connection,database:'postgres'},readOnly:false});
 let roles=saved.entries['roles.sql'].toString();
 // The disposable cluster bootstrap operator retains its local superuser role.
 roles=roles.replace(/^(?:CREATE|ALTER) ROLE "?postgres"?[^\n]*\r?\n/gm,'');
 // Managed role grantor provenance cannot be replayed by a native local owner;
 // preserve membership/options but issue grants as the disposable operator.
 roles=roles.replace(/ GRANTED BY "?[a-z_][a-z0-9_]*"?/g,'');
 const cluster={...connection,database:'postgres'};
 // Roles are cluster-wide; apply only to this newly initialized isolated cluster.
 const existing=JSON.parse(runPG('psql',['-X','-qAt','-c',"select json_agg(rolname) from pg_roles;"],{connection:cluster}).toString());
 roles=roles.replace(/^CREATE ROLE ("?)([a-z_][a-z0-9_]*)\1;\r?\n/gm,(line,quote,name)=>existing.includes(name)?'':line);
 runPG('psql',['-X','-q','-v','ON_ERROR_STOP=1'],{connection:cluster,input:roles,readOnly:false});
 const toc=runPG('pg_restore',['--list'],{connection,input:saved.entries['database.dump']}).toString();
 const available=select("select json_agg(name) from pg_available_extensions;");
 const unavailable=saved.manifest.info.extensions.filter(e=>!available.includes(e.name)).map(e=>e.name);
 assert.deepEqual(unavailable,['supabase_vault'],'Review any other unsupported provider extension before adapting restore');
 const vaultData=runPG('pg_restore',['--data-only','--schema=vault','--file=-'],{connection,input:saved.entries['database.dump']}).toString();
 for(const copy of vaultData.matchAll(/COPY[^;]*FROM stdin;\r?\n([\s\S]*?)\\\./g))assert.equal(copy[1].trim(),'','Vault contains data: do not omit encrypted provider content');
 const excluded=toc.split('\n').filter(l=>/\b(?:vault|supabase_vault)\b/.test(l));
 result.limitations.push('Local PostgreSQL lacks Supabase Vault. Its schema/extension-owned ACL entries are excluded after verifying archived Vault COPY data is empty; no encryption-root recovery is claimed. Managed role grantor provenance and object ownership are adapted to the disposable native operator.');
 const filtered=toc.split('\n').filter(l=>!excluded.includes(l)).join('\n');
 const listFile=backupRoot+'/'+database+'-toc.list';writeFileSync(listFile,filtered);
 console.log('Synthetic recovery: restoring schema, data, ACLs and migration history into fresh local database');
 runPG('pg_restore',['--exit-on-error','--single-transaction','--no-owner','--dbname',database,'--use-list',listFile],{connection,input:saved.entries['database.dump'],readOnly:false});
 result.checks.push('PostgreSQL custom archive restored successfully with role definitions and application/Auth/Storage schema, data and ACLs');
 const ident=s=>'"'+s.replaceAll('"','""')+'"';
 const actual=[];
 for(const t of saved.manifest.tableFingerprints){const [schema,table]=t.name.split('.');const row=select(`select json_build_object('name','${t.name}','count',count(*)::int,'sha256',encode(extensions.digest(coalesce(string_agg(to_jsonb(t)::text,chr(10) order by to_jsonb(t)::text),''),'sha256'),'hex')) from ${ident(schema)}.${ident(table)} t;`);assert.deepEqual(row,t,'Restored table fingerprint mismatch: '+t.name);actual.push(row);}
 result.checks.push('Every protected table count and SHA-256 fingerprint matches the encrypted source manifest');
 const integrity=select("select json_build_object('auth_users',(select count(*) from auth.users),'auth_identities',(select count(*) from auth.identities),'orphan_profiles',(select count(*) from public.profiles p where not exists(select 1 from auth.users a where a.id=p.id)),'daily',(select count(*) from public.daily_steps),'revisions',(select count(*) from public.daily_report_revisions),'reviews',(select count(*) from public.daily_evidence_reviews),'weekly',(select count(*) from public.pilot_weekly_reports),'calls',(select count(*) from public.weekly_coaching_checkins),'missing_current_revisions',(select count(*) from public.daily_steps d where revision>0 and not exists(select 1 from public.daily_report_revisions r where r.report_id=d.id and r.revision=d.revision)),'unvalidated_constraints',(select count(*) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname='public' and not c.convalidated),'daily_duplicates',(select count(*) from (select trainee_id,date from public.daily_steps group by trainee_id,date having count(*)>1)x),'migrations',(select json_agg(version order by version) from supabase_migrations.schema_migrations));");
 for(const k of ['orphan_profiles','missing_current_revisions','unvalidated_constraints','daily_duplicates'])assert.equal(integrity[k],0);
 assert.deepEqual(integrity.migrations,saved.manifest.info.migration_versions);
 result.integrity=integrity;result.protectedTablesMatched=actual.length;result.excludedProviderEntries=excluded.length;
 result.checks.push('Auth/profile, canonical revision and review relationships, uniqueness, validated constraints, assignments, weekly data and migration history preserved');
 // Restore SQL authorization checks run as the real PostgreSQL roles, with
 // synthetic JWT claims. They are not a claim of restored managed GoTrue service.
 const stage=JSON.parse(readFileSync('.local-postgres/managed-staging-verification/staging-secrets.json'));
 const asUser=(id,query)=>JSON.parse(runPG('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],{connection,input:`begin read only;set local role authenticated;set local "request.jwt.claim.sub"='${id}';${query};commit;`,readOnly:false}).toString().trim());
 assert.equal(asUser(stage.users.admin.id,'select public.reporting_capabilities()').version,3);
 assert.ok(asUser(stage.users.trainee.id,"select to_json(count(*)) from public.daily_steps where trainee_id='"+stage.users.trainee.id+"'")>0);
 assert.ok(asUser(stage.users.coach.id,"select to_json(count(*)) from public.daily_steps where trainee_id='"+stage.users.trainee.id+"'")>0);
 assert.equal(asUser(stage.users.othercoach.id,"select to_json(count(*)) from public.daily_steps where trainee_id='"+stage.users.trainee.id+"'"),0);
 assert.equal(select("select to_json(rolsuper or rolbypassrls) from pg_roles where rolname='authenticated'"),false);
 const schema=select("select json_build_object('policies',(select count(*) from pg_policies where schemaname in('public','storage')),'daily_rls',(select relrowsecurity from pg_class where oid='public.daily_steps'::regclass),'revisions_rls',(select relrowsecurity from pg_class where oid='public.daily_report_revisions'::regclass));");
 assert.ok(schema.daily_rls&&schema.revisions_rls);
 result.checks.push('Capability 3 and actual PostgreSQL RLS: trainee/assigned-coach reads allowed, unrelated-coach reads denied, authenticated role has no superuser/BYPASSRLS');
 result.schema=schema;result.status='PASS';
 result.limitations.push('This verifies native PostgreSQL data/relationships/SQL authorization, not a fresh managed Supabase Auth API, hosted Storage service or complete provider disaster recovery.','Provider object ownership is adapted to the disposable local operator (--no-owner); managed recovery must retain supported provider ownership and extensions.');
} catch(error) {result.reason=String(error.message).slice(0,1000);}
result.finishedAt=new Date().toISOString();writeFileSync(directory+'/database-restore.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));if(result.status!=='PASS')process.exitCode=2;
