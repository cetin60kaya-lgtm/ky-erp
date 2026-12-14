import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {classifyScopeIndex,scopeRefreshDecision,type ScopeProof} from "./isnet-archive-scope.ts";
import {validateScopeRepairMetadata,assertSameIndexedBytes,REPAIR_GATE,repairGateArgs,repairScopeIndexStep,listScopeRepairGroups,listScopeRepairReceipts,undoScopeIndexRepair,type RepairSource} from "./isnet-scope-index-repair.ts";
const root="MUHASEBE/e-Belgeler",dir=root+"/Gelen e-Fatura",hash=createHash("sha256").update(new Uint8Array(100)).digest("hex"),md5="b".repeat(32);
const config={connectionId:"c",root,remoteRootId:"root",accountId:"acct",baseId:"base",driveId:""};
const p:ScopeProof={id:"proof",config,state:"REVIEW_REQUIRED",error:"DRIVE_SCOPE_INDEX_MISMATCH",startedAt:1000,queue:[],chain:[{id:"root-e",name:"e-Belgeler",parentId:"m"}],nodes:[["dir",dir,"application/vnd.google-apps.folder"],["p1",dir+"/new.pdf","application/pdf"],["p2",dir+"/move.pdf","application/pdf"],["x1",dir+"/doc.xml","application/xml"]],changeToken:"token",pages:2};
const row=(id:string,path:string,ext="PDF",links=0)=>({provider_file_id:id,relative_path:path,file_asset_id:"a"+id,asset_id:"a"+id,is_available:1,status:"AVAILABLE",extension:ext,xml_links:links});
const baseRows=[row("p2",dir+"/old.pdf"),row("x1",dir+"/doc.xml","XML",1)];
test("missing PDFs and same-ID path differences are separate; XML linkage remains a blocker",()=>{const v=classifyScopeIndex(p,baseRows);assert.deepEqual(v.diff,{missingPdf:1,pathDiff:1,missingOther:0,conflicts:0,unlinkedXml:0});assert.deepEqual(v.candidates.map(x=>x.kind),["PDF_INDEX","PATH_ONLY"]);const wrong=classifyScopeIndex(p,[...baseRows,{...row("different",dir+"/new.pdf")}]);assert.equal(wrong.diff.missingPdf,0);assert.ok(wrong.diff.conflicts>0);const x=classifyScopeIndex(p,[baseRows[0]!]);assert.equal(x.diff.unlinkedXml,1);assert.equal(x.diff.missingOther,1);assert.equal(x.candidates.some(a=>a.node[0]==="x1"),false)});
test("provider identity, exact parent and SHA required; cross-root and ambiguous paths rejected",()=>{const item=classifyScopeIndex(p,baseRows).candidates[0]!,file={id:"p1",name:"new.pdf",mimeType:"application/pdf",parents:["dir"],size:100,sha256Checksum:hash,headRevisionId:"rev1",md5Checksum:md5,modifiedTime:"2026-12-01T00:00:00Z"};assert.equal(validateScopeRepairMetadata(p,item,file).sha,hash);for(const bad of [{...file,id:"other"},{...file,parents:["DESEN"]},{...file,sha256Checksum:""},{...file,trashed:true}])assert.throws(()=>validateScopeRepairMetadata(p,item,bad),/METADATA_MISMATCH/);assert.throws(()=>validateScopeRepairMetadata({...p,config:{...config,root:"DESEN"}},item,file),/METADATA_MISMATCH/)});
test("path correction requires identical immutable indexed content and never falls back to MD5 for XML",()=>{const item=classifyScopeIndex(p,baseRows).candidates[1]!,m=validateScopeRepairMetadata(p,item,{id:"p2",name:"move.pdf",mimeType:"application/pdf",parents:["dir"],size:100,sha256Checksum:hash,headRevisionId:"rev1",md5Checksum:md5,modifiedTime:"2026-12-01T00:00:00Z"});const old={provider_file_id:"p2",status:"AVAILABLE",is_available:1,mime_type:"application/pdf",size_bytes:100,asset_metadata:JSON.stringify({providerSha256:hash,providerRevision:"rev1",checksum:md5})};assert.doesNotThrow(()=>assertSameIndexedBytes(old,m));assert.throws(()=>assertSameIndexedBytes({...old,asset_metadata:JSON.stringify({providerSha256:"c".repeat(64),checksum:md5})},m),/EXISTING_CONFLICT/);assert.throws(()=>assertSameIndexedBytes({...old,mime_type:"application/xml",asset_metadata:JSON.stringify({checksum:md5})},{...m,mime:"application/xml",path:dir+"/move.xml"}),/EXISTING_CONFLICT/)});
test("idle office refresh only renews existing authorized proof, never waives index or identity errors",()=>{assert.equal(scopeRefreshDecision(null,10000),"NONE");assert.equal(scopeRefreshDecision(p,10000),"NONE");assert.equal(scopeRefreshDecision({...p,state:"SCANNING"},10000),"CONTINUE");const ready={...p,state:"READY" as const,completedAt:10000};assert.equal(scopeRefreshDecision(ready,11000),"NONE");assert.equal(scopeRefreshDecision(ready,11000,10500),"REFRESH");assert.equal(scopeRefreshDecision(ready,10000+31*60000),"REFRESH")});
test("atomic SQL gate rejects another tenant, changed root, missing proof, active read and uncertain archive",()=>{const sql=new DatabaseSync(":memory:");try{
 sql.exec("CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,data TEXT); CREATE TABLE file_hub_connections(id TEXT,main_company_slug TEXT,is_active INTEGER,provider_type TEXT,sync_mode TEXT,remote_root_id TEXT); CREATE TABLE file_hub_cloud_connection_accounts(connection_id TEXT,main_company_slug TEXT,oauth_account_id TEXT); CREATE TABLE file_hub_bindings(main_company_slug TEXT,storage_connection_id TEXT,root_path TEXT,module_code TEXT,purpose_code TEXT,read_enabled INTEGER,write_enabled INTEGER,sync_enabled INTEGER); INSERT INTO file_hub_connections VALUES('c','tenant',1,'GOOGLE_DRIVE','CLOUD_API','root'); INSERT INTO file_hub_cloud_connection_accounts VALUES('c','tenant','acct'); INSERT INTO file_hub_bindings VALUES('tenant','c','MUHASEBE/e-Belgeler','E_BELGE','E_DOCUMENT',1,1,1);");
 const put=(scope:string,v:unknown)=>sql.prepare("INSERT OR REPLACE INTO json_store VALUES(?,?,?,?)").run(scope+":tenant",scope,"tenant",JSON.stringify(v));const authorized:ScopeProof={...p,repair:{id:"repair",state:"ACTIVE",items:[],authorizedAt:1000}};put("ISNET_EBELGE_ROOT_PROOF_V1",authorized);const now=10000,check=(tenant="tenant",proof=authorized)=>Number(sql.prepare("SELECT "+REPAIR_GATE+" n").get(...repairGateArgs(tenant,proof,now))?.n);
 assert.equal(check(),1);assert.equal(check("other"),0);assert.equal(check("tenant",{...authorized,id:"other"}),0);
 put("ISNET_OFFICE_READ_V1",{state:"RUNNING",expiresAt:now+100});assert.equal(check(),0);put("ISNET_OFFICE_READ_V1",{state:"COMPLETE"});
 put("ISNET_OFFICE_ARCHIVE_V1",{state:"REVIEW_REQUIRED",error:"ARCHIVE_RESULT_UNCERTAIN"});assert.equal(check(),0);put("ISNET_OFFICE_ARCHIVE_V1",{state:"COMPLETE"});assert.equal(check(),1);
 sql.exec("UPDATE file_hub_bindings SET root_path='DESEN'");assert.equal(check(),0);
 }finally{sql.close()}});

function repairFixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec("CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,file_name TEXT,data TEXT,created_at TEXT,updated_at TEXT); CREATE TABLE file_hub_connections(id TEXT,main_company_slug TEXT,is_active INTEGER,provider_type TEXT,sync_mode TEXT,remote_root_id TEXT,last_error TEXT); CREATE TABLE file_hub_cloud_connection_accounts(connection_id TEXT,main_company_slug TEXT,oauth_account_id TEXT); CREATE TABLE file_hub_bindings(main_company_slug TEXT,storage_connection_id TEXT,root_path TEXT,module_code TEXT,purpose_code TEXT,read_enabled INTEGER,write_enabled INTEGER,sync_enabled INTEGER); INSERT INTO file_hub_connections VALUES('c','tenant',1,'GOOGLE_DRIVE','CLOUD_API','root','CLOUD_PATH_IDENTITY_CONFLICT'); INSERT INTO file_hub_cloud_connection_accounts VALUES('c','tenant','acct'); INSERT INTO file_hub_bindings VALUES('tenant','c','MUHASEBE/e-Belgeler','E_BELGE','E_DOCUMENT',1,1,1); CREATE TABLE file_hub_assets(id TEXT PRIMARY KEY,main_company_slug TEXT,logical_key TEXT,file_name TEXT,extension TEXT,mime_type TEXT,size_bytes INTEGER,status TEXT,source_type TEXT,preview_status TEXT,metadata TEXT,first_seen_at TEXT,last_seen_at TEXT,created_at TEXT,updated_at TEXT,UNIQUE(main_company_slug,logical_key)); CREATE TABLE file_hub_locations(id TEXT PRIMARY KEY,main_company_slug TEXT,file_asset_id TEXT,storage_connection_id TEXT,provider_file_id TEXT,relative_path TEXT,location_role TEXT,is_available INTEGER,provider_modified_at TEXT,last_seen_at TEXT,created_at TEXT,updated_at TEXT,UNIQUE(main_company_slug,storage_connection_id,provider_file_id),UNIQUE(main_company_slug,storage_connection_id,relative_path)); CREATE TABLE file_hub_relations(main_company_slug TEXT,file_asset_id TEXT,entity_type TEXT,entity_id TEXT,relation_type TEXT); CREATE TABLE accounting_documents(id TEXT,main_company_slug TEXT,deleted_at TEXT,xml_file_asset_id TEXT);");
 sql.exec("ALTER TABLE accounting_documents ADD COLUMN file_asset_id TEXT; ALTER TABLE accounting_documents ADD COLUMN pdf_file_asset_id TEXT;");
 for(const table of ["file_hub_revisions","file_hub_events","accounting_ledger_entries","accounting_bank_import_batches","accounting_document_archive_jobs","mail_attachments","compliance_documents","compliance_document_versions","compliance_finding_evidence"])sql.exec("CREATE TABLE "+table+"(main_company_slug TEXT,file_asset_id TEXT)");
 for(const table of ["compliance_findings","compliance_requirement_applicability"])sql.exec("CREATE TABLE "+table+"(main_company_slug TEXT,evidence_file_asset_id TEXT)");
 const proof:ScopeProof={...p,startedAt:Date.now(),nodes:p.nodes.map(n=>[...n] as typeof n)};
 const lease={tenant:"tenant",deviceId:"office",instanceId:"11111111-1111-4111-8111-111111111111",fence:"22222222-2222-4222-8222-222222222222",expiresAt:Date.now()+90000};
 sql.prepare("INSERT INTO json_store VALUES(?,?,?,?,?,?,?)").run("ISNET_OFFICE_LEASE_V1:tenant","ISNET_OFFICE_LEASE_V1","tenant","lease",JSON.stringify(lease),"","");
 sql.prepare("INSERT INTO json_store VALUES(?,?,?,?,?,?,?)").run("ISNET_EBELGE_ROOT_PROOF_V1:tenant","ISNET_EBELGE_ROOT_PROOF_V1","tenant","proof",JSON.stringify(proof),"","");
 const add=(id:string,path:string,mime:string,ext:string)=>{sql.prepare("INSERT INTO file_hub_assets(id,main_company_slug,logical_key,file_name,extension,mime_type,size_bytes,status,metadata) VALUES(?,?,?,?,?,?,?,?,?)").run("a"+id,"tenant","GOOGLE_DRIVE:c:"+id,path.split("/").at(-1),ext,mime,100,"AVAILABLE",JSON.stringify({providerSha256:hash,providerRevision:"rev1",checksum:md5}));sql.prepare("INSERT INTO file_hub_locations(id,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,is_available) VALUES(?,?,?,?,?,?,1)").run("l"+id,"tenant","a"+id,"c",id,path)};
 add("p2",dir+"/old.pdf","application/pdf","PDF");add("x1",dir+"/doc.xml","application/xml","XML");sql.exec("INSERT INTO accounting_documents(id,main_company_slug,deleted_at,xml_file_asset_id) VALUES('doc','tenant',NULL,'ax1'); INSERT INTO file_hub_relations VALUES('tenant','ax1','DOCUMENT','doc','XML');");
 const db={
  prepare(q:string){
   return {bind(...args:any[]){
    return {
     q,args,
     async first(){return sql.prepare(q).get(...args)??null},
     async all(){return {results:sql.prepare(q).all(...args)}},
     async run(){return {meta:{changes:sql.prepare(q).run(...args).changes}}}
    };
   }};
  },
  async batch(statements:any[]){sql.exec("BEGIN IMMEDIATE");try{const out=statements.map(st=>({meta:{changes:sql.prepare(st.q).run(...st.args).changes}}));sql.exec("COMMIT");return out}catch(e){sql.exec("ROLLBACK");throw e}}
 } as unknown as Cloudflare.Env["DB"];
 const file=(id:string)=>{const n=proof.nodes.find(v=>v[0]===id)!;return{id,name:n[1].split("/").at(-1),mimeType:n[2],parents:[id==="dir"?"root-e":"dir"],size:100,sha256Checksum:hash,headRevisionId:"rev1",md5Checksum:md5,modifiedTime:"2026-12-01T00:00:00Z"}};
 const source:RepairSource={config,resolve:async()=>({chain:proof.chain,token:"token"}),children:async(id)=>({files:id==="root-e"?[file("dir")]:["p1","p2","x1"].map(file)}),changes:async()=>({changes:[],newStartPageToken:"next"}),file:async(id)=>file(id),bytes:async()=>new ArrayBuffer(100)};
 const count=(table:string)=>Number(sql.prepare("SELECT COUNT(*) n FROM "+table).get()?.n);
 const resume=()=>repairScopeIndexStep(db,"tenant",source,{proofId:proof.id,resumeOnly:true,lease});
 return{sql,db,source,proof,add,count,resume};
}
async function approve(f:ReturnType<typeof repairFixture>,request:{proofId:string;expectedMissingPdf:number;expectedPathDiff:number},limit=100){
 const preview=await repairScopeIndexStep(f.db,"tenant",f.source,{...request,previewOnly:true,previewLimit:limit});
 if(!preview.preview)throw Error("PREVIEW_MISSING");
 return repairScopeIndexStep(f.db,"tenant",f.source,{...request,previewLimit:limit,previewDigest:preview.preview.digest});
}
test("real SQLite repair inserts one PDF index, corrects only same-ID path, and requires new complete READY scan",async()=>{const f=repairFixture();try{
 const request={proofId:f.proof.id,expectedMissingPdf:1,expectedPathDiff:1};
 await assert.rejects(repairScopeIndexStep(f.db,"tenant",f.source,{...request,expectedMissingPdf:2}),/CONFIRM_REQUIRED/);
 const approval=await approve(f,request);assert.equal(approval.repaired,0);assert.equal(f.count("file_hub_assets"),2);const a=await f.resume();assert.equal(a.repaired,1);assert.equal(a.remaining,1);assert.equal(f.sql.prepare("SELECT count(*) n FROM json_store WHERE scope='ISNET_SCOPE_REPAIR_RECEIPT_V1'").get()?.n,1);assert.equal(f.count("file_hub_assets"),3);assert.equal(f.count("file_hub_locations"),3);assert.equal(a.scope?.state,"REVIEW_REQUIRED");
 const b=await f.resume();assert.equal(b.repaired,1);assert.equal(b.remaining,0);assert.equal(f.sql.prepare("SELECT count(*) n FROM json_store WHERE scope='ISNET_SCOPE_REPAIR_RECEIPT_V1'").get()?.n,2);const l=f.sql.prepare("SELECT file_asset_id,provider_file_id,relative_path FROM file_hub_locations WHERE id='lp2'").get();assert.equal(l?.file_asset_id,"ap2");assert.equal(l?.provider_file_id,"p2");assert.equal(l?.relative_path,dir+"/move.pdf");
 const c=await f.resume();assert.equal(c.scope?.state,"READY");assert.equal(c.scope?.unlinkedXml,0);assert.equal(c.scope?.pendingFolders,0);
 await assert.rejects(repairScopeIndexStep(f.db,"tenant",f.source,request),/NOT_READY/);assert.equal(f.count("file_hub_assets"),3);assert.equal(f.count("file_hub_relations"),1);assert.equal(f.count("accounting_documents"),1);assert.equal(f.sql.prepare("SELECT last_error FROM file_hub_connections").get()?.last_error,"CLOUD_PATH_IDENTITY_CONFLICT");
 }finally{f.sql.close()}});
