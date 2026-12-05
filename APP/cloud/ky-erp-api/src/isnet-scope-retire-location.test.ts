import assert from "node:assert/strict";
import test from "node:test";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {classifyScopeIndex,GOOGLE_FOLDER,SCOPE_PROOF,type ScopeProof} from "./isnet-archive-scope.ts";
import {previewScopeLocationRetirement,retireScopeLocation} from "./isnet-scope-retire-location.ts";
import type {RepairSource} from "./isnet-scope-index-repair.ts";

const root="MUHASEBE/e-Belgeler",tenant="synthetic",date="2026-10-01T00:00:00Z",proofId="11111111-1111-4111-8111-111111111111";
const oldFolder=root+"/out/old",newFolder=root+"/out/new",oldPath=oldFolder+"/fixture.pdf",newPath=newFolder+"/fixture.pdf";
const bytes=new TextEncoder().encode("%PDF-1.7 only a synthetic testing fixture").buffer;
const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
const migrations=["0030_file_hub_multistorage.sql","0033_file_hub_primary_location_failover.sql","0034_accounting_document_core.sql","0035_accounting_intelligence_profiles.sql","0036_accounting_document_archive_queue.sql","0044_file_hub_cloud_oauth.sql","0050_mail_communication_core.sql","0052_compliance_audit_center.sql","0058_compliance_shared_evidence.sql","0059_compliance_final_operations.sql"];
const wanted=new Set(["file_hub_connections","file_hub_bindings","file_hub_assets","file_hub_locations","file_hub_relations","file_hub_events","file_hub_oauth_accounts","file_hub_cloud_connection_accounts","accounting_documents","accounting_ledger_entries","accounting_bank_import_batches","accounting_document_archive_jobs","mail_attachments","compliance_documents","compliance_document_versions","compliance_findings","compliance_requirement_applicability","compliance_finding_evidence"]);
function fixture(){
 const sql=new DatabaseSync(":memory:");
 for(const migration of migrations){
  const ddl=readFileSync(new URL("../migrations/"+migration,import.meta.url),"utf8");
  if(migration.startsWith("0033")){sql.exec(ddl);continue;}
  for(const [,table,statement] of ddl.matchAll(/(CREATE TABLE IF NOT EXISTS (?:\w+) \([\s\S]*?\n\);)/g).map(m=>[m[0],m[0].match(/EXISTS (\w+)/)![1],m[1]]))if(wanted.has(table))sql.exec(statement!);
 }
 sql.exec("CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,data TEXT,updated_at TEXT)");
 const run=(q:string,...a:any[])=>sql.prepare(q).run(...a);
 run("INSERT INTO file_hub_connections(id,main_company_slug,provider_type,name,remote_root_id,sync_mode,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)","con",tenant,"GOOGLE_DRIVE","test","remote","CLOUD_API",date,date);
 run("INSERT INTO file_hub_oauth_accounts(id,main_company_slug,provider_type,access_token_cipher,created_at,updated_at) VALUES(?,?,?,?,?,?)","acct",tenant,"GOOGLE_DRIVE","synthetic-no-credential",date,date);
 run("INSERT INTO file_hub_cloud_connection_accounts(connection_id,main_company_slug,oauth_account_id,created_at,updated_at) VALUES(?,?,?,?,?)","con",tenant,"acct",date,date);
 run("INSERT INTO file_hub_bindings(id,main_company_slug,module_code,purpose_code,storage_connection_id,root_path,read_enabled,write_enabled,sync_enabled,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)","b",tenant,"E_BELGE","E_DOCUMENT","con",root,1,1,1,date,date);
 for(const [id,path] of [["old",oldPath],["new",newPath]] as const){
  run("INSERT INTO file_hub_assets(id,main_company_slug,file_name,extension,mime_type,size_bytes,first_seen_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",id,tenant,"fixture.pdf","PDF","application/pdf",bytes.byteLength,date,date,date,date);
  run("INSERT INTO file_hub_locations(id,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,location_role,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)","loc-"+id,tenant,id,"con","provider-"+id,path,"PRIMARY",date,date,date);
 }
 run("INSERT INTO accounting_documents(id,main_company_slug,pdf_file_asset_id,created_at,updated_at) VALUES(?,?,?,?,?)","doc",tenant,"new",date,date);
 run("INSERT INTO file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)","link",tenant,"new","DOCUMENT","doc","PDF",date,date);
 const p:ScopeProof={id:proofId,checkpoint:"22222222-2222-4222-8222-222222222222",config:{root,connectionId:"con",remoteRootId:"remote",accountId:"acct",baseId:"base",driveId:"drive"},state:"REVIEW_REQUIRED",error:"DRIVE_SCOPE_INDEX_MISMATCH",startedAt:1000,queue:[],nodes:[["out",root+"/out",GOOGLE_FOLDER],["old-folder",oldFolder,GOOGLE_FOLDER],["new-folder",newFolder,GOOGLE_FOLDER],["provider-new",newPath,"application/pdf"]],chain:[{id:"root",name:"e-Belgeler",parentId:"base"}],pages:1,changeToken:"cursor"};
 const rows=sql.prepare("SELECT l.relative_path,l.provider_file_id,l.file_asset_id,l.is_available,a.id asset_id,a.status,a.extension FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id").all();
 p.diff=classifyScopeIndex(p,rows).diff;
 run("INSERT INTO json_store VALUES(?,?,?,?,?)",SCOPE_PROOF+":"+tenant,SCOPE_PROOF,tenant,JSON.stringify(p),date);
 let now=2000,trash=true,revision="new-original";
 const source=async():Promise<RepairSource>=>({config:p.config,file:async(id)=>({id,name:"fixture.pdf",mimeType:"application/pdf",parents:[id==="provider-old"?"old-folder":"new-folder"],trashed:id==="provider-old"&&trash,size:bytes.byteLength,sha256Checksum:hash,modifiedTime:date,headRevisionId:id==="provider-old"?"old-original":revision}),bytes:async()=>bytes,resolve:async()=>{throw Error("unexpected provider listing");},children:async()=>{throw Error("unexpected provider listing");},changes:async()=>({changes:[],newStartPageToken:"next"})});
 const db={prepare(q:string){return{bind(...a:any[]){return{first:async()=>sql.prepare(q).get(...a)??null,all:async()=>({results:sql.prepare(q).all(...a)}),exec:()=>({meta:{changes:sql.prepare(q).run(...a).changes}})};}};},async batch(statements:{exec:()=>unknown}[]){sql.exec("BEGIN");try{const out=statements.map(s=>s.exec());sql.exec("COMMIT");return out;}catch(e){sql.exec("ROLLBACK");throw e;}}} as unknown as Cloudflare.Env["DB"];
 const opts={db,tenant,actor:"owner",proofId,source,clock:()=>now};
 function rowsSnapshot(){return sql.prepare("SELECT id,is_available,location_role,updated_at FROM file_hub_locations ORDER BY id").all().map(r=>({...r}));}
 const events=()=>sql.prepare("SELECT event_type,actor_id,details FROM file_hub_events").all();
 return {sql,opts,run,rowsSnapshot,events,notTrashed:()=>{trash=false;},changedCandidate:()=>{revision="changed";},expire:()=>{now+=121000;}};
}
test("owner challenge is read-only; apply retires only the old location and stores one audited receipt",async()=>{
 const f=fixture();const before=f.rowsSnapshot();const challenge=await previewScopeLocationRetirement(f.opts);
 assert.ok(challenge);assert.deepEqual(f.rowsSnapshot(),before);assert.equal(f.events().length,0);
 assert.doesNotMatch(JSON.stringify(challenge),/provider-old|loc-old|fixture.pdf/);
 await assert.rejects(retireScopeLocation({...f.opts,actor:"other"},challenge),/ISNET_RETIRE_EVIDENCE_CHANGED/);
 assert.deepEqual(f.rowsSnapshot(),before);
 assert.deepEqual(await retireScopeLocation(f.opts,challenge),{state:"RETIRED",requiresNewScan:true});
 const out=f.rowsSnapshot();assert.deepEqual(out[0],before[0]);assert.equal(out[1]!.is_available,0);assert.equal(out[1]!.location_role,"PRIMARY");
 assert.equal(f.events().length,1);assert.equal(f.events()[0]!.event_type,"ISNET_STALE_LOCATION_RETIRED");assert.equal(f.events()[0]!.actor_id,"owner");
 assert.equal(f.sql.prepare("SELECT pdf_file_asset_id FROM accounting_documents WHERE id='doc'").get()!.pdf_file_asset_id,"new");
 await assert.rejects(retireScopeLocation(f.opts,challenge),/STALE|EVIDENCE_CHANGED/);assert.equal(f.events().length,1);f.sql.close();
});
test("restore, expiry, changed revision, trigger failover, old reference or stale scope block the transaction",async()=>{
 for(const mutate of [
  (f:ReturnType<typeof fixture>)=>f.notTrashed(),
  (f:ReturnType<typeof fixture>)=>f.expire(),
  (f:ReturnType<typeof fixture>)=>f.changedCandidate(),
  (f:ReturnType<typeof fixture>)=>f.run("INSERT INTO file_hub_locations(id,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)","mirror",tenant,"old","con","another-provider",root+"/mirror.pdf",date,date,date),
  (f:ReturnType<typeof fixture>)=>f.run("UPDATE accounting_documents SET xml_file_asset_id='old' WHERE id='doc'"),
  (f:ReturnType<typeof fixture>)=>f.run("UPDATE json_store SET data=json_set(data,'$.checkpoint','33333333-3333-4333-8333-333333333333')"),
 ]){
  const f=fixture(),preview=await previewScopeLocationRetirement(f.opts);assert.ok(preview);mutate(f);const before=f.rowsSnapshot();
  await assert.rejects(retireScopeLocation(f.opts,preview),/STALE|EVIDENCE_CHANGED|CONFIRMATION_REQUIRED/);assert.deepEqual(f.rowsSnapshot(),before);assert.equal(f.events().length,0);f.sql.close();
 }
});
test("audit failure aborts native transaction before any persistent business change",async()=>{
 const f=fixture(),v=await previewScopeLocationRetirement(f.opts);assert.ok(v);const before=f.rowsSnapshot();
 f.sql.exec("CREATE TRIGGER force_audit_failure BEFORE INSERT ON file_hub_events BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END");
 await assert.rejects(retireScopeLocation(f.opts,v),/synthetic audit failure/);assert.deepEqual(f.rowsSnapshot(),before);assert.equal(f.events().length,0);f.sql.close();
});
test("route is same-tenant owner + update authorized, confirm-only, absent from automatic workflow",()=>{
 const routes=readFileSync(new URL("./isnet-office-routes.ts",import.meta.url),"utf8");
 const start=routes.indexOf('if(body?.action==="RETIRE_STALE_PDF_LOCATION")');
 const branch=routes.slice(start,routes.indexOf("const clientRequestId",start));
 assert.match(branch,/canReadScopeConflictDetails\(user,tenant\).*accountingAccess\(user,"PUT",c.req.path\)/);
 assert.match(branch,/body\.nonce.*body\.digest.*body\.expiresAt/);
 assert.match(branch,/retireScopeLocation\(/);
 assert.doesNotMatch(routes.slice(0,routes.indexOf('app.get("/api/isnet/office/archive-job"')),/retireScopeLocation\(/);
});
