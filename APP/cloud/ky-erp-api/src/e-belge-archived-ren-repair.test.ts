import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {build} from "esbuild";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {canManageOwnCompanyStorage} from "./file-hub-company-owner-access.ts";

const id="26989e52-99ba-41ec-af87-4e5d1b7aa6c5",tenant="mecit-hakan",no="RF02026000000749",ettn="4129268d-beba-43dc-8af7-569fb2347ef7",date="2026-11-16";
const firm="78311f4b-72de-4bb6-af6b-f7e716d80076",tax="7342365160",owner="23456789012",name="REN FASHİON TEKSTİL SAN. TİC. LTD. ŞTİ.";
const u="urn:oasis:names:specification:ubl:schema:xsd:";
const textXml=`<?xml version="1.0" encoding="UTF-8"?><DespatchAdvice xmlns="${u}DespatchAdvice-2" xmlns:b="${u}CommonBasicComponents-2" xmlns:a="${u}CommonAggregateComponents-2">
<b:ID>${no}</b:ID><b:UUID>${ettn}</b:UUID><b:IssueDate>${date}</b:IssueDate>
<a:DespatchSupplierParty><a:Party><a:PartyIdentification><b:ID schemeID="TICARETSICILNO">358300-5</b:ID></a:PartyIdentification>
<a:PartyIdentification><b:ID schemeID="VKN">${tax}</b:ID></a:PartyIdentification><a:PartyName><b:Name>${name}</b:Name></a:PartyName></a:Party></a:DespatchSupplierParty>
<a:DeliveryCustomerParty><a:Party><a:PartyIdentification><b:ID schemeID="TCKN">${owner}</b:ID></a:PartyIdentification><a:PartyName><b:Name>QA</b:Name></a:PartyName></a:Party></a:DeliveryCustomerParty>
<a:DespatchLine><b:ID>1</b:ID><b:DeliveredQuantity unitCode="C62">9724.0</b:DeliveredQuantity><a:Item><b:Name>ESMES BASKI</b:Name></a:Item></a:DespatchLine></DespatchAdvice>`;
const encode=(s:string)=>Uint8Array.from(new TextEncoder().encode(s)).buffer;
test("exact archived source repair refuses foreign tenants, wrong sources and races; success changes only party evidence and one issue",async()=>{
 const result=await build({entryPoints:[resolve("src/e-belge-archived-ren-repair.ts")],bundle:true,platform:"node",format:"esm",write:false,
   plugins:[{name:"pin-byte-transport-test-double",setup(b){
    b.onResolve({filter:/file-hub-cloud-oauth/},()=>({path:"pins",namespace:"qa"}));
    b.onLoad({filter:/pins/,namespace:"qa"},()=>({contents:"export const readPinnedDriveOriginal=(c,tenant,connection,pin)=>c.env.testRead(tenant,connection,pin);"}));
   }}]});
 const m=await import("data:text/javascript;base64,"+Buffer.from(result.outputFiles[0]!.contents).toString("base64"));
 assert.throws(()=>m.checkRenOriginalXml(encode(textXml.replace(ettn,"2db9268d-beba-43dc-8af7-569fb2347ef7")),owner));
 assert.throws(()=>m.checkRenOriginalXml(encode(textXml.replace("9724.0","9725.0")),owner));
 assert.throws(()=>m.checkRenOriginalXml(encode(textXml.replace("TICARETSICILNO","VKN")),owner));
 assert.equal(m.checkRenOriginalXml(encode(textXml),owner).partyTaxNo,tax);
 const sq=new DatabaseSync(":memory:");
 try{
  sq.exec(`CREATE TABLE accounting_documents(main_company_slug,id,document_no,uuid,issue_date,status,provider_type,source_type,direction,document_type,record_scope,duplicate_of_id,deleted_at,posted_at,xml_file_asset_id,pdf_file_asset_id,party_company_id,party_tax_no,raw_metadata,updated_at,party_name,payable_total);
  CREATE TABLE companies(main_company_slug,id,name,tax_no,is_active,deleted_at,company_type,type);
  CREATE TABLE main_companies(slug,is_active,tax_number);
  CREATE TABLE accounting_document_lines(main_company_slug,document_id,id,line_no,description,quantity,unit_code,updated_at,product_id);
  CREATE TABLE accounting_document_issues(main_company_slug,document_id,id,issue_code,field_name,severity,is_resolved,resolved_at);
  CREATE TABLE file_hub_assets(main_company_slug,id,file_name,extension,source_type,status,size_bytes,sha256,updated_at);
  CREATE TABLE file_hub_locations(main_company_slug,file_asset_id,id,provider_file_id,provider_modified_at,is_available,updated_at,storage_connection_id);
  CREATE TABLE file_hub_relations(main_company_slug,file_asset_id,id,entity_type,entity_id,relation_type);
  CREATE TABLE stock_movements(id);CREATE TABLE accounting_ledger_entries(id);`);
  let steps=0,race=false,inject=false;
  const put=(sql:string,...args:any[])=>sq.prepare(sql).run(...args);
  const all=(sql:string,...args:any[])=>sq.prepare(sql).all(...args);
  const prepare=(sql:string)=>({bind:(...args:any[])=>{assert.ok(args.length<=100,"D1 binding budget");return {sql,args,first:async()=>sq.prepare(sql).get(...args)||null,all:async()=>({results:all(sql,...args)})}}});
  const env={testRead:async(t:string,c:string,pin:any)=>{steps++;assert.equal(t,tenant);assert.equal(c,"drive");if(inject)throw Error("PINNED_DRIVE_REVISION_MISMATCH");return {bytes:encode(pin.extension==="XML"?textXml:"%PDF-1.4\n%%EOF\n"),revision:"qa-only"};},DB:{prepare,async batch(rows:any[]){
   if(race)put("UPDATE file_hub_locations SET updated_at='changed' WHERE id='PDF'");
   sq.exec("BEGIN");try{const r=rows.map(({sql,args})=>sql.startsWith("SELECT")?{results:all(sql,...args)}:{meta:put(sql,...args)});sq.exec("COMMIT");return r}
   catch(e){sq.exec("ROLLBACK");throw e}
  }}};
  const [xp,pp]=m.REN_ORIGINAL_PINS;
  put("INSERT INTO accounting_documents VALUES(?,?,?,?,?,'REVIEW_REQUIRED','MANUAL','FILE_HUB_XML','INCOMING','GELEN_IRSALIYE','OFFICIAL',NULL,NULL,NULL,?,?,NULL,'3583005',?,?,?,233)",tenant,id,no,ettn,date,xp.assetId,pp.assetId,JSON.stringify({ublVerified:false,ublQualityIssues:["SUPPLIER_TAX_REVIEW"],supplierTaxNo:"3583005",keep:"private state"}),"v1",name);
  put("INSERT INTO companies VALUES(?,?,?,?,1,NULL,'CUSTOMER','CUSTOMER')",tenant,firm,name,tax);
  put("INSERT INTO main_companies VALUES(?,1,?)",tenant,owner);
  put("INSERT INTO accounting_document_lines VALUES(?,?,'line',1,'ESMES BASKI',9724,'C62','line-v1','unchanged-product')",tenant,id);
  put("INSERT INTO accounting_document_issues VALUES(?,?,'party','PARTY_UNMATCHED','party_company_id','ERROR',0,NULL),(?,?,'other','PRODUCT_REVIEW','product','ERROR',0,NULL)",tenant,id,tenant,id);
  for(const p of [xp,pp]){
   put("INSERT INTO file_hub_assets VALUES(?,?,?,?,'CLOUD_API','AVAILABLE',?,NULL,'a1')",tenant,p.assetId,p.fileName,p.extension,p.size);
   put("INSERT INTO file_hub_locations VALUES(?,?,?,?,?,1,'l1','drive')",tenant,p.assetId,p.extension,p.providerId,p.modifiedAt);
   put("INSERT INTO file_hub_relations VALUES(?,?,?,'DOCUMENT',?,?)",tenant,p.assetId,p.extension,id,p.extension);
  }
  const run=(slug=tenant,doc=id)=>m.repairArchivedRenOriginal({env},slug,doc,"qa actor");
  const before=all("SELECT * FROM accounting_documents"),line=all("SELECT * FROM accounting_document_lines");
  await assert.rejects(run("other"),/SCOPE/); assert.equal(steps,0);
  await assert.rejects(run(tenant,"wrong"),/SCOPE/);assert.equal(steps,0);
  inject=true;await assert.rejects(run(),/REVISION/);assert.deepEqual(all("SELECT * FROM accounting_documents"),before);inject=false;
  race=true;await assert.rejects(run(),/integer overflow/i);assert.deepEqual(all("SELECT * FROM accounting_documents"),before);race=false;
  assert.equal(all("SELECT is_resolved FROM accounting_document_issues WHERE id='party'")[0]!.is_resolved,0);
  const ok=await run();assert.equal(ok.status,"ARCHIVED_ORIGINAL_REVERIFIED");
  const after=all("SELECT * FROM accounting_documents")[0]!;
  assert.equal(after.party_tax_no,tax);assert.equal(after.party_company_id,firm);assert.equal(after.status,"REVIEW_REQUIRED");assert.equal(after.payable_total,233);
  assert.equal(JSON.parse(String(after.raw_metadata)).archivedOriginalPartyRepair.legacyTax,"3583005");
  assert.equal(JSON.parse(String(after.raw_metadata)).ublVerified,true);assert.equal(JSON.parse(String(after.raw_metadata)).keep,"private state");
  assert.deepEqual(all("SELECT * FROM accounting_document_lines"),line);
  assert.deepEqual(all("SELECT is_resolved FROM accounting_document_issues ORDER BY id").map(x=>x.is_resolved),[0,1]);
  assert.equal(all("SELECT * FROM stock_movements").length,0);assert.equal(all("SELECT * FROM accounting_ledger_entries").length,0);
  const count=steps;assert.equal((await run()).idempotent,true);assert.equal(steps,count);
 }finally{sq.close();}
});
test("the existing recovery route requires signed same-tenant manager, operator role and explicit approval for the archived branch",()=>{
 const s=readFileSync("src/e-belge-center-cloud.ts","utf8").split('app.post("/api/e-belge/documents/:id/recover-company-from-xml"')[1]!.split('app.post("/api/e-belge/documents/:id/reconcile"')[0]!;
 assert.match(s,/confirmed!==true/);assert.match(s,/repairArchivedOriginal===true/);assert.match(s,/operatorAccess\(c,"POST",body\)/);
 assert.match(s,/canManageOwnCompanyStorage\(user,slug\)/);
 assert.equal(canManageOwnCompanyStorage({role:"ADMIN",mainCompanySlug:"other"},tenant),false);
 assert.equal(canManageOwnCompanyStorage({role:"ACCOUNTING",mainCompanySlug:tenant},tenant),false);
});