test("same provider identity indexed outside authorized root is never imported or moved",async()=>{const f=repairFixture();try{
 f.add("p1","DESEN/Giden Desenler/untouched.pdf","application/pdf","PDF");
 await assert.rejects(approve(f,{proofId:f.proof.id,expectedMissingPdf:1,expectedPathDiff:1}),/EXISTING_CONFLICT/);
 assert.equal(f.count("file_hub_assets"),3);assert.equal(f.sql.prepare("SELECT relative_path FROM file_hub_locations WHERE id='lp1'").get()?.relative_path,"DESEN/Giden Desenler/untouched.pdf");assert.equal(f.count("file_hub_relations"),1);
 }finally{f.sql.close()}});
test("new mismatch cannot expand an already approved plan",async()=>{const f=repairFixture();try{
 const request={proofId:f.proof.id,expectedMissingPdf:1,expectedPathDiff:1};await approve(f,request);await f.resume();
 // Simulate an unrelated index regression while the approved repair is running.
 f.sql.exec("UPDATE file_hub_locations SET relative_path='MUHASEBE/e-Belgeler/Gelen e-Fatura/unapproved.xml' WHERE id='lx1'");
 await assert.rejects(f.resume(),/PLAN_CHANGED/);
 assert.equal(f.sql.prepare("SELECT relative_path FROM file_hub_locations WHERE id='lp2'").get()?.relative_path,dir+"/old.pdf");
 }finally{f.sql.close()}});

