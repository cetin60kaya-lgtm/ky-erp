import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {proveExistingInvoiceBytes,reconcileExistingScopeXml} from "./isnet-scope-xml-link.ts";
import {SCOPE_PROOF,classifyScopeIndex,readScopeIndexRows,type ScopeProof} from "./isnet-archive-scope.ts";
import type {RepairSource} from "./isnet-scope-index-repair.ts";
const tenant="test-tenant", actor="owner", proofId="8f6bb7cb-b390-49c5-9e04-78398453458b", ettn="c69a3d5c-469b-4e49-8c4d-89368813c054";
const documentNo="TST2026000000001", date="2026-11-20", tenantTax="1234567890", partyTax="9876543210";
const root="MUHASEBE/e-Belgeler", folder=root+"/Gelen e-Fatura", path=folder+"/source.xml", stage="accounting-intake/"+tenant+"/staged/source.xml";
const scope={connectionId:"connection",accountId:"account",root,remoteRootId:"root",baseId:"base",driveId:""};
const xmlText=`<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2">
<cbc:ID>${documentNo}</cbc:ID><cbc:UUID>${ettn}</cbc:UUID><cbc:IssueDate>${date}</cbc:IssueDate><cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
<cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">${partyTax}</cbc:ID></cac:PartyIdentification></cac:Party></cac:AccountingSupplierParty>
<cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">${tenantTax}</cbc:ID></cac:PartyIdentification></cac:Party></cac:AccountingCustomerParty>
<cac:LegalMonetaryTotal><cbc:PayableAmount currencyID="TRY">100.25</cbc:PayableAmount></cac:LegalMonetaryTotal></Invoice>`;
const bytes=(s=xmlText)=>new TextEncoder().encode(s).buffer;
const hex=async(b:ArrayBuffer)=>Buffer.from(await crypto.subtle.digest("SHA-256",b)).toString("hex");
const expected={source:"INVOICE_IN" as const,ettn,documentNo,date,tenantTax,partyTax,currency:"TRY",amount:100.25};

