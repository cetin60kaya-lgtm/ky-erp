// DESEN-only offline adapter. No provider calls, no remote DB, no second index.
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,writeFileSync,realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
export const VERSION=1;
const FORMAT='KYERP_DESEN_INDEX';
const SCOPES=['DESEN_WORKFLOW_MODEL','DESEN_PRINT_JOB_REVISION','DESEN_JOB_PANTONE_RECEIPT','DESEN_SMALL_IMAGE_V1'];
const TABLES=['model_records','model_print_regions','model_document_links','accounting_document_model_links','file_hub_relations','json_store'];
const q=x=>{if(!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(x))throw Error('SCHEMA_IDENTIFIER');return '"'+x+'"';};
const fail=code=>{throw Error(code);};
const all=(db,sql,...args)=>db.prepare(sql).all(...args);
const canon=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canon).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canon(v[k])).join(',')+'}';
export const digest=v=>createHash('sha256').update(canon(v)).digest('hex');
const same=(a,b)=>canon(a)===canon(b);
const sorted=rows=>rows.slice().sort((a,b)=>canon(a)<canon(b)?-1:canon(a)>canon(b)?1:0);
const parse=s=>{try{const v=JSON.parse(s);if(!v||Array.isArray(v)||typeof v!=='object')fail('INVALID_JSON');return v;}catch{fail('INVALID_JSON');}};
const key=v=>typeof v==='string'&&v.length>0;
const safeId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{8,80}$/.test(v);
function schema(db){
 const required={model_records:['id','main_company_slug','model_name','image_url','company_id','customer_id','deleted_at'],model_print_regions:['id','main_company_slug','model_id','model_record_id'],model_document_links:['id','main_company_slug','model_id','document_id'],accounting_document_model_links:['id','main_company_slug','model_id','document_id','document_line_id'],file_hub_relations:['id','main_company_slug','file_asset_id','entity_type','entity_id','relation_type'],json_store:['id','main_company_slug','scope','file_name','data']};
 return Object.fromEntries(TABLES.map(t=>{const cols=all(db,'PRAGMA table_info('+q(t)+')').map(c=>({name:c.name,type:c.type,notnull:c.notnull,pk:c.pk,dflt:c.dflt_value}));if(!required[t].every(k=>cols.some(c=>c.name===k))||!cols.some(c=>c.name==='id'&&c.pk===1))fail('OLD_SCHEMA:'+t);return [t,cols];}));
}
function context(db,slug){
 const firm=all(db,'SELECT id,slug FROM main_companies WHERE slug=?',slug);if(firm.length!==1||!key(firm[0].id))fail('FIRM_NOT_FOUND');
 const roots=all(db,"SELECT b.module_code,b.purpose_code,b.root_path,b.storage_connection_id,c.provider_type,c.local_root_path,c.remote_root_id,c.remote_root_name FROM file_hub_bindings b JOIN file_hub_connections c ON c.id=b.storage_connection_id AND c.main_company_slug=b.main_company_slug WHERE b.main_company_slug=? AND b.module_code IN ('DESEN','DTF')",slug);
 if(!roots.length)fail('ROOT_REQUIRED');return {firm:firm[0],roots:sorted(roots)};
}
function owned(db,slug){return Object.fromEntries(TABLES.map(t=>[t,sorted(all(db,'SELECT * FROM '+q(t)+' WHERE main_company_slug=?'+(t==='file_hub_relations'?" AND entity_type='MODEL'":t==='json_store'?' AND scope IN ('+SCOPES.map(()=>'?').join(',')+')':''),slug,...(t==='json_store'?SCOPES:[])))]));}
function graph(db,slug,rows){
 const models=new Set(rows.model_records.map(r=>r.id)),assets=new Set(),relations=new Map(),jobs=new Map(),documents=new Set(),lines=new Set(),legacyDocs=new Set(),customers=new Set();
 const needModel=id=>{if(!models.has(id))fail('MODEL_REFERENCE_MISSING');};
 for(const m of rows.model_records){if(!safeId(m.id)||!key(m.model_name))fail('MODEL_ID_INVALID');for(const id of [m.company_id,m.customer_id])if(id)customers.add(id);}
 for(const r of rows.file_hub_relations){needModel(r.entity_id);if(!key(r.file_asset_id)||!key(r.relation_type))fail('FILE_REFERENCE_INVALID');assets.add(r.file_asset_id);relations.set(r.id,r);}
 const needAsset=(id,model)=>{if(!assets.has(id)||model&&!rows.file_hub_relations.some(r=>r.file_asset_id===id&&r.entity_id===model))fail('FILE_REFERENCE_MISSING');};
 for(const m of rows.model_records){const match=/^\/api\/file-hub\/files\/([^/]+)\/preview(?:\?.*)?$/.exec(m.image_url||'');if(match)needAsset(match[1],m.id);}
 for(const r of rows.model_print_regions)needModel(r.model_id||r.model_record_id);
 for(const r of rows.model_document_links){needModel(r.model_id);legacyDocs.add(r.document_id);}
 for(const r of rows.accounting_document_model_links){needModel(r.model_id);documents.add(r.document_id);if(r.document_line_id)lines.add(r.document_id+'\0'+r.document_line_id);}
 const slots=new Set();for(const j of rows.json_store){const slot=j.scope+'\0'+j.file_name;if(slots.has(slot))fail('DUPLICATE_SLOT');slots.add(slot);const v=parse(j.data);
  if(j.scope==='DESEN_WORKFLOW_MODEL'){needModel(j.file_name);if(v.id!==j.file_name)fail('WORKFLOW_ID_MISMATCH');for(const f of v.files||[])if(f.fileHubAssetId)needAsset(f.fileHubAssetId,j.file_name);}
  if(j.scope==='DESEN_PRINT_JOB_REVISION'){needModel(v.modelId);if(!['EMP','DTF'].includes(v.fields?.type)||!Number.isSafeInteger(v.revision)||v.revision<1||!/^desen-job:[a-f0-9]{64}$/.test(v.jobId)||j.file_name!==v.jobId+':'+v.revision)fail('JOB_REVISION_INVALID');jobs.set(j.file_name,v);for(const e of v.evidence||[]){needAsset(e.assetId,v.modelId);const r=relations.get(e.relationId);if(!r||r.entity_id!==v.modelId||r.file_asset_id!==e.assetId)fail('JOB_RELATION_MISSING');}}
  if(j.scope==='DESEN_SMALL_IMAGE_V1')needAsset(j.file_name);
 }
 for(const j of rows.json_store.filter(j=>j.scope==='DESEN_JOB_PANTONE_RECEIPT')){const v=parse(j.data);needModel(v.modelId);const job=jobs.get(v.jobId+':'+v.revision);if(!job||job.modelId!==v.modelId)fail('PANTONE_JOB_MISSING');if(v.assetId)needAsset(v.assetId,v.modelId);}
 // Shared File Hub/financial records are dependencies, not copied engines or documents.
 const read=(table,cols,ids)=>sorted(all(db,'SELECT '+cols+' FROM '+q(table)+' WHERE main_company_slug=?',slug).filter(r=>ids.has(r.id)));
 const fileAssets=read('file_hub_assets','id,file_name,extension,mime_type,sha256,size_bytes,status,source_type,preview_status,preview_storage_key,metadata',assets);
 const locations=sorted(all(db,'SELECT id,file_asset_id,storage_connection_id,provider_file_id,relative_path,location_role,is_available,provider_modified_at FROM file_hub_locations WHERE main_company_slug=?',slug).filter(r=>assets.has(r.file_asset_id)));
 if(fileAssets.length!==assets.size||[...assets].some(id=>!locations.some(l=>l.file_asset_id===id)))fail('SHARED_FILE_INDEX_MISSING');
 const revisions=sorted(all(db,'SELECT id,file_asset_id,revision_no,sha256,size_bytes,provider_modified_at,metadata FROM file_hub_revisions WHERE main_company_slug=?',slug).filter(r=>assets.has(r.file_asset_id)));
 const connections=read('file_hub_connections','id,provider_type,local_root_path,remote_root_id,remote_root_name',new Set(locations.map(l=>l.storage_connection_id)));if(new Set(locations.map(l=>l.storage_connection_id)).size!==connections.length)fail('SHARED_ROOT_MISSING');
 const otherRelations=sorted(all(db,"SELECT id,file_asset_id,entity_type,entity_id,relation_type,metadata FROM file_hub_relations WHERE main_company_slug=? AND entity_type<>'MODEL'",slug).filter(r=>assets.has(r.file_asset_id)));
 const directLines=sorted(all(db,"SELECT id,document_id,COALESCE(json_extract(CASE WHEN json_valid(raw_metadata) THEN raw_metadata ELSE '{}' END,'$.modelId'),json_extract(CASE WHEN json_valid(raw_metadata) THEN raw_metadata ELSE '{}' END,'$.model_id'),json_extract(CASE WHEN json_valid(raw_metadata) THEN raw_metadata ELSE '{}' END,'$.modelRecordId')) model_id FROM accounting_document_lines WHERE main_company_slug=?",slug).filter(r=>models.has(r.model_id)));for(const l of directLines){documents.add(l.document_id);lines.add(l.document_id+'\0'+l.id);}
 const docs=read('accounting_documents','id,deleted_at',documents),oldDocs=read('documents','id,deleted_at',legacyDocs),parties=read('companies','id',customers),docLines=sorted(all(db,'SELECT id,document_id FROM accounting_document_lines WHERE main_company_slug=?',slug).filter(r=>lines.has(r.document_id+'\0'+r.id)));
 if(docs.length!==documents.size||oldDocs.length!==legacyDocs.size||parties.length!==customers.size||docLines.length!==lines.size)fail('SHARED_DOCUMENT_REFERENCE_MISSING');
 return {fileAssets,locations,revisions,connections,otherRelations,docs,oldDocs,parties,docLines,directLines};
}
const counts=(rows,refs)=>Object.fromEntries([...Object.entries(rows),...Object.entries(refs)].map(([k,v])=>[k,v.length]));
function payload(db,slug,rows=owned(db,slug)){const refs=graph(db,slug,rows);return {format:FORMAT,version:VERSION,context:context(db,slug),schema:schema(db),rows,refs,counts:counts(rows,refs)};}
export function exportDesenIndex(db,slug){db.exec('BEGIN');try{const p=payload(db,slug);db.exec('COMMIT');return {...p,sha256:digest(p)};}catch(e){db.exec('ROLLBACK');throw e;}}
export function restoreDesenIndex(db,backup,slug,{testOnly=false}={}){
 const file=all(db,'PRAGMA database_list').find(r=>r.name==='main')?.file;
 if(!testOnly||!file||!file.endsWith('.test.sqlite'))fail('TEST_DATABASE_REQUIRED');
 if(!backup||backup.format!==FORMAT||backup.version!==VERSION)fail('UNSUPPORTED_BACKUP_VERSION');
 const {sha256,...p}=backup;if(!/^[a-f0-9]{64}$/.test(sha256)||digest(p)!==sha256)fail('BACKUP_CHECKSUM');
 if(!same(Object.keys(p.rows||{}).sort(),TABLES.slice().sort())||!same(p.counts,counts(p.rows,p.refs)))fail('BACKUP_COUNTS');
 db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');try{
  if(!same(context(db,slug),p.context))fail('FIRM_OR_ROOT_MISMATCH');if(!same(schema(db),p.schema))fail('SCHEMA_MISMATCH');
  for(const t of TABLES){const ids=new Set(),cols=p.schema[t].map(c=>c.name).sort();for(const row of p.rows[t]){if(!same(Object.keys(row).sort(),cols)||row.main_company_slug!==slug||!key(row.id)||ids.has(row.id)||Object.values(row).some(v=>v!==null&&typeof v!=='string'&&(typeof v!=='number'||!Number.isFinite(v))))fail('BACKUP_ROW_INVALID');ids.add(row.id);if(t==='file_hub_relations'&&row.entity_type!=='MODEL'||t==='json_store'&&!SCOPES.includes(row.scope))fail('BACKUP_SCOPE_INVALID');}}
  if(!same(graph(db,slug,p.rows),p.refs))fail('SHARED_INDEX_MISMATCH');
  const current=owned(db,slug);if(same(current,p.rows)){db.exec('COMMIT');return {status:'ALREADY_RESTORED',inserted:0,sha256};}
  if(Object.values(current).some(a=>a.length))fail('TARGET_NOT_CLEAN');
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