test("native resume requires owner-approved plan and the live leader fence",async()=>{const f=repairFixture();try{await assert.rejects(f.resume(),/CONFIRM_REQUIRED/);await approve(f,{proofId:f.proof.id,expectedMissingPdf:1,expectedPathDiff:1});f.sql.exec("DELETE FROM json_store WHERE scope='ISNET_OFFICE_LEASE_V1'");await assert.rejects(f.resume(),/REPAIR_RACE/);assert.equal(f.count("file_hub_assets"),2);assert.equal(f.count("file_hub_relations"),1)}finally{f.sql.close()}});

test("changed snapshot stops approved plan before any index write and records review",async()=>{const f=repairFixture();try{
 await approve(f,{proofId:f.proof.id,expectedMissingPdf:1,expectedPathDiff:1});
 f.source.changes=async()=>({changes:[{fileId:"p1",removed:true}],newStartPageToken:"next"});
 await assert.rejects(f.resume(),/DRIVE_SCOPE_CHANGED/);assert.equal(f.count("file_hub_assets"),2);
 const row=f.sql.prepare("SELECT data FROM json_store WHERE scope='ISNET_EBELGE_ROOT_PROOF_V1'").get();
 assert.equal(JSON.parse(String(row?.data)).repair.state,"REVIEW_REQUIRED");
 }finally{f.sql.close()}});