async function fixture(hasRelation=true){
 const sql=new DatabaseSync(":memory:"), sha=await hex(bytes()), len=bytes().byteLength;
 sql.exec(`
  CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,updated_at TEXT,data TEXT);
  CREATE TABLE main_companies(slug TEXT,tax_number TEXT,is_active INTEGER);
  CREATE TABLE accounting_documents(id TEXT PRIMARY KEY,main_company_slug TEXT,updated_at TEXT,status TEXT,record_scope TEXT,direction TEXT,document_type TEXT,document_no TEXT,uuid TEXT,issue_date TEXT,currency TEXT,party_tax_no TEXT,payable_total REAL,xml_file_asset_id TEXT,raw_metadata TEXT,deleted_at TEXT,duplicate_of_id TEXT);
  CREATE TABLE file_hub_assets(id TEXT PRIMARY KEY,main_company_slug TEXT,updated_at TEXT,status TEXT,mime_type TEXT,size_bytes INTEGER,metadata TEXT,source_type TEXT,extension TEXT,preview_storage_key TEXT,file_name TEXT);
  CREATE TABLE file_hub_locations(id TEXT PRIMARY KEY,main_company_slug TEXT,file_asset_id TEXT,updated_at TEXT,relative_path TEXT,storage_connection_id TEXT,provider_file_id TEXT,is_available INTEGER);
  CREATE TABLE file_hub_relations(id TEXT PRIMARY KEY,main_company_slug TEXT,file_asset_id TEXT,entity_type TEXT,entity_id TEXT,relation_type TEXT,updated_at TEXT,is_primary INTEGER,confidence REAL,source TEXT,metadata TEXT,created_at TEXT,UNIQUE(main_company_slug,file_asset_id,entity_type,entity_id,relation_type));
  CREATE TABLE file_hub_connections(id TEXT,main_company_slug TEXT,is_active INTEGER,provider_type TEXT,sync_mode TEXT,remote_root_id TEXT);
  CREATE TABLE file_hub_cloud_connection_accounts(connection_id TEXT,main_company_slug TEXT,oauth_account_id TEXT);
  CREATE TABLE file_hub_bindings(main_company_slug TEXT,storage_connection_id TEXT,root_path TEXT,module_code TEXT,purpose_code TEXT,read_enabled INTEGER,write_enabled INTEGER,sync_enabled INTEGER);
 `);
 sql.prepare("INSERT INTO file_hub_connections VALUES(?,?,1,'GOOGLE_DRIVE','CLOUD_API','root')").run(scope.connectionId,tenant);
 sql.prepare("INSERT INTO file_hub_cloud_connection_accounts VALUES(?,?,?)").run(scope.connectionId,tenant,scope.accountId);
 sql.prepare("INSERT INTO file_hub_bindings VALUES(?,?,?,'E_BELGE','E_DOCUMENT',1,1,1)").run(tenant,scope.connectionId,root);
 sql.prepare("INSERT INTO main_companies VALUES(?,?,1)").run(tenant,tenantTax);
 sql.prepare("INSERT INTO file_hub_assets VALUES('asset',?,'v1','AVAILABLE','application/xml',?,?,'CLOUD_API','XML',NULL,'source.xml')").run(tenant,len,JSON.stringify({providerSha256:sha}));
 sql.prepare("INSERT INTO file_hub_assets VALUES('staged',?,'v2','AVAILABLE','application/xml',?,'{}','ACCOUNTING_STAGING','XML',?,'source.xml')").run(tenant,len,stage);
 sql.prepare("INSERT INTO file_hub_locations VALUES('location',?,'asset','v3',?,?, 'drive',1)").run(tenant,path,scope.connectionId);
 sql.prepare("INSERT INTO accounting_documents VALUES('doc',?,'v4','REVIEW_REQUIRED','OFFICIAL','INCOMING','GELEN_FATURA',?,?,?,?,?,100.25,'staged','{\"untouched\":true}',NULL,NULL)").run(tenant,documentNo,ettn,date,"TRY",partyTax);
 if(hasRelation)sql.prepare("INSERT INTO file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,updated_at) VALUES('relation',?,'asset','DOCUMENT','doc','XML','v5')").run(tenant);
 const p:ScopeProof={id:proofId,state:"REVIEW_REQUIRED",config:scope,startedAt:Date.now(),completedAt:Date.now(),queue:[],chain:[{id:"root-e",name:"e-Belgeler",parentId:"m"}],nodes:[["folder",folder,"application/vnd.google-apps.folder"],["drive",path,"application/xml"]],changeToken:"token",pages:1,error:"DRIVE_SCOPE_UNLINKED_XML",diff:{missingPdf:0,pathDiff:0,missingOther:0,conflicts:0,unlinkedXml:1}};
 sql.prepare("INSERT INTO json_store VALUES(?,?,?,?,?)").run(SCOPE_PROOF+":"+tenant,SCOPE_PROOF,tenant,"scope-version",JSON.stringify(p));
 const db={
  prepare(q:string){return {bind(...args:any[]){return {
   q,args,
   async first(){return sql.prepare(q).get(...args)??null},
   async all(){return {results:sql.prepare(q).all(...args)}}
  }}}},
  async batch(stmts: Array<{q:string;args:any[]}>){
   sql.exec("BEGIN IMMEDIATE");
   try{
    const values=stmts.map(st=>({meta:{changes:sql.prepare(st.q).run(...st.args).changes}}));sql.exec("COMMIT");return values;
   }catch(e){sql.exec("ROLLBACK");throw e;}
  }
 } as unknown as Cloudflare.Env["DB"];
 let changed=false, stageBytes=bytes(), r2Version="r2-v1";
 const source:RepairSource={config:scope,resolve:async()=>({chain:p.chain,token:"token"}),children:async()=>({files:[]}),changes:async()=>({changes:changed?[{fileId:"drive",removed:true}]:[],newStartPageToken:"next"}),file:async(id)=>({id,name:"source.xml",mimeType:"application/xml",parents:["folder"],size:len,sha256Checksum:sha,modifiedTime:"2026-11-28T12:00:00Z"}),bytes:async()=>bytes()};
 const r2={
  get:async(key:string)=>key===stage?{size:stageBytes.byteLength,version:r2Version,etag:"etag",arrayBuffer:async()=>stageBytes}:null,
  head:async()=>({version:r2Version,etag:"etag"})
 } as unknown as Cloudflare.Env["FILES"];
 const run=(confirmDigest?:string)=>reconcileExistingScopeXml(db,r2,tenant,actor,source,{proofId,confirmDigest});
 const snapshot=()=>sql.prepare("SELECT xml_file_asset_id,raw_metadata FROM accounting_documents WHERE id='doc'").get()!;
 const count=(tbl:string)=>Number(sql.prepare("SELECT COUNT(*) AS n FROM "+tbl).get()!.n);
 return {sql,db,p,run,source,snapshot,count,changeDrive:()=>{changed=true},replaceR2:()=>{r2Version="r2-v2"},stageDifferentBytes:()=>{stageBytes=bytes(xmlText.replace(">100.25<",">101.25<"))}};
}

test("strict byte, company, direction, currency and amount evidence",async()=>{
 const buf=bytes(),sha=await hex(buf);
 assert.equal((await proveExistingInvoiceBytes(buf,buf,sha,expected)).sha256,sha);
 await assert.rejects(proveExistingInvoiceBytes(buf,bytes(xmlText.replace("100.25","101.25")),sha,expected),/BYTES_MISMATCH/);
 for(const bad of [{partyTax:"2222222222"},{currency:"EUR"},{amount:101.25},{documentNo:"not-the-document"},{date:"2026-11-22"},{tenantTax:partyTax}])
  await assert.rejects(proveExistingInvoiceBytes(buf,buf,sha,{...expected,...bad}),/UBL_/);
});

