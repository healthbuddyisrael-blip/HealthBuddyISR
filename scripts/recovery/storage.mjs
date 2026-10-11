import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {archive,openArchive,hash} from './archive.mjs';
import {assertIdentity,sql,client,secrets,login} from '../../tests/managed/staging.mjs';
const directory='.local-postgres/release-recovery';
const mode=process.argv[2];if(!['backup','restore'].includes(mode))throw Error('Explicit staging Storage backup/restore mode required');
await assertIdentity();
assert.equal((await sql("select count(*)::int non_synthetic from auth.users where email not like '%@example.test'"))[0].non_synthetic,0);
const operator=client(secrets.serviceKey);
async function inventory(){return (await sql("select jsonb_build_object('buckets',(select jsonb_agg(jsonb_build_object('id',id,'name',name,'public',public,'file_size_limit',file_size_limit,'allowed_mime_types',allowed_mime_types) order by id) from storage.buckets where id in ('trainee-daily-evidence','pilot-step-evidence')),'objects',(select coalesce(jsonb_agg(jsonb_build_object('bucket_id',bucket_id,'name',name,'metadata',metadata) order by bucket_id,name),'[]'::jsonb) from storage.objects where bucket_id in ('trainee-daily-evidence','pilot-step-evidence')),'policies',(select jsonb_agg(to_jsonb(p) order by policyname) from pg_policies p where schemaname='storage' and tablename='objects'),'references',(select coalesce(jsonb_agg(x),'[]'::jsonb) from (select 'trainee-daily-evidence' bucket_id,screenshot_path name from public.daily_steps where screenshot_path is not null union select 'trainee-daily-evidence',screenshot_path from public.daily_report_revisions where screenshot_path is not null union select 'pilot-step-evidence',screenshot_path from public.pilot_weekly_reports where screenshot_path is not null)x),'publicData',(select jsonb_object_agg(name,fingerprint) from (select 'daily' name,md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'')) fingerprint from public.daily_steps t union all select 'revisions',md5(coalesce(jsonb_agg(to_jsonb(t) order by report_id,revision)::text,'')) from public.daily_report_revisions t union all select 'reviews',md5(coalesce(jsonb_agg(to_jsonb(t) order by report_id,revision)::text,'')) from public.daily_evidence_reviews t union all select 'weekly',md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'')) from public.pilot_weekly_reports t)x)) inventory"))[0].inventory;}
if(mode==='backup'){
 const before=await inventory();assert.ok(before.buckets.every(b=>b.public===false));
 const entries={},objects=[];
 for(const [index,o] of before.objects.entries()){
  const response=await operator.storage.from(o.bucket_id).download(o.name);assert.equal(response.error,null);
  const bytes=Buffer.from(await response.data.arrayBuffer());const entry='objects/'+index;
  entries[entry]=bytes;objects.push({...o,entry,bytes:bytes.length,sha256:hash(bytes),contentType:o.metadata?.mimetype??'image/png'});
 }
 for(const r of before.references)assert.ok(objects.some(o=>o.bucket_id===r.bucket_id&&o.name===r.name),'Evidence reference has no object');
 const manifest={at:new Date().toISOString(),projectRef:secrets.projectRef,buckets:before.buckets,policies:before.policies,references:before.references,publicData:before.publicData,objects};
 const encrypted=archive('staging-storage-'+Date.now(),entries,manifest);
 const result={at:new Date().toISOString(),status:'PASS',syntheticOnly:true,objects:objects.length,referenceCount:before.references.length,backup:encrypted,productionModified:false};
 writeFileSync(directory+'/storage-backup.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}else{
 const evidence=JSON.parse(readFileSync(directory+'/storage-backup.json'));assert.equal(evidence.status,'PASS');
 const saved=openArchive(evidence.backup.file);assert.equal(saved.manifest.projectRef,'aemholwekauwfaiotjqg');
 const before=await inventory();assert.deepEqual(before.buckets,saved.manifest.buckets);assert.deepEqual(before.policies,saved.manifest.policies);assert.deepEqual(before.publicData,saved.manifest.publicData);
 assert.equal(before.objects.length,saved.manifest.objects.length,'Staging changed since Storage export');
 for(const o of saved.manifest.objects){const existing=await operator.storage.from(o.bucket_id).download(o.name);assert.equal(existing.error,null);assert.equal(hash(Buffer.from(await existing.data.arrayBuffer())),o.sha256);}
 let deletionStarted=false;
 const results={at:new Date().toISOString(),status:'FAIL',syntheticOnly:true,productionModified:false,checks:[]};
 try{
  deletionStarted=true;
  for(const bucket of saved.manifest.buckets){const paths=saved.manifest.objects.filter(o=>o.bucket_id===bucket.id).map(o=>o.name);if(paths.length){const removed=await operator.storage.from(bucket.id).remove(paths);assert.equal(removed.error,null);}}
  assert.equal((await inventory()).objects.length,0,'Deletion simulation must remove the synthetic bytes');
  results.checks.push('Synthetic missing-file incident: private objects removed through authorized Storage API');
  for(const o of saved.manifest.objects){const restored=await operator.storage.from(o.bucket_id).upload(o.name,saved.entries[o.entry],{contentType:o.contentType,upsert:false});assert.equal(restored.error,null);}
  for(const o of saved.manifest.objects){const actual=await operator.storage.from(o.bucket_id).download(o.name);assert.equal(actual.error,null);assert.equal(hash(Buffer.from(await actual.data.arrayBuffer())),o.sha256);}
  const after=await inventory();assert.deepEqual(after.buckets,saved.manifest.buckets);assert.deepEqual(after.policies,saved.manifest.policies);assert.deepEqual(after.publicData,saved.manifest.publicData);assert.deepEqual(after.references,saved.manifest.references);
  results.checks.push('All archived bytes restored to exact bucket/key/MIME with identical SHA-256; bucket configuration, policies and report/revision/review values unchanged');
  const admin=await login(secrets.users.admin.email),coach=await login(secrets.users.coach.email),trainee=await login(secrets.users.trainee.email),unrelated=await login(secrets.users.othercoach.email);
  const own=saved.manifest.objects.find(o=>o.bucket_id==='trainee-daily-evidence'&&o.name.startsWith(secrets.users.trainee.id+'/'));assert.ok(own);
  for(const c of [admin,coach,trainee]){const signed=await c.storage.from(own.bucket_id).createSignedUrl(own.name,60);assert.equal(signed.error,null);const response=await fetch(signed.data.signedUrl);assert.equal(response.status,200);assert.equal(hash(Buffer.from(await response.arrayBuffer())),own.sha256);}
  for(const c of [unrelated,client()]){const denied=await c.storage.from(own.bucket_id).createSignedUrl(own.name,60);assert.ok(denied.error);}
  const publicRead=await fetch('https://'+secrets.projectRef+'.supabase.co/storage/v1/object/public/'+own.bucket_id+'/'+own.name);assert.notEqual(publicRead.status,200);
  results.checks.push('Actual managed Auth: trainee/current coach/admin signed reads pass; unrelated coach, anonymous signing and public URL denied');
  results.objectsRestored=saved.manifest.objects.length;results.referenceCount=saved.manifest.references.length;results.status='PASS';
 }finally{
  // Restore missing bytes even if a later assertion fails; never overwrite differing bytes.
  if(deletionStarted)for(const o of saved.manifest.objects){const present=await operator.storage.from(o.bucket_id).download(o.name);if(present.error){const recovered=await operator.storage.from(o.bucket_id).upload(o.name,saved.entries[o.entry],{contentType:o.contentType,upsert:false});assert.equal(recovered.error,null);}}
  results.finishedAt=new Date().toISOString();results.metadataLimitation='Storage API restoration recreates provider object IDs/timestamps; exact file keys/bytes and database evidence references are preserved.';
  writeFileSync(directory+'/storage-restore.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results,null,2));
 }
}