test("transient snapshot error backs off and resumes from durable index",async()=>{const f=repairFixture();try{
 await approve(f,{proofId:f.proof.id,expectedMissingPdf:1,expectedPathDiff:1});
 const original=f.source.changes;f.source.changes=async()=>{throw Object.assign(Error("temporary"),{status:503})};
 const first=await f.resume();assert.equal(first.scope?.repair?.state,"ACTIVE");assert.equal(first.scope?.repair?.retry?.attempts,1);assert.equal(f.count("file_hub_assets"),2);assert.equal((await f.resume()).repaired,0);
 f.sql.exec("UPDATE json_store SET data=json_set(data,'$.repair.retry.nextAt',0) WHERE scope='ISNET_EBELGE_ROOT_PROOF_V1'");
 f.source.changes=original;assert.equal((await f.resume()).repaired,1);assert.equal(f.count("file_hub_assets"),3);
 }finally{f.sql.close()}});
test("retry budget exhausted moves to review, never writes an index",async()=>{const f=repairFixture();try{
 await approve(f,{proofId:f.proof.id,expectedMissingPdf:1,expectedPathDiff:1});
 f.source.changes=async()=>{throw Object.assign(Error("temporary"),{status:503})};
 for(let i=0;i<3;i++){assert.equal((await f.resume()).scope?.repair?.state,"ACTIVE");f.sql.exec("UPDATE json_store SET data=json_set(data,'$.repair.retry.nextAt',0) WHERE scope='ISNET_EBELGE_ROOT_PROOF_V1'")}
 await assert.rejects(f.resume(),/DRIVE_SCOPE_HTTP_RETRY/);assert.equal(f.count("file_hub_assets"),2);
 }finally{f.sql.close()}});

