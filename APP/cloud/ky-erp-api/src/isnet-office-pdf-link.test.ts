import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {linkVerifiedOfficePdf,type VerifiedOfficePdf} from "./isnet-office-pdf-link.ts";
import {verifyPreservedOfficePdf,verifiedOfficePdfRecovery} from "./isnet-archive-pdf-readback.ts";
import {createHash} from "node:crypto";
import {officeLeaseKey,OFFICE_LEASE_SCOPE,type OfficeFence} from "./isnet-office-coordinator.ts";
const now=Date.now(),tenant="qa",lease={tenant,deviceId:"qa-device",instanceId:"11111111-1111-4111-8111-111111111111",fence:"22222222-2222-4222-8222-222222222222",expiresAt:now+60000} as OfficeFence;
const v:VerifiedOfficePdf={tenant,jobKey:"job",scope:"scope",claimRaw:'{"claim":"qa"}',ettn:"33333333-3333-4333-8333-333333333333",documentId:"doc",direction:"OUTGOING",kind:"FATURA",connectionId:"drive",xmlAssetId:"xml",xmlProviderId:"drive-xml",xmlPath:"archive/a.xml",pdfAssetId:"pdf",pdfProviderId:"drive-pdf",pdfPath:"archive/a.pdf"};
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec(`CREATE TABLE accounting_documents(id TEXT PRIMARY KEY,main_company_slug TEXT,deleted_at TEXT,uuid TEXT,direction TEXT,document_type TEXT,xml_file_asset_id TEXT,pdf_file_asset_id TEXT,file_asset_id TEXT,updated_at TEXT);
 CREATE TABLE file_hub_assets(id TEXT PRIMARY KEY,main_company_slug TEXT,status TEXT,extension TEXT,mime_type TEXT,metadata TEXT);
 CREATE TABLE file_hub_locations(main_company_slug TEXT,storage_connection_id TEXT,relative_path TEXT,file_asset_id TEXT,provider_file_id TEXT,is_available INTEGER);
 CREATE TABLE file_hub_relations(id TEXT PRIMARY KEY,main_company_slug TEXT,file_asset_id TEXT,entity_type TEXT,entity_id TEXT,relation_type TEXT,is_primary INTEGER,confidence INTEGER,source TEXT,metadata TEXT,created_at TEXT,updated_at TEXT,UNIQUE(main_company_slug,file_asset_id,entity_type,entity_id,relation_type));
 CREATE TABLE json_store(id TEXT,scope TEXT,main_company_slug TEXT,data TEXT);`);
 sql.prepare("INSERT INTO accounting_documents VALUES(?,?,NULL,?,?,?,'xml',NULL,'xml','old')").run(v.documentId,tenant,v.ettn,v.direction,v.kind);
 sql.exec(`INSERT INTO file_hub_assets VALUES('xml','qa','AVAILABLE','XML','application/xml','{}'),('pdf','qa','AVAILABLE','PDF','application/pdf','{}');
 INSERT INTO file_hub_locations VALUES('qa','drive','archive/a.xml','xml','drive-xml',1),('qa','drive','archive/a.pdf','pdf','drive-pdf',1);
 INSERT INTO file_hub_relations VALUES('rel-xml','qa','xml','DOCUMENT','doc','XML',1,1,'E_BELGE','{}','old','old');`);
 sql.prepare("INSERT INTO json_store VALUES(?,?,?,?)").run(v.jobKey,v.scope,tenant,v.claimRaw);
 sql.prepare("INSERT INTO json_store VALUES(?,?,?,?)").run(officeLeaseKey(tenant),OFFICE_LEASE_SCOPE,tenant,JSON.stringify(lease));
 type St={q:string;args:(string|number)[]};
 const db={prepare(q:string){return{bind(...args:(string|number)[]){return {q,args}}}},async batch(st:St[]){sql.exec("BEGIN");try{const result=st.map(({q,args})=>{const p=sql.prepare(q);return {success:true,results:q.includes("SELECT COUNT(*) n FROM candidate")?p.all(...args):(p.run(...args),[])}});sql.exec("COMMIT");return result}catch(e){sql.exec("ROLLBACK");throw e}}} as unknown as Cloudflare.Env["DB"];
 const snapshot=()=>({...sql.prepare("SELECT (SELECT COUNT(*) FROM accounting_documents) documents,(SELECT COUNT(*) FROM file_hub_assets WHERE extension='XML') xml,(SELECT COUNT(*) FROM file_hub_assets WHERE extension='PDF') pdf,(SELECT COUNT(*) FROM file_hub_relations WHERE relation_type='PDF') links,(SELECT pdf_file_asset_id FROM accounting_documents WHERE id='doc') pointer,(SELECT xml_file_asset_id FROM accounting_documents WHERE id='doc') original").get()});
 return {sql,db,snapshot};
}
test("same indexed PDF is attached exactly once; repeat preserves XML and document",async()=>{const f=fixture();try{await linkVerifiedOfficePdf(f.db,lease,v,now);await linkVerifiedOfficePdf(f.db,lease,v,now+1);assert.deepEqual(f.snapshot(),{documents:1,xml:1,pdf:1,links:1,pointer:"pdf",original:"xml"});assert.equal(f.sql.prepare("SELECT json_extract(metadata,'$.accountingImportState') state FROM file_hub_assets WHERE id='pdf'").get()?.state,"ATTACHED")}finally{f.sql.close()}});
for(const [name,mutate] of [
 ["changed claim","UPDATE json_store SET data='{}' WHERE id='job'"],
 ["foreign tenant location","UPDATE file_hub_locations SET main_company_slug='other' WHERE file_asset_id='pdf'"],
 ["wrong provider id","UPDATE file_hub_locations SET provider_file_id='different' WHERE file_asset_id='pdf'"],
 ["duplicate path","INSERT INTO file_hub_locations VALUES('qa','drive','archive/A.pdf','pdf','drive-pdf',1)"],
 ["different PDF pointer","UPDATE accounting_documents SET pdf_file_asset_id='different' WHERE id='doc'"],
 ["duplicate ETTN","INSERT INTO accounting_documents SELECT 'copy',main_company_slug,deleted_at,uuid,direction,document_type,xml_file_asset_id,NULL,file_asset_id,updated_at FROM accounting_documents WHERE id='doc'"],
 ["changed XML","UPDATE accounting_documents SET xml_file_asset_id='wrong' WHERE id='doc'"],
 ["foreign PDF relation","INSERT INTO file_hub_relations VALUES('foreign','qa','pdf','DOCUMENT','other','PDF',1,1,'E_BELGE','{}','old','old')"],
 ["invalid PDF mime","UPDATE file_hub_assets SET mime_type='text/html' WHERE id='pdf'"]
] as const)test("rejects "+name+" without writes",async()=>{const f=fixture();try{f.sql.exec(mutate);const before=f.snapshot();await assert.rejects(linkVerifiedOfficePdf(f.db,lease,v,now),/PDF_ERP_LINK_PENDING/);assert.deepEqual(f.snapshot(),before)}finally{f.sql.close()}});
test("atomic batch rolls back inserted relation if pointer fails",async()=>{const f=fixture();try{f.sql.exec("CREATE TRIGGER fail_pointer BEFORE UPDATE OF pdf_file_asset_id ON accounting_documents BEGIN SELECT RAISE(ABORT,'fixture failure'); END");const before=f.snapshot();await assert.rejects(linkVerifiedOfficePdf(f.db,lease,v,now),/fixture failure/);assert.deepEqual(f.snapshot(),before)}finally{f.sql.close()}});

