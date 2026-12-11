import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createOperatorLivePreparation,nextOperatorLivePreparation,settleOperatorLivePreparation,operatorLivePreparationView,approveOperatorLivePreparation} from "./isnet-prod-operator-preflight.ts";
import {authorizeOfficeDevice,heartbeatOfficeDevice} from "./isnet-office-coordinator.ts";
import {queuePreparedArchiveSend,nextLiveOfficeSend,grantQueuedLiveSend,settleQueuedLiveSend,nextLiveReconcileTask,acceptLiveReconcileOriginal,liveSendStatus} from "./isnet-prod-send-queue.ts";
import {LIVE_ENDPOINTS} from "./isnet-live-contract.ts";
import {LIVE_SEND_CONTRACT_SHA256} from "./isnet-live-send-contract.ts";
import {expectedOfficialQr} from "./isnet-official-qr.ts";
import {resolveOfficialSourceAllocations} from "./isnet-official-source-proof.ts";
const sha=async(v:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v))),x=>x.toString(16).padStart(2,"0")).join("");
class DB{
 sql=new DatabaseSync(":memory:");
 constructor(){this.sql.exec("CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,file_name TEXT,data TEXT,created_at TEXT,updated_at TEXT); CREATE TABLE accounting_document_drafts(main_company_slug TEXT,id TEXT,version INTEGER,state TEXT,kind TEXT,provider_key TEXT,payload TEXT,party_company_id TEXT,PRIMARY KEY(main_company_slug,id)); CREATE TABLE main_companies(id TEXT,slug TEXT,name TEXT,legal_name TEXT,tax_number TEXT,tax_office TEXT,address TEXT,is_active INTEGER); CREATE TABLE companies(id TEXT,main_company_slug TEXT,name TEXT,tax_no TEXT,tax_office TEXT,address TEXT,is_active INTEGER,deleted_at TEXT)");}
 prepare(sql:string){return {bind:(...a:any[])=>({run:async()=>({meta:{changes:this.sql.prepare(sql).run(...a).changes}}),first:async<T=unknown>()=>(this.sql.prepare(sql).get(...a)||null) as T|null,all:async<T=unknown>()=>({results:this.sql.prepare(sql).all(...a) as T[]})})}}
}
class Bucket{objects=new Map<string,string>();async put(key:string,value:string){this.objects.set(key,value)}async get(key:string){const v=this.objects.get(key);return v===undefined?null:{size:Buffer.byteLength(v),text:async()=>v}}}
const address={street:"Örnek",buildingNumber:"1",district:"Merkez",city:"Istanbul",postalCode:"34000"};
const input={version:1,confirmPreparation:true,sender:{address,confirmedAddress:true},receiver:{address,confirmedAddress:true}};
async function fixture(){
 const local=new DB(),db=local as unknown as Cloudflare.Env["DB"],bucket=new Bucket() as unknown as Cloudflare.Env["FILES"],tenant="fixture",id=crypto.randomUUID(),sender="0000000000",receiver="1111111111";
 local.sql.prepare("INSERT INTO main_companies VALUES('sender',?,'Sender','Sender',?,'Office','Street',1)").run(tenant,sender);
 local.sql.prepare("INSERT INTO companies VALUES('receiver',?,'Receiver',?,'Office','Street',1,NULL)").run(tenant,receiver);
 const payload=JSON.stringify({partyId:"receiver",partyTaxNo:receiver,issueDate:"2026-12-08",scenario:"TEMELFATURA",currency:"TRY",lines:[{description:"Service",quantity:"2",price:"10",unit:"C62",vatRate:"20"}]});
 local.sql.prepare("INSERT INTO accounting_document_drafts VALUES(?,?,1,'CHECKED','INVOICE','ISNET',?,'receiver')").run(tenant,id,payload);
 const secret="a".repeat(43),deviceId="office",instanceId=crypto.randomUUID(),ip="8.8.8.8";
 const d=await authorizeOfficeDevice([{tenant,deviceId,enabled:true,secretHash:await sha(secret),allowedIp:ip}],{tenant,deviceId,instanceId,presentedSecret:secret,trustedEdgeIp:ip});
 const f=(await heartbeatOfficeDevice(db,d,Date.now(),null,1,1)).lease!;
 return {local,db,bucket,tenant,id,d,f,sender,receiver};
}
async function prepare(f:Awaited<ReturnType<typeof fixture>>){
 const {db,bucket,tenant,id}=f;
 await createOperatorLivePreparation(db,bucket,tenant,"actor",id,input);
 const t=await nextOperatorLivePreparation(db,bucket,f.f);assert.ok(t);return t;
}
async function report(f:Awaited<ReturnType<typeof fixture>>,t:Awaited<ReturnType<typeof prepare>>){
 const at=new Date().toISOString();
 return {draftId:t.draftId,preparationId:t.preparationId,attemptId:t.attemptId,fence:t.fence,report:{ok:true,evidence:{environment:"PROD",kind:t.kind,contractHash:LIVE_SEND_CONTRACT_SHA256,addressContractHash:"f241ca3b9f469aa985fd1986c5641eaedf453e02dc9051f5e6e0c67ecb19ea4f",senderHash:await sha(f.sender),receiverHash:await sha(f.receiver),providerTagVerified:true,providerNumberingVerified:true,companyResponseSha256:"a".repeat(64),tagResponseSha256:"b".repeat(64),series:"ABC",receiverTag:"urn:mail:fixture",wsdlVerifiedAt:at,tagVerifiedAt:at,providerNumberingVerifiedAt:at},validation:{contentSha256:t.contentSha256,ublPackageSha256:"cb583941b8a8a239c59902c6bc455c0f75d48f2bb81d7d3fbe1ae827f981f7db",gibPackageSha256:"e0fd9136cadbb79bd29f286c7ff80c6f2202ce1a0354338d0bf0739dd88dc29e",providerUnsignedInputVerified:true,validationCopySchemaVerified:true,validationCopySchematronVerified:true,localValidationPassed:true,validationCopySha256:"c".repeat(64),schematronRuleFirings:12,schematronFailureCount:0,verifiedAt:at}}};
}
test("ERP preparation is read-only until real device evidence plus explicit approval binds exact XML; one durable claim",async()=>{
 const f=await fixture(),t=await prepare(f),{db,bucket,tenant,id}=f;
 assert.equal(await nextLiveOfficeSend(db,bucket,f.f),null);
 const approve={version:1,preparationId:t.preparationId,contentSha256:t.contentSha256,explicit:true,confirmLegalSend:true};
 await assert.rejects(()=>approveOperatorLivePreparation(db,bucket,tenant,"actor",id,approve),/LIVE_APPROVAL_CHANGED/);
 assert.equal((await settleOperatorLivePreparation(db,bucket,f.d,await report(f,t))).status,"READY_FOR_APPROVAL");
 const view=await operatorLivePreparationView(db,bucket,tenant,id);assert.equal(view.status,"READY_FOR_APPROVAL");
 await assert.rejects(()=>approveOperatorLivePreparation(db,bucket,tenant,"actor",id,{...approve,contentSha256:"f".repeat(64)}),/LIVE_APPROVAL_CHANGED/);
 await assert.rejects(()=>approveOperatorLivePreparation(db,bucket,tenant,"actor",id,{...approve,explicit:false}),/LIVE_APPROVAL_CHANGED/);
 const results=await Promise.allSettled(Array.from({length:8},()=>approveOperatorLivePreparation(db,bucket,tenant,"actor",id,approve)));
 assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
 const send=await nextLiveOfficeSend(db,bucket,f.f);assert.ok(send);assert.equal(send.contentSha256,t.contentSha256);
 const grant=await grantQueuedLiveSend(db,bucket,f.d,f.f,id,{claimId:send.claimId,tenant:send.tenant,deviceId:send.deviceId,instanceId:send.instanceId,fence:send.fence,localEttn:send.ettn,contentSha256:send.contentSha256,contractHash:send.contractHash,requestSha256:send.requestSha256});
 assert.equal(grant.granted,true);assert.equal((await operatorLivePreparationView(db,bucket,tenant,id)).status,"DISPATCHED");
});
test("failed GIB evidence cannot approve; changed party blocks already validated XML",async()=>{
 const f=await fixture(),t=await prepare(f);
 const bad=await report(f,t);bad.report.validation.validationCopySchematronVerified=false;
 assert.equal((await settleOperatorLivePreparation(f.db,f.bucket,f.d,bad)).status,"REVIEW_REQUIRED");
 const next=await prepare(f);await settleOperatorLivePreparation(f.db,f.bucket,f.d,await report(f,next));
 f.local.sql.prepare("UPDATE companies SET address='changed'").run();
 await assert.rejects(()=>approveOperatorLivePreparation(f.db,f.bucket,f.tenant,"actor",f.id,{version:1,preparationId:next.preparationId,contentSha256:next.contentSha256,explicit:true,confirmLegalSend:true}),/LIVE_APPROVAL_CHANGED/);
 assert.equal(await nextLiveOfficeSend(f.db,f.bucket,f.f),null);
});