test("strict original bytes and revision: mismatch stops before index writes",async()=>{const f=repairFixture();try{
 await approve(f,{proofId:f.proof.id,expectedMissingPdf:1,expectedPathDiff:1});
 f.source.bytes=async()=>new Uint8Array(100).fill(1).buffer;
 await assert.rejects(f.resume(),/CONTENT_MISMATCH/);assert.equal(f.count("file_hub_assets"),2);
 }finally{f.sql.close()}});
test("more than 100 candidates authorize only a bounded group",async()=>{const f=repairFixture();try{
 for(let i=0;i<105;i++)f.proof.nodes.push(["extra"+i,dir+"/extra"+i+".pdf","application/pdf"]);
 f.sql.prepare("UPDATE json_store SET data=? WHERE scope='ISNET_EBELGE_ROOT_PROOF_V1'").run(JSON.stringify(f.proof));
 const result=await approve(f,{proofId:f.proof.id,expectedMissingPdf:106,expectedPathDiff:1});
 assert.equal(result.remaining,100);assert.equal(f.count("file_hub_assets"),2);
 const row=f.sql.prepare("SELECT data FROM json_store WHERE scope='ISNET_EBELGE_ROOT_PROOF_V1'").get();
 assert.equal(JSON.parse(String(row?.data)).repair.items.length,100);
 }finally{f.sql.close()}});
test("unlinked XML path difference is never a repair candidate",()=>{const v=classifyScopeIndex(p,[baseRows[0]!,row("x1",dir+"/unknown.xml","XML",0)]);assert.equal(v.diff.unlinkedXml,1);assert.ok(!v.candidates.some(x=>x.node[0]==="x1"))});

test("receipt failure rolls back new index atomically",async()=>{const f=repairFixture();try{
 await approve(f,{proofId:f.proof.id,expectedMissingPdf:1,expectedPathDiff:1});
 f.sql.exec("CREATE TRIGGER reject_receipt BEFORE INSERT ON json_store WHEN NEW.scope='ISNET_SCOPE_REPAIR_RECEIPT_V1' BEGIN SELECT RAISE(ABORT,'receipt failed'); END");
 await assert.rejects(f.resume(),/REPAIR_RACE/);assert.equal(f.count("file_hub_assets"),2);assert.equal(f.count("file_hub_locations"),2);
 }finally{f.sql.close()}});

test("verified preview is read-only, exact and mandatory; stale provider revision invalidates approval",async()=>{const f=repairFixture();try{
 const request={proofId:f.proof.id,expectedMissingPdf:1,expectedPathDiff:1};
 await assert.rejects(repairScopeIndexStep(f.db,"tenant",f.source,request),/CONFIRM_REQUIRED/);
 const before=f.sql.prepare("SELECT data FROM json_store WHERE scope='ISNET_EBELGE_ROOT_PROOF_V1'").get()?.data;
 const result=await repairScopeIndexStep(f.db,"tenant",f.source,{...request,previewOnly:true,previewLimit:1});
 assert.equal(result.preview?.items.length,1);assert.equal(result.preview?.items[0]?.sha256,hash);assert.equal(result.preview?.items[0]?.revision,"rev1");
 assert.equal(f.count("file_hub_assets"),2);assert.equal(f.sql.prepare("SELECT data FROM json_store WHERE scope='ISNET_EBELGE_ROOT_PROOF_V1'").get()?.data,before);
 const original=f.source.file;f.source.file=async(id)=>({...await original(id),headRevisionId:"rev2"});
 await assert.rejects(repairScopeIndexStep(f.db,"tenant",f.source,{...request,previewLimit:1,previewDigest:result.preview!.digest}),/PREVIEW_CHANGED/);
 assert.equal(f.count("file_hub_assets"),2);
 }finally{f.sql.close()}});
