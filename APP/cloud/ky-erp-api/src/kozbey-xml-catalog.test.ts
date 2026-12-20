import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {resolve} from "node:path";
import {build} from "esbuild";
import {Hono} from "hono";
import {KOZBEY,readKozbeyXml,sameKozbeyItem,selectKozbeyCatalog,type KozItem} from "./kozbey-xml-catalog-core.ts";

const U="urn:oasis:names:specification:ubl:schema:xsd:",own="23456789012",date="2026-12-10",t=KOZBEY.tenant;
const a="aaaa0000-1234-4444-8888-000000000001",b="bbbb0000-1234-4444-8888-000000000002",ev="aaaa0000-1111-4444-8888-000000000001",ed="bbbb0000-1111-4444-8888-000000000002";
const invoice="KBF2026000000257",dispatch="KBI2026000000276",description="KOZBEY TEKSTİL TAŞIMA POŞETLERİ 80X120 (25 KG)";
const e=(s:string)=>Uint8Array.from(new TextEncoder().encode(s)).buffer;
const side=(name:string,scheme:string,tax:string)=>`<a:${name}><a:Party><a:PartyIdentification><b:ID schemeID="${scheme}">${tax}</b:ID></a:PartyIdentification><a:PartyName><b:Name>QA</b:Name></a:PartyName></a:Party></a:${name}>`;
function xml(isInvoice:boolean, code="AMB.100307",unit="C62",name=description){
 const kind=isInvoice?"Invoice":"DespatchAdvice",line=isInvoice?"InvoiceLine":"DespatchLine",qty=isInvoice?"InvoicedQuantity":"DeliveredQuantity";
 return e(`<?xml version="1.0"?><${kind} xmlns="${U}${kind}-2" xmlns:b="${U}CommonBasicComponents-2" xmlns:a="${U}CommonAggregateComponents-2">
 <b:ID>${isInvoice?invoice:dispatch}</b:ID><b:UUID>${isInvoice?ev:ed}</b:UUID><b:IssueDate>${date}</b:IssueDate>
 ${isInvoice?`<a:DespatchDocumentReference><b:ID>${dispatch}</b:ID><b:IssueDate>${date}</b:IssueDate></a:DespatchDocumentReference>`:""}
 ${side(isInvoice?"AccountingSupplierParty":"DespatchSupplierParty","VKN",KOZBEY.tax)}${side(isInvoice?"AccountingCustomerParty":"DeliveryCustomerParty","TCKN",own)}
 <a:${line}><b:ID>1</b:ID><b:${qty} unitCode="${unit}">2</b:${qty}>
 ${isInvoice?'<a:TaxTotal><a:TaxSubtotal><b:Percent>20</b:Percent><a:TaxCategory><a:TaxScheme><b:TaxTypeCode>0015</b:TaxTypeCode></a:TaxScheme></a:TaxCategory></a:TaxSubtotal></a:TaxTotal>':""}
 <a:Item><b:Name>${name}</b:Name><a:BuyersItemIdentification><b:ID>${code}</b:ID></a:BuyersItemIdentification><a:SellersItemIdentification><b:ID>309</b:ID></a:SellersItemIdentification></a:Item>
 </a:${line}></${kind}>`);
}
const doc=(yes:boolean)=>({main_company_slug:t,party_company_id:KOZBEY.companyId,party_tax_no:KOZBEY.tax,record_scope:"OFFICIAL",direction:"INCOMING",document_type:yes?"GELEN_FATURA":"GELEN_IRSALIYE",document_no:yes?invoice:dispatch,uuid:yes?ev:ed,issue_date:date});
test("Kozbey item proof is exact supplier, both codes, quantity/unit, physical pack and explicit fiscal rate",()=>{
 const i=readKozbeyXml(xml(true),doc(true),own),d=readKozbeyXml(xml(false),doc(false),own);
 assert.equal(i.references[0]?.no,dispatch);
 assert.equal(i.items[0]?.vatRate,20);assert.equal(d.items[0]?.vatRate,undefined);
 assert.equal(d.items[0]?.packKg,25);assert.equal(d.items[0]?.quantity,2);
 assert.ok(sameKozbeyItem(i.items[0]!,d.items[0]!));
 assert.throws(()=>readKozbeyXml(xml(false),{...doc(false),party_company_id:"other"},own),/COMPANY/);
 assert.throws(()=>readKozbeyXml(xml(false,"AMB.100307","KGM"),doc(false),own),/PACKAGE_CONFLICT/);
 assert.throws(()=>readKozbeyXml(xml(false,"TKB.100100","C62","CHEMICAL"),doc(false),own),/PACKAGE_UNCLEAR/);
 assert.throws(()=>readKozbeyXml(xml(false,"CUSTOM.FOO"),doc(false),own),/ITEM_CONFLICT/);
});
test("prefer a supplier exact existing card; never approve review or merge same-name different packaging",()=>{
 const d=readKozbeyXml(xml(false),doc(false),own).items[0]!;
 assert.equal(selectKozbeyCatalog(d,[],20).action,"CREATE_AMB");
 assert.equal(selectKozbeyCatalog(d,[]).action,"REVIEW_VAT_OR_UNIT");
 const item:KozItem={...d,catalogCode:"TKB.100240",name:"KOZBEY SU BAZLI BARİYER 30 KG",packKg:30};
 const match={id:"existing",source:"BOYAHANE",name:"KOZBEY SU BAZLI BARİYER",code:"TKB.100240",unit:"KG",supplierTax:KOZBEY.tax,lotPolicy:"NONE",active:true,approvalStatus:"REVIEW_REQUIRED"};
 assert.equal(selectKozbeyCatalog(item,[],20).action,"REVIEW_CHEMICAL_MASTER");
 assert.equal(selectKozbeyCatalog(item,[match],20).action,"REFERENCE_PENDING");
 assert.equal(selectKozbeyCatalog(item,[{...match,supplierTax:null,supplierName:"Kozbey"}],20).action,"REFERENCE_PENDING");
 assert.equal(selectKozbeyCatalog(item,[{...match,supplierTax:null,supplierName:"Kozbey",approvalStatus:"APPROVED"}],20).action,"REVIEW_CATALOG_CONFLICT");
 assert.equal(selectKozbeyCatalog(item,[{...match,code:"TKB.100102"}],20).action,"REVIEW_CATALOG_CONFLICT");
 assert.equal(selectKozbeyCatalog(item,[{...match,lotPolicy:"REQUIRED"}],20).action,"REVIEW_CATALOG_CONFLICT");
 assert.equal(selectKozbeyCatalog(item,[{...match,supplierTax:"9999999999"}],20).action,"REVIEW_CATALOG_CONFLICT");
 assert.equal(selectKozbeyCatalog(item,[{...match,packKg:60}],20).action,"REVIEW_CATALOG_CONFLICT");
});
test("real Hono + SQLite: preview only, idempotent open line catalog binding, immutable posted/source stock and money",async()=>{
 const pack=await build({entryPoints:[resolve("src/kozbey-xml-catalog-route.ts")],bundle:true,platform:"node",format:"esm",write:false,plugins:[{name:"qa-only-auth-and-file",setup(p){
  p.onResolve({filter:/auth-cloud|e-belge-draft-routes|file-hub-cloud-oauth/},x=>x.importer.endsWith("kozbey-xml-catalog-route.ts")?{path:x.path,namespace:"local"}:undefined);
  p.onLoad({filter:/.*/,namespace:"local"},()=>({contents:'export const getAuthenticatedUser=c=>c.req.header("x-qa-actor")?{id:"qa",role:c.req.header("x-qa-actor"),mainCompanySlug:c.req.header("x-qa-tenant")}:null;export const operatorAccess=c=>({tenant:c.req.header("x-qa-tenant")});export const readFileHubAssetForMail=(c,t,id)=>({bytes:c.env.contents.get(id)});export const readEBelgeRepairDriveRevision=(c,t,connection,id,size)=>{if(id!=="qa-provider" || connection!=="qa-connection" || c.env.drive?.bytes?.length!==size)throw Error("QA_NETWORK_DISABLED"); return c.env.drive;};'}));
 }}]});
 const m=await import("data:text/javascript;base64,"+Buffer.from(pack.outputFiles[0]!.contents).toString("base64"));
 const sql=new DatabaseSync(":memory:"),blobs=new Map();
 const rows=(q:string,...v:any[])=>sql.prepare(q).all(...v);
 const put=(q:string,...v:any[])=>sql.prepare(q).run(...v);
 try{
  sql.exec(`CREATE TABLE main_companies(slug,tax_number,is_active); CREATE TABLE companies(main_company_slug,id,tax_no,deleted_at,is_active,company_type,type);
  CREATE TABLE accounting_documents(main_company_slug,id,party_company_id,party_tax_no,record_scope,direction,document_type,document_no,uuid,issue_date,status,posted_at,xml_file_asset_id,updated_at,deleted_at,duplicate_of_id,raw_metadata,payable_total);
  CREATE TABLE accounting_document_lines(main_company_slug,id,document_id,line_no,description,quantity,unit_code,product_code,supplier_product_code,product_id,updated_at,raw_metadata,line_total);
  CREATE TABLE file_hub_assets(main_company_slug,id,file_name,source_type,extension,status,size_bytes,sha256,preview_storage_key,updated_at,mime_type);
  CREATE TABLE file_hub_locations(main_company_slug,file_asset_id,id,storage_connection_id,provider_file_id,provider_modified_at,is_available,updated_at);
  CREATE TABLE file_hub_connections(main_company_slug,id,provider_type,sync_mode,is_active);
  CREATE TABLE file_hub_relations(main_company_slug,file_asset_id,id,entity_type,relation_type,entity_id);
  CREATE TABLE products(id PRIMARY KEY,main_company_slug,legacy_id,name,normalized_name,unit,default_vat_rate,is_active,raw,created_at,updated_at);
  CREATE TABLE json_store(id PRIMARY KEY,scope,main_company_slug,file_name,data,created_at,updated_at);
  CREATE TABLE stock_movements(id);CREATE TABLE accounting_ledger_entries(id);
  CREATE TABLE accounting_document_issues(main_company_slug,document_id,issue_code,is_resolved,resolved_at);`);
  put("INSERT INTO main_companies VALUES(?,?,1)",t,own);
  put("INSERT INTO companies VALUES(?,?,?,NULL,1,'SUPPLIER','SUPPLIER')",t,KOZBEY.companyId,KOZBEY.tax);
  for(const yes of [true,false]){
   const d=doc(yes),i=yes?a:b,x="xml"+i,bytes=xml(yes),digest=createHash("sha256").update(new Uint8Array(bytes)).digest("hex");
   blobs.set(x,new Uint8Array(bytes));
   put("INSERT INTO accounting_documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,NULL,?,600)",t,i,KOZBEY.companyId,KOZBEY.tax,d.record_scope,d.direction,d.document_type,d.document_no,d.uuid,date,yes?"POSTED":"REVIEW_REQUIRED",yes?date:null,x,"v1",'{"ublVerified":true}');
   put("INSERT INTO accounting_document_lines VALUES(?,?,?,1,?,2,'C62','AMB.100307','309',NULL,'v1','{}',500)",t,"l"+i,i,description);
   put("INSERT INTO file_hub_assets VALUES(?,?,?,'ACCOUNTING_STAGING','XML','AVAILABLE',?,?,?,'asset-v1','application/xml')",t,x,d.document_no+".xml",bytes.byteLength,digest,x);
   put("INSERT INTO file_hub_relations VALUES(?,?,?,'DOCUMENT','XML',?)",t,x,"r"+i,i);
  }
  const prepare=(q:string)=>({bind:(...v:any[])=>({q,v,first:async()=>rows(q,...v)[0]||null,all:async()=>({results:rows(q,...v)})})});
  let stale=false;
  const env={contents:blobs,drive:null as null|{provider:Record<string,any>;bytes:Uint8Array},DB:{prepare,batch:async(stmts:any[])=>{
   if(stale)put("UPDATE accounting_document_lines SET updated_at='race' WHERE document_id=?",""+b);
   sql.exec("BEGIN");try{const r=stmts.map(({q,v})=>q.startsWith("SELECT")?{results:rows(q,...v)}:{meta:put(q,...v)});sql.exec("COMMIT");return r}catch(x){sql.exec("ROLLBACK");throw x}
  }}};
  const app=new Hono();m.registerKozbeyXmlCatalogRoutes(app);
  const body={invoiceId:a,dispatchId:b};
  const go=async(extra={},tenant=t,actor="ADMIN")=>{const r=await app.request("/api/e-belge/kozbey-xml-catalog",{method:"PUT",headers:{"content-type":"application/json","x-qa-actor":actor,"x-qa-tenant":tenant},body:JSON.stringify({...body,...extra})},env);return{status:r.status,body:await r.json() as any};};
  assert.equal((await go({},"not-main")).status,403);
  assert.equal((await go({},t,"ACCOUNTING")).status,403);
  assert.equal((await go({dispatchNumber:dispatch})).status,400,"Both dispatch selectors are rejected");
  // Production shape: the ERP stores its canonical basename and an archive event
  // timestamp 2.176 seconds after this exact Drive file's provider timestamp.
  const invoiceAsset="xml"+a, raw=blobs.get(invoiceAsset) as Uint8Array;
  const indexedSha=createHash("sha256").update(raw).digest("hex");
  const provider={id:"qa-provider",name:invoice+"_"+ev+".xml",size:String(raw.length),sha256Checksum:indexedSha,
   modifiedTime:"2026-12-20T01:45:03.699Z",headRevisionId:"qa-stable",mimeType:"application/xml",trashed:false};
  put("UPDATE file_hub_assets SET source_type='GOOGLE_DRIVE' WHERE id=?",invoiceAsset);
  put("INSERT INTO file_hub_connections VALUES(?,'qa-connection','GOOGLE_DRIVE','CLOUD_API',1)",t);
  put("INSERT INTO file_hub_locations VALUES(?,?,'qa-location','qa-connection','qa-provider','2026-12-20T01:45:05.875Z',1,'v1')",t,invoiceAsset);
  env.drive={provider,bytes:raw};
  const alias=await go({dispatchId:undefined});
  assert.equal(alias.status,200,JSON.stringify(alias));
  assert.equal(alias.body.data.dispatchNo,dispatch);
  assert.equal(rows("SELECT * FROM products").length,0);
  for(const change of [
   {name:invoice+"_"+ed+".xml"}, {name:"unbound_"+ev+".xml"}, {modifiedTime:"2026-12-20T01:45:00.874Z"},
   {modifiedTime:"2026-12-20T01:45:06.000Z"},{mimeType:"text/plain"},{sha256Checksum:"a".repeat(64)},{headRevisionId:""}
  ]){
   env.drive={provider:{...provider,...change},bytes:raw};
   assert.equal((await go({dispatchId:undefined})).status,409,JSON.stringify(change));
  }
  const changedBytes=Uint8Array.from(raw);
  changedBytes[changedBytes.length-12]^=1;
  env.drive={provider,bytes:changedBytes};
  assert.equal((await go({dispatchId:undefined})).status,409);
  env.drive={provider,bytes:raw};
  put("UPDATE file_hub_assets SET sha256=NULL WHERE id=?",invoiceAsset);
  assert.equal((await go({dispatchId:undefined})).status,409,"Unpinned bytes never get the alias/time exception");
  env.drive={provider:{...provider,name:invoice+".xml",modifiedTime:"2026-12-20T01:45:05.875Z"},bytes:raw};
  assert.equal((await go({dispatchId:undefined})).status,200,"Legacy exact name/time stays supported");
  put("UPDATE file_hub_assets SET source_type='ACCOUNTING_STAGING',sha256=? WHERE id=?",indexedSha,invoiceAsset);
  env.drive=null;
  const auto=await go({dispatchId:undefined});assert.equal(auto.status,200);assert.equal(auto.body.data.invoiceNo,invoice);assert.equal(auto.body.data.dispatchNo,dispatch);
  const byNumber=await go({dispatchId:undefined,dispatchNumber:dispatch});assert.equal(byNumber.status,200);assert.equal(byNumber.body.data.status,"PREVIEW_READY");
  assert.equal((await go({dispatchId:undefined,dispatchNumber:"WRONG00000"})).status,409);
  const p=await go();assert.equal(p.status,200,JSON.stringify(p));assert.equal(p.body.data.rows[0].action,"CREATE_AMB");
  assert.equal(rows("SELECT * FROM products").length,0);
  assert.equal((await go({confirm:true,fingerprint:"wrong"})).status,409);
  stale=true;assert.equal((await go({confirm:true,fingerprint:p.body.data.fingerprint})).status,409);stale=false;
  assert.equal(rows("SELECT * FROM products").length,0);assert.equal(rows("SELECT * FROM json_store").length,0);
  const oldPosted=rows("SELECT * FROM accounting_document_lines WHERE document_id=?",a);
  const next=await go();const c=await go({confirm:true,fingerprint:next.body.data.fingerprint});
  assert.equal(c.status,200,JSON.stringify(c));assert.equal(rows("SELECT * FROM products").length,1);assert.equal(rows("SELECT * FROM json_store").length,1);
  assert.deepEqual(rows("SELECT * FROM accounting_document_lines WHERE document_id=?",a),oldPosted);
  const saved=rows("SELECT * FROM accounting_document_lines WHERE document_id=?",b)[0]!;
  assert.equal(saved.product_id,"kozbey-xml:AMB.100307");assert.equal(saved.quantity,2);assert.equal(saved.unit_code,"C62");assert.equal(saved.line_total,500);
  assert.equal(rows("SELECT * FROM stock_movements").length,0);assert.equal(rows("SELECT * FROM accounting_ledger_entries").length,0);
  const replay=await go();assert.equal(replay.body.data.rows[0].action,"LINK_EXISTING");
  const repeated=await go({confirm:true,fingerprint:replay.body.data.fingerprint});
  assert.equal(repeated.status,200,JSON.stringify(repeated));assert.equal(repeated.body.data.wroteCatalog,false);
  assert.equal(rows("SELECT * FROM products").length,1);
  const chemicalCode="TKB.100226",chemicalName="KOZBEY SU BAZLI SİM TUTKALI 30 KG";
  for(const yes of [true,false]){
   const d=yes?a:b, x="xml"+d, bytes=xml(yes,chemicalCode,"C62",chemicalName);
   blobs.set(x,new Uint8Array(bytes));
   put("UPDATE file_hub_assets SET sha256=?,size_bytes=?,updated_at='chemical' WHERE id=?",createHash("sha256").update(new Uint8Array(bytes)).digest("hex"),bytes.byteLength,x);
   put("UPDATE accounting_document_lines SET description=?,product_code=?,product_id=NULL,updated_at='chemical',raw_metadata=? WHERE document_id=?",chemicalName,chemicalCode,JSON.stringify({lotRequired:true,lotPolicy:"REQUIRED",routingType:"BOYAHANE"}),d);
  }
  put("INSERT INTO json_store VALUES('pending','BOYAHANE_APPROVED_PRODUCT',?,'pending',?,'v','v')",t,JSON.stringify({id:"pending",isActive:true,code:chemicalCode,name:"KOZBEY SU BAZLI SİM TUTKALI",unit:"KG",lotPolicy:"NONE",approvalStatus:"REVIEW_REQUIRED",supplierName:"Kozbey"}));
  put("INSERT INTO accounting_document_issues VALUES(?,?,'LOT_REQUIRED',0,NULL),(?,?,'LOT_CONFLICT',0,NULL)",t,b,t,b);
  const chemicalPreview=await go();
  assert.equal(chemicalPreview.status,200,JSON.stringify(chemicalPreview));
  assert.equal(chemicalPreview.body.data.rows[0].action,"REFERENCE_PENDING");
  const chemicalResult=await go({confirm:true,fingerprint:chemicalPreview.body.data.fingerprint});
  assert.equal(chemicalResult.status,200,JSON.stringify(chemicalResult));
  const fixed=rows("SELECT raw_metadata,product_id FROM accounting_document_lines WHERE document_id=?",b)[0]!;
  assert.equal(fixed.product_id,null);assert.equal(JSON.parse(String(fixed.raw_metadata)).lotRequired,false);
  assert.equal(JSON.parse(String(fixed.raw_metadata)).chemicalComplianceReview,true);
  assert.equal(JSON.parse(String(rows("SELECT data FROM json_store WHERE id='pending'")[0]!.data)).approvalStatus,"REVIEW_REQUIRED");
  assert.deepEqual(rows("SELECT issue_code,is_resolved FROM accounting_document_issues ORDER BY issue_code").map(x=>[x.issue_code,x.is_resolved]),[["LOT_CONFLICT",0],["LOT_REQUIRED",1]]);
  assert.equal(rows("SELECT * FROM stock_movements").length,0);assert.equal(rows("SELECT * FROM accounting_ledger_entries").length,0);
 }finally{sql.close();}
});
