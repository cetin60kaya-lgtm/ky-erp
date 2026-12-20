
import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {build} from "esbuild";
import {Hono} from "hono";
import {date,enc,ettn,fixture,other,pdf,root,tenant,xml} from "../qa/isnet-preaccept-fixture.ts";

test("owner source repair HTTP: exact legacy Drive originals, stale proof and atomic receipt, without financial mutation",async()=>{
 const tmp=mkdtempSync(join(root,".source-line-repair-qa-")),out=join(tmp,"route.mjs");
 const f=fixture();
 const oldFetch=globalThis.fetch;globalThis.fetch=async()=>{throw Error("NETWORK_DENIED");};
 try{
  await build({entryPoints:[join(root,"src/e-belge-zero-line-route.ts")],outfile:out,bundle:true,platform:"node",format:"esm",packages:"external",logLevel:"silent",
   plugins:[{name:"zero-line-pinned-dependencies",setup(b){
    b.onResolve({filter:/^\.\/(auth-cloud|e-belge-draft-routes|file-hub-cloud-oauth)$/},a=>a.importer.endsWith("e-belge-zero-line-route.ts")?{path:a.path,namespace:"zero-line"}:undefined);
    b.onLoad({filter:/auth-cloud/,namespace:"zero-line"},()=>({contents:`export async function getAuthenticatedUser(c){const id=c.req.header("X-QA-Actor");return id?{id,role:id==="employee"?"EMPLOYEE":"ADMIN",mainCompanySlug:"${tenant}"}:null;}`}));
    b.onLoad({filter:/e-belge-draft-routes/,namespace:"zero-line"},()=>({contents:`export async function operatorAccess(c){return c.req.header("X-QA-Actor")?{tenant:c.req.header("X-KYERP-Tenant-Slug")}:null;}`}));
    b.onLoad({filter:/file-hub-cloud-oauth/,namespace:"zero-line"},()=>({contents:`export async function readEBelgeRepairDriveRevision(c,tenant,storage,id,size){return c.env.QA_PROVIDER.get(id);}`}));
   }}]});
  const app=new Hono(), mod=await import(pathToFileURL(out).href);mod.registerOfficialZeroLineRepairRoutes(app);
  const id="76ff9441-76c7-4348-b137-1d7d20fd2a4e",no="QA12026000000001",storage="google-cloud-connection";
  const raw=enc(new TextDecoder().decode(xml("QA original","DespatchAdvice")).replace("</cbc:IssueDate>","</cbc:IssueDate><cbc:LineCountNumeric>1</cbc:LineCountNumeric>"));
  const provider=new Map<string,any>();
  const env={...f.c.env,QA_PROVIDER:provider};
  f.sql.prepare("UPDATE main_companies SET tax_number=? WHERE slug=?").run("2345678901",tenant);
  f.sql.prepare("INSERT INTO companies(id,main_company_slug,name,tax_no,is_active,company_type) VALUES(?,?,?,?,1,'CUSTOMER')").run("party",tenant,"QA Buyer","1234567890");
  f.sql.prepare("INSERT INTO file_hub_connections(id,main_company_slug,name,provider_type,sync_mode,is_active,created_at,updated_at) VALUES(?,?,?,'GOOGLE_DRIVE','CLOUD_API',1,?,?)").run(storage,tenant,"Test Source",date,date);
  f.sql.prepare("INSERT INTO file_hub_bindings(id,main_company_slug,module_code,purpose_code,storage_connection_id,root_path,read_enabled,created_at,updated_at) VALUES(?,?,'E_BELGE','E_DOCUMENT',?,'archive',1,?,?)").run("b",tenant,storage,date,date);
  f.sql.prepare("INSERT INTO accounting_documents(id,main_company_slug,direction,document_type,status,document_no,uuid,issue_date,party_name,party_company_id,party_tax_no,xml_file_asset_id,pdf_file_asset_id,raw_metadata,created_at,updated_at) VALUES(?,?,'OUTGOING','GIDEN_IRSALIYE','REVIEW_REQUIRED',?,?,?,?,?,?,'asset-xml','asset-pdf',?,?,?)").run(id,tenant,no,ettn,date,"QA Buyer","party","1234567890",'{"ublVerified":true}',date,date);
  for(const [kind,data] of [["xml",raw],["pdf",pdf]] as const){
   const p="provider-"+kind,asset="asset-"+kind,file=no+"."+kind,mime="application/"+kind;
   const modified=date+"T15:14:13.417Z",hash=createHash("sha256").update(new Uint8Array(data)).digest("hex"),revision="head-"+kind;
   const meta={id:p,name:file,size:String(data.byteLength),mimeType:mime,headRevisionId:revision,modifiedTime:modified,sha256Checksum:hash,trashed:false};
   provider.set(p,{provider:meta,history:{revisions:[{id:revision,mimeType:mime,modifiedTime:modified,size:String(data.byteLength)}]},bytes:new Uint8Array(data)});
   f.sql.prepare("INSERT INTO file_hub_assets(id,main_company_slug,logical_key,file_name,extension,mime_type,sha256,metadata,size_bytes,first_seen_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,NULL,'{}',?,?,?,?,?)").run(asset,tenant,"GOOGLE_DRIVE:"+storage+":"+p,file,kind.toUpperCase(),mime,data.byteLength,date,date,date,date);
   f.sql.prepare("INSERT INTO file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,created_at,updated_at) VALUES(?,?,?,'DOCUMENT',?,?,?,?)").run("rel-"+kind,tenant,asset,id,kind.toUpperCase(),date,date);
   f.sql.prepare("INSERT INTO file_hub_locations(id,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,provider_modified_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)").run("loc-"+kind,tenant,asset,storage,p,"archive/outgoing/"+file,modified,date,date,date);
  }
  const url="/api/e-belge/documents/"+id+"/source-line-repair";
  const go=async(method="GET",body?:object,actor="owner",scope=tenant)=>{
   const h:Record<string,string>={"X-KYERP-Tenant-Slug":scope,"Content-Type":"application/json"};if(actor)h["X-QA-Actor"]=actor;
   const resp=await app.request(url,{method,headers:h,...(body?{body:JSON.stringify(body)}:{})},env);return {status:resp.status,value:await resp.json() as any};
  };
  assert.equal((await go("GET",undefined,"")).status,403);
  assert.equal((await go("GET",undefined,"employee")).status,403);
  assert.equal((await go("GET",undefined,"owner",other)).status,403);
  const before=f.doc();
  const preview=await go();
  assert.equal(preview.status,200,JSON.stringify(preview));
  assert.equal(preview.value.data.rows[0].quantity,2);
  assert.equal(preview.value.data.pdf.proofSource,"UNCHANGED_INDEXED_DRIVE_REVISION");
  const approve={confirm:true,digest:preview.value.data.digest,issuedAt:preview.value.data.issuedAt};
  assert.equal((await go("PUT",{...approve,confirm:false})).status,400);
  assert.equal((await go("PUT",approve,"another-owner")).status,409);
  const old=provider.get("provider-pdf");
  provider.set("provider-pdf",{...old,history:{revisions:[...old.history.revisions,{...old.history.revisions[0],id:"another"}]}});
  assert.equal((await go("PUT",approve)).status,409);
  provider.set("provider-pdf",{...old,bytes:Buffer.alloc(old.bytes.length,87)});
  assert.equal((await go("PUT",approve)).status,409);
  provider.set("provider-pdf",old);
  f.setBatch("rollback");
  assert.equal((await go("PUT",approve)).status,409);
  assert.equal(f.count("accounting_document_lines"),0);
  f.setBatch("timeout-after");
  const done=await go("PUT",approve);assert.equal(done.status,200,JSON.stringify(done));
  assert.equal(done.value.data.lines.length,1);
  assert.equal(f.count("accounting_document_lines"),1);
  assert.equal((await go("PUT",approve)).value.data.alreadyApplied,true);
  assert.deepEqual(f.doc(),before);
  assert.equal(f.count("stock_movements"),0);
  assert.equal(f.count("accounting_physical_operations"),0);
  assert.equal(f.count("accounting_document_taxes"),0);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM json_store WHERE scope='E_BELGE_OFFICIAL_ZERO_LINE_REPAIR'").get()?.n,1);
 } finally {globalThis.fetch=oldFetch;f.sql.close();rmSync(tmp,{recursive:true,force:true});}
});
