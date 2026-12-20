// Exact production intake function, isolated real SQLite + byte-preserving R2 substitute.
// No Worker routes, secrets, remote DB, provider calls, or production writes.
import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {build} from "esbuild";
import {officePairSha} from "./isnet-office-strict-pair.ts";
import {authorizeOfficeDevice,heartbeatOfficeDevice,officeRegistry} from "./isnet-office-coordinator.ts";
import {queueOfficeReadJob,officeReadTick,getOfficeReadDifference,authorizeOfficeReadIntake} from "./isnet-office-read-jobs.ts";
import {maybeQueueOfficeDirectIntake,officeIntakeTick,acceptOfficeIntakeDocument,getOfficeIntakeJob} from "./isnet-office-intake-jobs.ts";
import {validateOfficeArchiveXml} from "./isnet-office-archive-identity.ts";
import {root,tenant,other,date,ettn,enc,xml,pdf,changedPdf,fixture} from "../qa/isnet-preaccept-fixture.ts";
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

test("strict single ETTN: actual canonical engine and atomic receipt; no legacy side effects",async(t)=>{
 const dir=mkdtempSync(join(root,".office-intake-qa-")),out=join(dir,"strict.mjs");
 try{
  await build({entryPoints:[join(root,"src/e-belge-center-cloud.ts")],outfile:out,bundle:true,platform:"node",format:"esm",packages:"external",logLevel:"silent"});
  const {ingestVerifiedOfficeEBelge:ingest}=await import(pathToFileURL(out).href);
  const originalFetch=globalThis.fetch;let networkCalls=0;globalThis.fetch=async()=>{networkCalls++;throw Error("NETWORK_DENIED")};
  const setup=async(kind:string)=>{
   const f=fixture(),now=Date.now(),token="a".repeat(43),tax="1234567890",source=kind==="Invoice"?"INVOICE_OUT":"DISPATCH_IN";
   if(source==="INVOICE_OUT")f.sql.prepare("UPDATE main_companies SET tax_number=? WHERE slug=?").run("2345678901",tenant);
   const owner=source==="INVOICE_OUT"?"2345678901":tax;
   const registry=officeRegistry(JSON.stringify([{tenant,deviceId:"PC1",enabled:true,secretHash:await officePairSha(token),allowedIp:"8.8.8.8"}]));
   const device=await authorizeOfficeDevice(registry,{tenant,deviceId:"PC1",instanceId:crypto.randomUUID(),presentedSecret:token,trustedEdgeIp:"8.8.8.8"});
   const lease=(await heartbeatOfficeDevice(f.c.env.DB as any,device,now)).lease!;
   const db=f.c.env.DB as any,job=(await queueOfficeReadJob(db,tenant,{from:date,to:date,sources:[source]},now))!;
   const company=(await officeReadTick(db,lease,null,now))!,page=(await officeReadTick(db,lease,{...company,ok:true,companyVerified:true},now))!;
   await officeReadTick(db,lease,{...page,ok:true,total:1,ids:[ettn]},now);
   const diff=(await getOfficeReadDifference(db,tenant,now))!;
   await authorizeOfficeReadIntake(db,tenant,job.id,diff.fingerprint,now,{source,ettn});
   await maybeQueueOfficeDirectIntake(db,lease,now);
   const task=(await officeIntakeTick(db,lease,now)).task!;
   assert.equal(task.strictOriginalPair,true);assert.equal(task.ettn,ettn);
   const original=xml("QA strict original",kind),identity=validateOfficeArchiveXml(original,{source,ettn},owner,date,date);
   const pair={version:1,jobId:task.jobId,fence:task.fence,source,ettn,date,documentNo:identity.no,taxHash:await officePairSha(owner),xmlSha256:await officePairSha(original),pdfSha256:await officePairSha(pdf)};
   const form=()=>{const m=new FormData();for(const k of ["jobId","source","ettn","fence"] as const)m.set(k,String(task[k]));m.set("result","OK");m.set("pdfState","AVAILABLE");m.set("xml",new Blob([original],{type:"application/xml"}),"original.xml");m.set("pdf",new Blob([pdf],{type:"application/pdf"}),"original.pdf");m.set("originalPairProof",JSON.stringify(pair));m.set("qrPdfSha256",pair.pdfSha256);m.set("qrText",JSON.stringify({vkntckn:"2345678901",avkntckn:"1234567890",no:identity.no,tarih:date,ettn}));return m;};
   const accept=(m:FormData,l=lease)=>acceptOfficeIntakeDocument(db,l,m,input=>ingest(f.c,l.tenant,input),now);
   const zero=()=>{for(const n of ["accounting_documents","accounting_document_lines","file_hub_assets","file_hub_relations","accounting_document_archive_jobs","accounting_document_issues","accounting_ledger_entries","companies","stock_movements","accounting_physical_operations"])assert.equal(f.count(n),0,n);assert.equal(f.count("accounting_documents",other),0);};
   const verify=async()=>{assert.equal(f.count("accounting_documents"),1);assert.equal(f.count("accounting_document_lines"),1);assert.equal(f.count("file_hub_assets"),2);assert.equal(f.count("file_hub_relations"),2);assert.equal(f.count("accounting_document_archive_jobs"),0);assert.equal(f.count("companies"),0);assert.equal(f.count("accounting_ledger_entries"),0);assert.equal(f.count("stock_movements"),0);assert.equal(f.count("accounting_physical_operations"),0);assert.equal(f.count("accounting_documents",other),0);assert.equal(f.doc().posted_at,null);assert.equal(f.doc().status,"REVIEW_REQUIRED");assert.equal(String(f.doc().uuid).toLowerCase(),ettn);for(const ext of ["XML","PDF"]){const a=f.asset(ext);assert.equal(a.sha256,ext==="XML"?pair.xmlSha256:pair.pdfSha256);assert.equal(await officePairSha(f.objects.get(String(a.preview_storage_key))!),a.sha256)}const receipt=(await getOfficeIntakeJob(db,tenant))!;assert.equal(receipt.state,"COMPLETE");assert.equal(receipt.registered,1);assert.equal(receipt.pdfMatched,1);assert.equal(receipt.strictPairReceipt?.ettn,ettn);assert.equal(receipt.strictPairReceipt?.pdfSha256,pair.pdfSha256);assert.equal(receipt.claimPending,false);assert.equal(f.objects.size,2);return receipt;};
   return {...f,lease,task,form,pair,accept,zero,verify,db};
  };
  try{
   for(const kind of ["Invoice","DespatchAdvice"])await t.test("good "+kind+" pair, repeat rejected, single receipt",async()=>{const f=await setup(kind);try{const a=await f.accept(f.form());assert.equal(a?.state,"COMPLETE");const receipt=await f.verify();await assert.rejects(f.accept(f.form()),/INTAKE_CLAIM_UNAVAILABLE/);assert.deepEqual(await f.verify(),receipt);assert.equal(f.puts(),2)}finally{f.sql.close()}});
   for(const mode of ["missing-pdf","bad-pdf","hash","xml-hash","wrong-tenant-proof","wrong-ettn-proof","wrong-pdf-qr","wrong-pdf-qr-company","missing-pdf-qr","wrong-qr-hash","old-agent","provider-timeout","wrong-fence","wrong-tenant"])await t.test(mode+" no persistent side effect",async()=>{
    const f=await setup("Invoice");try{const m=f.form();
     if(mode==="missing-pdf")m.delete("pdf");
     if(mode==="bad-pdf")m.set("pdf",new Blob(["<html>bad</html>"],{type:"application/pdf"}),"bad.pdf");
     if(mode==="hash")m.set("pdf",new Blob([changedPdf],{type:"application/pdf"}),"other.pdf");
     if(mode==="xml-hash")m.set("originalPairProof",JSON.stringify({...f.pair,xmlSha256:"a".repeat(64)}));
     if(mode==="wrong-tenant-proof")m.set("originalPairProof",JSON.stringify({...f.pair,taxHash:await officePairSha("9999999999")}));
     if(mode==="wrong-ettn-proof")m.set("originalPairProof",JSON.stringify({...f.pair,ettn:crypto.randomUUID()}));
     if(mode==="wrong-pdf-qr")m.set("qrText",JSON.stringify({...JSON.parse(String(m.get("qrText"))),ettn:crypto.randomUUID()}));
     if(mode==="wrong-pdf-qr-company")m.set("qrText",JSON.stringify({...JSON.parse(String(m.get("qrText"))),vkntckn:"9999999999"}));
     if(mode==="missing-pdf-qr")m.delete("qrText");
     if(mode==="wrong-qr-hash")m.set("qrPdfSha256","b".repeat(64));
     if(mode==="old-agent")m.delete("originalPairProof");
     if(mode==="provider-timeout"){m.set("result","FAILED");m.set("errorCode","NETWORK_TIMEOUT");}
     if(mode==="wrong-fence"){m.set("fence",crypto.randomUUID());await assert.rejects(f.accept(m),/INTAKE_TASK_MISMATCH/)}
     else if(mode==="wrong-tenant")await assert.rejects(f.accept(m,{...f.lease,tenant:other}),/INTAKE_CLAIM_UNAVAILABLE/);
     else {const a=await f.accept(m);assert.equal(a?.state,"REVIEW_REQUIRED");assert.equal(a?.processed,0);assert.equal(a?.registered,0);assert.equal(a?.strictPairReceipt,null);assert.equal(a?.claimPending,false);assert.equal((await officeIntakeTick(f.db,f.lease)).task,null)}
     f.zero();assert.equal(f.puts(),0);assert.equal(f.objects.size,0);
    }finally{f.sql.close()}
   });
   for(const mode of ["timeout","corrupt"])await t.test("temporary R2 "+mode+" no canonical writes",async()=>{const f=await setup("Invoice");try{f.setStorage(mode);const a=await f.accept(f.form());assert.equal(a?.state,"REVIEW_REQUIRED");assert.equal(a?.registered,0);assert.equal(a?.strictPairReceipt,null);f.zero();assert.equal(f.objects.size,0)}finally{f.sql.close()}});
   await t.test("duplicate inserted after approval is not overwritten",async()=>{const f=await setup("Invoice");try{f.sql.prepare("INSERT INTO accounting_documents(id,main_company_slug,uuid,document_no,issue_date,direction,document_type,provider_type,provider_document_id,party_tax_no,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run("prior",tenant,ettn.toUpperCase(),"QA12026000000001",date,"OUTGOING","GIDEN_FATURA","ISNET",ettn,"1234567890",date,date);const a=await f.accept(f.form());assert.equal(a?.registered,0);assert.equal(a?.strictPairReceipt,null);assert.equal(f.count("accounting_documents"),1);assert.equal(f.doc().id,"prior");assert.equal(f.count("file_hub_assets"),0);assert.equal(f.puts(),0)}finally{f.sql.close()}});
   await t.test("two concurrent submissions, one receipt",async()=>{const f=await setup("Invoice");try{const r=await Promise.allSettled([f.accept(f.form()),f.accept(f.form())]);assert.equal(r.filter(x=>x.status==="fulfilled").length,1);assert.equal(r.filter(x=>x.status==="rejected").length,1);await f.verify();assert.equal(f.puts(),2)}finally{f.sql.close()}});
   await t.test("D1 rollback and ambiguous failure leave only unlinked temporary originals; no retry",async()=>{for(const mode of ["rollback","timeout-before"]){const f=await setup("Invoice");try{f.setBatch(mode);await assert.rejects(f.accept(f.form()),/INTAKE_RESULT_UNCERTAIN/);f.zero();assert.equal(f.objects.size,2);const receipt=await getOfficeIntakeJob(f.db,tenant);assert.equal(receipt?.strictPairReceipt,null);assert.equal(receipt?.claimPending,true);assert.equal((await officeIntakeTick(f.db,f.lease,Date.now()+360000)).task,null);await assert.rejects(f.accept(f.form()),/INTAKE_CLAIM_UNAVAILABLE/);assert.equal(f.puts(),2)}finally{f.sql.close()}}});
   await t.test("lost D1 response after commit is read back, not retried",async()=>{const f=await setup("Invoice");try{f.setBatch("timeout-after");const a=await f.accept(f.form());assert.equal(a?.registered,1);await f.verify();await assert.rejects(f.accept(f.form()),/INTAKE_CLAIM_UNAVAILABLE/);assert.equal(f.puts(),2)}finally{f.sql.close()}});
   assert.equal(networkCalls,0);
  }finally{globalThis.fetch=originalFetch}
 }finally{rmSync(dir,{recursive:true,force:true})}
});

test("file intake keeps a zero-quantity fee for review and verifies the next original without posting",async()=>{
 const dir=mkdtempSync(join(root,".office-intake-qa-")),out=join(dir,"split.mjs");
 try{
  await build({entryPoints:[join(root,"src/e-belge-center-cloud.ts")],outfile:out,bundle:true,platform:"node",format:"esm",packages:"external",logLevel:"silent"});
  const {ingestVerifiedOfficeEBelge:ingest}=await import(pathToFileURL(out).href);
  const f=fixture(),now=Date.now(),second="abcdef13-abcd-4abc-8def-abcdef123456",token="a".repeat(43),tax="1234567890";
  try{
   const registry=officeRegistry(JSON.stringify([{tenant,deviceId:"PC1",enabled:true,secretHash:await officePairSha(token),allowedIp:"8.8.8.8"}]));
   const device=await authorizeOfficeDevice(registry,{tenant,deviceId:"PC1",instanceId:crypto.randomUUID(),presentedSecret:token,trustedEdgeIp:"8.8.8.8"});
   const lease=(await heartbeatOfficeDevice(f.c.env.DB as any,device,now)).lease!;
   const ids=[ettn,second],source="INVOICE_IN";
   await queueOfficeReadJob(f.c.env.DB as any,tenant,{from:date,to:date,sources:[source],autoArchive:true,directIntake:true},now);
   const company=(await officeReadTick(f.c.env.DB as any,lease,null,now))!,page=(await officeReadTick(f.c.env.DB as any,lease,{...company,ok:true,companyVerified:true},now))!;
   assert.equal(await officeReadTick(f.c.env.DB as any,lease,{...page,ok:true,total:2,ids},now),null);
   await maybeQueueOfficeDirectIntake(f.c.env.DB as any,lease,now);
   const fee=enc(new TextDecoder().decode(xml("QA late fee")).replace(">2</cbc:InvoicedQuantity>",">0</cbc:InvoicedQuantity>").replace(">10</cbc:PriceAmount>",">0</cbc:PriceAmount>"));
   const product=enc(new TextDecoder().decode(xml("QA normal product")).replace(ettn,second).replace("QA12026000000001","QA12026000000002"));
   const inDb=()=>f.c.env.DB as any;
   async function receive(original:ArrayBuffer,id:string){
    const task=(await officeIntakeTick(inDb(),lease,Date.now())).task!;
    assert.equal(task.ettn,id);
    const form=new FormData();
    for(const k of ["jobId","source","ettn","fence"] as const)form.set(k,task[k]);
    form.set("result","OK");form.set("xml",new Blob([original],{type:"application/xml"}),"original.xml");form.set("pdf",new Blob([pdf],{type:"application/pdf"}),"original.pdf");
    const result=await acceptOfficeIntakeDocument(inDb(),lease,form,input=>ingest(f.c,tenant,input),Date.now());
    return {result,form};
   }
   const first=await receive(fee,ettn);
   assert.equal(first.result?.state,"RUNNING");assert.equal(first.result?.pdfMatched,1);assert.equal(first.result?.businessReviewCount,1);assert.equal(first.result?.failed,0);
   const secondResult=await receive(product,second);
   assert.equal(secondResult.result?.state,"COMPLETE");assert.equal(secondResult.result?.registered,2);assert.equal(secondResult.result?.pdfMatched,2);assert.equal(secondResult.result?.failed,0);
   assert.deepEqual(secondResult.result?.businessReviews,[{source,ettn,code:"INTAKE_SOURCE_LINE_REVIEW"}]);
   const feeDoc=f.sql.prepare("SELECT d.raw_metadata,d.posted_at,d.pdf_file_asset_id,l.quantity,l.line_total FROM accounting_documents d JOIN accounting_document_lines l ON d.id=l.document_id AND d.main_company_slug=l.main_company_slug WHERE d.main_company_slug=? AND d.uuid=?").get(tenant,ettn)!;
   assert.equal(JSON.parse(String(feeDoc.raw_metadata)).officeDirectIntakePending,true);assert.equal(feeDoc.posted_at,null);assert.ok(feeDoc.pdf_file_asset_id);assert.equal(feeDoc.quantity,0);assert.equal(feeDoc.line_total,20);
   assert.equal(f.count("accounting_ledger_entries"),0);assert.equal(f.count("stock_movements"),0);assert.equal(f.count("accounting_documents",other),0);
   const input={entry:{source,ettn},identity:validateOfficeArchiveXml(fee,{source,ettn},tax,date,date),xml:fee,pdf};
   const repeat=await ingest(f.c,tenant,input);
   assert.equal(repeat.existing,true);assert.equal(repeat.pdf,true);assert.equal(repeat.businessReviewCode,"INTAKE_SOURCE_LINE_REVIEW");assert.equal(f.count("accounting_documents"),2);assert.equal(f.puts(),4);
  }finally{f.sql.close()}
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test("electricity fee: canonical SQLite/R2 intake keeps original, separates PDF, and rejects ambiguous rounding",async()=>{
 const dir=mkdtempSync(join(root,".office-intake-qa-")),out=join(dir,"fee.mjs");
 try{
  await build({entryPoints:[join(root,"src/e-belge-center-cloud.ts")],outfile:out,bundle:true,platform:"node",format:"esm",packages:"external",logLevel:"silent"});
  const {ingestVerifiedOfficeEBelge:ingest}=await import(pathToFileURL(out).href);
  const savedFetch=globalThis.fetch;
  globalThis.fetch=async()=>{throw Error("NETWORK_DENIED")};
  try{
   for(const variant of ["valid","rounding","pdf-conflict","wrong-tenant"]){
    const f=fixture();
    try{
     f.sql.exec("ALTER TABLE companies ADD COLUMN expense_category TEXT;");
     f.sql.prepare("INSERT INTO companies(id,main_company_slug,name,normalized_name,tax_no,is_active,expense_category) VALUES(?,?,?,?,?,1,?)").run("supplier",tenant,"QA Elektrik","QA ELEKTRIK","2345678901","Elektrik / Enerji");
     const m=(k:string,v:string)=>`<cbc:${k} currencyID="TRY">${v}</cbc:${k}>`;
     const content=new TextDecoder().decode(xml()).replaceAll("QA Supplier","QA Elektrik")
      .replace(/<cac:LegalMonetaryTotal>.*<\/cac:InvoiceLine>/,
       "<cac:TaxTotal>"+m("TaxAmount","2.02")+"<cac:TaxSubtotal>"+m("TaxableAmount","10.10")+m("TaxAmount","2.02")+
       "<cac:TaxCategory><cac:TaxScheme><cbc:TaxTypeCode>0015</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>"+
       "<cac:LegalMonetaryTotal>"+m("LineExtensionAmount","10.10")+m("TaxExclusiveAmount","10.10")+m("TaxInclusiveAmount","12.12")+
       (variant==="rounding"?m("PayableRoundingAmount","12.12"):"")+m("PayableAmount","12.12")+"</cac:LegalMonetaryTotal>"+
       '<cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="C62">0</cbc:InvoicedQuantity>'+m("LineExtensionAmount","10.10")+
       "<cac:Item><cbc:Name>Gecikme Bedeli</cbc:Name></cac:Item><cac:Price>"+m("PriceAmount","0")+"</cac:Price></cac:InvoiceLine>");
     const original=enc(content),entry={source:"INVOICE_IN" as const,ettn},identity=validateOfficeArchiveXml(original,entry,"1234567890",date,date);
     const input={entry,identity,xml:original,pdf:variant==="pdf-conflict"?enc("<html>not an original PDF</html>"):null};
     if(variant==="wrong-tenant"){
      f.sql.prepare("UPDATE main_companies SET tax_number=? WHERE slug=?").run("9999999999",tenant);
     }
     const first=await ingest(f.c,tenant,input),meta=JSON.parse(String(f.doc().raw_metadata));
     assert.equal(first.pdf,false,variant);
     assert.equal(first.businessReviewCode,variant==="valid"?undefined:"INTAKE_SOURCE_LINE_REVIEW",variant);
     assert.equal(meta.officeDirectIntakePending,variant!=="valid",variant);
     assert.equal(meta.incomingAccountingReview,variant!=="valid",variant);
     assert.equal(f.doc().posted_at,null);
     assert.equal(f.count("accounting_ledger_entries"),0);
     assert.equal(f.count("stock_movements"),0);
     const line=f.sql.prepare("SELECT quantity,unit_price,tax_amount,line_total FROM accounting_document_lines").get()!;
     assert.deepEqual(Object.values(line),[0,0,0,10.1]);
     assert.deepEqual(f.objects.get(String(f.asset("XML").preview_storage_key)),original);
     if(variant==="valid"){
      assert.equal(first.pdfReviewCode,"INTAKE_PDF_MISSING");
      assert.equal(meta.electricityFeeAccountingProof.xmlSha256,await officePairSha(original));
      assert.equal(f.sql.prepare("SELECT is_resolved FROM accounting_document_issues WHERE issue_code='INCOMING_ACCOUNTING_AMOUNTS_REVIEW'").get()!.is_resolved,1);
      const repeated=await ingest(f.c,tenant,input);
      assert.equal(repeated.documentId,first.documentId);
      assert.equal(repeated.businessReviewCode,undefined);
      assert.equal(f.count("accounting_document_lines"),1);
      assert.equal(f.puts(),1);
     }
    }finally{f.sql.close()}
   }
  }finally{globalThis.fetch=savedFetch}
 }finally{rmSync(dir,{recursive:true,force:true})}
});
