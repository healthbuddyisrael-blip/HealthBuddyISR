import {execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {resolve} from 'node:path';
export const backupRoot='C:/Work/HealthBuddyBackups';
const keyFile=backupRoot+'/recovery-key.dpapi';
export const hash=data=>createHash('sha256').update(data).digest('hex');
function dpapi(action,bytes){return Buffer.from(execFileSync('powershell.exe',['-NoProfile','-File',resolve('scripts/recovery/protect-key.ps1'),'-Action',action],{input:bytes.toString('base64'),encoding:'utf8',stdio:['pipe','pipe','pipe'],windowsHide:true}),'base64');}
function key(){if(!existsSync(keyFile)){const bytes=randomBytes(32);const protectedKey=dpapi('protect',bytes);bytes.fill(0);try{writeFileSync(keyFile,protectedKey,{flag:'wx'});}catch(error){if(error.code!=='EEXIST')throw error;}}return dpapi('unprotect',readFileSync(keyFile));}
export function archive(name,entries,manifest){
 if(!/^[a-z0-9-]+$/.test(name))throw Error('Safe archive name required');
 mkdirSync(backupRoot,{recursive:true});
 const content={manifest,entries:Object.fromEntries(Object.entries(entries).map(([name,data])=>[name,{data:Buffer.from(data).toString('base64'),bytes:Buffer.byteLength(data),sha256:hash(data)}]))};
 const plaintext=Buffer.from(JSON.stringify(content));const packed=gzipSync(plaintext);plaintext.fill(0);
 const secret=key(),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',secret,iv);
 const data=Buffer.concat([cipher.update(packed),cipher.final()]);packed.fill(0);secret.fill(0);
 const envelope={format:'healthbuddy-encrypted-v1',algorithm:'AES-256-GCM',keyProtection:'Windows-DPAPI-CurrentUser',iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')};
 const file=backupRoot+'/'+name+'.hbb';if(existsSync(file))throw Error('Archive names are immutable');writeFileSync(file,JSON.stringify(envelope));
 const reopened=openArchive(file);
 for(const [name,value] of Object.entries(content.entries)){if(hash(reopened.entries[name])!==value.sha256)throw Error('Archive integrity mismatch');}
 return {file,sha256:hash(readFileSync(file)),encryptedBytes:readFileSync(file).length,entryCount:Object.keys(entries).length,authenticatedDecryption:'PASS'};
}
export function openArchive(file){
 const path=resolve(file),root=resolve(backupRoot);
 if(!path.startsWith(root+resolve('/').slice(-1)) && !path.startsWith(root+'\\') && !path.startsWith(root+'/'))throw Error('Archive must stay in approved external backup location');
 const e=JSON.parse(readFileSync(file));if(e.format!=='healthbuddy-encrypted-v1')throw Error('Unknown archive format');
 const secret=key(),decipher=createDecipheriv('aes-256-gcm',secret,Buffer.from(e.iv,'base64'));decipher.setAuthTag(Buffer.from(e.tag,'base64'));
 const packed=Buffer.concat([decipher.update(Buffer.from(e.data,'base64')),decipher.final()]);secret.fill(0);
 const bytes=gunzipSync(packed),c=JSON.parse(bytes);bytes.fill(0);packed.fill(0);
 const entries={};for(const [name,item]of Object.entries(c.entries)){const data=Buffer.from(item.data,'base64');if(data.length!==item.bytes||hash(data)!==item.sha256)throw Error('Entry checksum mismatch');entries[name]=data;}
 return {manifest:c.manifest,entries};
}
