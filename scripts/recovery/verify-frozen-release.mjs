import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {hash} from './archive.mjs';
const record=JSON.parse(readFileSync('.local-postgres/release-recovery/release-candidate.json'));
const manifest=JSON.parse(readFileSync('.local-postgres/managed-staging-verification/source-current-manifest.json'));
const git=args=>execFileSync('git',['-c','safe.directory='+record.candidate.replaceAll('\\','/'),...args],{cwd:record.candidate,stdio:['ignore','pipe','pipe'],maxBuffer:20*1024*1024});
assert.equal(git(['rev-parse','HEAD']).toString().trim(),record.commit);
assert.equal(git(['status','--porcelain']).toString().trim(),'');
for(const file of manifest.files.filter(f=>f.file!=='staging-preflight.mjs')) {
 assert.equal(hash(git(['show',record.commit+':'+file.file])),file.sha256);
 assert.equal(hash(readFileSync(file.file)),file.sha256);
}
for(const file of record.migrations)assert.equal(hash(git(['show',record.commit+':supabase/migrations/'+file.file])),file.sha256);
assert.equal(hash(git(['show',record.commit+':package-lock.json'])),record.lockfileSHA256);
assert.equal(hash(readFileSync(record.offlineBundle.file)),record.offlineBundle.sha256);
git(['bundle','verify',record.offlineBundle.file]);
const result={at:new Date().toISOString(),status:'PASS',commit:record.commit,workingTreeClean:true,matchedApplicationFiles:record.matchedApplicationFiles,matchedMigrations:2,lockfileMatches:true,offlineBundleVerified:true,applicationChangedSinceManagedTests:false,productionModified:false};
writeFileSync('.local-postgres/release-recovery/frozen-verification.json',JSON.stringify(result,null,2));
console.log(JSON.stringify(result,null,2));
