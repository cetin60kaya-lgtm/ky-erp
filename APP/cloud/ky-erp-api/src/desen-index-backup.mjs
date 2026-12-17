// DESEN-only offline adapter. No provider calls, no remote DB, no second index.
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,writeFileSync,realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {canon,same,q,all,fail,TABLES,payload,planRestore} from './desen-index-backup-core.mjs';
export {VERSION} from './desen-index-backup-core.mjs';
export const digest=v=>createHash('sha256').update(canon(v)).digest('hex');
export function exportDesenIndex(db,slug){db.exec('BEGIN');try{const p=payload(db,slug);db.exec('COMMIT');return {...p,sha256:digest(p)};}catch(e){db.exec('ROLLBACK');throw e;}}
export function restoreDesenIndex(db,backup,slug,{testOnly=false}={}){
 const file=all(db,'PRAGMA database_list').find(r=>r.name==='main')?.file;
 if(!testOnly||!file||!file.endsWith('.test.sqlite'))fail('TEST_DATABASE_REQUIRED');
 const {sha256,...p}=backup||{};
 db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');try{
  const plan=planRestore(db,backup,slug,digest(p));
  if(plan.status==='ALREADY_RESTORED'){db.exec('COMMIT');return {status:plan.status,inserted:0,sha256};}
  let inserted=0;for(const t of TABLES){const cols=p.schema[t].map(c=>c.name);const stmt=db.prepare('INSERT INTO '+q(t)+' ('+cols.map(q).join(',')+') VALUES ('+cols.map(()=>'?').join(',')+')');for(const r of p.rows[t]){stmt.run(...cols.map(c=>r[c]));inserted++;}}
  if(!same(payload(db,slug),p)||all(db,'PRAGMA foreign_key_check').length)fail('RESTORE_READBACK_MISMATCH');
  db.exec('COMMIT');return {status:'RESTORED',inserted,sha256};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
// Local copy only; export is read-only; restore is deliberately TEST-only.
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [op,file,slug,packageFile,flag]=process.argv.slice(2);if(!['export','restore'].includes(op)||!file||!slug||!packageFile||op==='restore'&&flag!=='--test')fail('USAGE: export DB SLUG JSON | restore DB.test.sqlite SLUG JSON --test');
 const actual=realpathSync(file);if(op==='restore'&&!actual.endsWith('.test.sqlite'))fail('TEST_DATABASE_REQUIRED');
 const db=new DatabaseSync(actual,{readOnly:op==='export'});try{if(op==='export'){const b=exportDesenIndex(db,slug);writeFileSync(packageFile,JSON.stringify(b,null,2),{flag:'wx',mode:0o600});console.log(JSON.stringify({sha256:b.sha256,counts:b.counts}));}else console.log(JSON.stringify(restoreDesenIndex(db,JSON.parse(readFileSync(packageFile,'utf8')),slug,{testOnly:true})));}finally{db.close();}
}
