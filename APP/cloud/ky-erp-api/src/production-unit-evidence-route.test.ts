import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {build} from "esbuild";
import {Hono} from "hono";
import {date,enc,ettn,fixture,other,pdf,root,tenant,xml} from "../qa/isnet-preaccept-fixture.ts";
import {validateOfficeArchiveXml} from "./isnet-office-archive-identity.ts";
import {productionUnitId} from "./production-unit-evidence-core.ts";

test("production evidence HTTP: original hashes and quantity, explicit approval, no source writes and no cross-tenant/replay",async()=>{
 const tmp=mkdtempSync(join(root,".office-intake-qa-")),out=join(tmp,"unit-evidence.mjs"), f=fixture();
 const oldFetch=globalThis.fetch;globalThis.fetch=async()=>{throw Error("NETWORK_DENIED")};
 const g=globalThis as typeof globalThis & {qaPinnedLegacy?:(c:any,scope:string,connection:string,pin:any)=>Promise<any>};
 try{
  const ts=await build({
    entryPoints:[join(root,"src/e-belge-center-cloud.ts")],outfile:out,bundle:true,platform:"node",format:"esm",packages:"external",logLevel:"silent",
    plugins:[{name:"qa-pinned-actor",setup(b){
     b.onResolve({filter:/^\.\/file-hub-cloud-oauth$/},args=>args.importer.endsWith("production-unit-evidence-route.ts")?{path:"legacy-pins",namespace:"qa-unit"}:undefined);
     b.onLoad({filter:/^legacy-pins$/,namespace:"qa-unit"},()=>({resolveDir:join(root,"src"),contents:
      "export {readFileHubAssetForMail} from './file-hub-cloud-oauth.ts'; export async function readPinnedDriveOriginal(...args){return globalThis.qaPinnedLegacy(...args)}"}));
     b.onResolve({filter:/^\.\/auth-cloud$/},args=>args.importer.endsWith("production-unit-evidence-route.ts")?{path:"auth",namespace:"qa-unit"}:undefined);
     b.onResolve({filter:/^\.\/e-belge-draft-routes$/},args=>args.importer.endsWith("production-unit-evidence-route.ts")?{path:"policy",namespace:"qa-unit"}:undefined);
     b.onLoad({filter:/^auth$/,namespace:"qa-unit"},()=>({contents:'export async function getAuthenticatedUser(c){return c.req.header("X-QA-Actor")?{id:c.req.header("X-QA-Actor"),role:"ADMIN"}:null;}'}));
     b.onLoad({filter:/^policy$/,namespace:"qa-unit"},()=>({contents:'export async function operatorAccess(c){return c.req.header("X-QA-Actor")?{tenant:c.req.header("X-KYERP-Tenant-Slug")}:null;}'}));
    }}]
  });
  assert.ok(ts);
  const {registerEBelgeCenterRoutes}=await import(pathToFileURL(out).href);
  const app=new Hono();registerEBelgeCenterRoutes(app as any);
  f.sql.exec("CREATE TABLE file_hub_cloud_connection_accounts(connection_id,main_company_slug,oauth_account_id);");
  f.sql.prepare("UPDATE main_companies SET tax_number=? WHERE slug=?").run("2345678901",tenant);
  f.sql.prepare("INSERT INTO companies(id,main_company_slug,name,tax_no,is_active,company_type) VALUES(?,?,?,?,1,'CUSTOMER')").run("party",tenant,"QA Buyer","1234567890");

  const real=enc(new TextDecoder().decode(xml()).replace('unitCode="C62"','unitCode="NIU"'));
  const entry={source:"INVOICE_OUT" as const,ettn},identity=validateOfficeArchiveXml(real,entry,"2345678901",date,date);
  const doc={documentId:"qa-doc-213"};
  for(const [id,extension,data] of [["asset-xml","XML",real],["asset-pdf","PDF",pdf]] as const){
   const key="qa-only/"+id, sha=createHash("sha256").update(new Uint8Array(data)).digest("hex");
   f.objects.set(key,data);
   f.sql.prepare("INSERT INTO file_hub_assets(id,main_company_slug,file_name,extension,mime_type,sha256,size_bytes,source_type,preview_storage_key,first_seen_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'ACCOUNTING_STAGING',?,?,?,?,?)").run(id,tenant,identity.no+"."+extension.toLowerCase(),extension,extension==="XML"?"application/xml":"application/pdf",sha,data.byteLength,key,date,date,date,date);
   f.sql.prepare("INSERT INTO file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,created_at,updated_at) VALUES(?,?,?,'DOCUMENT',?,?,?,?)").run("r-"+id,tenant,id,doc.documentId,extension,date,date);
  }
  f.sql.prepare("INSERT INTO accounting_documents(id,main_company_slug,direction,document_type,provider_type,source_type,status,document_no,uuid,issue_date,party_company_id,party_tax_no,xml_file_asset_id,pdf_file_asset_id,raw_metadata,created_at,updated_at) VALUES(?,?,'OUTGOING','GIDEN_FATURA','ISNET','ISNET_DIRECT','REVIEW_REQUIRED',?,?,?,?,?,'asset-xml','asset-pdf',?,?,?)").run(doc.documentId,tenant,identity.no,ettn,date,"party","1234567890",'{"ublVerified":true}',date,date);
  f.sql.prepare("INSERT INTO accounting_document_lines(id,main_company_slug,document_id,line_no,description,quantity,unit_code,created_at,updated_at) VALUES('qa-line',?,?,1,'QA service',2,'NIU',?,?)").run(tenant,doc.documentId,date,date);
  f.sql.exec("CREATE TABLE model_records(id,main_company_slug,company_id,customer_id,status,deleted_at); CREATE TABLE accounting_document_model_links(main_company_slug,document_id,document_line_id,model_id);");
  const line=f.sql.prepare("SELECT * FROM accounting_document_lines WHERE document_id=?").get(doc.documentId)!;
  f.sql.prepare("INSERT INTO model_records VALUES(?,?,?,NULL,'ACTIVE',NULL)").run("model",tenant,"party");
  const path="/api/e-belge/documents/"+doc.documentId+"/lines/"+line.id+"/production-unit-evidence";
  const go=async(method:string,scope=tenant,body?:object,actor=true,url=path,actorId="yes")=>{
   const h:Record<string,string>={"X-KYERP-Tenant-Slug":scope,"Content-Type":"application/json"};
   if(actor)h["X-QA-Actor"]=actorId;
   const p=await app.request(url,{method,headers:h,...(body?{body:JSON.stringify(body)}:{})},f.c.env);
   return {code:p.status,data:await p.json() as any};
  };
  assert.equal((await go("GET",tenant,undefined,false)).code,403);
  assert.equal((await go("GET")).code,409);
  f.sql.prepare("INSERT INTO accounting_document_model_links VALUES(?,?,?,?)").run(tenant,doc.documentId,line.id,"model");
  const source=await go("GET");assert.equal(source.code,200,JSON.stringify(source));assert.equal(source.data.data.verified,false);
  const {lineVersion,pdfSha,xmlSha,qty}=source.data.data;
  const body={pdfPrintedUnit:"ADET",pdfPrintedQuantity:qty,pdfSha,xmlSha,lineVersion,confirm:true};
  assert.equal((await go("PUT",tenant,{...body,confirm:false})).code,400);
  assert.equal((await go("PUT",tenant,{...body,pdfPrintedQuantity:qty+1})).code,409);
  assert.equal((await go("PUT",tenant,{...body,pdfSha:"0".repeat(64)})).code,409);
  assert.equal((await go("PUT",other,body)).code,409);
  const pdfRow=f.asset("PDF"),hashKey=String(pdfRow.preview_storage_key),old=f.objects.get(hashKey)!;
  f.objects.set(hashKey,enc("%PDF-1.4\nDIFFERENT\n%%EOF\n"));
  assert.equal((await go("PUT",tenant,body)).code,409);
  f.objects.set(hashKey,old);
  const previewPath="/api/production-center/production-unit-evidence/prepare",commitPath=previewPath.replace("prepare","confirm");
  const previewBody={documentNo:identity.no,lines:[{lineNo:1,qty,pdfSha,xmlSha,pdfPrintedUnit:"ADET",xmlUnit:"NIU"}]};
  const preview=()=>go("PUT",tenant,previewBody,true,previewPath);
  f.objects.delete(hashKey);
  const fileUnavailable=await preview();
  assert.equal(fileUnavailable.code,409);
  assert.equal(fileUnavailable.data.error.stage,"FILE_READ");
  assert.doesNotMatch(JSON.stringify(fileUnavailable),/MAIL_ATTACHMENT|qa-only/);
  f.objects.set(hashKey,enc("%PDF-1.4\nDIFFERENT\n%%EOF\n"));
  const wrongBytes=await preview();
  assert.equal(wrongBytes.code,409);
  assert.equal(wrongBytes.data.error.stage,"FILE_DIGEST");
  f.objects.set(hashKey,old);
  f.sql.exec("CREATE TRIGGER qa_preview_failure BEFORE INSERT ON json_store WHEN NEW.scope='PRODUCTION_UNIT_PREVIEW_V1' BEGIN SELECT RAISE(ABORT,'DO_NOT_PUBLICIZE_INTERNAL'); END");
  const storeFailure=await preview();
  assert.equal(storeFailure.code,409);
  assert.equal(storeFailure.data.error.stage,"PREVIEW_STORE");
  assert.doesNotMatch(JSON.stringify(storeFailure),/DO_NOT_PUBLICIZE_INTERNAL/);
  f.sql.exec("DROP TRIGGER qa_preview_failure");
  const prep=await preview();assert.equal(prep.code,200,JSON.stringify(prep));
  assert.equal(prep.data.data.rows[0].ettn,ettn);
  const doc2="qa-doc-two",line2="qa-line-two",otherEttn="2fa85f64-5717-4562-b3fc-2c963f66afa6",otherNo="QAF2026000000088";
  const xml2=enc(new TextDecoder().decode(real).replace(ettn,otherEttn).replace(identity.no,otherNo));
  function asset2(id:string,ext:string,bytes:ArrayBuffer){
   const sha=createHash("sha256").update(new Uint8Array(bytes)).digest("hex"),key="qa/"+id;
   f.objects.set(key,bytes);
   f.sql.prepare("INSERT INTO file_hub_assets(id,main_company_slug,file_name,extension,mime_type,sha256,size_bytes,source_type,preview_storage_key,first_seen_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'ACCOUNTING_STAGING',?,?,?,?,?)").run(id,tenant,otherNo+"."+ext.toLowerCase(),ext,ext==="XML"?"application/xml":"application/pdf",sha,bytes.byteLength,key,date,date,date,date);
   f.sql.prepare("INSERT INTO file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,created_at,updated_at) VALUES(?,?,?,'DOCUMENT',?,?,?,?)").run("rel-"+id,tenant,id,doc2,ext,date,date);
   return sha;
  }
  const xmlSha2=asset2("xml2","XML",xml2),pdfSha2=asset2("pdf2","PDF",enc("%PDF-1.4\n22 instance\n%%EOF\n"));
  f.sql.prepare("INSERT INTO accounting_documents(id,main_company_slug,direction,document_type,provider_type,source_type,status,document_no,uuid,issue_date,party_company_id,party_tax_no,xml_file_asset_id,pdf_file_asset_id,raw_metadata,created_at,updated_at) VALUES(?,?,'OUTGOING','GIDEN_FATURA','ISNET','ISNET_DIRECT','REVIEW_REQUIRED',?,?,?,?,?,'xml2','pdf2',?,?,?)").run(doc2,tenant,otherNo,otherEttn,date,"party","1234567890",'{"ublVerified":true}',date,date);
  f.sql.prepare("INSERT INTO accounting_document_lines(id,main_company_slug,document_id,line_no,description,quantity,unit_code,created_at,updated_at) VALUES(?,?,?,1,'QA service',2,'NIU',?,?)").run(line2,tenant,doc2,date,date);
  f.sql.prepare("INSERT INTO accounting_document_model_links VALUES(?,?,?,?)").run(tenant,doc2,line2,"model");
  const previewBody2={documentNo:otherNo,lines:[{...previewBody.lines[0]!,xmlSha:xmlSha2,pdfSha:pdfSha2}]};
  const preview2=()=>go("PUT",tenant,previewBody2,true,previewPath);
  const prep2=await preview2();assert.equal(prep2.code,200,JSON.stringify(prep2));
  const bad=await go("PUT",tenant,{...previewBody2,lines:[{...previewBody2.lines[0],qty:25}]},true,previewPath);assert.equal(bad.code,409);assert.equal(bad.data.error.stage,"MANIFEST_MATCH");
  const request=(tokens:string[])=>({tokens,confirm:true,fingerprint:createHash("sha256").update(JSON.stringify(tokens)).digest("hex")});
  const val=[prep.data.data.token,prep2.data.data.token],commit=(data=request(val),scope=tenant,actor="yes")=>go("PUT",scope,data,true,commitPath,actor);
  const count=()=>Number(f.sql.prepare("SELECT COUNT(*) n FROM json_store WHERE scope='PRODUCTION_UNIT_EVIDENCE_V1'").get()!.n);
  assert.equal(count(),0);
  assert.equal((await commit({...request(val),fingerprint:"0".repeat(64)})).code,409);
  assert.equal((await commit(request(val),other)).code,409);
  assert.equal((await commit(request(val),tenant,"another-operator")).code,409);
  const duplicate=await preview();assert.equal(duplicate.code,200);
  assert.equal((await commit(request([val[0],duplicate.data.data.token]))).code,409);
  f.sql.prepare("INSERT INTO model_records VALUES(?,?,?,NULL,'ACTIVE',NULL)").run("model-new",tenant,"party");
  f.sql.prepare("UPDATE accounting_document_model_links SET model_id='model-new' WHERE document_id=?").run(doc2);
  assert.equal((await commit()).code,409);assert.equal(count(),0);
  f.sql.prepare("UPDATE accounting_document_model_links SET model_id='model' WHERE document_id=?").run(doc2);
  f.sql.prepare("UPDATE file_hub_assets SET updated_at='revision-two' WHERE id='pdf2'").run();
  assert.equal((await commit()).code,409);assert.equal(count(),0);
  const refresh=await preview2();assert.equal(refresh.code,200);
  val[1]=refresh.data.data.token;
  const committed=await commit();assert.equal(committed.code,200,JSON.stringify(committed));assert.equal(committed.data.data.lines,2);
  const initialProofs=f.sql.prepare("SELECT id, data, updated_at FROM json_store WHERE scope='PRODUCTION_UNIT_EVIDENCE_V1' ORDER BY id").all();
  assert.equal((await commit()).code,200);assert.equal(count(),2);
  assert.deepEqual(f.sql.prepare("SELECT id, data, updated_at FROM json_store WHERE scope='PRODUCTION_UNIT_EVIDENCE_V1' ORDER BY id").all(),initialProofs);
  assert.equal(f.sql.prepare("SELECT unit_code FROM accounting_document_lines WHERE id=?").get(line2)!.unit_code,"NIU");
  f.sql.prepare("DELETE FROM json_store WHERE scope='PRODUCTION_UNIT_EVIDENCE_V1'").run();
  const first=await go("PUT",tenant,body);
  assert.equal(first.code,200,JSON.stringify(first));assert.equal(first.data.data.alreadyVerified,false);
  const repeated=await go("PUT",tenant,body);assert.equal(repeated.code,200);assert.equal(repeated.data.data.alreadyVerified,true);
  const keys=f.sql.prepare("SELECT COUNT(*) n FROM json_store WHERE id=?").get(productionUnitId(tenant,doc.documentId,String(line.id)))!;
  assert.equal(keys.n,1);
  const after=f.sql.prepare("SELECT * FROM accounting_document_lines WHERE id=?").get(line.id)!;
  assert.deepEqual(after,line);assert.equal(after.unit_code,"NIU");assert.equal(f.count("accounting_ledger_entries"),0);assert.equal(f.count("stock_movements"),0);
  f.sql.prepare("UPDATE file_hub_assets SET updated_at='revision-change' WHERE id=?").run(pdfRow.id);
  const changed=await go("GET");assert.equal(changed.code,200);assert.equal(changed.data.data.verified,false);
  // Legacy FILE_HUB_XML pair: no stored SHA, exact primary and an external revision recheck.
  f.sql.exec("DELETE FROM json_store WHERE scope='PRODUCTION_UNIT_EVIDENCE_V1'");
  f.sql.prepare("UPDATE accounting_documents SET provider_type='MANUAL',source_type='FILE_HUB_XML' WHERE id=?").run(doc2);
  f.sql.prepare("INSERT INTO file_hub_connections(id,main_company_slug,provider_type,name,created_at,updated_at) VALUES(?,?,'GOOGLE_DRIVE','QA Drive',?,?)").run("legacy-drive",tenant,date,date);
  f.sql.prepare("INSERT INTO file_hub_cloud_connection_accounts VALUES(?,?,?)").run("legacy-drive",tenant,"account-qa");
  const legacyBytes=new Map<string,ArrayBuffer>(), revisions=new Map<string,string>();
  for(const [assetId,data] of [["xml2",xml2],["pdf2",f.objects.get("qa/pdf2")!]] as const){
   legacyBytes.set(assetId,data);revisions.set(assetId,"revision-1");
   f.sql.prepare("UPDATE file_hub_assets SET source_type='CLOUD_API',logical_key=?,sha256=NULL WHERE id=?").run("GOOGLE_DRIVE:legacy-drive:"+assetId,assetId);
   f.sql.prepare("INSERT INTO file_hub_locations(id,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,provider_modified_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,'legacy-drive',?,?,?,?,?,?)").run("loc-"+assetId,tenant,assetId,assetId,"QA/"+assetId,date,date,date,date);
  }
  let beforeSave:(()=>void)|undefined;
  g.qaPinnedLegacy=async(_ctx,scope,connection,pin)=>{
   assert.equal(scope,tenant);assert.equal(connection,"legacy-drive");
   const bytes=legacyBytes.get(pin.providerId);
   if(!bytes||createHash("sha256").update(new Uint8Array(bytes)).digest("hex")!==pin.sha)throw Error("WRONG_PROVIDER_HASH");
   beforeSave?.();
   return{bytes,revision:revisions.get(pin.providerId)};
  };
  const p2=await preview2();assert.equal(p2.code,200,JSON.stringify(p2));
  const c2=()=>commit(request([p2.data.data.token]));
  revisions.set("pdf2","revision-2");
  assert.equal((await c2()).code,409);assert.equal(count(),0);
  revisions.set("pdf2","revision-1");
  beforeSave=()=>{f.sql.prepare("UPDATE file_hub_locations SET updated_at='loc-race' WHERE id='loc-pdf2'").run();};
  assert.equal((await c2()).code,409);assert.equal(count(),0);
  beforeSave=undefined;
  f.sql.prepare("UPDATE file_hub_locations SET updated_at=? WHERE id='loc-pdf2'").run(date);
  const finalized=await c2();assert.equal(finalized.code,200,JSON.stringify(finalized));assert.equal(count(),1);
  const saved=f.sql.prepare("SELECT data FROM json_store WHERE scope='PRODUCTION_UNIT_EVIDENCE_V1'").get()!;
  const r=JSON.parse(String(saved.data));assert.equal(r.version,2);assert.equal(r.pdfPin.revision,"revision-1");
  assert.equal(f.sql.prepare("SELECT sha256 FROM file_hub_assets WHERE id='pdf2'").get()!.sha256,null);
  assert.equal(f.sql.prepare("SELECT unit_code FROM accounting_document_lines WHERE id=?").get(line2)!.unit_code,"NIU");
  assert.equal(f.count("accounting_ledger_entries"),0);assert.equal(f.count("stock_movements"),0);
 }finally{delete g.qaPinnedLegacy;globalThis.fetch=oldFetch;f.sql.close();rmSync(tmp,{recursive:true,force:true})}
});
