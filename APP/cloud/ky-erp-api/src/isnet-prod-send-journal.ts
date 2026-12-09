// PROD counterpart of the existing TEST journal, on the same json_store.
// No network or public handler. Inputs must be loaded by trusted server code,
// never spread from an operator request. An actual office grant is one-shot.
import {prepareLiveProviderNumberedRequest,LIVE_SEND_CONTRACT_SHA256} from "./isnet-live-send-contract.ts";
import {officeFenceCondition, type OfficeFence, type VerifiedOfficeDevice} from "./isnet-office-coordinator.ts";
type DB={prepare(sql:string):{bind(...args:any[]):{run():Promise<{meta?:{changes?:number|bigint}}>}}};
import {officialSourceAtomicGuard,type OfficialSourceProof} from "./isnet-official-source-proof.ts";
import {prepareLiveArchiveNumberedRequest} from "./isnet-live-earchive-contract.ts";
type Prepare=Parameters<typeof prepareLiveProviderNumberedRequest>[0];
type ArchivePrepare=Parameters<typeof prepareLiveArchiveNumberedRequest>[0];
export const PROD_SEND_SCOPE="ISNET_PROD_SEND_CLAIM_V1";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,hash=/^[a-f0-9]{64}$/;
const key=(tenant:string,draftId:string)=>PROD_SEND_SCOPE+":"+JSON.stringify([tenant,draftId]);
const digest=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),v=>v.toString(16).padStart(2,"0")).join("");
const changed=(v:{meta?:{changes?:number|bigint}})=>Number(v.meta?.changes||0)===1;
type Binding={claimId:string;tenant:string;deviceId:string;instanceId:string;fence:string;localEttn:string;contentSha256:string;contractHash:string;requestSha256:string};
type Task=Binding&{environment:"PROD";draftId:string;kind:"E_FATURA"|"E_IRSALIYE"|"E_ARSIV";expectedSeries:string;senderHash:string;receiverHash:string;receiverTag:string;recipientNonMemberVerified?:true;deliveryContractVerified?:true;delivery?:"KAGIT";internetSale?:false;expiresAt:number;base64:string;ettn:string;version:string;source?:{storedPayload:string;proof:OfficialSourceProof}};
type Receipt={status:"PROVIDER_ACCEPTED"|"UNKNOWN_REVIEW_REQUIRED";providerEttn?:string;documentNo?:string;responseEvidenceSha256?:string};
/** Append this predicate to the existing operator draft SAVE/CHECK/CANCEL CAS.
 * Once reserved, a draft cannot be changed or cancelled behind the sender.
 * No claim is deleted; recovery of unsent/unknown claims is a separate workflow. */
export function prodDraftEditGuard(tenant:string,draftId:string){
 return {sql:" AND NOT EXISTS (SELECT 1 FROM json_store send WHERE send.id=? AND send.scope=? AND send.main_company_slug=?)",args:[key(tenant,draftId),PROD_SEND_SCOPE,tenant]};
}
export async function reserveLiveOfficeSend(db:DB,args:{prepared:Prepare;fence:OfficeFence;storedPayload:string;sourceProof?:OfficialSourceProof}):Promise<Task|null>{
 return reserveLiveDocument(db,args,false);
}
/** Trusted server-only adapter. No operator or native route may construct the
 * archive evidence from an empty taxpayer query or user input. */
