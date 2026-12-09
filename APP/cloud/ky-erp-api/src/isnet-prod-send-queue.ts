// Private immutable R2 payload + existing D1 send journal. No client-provided
// evidence or public enqueue route. Only the verified office leader reads it.
import {reserveLiveOfficeSend,reserveLiveArchiveOfficeSend,consumeLiveOfficeSend,settleLiveOfficeSend,PROD_SEND_SCOPE} from "./isnet-prod-send-journal.ts";
import {officeFenceCondition,type VerifiedOfficeDevice,type OfficeFence} from "./isnet-office-coordinator.ts";
import {LIVE_SEND_CONTRACT_SHA256} from "./isnet-live-send-contract.ts";
import {classifyArchiveReadback} from "./isnet-live-earchive-contract.ts";
import {compareApprovedOriginal,readbackProviderState} from "./isnet-prod-reconcile-identity.ts";
import {expectedOfficialQr,verifyDecodedOfficialQr} from "./isnet-official-qr.ts";
import {validateOfficeArchiveXml,OFFICE_ARCHIVE_MAX_BYTES} from "./isnet-office-archive-identity.ts";
import {verifyIsnetDownloadedFile} from "./isnet-file-validation.ts";
import {resolveOfficialSourceAllocations,type OfficialSourceProof} from "./isnet-official-source-proof.ts";
import {recordOfficialSourceRelation} from "./isnet-official-source-relation.ts";
type SourceReader=(asset:string)=>Promise<string|Uint8Array>;
type DB=Cloudflare.Env["DB"];
type Bucket=Cloudflare.Env["FILES"];
type Task=NonNullable<Awaited<ReturnType<typeof reserveLiveOfficeSend>>>;
type Reserve=Parameters<typeof reserveLiveOfficeSend>[1];
type Binding=Parameters<typeof consumeLiveOfficeSend>[4];
type Receipt=Parameters<typeof settleLiveOfficeSend>[3];
type Row={claimId:string;tenant:string;draftId:string;deviceId:string;instanceId:string;fence:string;environment:string;kind:string;version:string;ettn:string;contentSha256:string;contractHash:string;requestSha256:string;expectedSeries:string;expiresAt:number;status:string;payloadSha256?:string;sourceProofSha256?:string;documentNo?:string;providerEttn?:string;reconcile?:Reconcile};
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,hex=/^[a-f0-9]{64}$/,tenantId=/^[A-Za-z0-9_-]{1,100}$/;
const digest=async(v:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v))),x=>x.toString(16).padStart(2,"0")).join("");
const key=(tenant:string,draft:string)=>PROD_SEND_SCOPE+":"+JSON.stringify([tenant,draft]);
function objectKey(tenant:string,claim:string){if(!tenantId.test(tenant)||!uuid.test(claim))throw Error("LIVE_QUEUE_IDENTITY");return "isnet-private-send/"+tenant+"/"+claim+".json"}
async function readRow(db:DB,tenant:string,draft:string):Promise<Row|null>{
 if(!tenantId.test(tenant)||!uuid.test(draft))throw Error("LIVE_QUEUE_IDENTITY");
 const row=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(key(tenant,draft),PROD_SEND_SCOPE,tenant).first<{data:string}>();
 if(!row)return null;
 const j=JSON.parse(row.data) as Row;
 if(j.tenant!==tenant||j.draftId!==draft||j.environment!=="PROD"||!uuid.test(j.claimId)||j.contractHash!==LIVE_SEND_CONTRACT_SHA256)throw Error("LIVE_QUEUE_IDENTITY");
 return j;
}
function taskMatches(t:Task,j:Row){return t&&t.environment==="PROD"&&t.tenant===j.tenant&&t.draftId===j.draftId&&t.claimId===j.claimId&&t.deviceId===j.deviceId&&t.instanceId===j.instanceId&&t.fence===j.fence&&t.kind===j.kind&&t.version===j.version&&t.ettn.toLowerCase()===j.ettn&&t.localEttn===t.ettn&&t.contentSha256===j.contentSha256&&t.contractHash===j.contractHash&&t.requestSha256===j.requestSha256&&t.expectedSeries===j.expectedSeries&&t.expiresAt===j.expiresAt}
async function readTask(bucket:Bucket,j:Row):Promise<Task>{
 if(!hex.test(j.payloadSha256||""))throw Error("LIVE_QUEUE_PAYLOAD_NOT_READY");
 const obj=await bucket.get(objectKey(j.tenant,j.claimId));
 if(!obj||obj.size>15000000)throw Error("LIVE_QUEUE_PAYLOAD_MISSING");
 const raw=await obj.text();if(await digest(raw)!==j.payloadSha256)throw Error("LIVE_QUEUE_PAYLOAD_HASH");
 const task=JSON.parse(raw) as Task;if(!taskMatches(task,j))throw Error("LIVE_QUEUE_TASK_CHANGED");
 if(task.source?await digest(JSON.stringify(task.source.proof))!==j.sourceProofSha256:!!j.sourceProofSha256)throw Error("LIVE_QUEUE_SOURCE_PROOF_CHANGED");
 return task;
}
/** Called only after server-side official approval, provider capability, UBL
 * validation and immutable source reconciliation have actually been verified. */
