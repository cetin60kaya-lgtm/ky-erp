// Only the local QA Worker entry imports this module. Production has no restore route.
import {canon,q,TABLES,planRestore} from './desen-index-backup-core.mjs';
const MAX_BYTES=4*1024*1024,MAX_ROWS=40,MAX_READS=40,MAX_SNAPSHOT_ROWS=500,MAX_GUARD_BYTES=500000;
const encoder=new TextEncoder();
const size=x=>encoder.encode(x).length;
const fail=code=>{throw Error(code);};
const digest=async p=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(canon(p)))),n=>n.toString(16).padStart(2,'0')).join('');
export async function readIndexBackup(request){
 const reader=request.body?.getReader();if(!reader)fail('BACKUP_BODY_REQUIRED');
 const parts=[];let total=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_BYTES)fail('BACKUP_TOO_LARGE');parts.push(value);}}catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{fail('INVALID_JSON');}
}
// Replay the existing synchronous read-only validation against actual D1 query
// results. No alternate business validation, no writes during planning.
async function readPlan(db,backup,slug,hash){
 const cache=new Map();const missing=Symbol('D1_READ');
 const view={prepare(sql){return {all(...args){const key=canon([sql,args]);if(!cache.has(key))throw {missing,sql,args,key};return cache.get(key).rows;}};}};
 for(let n=0;n<=MAX_READS;n++){
  try{return {plan:planRestore(view,backup,slug,hash),reads:[...cache.values()]};}
  catch(e){if(e?.missing!==missing)throw e;if(n===MAX_READS)fail('QA_READ_LIMIT');
   const result=await db.prepare(e.sql).bind(...e.args).all();const rows=result.results;
   if(!Array.isArray(rows)||rows.length>MAX_SNAPSHOT_ROWS||size(JSON.stringify(rows))>MAX_GUARD_BYTES)fail('QA_SNAPSHOT_LIMIT');
   cache.set(e.key,{sql:e.sql,args:e.args,rows});
  }
 }
 fail('QA_READ_LIMIT');
}
// Guard all dependency and owned-row reads inside the same D1 batch as INSERTs.
// Scalar IS preserves NULL, numeric equality and exact text; multiplicities match.
// Invalid JSON is evaluated only on mismatch, causing the entire D1 batch to roll back.
function guard(db,{sql,args},rows){
 const schemaMatch=/^PRAGMA table_info\("([a-z_]+)"\)$/.exec(sql);
 const query=schemaMatch?"SELECT name,type,\"notnull\",pk,dflt_value FROM pragma_table_info('"+schemaMatch[1]+"')":sql;
 if(!rows.length)return db.prepare('SELECT CASE WHEN NOT EXISTS('+query+') THEN 1 ELSE json(\'invalid\') END AS verified').bind(...args);
 const cols=Object.keys(rows[0]);const data=JSON.stringify(rows.map(r=>cols.map(c=>r[c])));
 if(size(data)>MAX_GUARD_BYTES||cols.length>80)fail('QA_GUARD_LIMIT');
 const eq=cols.map((c,i)=>'a.'+q(c)+" IS json_extract(e.value,'$["+i+"]')").join(' AND ');
 const sqlGuard='WITH actual AS ('+query+'), expected AS (SELECT value FROM json_each(?)) SELECT CASE WHEN (SELECT COUNT(*) FROM actual)=(SELECT COUNT(*) FROM expected) AND NOT EXISTS(SELECT 1 FROM expected e WHERE (SELECT COUNT(*) FROM actual a WHERE '+eq+')<>(SELECT COUNT(*) FROM expected x WHERE x.value=e.value)) THEN 1 ELSE json(\'invalid\') END AS verified';
 return db.prepare(sqlGuard).bind(...args,data);
}
export async function restoreDesenIndexD1(db,backup,slug){
 if(!backup||typeof backup!=='object'||Array.isArray(backup)||size(JSON.stringify(backup))>MAX_BYTES)fail('BACKUP_BODY_INVALID');
 const {sha256,...p}=backup;const hash=await digest(p);
 const {plan,reads}=await readPlan(db,backup,slug,hash);
 if(plan.inserted>MAX_ROWS)fail('QA_INSERT_LIMIT');
 const statements=[],after=[];
 for(const read of reads){
  const schemaRead=read.sql.startsWith('PRAGMA table_info(');
  // PRAGMA rows have cid in addition to the columns used by V1 schema().
  const rows=schemaRead?read.rows.map(({name,type,notnull,pk,dflt_value})=>({name,type,notnull,pk,dflt_value})):read.rows;
  statements.push(guard(db,read,rows));
  const table=TABLES.find(t=>read.sql.startsWith('SELECT * FROM '+q(t)+' WHERE main_company_slug=?'));
  if(table&&plan.status==='RESTORED')after.push(guard(db,read,plan.p.rows[table]));
 }
 if(plan.status==='RESTORED')for(const table of TABLES){const cols=plan.p.schema[table].map(c=>c.name);if(cols.length>100)fail('QA_COLUMN_LIMIT');const sql='INSERT INTO '+q(table)+' ('+cols.map(q).join(',')+') VALUES ('+cols.map(()=>'?').join(',')+')';for(const row of plan.p.rows[table])statements.push(db.prepare(sql).bind(...cols.map(c=>row[c])));}
 if(statements.length+after.length>100)fail('QA_BATCH_LIMIT');
 // D1 batch is transactional: a failing guard or constraint aborts all writes.
 // Replay still runs guarded readback, but contains no INSERT statements.
 const result=await db.batch([...statements,...after]);
 if(!Array.isArray(result)||result.some(r=>r.success===false))fail('QA_BATCH_UNVERIFIED');
 return {status:plan.status,inserted:plan.inserted,sha256,modelIds:plan.p.rows.model_records.map(r=>r.id)};
}