const assignedEttn="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",assignedNo="ABC2026000000001";
async function acknowledgedFixture(){
 const f=await fixture(),t=await prepare(f);
 await settleOperatorLivePreparation(f.db,f.bucket,f.d,await report(f,t));
 await approveOperatorLivePreparation(f.db,f.bucket,f.tenant,"actor",f.id,{version:1,preparationId:t.preparationId,contentSha256:t.contentSha256,explicit:true,confirmLegalSend:true});
 const task=await nextLiveOfficeSend(f.db,f.bucket,f.f);assert.ok(task);
 const grant=await grantQueuedLiveSend(f.db,f.bucket,f.d,f.f,f.id,{claimId:task.claimId,tenant:task.tenant,deviceId:task.deviceId,instanceId:task.instanceId,fence:task.fence,localEttn:task.ettn,contentSha256:task.contentSha256,contractHash:task.contractHash,requestSha256:task.requestSha256});
 assert.equal(grant.granted,true);
 await settleQueuedLiveSend(f.db,f.bucket,f.d,f.id,task.claimId,{status:"PROVIDER_ACCEPTED",providerEttn:assignedEttn,documentNo:assignedNo,responseEvidenceSha256:"b".repeat(64)});
 const original=t.xml.replace(/<cbc:ID>LOC[0-9]{13}<\/cbc:ID>/,"<cbc:ID>"+assignedNo+"</cbc:ID>").replace(/<cbc:UUID>[^<]+<\/cbc:UUID>/,"<cbc:UUID>"+assignedEttn+"</cbc:UUID>");
 return {...f,original};
}
function readbackForm(t:NonNullable<Awaited<ReturnType<typeof nextLiveReconcileTask>>>,xml:string,status="Gibe_Iletildi",detail="Basariyla_Tamamlandi"){
 const form=new FormData();for(const [k,v] of Object.entries({jobId:t.jobId,source:t.source,ettn:t.ettn,fence:t.fence,result:"OK",providerStatus:status,providerDetailStatus:detail,pdfState:"MISSING"}))form.set(k,v);
 form.set("xml",new File([xml],"original.xml",{type:"application/xml"}));return form;
}
test("post-send exact provider ETTN readback imports original only after final detail and matching approved UBL; no PDF/Drive claim",async()=>{
 const f=await acknowledgedFixture(),now=Date.now(),t=await nextLiveReconcileTask(f.db,f.bucket,f.f,now);assert.ok(t);assert.equal(t.ettn,assignedEttn);
 assert.equal(await nextLiveReconcileTask(f.db,f.bucket,f.f,now),null);
 let calls=0;const intake=async(input:any)=>{calls++;assert.equal(input.identity.no,assignedNo);assert.equal(input.pdf,null);return {existing:false,pdf:false}};
 const pending=await acceptLiveReconcileOriginal(f.db,f.bucket,f.f,readbackForm(t,f.original,"Gibe_Iletildi","Zarf_Isleniyor"),intake,now);
 assert.equal(pending.state,"WAITING");assert.equal(calls,0);assert.equal((await liveSendStatus(f.db,f.tenant,f.id))?.finalStatusVerified,false);
 const later=now+61000,lease=(await heartbeatOfficeDevice(f.db,f.d,later,null,1,1)).lease!;const next=await nextLiveReconcileTask(f.db,f.bucket,lease,later);assert.ok(next);
 const form=readbackForm(next,f.original);const result=await acceptLiveReconcileOriginal(f.db,f.bucket,lease,form,intake,later);
 assert.equal(result.state,"WAITING");assert.equal(calls,1);
 const view=await liveSendStatus(f.db,f.tenant,f.id);assert.equal(view?.finalStatusVerified,true);assert.equal(view?.readback?.canonicalIntake,true);assert.equal(view?.readback?.driveArchiveVerified,false);assert.equal(view?.readback?.qrVerified,false);
 await assert.rejects(()=>acceptLiveReconcileOriginal(f.db,f.bucket,lease,form,intake,later),/LIVE_READBACK_TASK_MISMATCH/);assert.equal(calls,1);
 assert.equal(await nextLiveOfficeSend(f.db,f.bucket,lease),null);
});
test("provider final status cannot hide changed line, tax, wrong identity or contradictory status",async()=>{
 for(const mode of ["line","party","status"]){
  const f=await acknowledgedFixture(),t=await nextLiveReconcileTask(f.db,f.bucket,f.f);assert.ok(t);
  let original=f.original,status="Gibe_Iletildi";if(mode==="line")original=original.replace("<cbc:Name>Service</cbc:Name>","<cbc:Name>Changed</cbc:Name>");if(mode==="party")original=original.replace("1111111111","2222222222");if(mode==="status")status="Gib_Tarafinda_Hata_Olustu";
  let calls=0;const r=await acceptLiveReconcileOriginal(f.db,f.bucket,f.f,readbackForm(t,original,status),async()=>{calls++;return {existing:false,pdf:false}});
  assert.equal(r.state,"REVIEW_REQUIRED");assert.equal(calls,0);assert.equal((await liveSendStatus(f.db,f.tenant,f.id))?.finalStatusVerified,false);
 }
});

