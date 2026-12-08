import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {reserveLiveOfficeSend,consumeLiveOfficeSend,settleLiveOfficeSend,prodDraftEditGuard,PROD_SEND_SCOPE} from "./isnet-prod-send-journal.ts";
import {authorizeOfficeDevice,heartbeatOfficeDevice} from "./isnet-office-coordinator.ts";
import {LIVE_SEND_CONTRACT_SHA256} from "./isnet-live-send-contract.ts";
import {LIVE_ENDPOINTS} from "./isnet-live-contract.ts";
import {queuePreparedLiveSend,nextLiveOfficeSend,grantQueuedLiveSend,settleQueuedLiveSend,liveSendStatus} from "./isnet-prod-send-queue.ts";
import type {Draft,Profile,Approval} from "./isnet-official-acceptance.ts";
const sha=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,"0")).join("");
class DB{
 sql=new DatabaseSync(":memory:");
 constructor(){this.sql.exec("CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,file_name TEXT,data TEXT,created_at TEXT,updated_at TEXT); CREATE TABLE accounting_document_drafts(main_company_slug TEXT,id TEXT,version INTEGER,state TEXT,kind TEXT,provider_key TEXT,payload TEXT,PRIMARY KEY(main_company_slug,id));")}
 prepare(sql:string){return {bind:(...a:any[])=>({run:async()=>({meta:{changes:this.sql.prepare(sql).run(...a).changes}}),first:async<T=unknown>()=>(this.sql.prepare(sql).get(...a)||null) as T|null})}}
}
const ettn="11111111-2222-3333-4444-555555555555",providerEttn="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",U="urn:oasis:names:specification:ubl:schema:xsd:",sender="00000000000",receiver="0000000000";
async function fixture(db:DB,tenant="fixture",draftId=crypto.randomUUID()){
 const kind="E_FATURA" as const,now=Date.now(),at=new Date(now).toISOString();
 const xml='<Invoice xmlns="'+U+'Invoice-2" xmlns:b="'+U+'CommonBasicComponents-2" xmlns:a="'+U+'CommonAggregateComponents-2" xmlns:e="'+U+'CommonExtensionComponents-2"><e:UBLExtensions><e:UBLExtension><e:ExtensionContent/></e:UBLExtension></e:UBLExtensions><b:ID>LOC2026000000001</b:ID><b:UUID>'+ettn+'</b:UUID><a:Signature><b:ID>'+sender+'</b:ID><a:DigitalSignatureAttachment><a:ExternalReference><b:URI>#Signature</b:URI></a:ExternalReference></a:DigitalSignatureAttachment></a:Signature><a:AccountingSupplierParty><a:Party><a:PartyIdentification><b:ID schemeID="TCKN">'+sender+'</b:ID></a:PartyIdentification></a:Party></a:AccountingSupplierParty><a:AccountingCustomerParty><a:Party><a:PartyIdentification><b:ID schemeID="VKN">'+receiver+'</b:ID></a:PartyIdentification></a:Party></a:AccountingCustomerParty></Invoice>';
 const contentSha256=await sha(xml);
 const draft:Draft&{kind:typeof kind}={tenant,environment:"PROD",kind,direction:"OUTGOING",id:draftId,version:"1",ettn,contentSha256,status:"APPROVED"};
 const profile:Profile={tenant,environment:"PROD",contractRevision:LIVE_SEND_CONTRACT_SHA256,endpoint:LIVE_ENDPOINTS.InvoiceService,reviewedEndpoints:[LIVE_ENDPOINTS.InvoiceService],credentialRef:"fixture",companyVerified:true,enabled:true,evidence:[{tenant,environment:"PROD",contractRevision:LIVE_SEND_CONTRACT_SHA256,companyVerified:true,providerVerified:true,evidenceId:"fixture",operation:"document.submit",kind,direction:"OUTGOING"}]};
 const approval:Approval={tenant,environment:"PROD",draftId,version:"1",ettn,contentSha256,userId:"fixture",approvedAt:at,explicit:true};
 const evidence={tenant,environment:"PROD" as const,kind,contractHash:LIVE_SEND_CONTRACT_SHA256,wsdlVerifiedAt:at,senderHash:await sha(sender),receiverHash:await sha(receiver),receiverTag:"urn:mail:fixture",tagVerifiedAt:at,providerTagVerified:true as const,providerNumberingVerified:true as const,providerNumberingVerifiedAt:at,series:"TST",validation:{contentSha256,providerUnsignedInputVerified:true as const,validationCopySchemaVerified:true as const,validationCopySchematronVerified:true as const,verifiedAt:at}};
 const storedPayload='{"fixture":true}',deviceId="fixture-device",instanceId=crypto.randomUUID(),secret="a".repeat(43),allowedIp="8.8.8.8";
 const device=await authorizeOfficeDevice([{tenant,deviceId,enabled:true,secretHash:await sha(secret),allowedIp}],{tenant,deviceId,instanceId,presentedSecret:secret,trustedEdgeIp:allowedIp});
 const heartbeat=await heartbeatOfficeDevice(db,device);assert.ok(heartbeat.lease);
 db.sql.prepare("INSERT INTO accounting_document_drafts VALUES(?,?,1,'CHECKED','INVOICE','ISNET',?)").run(tenant,draftId,storedPayload);
 return {device,args:{prepared:{profile,draft,approval,evidence,base64:Buffer.from(xml).toString("base64"),now},fence:heartbeat.lease!,storedPayload}};
}
test("production claim is atomic, snapshot-bound and scope-wide ETTN unique",async()=>{
 const db=new DB(),f=await fixture(db);
 assert.equal(await reserveLiveOfficeSend(db,{...f.args,storedPayload:"wrong"}),null);
 const claims=await Promise.all(Array.from({length:30},()=>reserveLiveOfficeSend(db,f.args)));
 assert.equal(claims.filter(Boolean).length,1);
 const t=claims.find(Boolean)!;
 const g=prodDraftEditGuard(t.tenant,t.draftId);
 assert.equal(db.sql.prepare("UPDATE accounting_document_drafts SET version=2 WHERE main_company_slug=? AND id=?"+g.sql).run(t.tenant,t.draftId,...g.args).changes,0);
 const other=await fixture(db,"other");assert.equal(await reserveLiveOfficeSend(db,other.args),null);
 const binding={claimId:t.claimId,tenant:t.tenant,deviceId:t.deviceId,instanceId:t.instanceId,fence:t.fence,localEttn:t.ettn,contentSha256:t.contentSha256,contractHash:t.contractHash,requestSha256:t.requestSha256};
 await assert.rejects(()=>consumeLiveOfficeSend(db,f.device,f.args.fence,t,{...binding,requestSha256:"a".repeat(64)}),/LIVE_GRANT_IDENTITY/);
 const grants=await Promise.all(Array.from({length:20},()=>consumeLiveOfficeSend(db,f.device,f.args.fence,t,binding)));
 assert.equal(grants.filter(g=>g.granted).length,1);
 const receipt={status:"PROVIDER_ACCEPTED" as const,providerEttn,documentNo:"TST2026000000001",responseEvidenceSha256:"b".repeat(64)};
 await assert.rejects(()=>settleLiveOfficeSend(db,other.device,t,receipt),/LIVE_SETTLE_IDENTITY/);
 assert.equal(await settleLiveOfficeSend(db,f.device,t,receipt),"PROVIDER_ACCEPTED");
 await assert.rejects(()=>settleLiveOfficeSend(db,f.device,t,receipt),/LIVE_SETTLE_CONFLICT/);
 assert.equal(await reserveLiveOfficeSend(db,f.args),null);
 const row=db.sql.prepare("SELECT data FROM json_store WHERE scope=?").get(PROD_SEND_SCOPE) as {data:string};const saved=JSON.parse(row.data);
 assert.equal(saved.status,"PROVIDER_ACCEPTED");assert.equal(saved.ettn,ettn);assert.equal(saved.providerEttn,providerEttn);assert.equal(saved.base64,undefined);
});
test("revoked lease blocks grant and ambiguous response cannot replay",async()=>{
 const db=new DB(),f=await fixture(db),t=await reserveLiveOfficeSend(db,f.args);assert.ok(t);
 const binding={claimId:t.claimId,tenant:t.tenant,deviceId:t.deviceId,instanceId:t.instanceId,fence:t.fence,localEttn:t.ettn,contentSha256:t.contentSha256,contractHash:t.contractHash,requestSha256:t.requestSha256};
 db.sql.prepare("UPDATE json_store SET data=json_set(data,'$.expiresAt',0) WHERE scope='ISNET_OFFICE_LEASE_V1'").run();
 assert.equal((await consumeLiveOfficeSend(db,f.device,f.args.fence,t,binding)).granted,false);
 db.sql.prepare("UPDATE json_store SET data=json_set(data,'$.expiresAt',?) WHERE scope='ISNET_OFFICE_LEASE_V1'").run(f.args.fence.expiresAt);
 assert.equal((await consumeLiveOfficeSend(db,f.device,f.args.fence,t,binding)).granted,true);
 assert.equal(await settleLiveOfficeSend(db,f.device,t,{status:"UNKNOWN_REVIEW_REQUIRED"}),"UNKNOWN_REVIEW_REQUIRED");
 assert.equal((await consumeLiveOfficeSend(db,f.device,f.args.fence,t,binding)).granted,false);
});

