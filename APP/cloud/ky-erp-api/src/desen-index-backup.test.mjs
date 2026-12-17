import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {exportDesenIndex,restoreDesenIndex,digest} from './desen-index-backup.mjs';
import {model360PublicIdentity} from './model-360-identity-core.ts';
const dir=process.env.DESEN_INDEX_QA_DIR||mkdtempSync(join(tmpdir(),'desen-index-'));
const slug='qa-firma',stamp='2026-12-15T00:00:00Z',m='qa-model-001',m2='qa-model-002',h='a'.repeat(64),j1='desen-job:'+h,j2='desen-job:'+'b'.repeat(64);
const put=(db,t,row)=>db.prepare('INSERT INTO '+t+' ('+Object.keys(row).join(',')+') VALUES ('+Object.keys(row).map(()=>'?').join(',')+')').run(...Object.values(row));
const schema=`CREATE TABLE main_companies(id TEXT PRIMARY KEY,slug TEXT UNIQUE);CREATE TABLE companies(id TEXT PRIMARY KEY,main_company_slug TEXT);
CREATE TABLE model_records(id TEXT PRIMARY KEY,main_company_slug TEXT,model_name TEXT,model_code TEXT,image_url TEXT,company_id TEXT,customer_id TEXT,deleted_at TEXT,raw TEXT);
CREATE TABLE model_print_regions(id TEXT PRIMARY KEY,main_company_slug TEXT,model_id TEXT,model_record_id TEXT,region_name TEXT);
CREATE TABLE model_document_links(id TEXT PRIMARY KEY,main_company_slug TEXT,model_id TEXT,document_id TEXT,raw TEXT);
CREATE TABLE accounting_document_model_links(id TEXT PRIMARY KEY,main_company_slug TEXT,model_id TEXT,document_id TEXT,document_line_id TEXT);
CREATE TABLE documents(id TEXT PRIMARY KEY,main_company_slug TEXT,deleted_at TEXT);CREATE TABLE accounting_documents(id TEXT PRIMARY KEY,main_company_slug TEXT,deleted_at TEXT);CREATE TABLE accounting_document_lines(id TEXT PRIMARY KEY,main_company_slug TEXT,document_id TEXT,raw_metadata TEXT);
CREATE TABLE file_hub_connections(id TEXT PRIMARY KEY,main_company_slug TEXT,provider_type TEXT,local_root_path TEXT,remote_root_id TEXT,remote_root_name TEXT);
CREATE TABLE file_hub_bindings(id TEXT PRIMARY KEY,main_company_slug TEXT,module_code TEXT,purpose_code TEXT,root_path TEXT,storage_connection_id TEXT);
CREATE TABLE file_hub_assets(id TEXT PRIMARY KEY,main_company_slug TEXT,file_name TEXT,extension TEXT,mime_type TEXT,sha256 TEXT,size_bytes INTEGER,status TEXT,source_type TEXT,preview_status TEXT,preview_storage_key TEXT,metadata TEXT);
CREATE TABLE file_hub_locations(id TEXT PRIMARY KEY,main_company_slug TEXT,file_asset_id TEXT,storage_connection_id TEXT,provider_file_id TEXT,relative_path TEXT,location_role TEXT,is_available INTEGER,provider_modified_at TEXT);
CREATE TABLE file_hub_revisions(id TEXT PRIMARY KEY,main_company_slug TEXT,file_asset_id TEXT,revision_no INTEGER,sha256 TEXT,size_bytes INTEGER,provider_modified_at TEXT,metadata TEXT);
CREATE TABLE file_hub_relations(id TEXT PRIMARY KEY,main_company_slug TEXT,file_asset_id TEXT,entity_type TEXT,entity_id TEXT,relation_type TEXT,metadata TEXT, UNIQUE(main_company_slug,file_asset_id,entity_type,entity_id,relation_type));
CREATE TABLE json_store(id TEXT PRIMARY KEY,main_company_slug TEXT,scope TEXT,file_name TEXT,data TEXT,created_at TEXT,updated_at TEXT);`;
function fixture(name,withDesen=false){const db=new DatabaseSync(join(dir,name+'.test.sqlite'));db.exec(schema);const add=(t,row)=>put(db,t,{main_company_slug:slug,...row});
 put(db,'main_companies',{id:'firm-id',slug});add('companies',{id:'customer'});add('file_hub_connections',{id:'root',provider_type:'GOOGLE_DRIVE',remote_root_id:'provider-root',remote_root_name:'DESEN'});add('file_hub_bindings',{id:'binding',module_code:'DESEN',purpose_code:'MODEL_IMAGE',root_path:'DESEN/Görseller',storage_connection_id:'root'});
 for(const [id,name,role] of [['emp','QA MODEL.jpg','MODEL_IMAGE'],['dtf','QA MODEL DTF.jpg','DTF_IMAGE'],['layout','QA YERLESIM.pdf','PLACEMENT'],['pantone','QA PANTONE ONIZLEME.jpg','JOB_PANTONE_PREVIEW']]){
  add('file_hub_assets',{id,file_name:name,extension:name.endsWith('pdf')?'PDF':'JPG',mime_type:name.endsWith('pdf')?'application/pdf':'image/jpeg',sha256:h,size_bytes:123,status:'AVAILABLE',source_type:'CLOUD_API',preview_status:'READY',preview_storage_key:'qa-preview/'+id,metadata:JSON.stringify({providerSha256:h,providerFileId:'provider-'+id})});
  add('file_hub_locations',{id:'loc-'+id,file_asset_id:id,storage_connection_id:'root',provider_file_id:'provider-'+id,relative_path:'DESEN/'+(id==='layout'?'Yerleşim Dosyaları':'Görseller')+'/'+name,location_role:'PRIMARY',is_available:1,provider_modified_at:stamp});
  add('file_hub_revisions',{id:'rev-'+id,file_asset_id:id,revision_no:1,sha256:h,size_bytes:123,provider_modified_at:stamp,metadata:'{}'});
  if(withDesen)add('file_hub_relations',{id:'rel-'+id,file_asset_id:id,entity_type:'MODEL',entity_id:m,relation_type:role,metadata:'{}'});
 }
 add('file_hub_relations',{id:'shared-other',file_asset_id:'layout',entity_type:'DOCUMENT',entity_id:'doc',relation_type:'ATTACHMENT',metadata:'{}'});
 add('documents',{id:'old-doc'});add('accounting_documents',{id:'doc'});add('accounting_document_lines',{id:'line',document_id:'doc',raw_metadata:JSON.stringify({modelId:m})});
 if(withDesen){for(const id of [m,m2])add('model_records',{id,model_name:id===m?'QA MODEL':'QA MODEL 2',model_code:id,image_url:id===m?'/api/file-hub/files/emp/preview':null,company_id:'customer',customer_id:'customer',raw:'{}'});
  add('model_print_regions',{id:'region',model_id:m,model_record_id:m,region_name:'Ön'});add('model_document_links',{id:'old-link',model_id:m,document_id:'old-doc',raw:'{}'});
  for(const [i,id] of [m,m2].entries())add('accounting_document_model_links',{id:'doc-link-'+i,model_id:id,document_id:'doc',document_line_id:'line'});
  add('file_hub_relations',{id:'rel-layout-2',file_asset_id:'layout',entity_type:'MODEL',entity_id:m2,relation_type:'PLACEMENT',metadata:'{}'});
  const store=(scope,file_name,data)=>add('json_store',{id:scope+':'+file_name,scope,file_name,data:JSON.stringify(data),created_at:stamp,updated_at:stamp});
  store('DESEN_WORKFLOW_MODEL',m,{id:m,files:[{fileHubAssetId:'emp'},{fileHubAssetId:'dtf'},{fileHubAssetId:'layout'}]});
  for(const [type,id,jobId] of [['EMP','emp',j1],['DTF','dtf',j2]])store('DESEN_PRINT_JOB_REVISION',jobId+':1',{modelId:m,jobId,revision:1,fields:{type},evidence:[{kind:'JPEG',relationId:'rel-'+id,assetId:id,sha256:h}]});
  store('DESEN_JOB_PANTONE_RECEIPT',j1+':1',{modelId:m,jobId:j1,revision:1,assetId:'pantone',status:'VERIFIED'});
  for(const id of ['emp','dtf'])store('DESEN_SMALL_IMAGE_V1',id,{version:'source-v1',mime:'image/jpeg',base64:'/9j/2Q=='});
 }
 add('json_store',{id:'unrelated',scope:'EBELGE_PRIVATE',file_name:'do-not-copy',data:'{}'});return db;
}
const identities=db=>db.prepare('SELECT * FROM model_records ORDER BY id').all().map(model360PublicIdentity);
const source=fixture('source',true);const before=identities(source);const backup=exportDesenIndex(source,slug);source.close();writeFileSync(join(dir,'backup.json'),JSON.stringify(backup,null,2));
const restore=(db,b=backup,s=slug)=>restoreDesenIndex(db,b,s,{testOnly:true});
const empty=db=>assert.equal(db.prepare('SELECT COUNT(*) n FROM model_records').get().n,0);
function edit(fn){const b=structuredClone(backup);delete b.sha256;fn(b);return {...b,sha256:digest(b)};}
test('single import preserves exact model IDs, QR inputs, EMP/DTF revisions, two thumbnails, multiple file/document relationships, and reopen',()=>{
 let db=fixture('restored');try{empty(db);const result=restore(db);assert.equal(result.status,'RESTORED');assert.equal(result.inserted,17);assert.deepEqual(exportDesenIndex(db,slug),backup);assert.deepEqual(identities(db),before);assert.equal(before[0].qrUrl,'https://kyerp.net/mobile/desen/'+m);assert.equal(restore(db).inserted,0);assert.equal(db.prepare("SELECT COUNT(*) n FROM json_store WHERE scope='EBELGE_PRIVATE'").get().n,1);db.close();db=new DatabaseSync(join(dir,'restored.test.sqlite'));assert.deepEqual(exportDesenIndex(db,slug),backup);assert.deepEqual(identities(db),before);assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');}finally{db.close();}
});
test('unsupported backup version and legacy schema fail before writes',()=>{const db=fixture('legacy');try{assert.throws(()=>restore(db,{...backup,version:0}),/UNSUPPORTED_BACKUP_VERSION/);db.exec('ALTER TABLE model_records DROP COLUMN image_url');assert.throws(()=>restore(db),/OLD_SCHEMA/);empty(db);}finally{db.close();}});
test('wrong firm and root fail before writes',()=>{const db=fixture('wrong');try{assert.throws(()=>restore(db,backup,'other'),/FIRM_NOT_FOUND/);db.exec("UPDATE main_companies SET id='other-id'");assert.throws(()=>restore(db),/FIRM_OR_ROOT_MISMATCH/);db.exec("UPDATE main_companies SET id='firm-id';UPDATE file_hub_bindings SET root_path='other'");assert.throws(()=>restore(db),/FIRM_OR_ROOT_MISMATCH/);empty(db);}finally{db.close();}});
test('tampering, truncated package and invalid counts rejected',()=>{const db=fixture('corrupt');try{assert.throws(()=>restore(db,{...backup,sha256:h}),/BACKUP_CHECKSUM/);assert.throws(()=>restore(db,edit(b=>b.rows.model_records.pop())),/BACKUP_COUNTS/);assert.throws(()=>JSON.parse(readFileSync(join(dir,'backup.json'),'utf8').slice(0,100)));empty(db);}finally{db.close();}});
test('valid checksum cannot hide dangling source or changed shared index',()=>{const db=fixture('missing');try{assert.throws(()=>restore(db,edit(b=>{b.rows.file_hub_relations=b.rows.file_hub_relations.filter(r=>r.id!=='rel-emp');b.counts.file_hub_relations--;})),/FILE_REFERENCE_MISSING/);db.exec("UPDATE file_hub_locations SET relative_path='different' WHERE id='loc-emp'");assert.throws(()=>restore(db),/SHARED_INDEX_MISMATCH/);empty(db);}finally{db.close();}});
test('missing common File Hub or document records never trigger re-scan or fake references',()=>{const db=fixture('common');try{db.exec("DELETE FROM file_hub_assets WHERE id='emp'");assert.throws(()=>restore(db),/SHARED_FILE_INDEX_MISSING/);empty(db);}finally{db.close();}const other=fixture('doc');try{other.exec("DELETE FROM accounting_document_lines WHERE id='line'");assert.throws(()=>restore(other),/SHARED_DOCUMENT_REFERENCE_MISSING/);empty(other);}finally{other.close();}});
test('nonempty target refuses merge; partial write rolls back on constraint failure',()=>{const db=fixture('partial');try{put(db,'model_records',{id:'other-model',main_company_slug:slug,model_name:'OTHER'});assert.throws(()=>restore(db),/TARGET_NOT_CLEAN/);assert.equal(db.prepare('SELECT COUNT(*) n FROM model_records').get().n,1);}finally{db.close();}const other=fixture('rollback');try{put(other,'json_store',{id:backup.rows.json_store[0].id,scope:'OTHER',main_company_slug:'other',file_name:'collision',data:'{}'});assert.throws(()=>restore(other),/UNIQUE/);empty(other);assert.equal(other.prepare("SELECT COUNT(*) n FROM file_hub_relations WHERE entity_type='MODEL'").get().n,0);}finally{other.close();}});
test('restore is disabled without explicit TEST mode',()=>{const db=fixture('guard');try{assert.throws(()=>restoreDesenIndex(db,backup,slug),/TEST_DATABASE_REQUIRED/);empty(db);}finally{db.close();}});