test("exact PDF digest and QR evidence are needed before attaching PDF",async()=>{
 const f=await acknowledgedFixture(),t=await nextLiveReconcileTask(f.db,f.bucket,f.f);assert.ok(t);
 const form=readbackForm(t,f.original),pdf="%PDF-1.4\n"+"x".repeat(100)+"\n%%EOF\n";
 form.set("pdf",new File([pdf],"original.pdf",{type:"application/pdf"}));form.set("pdfState","AVAILABLE");form.set("qrPdfSha256",await sha(pdf));form.set("qrText",JSON.stringify(expectedOfficialQr(f.original,"E_FATURA")));
 let calls=0;const result=await acceptLiveReconcileOriginal(f.db,f.bucket,f.f,form,async input=>{calls++;assert.ok(input.pdf);assert.equal(input.strictPdf,true);return {existing:false,pdf:true}});
 assert.equal(result.state,"COMPLETE");assert.equal(calls,1);assert.equal((await liveSendStatus(f.db,f.tenant,f.id))?.readback?.qrVerified,true);
});

test("source-linked invoice: exact XML approval, one-shot grant and final canonical relation",async()=>{
 const f=await fixture(),{local,db,bucket,tenant,id}=f;
 local.sql.exec("CREATE TABLE accounting_documents(id TEXT,main_company_slug TEXT,party_company_id TEXT,document_no TEXT,direction TEXT,document_type TEXT,deleted_at TEXT,record_scope TEXT,xml_file_asset_id TEXT,raw_metadata TEXT,status TEXT,uuid TEXT,issue_date TEXT); CREATE TABLE accounting_document_lines(id TEXT,main_company_slug TEXT,document_id TEXT,line_no INTEGER,description TEXT,unit_code TEXT,quantity REAL); CREATE TABLE accounting_document_relations(id TEXT PRIMARY KEY,main_company_slug TEXT,document_id TEXT,related_document_id TEXT,relation_type TEXT,created_at TEXT);");
 const sourceEttn="cccccccc-bbbb-cccc-dddd-eeeeeeeeeeee",no="SRC2026000000001",U="urn:oasis:names:specification:ubl:schema:xsd:";
 local.sql.prepare("INSERT INTO accounting_documents VALUES('source',?,'receiver',?,'OUTGOING','GIDEN_IRSALIYE',NULL,'OFFICIAL','asset','{\"ublVerified\":true}','POSTED',?,'2026-12-07')").run(tenant,no,sourceEttn);
 local.sql.prepare("INSERT INTO accounting_document_lines VALUES('line',?,'source',1,'Service','C62',2)").run(tenant);
 const raw=JSON.parse(String(local.sql.prepare("SELECT payload FROM accounting_document_drafts WHERE id=?").get(id)?.payload));
 raw.lines[0].sourceDocumentId="source";raw.lines[0].sourceLineId="line";
 local.sql.prepare("UPDATE accounting_document_drafts SET payload=? WHERE id=?").run(JSON.stringify(raw),id);
 const party=(n:string,tax:string)=>'<a:'+n+'><a:Party><a:PartyIdentification><b:ID schemeID="VKN">'+tax+'</b:ID></a:PartyIdentification></a:Party></a:'+n+'>';
 const xml='<DespatchAdvice xmlns="'+U+'DespatchAdvice-2" xmlns:b="'+U+'CommonBasicComponents-2" xmlns:a="'+U+'CommonAggregateComponents-2"><b:ID>'+no+'</b:ID><b:UUID>'+sourceEttn+'</b:UUID><b:IssueDate>2026-12-07</b:IssueDate>'+party("DespatchSupplierParty",f.sender)+party("DeliveryCustomerParty",f.receiver)+'<a:DespatchLine><b:ID>7</b:ID><b:DeliveredQuantity unitCode="C62">2.000</b:DeliveredQuantity><a:Item><b:Name>Service</b:Name></a:Item></a:DespatchLine></DespatchAdvice>';
 await assert.rejects(()=>createOperatorLivePreparation(db,bucket,tenant,"actor",id,input),/LIVE_SOURCE_ORIGINAL_REQUIRED/);
 await createOperatorLivePreparation(db,bucket,tenant,"actor",id,{...input,sourceProof:{forged:true}},async asset=>{assert.equal(asset,"asset");return xml});
 const t=await nextOperatorLivePreparation(db,bucket,f.f);assert.ok(t);
 assert.match(t.xml,/<cac:DespatchDocumentReference><cbc:ID>SRC2026000000001/);
 assert.match(t.xml,/<cac:DespatchLineReference><cbc:LineID>7/);assert.equal("sourceProof" in t,false);
 assert.equal(await nextLiveOfficeSend(db,bucket,f.f),null);
 await settleOperatorLivePreparation(db,bucket,f.d,await report(f,t));
 const view=await operatorLivePreparationView(db,bucket,tenant,id);assert.equal(view.status,"READY_FOR_APPROVAL");assert.equal(view.canApprove,true);
 const approve={version:1,preparationId:t.preparationId,contentSha256:t.contentSha256,explicit:true,confirmLegalSend:true};
 await assert.rejects(()=>approveOperatorLivePreparation(db,bucket,tenant,"actor",id,approve),/LIVE_SOURCE_ORIGINAL_REQUIRED/);
 await assert.rejects(()=>approveOperatorLivePreparation(db,bucket,tenant,"actor",id,approve,async()=>xml+" "),/LIVE_SOURCE_PROOF_CHANGED/);
 assert.equal(await nextLiveOfficeSend(db,bucket,f.f),null);
 const read=async()=>xml;
 await approveOperatorLivePreparation(db,bucket,tenant,"actor",id,approve,read);
 const task=await nextLiveOfficeSend(db,bucket,f.f);assert.ok(task);assert.equal("source" in task,false);
 const binding={claimId:task.claimId,tenant:task.tenant,deviceId:task.deviceId,instanceId:task.instanceId,fence:task.fence,localEttn:task.ettn,contentSha256:task.contentSha256,contractHash:task.contractHash,requestSha256:task.requestSha256};
 assert.equal((await grantQueuedLiveSend(db,bucket,f.d,f.f,id,binding)).granted,false);
 assert.equal((await grantQueuedLiveSend(db,bucket,f.d,f.f,id,binding,async()=>xml+" ")).granted,false);
 assert.equal((await grantQueuedLiveSend(db,bucket,f.d,f.f,id,binding,read)).granted,true);
 assert.equal((await grantQueuedLiveSend(db,bucket,f.d,f.f,id,binding,read)).granted,false);
 await settleQueuedLiveSend(db,bucket,f.d,id,task.claimId,{status:"PROVIDER_ACCEPTED",providerEttn:assignedEttn,documentNo:assignedNo,responseEvidenceSha256:"b".repeat(64)});
 const original=t.xml.replace(/<cbc:ID>LOC[0-9]{13}<\/cbc:ID>/,"<cbc:ID>"+assignedNo+"</cbc:ID>").replace(/<cbc:UUID>[^<]+<\/cbc:UUID>/,"<cbc:UUID>"+assignedEttn+"</cbc:UUID>");
 const rt=await nextLiveReconcileTask(db,bucket,f.f);assert.ok(rt);
 const child=crypto.randomUUID();
 const result=await acceptLiveReconcileOriginal(db,bucket,f.f,readbackForm(rt,original),async()=>{
  local.sql.prepare("INSERT INTO accounting_documents VALUES(?,?,'receiver',?,'OUTGOING','GIDEN_FATURA',NULL,'OFFICIAL','child-xml','{\"ublVerified\":true}','REVIEW_REQUIRED',?,'2026-12-08')").run(child,tenant,assignedNo,assignedEttn);
  local.sql.prepare("INSERT INTO accounting_document_lines VALUES('child-line',?,?,1,'Service','C62',2)").run(tenant,child);
  return {existing:false,pdf:false,documentId:child};
 },Date.now(),read);
 assert.equal(result.state,"WAITING");assert.equal(result.sourceRelationVerified,true);assert.equal(result.canonicalIntake,true);
 const rel=local.sql.prepare("SELECT document_id,related_document_id,relation_type FROM accounting_document_relations").all();assert.equal(rel.length,1);assert.equal(rel[0]?.document_id,child);assert.equal(rel[0]?.related_document_id,"source");assert.equal(rel[0]?.relation_type,"INVOICE_OF");
});