test("approved fingerprint fences the leader slice even when provider metadata changes after approval",async()=>{const f=repairFixture();try{
 await approve(f,{proofId:f.proof.id,expectedMissingPdf:1,expectedPathDiff:1},1);
 const original=f.source.file;f.source.file=async(id)=>({...await original(id),headRevisionId:"rev2"});
 await assert.rejects(f.resume(),/PREVIEW_CHANGED/);assert.equal(f.count("file_hub_assets"),2);
 }finally{f.sql.close()}});

async function finishedRepair(f:ReturnType<typeof repairFixture>){
 await approve(f,{proofId:f.proof.id,expectedMissingPdf:1,expectedPathDiff:1});
 assert.equal((await f.resume()).repaired,1);
 assert.equal((await f.resume()).repaired,1);
 assert.equal((await f.resume()).scope?.state,"READY");
 return listScopeRepairReceipts(f.db,"tenant");
}
test("operator undo of completed group restores exact prior location and removes only unreferenced new PDF index; retry is idempotent",async()=>{const f=repairFixture();try{
 const initial=f.sql.prepare("SELECT * FROM file_hub_locations WHERE id='lp2'").get();
 const receipts=await finishedRepair(f);
 assert.equal(receipts.length,2);assert.ok(receipts.every(r=>r.canUndo));
 const path=receipts.find(r=>r.kind==="PATH_ONLY")!,pdf=receipts.find(r=>r.kind==="PDF_INDEX")!;
 await assert.rejects(undoScopeIndexRepair(f.db,"wrong","operator",f.source,path.receiptId),/UNDO_NOT_FOUND/);
 assert.equal((await undoScopeIndexRepair(f.db,"tenant","operator",f.source,path.receiptId)).state,"UNDONE");
 assert.deepEqual(f.sql.prepare("SELECT * FROM file_hub_locations WHERE id='lp2'").get(),initial);
 assert.equal((await undoScopeIndexRepair(f.db,"tenant","operator",f.source,path.receiptId)).state,"UNDONE");
 assert.equal((await undoScopeIndexRepair(f.db,"tenant","operator",f.source,pdf.receiptId)).state,"UNDONE");
 assert.equal((await undoScopeIndexRepair(f.db,"tenant","operator",f.source,pdf.receiptId)).state,"UNDONE");
 assert.equal(f.count("file_hub_assets"),2);assert.equal(f.count("file_hub_locations"),2);
 assert.equal(f.count("accounting_documents"),1);assert.equal(f.count("file_hub_relations"),1);
 assert.equal((await listScopeRepairReceipts(f.db,"tenant")).filter(r=>r.state==="UNDONE").length,2);
 assert.equal(JSON.parse(String(f.sql.prepare("SELECT data FROM json_store WHERE scope='ISNET_EBELGE_ROOT_PROOF_V1'").get()?.data)).state,"REVIEW_REQUIRED");
 }finally{f.sql.close()}});
test("undo refuses an active repair, an ERP-referenced new PDF and a later edited index",async()=>{const f=repairFixture();try{
 await approve(f,{proofId:f.proof.id,expectedMissingPdf:1,expectedPathDiff:1});
 await f.resume();const first=(await listScopeRepairReceipts(f.db,"tenant"))[0]!;
 await assert.rejects(undoScopeIndexRepair(f.db,"tenant","operator",f.source,first.receiptId),/UNDO_NOT_ALLOWED/);
 await f.resume();await f.resume();
 const receipts=await listScopeRepairReceipts(f.db,"tenant"),path=receipts.find(r=>r.kind==="PATH_ONLY")!,pdf=receipts.find(r=>r.kind==="PDF_INDEX")!;
 f.sql.exec("UPDATE accounting_documents SET pdf_file_asset_id=(SELECT file_asset_id FROM file_hub_locations WHERE provider_file_id='p1')");
 await assert.rejects(undoScopeIndexRepair(f.db,"tenant","operator",f.source,pdf.receiptId),/UNDO_EVIDENCE_CHANGED/);
 f.sql.exec("UPDATE file_hub_locations SET updated_at='later' WHERE id='lp2'");
 await assert.rejects(undoScopeIndexRepair(f.db,"tenant","operator",f.source,path.receiptId),/UNDO_EVIDENCE_CHANGED/);
 assert.equal(f.count("file_hub_assets"),3);assert.ok((await listScopeRepairReceipts(f.db,"tenant")).every(r=>r.state==="APPLIED"));
 }finally{f.sql.close()}});