export async function queuePreparedLiveSend(db:DB,bucket:Bucket,input:Reserve){
 return publishPreparedTask(db,bucket,input.fence,await reserveLiveOfficeSend(db,input));
}
// Internal only; do not invoke from an operator until live membership/transport
// acceptance is complete. Shares the same immutable journal and storage.
export async function queuePreparedArchiveSend(db:DB,bucket:Bucket,input:Parameters<typeof reserveLiveArchiveOfficeSend>[1]){return publishPreparedTask(db,bucket,input.fence,await reserveLiveArchiveOfficeSend(db,input))}
async function publishPreparedTask(db:DB,bucket:Bucket,fence:OfficeFence,task:Task|null){if(!task)return null;
 const raw=JSON.stringify(task),sha=await digest(raw),id=key(task.tenant,task.draftId),obj=objectKey(task.tenant,task.claimId);
 try{
  if(raw.length>15000000)throw Error("LIVE_QUEUE_PAYLOAD_LIMIT");
  await bucket.put(obj,raw,{httpMetadata:{contentType:"application/json"},customMetadata:{purpose:"PRIVATE_ISNET_SEND",sha256:sha}});
  const verify=await bucket.get(obj);if(!verify||verify.size>15000000||await digest(await verify.text())!==sha)throw Error("LIVE_QUEUE_PAYLOAD_READBACK");
  const now=Date.now(),gate=officeFenceCondition(fence,task.tenant,now);
  const q=await db.prepare("UPDATE json_store SET data=json_set(data,'$.payloadSha256',?),updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND json_extract(data,'$.claimId')=? AND json_extract(data,'$.status')='READY' AND json_extract(data,'$.expiresAt')>? AND json_extract(data,'$.payloadSha256') IS NULL"+gate.sql).bind(sha,new Date(now).toISOString(),id,PROD_SEND_SCOPE,task.tenant,task.claimId,now,...gate.args).run();
  if(Number(q.meta.changes)!==1)throw Error("LIVE_QUEUE_PUBLISH_CONFLICT");
  return {claimId:task.claimId,draftId:task.draftId,status:"READY" as const,expiresAt:task.expiresAt};
 }catch{
  // Reservation is retained. No requeue or delete on ambiguous storage writes.
  await db.prepare("UPDATE json_store SET data=json_set(data,'$.status','QUEUE_REVIEW_REQUIRED'),updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND json_extract(data,'$.claimId')=? AND json_extract(data,'$.status')='READY' AND json_extract(data,'$.payloadSha256') IS NULL").bind(new Date().toISOString(),id,PROD_SEND_SCOPE,task.tenant,task.claimId).run();
  throw Error("LIVE_QUEUE_REVIEW_REQUIRED");
 }
}
export async function nextLiveOfficeSend(db:DB,bucket:Bucket,lease:OfficeFence):Promise<Task|null>{
 const now=Date.now(),gate=officeFenceCondition(lease,lease.tenant,now);
 const r=await db.prepare("SELECT data FROM json_store WHERE scope=? AND main_company_slug=? AND json_extract(data,'$.status')='READY' AND json_extract(data,'$.kind') IN ('E_FATURA','E_IRSALIYE') AND json_extract(data,'$.deviceId')=? AND json_extract(data,'$.instanceId')=? AND json_extract(data,'$.fence')=? AND json_extract(data,'$.expiresAt')>? AND json_extract(data,'$.payloadSha256') IS NOT NULL"+gate.sql+" ORDER BY created_at,id LIMIT 1").bind(PROD_SEND_SCOPE,lease.tenant,lease.deviceId,lease.instanceId,lease.fence,now,...gate.args).first<{data:string}>();
 if(!r)return null;const j=JSON.parse(r.data) as Row;
 if(j.kind==="E_ARSIV")return null; // live archive handoff intentionally disabled
 if(j.tenant!==lease.tenant||j.deviceId!==lease.deviceId||j.instanceId!==lease.instanceId||j.fence!==lease.fence||j.status!=="READY")return null;
 const {source,...transport}=await readTask(bucket,j);return transport;
}
export async function grantQueuedLiveSend(db:DB,bucket:Bucket,device:VerifiedOfficeDevice,lease:OfficeFence,draftId:string,binding:Binding,readOriginal?:SourceReader){
 const j=await readRow(db,device.tenant,draftId);
 if(!j||j.kind==="E_ARSIV"||j.status!=="READY"||j.deviceId!==device.deviceId||j.instanceId!==device.instanceId||j.fence!==lease.fence||j.expiresAt<=Date.now())return {granted:false as const};
 const t=await readTask(bucket,j);
 let verified:OfficialSourceProof|undefined;
 if(t.source){
  if(!readOriginal)return {granted:false as const};
  const qr=expectedOfficialQr(approvedXml(t),t.kind);
  verified=await resolveOfficialSourceAllocations(db,t.tenant,t.draftId,t.kind==="E_IRSALIYE"?"DISPATCH":"INVOICE",t.source.storedPayload,qr.vkntckn!,qr.avkntckn!,readOriginal);
 }
 return consumeLiveOfficeSend(db,device,lease,t,binding,verified);
}
export async function settleQueuedLiveSend(db:DB,bucket:Bucket,device:VerifiedOfficeDevice,draftId:string,claimId:string,receipt:Receipt){
 const j=await readRow(db,device.tenant,draftId);
 if(!j||j.claimId!==claimId||j.deviceId!==device.deviceId||j.instanceId!==device.instanceId||j.status!=="DISPATCHED")throw Error("LIVE_SETTLE_CONFLICT");
 return settleLiveOfficeSend(db,device,await readTask(bucket,j),receipt);
}
export async function liveSendStatus(db:DB,tenant:string,draftId:string,now=Date.now()){
 const j=await readRow(db,tenant,draftId);if(!j)return null;
 const status=j.status==="READY"&&j.expiresAt<=now?"EXPIRED_REVIEW_REQUIRED":j.status==="DISPATCHED"&&j.expiresAt+90000<=now?"UNKNOWN_REVIEW_REQUIRED":j.status;
 const r=j.reconcile;
 return {claimId:j.claimId,draftId:j.draftId,version:j.version,kind:j.kind,status,expiresAt:j.expiresAt,documentNo:j.documentNo??null,providerEttn:j.providerEttn??null,finalStatusVerified:(j.kind==="E_ARSIV"?r?.archiveFinalReported===true:r?.provider1300Reported===true)&&r?.xmlVerified===true,readback:r?{state:r.state,attempts:r.attempts,providerStatus:r.providerStatus??null,providerDetailStatus:r.providerDetailStatus??null,provider1300Reported:r.provider1300Reported===true,archiveFinalReported:r.archiveFinalReported===true,archiveApprovalStatus:r.archiveApprovalStatus??null,archiveReportStatus:r.archiveReportStatus??null,archiveSendingStatus:r.archiveSendingStatus??null,archiveCanceled:r.archiveCanceled??null,archiveContested:r.archiveContested??null,xmlVerified:r.xmlVerified===true,pdfState:r.pdfState??null,canonicalIntake:r.canonicalIntake===true,sourceRelationVerified:r.sourceRelationVerified===true,driveArchiveVerified:false,qrVerified:r.qrVerified===true,canonicalPdf:r.canonicalPdf===true,code:r.code??null,checkedAt:r.checkedAt??null}:null};
}