test("archive operator uses common prep queue, exact archive mode and fail-closed membership; no send even with forged approval",async()=>{
 for(const recipientState of ["EINVOICE_REGISTERED","NO_ENTRY_UNCONFIRMED","WRONG_MODE"]){
  const f=await fixture(),{local,db,bucket,tenant,id}=f;
  local.sql.prepare("UPDATE accounting_document_drafts SET payload=json_set(payload,'$.scenario','EARSIVFATURA') WHERE id=?").run(id);
  await assert.rejects(()=>createOperatorLivePreparation(db,bucket,tenant,"actor",id,input),/PAPER_DELIVERY_REQUIRED/);
  await createOperatorLivePreparation(db,bucket,tenant,"actor",id,{...input,confirmArchivePaperDelivery:true,internetSale:false});
  const t=await nextOperatorLivePreparation(db,bucket,f.f);assert.ok(t);assert.equal(t.kind,"E_ARSIV");assert.match(t.xml,/<cbc:ProfileID>EARSIVFATURA/);assert.equal(await nextLiveOfficeSend(db,bucket,f.f),null);
  const response=await report(f,t),at=new Date().toISOString();
  Object.assign(response.report.evidence,{companyPermissionVerified:true,recipientResponseSha256:"b".repeat(64),companyVerifiedAt:at,recipientVerifiedAt:at,recipientState:recipientState==="WRONG_MODE"?"NO_ENTRY_UNCONFIRMED":recipientState,recipientNonMemberVerified:true,deliveryContractVerified:true});
  Object.assign(response.report.validation,{validationMode:recipientState==="WRONG_MODE"?"efatura":"earchive"});
  const result=await settleOperatorLivePreparation(db,bucket,f.d,response);
  assert.equal(result.status,recipientState==="WRONG_MODE"?"REVIEW_REQUIRED":"ARCHIVE_VALIDATED_REVIEW_REQUIRED");
  const v=await operatorLivePreparationView(db,bucket,tenant,id);
  assert.equal(v.canApprove,false);
  if(recipientState!=="WRONG_MODE"){assert.ok("archiveValidation" in v);assert.equal(v.archiveValidation?.recipientNonMemberVerified,false);assert.equal(v.archiveValidation?.deliveryContractVerified,false);}
  await assert.rejects(()=>approveOperatorLivePreparation(db,bucket,tenant,"actor",id,{version:1,preparationId:t.preparationId,contentSha256:t.contentSha256,explicit:true,confirmLegalSend:true}),/ARCHIVE_SEND_REVIEW_REQUIRED/);
  assert.equal(await nextLiveOfficeSend(db,bucket,f.f),null);
 }
});

