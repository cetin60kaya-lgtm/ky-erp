import {readStoredScopeInventory} from "./isnet-scope-inventory-export.ts";
import {listScopeRepairGroups,listScopeRepairReceipts,undoScopeIndexRepair} from "./isnet-scope-index-repair.ts";
// Narrow heartbeat route, separate from user sessions and existing File Hub keys.
// Native send endpoints accept only an existing server-owned immutable claim, never arbitrary SOAP or remote shell.
import type {Context,Hono} from "hono";
import {getAuthenticatedUser} from "./auth-cloud";
import {selections} from "./e-belge-adapter-company-routes";
import {accountingAccess,accountingTenantReadAllowed,accountingTenantCandidates} from "./accounting-access-policy";
import {authorizeOfficeDevice,heartbeatOfficeDevice,officeRegistry,officeStatus,officeLeaseKey,OFFICE_LEASE_SCOPE,type OfficeFence} from "./isnet-office-coordinator.ts";
import {getOfficeArchiveJob,queueOfficeArchiveJob,queueOfficeArchiveRecovery,officeArchiveTick,maybeQueueOfficeAutoArchive,acceptOfficeArchiveDocument,OFFICE_ARCHIVE_MAX_BYTES} from "./isnet-office-archive-jobs.ts";
import {officeApprovalDidNotStart} from "./isnet-office-read-jobs.ts";
import {continueIntakeTail,getOfficeIntakeJob,isOfficeIntakeTask,officeIntakeTick,maybeQueueOfficeDirectIntake,acceptOfficeIntakeDocument} from "./isnet-office-intake-jobs.ts";
import {ingestVerifiedOfficeEBelge} from "./e-belge-center-cloud.ts";
import {canResumeNewPeriod,getOfficeReadJob,getOfficeManualApproval,getOfficeActiveReadJob,officeReadSelection,getOfficeReadDifference,authorizeOfficeReadIntake,queueOfficeReadJob,officeReadTick,getOfficeAutomation,saveOfficeAutomation,maybeQueueOfficeScheduledRead,OFFICE_AUTOMATION_POLICY} from "./isnet-office-read-jobs.ts";
import {LIVE_ENDPOINTS,LIVE_NOT_BEFORE,normalizeLiveProbe} from "./isnet-live-contract.ts";
import {nextLiveOfficeSend,grantQueuedLiveSend,settleQueuedLiveSend,liveSendStatus,nextLiveReconcileTask,isLiveReconcileTask,acceptLiveReconcileOriginal} from "./isnet-prod-send-queue.ts";
import {processLiveDocumentArchive} from "./isnet-prod-drive-proof.ts";
import {nextOperatorLivePreparation,settleOperatorLivePreparation} from "./isnet-prod-operator-preflight.ts";
import {readFileHubAssetForMail,requestIsnetDriveScope,verifyIsnetDriveScopeStep,requireIsnetDriveScope,repairIsnetDriveScopeStep,maintainIsnetDriveScope,reconcileIsnetScopeXml,isnetScopeXmlReadSteps,isnetScopeConflictEvidenceSource} from "./file-hub-cloud-oauth.ts";
import {getScopeIndexConflictDetails,getScopeProofView} from "./isnet-archive-scope.ts";
import {getScopeXmlRead,queueScopeXmlRead,stepScopeXmlRead} from "./isnet-scope-xml-read.ts";
import {canManageOwnCompanyStorage} from "./file-hub-company-owner-access";
import {canReadScopeConflictDetails} from "./isnet-scope-conflict-access.ts";
import {readScopeConflictPdfEvidence} from "./isnet-scope-conflict-evidence.ts";
import {previewScopeLocationRetirement,retireScopeLocation} from "./isnet-scope-retire-location.ts";
type Env={Bindings:Cloudflare.Env & {ISNET_OFFICE_REGISTRY_JSON?:string};Variables:{requestId:string}};
export const OFFICE_HEARTBEAT_PATH="/api/isnet/office/heartbeat";
export function isOfficeHeartbeatRequest(path:string,method:string){return path===OFFICE_HEARTBEAT_PATH&&method==="POST";}
export const OFFICE_ARCHIVE_PATH="/api/isnet/office/archive-document";
export const OFFICE_SEND_GRANT_PATH="/api/isnet/office/send-grant",OFFICE_SEND_RECEIPT_PATH="/api/isnet/office/send-receipt",OFFICE_PREPARATION_RECEIPT_PATH="/api/isnet/office/preparation-receipt";
export function isOfficeNativeRequest(path:string,method:string){return isOfficeHeartbeatRequest(path,method)||path===OFFICE_ARCHIVE_PATH&&method==="POST"||path===OFFICE_SEND_GRANT_PATH&&method==="POST"||path===OFFICE_SEND_RECEIPT_PATH&&method==="POST"||path===OFFICE_PREPARATION_RECEIPT_PATH&&method==="POST"}
const error=(code:string)=>({ok:false,error:{code,message:"İşNet ofis bağlantısı doğrulanamadı."}});
const scopeLog=(phase:string,requestId:string,code?:string)=>console.info(JSON.stringify({event:"ISNET_SCOPE_HTTP",phase,requestId,...(code?{code}:{})}));
export function registerIsnetOfficeRoutes(app:Hono<Env>){
 app.post(OFFICE_HEARTBEAT_PATH,async c=>{
  c.header("Cache-Control","no-store");
  // This path is called by a native agent over HTTPS, never by the browser.
  // CF-Connecting-IP comes from Cloudflare on the canonical API ingress.
  const url=new URL(c.req.url);
  if(url.hostname!=="api.kyerp.net"||url.protocol!=="https:"||!c.req.raw.cf||c.req.header("Origin"))return c.json(error("OFFICE_DEVICE_DENIED"),403);
  if(!c.env.ISNET_OFFICE_REGISTRY_JSON)return c.json(error("OFFICE_NOT_CONFIGURED"),503);
  let d:Awaited<ReturnType<typeof authorizeOfficeDevice>>;
  try{
   d=await authorizeOfficeDevice(officeRegistry(c.env.ISNET_OFFICE_REGISTRY_JSON),{
    tenant:c.req.header("X-KYERP-Tenant-Slug")||"",deviceId:c.req.header("X-KYERP-Agent-Id")||"",
    instanceId:c.req.header("X-KYERP-Office-Instance")||"",presentedSecret:c.req.header("X-KYERP-Agent-Token")||"",
    trustedEdgeIp:c.req.header("CF-Connecting-IP")||"",
   });
  }catch{return c.json(error("OFFICE_DEVICE_DENIED"),403)}
  try{
   const enabled=await selections(c,d.tenant);
   if(enabled.selected.ISNET!==true||enabled.enabled.ISNET!==true)return c.json(error("ISNET_ADAPTER_INACTIVE"),409);
   // Optional bounded metadata only; old heartbeat agents without body remain compatible.
   let probe=null,readReport:unknown=null,readProtocol=0,sendProtocol=0,prepareProtocol=0,reconcileProtocol=0,leaseOnly=false;
   if(c.req.raw.body){
    const reader=c.req.raw.body.getReader();let size=0,raw="";const decoder=new TextDecoder();
    try{while(true){const x=await reader.read();if(x.done)break;size+=x.value.byteLength;if(size>4096){await reader.cancel();return c.json(error("OFFICE_PROBE_TOO_LARGE"),400)}raw+=decoder.decode(x.value,{stream:true})}raw+=decoder.decode()}finally{reader.releaseLock()}
    if(raw){try{const value=JSON.parse(raw);readReport=value.readReport??null;leaseOnly=value.leaseOnly===true;readProtocol=value.readProtocol===1?1:0;sendProtocol=value.sendProtocol===1?1:0;prepareProtocol=value.prepareProtocol===1?1:0;reconcileProtocol=value.reconcileProtocol===1?1:0;if(value.liveProbe!=null){probe=normalizeLiveProbe(value.liveProbe,Date.now());if(!probe)return c.json(error("OFFICE_PROBE_INVALID"),400)}}catch{return c.json(error("OFFICE_PROBE_INVALID"),400)}}
   }
   const result=await heartbeatOfficeDevice(c.env.DB,d,Date.now(),probe,leaseOnly?1:readProtocol,leaseOnly?1:prepareProtocol);
   // Connectivity renewal during a running native read/intake: no queue or send calls.
   if(leaseOnly)return c.json({ok:true,data:{role:result.role,leaseKeepaliveProtocol:1,providerAuthorized:false,sendEnabled:false}});
   // Only a previously authorized, immutable, durable reservation can become a send task.
   // Old agents receive exactly the existing read-only protocol.
   if(result.lease&&sendProtocol===1&&!readReport){
    try{const sendTask=await nextLiveOfficeSend(c.env.DB,c.env.FILES,result.lease);if(sendTask)return c.json({ok:true,data:{...result,sendTask,readTask:null,archiveTask:null,providerAuthorized:true,sendEnabled:true,pollAfterMs:1000}})}catch{/* Failed queue read cannot authorize a send. Existing read service stays available. */}
   }
   // Preparation is read-only with respect to the provider; never returns sendEnabled.
   if(result.lease&&prepareProtocol===1&&!readReport){
    try{const preparationTask=await nextOperatorLivePreparation(c.env.DB,c.env.FILES,result.lease);if(preparationTask)return c.json({ok:true,data:{...result,preparationTask,readTask:null,archiveTask:null,providerAuthorized:false,sendEnabled:false,pollAfterMs:1000}})}catch{/* Failed preparation leaves the existing read service available. */}
   }
   if(result.lease&&reconcileProtocol===1&&!readReport){
    try{const archiveTask=await nextLiveReconcileTask(c.env.DB,c.env.FILES,result.lease);if(archiveTask)return c.json({ok:true,data:{...result,readTask:null,archiveTask,providerAuthorized:false,sendEnabled:false,pollAfterMs:1000}})}catch{/* No resubmit or fallback write on a failed reconciliation. */}
   }
   let readTask=null,archiveTask=null,archiveBusy=false;if(result.lease&&readProtocol===1){try{const a=await officeArchiveTick(c.env.DB,result.lease);archiveTask=a.task;archiveBusy=a.busy;if(!archiveBusy){const direct=await officeIntakeTick(c.env.DB,result.lease);archiveTask=direct.task;archiveBusy=direct.busy;if(!archiveBusy){readTask=await officeReadTick(c.env.DB,result.lease,readReport);if(!readTask){await maybeQueueOfficeDirectIntake(c.env.DB,result.lease);await maybeQueueOfficeAutoArchive(c.env.DB,result.lease,Date.now(),(binding,ready)=>requireIsnetDriveScope(c,d.tenant,binding,ready));const intake=await getOfficeIntakeJob(c.env.DB,d.tenant);if(!["QUEUED","RUNNING"].includes(intake?.state||""))await maybeQueueOfficeScheduledRead(c.env.DB,d.tenant,await getOfficeArchiveJob(c.env.DB,d.tenant),Date.now(),result.lease,true,intake?.autoPaused===true&&!canResumeNewPeriod(await getOfficeAutomation(c.env.DB,d.tenant),intake))}}}}catch(e){const code=e instanceof Error?e.message:"";console.info(JSON.stringify({event:"ISNET_OFFICE_TICK",phase:"READ_OR_ARCHIVE_STORAGE_FAILED",code:/^[A-Z_]{3,70}$/.test(code)?code:"OFFICE_STORAGE_UNAVAILABLE"}))}}
   // Only the verified idle leader can advance an existing read-only proof.
   // It cannot initiate a repair or financial movement. It may resume only an
   // already owner-approved, immutable repair plan under its existing fence.
   if(result.lease&&readProtocol===1&&!readTask&&!archiveBusy){try{const [a,r]=await Promise.all([getOfficeArchiveJob(c.env.DB,d.tenant),getOfficeActiveReadJob(c.env.DB,d.tenant)]);if(!["QUEUED","RUNNING"].includes(a?.state||"")&&!["QUEUED","RUNNING"].includes(a?.recovery?.state||""))c.executionCtx.waitUntil(maintainIsnetDriveScope(c,d.tenant,a?.state==="COMPLETE"?a.updatedAt:0,["QUEUED","RUNNING"].includes(r?.state||"")?undefined:result.lease).catch(e=>scopeLog("OFFICE_SLICE_FAILED",c.get("requestId")||crypto.randomUUID(),/^DRIVE_SCOPE_[A-Z_]{1,55}$/.test(String(e?.message))?String(e.message):"DRIVE_SCOPE_STORAGE_UNAVAILABLE")))}catch{/* Headless proof is independent of heartbeat. */}}
   // A heartbeat or lease is never proof that the live provider is authorized.
   return c.json({ok:true,data:{...result,readTask,archiveTask,leaseKeepaliveProtocol:1,providerAuthorized:false,sendEnabled:false,pollAfterMs:readTask||archiveTask?1000:30000}});
  }catch{return c.json({ok:false,error:{code:"OFFICE_STORAGE_UNAVAILABLE",message:"Ofis cihazı doğrulandı ancak KYERP bağlantı kaydı geçici olarak okunamadı veya güncellenemedi. Cihaz yetkisini değiştirmeyin."}},503)}
 });
 // The native routes are authenticated independently of browser sessions.
 const nativeDevice=async(c:Context<Env>)=>{
  const url=new URL(c.req.url);
  if(url.hostname!=="api.kyerp.net"||url.protocol!=="https:"||!c.req.raw.cf||c.req.header("Origin")||!c.env.ISNET_OFFICE_REGISTRY_JSON)throw Error("OFFICE_DEVICE_DENIED");
  return authorizeOfficeDevice(officeRegistry(c.env.ISNET_OFFICE_REGISTRY_JSON),{tenant:c.req.header("X-KYERP-Tenant-Slug")||"",deviceId:c.req.header("X-KYERP-Agent-Id")||"",instanceId:c.req.header("X-KYERP-Office-Instance")||"",presentedSecret:c.req.header("X-KYERP-Agent-Token")||"",trustedEdgeIp:c.req.header("CF-Connecting-IP")||""});
 };
 const nativeBody=async(c:Context<Env>)=>{
  if(!c.req.raw.body||!(c.req.header("Content-Type")||"").startsWith("application/json"))throw Error("LIVE_REQUEST_INVALID");
  const reader=c.req.raw.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let size=0,raw="";
  try{for(;;){const x=await reader.read();if(x.done)break;size+=x.value.byteLength;if(size>8192){await reader.cancel();throw Error("LIVE_REQUEST_LIMIT")}raw+=decoder.decode(x.value,{stream:true})}raw+=decoder.decode()}finally{reader.releaseLock()}
  const v=JSON.parse(raw);if(!v||typeof v!=="object"||Array.isArray(v))throw Error("LIVE_REQUEST_INVALID");return v;
 };
 app.post(OFFICE_SEND_GRANT_PATH,async c=>{
  c.header("Cache-Control","no-store");
  let d;try{d=await nativeDevice(c)}catch{return c.json(error("OFFICE_DEVICE_DENIED"),403)}
  try{
   const b=await nativeBody(c),enabled=await selections(c,d.tenant);
   if(enabled.selected.ISNET!==true||enabled.enabled.ISNET!==true)return c.json(error("ISNET_ADAPTER_INACTIVE"),409);
   const row=await c.env.DB.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(officeLeaseKey(d.tenant),OFFICE_LEASE_SCOPE,d.tenant).first<{data:string}>();
   const lease=JSON.parse(row?.data||"null") as OfficeFence|null;
   if(!lease||lease.tenant!==d.tenant||lease.deviceId!==d.deviceId||lease.instanceId!==d.instanceId||lease.expiresAt<=Date.now())return c.json(error("OFFICE_LEASE_EXPIRED"),409);
   const data=await grantQueuedLiveSend(c.env.DB,c.env.FILES,d,lease,b.draftId,b.binding,async asset=>(await readFileHubAssetForMail(c,d.tenant,asset,8*1024*1024)).bytes);
   return c.json({ok:true,data});
  }catch{return c.json(error("LIVE_GRANT_REVIEW_REQUIRED"),409)}
 });
 app.post(OFFICE_SEND_RECEIPT_PATH,async c=>{
  c.header("Cache-Control","no-store");
  let d;try{d=await nativeDevice(c)}catch{return c.json(error("OFFICE_DEVICE_DENIED"),403)}
  // A previously dispatched claim may settle even when the adapter was paused or
  // the leader lease expired. This route cannot dispatch any document.
  try{const b=await nativeBody(c),status=await settleQueuedLiveSend(c.env.DB,c.env.FILES,d,b.draftId,b.claimId,b.receipt);return c.json({ok:true,data:{status,finalStatusVerified:false}})}catch{return c.json(error("LIVE_SETTLE_REVIEW_REQUIRED"),409)}
 });
 app.post(OFFICE_PREPARATION_RECEIPT_PATH,async c=>{
  c.header("Cache-Control","no-store");
  let d;try{d=await nativeDevice(c)}catch{return c.json(error("OFFICE_DEVICE_DENIED"),403)}
  try{const b=await nativeBody(c),enabled=await selections(c,d.tenant);if(enabled.selected.ISNET!==true||enabled.enabled.ISNET!==true)return c.json(error("ISNET_ADAPTER_INACTIVE"),409);const data=await settleOperatorLivePreparation(c.env.DB,c.env.FILES,d,b);return c.json({ok:true,data})}catch{return c.json(error("LIVE_PREP_RECEIPT_REVIEW_REQUIRED"),409)}
 });
 app.get("/api/isnet/office/send-status",async c=>{
  c.header("Cache-Control","no-store");
  const user=await getAuthenticatedUser(c),tenants=accountingTenantCandidates(c.req.query("mainCompanySlug")||"",c.req.header("X-KYERP-Tenant-Slug")||"",{});
  if(tenants.length!==1||!user||!accountingTenantReadAllowed(user,tenants[0]!)||!accountingAccess(user,"GET",c.req.path))return c.json(error("FORBIDDEN"),403);
  try{return c.json({ok:true,data:{claim:await liveSendStatus(c.env.DB,tenants[0]!,c.req.query("draftId")||"")}})}catch{return c.json(error("LIVE_SEND_STATUS_UNAVAILABLE"),409)}
 });
 app.get("/api/isnet/office/archive-job",async c=>{
  c.header("Cache-Control","no-store");c.header("X-KYERP-ISNET-Recovery","pdf-readback-v3");
  const user=await getAuthenticatedUser(c),tenants=accountingTenantCandidates(c.req.query("mainCompanySlug")||"",c.req.header("X-KYERP-Tenant-Slug")||"",{});
  if(tenants.length!==1||!user||!accountingTenantReadAllowed(user,tenants[0]!)||!accountingAccess(user,"GET",c.req.path))return c.json(error("FORBIDDEN"),403);
  // Archive and scope state are independent: one broken read must not hide the other.
  const tenant=tenants[0]!,requestId=c.get("requestId")||crypto.randomUUID();
  const [job,scope]=await Promise.allSettled([getOfficeArchiveJob(c.env.DB,tenant),getScopeProofView(c.env.DB,tenant)]);
  if(job.status==="rejected")scopeLog("ARCHIVE_STATUS_FAILED",requestId,"ARCHIVE_STATUS_UNAVAILABLE");
  if(scope.status==="rejected")scopeLog("SCOPE_STATUS_FAILED",requestId,"DRIVE_SCOPE_STATUS_UNAVAILABLE");
  return c.json({ok:true,data:{mainCompanySlug:tenant,...(job.status==="fulfilled"?{job:job.value}:{jobError:"ARCHIVE_STATUS_UNAVAILABLE"}),...(scope.status==="fulfilled"?{scope:scope.value}:{scopeError:"DRIVE_SCOPE_STATUS_UNAVAILABLE"}),requestId}});
 });
 app.get("/api/isnet/office/archive-scope",async c=>{
  c.header("Cache-Control","no-store");c.header("X-KYERP-ISNET-Scope","root-proof-v3");
  const user=await getAuthenticatedUser(c),tenants=accountingTenantCandidates(c.req.query("mainCompanySlug")||"",c.req.header("X-KYERP-Tenant-Slug")||"",{});
  if(tenants.length!==1||!user||!accountingTenantReadAllowed(user,tenants[0]!)||!accountingAccess(user,"GET",c.req.path))return c.json(error("FORBIDDEN"),403);
  const inventoryProofId=c.req.query("inventoryProofId");
  if(inventoryProofId!==undefined){
   const tenant=tenants[0]!;
   if(!canReadScopeConflictDetails(user,tenant))return c.json(error("FORBIDDEN"),403);
   try{return c.json({ok:true,data:{mainCompanySlug:tenant,inventory:await readStoredScopeInventory(c.env.DB,tenant,inventoryProofId)}})}
   catch(e){const code=String((e as Error).message);
    if(code==="DRIVE_SCOPE_EXPORT_INPUT_INVALID")return c.json(error(code),400);
    if(code==="DRIVE_SCOPE_EXPORT_STALE"||code==="DRIVE_SCOPE_EXPORT_LIMIT")return c.json(error(code),409);
    return c.json(error("DRIVE_SCOPE_EXPORT_UNAVAILABLE"),503);
   }
  }
  if(c.req.query("repairReceipts")==="1"){
   const tenant=tenants[0]!;
   if(!canManageOwnCompanyStorage(user,tenant)||!accountingAccess(user,"PUT","/api/isnet/office/archive-job"))return c.json(error("FORBIDDEN"),403);
   try{return c.json({ok:true,data:{mainCompanySlug:tenant,groups:await listScopeRepairGroups(c.env.DB,tenant),receipts:await listScopeRepairReceipts(c.env.DB,tenant,c.req.query("repairId"))}})}
   catch{return c.json(error("DRIVE_SCOPE_RECEIPTS_UNAVAILABLE"),503)}
  }
  const conflictProofId=c.req.query("conflictProofId");
  if(conflictProofId!==undefined){
   const tenant=tenants[0]!;
   if(!canReadScopeConflictDetails(user,tenant))return c.json(error("FORBIDDEN"),403);
   try{
    if(c.req.query("retirePreview")==="1"){
     if(!accountingAccess(user,"PUT","/api/isnet/office/archive-job"))return c.json(error("FORBIDDEN"),403);
     const retirement=await previewScopeLocationRetirement({db:c.env.DB,tenant,actor:String(user.id),proofId:conflictProofId,source:()=>isnetScopeConflictEvidenceSource(c,tenant)});
     return c.json({ok:true,data:{mainCompanySlug:tenant,proofId:conflictProofId,retirement}});
    }
    if(c.req.query("pdfEvidence")==="1")return c.json({ok:true,data:{mainCompanySlug:tenant,pdfEvidence:await readScopeConflictPdfEvidence(c.env.DB,tenant,conflictProofId,()=>isnetScopeConflictEvidenceSource(c,tenant))}});
    return c.json({ok:true,data:{mainCompanySlug:tenant,diagnostic:await getScopeIndexConflictDetails(c.env.DB,tenant,conflictProofId)}});
   }
   catch(e){
    const code=(e as Error).message;
    if(code==="DRIVE_SCOPE_DIAGNOSTIC_INPUT_INVALID")return c.json({ok:false,error:{code,message:"Tarama kimliği geçersiz."}},400);
    if(code==="DRIVE_SCOPE_DIAGNOSTIC_STALE")return c.json({ok:false,error:{code,message:"Bu tarama veya dizin durumu değişti. Güncel tarama durumunu okuyun."}},409);
    return c.json({ok:false,error:{code:"DRIVE_SCOPE_DIAGNOSTIC_UNAVAILABLE",message:"Dizin çakışması geçici olarak okunamadı."}},503);
   }
  }
  const requestId=c.get("requestId")||crypto.randomUUID();
  try{return c.json({ok:true,data:{mainCompanySlug:tenants[0],scope:await getScopeProofView(c.env.DB,tenants[0]!),requestId}})}catch{scopeLog("SCOPE_STATUS_FAILED",requestId,"DRIVE_SCOPE_STATUS_UNAVAILABLE");return c.json({ok:false,error:{code:"DRIVE_SCOPE_STATUS_UNAVAILABLE",message:"Son tarama durumu geçici olarak okunamadı. Yeni tarama başlatılmadı."},requestId},503)}
 });
 // Re-read the current adapter only after acquiring the stage lease; the
 // signed owner status GET itself reads no provider configuration.
 const runXmlRead=(c:Context<Env>,tenant:string,actor:string,id:string)=>stepScopeXmlRead(c.env.DB,tenant,actor,id,{
  ...isnetScopeXmlReadSteps(c,tenant,actor),
  beforeStage:async()=>{
   const current=await selections(c,tenant);
   if(current.selected.ISNET!==true||current.enabled.ISNET!==true)throw Error("ISNET_ADAPTER_INACTIVE");
  },
 });
 app.get("/api/isnet/office/archive-xml-proof",async c=>{
  c.header("Cache-Control","no-store");
  const user=await getAuthenticatedUser(c),tenants=accountingTenantCandidates(c.req.query("mainCompanySlug")||"",c.req.header("X-KYERP-Tenant-Slug")||"",{});
  if(tenants.length!==1||!user||!canManageOwnCompanyStorage(user,tenants[0]!)||!accountingAccess(user,"GET",c.req.path)||!accountingAccess(user,"PUT","/api/isnet/office/archive-job"))return c.json(error("FORBIDDEN"),403);
  const tenant=tenants[0]!,actor=String(user.id);
  try{
   const xml=await getScopeXmlRead(c.env.DB,tenant,actor,c.req.query("proofId")||"");
   if(xml&&(xml.state==="QUEUED"||xml.state==="RUNNING"))c.executionCtx.waitUntil(runXmlRead(c,tenant,actor,xml.id).catch(()=>{}));
   return c.json({ok:true,data:{mainCompanySlug:tenant,xml}});
  }catch(e){
   if((e as Error).message==="ISNET_XML_INPUT_INVALID")return c.json(error("ISNET_XML_INPUT_INVALID"),400);
   return c.json({ok:false,error:{code:"ISNET_XML_READ_UNAVAILABLE",message:"Kaydedilmiş XML doğrulama durumu geçici olarak okunamadı."}},503);
  }
 });
 app.post("/api/isnet/office/archive-job",async c=>{
  c.header("Cache-Control","no-store");c.header("X-KYERP-ISNET-Scope","root-proof-v3");
  const routeStart=Date.now(),serverRequestId=c.get("requestId")||crypto.randomUUID();
  const user=await getAuthenticatedUser(c);let body:any;try{body=await c.req.json()}catch{return c.json(error("BODY_INVALID"),400)}
  const tenants=accountingTenantCandidates(c.req.query("mainCompanySlug")||"",c.req.header("X-KYERP-Tenant-Slug")||"",body||{});
  if(tenants.length!==1||!user||!accountingTenantReadAllowed(user,tenants[0]!)||!accountingAccess(user,"POST",c.req.path))return c.json(error("FORBIDDEN"),403);
  const tenant=tenants[0]!,reconcile=body?.action==="RECONCILE";
  if(body?.action==="UNDO_SCOPE_INDEX"){
   if(!canManageOwnCompanyStorage(user,tenant)||!accountingAccess(user,"PUT",c.req.path))return c.json(error("FORBIDDEN"),403);
   if(typeof body.receiptId!=="string"||body.confirm!==true)return c.json(error("DRIVE_SCOPE_UNDO_CONFIRM_REQUIRED"),400);
   try{
    const result=await undoScopeIndexRepair(c.env.DB,tenant,String(user.id),()=>isnetScopeConflictEvidenceSource(c,tenant),body.receiptId);
    return c.json({ok:true,data:{mainCompanySlug:tenant,...result}});
   }catch(e){
    const code=String((e as Error).message);
    return c.json(error(/^DRIVE_SCOPE_UNDO_[A-Z_]+$/.test(code)?code:"DRIVE_SCOPE_UNDO_EVIDENCE_CHANGED"),409);
   }
  }
  if(body?.action==="RETIRE_STALE_PDF_LOCATION"){
   if(!canReadScopeConflictDetails(user,tenant)||!accountingAccess(user,"PUT",c.req.path))return c.json(error("FORBIDDEN"),403);
   if(typeof body.proofId!=="string"||typeof body.nonce!=="string"||typeof body.digest!=="string"||typeof body.expiresAt!=="number")return c.json(error("ISNET_RETIRE_CONFIRMATION_REQUIRED"),400);
   try{
    const result=await retireScopeLocation({db:c.env.DB,tenant,actor:String(user.id),proofId:body.proofId,source:()=>isnetScopeConflictEvidenceSource(c,tenant)},{nonce:body.nonce,digest:body.digest,expiresAt:body.expiresAt});
    return c.json({ok:true,data:{mainCompanySlug:tenant,...result}});
   }catch(e){
    const code=(e as Error).message;
    if(["ISNET_RETIRE_CONFIRMATION_REQUIRED","ISNET_RETIRE_EVIDENCE_CHANGED","DRIVE_SCOPE_DIAGNOSTIC_STALE","DRIVE_SCOPE_DIAGNOSTIC_INPUT_INVALID"].includes(code))return c.json({ok:false,error:{code,message:"Onay veya tek PDF kanıtı değişti; konum pasife alınmadı."}},409);
    return c.json({ok:false,error:{code:"ISNET_RETIRE_UNCONFIRMED",message:"Sonuç doğrulanamadı. Tekrar göndermeden önce yeni arşiv durumunu okuyun."}},503);
   }
  }
  const clientRequestId=reconcile&&typeof body?.requestId==="string"&&/^[a-f0-9-]{36}$/i.test(body.requestId)?body.requestId:"";
  let phase="AUTHORIZED";
  const trace=(next:string,code?:string)=>{phase=next;if(reconcile)console.info(JSON.stringify({event:"ISNET_RECOVERY_QUEUE",requestId:serverRequestId,clientRequestId,phase,elapsedMs:Date.now()-routeStart,...(code?{code}:{})}))};
  try{
   trace("AUTHORIZED");
   if(body?.action==="VERIFY_SCOPE_XML"||body?.action==="LINK_SCOPE_XML"){
    if(!canManageOwnCompanyStorage(user,tenant)||!accountingAccess(user,"PUT",c.req.path))return c.json(error("FORBIDDEN"),403);
    const enabled=await selections(c,tenant);
    if(enabled.selected.ISNET!==true||enabled.enabled.ISNET!==true)return c.json(error("ISNET_ADAPTER_INACTIVE"),409);
    if(body.action==="VERIFY_SCOPE_XML"){
     if(typeof body.proofId!=="string"||typeof body.requestId!=="string")return c.json(error("ISNET_XML_INPUT_INVALID"),400);
     const actor=String(user.id);
     try{
      const xml=await queueScopeXmlRead(c.env.DB,tenant,actor,body.proofId,body.requestId);
      if(xml.state==="QUEUED"||xml.state==="RUNNING")c.executionCtx.waitUntil(runXmlRead(c,tenant,actor,xml.id).catch(()=>{}));
      return c.json({ok:true,data:{mainCompanySlug:tenant,xml}},202);
     }catch(e){
      const m=String((e as Error).message||"");
      const code=["ISNET_XML_INPUT_INVALID","ISNET_XML_READ_BUSY","ISNET_XML_SCOPE_NOT_READY"].includes(m)?m:"ISNET_XML_READ_UNAVAILABLE";
      return c.json({ok:false,error:{code,message:"XML doğrulama isteği başlatılamadı. Belge veya dosya değiştirilmedi."}},409);
     }
    }
    if(typeof body.proofId!=="string"||typeof body.confirmDigest!=="string")return c.json(error("ISNET_XML_INPUT_INVALID"),400);
    try{
     const xml=await reconcileIsnetScopeXml(c,tenant,String(user.id),{proofId:body.proofId,confirmDigest:body.confirmDigest});
     return c.json({ok:true,data:{mainCompanySlug:tenant,xml}});
    }catch(e){
     const raw=String((e as Error)?.message||"");
     const code=/^(?:ISNET_XML|DRIVE_SCOPE|UBL)_[A-Z_]{1,55}$/.test(raw)?raw:"ISNET_XML_READ_UNAVAILABLE";
     const messages:Record<string,string>={
      ISNET_XML_BYTES_MISMATCH:"Drive ve ERP kaynak XML dosyalarının boyutu veya SHA-256 değeri farklı. Bağlantı değiştirilmedi.",
      ISNET_XML_STAGING_UNAVAILABLE:"ERP kaydındaki özgün XML içeriği okunamadı. Bağlantı değiştirilmedi.",
      ISNET_XML_CONFLICT:"Tekil belge ve dosya bağı doğrulanamadı. Bağlantı değiştirilmedi.",
      ISNET_XML_PROOF_CHANGED:"Önizleme kanıtı değişti. Önce yeniden doğrulayın.",
      ISNET_XML_RESULT_UNCERTAIN:"Son okuma doğrulanamadı. Aynı kanıtla sonucu yeniden kontrol edin.",
     };
     return c.json({ok:false,error:{code,message:messages[code]||"XML kanıtı doğrulanamadı. Kaynakları ve e-Belge taramasını yeniden kontrol edin."}},409);
    }
   }
   if(body?.action==="REPAIR_SCOPE_INDEX"||body?.action==="PREVIEW_SCOPE_INDEX"){if(!canManageOwnCompanyStorage(user,tenant)||!accountingAccess(user,"PUT",c.req.path))return c.json(error("FORBIDDEN"),403);const enabled=await selections(c,tenant);if(enabled.selected.ISNET!==true||enabled.enabled.ISNET!==true)return c.json(error("ISNET_ADAPTER_INACTIVE"),409);const repaired=await repairIsnetDriveScopeStep(c,tenant,{proofId:String(body?.proofId||""),expectedMissingPdf:body?.expectedMissingPdf,expectedPathDiff:body?.expectedPathDiff,previewOnly:body?.action==="PREVIEW_SCOPE_INDEX",previewDigest:body?.previewDigest,previewLimit:body?.previewLimit,approvedIds:body?.approvedIds});return c.json({ok:true,data:{mainCompanySlug:tenant,...repaired}})}
   if(body?.action==="VERIFY_SCOPE"){
    scopeLog("AUTHORIZED",serverRequestId);
    const enabled=await selections(c,tenant);if(enabled.selected.ISNET!==true||enabled.enabled.ISNET!==true)return c.json(error("ISNET_ADAPTER_INACTIVE"),409);
    // Persist the request before returning. Old clients without a request ID
    // may only continue an already existing scan, not create another one.
    const previous=await getScopeProofView(c.env.DB,tenant);
    const requestId=typeof body.requestId==="string"?body.requestId:crypto.randomUUID();
    if(!body.requestId&&previous?.state!=="SCANNING")throw Error("DRIVE_SCOPE_REFRESH_REQUIRED");
    const scope=await requestIsnetDriveScope(c,tenant,{requestId,expectedProofId:typeof body.expectedProofId==="string"?body.expectedProofId:null,restart:body.restart===true&&!!body.requestId});
    scopeLog("REQUEST_COMMITTED",serverRequestId);
    if(scope?.state==="SCANNING")c.executionCtx.waitUntil(verifyIsnetDriveScopeStep(c,tenant,false).then(()=>scopeLog("SLICE_FINISHED",serverRequestId)).catch(e=>scopeLog("SLICE_FAILED",serverRequestId,/^DRIVE_SCOPE_[A-Z_]{1,55}$/.test(String(e?.message))?String(e.message):"DRIVE_SCOPE_STORAGE_UNAVAILABLE")));
    return c.json({ok:true,data:{mainCompanySlug:tenant,scope,requestId:serverRequestId}},202);
   }
   const [enabled,status]=await Promise.all([selections(c,tenant),officeStatus(c.env.DB,tenant,officeRegistry(c.env.ISNET_OFFICE_REGISTRY_JSON))]);
   if(enabled.selected.ISNET!==true||enabled.enabled.ISNET!==true){trace("REJECTED","ISNET_ADAPTER_INACTIVE");return c.json(error("ISNET_ADAPTER_INACTIVE"),409)}
   if(!status.configured||!status.devices.some(d=>d.online&&d.role==="LEADER"&&d.readProtocol===1)){trace("REJECTED","OFFICE_NOT_READY");return c.json(error("OFFICE_NOT_READY"),409)}
   if(reconcile){trace("D1_INTENT");const result=await queueOfficeArchiveRecovery(c.env.DB,tenant,{jobId:String(body?.jobId||""),requestId:clientRequestId,expectedUpdatedAt:body?.expectedUpdatedAt});trace(result.replayed?"D1_REPLAY":"D1_COMMITTED");return c.json({ok:true,data:{mainCompanySlug:tenant,job:result.job,requestId:serverRequestId,replayed:result.replayed}},202)}
   const job=await queueOfficeArchiveJob(c.env.DB,tenant,String(body?.queryId||""),Date.now(),(binding,ready)=>requireIsnetDriveScope(c,tenant,binding,ready));return c.json({ok:true,data:{mainCompanySlug:tenant,job}},202);
  }catch(e){const code=(e as Error).message;if(body?.action==="VERIFY_SCOPE")scopeLog("REQUEST_FAILED",serverRequestId,/^DRIVE_SCOPE_[A-Z_]{1,55}$/.test(code)?code:"DRIVE_SCOPE_STORAGE_UNAVAILABLE");const messages:Record<string,string>={ARCHIVE_RECOVERY_REFRESH_REQUIRED:"Mutabakat ekranını yenileyin; istek kimliği eksik.",ARCHIVE_RECOVERY_STALE:"Kilitli belge durumu değişti. Güncel durumu okuyun.",OFFICE_READ_BUSY:"Devam eden belge sorgusu tamamlanmadan mutabakat başlatılamaz.",ARCHIVE_RECOVERY_NOT_READY:"Tek belge mutabakatı için mevcut arşiv ve ERP kaydı doğrulanamadı veya işlem sürüyor.",ARCHIVE_EXISTING_CONFLICT:"Tek ERP belge kimliği doğrulanamadı.",ARCHIVE_EXISTING_XML_INDEX_MISMATCH:"Mevcut XML dosya ilişkisi doğrulanamadı.",READ_MANIFEST_REQUIRED:"Önce güncel ve tamamlanmış belge sorgusu yapın.",ARCHIVE_REQUERY_REQUIRED:"Önceki aktarımın aynı sorgusu yeniden kullanılamaz. Mevcut arşiv/Belge Havuzu durumunu kontrol edip yeni belge sorgusu yapın.",NO_MISSING_DOCUMENTS:"Yeni aktarılacak ETTN bulunamadı.",ARCHIVE_JOB_LIMIT:"Bir aktarımda en fazla 500 belge. Daha kısa tarih aralığı seçin.",DRIVE_BINDING_REQUIRED:"Tek aktif Google Drive e-Belge arşivi seçilmelidir.",DRIVE_WRITE_REQUIRED:"Mevcut e-Belge klasörüne yazma izni gerekli. Bağlantıyı yeniden kurmayın; bölüm atamasını kontrol edin.",DRIVE_SCOPE_REPAIR_CONFIRM_REQUIRED:"Dizin aday sayıları değişti; güncel doğrulama ve açık onay gerekiyor.",DRIVE_SCOPE_REPAIR_PLAN_CHANGED:"Onaylı dizin mutabakatı listesi değişti; yeni doğrulama gerekli.",DRIVE_SCOPE_REPAIR_METADATA_MISMATCH:"Drive kimliği, konumu veya SHA-256 kanıtı eşleşmedi; kayıt değiştirilmedi.",DRIVE_SCOPE_REPAIR_EXISTING_CONFLICT:"Mevcut indeks veya dosya bütünlüğü doğrulanamadı; kayıt değiştirilmedi.",DRIVE_SCOPE_REPAIR_XML_REVIEW:"XML belge numarası, ETTN, firma, SHA-256 veya ERP ilişkisi kesinleşmedi; ilişki değiştirilmedi.",DRIVE_SCOPE_REPAIR_NOT_ALLOWED:"Yalnız mevcut e-Belge kökü içinde doğrulanmış PDF indeksi veya aynı kimliğin yol kaydı onarılabilir.",DRIVE_SCOPE_REPAIR_RACE:"Arşiv veya indeks durumu değişti. Güncel durumu yeniden okuyun.",DRIVE_SCOPE_REQUEST_REQUIRED:"Tarama istek kimliği eksik. Durumu yeniden okuyun.",DRIVE_SCOPE_REFRESH_REQUIRED:"Arşiv durumu değişti; mevcut durumu yeniden okuyun.",DRIVE_SCOPE_STORAGE_UNAVAILABLE:"Tarama kaydı geçici olarak okunamadı veya kaydedilemedi. Son kalıcı durum korunuyor.",DRIVE_SCOPE_NOT_READY:"e-Belge kökünün bağımsız doğrulaması eksik veya süresi doldu. Arşiv doğrulamasını çalıştırın.",DRIVE_SCOPE_CHANGED:"e-Belge kökünde değişiklik bulundu. Yeniden doğrulama gerekiyor.",DRIVE_SCOPE_ROOT_UNVERIFIED:"Bağlı e-Belge klasörü tekil olarak doğrulanamadı.",DRIVE_SCOPE_INDEX_MISMATCH:"e-Belge Drive ve mevcut File Hub indeksi birebir eşleşmedi.",DRIVE_SCOPE_PATH_IDENTITY_CONFLICT:"e-Belge kökünün içinde dosya veya klasör kimliği çakışıyor.",DRIVE_SCOPE_UNLINKED_XML:"e-Belge kökünde doğru ERP ilişkisi olmayan resmî XML var.",DRIVE_SCOPE_INCOMPLETE:"e-Belge kökünün tüm sayfaları doğrulanamadı.",DRIVE_SCOPE_LIMIT:"Bağımsız arşiv doğrulaması güvenli kapsam sınırına ulaştı.",DRIVE_SCOPE_UNSUPPORTED_SHORTCUT:"e-Belge kökünde güvenli şekilde doğrulanamayan Drive kısayolu var.",DRIVE_SCOPE_PROVIDER_UNAVAILABLE:"e-Belge Drive doğrulaması geçici olarak tamamlanamadı.",DRIVE_INDEX_NOT_READY:"Mevcut Drive arşivi ve bekleyen XML kayıtları tamamlanmadan mükerrer riski nedeniyle aktarım başlatılmadı.",DRIVE_COMPANY_FOLDER_AMBIGUOUS:"Arşivde birden fazla firma alt klasörü bulundu; önce eşleştirme gerekli.",DRIVE_ROOT_INVALID:"Mevcut e-Belge arşiv klasör yolu doğrulanamadı; bölüm atamasını kontrol edin.",ARCHIVE_JOB_ALREADY_RUNNING:"Aktarım devam ediyor veya önceki aktarımın sonucu belirsiz."};const known=Object.hasOwn(messages,code);const safe=known?code:"ARCHIVE_STORAGE_UNAVAILABLE";trace(phase+"_FAILED",safe);return c.json({ok:false,error:{code:safe,message:known?messages[code]:"Arşiv koşulları sunucuda geçici olarak doğrulanamadı. Aktarım sonucu kontrol edilmeden yeniden başlatmayın.",requestId:serverRequestId}},known?409:503)}
 });
 app.post(OFFICE_ARCHIVE_PATH,async c=>{
  c.header("Cache-Control","no-store");c.header("X-KYERP-ISNET-Recovery","pdf-readback-v3");const url=new URL(c.req.url);
  if(url.hostname!=="api.kyerp.net"||url.protocol!=="https:"||!c.req.raw.cf||c.req.header("Origin"))return c.json(error("OFFICE_DEVICE_DENIED"),403);
  if(!c.env.ISNET_OFFICE_REGISTRY_JSON)return c.json(error("OFFICE_NOT_CONFIGURED"),503);
  try{
   const d=await authorizeOfficeDevice(officeRegistry(c.env.ISNET_OFFICE_REGISTRY_JSON),{tenant:c.req.header("X-KYERP-Tenant-Slug")||"",deviceId:c.req.header("X-KYERP-Agent-Id")||"",instanceId:c.req.header("X-KYERP-Office-Instance")||"",presentedSecret:c.req.header("X-KYERP-Agent-Token")||"",trustedEdgeIp:c.req.header("CF-Connecting-IP")||""});
   const enabled=await selections(c,d.tenant);if(enabled.selected.ISNET!==true||enabled.enabled.ISNET!==true)return c.json(error("ISNET_ADAPTER_INACTIVE"),409);
   const row=await c.env.DB.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(officeLeaseKey(d.tenant),OFFICE_LEASE_SCOPE,d.tenant).first<{data:string}>();
   const lease=JSON.parse(row?.data||"null") as OfficeFence|null;
   if(!lease||lease.tenant!==d.tenant||lease.deviceId!==d.deviceId||lease.instanceId!==d.instanceId||lease.expiresAt<=Date.now())return c.json(error("OFFICE_LEASE_EXPIRED"),409);
   const limit=OFFICE_ARCHIVE_MAX_BYTES+65536,ct=c.req.header("Content-Type")||"";
   if(!ct.startsWith("multipart/form-data;")||Number(c.req.header("Content-Length")||0)>limit||!c.req.raw.body)return c.json(error("ARCHIVE_FILE_TOO_LARGE"),413);
   const reader=c.req.raw.body.getReader(),chunks:Uint8Array[]=[];let size=0;
   try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>limit){await reader.cancel();return c.json(error("ARCHIVE_FILE_TOO_LARGE"),413)}chunks.push(part.value)}}finally{reader.releaseLock()}
   const bytes=new Uint8Array(size);let off=0;for(const p of chunks){bytes.set(p,off);off+=p.length}
   const form=await new Response(bytes,{headers:{"Content-Type":ct}}).formData();
   for(const k of ["jobId","source","ettn","fence","result","xml","pdf","pdfState","errorCode","providerStatus","providerDetailStatus","archiveApprovalStatus","archiveReportStatus","archiveSendingStatus","archiveCanceled","archiveContested","qrText","qrPdfSha256","originalPairProof"])if(form.getAll(k).length>1)return c.json(error("ARCHIVE_FORM_INVALID"),400);
   if(await isLiveReconcileTask(c.env.DB,d.tenant,form.get("jobId"))){
    const result=await acceptLiveReconcileOriginal(c.env.DB,c.env.FILES,lease,form,input=>ingestVerifiedOfficeEBelge(c,d.tenant,input),Date.now(),async asset=>(await readFileHubAssetForMail(c,d.tenant,asset,8*1024*1024)).bytes);
    if(result.state==="COMPLETE"&&result.canonicalPdf&&result.documentId)c.executionCtx.waitUntil(processLiveDocumentArchive(c,d.tenant,result.documentId).catch(()=>{}));
    return c.json({ok:true,data:{job:{state:result.state}}});
   }
   const job=await isOfficeIntakeTask(c.env.DB,d.tenant,form.get("jobId"))?await acceptOfficeIntakeDocument(c.env.DB,lease,form,input=>ingestVerifiedOfficeEBelge(c,d.tenant,input)):await acceptOfficeArchiveDocument(c,lease,form);
   return c.json({ok:true,data:{job}});
  }catch{return c.json(error("ARCHIVE_REVIEW_REQUIRED"),409)}
 });
 app.get("/api/isnet/office/intake-job",async c=>{
  c.header("Cache-Control","no-store");
  const user=await getAuthenticatedUser(c),tenants=accountingTenantCandidates(c.req.query("mainCompanySlug")||"",c.req.header("X-KYERP-Tenant-Slug")||"",{});
  if(tenants.length!==1||!user||!accountingTenantReadAllowed(user,tenants[0]!)||!accountingAccess(user,"GET",c.req.path))return c.json(error("FORBIDDEN"),403);
  try{return c.json({ok:true,data:{mainCompanySlug:tenants[0],job:await getOfficeIntakeJob(c.env.DB,tenants[0]!)}})}catch{return c.json(error("OFFICE_INTAKE_UNAVAILABLE"),503)}
 });
 app.get("/api/isnet/office/automation",async c=>{
  c.header("Cache-Control","no-store");
  const user=await getAuthenticatedUser(c),tenants=accountingTenantCandidates(c.req.query("mainCompanySlug")||"",c.req.header("X-KYERP-Tenant-Slug")||"",{});
  if(tenants.length!==1||!user||!accountingTenantReadAllowed(user,tenants[0]!)||!accountingAccess(user,"GET",c.req.path))return c.json(error("FORBIDDEN"),403);
  try{return c.json({ok:true,data:{mainCompanySlug:tenants[0],automation:{...await getOfficeAutomation(c.env.DB,tenants[0]!),policy:OFFICE_AUTOMATION_POLICY}}})}catch{return c.json(error("OFFICE_AUTOMATION_UNAVAILABLE"),503)}
 });
 app.put("/api/isnet/office/automation",async c=>{
  c.header("Cache-Control","no-store");
  const user=await getAuthenticatedUser(c);let body:any;try{body=await c.req.json()}catch{return c.json(error("BODY_INVALID"),400)}
  const tenants=accountingTenantCandidates(c.req.query("mainCompanySlug")||"",c.req.header("X-KYERP-Tenant-Slug")||"",body||{});
  if(tenants.length!==1||!user||!accountingTenantReadAllowed(user,tenants[0]!)||!accountingAccess(user,"PUT",c.req.path)||!accountingAccess(user,"POST","/api/isnet/office/read-job")||!accountingAccess(user,"POST","/api/isnet/office/archive-job"))return c.json(error("FORBIDDEN"),403);
  if(typeof body?.enabled!=="boolean"||typeof body?.autoArchive!=="boolean"||(!body.enabled&&body.autoArchive)||(body.startDate!==undefined&&typeof body.startDate!=="string"))return c.json(error("AUTOMATION_INVALID"),400);
  const tenant=tenants[0]!;
  try{const selected=await selections(c,tenant);if(body.enabled&&(selected.selected.ISNET!==true||selected.enabled.ISNET!==true))return c.json(error("ISNET_ADAPTER_INACTIVE"),409);
   return c.json({ok:true,data:{mainCompanySlug:tenant,automation:{...await saveOfficeAutomation(c.env.DB,tenant,{enabled:body.enabled,autoArchive:body.autoArchive,...(body.startDate!==undefined?{startDate:body.startDate}:{})}),policy:OFFICE_AUTOMATION_POLICY}}})
  }catch(e){const code=(e as Error).message;if(["DATE_INVALID","AUTOMATION_START_BUSY"].includes(code))return c.json(error(code),409);return c.json(error("OFFICE_AUTOMATION_UNAVAILABLE"),503)}
 });
 app.get("/api/isnet/office/read-job",async c=>{
  c.header("Cache-Control","no-store");
  const user=await getAuthenticatedUser(c),candidates=accountingTenantCandidates(c.req.query("mainCompanySlug")||"",c.req.header("X-KYERP-Tenant-Slug")||"",{});
  if(candidates.length!==1||!user||!accountingTenantReadAllowed(user,candidates[0]!)||!accountingAccess(user,"GET",c.req.path))return c.json(error("FORBIDDEN"),403);
  try{
   if(c.req.query("manualApproval")==="1"){
    const tenant=candidates[0]!,now=Date.now(),job=await getOfficeManualApproval(c.env.DB,tenant,now,c.req.query("jobId"));
    const intake=job?await getOfficeIntakeJob(c.env.DB,tenant,now,job.id):null;
    const requested=c.req.query("jobId");
    const notStarted=Boolean(requested&&job?.id===requested&&!intake&&await officeApprovalDidNotStart(c.env.DB,tenant,requested,now));
    return c.json({ok:true,data:{mainCompanySlug:tenant,job,intake,notStarted}});
   }
   const selection=officeReadSelection({jobId:c.req.query("jobId"),from:c.req.query("from"),to:c.req.query("to"),sources:c.req.query("sources")});
   const now=Date.now(),job=await getOfficeReadJob(c.env.DB,candidates[0]!,now,selection);
   return c.json({ok:true,data:{mainCompanySlug:candidates[0],job,...(c.req.query("difference")==="1"?{difference:job?await getOfficeReadDifference(c.env.DB,candidates[0]!,now,{jobId:job.id}):null}:{})}});
  }catch(e){const code=(e as Error).message;return c.json(error(["DATE_INVALID","DATE_RANGE_MAX_31_DAYS","SOURCE_INVALID","READ_SELECTION_INVALID"].includes(code)?code:"OFFICE_READ_UNAVAILABLE"),["DATE_INVALID","DATE_RANGE_MAX_31_DAYS","SOURCE_INVALID","READ_SELECTION_INVALID"].includes(code)?400:503)}
 });
 app.post("/api/isnet/office/read-job",async c=>{
  c.header("Cache-Control","no-store");
  const user=await getAuthenticatedUser(c);let body:any;try{body=await c.req.json()}catch{return c.json(error("BODY_INVALID"),400)}
  const candidates=accountingTenantCandidates(c.req.query("mainCompanySlug")||"",c.req.header("X-KYERP-Tenant-Slug")||"",body||{});
  if(candidates.length!==1||!user||!accountingTenantReadAllowed(user,candidates[0]!)||!accountingAccess(user,"POST",c.req.path))return c.json(error("FORBIDDEN"),403);
  const tenant=candidates[0]!;
  const manualApproval=body?.action==="APPROVE_DIFFERENCE"||body?.action==="APPROVE_SINGLE_DIFFERENCE";
  const traceJobId=typeof body?.jobId==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.jobId)?body.jobId:null;
  if(manualApproval)console.info(JSON.stringify({event:"ISNET_MANUAL_APPROVAL",phase:"POST_RECEIVED",jobId:traceJobId}));
  try{
   const enabled=await selections(c,tenant);if(enabled.selected.ISNET!==true||enabled.enabled.ISNET!==true)return c.json(error("ISNET_ADAPTER_INACTIVE"),409);
   const status=await officeStatus(c.env.DB,tenant,officeRegistry(c.env.ISNET_OFFICE_REGISTRY_JSON));
   if(!status.configured||!status.devices.some(d=>d.online&&d.role==="LEADER"&&d.readProtocol===1))return c.json({ok:false,error:{code:"OFFICE_NOT_READY",message:"Yeni belge protokolünü destekleyen yetkili ofis cihazı bağlı değil; sorgu başlatılmadı."}},409);
   const autoArchive=body?.autoArchive===true,intakeCanary=body?.intakeCanary===true;
   if(intakeCanary&&(!autoArchive||!Array.isArray(body?.sources)||body.sources.length!==1||!["INVOICE_IN","DISPATCH_IN"].includes(body.sources[0])))return c.json(error("INTAKE_CANARY_INVALID"),400);
   if(autoArchive&&!accountingAccess(user,"POST","/api/isnet/office/archive-job"))return c.json(error("FORBIDDEN"),403);
   if(autoArchive||body?.action!==undefined){
    const intake=await getOfficeIntakeJob(c.env.DB,tenant);if(intake&&["QUEUED","RUNNING"].includes(intake.state))return c.json(error("INTAKE_JOB_ALREADY_RUNNING"),409);
    const previous=await getOfficeArchiveJob(c.env.DB,tenant);if(previous&&["QUEUED","RUNNING"].includes(previous.state))return c.json(error("ARCHIVE_JOB_ALREADY_RUNNING"),409);
   }
   if(body?.action==="CONTINUE_INTAKE_TAIL"){
    if(!accountingAccess(user,"POST","/api/isnet/office/archive-job")||body.confirm!==true)return c.json(error("FORBIDDEN"),403);
    try{
     const job=await continueIntakeTail(c.env.DB,tenant,body.jobId,body.cursor);
     return c.json({ok:true,data:{mainCompanySlug:tenant,job}},202);
    }catch{return c.json(error("INTAKE_TAIL_NOT_READY"),409)}
   }
   if(body?.action==="APPROVE_DIFFERENCE"||body?.action==="APPROVE_SINGLE_DIFFERENCE"){
    if(!accountingAccess(user,"POST","/api/isnet/office/archive-job")||body.confirm!==true)return c.json(error("FORBIDDEN"),403);
    const single=body.action==="APPROVE_SINGLE_DIFFERENCE";
    if(single?body.selection==null:body.selection!==undefined)return c.json(error("READ_SELECTION_INVALID"),400);
    try{const job=await authorizeOfficeReadIntake(c.env.DB,tenant,body.jobId,body.fingerprint,Date.now(),single?body.selection:undefined);console.info(JSON.stringify({event:"ISNET_MANUAL_APPROVAL",phase:"ACCEPTED",jobId:job?.id,httpStatus:202}));return c.json({ok:true,data:{mainCompanySlug:tenant,job,approvalHttpStatus:202}},202)}catch(e){const code=(e as Error).message;console.info(JSON.stringify({event:"ISNET_MANUAL_APPROVAL",phase:"REJECTED",jobId:traceJobId,httpStatus:409,code:/^[A-Z_]{3,70}$/.test(code)?code:"OFFICE_READ_UNAVAILABLE"}));return c.json(error(["READ_MANIFEST_REQUIRED","READ_DIFFERENCE_CHANGED","NO_MISSING_DOCUMENTS","READ_JOB_ALREADY_RUNNING","DATE_BEFORE_SYSTEM_START","READ_SELECTION_INVALID","READ_SELECTION_NOT_CANDIDATE"].includes(code)?code:"OFFICE_READ_UNAVAILABLE"),409)}
   }
   const job=await queueOfficeReadJob(c.env.DB,tenant,{from:body?.from,to:body?.to,sources:body?.sources,autoArchive,directIntake:autoArchive,intakeCanary,canaryScope:body?.canaryScope});return c.json({ok:true,data:{mainCompanySlug:tenant,job}},202);
  }catch(e){const code=(e as Error).message;const messages:Record<string,string>={INTAKE_CANARY_SCOPE_MISMATCH:"Tek belge testinin tarih ve kaynak kapsamı uyuşmuyor.",DATE_INVALID:"Tarih geçersiz.",DATE_BEFORE_SYSTEM_START:"Entegrasyon başlangıç tarihinden önce sorgu veya aktarım yapılamaz.",DATE_RANGE_MAX_31_DAYS:"En fazla 31 gün seçin.",SOURCE_INVALID:"Belge türü geçersiz.",COMPANY_TAX_REQUIRED:"Ana firma vergi kimliği eksik.",READ_JOB_ALREADY_RUNNING:"Bu firma, belge türü ve dönem için devam eden bir sorgu veya aktarım onayı var."};return c.json({ok:false,error:{code:messages[code]?code:"OFFICE_READ_UNAVAILABLE",message:messages[code]||"Sorgu başlatılamadı."}},messages[code]?409:503)}
 });
 app.get("/api/isnet/office/status",async c=>{
  c.header("Cache-Control","no-store");
  const candidates=accountingTenantCandidates(c.req.query("mainCompanySlug")||"",c.req.header("X-KYERP-Tenant-Slug")||"",{});
  const user=await getAuthenticatedUser(c);
  if(candidates.length!==1||!user||!accountingTenantReadAllowed(user,candidates[0]!)||!accountingAccess(user,"GET",c.req.path))return c.json(error("FORBIDDEN"),403);
  // Intentionally no IP restriction for users: mobile internet and external networks work.
  try{const job=await getOfficeReadJob(c.env.DB,candidates[0]!);return c.json({ok:true,data:{...await officeStatus(c.env.DB,candidates[0]!,officeRegistry(c.env.ISNET_OFFICE_REGISTRY_JSON)),readCompanyVerified:Boolean(job?.companyVerified&&Date.now()-job.updatedAt<30*60*1000),mainCompanySlug:candidates[0],liveEndpoints:LIVE_ENDPOINTS,liveNotBefore:new Date(LIVE_NOT_BEFORE).toISOString()}})}catch{return c.json(error("OFFICE_STATUS_UNAVAILABLE"),503)}
 });
}
