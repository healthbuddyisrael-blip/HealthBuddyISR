import {execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {bin} from './postgres.mjs';
import {backupRoot} from './archive.mjs';
const data=backupRoot+'/synthetic-recovery-cluster';
mkdirSync(data,{recursive:true});
if(!existsSync(data+'/PG_VERSION')) {
 execFileSync(bin+'initdb.exe',['-D',data,'-U','postgres','--auth-local=trust','--auth-host=trust','--encoding=UTF8','--locale=C'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
}
let active=false;
try{execFileSync(bin+'pg_ctl.exe',['-D',data,'status'],{windowsHide:true,stdio:['ignore','pipe','pipe']});active=true;}catch{}
if(!active)execFileSync(bin+'pg_ctl.exe',['-D',data,'-l',data+'/server.log','-o','-p 55441 -h 127.0.0.1','-w','start'],{windowsHide:true,stdio:'ignore',timeout:30000});
writeFileSync('.local-postgres/release-recovery/local-cluster.json',JSON.stringify({at:new Date().toISOString(),data,host:'127.0.0.1',port:55441,syntheticOnly:true,productionModified:false},null,2));
console.log('PASS isolated synthetic PostgreSQL recovery cluster on loopback port 55441');