type Reconcile={state:"READING"|"WAITING"|"INTAKING"|"COMPLETE"|"REVIEW_REQUIRED";attempts:number;nextAt:number;attemptId?:string;fence?:string;deviceId?:string;instanceId?:string;checkedAt?:number;providerStatus?:string;providerDetailStatus?:string;provider1300Reported?:boolean;archiveFinalReported?:boolean;archiveApprovalStatus?:string;archiveReportStatus?:string;archiveSendingStatus?:string;archiveCanceled?:boolean;archiveContested?:boolean;xmlVerified?:boolean;xmlSha256?:string;pdfState?:"AVAILABLE_UNVERIFIED"|"VERIFIED"|"MISSING"|"INVALID";pdfSha256?:string;qrVerified?:boolean;canonicalIntake?:boolean;canonicalPdf?:boolean;sourceRelationVerified?:boolean;documentId?:string;code?:string};
const MAX_RECONCILE_ATTEMPTS=16,READ_CLAIM_MS=120000;
async function saveReconcile(db:DB,lease:OfficeFence,j:Row,previous:string,next:Reconcile,now=Date.now()){
 const g=officeFenceCondition(lease,lease.tenant,now);
 const q=await db.prepare("UPDATE json_store SET data=json_set(data,'$.reconcile',json(?)),updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data=?"+g.sql).bind(JSON.stringify(next),new Date(now).toISOString(),key(j.tenant,j.draftId),PROD_SEND_SCOPE,j.tenant,previous,...g.args).run();
 return Number(q.meta.changes)===1;
}
const safeCode=(v:unknown)=>typeof v==="string"&&/^[A-Z][A-Z0-9_]{1,79}$/.test(v)?v:"LIVE_READBACK_REVIEW_REQUIRED";
const wait=(r:Reconcile,now:number,code:string):Reconcile=>({...r,state:r.attempts>=MAX_RECONCILE_ATTEMPTS?"REVIEW_REQUIRED":"WAITING",nextAt:now+Math.min(900000,60000*2**Math.min(r.attempts-1,4)),checkedAt:now,code,attemptId:undefined,fence:undefined,deviceId:undefined,instanceId:undefined});
function approvedXml(t:Task){return new TextDecoder("utf-8",{fatal:true}).decode(Uint8Array.from(atob(t.base64),c=>c.charCodeAt(0)))}
async function taxAndDate(db:DB,t:Task){
 const q=expectedOfficialQr(approvedXml(t),t.kind);
 const row=await db.prepare("SELECT tax_number FROM main_companies WHERE slug=? AND is_active=1 LIMIT 1").bind(t.tenant).first<{tax_number:string}>();
 if(!row||row.tax_number!==q.vkntckn||await digest(q.vkntckn!)!==t.senderHash||await digest(q.avkntckn!)!==t.receiverHash)throw Error("LIVE_READBACK_COMPANY_CHANGED");
 return {taxCode:row.tax_number,from:q.tarih!,to:q.tarih!};
}
/** Reuse existing exact ETTN read-only provider operation. Never send or requeue a
 * document, never overwrite an existing uncertain intake. A timed-out READ may
 * retry; an interrupted INTAKING must be reviewed instead. */
