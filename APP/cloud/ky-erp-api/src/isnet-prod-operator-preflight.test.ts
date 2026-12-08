import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createOperatorLivePreparation,nextOperatorLivePreparation,settleOperatorLivePreparation,operatorLivePreparationView,approveOperatorLivePreparation} from "./isnet-prod-operator-preflight.ts";
import {authorizeOfficeDevice,heartbeatOfficeDevice} from "./isnet-office-coordinator.ts";
import {nextLiveOfficeSend,grantQueuedLiveSend} from "./isnet-prod-send-queue.ts";
import {LIVE_SEND_CONTRACT_SHA256} from "./isnet-live-send-contract.ts";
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