test("existing correct PDF relation plus same-size regenerated source: full proof and repeat are idempotent; changed file stays locked",async()=>{
 const f=fixture();try{
  await linkVerifiedOfficePdf(f.db,lease,v,now);
  const original=new TextEncoder().encode("%PDF-1.4\noriginal file\n%%EOF\n").buffer,other=new TextEncoder().encode("%PDF-1.4\nchanged! file\n%%EOF\n").buffer;
  assert.equal(original.byteLength,other.byteLength);
  const hash=(a:ArrayBuffer,alg:string)=>createHash(alg).update(new Uint8Array(a)).digest("hex");
  const time=new Date(now-1000).toISOString(),indexed=new Date(now).toISOString();
  const drive={id:v.pdfProviderId,size:String(original.byteLength),mimeType:"application/pdf",sha256Checksum:hash(original,"sha256"),md5Checksum:hash(original,"md5"),headRevisionId:"rev1",createdTime:time,modifiedTime:time};
  const index={asset_id:v.pdfAssetId,provider_file_id:v.pdfProviderId,logical_key:"GOOGLE_DRIVE:"+v.connectionId+":"+v.pdfProviderId,status:"AVAILABLE",extension:"PDF",mime_type:"application/pdf",size_bytes:original.byteLength,created_at:indexed,updated_at:indexed,location_created_at:indexed,provider_modified_at:time,checksum:drive.md5Checksum,provider_sha256:null};
  const input={drive,sourceBytes:other,connectionId:v.connectionId,assetId:v.pdfAssetId,providerId:v.pdfProviderId,loadIndex:async()=>[index],listRevisions:async()=>({revisions:[{id:"rev1",mimeType:"application/pdf",modifiedTime:time,md5Checksum:drive.md5Checksum,size:drive.size}]}),readBytes:async()=>original,recheck:async()=>drive};
  const before=f.snapshot();
  for(let k=0;k<2;k++){const proof=await verifyPreservedOfficePdf(input);assert.equal(proof.size,"MATCH");assert.equal(proof.sha256,"MISMATCH");assert.equal(proof.proof,"PRESERVED_REVISION");await linkVerifiedOfficePdf(f.db,lease,v,now+k+1);const after=f.snapshot();assert.deepEqual(after,before);assert.equal(verifiedOfficePdfRecovery(after.original==="xml",v.pdfAssetId,String(after.pointer),Number(after.links)).state,"VERIFIED")}
  let unlocked=false;
  await assert.rejects(async()=>{await verifyPreservedOfficePdf({...input,readBytes:async()=>other});await linkVerifiedOfficePdf(f.db,lease,v,now+3);unlocked=true},/PDF_PRESERVED_SHA256_MISMATCH/);
  assert.equal(unlocked,false);assert.deepEqual(f.snapshot(),before);
 }finally{f.sql.close()}
});