test("fresh Google source copies verify exact bytes and same provider revision before and after",async()=>{
 const r=await build({entryPoints:[resolve("src/file-hub-cloud-oauth.ts")],bundle:true,platform:"node",format:"esm",write:false});
 const mod=await import("data:text/javascript;base64,"+Buffer.from(r.outputFiles[0]!.contents).toString("base64"));
 const b="%PDF-1.4\nOriginal test PDF content\n%%EOF\n",pin={providerId:"qa-fixed",fileName:"qa.pdf",mime:"application/pdf",modifiedAt:"2026-11-21T17:52:08.940Z",size:b.length,sha:createHash("sha256").update(b).digest("hex")};
 let step=0,attempt="good";const original=globalThis.fetch;
 globalThis.fetch=async (input,init)=>{
  step++;const u=new URL(String(input));
  assert.equal(init?.redirect,"manual","Workers must never use redirect:error or unbounded follow");
  const auth=new Headers(init?.headers).get("Authorization");
  if(u.origin==="https://drive.usercontent.google.com"){
   assert.equal(auth,null,"No OAuth bearer on a cross-origin media URL");
   return new Response(attempt==="bad-bytes"?b.replace("%%EOF","xxxxx"):b);
  }
  assert.equal(u.origin,"https://www.googleapis.com");assert.equal(u.pathname,"/drive/v3/files/qa-fixed");
  assert.equal(auth,"Bearer qa-transport");
  if(u.searchParams.get("alt")==="media"){
   const location=attempt==="off-domain"?"https://not-google.example/payload":"https://drive.usercontent.google.com/qa-media";
   return new Response(null,{status:302,headers:{Location:location}});
  }
  return Response.json({id:pin.providerId,name:pin.fileName,mimeType:pin.mime,modifiedTime:pin.modifiedAt,size:String(pin.size),sha256Checksum:pin.sha,headRevisionId:attempt==="race"&&step===4?"new":"rev",trashed:false});
 };
 try{
  assert.equal((await mod.downloadPinnedDriveOriginal("qa-transport",pin)).revision,"rev");assert.equal(step,4);
  attempt="race";step=0;await assert.rejects(mod.downloadPinnedDriveOriginal("qa-transport",pin),/PINNED_DRIVE_BYTES_MISMATCH/);
  attempt="bad-bytes";step=0;await assert.rejects(mod.downloadPinnedDriveOriginal("qa-transport",pin),/PINNED_DRIVE_BYTES_MISMATCH/);
  attempt="off-domain";step=0;await assert.rejects(mod.downloadPinnedDriveOriginal("qa-transport",pin),/PDF_READBACK_REDIRECT_DENIED/);assert.equal(step,2);
 }finally{globalThis.fetch=original;}
});
