import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cpSync,existsSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {hash,backupRoot} from './archive.mjs';
const baseline=resolve('.local-postgres/healthbuddyisr-deployment-repo');
const candidate=resolve('.local-postgres/healthbuddy-release-candidate');
const git=(args,cwd=candidate)=>execFileSync('git',['-c','safe.directory='+cwd.replaceAll('\\','/'),...args],{cwd,encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']}).trim();
if(!existsSync(candidate))git(['clone','--no-hardlinks','--local',baseline,candidate],resolve('.'));
if(git(['branch','--show-current'])!=='release/shared-daily-reporting')git(['switch','-c','release/shared-daily-reporting']);
for(const name of ['src','public','tests','scripts','docs','package.json','package-lock.json','next.config.mts','postcss.config.mjs','tsconfig.json','eslint.config.mjs','components.json','.npmrc','.gitignore','.gitattributes','.vercelignore','.env.example','README.md'])if(existsSync(name))cpSync(name,resolve(candidate,name),{recursive:true});
for(const name of ['migrations','tests'])cpSync('supabase/'+name,resolve(candidate,'supabase',name),{recursive:true});
const manifest=JSON.parse(readFileSync('.local-postgres/managed-staging-verification/source-current-manifest.json'));
const checked=manifest.files.filter(f=>f.file!=='staging-preflight.mjs');
for(const file of checked)assert.equal(hash(readFileSync(resolve(candidate,file.file))),file.sha256,'Candidate differs from tested staging source');
const original=JSON.parse(readFileSync('tests/isolated/applied-migration-hashes.json')).hashes;
for(const [file,sha]of Object.entries(original))assert.equal(hash(readFileSync(resolve(candidate,'supabase/migrations',file))),sha);
// Do not stage compiler output, environment files or linked project metadata.
git(['config','user.name','Health Buddy Release']);git(['config','user.email','release@example.test']);
git(['add','--','src','tests','scripts','docs','supabase/migrations','supabase/tests','package.json','package-lock.json','next.config.mts','postcss.config.mjs','tsconfig.json','eslint.config.mjs','components.json','.npmrc','.gitignore','.gitattributes','.vercelignore','.env.example','README.md']);
git(['add','--renormalize','--','supabase/migrations']);
const files=git(['ls-files']).split('\n');
assert.ok(files.every(f=>!f.startsWith('.local-postgres/')&&!f.startsWith('.vercel/')&&!f.startsWith('supabase/.temp/')&&(!f.startsWith('.env')||f==='.env.example')));
for(const f of files){const text=readFileSync(resolve(candidate,f),'utf8');assert.ok(!/sb_secret_[A-Za-z0-9_-]{20,}|sbp_[A-Za-z0-9_-]{30,}|GOCSPX-[A-Za-z0-9_-]{20,}/.test(text),'Credential pattern in candidate '+f);}
if(git(['status','--porcelain']))git(['commit','--no-gpg-sign','-m','Implement shared daily reporting with revision audit and hosted conflict handling']);
const commit=git(['rev-parse','HEAD']);
for(const f of checked)assert.equal(hash(Buffer.from(execFileSync('git',['-c','safe.directory='+candidate.replaceAll('\\','/'),'show',commit+':'+f.file],{cwd:candidate,stdio:['ignore','pipe','pipe'],maxBuffer:20*1024*1024}))),f.sha256);
const bundle=backupRoot+'/healthbuddy-release-'+commit+'.bundle';
if(!existsSync(bundle))git(['bundle','create',bundle,'release/shared-daily-reporting']);
git(['bundle','verify',bundle]);
const migrations=['20261011000200_pilot_daily_reporting.sql','20261011000300_reporting_conflict_http.sql'].map(file=>({file,sha256:hash(readFileSync('supabase/migrations/'+file))}));
for(const {file,sha256} of migrations)assert.equal(hash(gitBlob('supabase/migrations/'+file)),sha256);
for(const [file,sha256] of Object.entries(original))assert.equal(hash(gitBlob('supabase/migrations/'+file)),sha256);
function gitBlob(file){return execFileSync('git',['-c','safe.directory='+candidate.replaceAll('\\','/'),'show',commit+':'+file],{cwd:candidate,stdio:['ignore','pipe','pipe'],maxBuffer:20*1024*1024});}
const result={at:new Date().toISOString(),status:'PASS',candidate,commit,parent:git(['rev-parse','HEAD^']),workingTreeClean:git(['status','--porcelain'])==='',stagingSourceSHA256:manifest.sourceSHA256,matchedApplicationFiles:checked.length,migrations,lockfileSHA256:hash(readFileSync('package-lock.json')),stagingBuildIdentity:JSON.parse(readFileSync('.local-postgres/managed-staging-verification/deployment-current.json')),offlineBundle:{file:bundle,sha256:hash(readFileSync(bundle)),verified:true},productionModified:false,pushed:false};
writeFileSync('.local-postgres/release-recovery/release-candidate.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