class MemoryBucket{
 objects=new Map<string,string>();
 async put(key:string,value:string){this.objects.set(key,value)}
 async get(key:string){const value=this.objects.get(key);return value===undefined?null:{size:Buffer.byteLength(value),text:async()=>value}}
}
test("private payload handoff is read-back checked, only the original office receives it, and grant is one-time",async()=>{
 const local=new DB(),f=await fixture(local),db=local as unknown as Cloudflare.Env["DB"],memory=new MemoryBucket(),bucket=memory as unknown as Cloudflare.Env["FILES"];
 assert.equal(await nextLiveOfficeSend(db,bucket,f.args.fence),null);
 const result=await queuePreparedLiveSend(db,bucket,f.args);assert.ok(result);
 const t=await nextLiveOfficeSend(db,bucket,f.args.fence);assert.ok(t);assert.equal(t.claimId,result.claimId);
 const status=await liveSendStatus(db,t.tenant,t.draftId);assert.equal(status?.status,"READY");assert.equal(JSON.stringify(status).includes(t.base64),false);
 const other=await fixture(local,"other");assert.equal(await nextLiveOfficeSend(db,bucket,other.args.fence),null);
 const k=[...memory.objects.keys()][0]!,original=memory.objects.get(k)!;memory.objects.set(k,original+" ");
 await assert.rejects(()=>nextLiveOfficeSend(db,bucket,f.args.fence),/LIVE_QUEUE_PAYLOAD_HASH/);memory.objects.set(k,original);
 const binding={claimId:t.claimId,tenant:t.tenant,deviceId:t.deviceId,instanceId:t.instanceId,fence:t.fence,localEttn:t.ettn,contentSha256:t.contentSha256,contractHash:t.contractHash,requestSha256:t.requestSha256};
 const grants=await Promise.all(Array.from({length:10},()=>grantQueuedLiveSend(db,bucket,f.device,f.args.fence,t.draftId,binding)));
 assert.equal(grants.filter(g=>g.granted).length,1);assert.equal(await nextLiveOfficeSend(db,bucket,f.args.fence),null);
 assert.equal(await settleQueuedLiveSend(db,bucket,f.device,t.draftId,t.claimId,{status:"PROVIDER_ACCEPTED",providerEttn,documentNo:"TST2026000000001",responseEvidenceSha256:"b".repeat(64)}),"PROVIDER_ACCEPTED");
 assert.equal((await liveSendStatus(db,t.tenant,t.draftId))?.finalStatusVerified,false);
});
test("missing R2 write leaves durable review lock and no dispatchable task",async()=>{
 const local=new DB(),f=await fixture(local),db=local as unknown as Cloudflare.Env["DB"],memory=new MemoryBucket(),bucket=memory as unknown as Cloudflare.Env["FILES"];
 memory.put=async()=>{throw Error("storage unavailable")};
 await assert.rejects(()=>queuePreparedLiveSend(db,bucket,f.args),/LIVE_QUEUE_REVIEW_REQUIRED/);
 assert.equal(await nextLiveOfficeSend(db,bucket,f.args.fence),null);
 assert.equal((await liveSendStatus(db,f.args.prepared.draft.tenant,f.args.prepared.draft.id))?.status,"QUEUE_REVIEW_REQUIRED");
 assert.equal(await queuePreparedLiveSend(db,bucket,f.args),null);
});
