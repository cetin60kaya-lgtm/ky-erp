import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {JOB_SCOPE,SOURCE_SQL,INSERT_REVISION_SQL,LATEST_TYPES_SQL,sourceOptions,printJobFields,printJobId,selectJobEvidence,prepareJobRevision,revisionStatus,revisionInsertArgs,persistedJobRevision,pantoneReferences,jobTypesByModel,type Row} from "./desen-print-jobs-core.ts";
// Isolated SQLite engine; columns/constraints from 0001, 0011 and 0030 migrations.
// No Cloudflare, Drive, production data or external service credentials are used.
const stamp="2026-12-11T12:00:00.000Z",tenant="qa-only",model="qa-model-001",customer="qa-customer-001",actor="qa-operator-001";
const digest=(s:string)=>createHash("sha256").update(s).digest("hex");
function fixture(path=":memory:"){
 const db=new DatabaseSync(path);
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT NOT NULL,main_company_slug TEXT,file_name TEXT NOT NULL,data TEXT,created_at TEXT,updated_at TEXT);
 CREATE TABLE model_records(id TEXT PRIMARY KEY,main_company_slug TEXT NOT NULL,model_name TEXT NOT NULL,model_code TEXT,order_no TEXT,status TEXT,raw TEXT,created_at TEXT,updated_at TEXT,company_id TEXT,customer_id TEXT,customer_name TEXT,image_url TEXT,deleted_at TEXT);
 CREATE TABLE file_hub_connections(id TEXT PRIMARY KEY,main_company_slug TEXT NOT NULL,provider_type TEXT NOT NULL,name TEXT NOT NULL,is_active INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
 CREATE TABLE file_hub_assets(id TEXT PRIMARY KEY,main_company_slug TEXT NOT NULL,logical_key TEXT,file_name TEXT NOT NULL,extension TEXT,mime_type TEXT,sha256 TEXT,size_bytes INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'AVAILABLE',source_type TEXT,preview_status TEXT NOT NULL DEFAULT 'NONE',preview_storage_key TEXT,metadata TEXT,first_seen_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
 CREATE TABLE file_hub_locations(id TEXT PRIMARY KEY,main_company_slug TEXT NOT NULL,file_asset_id TEXT NOT NULL,storage_connection_id TEXT NOT NULL,provider_file_id TEXT,relative_path TEXT NOT NULL,location_role TEXT NOT NULL DEFAULT 'PRIMARY',is_available INTEGER NOT NULL DEFAULT 1,provider_modified_at TEXT,last_seen_at TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(main_company_slug,storage_connection_id,relative_path),FOREIGN KEY(file_asset_id) REFERENCES file_hub_assets(id),FOREIGN KEY(storage_connection_id) REFERENCES file_hub_connections(id));
 CREATE TABLE file_hub_relations(id TEXT PRIMARY KEY,main_company_slug TEXT NOT NULL,file_asset_id TEXT NOT NULL,entity_type TEXT NOT NULL,entity_id TEXT NOT NULL,relation_type TEXT NOT NULL DEFAULT 'ATTACHMENT',is_primary INTEGER NOT NULL DEFAULT 0,confidence REAL,source TEXT NOT NULL DEFAULT 'MANUAL',metadata TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(main_company_slug,file_asset_id,entity_type,entity_id,relation_type),FOREIGN KEY(file_asset_id) REFERENCES file_hub_assets(id));`);
 db.prepare("INSERT INTO model_records(id,main_company_slug,model_name,model_code,status,company_id,customer_id,image_url) VALUES(?,?,?,?,?,?,?,?)").run(model,tenant,"QA MODEL","QA MODEL","NEW_ARRIVAL",customer,customer,"/api/file-hub/files/empjpg/preview");
 db.prepare("INSERT INTO file_hub_connections(id,main_company_slug,provider_type,name,created_at,updated_at) VALUES(?,?,?,?,?,?)").run("qa-drive",tenant,"GOOGLE_DRIVE","QA",stamp,stamp);
 for(const [id,role,ext,mime] of [["dtfjpg","DTF_IMAGE","JPG","image/jpeg"],["pdf","RIP_PDF","PDF","application/pdf"],["prt","DTF_SOURCE","PRT","application/octet-stream"],["trial","DTF_SOURCE","PRT","application/octet-stream"],["empjpg","MODEL_IMAGE","JPG","image/jpeg"],["psd","MODEL_SOURCE","PSD","image/vnd.adobe.photoshop"],["mold","PLACEMENT","PDF","application/pdf"],["sheet","MODEL_SOURCE","PNG","image/png"],["dtfsheet","DTF_SOURCE","PNG","image/png"],["finance","INVOICE","PDF","application/pdf"]]){
  db.prepare("INSERT INTO file_hub_assets(id,main_company_slug,file_name,extension,mime_type,source_type,metadata,first_seen_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,'CLOUD_API',?,?,?,?,?)").run(id,tenant,id+"."+ext.toLowerCase(),ext,mime,JSON.stringify({providerSha256:digest(id)}),stamp,stamp,stamp,stamp);
  db.prepare("INSERT INTO file_hub_locations(id,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,provider_modified_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)").run("loc-"+id,tenant,id,"qa-drive","drive-"+id,"QA/"+id,stamp,stamp,stamp,stamp);
  db.prepare("INSERT INTO file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,metadata,created_at,updated_at) VALUES(?,?,?,'MODEL',?,?,?,?,?)").run("rel-"+id,tenant,id,model,role,"{}",stamp,stamp);
 }
 return db;
}
const options=(db:DatabaseSync,slug=tenant)=>sourceOptions(db.prepare(SOURCE_SQL).all(slug,model) as Row[]);
const pick=(kind:string,id:string)=>({kind,relationId:"rel-"+id,sha256:digest(id)});
const fields=(type:string,stage=type==="DTF"?"COLLECTION":"PRODUCTION")=>printJobFields({type,stage,part:"Ön",size:"43",variant:"V1"});
async function rev(db:DatabaseSync,type:string,selected:Row[],expected=0,extra:Row={}){
 const f=fields(type),e=selectJobEvidence(type,selected,options(db));
 return {...prepareJobRevision(f,e,{confirmed:true,...extra},actor,stamp),modelId:model,companyId:customer,jobId:await printJobId(tenant,model,f),revision:expected+1};
}
const put=(db:DatabaseSync,r:Row,expected=0,slug=tenant,client=customer)=>Number(db.prepare(INSERT_REVISION_SQL).run(...revisionInsertArgs(slug,model,client,r,expected)).changes);
const count=(db:DatabaseSync,table:string)=>Number(db.prepare("SELECT count(*) n FROM "+table).get()!.n);
test("same model: DTF collection and EMP production persisted independently after database reopen; QR ID unchanged",async()=>{
 const dir=mkdtempSync(join(tmpdir(),"desen-job-qa-")),path=join(dir,"qa.sqlite");let db=fixture(path);
 try{
  const dtf=await rev(db,"DTF",[pick("JPEG","dtfjpg"),pick("PDF","pdf"),pick("PRT","prt")],0,{whiteSpot:true,ripSettings:true,ripPdfSha256:digest("pdf")});
  const emp=await rev(db,"EMP",[pick("JPEG","empjpg"),pick("PSD","psd"),pick("MOLD","mold")]);
  assert.notEqual(dtf.jobId,emp.jobId);assert.equal(put(db,dtf),1);assert.equal(put(db,emp),1);assert.equal(put(db,dtf),0);
  assert.equal(count(db,"model_records"),1);assert.equal(count(db,"file_hub_assets"),10);db.close();db=new DatabaseSync(path);
  const rows=db.prepare("SELECT data FROM json_store WHERE scope=? AND main_company_slug=?").all(JOB_SCOPE,tenant).map(r=>JSON.parse(String(r.data)));
  assert.deepEqual(rows.map(r=>r.fields.type).sort(),["DTF","EMP"]);assert.deepEqual(rows.map(r=>r.modelId),[model,model]);
  assert.deepEqual(rows.map(r=>revisionStatus(r,options(db))).sort(),["DTF_RIP_OPERATOR_CHECKED","EMP_PSD_MOLD_LINKED"]);
  assert.equal(db.prepare("SELECT id,image_url FROM model_records").get()!.id,model);
  assert.equal(db.prepare("SELECT image_url FROM model_records").get()!.image_url,"/api/file-hub/files/empjpg/preview");
  assert.equal(rows.some(r=>r.evidence.some((e:Row)=>"assetMetadata" in e)),false);
  const types=jobTypesByModel(db.prepare(LATEST_TYPES_SQL).all(JOB_SCOPE,tenant) as Row[]);assert.deepEqual([...types.get(model)!].sort(),["DTF","EMP"]);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
test("revision CAS, duplicate retry and withdrawal preserve history",async()=>{
 const db=fixture();try{
  const first=await rev(db,"EMP",[pick("PSD","psd")]);assert.equal(put(db,first),1);
  const second=await rev(db,"EMP",[pick("PSD","psd"),pick("MOLD","mold")],1);assert.equal(put(db,second,1),1);assert.equal(put(db,second,1),0);
  const withdrawn={...second,revision:3,withdrawn:true,evidence:[],reason:"QA yanlış iş"};assert.equal(put(db,withdrawn,2),1);
  assert.equal(count(db,"json_store"),3);assert.equal(revisionStatus(withdrawn,[]),"WITHDRAWN");assert.equal(jobTypesByModel(db.prepare(LATEST_TYPES_SQL).all(JOB_SCOPE,tenant) as Row[]).has(model),false);
  assert.equal(String(db.prepare("SELECT data FROM json_store WHERE id=?").get(first.jobId+":1")!.data),JSON.stringify(persistedJobRevision(first)));
 }finally{db.close();}
});
test("JPEG or PDF alone and test PRT never complete production",async()=>{
 const db=fixture();try{
  const jpg=await rev(db,"DTF",[pick("JPEG","dtfjpg")]);assert.equal(revisionStatus(jpg,options(db)),"OPEN");
  const pdf=await rev(db,"DTF",[pick("PDF","pdf")]);assert.equal(revisionStatus(pdf,options(db)),"DTF_PDF_LINKED");
  const trial=await rev(db,"DTF",[pick("PDF","pdf"),pick("TEST_PRT","trial")],0,{whiteSpot:true,ripSettings:true,ripPdfSha256:digest("pdf")});assert.equal(revisionStatus(trial,options(db)),"DTF_TEST_PRT_LINKED");
  await assert.rejects(rev(db,"DTF",[pick("JPEG","dtfjpg")],0,{printed:true,printNote:"QA"}),/PRINT_PREPARATION_REQUIRED/);
  const wrong=await rev(db,"DTF",[pick("PDF","pdf"),pick("PRT","prt")],0,{whiteSpot:true,ripSettings:true,ripPdfSha256:digest("old")});assert.equal(revisionStatus(wrong,options(db)),"DTF_PDF_OPERATOR_CHECKED");
  const physical=await rev(db,"DTF",[pick("PDF","pdf"),pick("PRT","prt")],0,{whiteSpot:true,ripSettings:true,ripPdfSha256:digest("pdf"),printed:true,printNote:"QA synthetic operator record"});assert.equal(revisionStatus(physical,options(db)),"PRINT_OPERATOR_REPORTED");
 }finally{db.close();}
});
test("cross type, wrong customer/tenant and financial relation reject",async()=>{
 const db=fixture();try{
  assert.equal(options(db).some(e=>e.assetId==="finance"),false);assert.equal(options(db,"another-tenant").length,0);
  assert.throws(()=>selectJobEvidence("EMP",[pick("JPEG","dtfjpg")],options(db)),/JOB_EVIDENCE_CONFLICT/);
  assert.throws(()=>selectJobEvidence("DTF",[pick("PSD","psd")],options(db)),/JOB_EVIDENCE_CONFLICT/);
  const r=await rev(db,"EMP",[pick("PSD","psd")]);assert.equal(put(db,r,0,"another-tenant"),0);assert.equal(put(db,r,0,tenant,"wrong-customer"),0);
  db.prepare("UPDATE model_records SET customer_id='other' WHERE id=?").run(model);assert.equal(put(db,r),0);assert.equal(count(db,"json_store"),0);
 }finally{db.close();}
});
test("source mutation, role mutation and ambiguous active location invalidate preflight atomically",async()=>{
 const db=fixture();try{
  const r=await rev(db,"DTF",[pick("PDF","pdf")]);db.prepare("UPDATE file_hub_assets SET metadata=? WHERE id='pdf'").run(JSON.stringify({providerSha256:digest("new-pdf")}));
  assert.equal(put(db,r),0);assert.equal(revisionStatus(r,options(db)),"SOURCE_CHANGED_REVIEW");
  db.prepare("UPDATE file_hub_assets SET metadata=? WHERE id='pdf'").run(JSON.stringify({providerSha256:digest("pdf")}));
  db.prepare("UPDATE file_hub_relations SET relation_type='MODEL_SOURCE' WHERE id='rel-pdf'").run();assert.equal(put(db,r),0);
  db.prepare("UPDATE file_hub_relations SET relation_type='RIP_PDF' WHERE id='rel-pdf'").run();
  db.prepare("INSERT INTO file_hub_locations(id,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,provider_modified_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)").run("second",tenant,"pdf","qa-drive","other-pdf","QA/duplicate",stamp,stamp,stamp,stamp);
  assert.equal(options(db).some(e=>e.assetId==="pdf"),false);assert.equal(put(db,r),0);assert.equal(count(db,"json_store"),0);
 }finally{db.close();}
});
test("Pantone no guessed RGB, conflicting codes retained, source crop required",async()=>{
 const db=fixture();try{
  const sample=[0.1,0.2,0.1,0.1];const code={slot:"Renk 1",code:"17-1463 TCX",sample};
  assert.equal(pantoneReferences([],true).status,"PENDING");assert.equal(pantoneReferences([{slot:"Renk 1",code:"17-1463 TCX"}],false).status,"PENDING");
  assert.throws(()=>pantoneReferences([{slot:"Renk 1",code:"#FF0000"}],true),/PANTONE_CODE_INVALID/);
  const conflict=pantoneReferences([code,{...code,code:"18-1664 TPX"}],true);assert.equal(conflict.status,"CONFLICT");assert.equal(conflict.codes.length,2);
  assert.throws(()=>pantoneReferences([{...code,sample:[0.9,0.9,0.2,0.2]}],true),/PANTONE_SAMPLE_INVALID/);
  await assert.rejects(rev(db,"EMP",[pick("JPEG","empjpg")],0,{pantone:[code]}),/PANTONE_SAMPLE_SOURCE_REQUIRED/);
  const r=await rev(db,"EMP",[pick("JPEG","empjpg"),pick("PANTONE_SHEET","sheet")],0,{pantone:[code]});assert.equal(r.pantone.status,"OPERATOR_CONFIRMED");assert.equal(put(db,r),1);
  assert.deepEqual(JSON.parse(String(db.prepare("SELECT data FROM json_store").get()!.data)).pantone.codes[0].sample,sample);
 }finally{db.close();}
});