export async function reserveLiveArchiveOfficeSend(db:DB,args:{prepared:ArchivePrepare;fence:OfficeFence;storedPayload:string;sourceProof?:OfficialSourceProof}):Promise<Task|null>{return reserveLiveDocument(db,args,true)}
async function reserveLiveDocument(db:DB,args:{prepared:Prepare|ArchivePrepare;fence:OfficeFence;storedPayload:string;sourceProof?:OfficialSourceProof},archive:boolean):Promise<Task|null>{
 const {prepared:p,fence:f,storedPayload}=args,d=p.draft,now=Date.now();
 if(archive!==(d.kind==="E_ARSIV"))throw Error("LIVE_ARCHIVE_SEPARATE_CONTRACT_REQUIRED");
 if(!uuid.test(d.id)||!/^\d{1,15}$/.test(d.version)||!Number.isSafeInteger(Number(d.version))||Number(d.version)<1||typeof storedPayload!=="string"||!storedPayload.length)throw Error("LIVE_DRAFT_SNAPSHOT_REQUIRED");
 const kind=d.kind==="E_IRSALIYE"?"DISPATCH":"INVOICE";
 let linked:boolean;try{const v=JSON.parse(storedPayload);if(archive!==(v.scenario==="EARSIVFATURA"))return null;linked=Boolean(v.lines?.some((l:any)=>l.sourceDocumentId||l.sourceLineId));}catch{return null;}
 // Source-linked archive reservations use the same immutable source guard.
 // Actual archive handoff and grant remain blocked until provider acceptance.
 if(linked!==Boolean(args.sourceProof?.length))throw Error("LIVE_SOURCE_PROOF_REQUIRED");
 const sourceGate=linked?officialSourceAtomicGuard(d.tenant,d.id,kind,storedPayload,args.sourceProof!):{sql:"",args:[]};
 const req=archive?await prepareLiveArchiveNumberedRequest({...p as ArchivePrepare,now}):await prepareLiveProviderNumberedRequest({...p as Prepare,now});
 const requestSha256=await digest(req.body),checkedAt=Date.now();
 const expiresAt=Math.min(f.expiresAt,checkedAt+60000,Date.parse(p.approval.approvedAt)+15*60000,Date.parse(p.evidence.wsdlVerifiedAt)+15*60000,Date.parse(archive?(p as ArchivePrepare).evidence.recipientVerifiedAt:(p as Prepare).evidence.tagVerifiedAt)+15*60000,Date.parse(archive?(p as ArchivePrepare).evidence.companyVerifiedAt:(p as Prepare).evidence.providerNumberingVerifiedAt)+15*60000,Date.parse(p.evidence.validation.verifiedAt)+15*60000);
 if(!Number.isSafeInteger(expiresAt)||expiresAt<=checkedAt)throw Error("LIVE_APPROVAL_EXPIRED");
 const gate=officeFenceCondition(f,d.tenant,checkedAt),claimId=crypto.randomUUID(),localEttn=d.ettn.toLowerCase();
 // Preserve original UUID casing in the task; comparison against the journal
 // normalizes UUIDs only, not the approved content hash or version.
 const task:Task={claimId,tenant:d.tenant,deviceId:f.deviceId,instanceId:f.instanceId,fence:f.fence,localEttn:d.ettn,ettn:d.ettn,contentSha256:d.contentSha256,contractHash:LIVE_SEND_CONTRACT_SHA256,requestSha256,environment:"PROD",draftId:d.id,kind:d.kind,expectedSeries:req.expectedSeries,senderHash:p.evidence.senderHash,receiverHash:p.evidence.receiverHash,receiverTag:archive?"":(p as Prepare).evidence.receiverTag,...(archive?{recipientNonMemberVerified:true as const,deliveryContractVerified:true as const,delivery:"KAGIT" as const,internetSale:false as const}:{}),expiresAt,base64:p.base64,version:d.version,...(linked?{source:{storedPayload,proof:args.sourceProof!}}:{})};
 const row={claimId,tenant:d.tenant,deviceId:f.deviceId,instanceId:f.instanceId,fence:f.fence,environment:"PROD",draftId:d.id,kind:d.kind,version:d.version,ettn:localEttn,contentSha256:d.contentSha256,contractHash:LIVE_SEND_CONTRACT_SHA256,requestSha256,expectedSeries:req.expectedSeries,expiresAt,approvedBy:p.approval.userId,approvedAt:p.approval.approvedAt,status:"READY",...(task.source?{sourceProofSha256:await digest(JSON.stringify(task.source.proof))}:{})};
 const id=key(d.tenant,d.id),ts=new Date(checkedAt).toISOString();
 const result=await db.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM accounting_document_drafts WHERE main_company_slug=? AND id=? AND version=? AND state='CHECKED' AND kind=? AND provider_key='ISNET' AND payload=?) AND NOT EXISTS (SELECT 1 FROM json_store WHERE scope=? AND (json_extract(data,'$.ettn')=? OR json_extract(data,'$.providerEttn')=?))"+gate.sql+sourceGate.sql+" ON CONFLICT(id) DO NOTHING").bind(id,PROD_SEND_SCOPE,d.tenant,id,JSON.stringify(row),ts,ts,d.tenant,d.id,Number(d.version),kind,storedPayload,PROD_SEND_SCOPE,localEttn,localEttn,...gate.args,...sourceGate.args).run();
 return changed(result)?task:null;
}
function sameOffice(d:VerifiedOfficeDevice,b:Binding){return d.tenant===b.tenant&&d.deviceId===b.deviceId&&d.instanceId===b.instanceId&&uuid.test(b.claimId)&&uuid.test(b.localEttn)&&uuid.test(b.fence)&&hash.test(b.contentSha256)&&hash.test(b.requestSha256)&&b.contractHash===LIVE_SEND_CONTRACT_SHA256}
/** Atomic consume of READY. A lost HTTP reply must never issue a second grant.
 * The caller authenticates the office device using the existing registry/IP guard.
 * The task must be obtained from the original server-owned reservation. */