test("archive internal queue stays isolated from production handoff; distinct report readback and canonical original",async()=>{
 const f=await fixture(),{local,db,bucket,tenant,id}=f;
 local.sql.prepare("UPDATE accounting_document_drafts SET payload=json_set(payload,'$.scenario','EARSIVFATURA') WHERE id=?").run(id);
 await createOperatorLivePreparation(db,bucket,tenant,"actor",id,{...input,confirmArchivePaperDelivery:true,internetSale:false});
 const t=await nextOperatorLivePreparation(db,bucket,f.f);assert.ok(t);
 const at=new Date().toISOString(),now=Date.now(),localEttn=/<cbc:UUID>([^<]+)<\/cbc:UUID>/.exec(t.xml)![1]!,contentSha256=t.contentSha256;
 const draft={tenant,environment:"PROD" as const,kind:"E_ARSIV" as const,direction:"OUTGOING" as const,id,version:"1",ettn:localEttn,contentSha256,status:"APPROVED" as const};
 const approval={tenant,environment:"PROD" as const,draftId:id,version:"1",ettn:localEttn,contentSha256,userId:"synthetic-only",approvedAt:at,explicit:true as const};
 const profile={tenant,environment:"PROD" as const,contractRevision:LIVE_SEND_CONTRACT_SHA256,endpoint:LIVE_ENDPOINTS.InvoiceService,reviewedEndpoints:[LIVE_ENDPOINTS.InvoiceService],credentialRef:"fixture",companyVerified:true,enabled:true,evidence:[{tenant,environment:"PROD" as const,contractRevision:LIVE_SEND_CONTRACT_SHA256,companyVerified:true,providerVerified:true,evidenceId:"fixture",operation:"document.submit" as const,kind:"E_ARSIV" as const,direction:"OUTGOING" as const}]};
 const evidence={tenant,environment:"PROD" as const,kind:"E_ARSIV" as const,contractHash:LIVE_SEND_CONTRACT_SHA256,wsdlVerifiedAt:at,senderHash:await sha(f.sender),receiverHash:await sha(f.receiver),companyPermissionVerified:true as const,companyResponseSha256:"b".repeat(64),companyVerifiedAt:at,series:"ABC",recipientNonMemberVerified:true as const,recipientResponseSha256:"c".repeat(64),recipientVerifiedAt:at,deliveryContractVerified:true as const,delivery:"KAGIT" as const,internetSale:false as const,validation:{mode:"earchive" as const,contentSha256,providerUnsignedInputVerified:true as const,validationCopySchemaVerified:true as const,validationCopySchematronVerified:true as const,verifiedAt:at}};
 const storedPayload=String(local.sql.prepare("SELECT payload FROM accounting_document_drafts WHERE id=?").get(id)?.payload);
 const queued=await queuePreparedArchiveSend(db,bucket,{prepared:{profile,draft,approval,evidence,base64:Buffer.from(t.xml).toString("base64"),now},fence:f.f,storedPayload});assert.ok(queued);
 assert.equal(await nextLiveOfficeSend(db,bucket,f.f),null);
 const task=JSON.parse(await (await bucket.get("isnet-private-send/"+tenant+"/"+queued.claimId+".json"))!.text());
 const binding={claimId:task.claimId,tenant:task.tenant,deviceId:task.deviceId,instanceId:task.instanceId,fence:task.fence,localEttn:task.ettn,contentSha256:task.contentSha256,contractHash:task.contractHash,requestSha256:task.requestSha256};
 assert.equal((await grantQueuedLiveSend(db,bucket,f.d,f.f,id,binding)).granted,false);
 // Synthetic SQLite fixture only: inject an already accepted provider outcome
 // to exercise the readback independently of the intentionally disabled grant.
 local.sql.prepare("UPDATE json_store SET data=json_set(data,'$.status','PROVIDER_ACCEPTED','$.providerEttn',?,'$.documentNo',?) WHERE scope='ISNET_PROD_SEND_CLAIM_V1'").run(assignedEttn,assignedNo);
 const original=t.xml.replace(/<cbc:ID>LOC[0-9]{13}<\/cbc:ID>/,"<cbc:ID>"+assignedNo+"</cbc:ID>").replace(/<cbc:UUID>[^<]+<\/cbc:UUID>/,"<cbc:UUID>"+assignedEttn+"</cbc:UUID>");
 const first=await nextLiveReconcileTask(db,bucket,f.f);assert.ok(first);assert.equal(first.source,"ARCHIVE_OUT");
 const form=(task:typeof first,reportStatus:string)=>{const v=readbackForm(task,original,"Fatura_Olusturuldu","");for(const [k,val] of Object.entries({archiveApprovalStatus:"Onaylandi",archiveReportStatus:reportStatus,archiveSendingStatus:"Musteriye_Gonderilmedi",archiveCanceled:"false",archiveContested:"false"}))v.set(k,val);return v;};
 let calls=0;const intake=async(input:any)=>{calls++;assert.equal(input.entry.source,"ARCHIVE_OUT");assert.equal(input.pdf,null);return {existing:false,pdf:false}};
 const readNow=Date.now();const pending=await acceptLiveReconcileOriginal(db,bucket,f.f,form(first,"Gibe_Gonderildi"),intake,readNow);assert.equal(pending.state,"WAITING");assert.equal(calls,0);
 const later=readNow+62000,lease=(await heartbeatOfficeDevice(db,f.d,later,null,1,1)).lease!,next=await nextLiveReconcileTask(db,bucket,lease,later);assert.ok(next);
 const final=await acceptLiveReconcileOriginal(db,bucket,lease,form(next,"Gib_Raporu_Kabul_Etti"),intake,later);assert.equal(final.state,"WAITING");assert.equal(calls,1);
 const view=await liveSendStatus(db,tenant,id);assert.equal(view?.finalStatusVerified,true);assert.equal(view?.readback?.archiveFinalReported,true);assert.equal(view?.readback?.provider1300Reported,false);assert.equal(view?.readback?.archiveSendingStatus,"Musteriye_Gonderilmedi");assert.equal(view?.readback?.driveArchiveVerified,false);
});