export async function nextLiveReconcileTask(db:DB,bucket:Bucket,lease:OfficeFence,now=Date.now()){
 const g=officeFenceCondition(lease,lease.tenant,now);
 const row=await db.prepare("SELECT data FROM json_store WHERE scope=? AND main_company_slug=? AND json_extract(data,'$.status')='PROVIDER_ACCEPTED' AND COALESCE(json_extract(data,'$.reconcile.state'),'') NOT IN ('COMPLETE','REVIEW_REQUIRED') AND COALESCE(json_extract(data,'$.reconcile.nextAt'),0)<=?"+g.sql+" ORDER BY updated_at,id LIMIT 1").bind(PROD_SEND_SCOPE,lease.tenant,now,...g.args).first<{data:string}>();
 if(!row)return null;
 const j=JSON.parse(row.data) as Row;
 if(j.tenant!==lease.tenant||j.environment!=="PROD"||!uuid.test(j.providerEttn||"")||!uuid.test(j.draftId)||!uuid.test(j.claimId))return null;
 const prior=j.reconcile;
 if(prior?.state==="INTAKING"){await saveReconcile(db,lease,j,row.data,{...prior,state:"REVIEW_REQUIRED",code:"LIVE_INTAKE_RESULT_UNCERTAIN"},now);return null}
 if((prior?.attempts||0)>=MAX_RECONCILE_ATTEMPTS){await saveReconcile(db,lease,j,row.data,{...prior!,state:"REVIEW_REQUIRED",code:"LIVE_READBACK_RETRY_LIMIT"},now);return null}
 try{
  const t=await readTask(bucket,j),scope=await taxAndDate(db,t),attemptId=crypto.randomUUID();
  const next:Reconcile={...prior,state:"READING",attempts:(prior?.attempts||0)+1,nextAt:now+READ_CLAIM_MS,attemptId,fence:lease.fence,deviceId:lease.deviceId,instanceId:lease.instanceId};
  if(!await saveReconcile(db,lease,j,row.data,next,now))return null;
  return {jobId:attemptId,source:j.kind==="E_ARSIV"?"ARCHIVE_OUT" as const:j.kind==="E_FATURA"?"INVOICE_OUT" as const:"DISPATCH_OUT" as const,ettn:j.providerEttn!,fence:lease.fence,reconcile:true,...scope};
 }catch(e){await saveReconcile(db,lease,j,row.data,{...prior,state:"REVIEW_REQUIRED",attempts:prior?.attempts||0,nextAt:now,code:safeCode((e as Error).message)},now);return null}
}
async function reconcileByAttempt(db:DB,tenant:string,attempt:unknown){
 if(typeof attempt!=="string"||!uuid.test(attempt))return null;
 const r=await db.prepare("SELECT data FROM json_store WHERE scope=? AND main_company_slug=? AND json_extract(data,'$.status')='PROVIDER_ACCEPTED' AND json_extract(data,'$.reconcile.attemptId')=? LIMIT 1").bind(PROD_SEND_SCOPE,tenant,attempt).first<{data:string}>();
 return r?{raw:r.data,j:JSON.parse(r.data) as Row}:null;
}
export async function isLiveReconcileTask(db:DB,tenant:string,attempt:unknown){return Boolean(await reconcileByAttempt(db,tenant,attempt))}
type Intake=(input:{entry:{source:"INVOICE_OUT"|"DISPATCH_OUT"|"ARCHIVE_OUT";ettn:string};identity:ReturnType<typeof validateOfficeArchiveXml>;xml:ArrayBuffer;pdf:ArrayBuffer|null;strictPdf?:boolean})=>Promise<{existing:boolean;pdf:boolean;documentId?:string}>;
export async function acceptLiveReconcileOriginal(db:DB,bucket:Bucket,lease:OfficeFence,form:FormData,intake:Intake,now=Date.now(),readOriginal?:SourceReader){
 const saved=await reconcileByAttempt(db,lease.tenant,form.get("jobId")),j=saved?.j,r=j?.reconcile;
 if(!saved||!j||!r||j.tenant!==lease.tenant||r.state!=="READING"||r.nextAt<=now||r.fence!==lease.fence||r.deviceId!==lease.deviceId||r.instanceId!==lease.instanceId||form.get("fence")!==lease.fence||form.get("ettn")!==j.providerEttn)throw Error("LIVE_READBACK_TASK_MISMATCH");
 const source=j.kind==="E_ARSIV"?"ARCHIVE_OUT" as const:j.kind==="E_FATURA"?"INVOICE_OUT" as const:"DISPATCH_OUT" as const;
 if(form.get("source")!==source)throw Error("LIVE_READBACK_TASK_MISMATCH");
 const save=async(next:Reconcile)=>{if(!await saveReconcile(db,lease,j,saved.raw,next,now))throw Error("LIVE_READBACK_CONFLICT");return next};
 if(form.get("result")!=="OK")return save(wait(r,now,safeCode(form.get("errorCode"))));
 let xml:ArrayBuffer,identity:ReturnType<typeof validateOfficeArchiveXml>,proof:Reconcile,pdfBytes:ArrayBuffer|null=null,task:Task;
 try{
  const t=task=await readTask(bucket,j),scope=await taxAndDate(db,t),file=form.get("xml");
  if(!(file instanceof File)||file.size>OFFICE_ARCHIVE_MAX_BYTES)throw Error("LIVE_READBACK_XML_REQUIRED");
  xml=await file.arrayBuffer();identity=validateOfficeArchiveXml(xml,{source,ettn:j.providerEttn!},scope.taxCode,scope.from,scope.to);
  compareApprovedOriginal(approvedXml(t),new TextDecoder("utf-8",{fatal:true}).decode(xml),t.kind,{ettn:j.providerEttn!,documentNo:j.documentNo!});
  const status=String(form.get("providerStatus")||""),detail=String(form.get("providerDetailStatus")||"");
  const bool=(name:string)=>{const v=form.get(name);if(v!=="true"&&v!=="false")throw Error("ARCHIVE_READBACK_ENUM_REQUIRED");return v==="true"};
  const archive=t.kind==="E_ARSIV"?{status,approvalStatus:String(form.get("archiveApprovalStatus")||""),reportStatus:String(form.get("archiveReportStatus")||""),sendingStatus:String(form.get("archiveSendingStatus")||""),isCanceled:bool("archiveCanceled"),isContested:bool("archiveContested")}:null;
  const classification=archive?classifyArchiveReadback(archive):null;
  const p=classification?{status,detail:"",provider1300Reported:false,reviewRequired:classification.reviewRequired}:readbackProviderState(status,detail);
  const xmlSha256=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",xml)),v=>v.toString(16).padStart(2,"0")).join("");
  if(r.xmlSha256&&r.xmlSha256!==xmlSha256&&r.canonicalIntake)throw Error("LIVE_READBACK_ORIGINAL_CHANGED");
  let pdfState:Reconcile["pdfState"]=form.get("pdfState")==="MISSING"?"MISSING":"INVALID",pdfSha256:string|undefined;
  const pdf=form.get("pdf");
  if(pdf instanceof File&&pdf.size&&pdf.size+file.size<=OFFICE_ARCHIVE_MAX_BYTES){try{const bytes=await pdf.arrayBuffer();verifyIsnetDownloadedFile("pdf",bytes,"application/pdf");pdfSha256=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),v=>v.toString(16).padStart(2,"0")).join("");pdfState="AVAILABLE_UNVERIFIED";if(form.get("qrPdfSha256")===pdfSha256&&typeof form.get("qrText")==="string"){verifyDecodedOfficialQr(new TextDecoder("utf-8",{fatal:true}).decode(xml),t.kind,String(form.get("qrText")));pdfBytes=bytes;pdfState="VERIFIED"}}catch{/* not a verified PDF */}}
  proof={...r,providerStatus:p.status,providerDetailStatus:p.detail,provider1300Reported:p.provider1300Reported,...(archive&&classification?{archiveFinalReported:classification.providerFinalReported,archiveApprovalStatus:archive.approvalStatus,archiveReportStatus:archive.reportStatus,archiveSendingStatus:archive.sendingStatus,archiveCanceled:archive.isCanceled,archiveContested:archive.isContested}:{}),xmlVerified:true,xmlSha256,pdfState,pdfSha256,qrVerified:pdfState==="VERIFIED",checkedAt:now,code:undefined};
  if(p.reviewRequired||(t.source&&["Alici_Reddetti","Alici_Iade_Etti","Iade_Edildi"].includes(p.status)))return save({...proof,state:"REVIEW_REQUIRED",code:"LIVE_PROVIDER_STATUS_REVIEW_REQUIRED"});
 }catch(e){return save({...r,state:"REVIEW_REQUIRED",checkedAt:now,code:safeCode((e as Error).message)})}
 if(!(j.kind==="E_ARSIV"?proof.archiveFinalReported:proof.provider1300Reported))return save(wait(proof,now,"LIVE_GIB_STATUS_PENDING"));
 // First immutable XML and QR-verified PDF enter the existing canonical intake.
 // A missing or unverified PDF remains pending; no write or send retry on uncertain intake.
 if(proof.canonicalIntake&&!pdfBytes)return save(wait(proof,now,"LIVE_PDF_QR_PENDING"));
 const claiming={...proof,state:"INTAKING" as const,nextAt:now+READ_CLAIM_MS};
 await save(claiming);
 const claimed=await reconcileByAttempt(db,lease.tenant,r.attemptId);
 if(!claimed||claimed.j.reconcile?.state!=="INTAKING")throw Error("LIVE_READBACK_CONFLICT");
 let final:Reconcile;
 try{const result=await intake({entry:{source,ettn:j.providerEttn!},identity,xml,pdf:pdfBytes,strictPdf:!!pdfBytes});if(pdfBytes&&!result.pdf)throw Error("LIVE_PDF_INTAKE_REVIEW");if(task.source){if(task.kind==="E_ARSIV")throw Error("LIVE_ARCHIVE_SOURCE_REVIEW_REQUIRED");if(!readOriginal)throw Error("LIVE_SOURCE_ORIGINAL_REQUIRED");const src=task.source.proof[0]!,bytes=await readOriginal(src.sourceAssetId),actual=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",typeof bytes==="string"?new TextEncoder().encode(bytes):new Uint8Array(bytes))),v=>v.toString(16).padStart(2,"0")).join("");if(actual!==src.xmlSha256)throw Error("LIVE_SOURCE_PROOF_CHANGED");if(!result.documentId||!j.sourceProofSha256||!r.attemptId)throw Error("LIVE_SOURCE_RELATION_IDENTITY");await recordOfficialSourceRelation(db,lease,{tenant:j.tenant,draftId:j.draftId,claimId:j.claimId,version:j.version,kind:task.kind,storedPayload:task.source.storedPayload,proof:task.source.proof,childId:result.documentId,providerEttn:j.providerEttn!,documentNo:j.documentNo!,sourceProofSha256:j.sourceProofSha256,attemptId:r.attemptId});}const done={...claiming,canonicalIntake:true,sourceRelationVerified:!!task.source,canonicalPdf:!!pdfBytes&&result.pdf,documentId:result.documentId??claiming.documentId,checkedAt:Date.now()};final=done.canonicalPdf?{...done,state:"COMPLETE",code:"LIVE_DRIVE_ARCHIVE_PENDING"}:wait(done,now,"LIVE_PDF_QR_PENDING")}
 catch(e){final={...claiming,state:"REVIEW_REQUIRED",checkedAt:Date.now(),code:safeCode((e as Error).message)}}
 if(!await saveReconcile(db,lease,j,claimed.raw,final,Date.now()))throw Error("LIVE_INTAKE_RESULT_UNCERTAIN");
 return final;
}

/** Internal read-only proof target; never comes from an operator body. */
export async function liveArchiveProofTarget(db:DB,tenant:string,draftId:string){
 const j=await readRow(db,tenant,draftId),r=j?.reconcile;
 if(j?.status!=="PROVIDER_ACCEPTED"||!r||!(j.kind==="E_ARSIV"?r.archiveFinalReported:r.provider1300Reported)||!r.xmlVerified||!r.qrVerified||!r.canonicalPdf||!uuid.test(r.documentId||"")||!uuid.test(j.providerEttn||"")||!j.documentNo||!hex.test(r.xmlSha256||"")||!hex.test(r.pdfSha256||""))return null;
 return {documentId:r.documentId!,ettn:j.providerEttn!,documentNo:j.documentNo,xmlSha256:r.xmlSha256!,pdfSha256:r.pdfSha256!};
}