test("undo is atomic if receipt write is rejected and preserves ERP and both index rows",async()=>{const f=repairFixture();try{
 const receipts=await finishedRepair(f),pdf=receipts.find(r=>r.kind==="PDF_INDEX")!;
 f.sql.exec("CREATE TRIGGER reject_undo BEFORE UPDATE ON json_store WHEN OLD.scope='ISNET_SCOPE_REPAIR_RECEIPT_V1' BEGIN SELECT RAISE(ABORT,'undo receipt failed'); END");
 await assert.rejects(undoScopeIndexRepair(f.db,"tenant","operator",f.source,pdf.receiptId),/UNDO_EVIDENCE_CHANGED/);
 assert.equal(f.count("file_hub_assets"),3);assert.equal(f.count("file_hub_locations"),3);assert.equal(f.count("accounting_documents"),1);
 assert.equal(JSON.parse(String(f.sql.prepare("SELECT data FROM json_store WHERE scope='ISNET_EBELGE_ROOT_PROOF_V1'").get()?.data)).state,"READY");
 }finally{f.sql.close()}});

test("group approval only includes selected verified IDs; excluded candidate never written; changed selection cannot replace active approval",async()=>{const f=repairFixture();try{
 const req={proofId:f.proof.id,expectedMissingPdf:1,expectedPathDiff:1,previewLimit:2};
 const preview=(await repairScopeIndexStep(f.db,"tenant",f.source,{...req,previewOnly:true})).preview!;
 assert.equal(preview.items.length,2);
 const confirm={...req,previewDigest:preview.digest};
 for(const approvedIds of [[],["outside"],["p1","p1"]])await assert.rejects(repairScopeIndexStep(f.db,"tenant",f.source,{...confirm,approvedIds}),/CONFIRM_REQUIRED/);
 const approvedIds=["p2"];
 const result=await repairScopeIndexStep(f.db,"tenant",f.source,{...confirm,approvedIds});
 assert.equal(result.remaining,1);
 await assert.rejects(repairScopeIndexStep(f.db,"tenant",f.source,{...confirm,approvedIds:["p1"]}),/CONFIRM_REQUIRED/);
 assert.equal((await repairScopeIndexStep(f.db,"tenant",f.source,{...confirm,approvedIds})).remaining,1);
 assert.equal((await f.resume()).repaired,1);
 const complete=await f.resume();assert.equal(complete.scope?.diff?.missingPdf,1);
 const groups=await listScopeRepairGroups(f.db,"tenant");assert.equal(groups.length,1);assert.equal(groups[0]?.total,1);
 const receipts=await listScopeRepairReceipts(f.db,"tenant",groups[0]!.repairId);
 assert.equal(receipts[0]?.providerFileId,"p2");assert.equal(f.count("file_hub_assets"),2);
 assert.equal((await listScopeRepairGroups(f.db,"other")).length,0);
 }finally{f.sql.close()}});
test("candidate disappearing without an applied receipt cannot complete an approved group",async()=>{const f=repairFixture();try{
 const req={proofId:f.proof.id,expectedMissingPdf:1,expectedPathDiff:1,previewLimit:2};
 const preview=(await repairScopeIndexStep(f.db,"tenant",f.source,{...req,previewOnly:true})).preview!;
 await repairScopeIndexStep(f.db,"tenant",f.source,{...req,previewDigest:preview.digest,approvedIds:["p2"]});
 f.sql.exec("UPDATE file_hub_locations SET relative_path='MUHASEBE/e-Belgeler/Gelen e-Fatura/move.pdf' WHERE id='lp2'");
 await assert.rejects(f.resume(),/PLAN_CHANGED/);
 assert.equal((await listScopeRepairGroups(f.db,"tenant")).length,0);
 }finally{f.sql.close()}});