test("source-linked archive: report acceptance, exact source hash and one canonical relation; live grant remains closed",async()=>{
 for(const mode of ["MATCH","WRONG_CHILD_TYPE","CHANGED_SOURCE"]){
 const f=await fixture(),{local,db,bucket,tenant,id}=f;
 local.sql.exec("CREATE TABLE accounting_documents(id TEXT,main_company_slug TEXT,party_company_id TEXT,document_no TEXT,direction TEXT,document_type TEXT,deleted_at TEXT,record_scope TEXT,xml_file_asset_id TEXT,raw_metadata TEXT,status TEXT,uuid TEXT,issue_date TEXT); CREATE TABLE accounting_document_lines(id TEXT,main_company_slug TEXT,document_id TEXT,line_no INTEGER,description TEXT,unit_code TEXT,quantity REAL); CREATE TABLE accounting_document_relations(id TEXT PRIMARY KEY,main_company_slug TEXT,document_id TEXT,related_document_id TEXT,relation_type TEXT,created_at TEXT);");
 const sourceEttn="cccccccc-bbbb-cccc-dddd-eeeeeeeeeeee",no="SRC2026000000001",U="urn:oasis:names:specification:ubl:schema:xsd:";
 local.sql.prepare("INSERT INTO accounting_documents VALUES('source',?,'receiver',?,'OUTGOING','GIDEN_IRSALIYE',NULL,'OFFICIAL','asset','{\"ublVerified\":true}','POSTED',?,'2026-12-07')").run(tenant,no,sourceEttn);
 local.sql.prepare("INSERT INTO accounting_document_lines VALUES('line',?,'source',1,'Service','C62',2)").run(tenant);
 const raw=JSON.parse(String(local.sql.prepare("SELECT payload FROM accounting_document_drafts WHERE id=?").get(id)?.payload));
 raw.lines[0].sourceDocumentId="source";raw.lines[0].sourceLineId="line";
 local.sql.prepare("UPDATE accounting_document_drafts SET payload=? WHERE id=?").run(JSON.stringify(raw),id);
 const party=(n:string,tax:string)=>'<a:'+n+'><a:Party><a:PartyIdentification><b:ID schemeID="VKN">'+tax+'</b:ID></a:PartyIdentification></a:Party></a:'+n+'>';
 const xml='<DespatchAdvice xmlns="'+U+'DespatchAdvice-2" xmlns:b="'+U+'CommonBasicComponents-2" xmlns:a="'+U+'CommonAggregateComponents-2"><b:ID>'+no+'</b:ID><b:UUID>'+sourceEttn+'</b:UUID><b:IssueDate>2026-12-07</b:IssueDate>'+party("DespatchSupplierParty",f.sender)+party("DeliveryCustomerParty",f.receiver)+'<a:DespatchLine><b:ID>7</b:ID><b:DeliveredQuantity unitCode="C62">2.000</b:DeliveredQuantity><a:Item><b:Name>Service</b:Name></a:Item></a:DespatchLine></DespatchAdvice>';
 local.sql.prepare("UPDATE accounting_document_drafts SET payload=json_set(payload,'$.scenario','EARSIVFATURA') WHERE id=?").run(id);
 await createOperatorLivePreparation(db,bucket,tenant,"actor",id,{...input,confirmArchivePaperDelivery:true,internetSale:false},async()=>xml);
 const t=await nextOperatorLivePreparation(db,bucket,f.f);assert.ok(t);assert.match(t.xml,/<cac:DespatchDocumentReference><cbc:ID>SRC2026000000001/);
 const at=new Date().toISOString(),now=Date.now(),localEttn=/<cbc:UUID>([^<]+)<\/cbc:UUID>/.exec(t.xml)![1]!,contentSha256=t.contentSha256;
 const draft={tenant,environment:"PROD" as const,kind:"E_ARSIV" as const,direction:"OUTGOING" as const,id,version:"1",ettn:localEttn,contentSha256,status:"APPROVED" as const};
 const approval={tenant,environment:"PROD" as const,draftId:id,version:"1",ettn:localEttn,contentSha256,userId:"synthetic-only",approvedAt:at,explicit:true as const};
 const profile={tenant,environment:"PROD" as const,contractRevision:LIVE_SEND_CONTRACT_SHA256,endpoint:LIVE_ENDPOINTS.InvoiceService,reviewedEndpoints:[LIVE_ENDPOINTS.InvoiceService],credentialRef:"fixture",companyVerified:true,enabled:true,evidence:[{tenant,environment:"PROD" as const,contractRevision:LIVE_SEND_CONTRACT_SHA256,companyVerified:true,providerVerified:true,evidenceId:"fixture",operation:"document.submit" as const,kind:"E_ARSIV" as const,direction:"OUTGOING" as const}]};
 const evidence={tenant,environment:"PROD" as const,kind:"E_ARSIV" as const,contractHash:LIVE_SEND_CONTRACT_SHA256,wsdlVerifiedAt:at,senderHash:await sha(f.sender),receiverHash:await sha(f.receiver),companyPermissionVerified:true as const,companyResponseSha256:"b".repeat(64),companyVerifiedAt:at,series:"ABC",recipientNonMemberVerified:true as const,recipientResponseSha256:"c".repeat(64),recipientVerifiedAt:at,deliveryContractVerified:true as const,delivery:"KAGIT" as const,internetSale:false as const,validation:{mode:"earchive" as const,contentSha256,providerUnsignedInputVerified:true as const,validationCopySchemaVerified:true as const,validationCopySchematronVerified:true as const,verifiedAt:at}};
 const storedPayload=String(local.sql.prepare("SELECT payload FROM accounting_document_drafts WHERE id=?").get(id)?.payload);
 const sourceProof=await resolveOfficialSourceAllocations(db,tenant,id,"INVOICE",storedPayload,f.sender,f.receiver,async()=>xml);
 await assert.rejects(()=>queuePreparedArchiveSend(db,bucket,{prepared:{profile,draft,approval,evidence,base64:Buffer.from(t.xml).toString("base64"),now},fence:f.f,storedPayload}),/LIVE_SOURCE_PROOF_REQUIRED/);
 const queued=await queuePreparedArchiveSend(db,bucket,{prepared:{profile,draft,approval,evidence,base64:Buffer.from(t.xml).toString("base64"),now},fence:f.f,storedPayload,sourceProof});assert.ok(queued);
 assert.equal(await nextLiveOfficeSend(db,bucket,f.f),null);
 const task=JSON.parse(await (await bucket.get("isnet-private-send/"+tenant+"/"+queued.claimId+".json"))!.text());
 const binding={claimId:task.claimId,tenant:task.tenant,deviceId:task.deviceId,instanceId:task.instanceId,fence:task.fence,localEttn:task.ettn,contentSha256:task.contentSha256,contractHash:task.contractHash,requestSha256:task.requestSha256};
 assert.equal((await grantQueuedLiveSend(db,bucket,f.d,f.f,id,binding)).granted,false);
 // Synthetic SQLite fixture only: inject an already accepted provider outcome
 // to exercise the readback independently of the intentionally disabled grant.
 local.sql.prepare("UPDATE json_store SET data=json_set(data,'$.status','PROVIDER_ACCEPTED','$.providerEttn',?,'$.documentNo',?) WHERE scope='ISNET_PROD_SEND_CLAIM_V1'").run(assignedEttn,assignedNo);
 const original=t.xml.replace(/<cbc:ID>LOC[0-9]{13}<\/cbc:ID>/,"<cbc:ID>"+assignedNo+"</cbc:ID>").replace(/<cbc:UUID>[^<]+<\/cbc:UUID>/,"<cbc:UUID>"+assignedEttn+"</cbc:UUID>");
 const first=await nextLiveReconcileTask(db,bucket,f.f);assert.ok(first);assert.equal(first.source,"ARCHIVE_OUT");
 const form=(task:typeof first,reportStatus:string)=>{const v=readbackForm(task,original,"Fatura_Olusturuldu","");for(const [k,val] of Object.entries({archiveApprovalStatus:"Onaylandi",archiveReportStatus:reportStatus,archiveSendingStatus:"Musteriye_Gonderilmedi",archiveCanceled:"false",archiveContested:"false"}))v.set(k,val);return v;};
 const child=crypto.randomUUID();let calls=0;const intake=async(input:any)=>{calls++;assert.equal(input.entry.source,"ARCHIVE_OUT");assert.equal(input.pdf,null);local.sql.prepare("INSERT INTO accounting_documents VALUES(?,?,'receiver',?,'OUTGOING',?,NULL,'OFFICIAL','child-xml','{\"ublVerified\":true}','REVIEW_REQUIRED',?,'2026-12-08')").run(child,tenant,assignedNo,mode==="WRONG_CHILD_TYPE"?"GIDEN_FATURA":"GIDEN_E_ARSIV",assignedEttn);local.sql.prepare("INSERT INTO accounting_document_lines VALUES('child-line',?,?,1,'Service','C62',2)").run(tenant,child);return {existing:false,pdf:false,documentId:child}};
 const readNow=Date.now();const pending=await acceptLiveReconcileOriginal(db,bucket,f.f,form(first,"Gibe_Gonderildi"),intake,readNow);assert.equal(pending.state,"WAITING");assert.equal(calls,0);
 const later=readNow+62000,lease=(await heartbeatOfficeDevice(db,f.d,later,null,1,1)).lease!,next=await nextLiveReconcileTask(db,bucket,lease,later);assert.ok(next);
 const final=await acceptLiveReconcileOriginal(db,bucket,lease,form(next,"Gib_Raporu_Kabul_Etti"),intake,later,async()=>mode==="CHANGED_SOURCE"?xml+" ":xml);assert.equal(final.state,mode==="MATCH"?"WAITING":"REVIEW_REQUIRED");assert.equal(calls,1);
 const relations=local.sql.prepare("SELECT document_id,related_document_id,relation_type FROM accounting_document_relations").all();assert.equal(relations.length,mode==="MATCH"?1:0);if(mode==="MATCH"){assert.equal(relations[0]?.document_id,child);assert.equal(relations[0]?.related_document_id,"source");assert.equal(relations[0]?.relation_type,"INVOICE_OF");assert.equal(final.sourceRelationVerified,true);}else assert.notEqual(final.sourceRelationVerified,true);
 const view=await liveSendStatus(db,tenant,id);assert.equal(view?.finalStatusVerified,true);assert.equal(view?.readback?.archiveFinalReported,true);assert.equal(view?.readback?.provider1300Reported,false);assert.equal(view?.readback?.archiveSendingStatus,"Musteriye_Gonderilmedi");assert.equal(view?.readback?.driveArchiveVerified,false);assert.equal(view?.readback?.sourceRelationVerified,mode==="MATCH");
 }
});