export async function consumeLiveOfficeSend(db:DB,d:VerifiedOfficeDevice,f:OfficeFence,t:Task,b:Binding,verifiedSource?:OfficialSourceProof){
 if(!sameOffice(d,b)||b.claimId!==t.claimId||b.tenant!==t.tenant||b.deviceId!==t.deviceId||b.instanceId!==t.instanceId||b.fence!==t.fence||b.localEttn!==t.localEttn||b.contentSha256!==t.contentSha256||b.requestSha256!==t.requestSha256||b.contractHash!==t.contractHash||f.fence!==b.fence||f.deviceId!==d.deviceId||f.instanceId!==d.instanceId)throw Error("LIVE_GRANT_IDENTITY");
 const now=Date.now(),gate=officeFenceCondition(f,d.tenant,now),ts=new Date(now).toISOString();
 if(t.expiresAt<=now||t.kind==="E_ARSIV")return {granted:false as const}; // archive live grant remains disabled pending real evidence
 if(t.source&&(!verifiedSource||JSON.stringify(verifiedSource)!==JSON.stringify(t.source.proof)))return {granted:false as const};
 const sourceGate=t.source?officialSourceAtomicGuard(t.tenant,t.draftId,t.kind==="E_IRSALIYE"?"DISPATCH":"INVOICE",t.source.storedPayload,t.source.proof):{sql:"",args:[]};
 const payloadGate=t.source?" AND EXISTS (SELECT 1 FROM accounting_document_drafts WHERE main_company_slug=? AND id=? AND payload=?)":"";
 const q=await db.prepare("UPDATE json_store SET data=json_set(data,'$.status','DISPATCHED','$.dispatchedAt',?),updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND json_extract(data,'$.status')='READY' AND json_extract(data,'$.claimId')=? AND json_extract(data,'$.deviceId')=? AND json_extract(data,'$.instanceId')=? AND json_extract(data,'$.fence')=? AND json_extract(data,'$.ettn')=? AND json_extract(data,'$.contentSha256')=? AND json_extract(data,'$.requestSha256')=? AND json_extract(data,'$.contractHash')=? AND json_extract(data,'$.expiresAt')=? AND json_extract(data,'$.expiresAt')>? AND EXISTS (SELECT 1 FROM accounting_document_drafts WHERE main_company_slug=? AND id=? AND version=? AND state='CHECKED' AND provider_key='ISNET')"+gate.sql+sourceGate.sql+payloadGate).bind(ts,ts,key(t.tenant,t.draftId),PROD_SEND_SCOPE,t.tenant,b.claimId,b.deviceId,b.instanceId,b.fence,b.localEttn.toLowerCase(),b.contentSha256,b.requestSha256,b.contractHash,t.expiresAt,now,t.tenant,t.draftId,Number(t.version),...gate.args,...sourceGate.args,...(t.source?[t.tenant,t.draftId,t.source.storedPayload]:[])).run();
 return changed(q)?{...b,granted:true as const,expiresAt:Math.min(t.expiresAt,f.expiresAt)}:{granted:false as const};
}
/** Only the original authenticated office instance may settle, even after its
 * lease expires. Initial acknowledgement is provisional, never GIB final. */
export async function settleLiveOfficeSend(db:DB,d:VerifiedOfficeDevice,t:Task,r:Receipt){
 if(!sameOffice(d,t)||!["PROVIDER_ACCEPTED","UNKNOWN_REVIEW_REQUIRED"].includes(r.status))throw Error("LIVE_SETTLE_IDENTITY");
 const accepted=r.status==="PROVIDER_ACCEPTED"&&uuid.test(r.providerEttn||"")&&/^[A-Z0-9]{3}[0-9]{13}$/.test(r.documentNo||"")&&r.documentNo!.startsWith(t.expectedSeries)&&hash.test(r.responseEvidenceSha256||"");
 const providerEttn=accepted?r.providerEttn!.toLowerCase():null,number=accepted?r.documentNo:null,proof=accepted?r.responseEvidenceSha256:null;
 const ts=new Date().toISOString(),id=key(t.tenant,t.draftId);
 const update=async(ok:boolean)=>db.prepare("UPDATE json_store SET data=json_set(data,'$.status',?,'$.providerEttn',?,'$.documentNo',?,'$.responseEvidenceSha256',?,'$.settledAt',?),updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND json_extract(data,'$.status')='DISPATCHED' AND json_extract(data,'$.claimId')=? AND json_extract(data,'$.deviceId')=? AND json_extract(data,'$.instanceId')=? AND json_extract(data,'$.fence')=? AND json_extract(data,'$.requestSha256')=? AND json_extract(data,'$.expectedSeries')=? AND NOT EXISTS (SELECT 1 FROM json_store j WHERE j.scope=? AND j.id<>? AND ? IS NOT NULL AND (json_extract(j.data,'$.ettn')=? OR json_extract(j.data,'$.providerEttn')=?))").bind(ok?"PROVIDER_ACCEPTED":"UNKNOWN_REVIEW_REQUIRED",ok?providerEttn:null,ok?number:null,ok?proof:null,ts,ts,id,PROD_SEND_SCOPE,t.tenant,t.claimId,t.deviceId,t.instanceId,t.fence,t.requestSha256,t.expectedSeries,PROD_SEND_SCOPE,id,ok?providerEttn:null,ok?providerEttn:null,ok?providerEttn:null).run();
 if(accepted&&changed(await update(true)))return "PROVIDER_ACCEPTED";
 if(changed(await update(false)))return "UNKNOWN_REVIEW_REQUIRED";
 throw Error("LIVE_SETTLE_CONFLICT");
}