test("dry-run writes nothing; existing XML relation reused and idempotent with true SQLite",async()=>{
 const v=await fixture();try {
  const before=v.snapshot(), preview=await v.run();
  assert.equal(preview.state,"VERIFIED");assert.deepEqual(v.snapshot(),before);
  assert.equal(v.count("file_hub_relations"),1);
  const linked=await v.run(preview.proofDigest);
  assert.equal(linked.state,"LINKED");assert.equal(linked.idempotent,false);
  assert.equal(v.snapshot().xml_file_asset_id,"asset");
  assert.equal(JSON.parse(String(v.snapshot().raw_metadata)).untouched,true);
  assert.equal(v.count("accounting_documents"),1);assert.equal(v.count("file_hub_assets"),2);
  assert.equal(v.count("file_hub_relations"),1);
  assert.equal(classifyScopeIndex(v.p,await readScopeIndexRows(v.db,tenant,v.p)).diff.unlinkedXml,0);
  assert.equal((await v.run(preview.proofDigest)).idempotent,true);
  assert.equal(v.sql.prepare("SELECT data FROM json_store").get()?.data,JSON.stringify(v.p));
 } finally {v.sql.close()}
});

test("single exact missing File Hub relation and pointer are committed together",async()=>{
 const v=await fixture(false);try{
  const preview=await v.run();assert.equal(v.count("file_hub_relations"),0);
  assert.equal((await v.run(preview.proofDigest)).state,"LINKED");
  assert.equal(v.snapshot().xml_file_asset_id,"asset");
  assert.equal(v.count("file_hub_relations"),1);
  assert.equal(classifyScopeIndex(v.p,await readScopeIndexRows(v.db,tenant,v.p)).diff.unlinkedXml,0);
 } finally{v.sql.close()}
});

test("relation insert failure rolls back pointer and audit",async()=>{
 const v=await fixture(false);try{
  const preview=await v.run(), before=v.snapshot();
  v.sql.exec("CREATE TRIGGER fail_link BEFORE INSERT ON file_hub_relations BEGIN SELECT RAISE(ABORT,'relation insert refused'); END");
  await assert.rejects(v.run(preview.proofDigest),/relation insert refused/);
  assert.deepEqual(v.snapshot(),before);assert.equal(v.count("file_hub_relations"),0);
 } finally{v.sql.close()}
});

test("wrong hash, changed Drive snapshot, drifted R2 version and active work block writes",async()=>{
 for(const [change,error] of [
  [(v:Awaited<ReturnType<typeof fixture>>)=>v.stageDifferentBytes(),/BYTES_MISMATCH/],
  [(v:Awaited<ReturnType<typeof fixture>>)=>v.changeDrive(),/DRIVE_SCOPE_CHANGED/],
  [(v:Awaited<ReturnType<typeof fixture>>)=>v.replaceR2(),/PROOF_CHANGED/],
  [(v:Awaited<ReturnType<typeof fixture>>)=>v.sql.prepare("INSERT INTO json_store VALUES(?,?,?,?,?)").run("ISNET_OFFICE_READ_V1:"+tenant,"ISNET_OFFICE_READ_V1",tenant,"v",JSON.stringify({state:"RUNNING"})),/CONFLICT/],
 ] as const) {
  const v=await fixture();try{const preview=await v.run(), before=v.snapshot();change(v);await assert.rejects(v.run(preview.proofDigest),error);assert.deepEqual(v.snapshot(),before)}finally{v.sql.close()}
 }
});

test("new proof revision, duplicate relationship cannot apply prior evidence",async()=>{
 for(const change of [
  (v:Awaited<ReturnType<typeof fixture>>)=>v.sql.exec("UPDATE json_store SET updated_at='scope-version-2'"),
  (v:Awaited<ReturnType<typeof fixture>>)=>v.sql.exec("UPDATE file_hub_locations SET updated_at='v3-race'"),
 ]){
  const v=await fixture();try{const preview=await v.run(), before=v.snapshot();change(v);await assert.rejects(v.run(preview.proofDigest),/PROOF_CHANGED/);assert.deepEqual(v.snapshot(),before)}finally{v.sql.close()}
 }
 const v=await fixture();
 try{
  const preview=await v.run(),before=v.snapshot();
  v.sql.prepare("INSERT INTO file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,updated_at) VALUES('other',?,'asset','DOCUMENT','other-document','XML','v6')").run(tenant);
  await assert.rejects(v.run(preview.proofDigest),/CONFLICT/);
  assert.deepEqual(v.snapshot(),before);
 }finally{v.sql.close()}
});
