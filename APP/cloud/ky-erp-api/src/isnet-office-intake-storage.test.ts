// Exact production intake function, isolated real SQLite + byte-preserving R2 substitute.
// No Worker routes, secrets, remote DB, provider calls, or production writes.
import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {build} from "esbuild";
import {validateOfficeArchiveXml} from "./isnet-office-archive-identity.ts";
const root=fileURLToPath(new URL("../",import.meta.url));
const tenant="qa-only-a",other="qa-only-b",date="2026-12-01";
const ettn="abcdef12-abcd-4abc-8def-abcdef123456";
const enc=(s:string)=>new TextEncoder().encode(s).buffer;
const xml=(note="QA original",kind="Invoice")=>{
 const u="urn:oasis:names:specification:ubl:schema:xsd:",inv=kind==="Invoice";
 const party=(tag:string,tax:string,name:string)=>'<cac:'+tag+'><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">'+tax+'</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>'+name+'</cbc:Name></cac:PartyName></cac:Party></cac:'+tag+'>';
 return enc('<'+kind+' xmlns="'+u+kind+'-2" xmlns:cac="'+u+'CommonAggregateComponents-2" xmlns:cbc="'+u+'CommonBasicComponents-2"><cbc:ID>QA12026000000001</cbc:ID><cbc:UUID>'+ettn+'</cbc:UUID><cbc:IssueDate>'+date+'</cbc:IssueDate><cbc:Note>'+note+'</cbc:Note>'+party(inv?"AccountingSupplierParty":"DespatchSupplierParty","2345678901","QA Supplier")+party(inv?"AccountingCustomerParty":"DeliveryCustomerParty","1234567890","QA Buyer")+(inv?'<cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode><cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode><cac:LegalMonetaryTotal><cbc:LineExtensionAmount>20</cbc:LineExtensionAmount><cbc:PayableAmount>20</cbc:PayableAmount></cac:LegalMonetaryTotal><cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="C62">2</cbc:InvoicedQuantity><cbc:LineExtensionAmount>20</cbc:LineExtensionAmount><cac:Item><cbc:Name>QA service</cbc:Name></cac:Item><cac:Price><cbc:PriceAmount>10</cbc:PriceAmount></cac:Price></cac:InvoiceLine>':'<cac:DespatchLine><cbc:ID>1</cbc:ID><cbc:DeliveredQuantity unitCode="C62">2</cbc:DeliveredQuantity><cac:Item><cbc:Name>QA service</cbc:Name></cac:Item></cac:DespatchLine>')+'</'+kind+'>');
};
const pdf=enc("%PDF-1.4\nQA original\n%%EOF\n"),changedPdf=enc("%PDF-1.4\nQA changed!\n%%EOF\n");
function fixture(){
 const sql=new DatabaseSync(":memory:");
 for(const name of ["0030_file_hub_multistorage.sql","0034_accounting_document_core.sql","0036_accounting_document_archive_queue.sql"])sql.exec(readFileSync(join(root,"migrations",name),"utf8"));
 sql.exec(`CREATE TABLE main_companies(slug TEXT PRIMARY KEY,name TEXT,tax_number TEXT);
 INSERT INTO main_companies VALUES('${tenant}','QA Buyer','1234567890'),('${other}','QA Buyer B','1234567890');
 CREATE TABLE companies(id TEXT PRIMARY KEY,main_company_slug TEXT,name TEXT,normalized_name TEXT,company_type TEXT,type TEXT,tax_no TEXT,tax_office TEXT,phone TEXT,email TEXT,address TEXT,current_balance REAL,opening_balance REAL,default_record_type TEXT,is_active INTEGER,supplier_debt_tracking INTEGER,customer_receivable_tracking INTEGER,payment_mode TEXT,vat_tracking_enabled INTEGER,created_at TEXT,updated_at TEXT,deleted_at TEXT);
 CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,file_name TEXT,data TEXT,created_at TEXT,updated_at TEXT);
 `);
 for(const scope of [tenant,other])sql.prepare("INSERT INTO json_store VALUES(?,?,?,?,?,?,?)").run('ISNET_OFFICE_AUTOMATION_V1:'+scope,'ISNET_OFFICE_AUTOMATION_V1',scope,'period',JSON.stringify({startDate:date}),date,date);
 const DB={prepare(q:string){const bind=(...args:any[])=>({q,args,first:async()=>sql.prepare(q).get(...args)??null,all:async()=>({results:sql.prepare(q).all(...args)}),run:async()=>({meta:{changes:Number(sql.prepare(q).run(...args).changes)}})});return {...bind(),bind}},async batch(stmts:any[]){sql.exec("BEGIN IMMEDIATE");try{const out=[];for(const s of stmts)out.push(/^SELECT/i.test(s.q)?{results:sql.prepare(s.q).all(...s.args)}:{meta:{changes:Number(sql.prepare(s.q).run(...s.args).changes)}});sql.exec("COMMIT");return out}catch(e){sql.exec("ROLLBACK");throw e}}};
 const objects=new Map<string,ArrayBuffer>();let puts=0;
 const FILES={async put(key:string,data:ArrayBuffer){puts++;objects.set(key,data.slice(0))},async get(key:string){const data=objects.get(key);return data?{arrayBuffer:async()=>data.slice(0)}:null}};
 const count=(t:string,scope=tenant)=>Number(sql.prepare("SELECT count(*) n FROM "+t+" WHERE main_company_slug=?").get(scope)!.n);
 const doc=()=>sql.prepare("SELECT * FROM accounting_documents WHERE main_company_slug=?").get(tenant)!;
 const asset=(ext:string)=>sql.prepare("SELECT * FROM file_hub_assets WHERE main_company_slug=? AND extension=?").get(tenant,ext)!;
 return {sql,c:{env:{DB,FILES}},objects,count,doc,asset,puts:()=>puts};
}
test("production intake storage path: invoice and dispatch, repeat, PDF completion, conflict and tenant isolation",async()=>{
 const dir=mkdtempSync(join(root,".office-intake-qa-"));
 const out=join(dir,"entry.mjs");
 try{
  await build({entryPoints:[join(root,"src/e-belge-center-cloud.ts")],outfile:out,bundle:true,platform:"node",format:"esm",packages:"external",logLevel:"silent"});
  const {ingestVerifiedOfficeEBelge:ingest}=await import(pathToFileURL(out).href);
  globalThis.fetch=async()=>{throw Error('NETWORK_DENIED')};
  for(const kind of ["Invoice","DespatchAdvice"]){
   const f=fixture();
   try{
    const source=kind==="Invoice"?"INVOICE_IN":"DISPATCH_IN",entry={source,ettn},original=xml("QA original",kind);
    const identity=validateOfficeArchiveXml(original,entry as any,"1234567890",date,date);
    const input={entry,identity,xml:original,pdf:null};
    const first=await ingest(f.c,tenant,input);
    assert.equal(first.existing,false);assert.equal(first.pdf,false);assert.equal(first.pdfReviewCode,"INTAKE_PDF_MISSING");assert.equal(JSON.parse(String(f.doc().raw_metadata)).officePdfReviewCode,"INTAKE_PDF_MISSING");
    assert.equal(f.count("accounting_documents"),1);assert.equal(f.count("accounting_document_lines"),1);assert.equal(f.count("file_hub_relations"),1);assert.equal(f.count("accounting_document_archive_jobs"),1);
    assert.equal(f.doc().status,"REVIEW_REQUIRED");assert.equal(f.doc().posted_at,null);assert.equal(JSON.parse(String(f.doc().raw_metadata)).officeDirectIntakePending,false);
    assert.deepEqual(f.objects.get(String(f.asset("XML").preview_storage_key)),original);
    const complete=await ingest(f.c,tenant,{...input,pdf});assert.equal(complete.documentId,first.documentId);assert.equal(complete.existing,true);assert.equal(complete.pdf,true);assert.equal(complete.pdfVerification,"PROVIDER_MATCH");assert.equal(JSON.parse(String(f.doc().raw_metadata)).officePdfReviewCode,"");
    assert.equal(f.count("file_hub_assets"),2);assert.equal(f.count("file_hub_relations"),2);assert.equal(f.count("accounting_document_archive_jobs"),2);
    assert.deepEqual(f.objects.get(String(f.asset("PDF").preview_storage_key)),pdf);
    const repeated=await ingest(f.c,tenant,{...input,pdf,strictPdf:true});assert.equal(repeated.documentId,first.documentId);assert.equal(repeated.pdf,true);assert.equal(f.puts(),2);const readback=await ingest(f.c,tenant,input);assert.equal(readback.pdf,true);assert.equal(readback.pdfVerification,"READBACK_ONLY");
    const conflict=await ingest(f.c,tenant,{...input,pdf:changedPdf});assert.equal(conflict.pdf,false);assert.equal(conflict.pdfReviewCode,"INTAKE_PDF_ORIGINAL_CONFLICT");assert.equal(JSON.parse(String(f.doc().raw_metadata)).officePdfReviewCode,"INTAKE_PDF_ORIGINAL_CONFLICT");const absentProvider=await ingest(f.c,tenant,input);assert.equal(absentProvider.pdf,false);assert.equal(absentProvider.pdfReviewCode,"INTAKE_PDF_ORIGINAL_CONFLICT");
    await assert.rejects(ingest(f.c,tenant,{...input,pdf:changedPdf,strictPdf:true}),/INTAKE_PDF_ORIGINAL_CONFLICT/);
    await assert.rejects(ingest(f.c,tenant,{...input,xml:xml("QA changed",kind)}),e=>(e as any).code==="INTAKE_ORIGINAL_CONFLICT");
    assert.equal(f.puts(),2);assert.deepEqual(f.objects.get(String(f.asset("PDF").preview_storage_key)),pdf);
    const key=String(f.asset("PDF").preview_storage_key);f.objects.delete(key);
    const unavailable=await ingest(f.c,tenant,{...input,pdf});assert.equal(unavailable.pdf,false);assert.equal(unavailable.pdfReviewCode,"INTAKE_PDF_READBACK_FAILED");assert.equal(f.puts(),2);
    f.objects.set(key,pdf);
    const heldAfterReadError=await ingest(f.c,tenant,input);assert.equal(heldAfterReadError.pdf,false);assert.equal(heldAfterReadError.pdfReviewCode,"INTAKE_PDF_ORIGINAL_CONFLICT");
    const recovered=await ingest(f.c,tenant,{...input,pdf});assert.equal(recovered.pdf,true);assert.equal(recovered.pdfVerification,"PROVIDER_MATCH");assert.equal(JSON.parse(String(f.doc().raw_metadata)).officePdfReviewCode,"");
    const invalid=await ingest(f.c,tenant,{...input,pdf:enc("<html>not pdf</html>")});assert.equal(invalid.pdfReviewCode,"INTAKE_PDF_FORMAT_REVIEW");assert.equal(invalid.pdf,false);assert.equal(f.puts(),2);assert.equal((await ingest(f.c,tenant,{...input,pdf})).pdf,true);
    await assert.rejects(ingest(f.c,tenant,{...input,identity:{...identity,date:"2026-11-30"}}),e=>(e as any).code==="DOCUMENT_BEFORE_START");
    await assert.rejects(ingest(f.c,tenant,{...input,identity:{...identity,no:"MISMATCH"}}),e=>(e as any).code==="INTAKE_XML_REVIEW"&&(e as any).reviewReasons.includes("DOCUMENT_NUMBER_MISMATCH"));
    console.log("PDF_MATRIX_7_PASS "+kind+" strict_same,strict_conflict,non_strict_conflict,non_strict_unavailable,xml_conflict,number_mismatch,before_start");
    const separate=await ingest(f.c,other,{...input,pdf});assert.notEqual(separate.documentId,first.documentId);assert.equal(f.count("accounting_documents",other),1);
    assert.equal(f.count("accounting_documents"),1);assert.equal(f.count("accounting_document_lines"),1);assert.equal(f.count("accounting_ledger_entries"),0);assert.equal(f.count("accounting_ledger_entries",other),0);
    assert.equal(f.count("accounting_document_archive_jobs"),2);assert.equal(f.sql.prepare("SELECT count(*) n FROM accounting_document_archive_jobs WHERE status<>'PENDING'").get()!.n,0);
   }finally{f.sql.close()}
  }
 }finally{rmSync(dir,{recursive:true,force:true})}
});
