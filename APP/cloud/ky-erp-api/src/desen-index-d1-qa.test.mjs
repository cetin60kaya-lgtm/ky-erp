import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,copyFileSync,mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {restoreDesenIndexD1,readIndexBackup} from './desen-index-d1-qa.mjs';
import {qaScope,qaOrigin} from './desen-index-qa-guard.mjs';
import {exportDesenIndex} from './desen-index-backup.mjs';
import {model360PublicIdentity} from './model-360-identity-core.ts';
// D1 interface over real disk SQLite. This is not Workerd or a real ERP session.
const dir=process.env.DESEN_INDEX_QA_FIXTURE_DIR||join(import.meta.dirname,'final-evidence');
const original=JSON.parse(readFileSync(join(dir,'backup.json'),'utf8'));
const work=mkdtempSync(join(tmpdir(),'desen-index-link-'));
function fixture(name){const path=join(work,name+'.test.sqlite');copyFileSync(join(dir,'guard.test.sqlite'),path);const db=new DatabaseSync(path);db.exec('PRAGMA foreign_keys=ON');return {db,path};}
function adapter(db,beforeBatch=()=>{}){
 return {prepare(sql){return {bind(...args){return {sql,args,all:async()=>({results:db.prepare(sql).all(...args),success:true})};}};},async batch(statements){beforeBatch();db.exec('BEGIN IMMEDIATE');try{const result=statements.map(s=>{const stmt=db.prepare(s.sql);return /^(SELECT|WITH|PRAGMA)\b/i.test(s.sql)?{success:true,results:stmt.all(...s.args)}:{success:true,meta:stmt.run(...s.args)};});db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}};
}
const count=db=>db.prepare('SELECT COUNT(*) n FROM model_records').get().n;
test('new D1 import path restores the V1 packet, then zero inserts and exact model/QR after reopen',async()=>{
 const {db,path}=fixture('restore');let opened=db;
 try{const first=await restoreDesenIndexD1(adapter(db),original,'qa-firma');assert.equal(first.status,'RESTORED');assert.equal(first.inserted,17);assert.deepEqual(first.modelIds.slice().sort(),['qa-model-001','qa-model-002']);
  const second=await restoreDesenIndexD1(adapter(db),original,'qa-firma');assert.equal(second.status,'ALREADY_RESTORED');assert.equal(second.inserted,0);
  assert.deepEqual(JSON.parse(JSON.stringify(exportDesenIndex(db,'qa-firma'))),original);db.close();opened=new DatabaseSync(path);
  const rows=opened.prepare('SELECT * FROM model_records ORDER BY id').all().map(model360PublicIdentity);assert.equal(rows[0].id,'qa-model-001');assert.equal(rows[0].qrUrl,'https://kyerp.net/mobile/desen/qa-model-001');assert.equal(rows[0].imageUrl,'/api/file-hub/files/emp/preview');assert.deepEqual(JSON.parse(JSON.stringify(exportDesenIndex(opened,'qa-firma'))),original);assert.equal(opened.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 }finally{opened.close();}
});
test('concurrent provider change or primary-key collision fails the atomic batch without partial rows',async()=>{
 const {db}=fixture('race');try{await assert.rejects(()=>restoreDesenIndexD1(adapter(db,()=>db.exec("UPDATE file_hub_locations SET relative_path='changed' WHERE id='loc-emp'")),original,'qa-firma'),/malformed JSON/);assert.equal(count(db),0);assert.equal(db.prepare("SELECT COUNT(*) n FROM file_hub_relations WHERE entity_type='MODEL'").get().n,0);}finally{db.close();}
 const collision=fixture('collision').db;try{collision.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data) VALUES(?,'OTHER','other','collision','{}')").run(original.rows.json_store[0].id);await assert.rejects(()=>restoreDesenIndexD1(adapter(collision),original,'qa-firma'),/UNIQUE/);assert.equal(count(collision),0);}finally{collision.close();}
});
test('only explicit local QA origin, tenant and admin principal can pass the scope gate',()=>{
 const env={DESEN_INDEX_QA_ENABLED:'1',DESEN_INDEX_QA_TENANT:'qa-firma',DESEN_INDEX_QA_FIRM_ID:'firm-id'},url='http://localhost:8787/api/desen/index-qa',origin='http://localhost:5173',user={role:'ADMIN'};
 assert.equal(qaScope(env,url,origin,'qa-firma',user),true);assert.equal(qaScope({},url,origin,'qa-firma',user),false);assert.equal(qaScope(env,'https://api.kyerp.net/api/desen/index-qa',origin,'qa-firma',user),false);assert.equal(qaScope(env,url,'https://kyerp.net','qa-firma',user),false);assert.equal(qaScope(env,url,origin,'other',user),false);assert.equal(qaScope(env,url,origin,'qa-firma',{role:'VIEWER'}),false);assert.equal(qaOrigin('http://localhost:5173.evil.test'),false);
});
test('bad JSON or checksum never writes; streaming body reader is bounded',async()=>{
 const {db}=fixture('bad');try{await assert.rejects(()=>restoreDesenIndexD1(adapter(db),{...original,sha256:'0'.repeat(64)},'qa-firma'),/BACKUP_CHECKSUM/);assert.equal(count(db),0);await assert.rejects(()=>readIndexBackup(new Request('http://localhost',{method:'POST',body:'{"x":'})),/INVALID_JSON/);await assert.rejects(()=>readIndexBackup(new Request('http://localhost',{method:'POST',body:'x'.repeat(4*1024*1024+1)})),/BACKUP_TOO_LARGE/);assert.deepEqual(await readIndexBackup(new Request('http://localhost',{method:'POST',body:JSON.stringify(original)})),original);}finally{db.close();}
});
