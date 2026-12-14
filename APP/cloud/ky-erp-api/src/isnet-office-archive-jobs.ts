// Native office archive jobs: explicit user start, original Drive only, no accounting posting.
// Existing JSON store and File Hub document intake are the canonical records.
import type {Context} from "hono";
import {officeFenceCondition,type OfficeFence} from "./isnet-office-coordinator.ts";
import {assertOfficeStartBoundary,completedOfficeReadManifest,officeReadCompanyTax,getOfficeAutoArchiveCandidate,settleOfficeAutoArchive,type Source} from "./isnet-office-read-jobs.ts";
import {archiveVerifiedIsnetGoogleOriginal} from "./file-hub-cloud-oauth.ts";
import {linkVerifiedOfficePdf} from "./isnet-office-pdf-link.ts";
import type {ArchiveOriginalChecks} from "./isnet-archive-original-proof.ts";
import {verifiedOfficePdfRecovery} from "./isnet-archive-pdf-readback.ts";
import {queueRecoveryIntent,type RecoveryIntent} from "./isnet-recovery-intent.ts";
import {SCOPE_QUEUE_SQL,scopeQueueArgs} from "./isnet-archive-scope.ts";
// Canonical File Hub accounting intake runs separately; never parse/post documents inside the office upload request.
import {officeArchiveFailureCode} from "./isnet-office-archive-diagnostics.ts";
import {validateOfficeArchiveXml,OFFICE_ARCHIVE_MAX_BYTES} from "./isnet-office-archive-identity.ts";
export {OFFICE_ARCHIVE_MAX_BYTES} from "./isnet-office-archive-identity.ts";
import {verifyIsnetDownloadedFile} from "./isnet-file-validation.ts";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type DB=Cloudflare.Env["DB"];
const SCOPE="ISNET_OFFICE_ARCHIVE_V1",MAX_DOCS=500,TTL=3*60*60*1000,CLAIM_TIMEOUT=5*60*1000;
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
import { acceptedArchiveDirectionFolders } from "./e-belge-archive-folders.ts";
import { flatArchiveOriginalPath,usesOutgoingModelArchiveName } from "./e-belge-model-archive-path.ts";
import {assertOutgoingArchiveNumberAvailable,outgoingNamesFromVerifiedXml} from "./e-belge-outgoing-archive-names.ts";
const directionPlaceholders=acceptedArchiveDirectionFolders.map(()=>"?").join(",");
type Entry={source:Source;ettn:string};
type Binding={connectionId:string;root:string;companyFolder:string};
type Job={id:string;queryId:string;from:string;to:string;taxHash:string;binding:Binding;entries:Entry[];cursor:number;state:"QUEUED"|"RUNNING"|"COMPLETE"|"REVIEW_REQUIRED";xml:number;pdf:number;pdfPending:number;existing:number;failed:number;claim?:{id:string;fence:string;at:number};expiresAt:number;updatedAt:number;error?:string;failureCodes?:Record<string,number>;archiveOnly?:boolean;pendingIntake?:number;failureStage?:string;failureSource?:Source;failureCode?:string;recovery?:Recovery};
type Recovery={id:string;state:"QUEUED"|"RUNNING"|"REVIEW_REQUIRED"|"VERIFIED"|"PDF_PENDING";expiresAt:number;binding:Binding;xmlVerified?:boolean;pdfState?:"MISSING"|"LINK_PENDING"|"VERIFIED";pdfAssetId?:string;pdfChecks?:ArchiveOriginalChecks;code?:string;failureStage?:string;failureHttpStatus?:number};
type Stored={raw:string;job:Job};
const key=(tenant:string)=>SCOPE+":"+tenant;
const active=(j:Job,now:number)=>["QUEUED","RUNNING"].includes(j.state)&&j.expiresAt>now;
const txt=(v:unknown)=>String(v??"").trim();
const rootParts=(s:string)=>s.replace(/\\/g,"/").replace(/^\/+|\/+$/g,"").split("/").filter(Boolean);
const safePart=(s:string)=>s.length>0&&s.length<=250&&!/[\x00-\x1f/\\]/.test(s)&&s!=="."&&s!=="..";
async function stored(db:DB,tenant:string):Promise<Stored|null>{const r=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(key(tenant),SCOPE,tenant).first<{data:string}>();return r?{raw:r.data,job:JSON.parse(r.data) as Job}:null}
function view(j:Job|null,now=Date.now()){return j?{id:j.id,queryId:j.queryId,from:j.from,to:j.to,state:["QUEUED","RUNNING"].includes(j.state)&&j.expiresAt<=now?"EXPIRED":j.state,total:j.entries.length,processed:j.cursor,xml:j.xml,pdf:j.pdf,pdfPending:j.pdfPending,existing:j.existing,failed:j.failed,failureCodes:j.failureCodes||{},error:j.error||null,archiveOnly:j.archiveOnly===true,pendingIntake:j.pendingIntake??null,failureStage:j.failureStage||null,failureSource:j.failureSource||null,failureCode:j.failureCode||null,blockedCurrent:Boolean(j.error==="ARCHIVE_RESULT_UNCERTAIN"&&j.state==="REVIEW_REQUIRED"&&j.cursor<j.entries.length),recovery:j.recovery?{id:j.recovery.id,state:["QUEUED","RUNNING"].includes(j.recovery.state)&&j.recovery.expiresAt<=now?"REVIEW_REQUIRED":j.recovery.state,xmlVerified:j.recovery.xmlVerified===true,pdfState:j.recovery.pdfState||null,pdfChecks:j.recovery.pdfChecks||null,code:j.recovery.code||null,failureStage:j.recovery.failureStage||null,failureHttpStatus:j.recovery.failureHttpStatus||null}:null,updatedAt:j.updatedAt}:null}
export async function getOfficeArchiveJob(db:DB,tenant:string){return view((await stored(db,tenant))?.job||null)}
type ScopeGate=(binding:Binding,globalReady:boolean)=>Promise<string|null>;
async function bindingOf(db:DB,tenant:string,requireIndex:boolean,scopeGate?:ScopeGate):Promise<Binding>{
 const rows=(await db.prepare("SELECT b.storage_connection_id,b.root_path,b.read_enabled,b.write_enabled,b.sync_enabled,c.last_sync_at,c.connection_status,c.metadata FROM file_hub_bindings b JOIN file_hub_connections c ON c.id=b.storage_connection_id AND c.main_company_slug=b.main_company_slug WHERE b.main_company_slug=? AND b.module_code IN ('E_BELGE','EBELGE') AND b.purpose_code='E_DOCUMENT' AND c.is_active=1 AND c.provider_type='GOOGLE_DRIVE' AND c.sync_mode='CLOUD_API' LIMIT 2").bind(tenant).all<Record<string,any>>()).results;
 if(rows.length!==1)throw Error("DRIVE_BINDING_REQUIRED");const row=rows[0]!;
 if(Number(row.read_enabled)!==1||Number(row.sync_enabled)!==1||Number(row.write_enabled)!==1)throw Error("DRIVE_WRITE_REQUIRED");
 const parts=rootParts(txt(row.root_path));if(parts.some(p=>!safePart(p)))throw Error("DRIVE_ROOT_INVALID");
 const root=parts.join("/"),prefix=root?root+"/":"",connectionId=txt(row.storage_connection_id);
 if(!connectionId)throw Error("DRIVE_BINDING_REQUIRED");
 // Existing structure: one company folder under each direction. No parallel archive root.
 const names=(await db.prepare("WITH p AS (SELECT substr(relative_path,?) rel FROM file_hub_locations WHERE main_company_slug=? AND storage_connection_id=? AND is_available=1 AND substr(relative_path,1,?)=? AND LOWER(relative_path) LIKE '%.xml'), f AS (SELECT substr(rel,1,instr(rel,'/')-1) folder,substr(rel,instr(rel,'/')+1) rest FROM p WHERE instr(rel,'/')>0), n AS (SELECT substr(rest,1,instr(rest,'/')-1) company,substr(rest,instr(rest,'/')+1) tail FROM f WHERE folder IN ("+directionPlaceholders+") AND instr(rest,'/')>0) SELECT DISTINCT company FROM n WHERE tail GLOB '[0-9][0-9][0-9][0-9]/[0-9][0-9]/*' LIMIT 2").bind(prefix.length+1,tenant,connectionId,prefix.length,prefix,...acceptedArchiveDirectionFolders).all<{company:string}>()).results;
 if(names.length>1)throw Error("DRIVE_COMPANY_FOLDER_AMBIGUOUS");
 const companyFolder=names[0]?.company||tenant;
 if(!safePart(companyFolder))throw Error("DRIVE_ROOT_INVALID");
 if(requireIndex){
  let meta:Record<string,any>={};try{meta=JSON.parse(txt(row.metadata)||"{}")}catch{throw Error("DRIVE_INDEX_NOT_READY")}
  let globalReady=txt(row.connection_status)==="CONNECTED"&&!meta.cloudNeedsFullRescan;
  const cursor=meta.cloudSyncCursor;
  if(cursor){
   if(!Array.isArray(cursor.queue)||!cursor.queue.length||!root||!names.length)globalReady=false;
   else{
    const normalize=(x:unknown)=>txt(x).replace(/\\/g,"/").replace(/^\/+|\/+$/g,"").toLocaleLowerCase("en-US"),bound=normalize(root);
    if(cursor.queue.some((x:any)=>{if(typeof x?.path!=="string")return true;const p=normalize(x.path);return !p||p===bound||p.startsWith(bound+"/")||bound.startsWith(p+"/")}))globalReady=false;
   }
  }else if(!row.last_sync_at)globalReady=false;
  if(scopeGate)await scopeGate({connectionId,root,companyFolder},globalReady);
  else if(!globalReady||root==="MUHASEBE/e-Belgeler")throw Error("DRIVE_INDEX_NOT_READY");
  // Any unlinked official-looking original under this archive must be reconciled first.
  const pending=await db.prepare("SELECT COUNT(*) n FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug WHERE l.main_company_slug=? AND l.storage_connection_id=? AND l.is_available=1 AND a.status='AVAILABLE' AND UPPER(a.extension)='XML' AND substr(l.relative_path,1,?)=? AND (substr(substr(l.relative_path,?),1,instr(substr(l.relative_path,?),'/')-1) IN ("+directionPlaceholders+")) AND instr(lower(l.relative_path),'/_inceleme/')=0 AND instr(lower(l.relative_path),'/_durum/')=0 AND instr(lower(l.relative_path),'/_uygulama/')=0 AND NOT EXISTS(SELECT 1 FROM file_hub_relations x JOIN accounting_documents d ON d.id=x.entity_id AND d.main_company_slug=x.main_company_slug AND d.deleted_at IS NULL WHERE x.main_company_slug=l.main_company_slug AND x.file_asset_id=l.file_asset_id AND x.entity_type='DOCUMENT' AND x.relation_type='XML')").bind(tenant,connectionId,prefix.length,prefix,prefix.length+1,prefix.length+1,...acceptedArchiveDirectionFolders).first<{n:number}>();
  if(Number(pending?.n||0)>0)throw Error("DRIVE_INDEX_NOT_READY");
 }
 return {connectionId,root,companyFolder};
}
export async function queueOfficeArchiveJob(db:DB,tenant:string,queryId:string,now=Date.now(),verifyScope?:ScopeGate){
 if(!UUID.test(queryId))throw Error("READ_MANIFEST_REQUIRED");
 const manifest=await completedOfficeReadManifest(db,tenant,queryId,now);if(!manifest.entries.length)throw Error("NO_MISSING_DOCUMENTS");if(manifest.entries.length>MAX_DOCS)throw Error("ARCHIVE_JOB_LIMIT");
 const previous=await stored(db,tenant);
 if(previous?.job.state==="REVIEW_REQUIRED"&&previous.job.error==="ARCHIVE_RESULT_UNCERTAIN")throw Error("ARCHIVE_JOB_ALREADY_RUNNING");
 if(previous?.job.queryId===queryId)throw Error("ARCHIVE_REQUERY_REQUIRED");
 let proofId:string|null=null;
 const binding=await bindingOf(db,tenant,true,verifyScope?async(b,ready)=>{proofId=await verifyScope(b,ready);return proofId}:undefined),ts=new Date(now).toISOString(),id=key(tenant);
 const j:Job={id:crypto.randomUUID(),queryId,...manifest,binding,cursor:0,state:"QUEUED",xml:0,pdf:0,pdfPending:0,existing:0,failed:0,archiveOnly:true,pendingIntake:0,expiresAt:now+TTL,updatedAt:now};
 const result=await db.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE "+SCOPE_QUEUE_SQL+" ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at WHERE scope=excluded.scope AND main_company_slug=excluded.main_company_slug AND json_extract(data,'$.claim.id') IS NULL AND json_extract(data,'$.queryId')<>json_extract(excluded.data,'$.queryId') AND NOT (json_extract(data,'$.state')='REVIEW_REQUIRED' AND COALESCE(json_extract(data,'$.error'),'')='ARCHIVE_RESULT_UNCERTAIN') AND (json_extract(data,'$.state') NOT IN ('QUEUED','RUNNING') OR json_extract(data,'$.expiresAt')<=?)").bind(id,SCOPE,tenant,id,JSON.stringify(j),ts,ts,...scopeQueueArgs(tenant,proofId,binding,Date.now()),now).run();
 if(Number(result.meta.changes)!==1)throw Error("ARCHIVE_JOB_ALREADY_RUNNING");return view(j,now);
}
async function save(db:DB,lease:OfficeFence,s:Stored,now:number){
 const g=officeFenceCondition(lease,lease.tenant,now);
 s.job.updatedAt=now;
 const result=await db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data=?"+g.sql).bind(JSON.stringify(s.job),new Date(now).toISOString(),key(lease.tenant),SCOPE,lease.tenant,s.raw,...g.args).run();
 return Number(result.meta.changes)===1;
}
// Recovery never replaces the manifest, advances its cursor or enables bulk transfer.
const recoveryActive=(j:Job,now:number)=>Boolean(j.recovery&&["QUEUED","RUNNING"].includes(j.recovery.state)&&j.recovery.expiresAt>now);
async function recoveryDocument(db:DB,tenant:string,entry:Entry,binding:Binding){
 const rows=(await db.prepare("SELECT id,direction,document_type,xml_file_asset_id,pdf_file_asset_id FROM accounting_documents WHERE main_company_slug=? AND LOWER(uuid)=? AND deleted_at IS NULL LIMIT 2").bind(tenant,entry.ettn).all<Record<string,any>>()).results;
 const d=rows[0];
 if(rows.length!==1||!d||d.direction!==(entry.source.endsWith("_IN")?"INCOMING":"OUTGOING")||!txt(d.document_type).includes(entry.source.startsWith("DISPATCH")?"IRSALIYE":"FATURA")||!d.xml_file_asset_id)throw Error("ARCHIVE_EXISTING_CONFLICT");
 const locations=(await db.prepare("SELECT l.relative_path,l.provider_file_id FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug JOIN file_hub_relations r ON r.file_asset_id=a.id AND r.main_company_slug=a.main_company_slug AND r.entity_type='DOCUMENT' AND r.relation_type='XML' WHERE l.main_company_slug=? AND l.storage_connection_id=? AND l.file_asset_id=? AND r.entity_id=? AND l.is_available=1 AND a.status='AVAILABLE' AND UPPER(a.extension)='XML' LIMIT 2").bind(tenant,binding.connectionId,d.xml_file_asset_id,d.id).all<{relative_path:string;provider_file_id:string}>()).results;
 const x=locations[0],path=txt(x?.relative_path),providerId=txt(x?.provider_file_id);
 if(locations.length!==1||!providerId||!path.toLowerCase().endsWith(".xml")||(binding.root&&!path.startsWith(binding.root+"/")))throw Error("ARCHIVE_EXISTING_XML_INDEX_MISMATCH");
 return {id:txt(d.id),xmlAssetId:txt(d.xml_file_asset_id),pdfAssetId:txt(d.pdf_file_asset_id),path,providerId};
}
export async function queueOfficeArchiveRecovery(db:DB,tenant:string,input:RecoveryIntent,now=Date.now()){
 const result=await queueRecoveryIntent<Job>(db,tenant,input,now);
 return {job:view(result.job,now),replayed:result.kind==="REPLAY"};
}
async function acceptOfficeArchiveRecovery(c:Context<Env>,lease:OfficeFence,s:Stored,form:FormData,now:number){
 const db=c.env.DB,tenant=lease.tenant,j=s.job,rec=j.recovery!,entry=j.entries[j.cursor];
 if(!recoveryActive(j,now)||j.state!=="REVIEW_REQUIRED"||j.error!=="ARCHIVE_RESULT_UNCERTAIN"||j.claim||!entry||form.get("jobId")!==rec.id||form.get("source")!==entry.source||form.get("ettn")!==entry.ettn||form.get("fence")!==lease.fence)throw Error("ARCHIVE_TASK_MISMATCH");
 const binding=await bindingOf(db,tenant,false);
 if(JSON.stringify(binding)!==JSON.stringify(rec.binding))throw Error("DRIVE_BINDING_CHANGED");
 const tax=await officeReadCompanyTax(db,tenant,j.taxHash),prior=await recoveryDocument(db,tenant,entry,binding);
 const xml=form.get("xml"),pdf=form.get("pdf");
 let xb:ArrayBuffer,pb:ArrayBuffer|null=null;
 try{
  if(form.get("result")!=="OK"||!(xml instanceof File)||xml.size>OFFICE_ARCHIVE_MAX_BYTES)throw Error("DOCUMENT_XML_MISSING");
  if(pdf!==null&&(!(pdf instanceof File)||!pdf.size||xml.size+pdf.size>OFFICE_ARCHIVE_MAX_BYTES))throw Error("FILE_SIZE_INVALID");
  xb=await xml.arrayBuffer();validateOfficeArchiveXml(xb,entry,tax,j.from,j.to);
  if(pdf instanceof File){pb=await pdf.arrayBuffer();verifyIsnetDownloadedFile("pdf",pb,"application/pdf")}
 }catch(e){rec.state="REVIEW_REQUIRED";rec.code=officeArchiveFailureCode(form.get("result")==="FAILED"?form.get("errorCode"):e,"VALIDATE_SOURCE");if(!await save(db,lease,s,now))throw Error("ARCHIVE_CLAIM_UNAVAILABLE");return view(j)}
 j.claim={id:crypto.randomUUID(),fence:lease.fence,at:now};
 if(!await save(db,lease,s,now))throw Error("ARCHIVE_CLAIM_UNAVAILABLE");
 const claimRaw=JSON.stringify(j);
 let stage="XML_ARCHIVE_INDEX";
 try{
  await archiveVerifiedIsnetGoogleOriginal(c,tenant,binding.connectionId,binding.root,prior.path,"application/xml",xb,{assetId:prior.xmlAssetId,providerFileId:prior.providerId});
  rec.xmlVerified=true;
  stage="PDF_ARCHIVE_INDEX";
  const pdfPath=prior.path.replace(/\.xml$/i,".pdf");
  if(!pb){
   if(form.get("pdfState")!=="MISSING"||prior.pdfAssetId||rec.pdfAssetId)throw Error("PDF_SOURCE_UNVERIFIED");
   const indexed=await db.prepare("SELECT COUNT(*) n FROM file_hub_locations WHERE main_company_slug=? AND storage_connection_id=? AND relative_path=? AND is_available=1").bind(tenant,binding.connectionId,pdfPath).first<{n:number}>();
   if(!indexed||Number(indexed.n)!==0)throw Error("PDF_INDEX_REVIEW");
   rec.pdfState="MISSING";rec.state="PDF_PENDING";rec.code="PDF_PROVIDER_MISSING";
  }else{
   const indexed=(await db.prepare("SELECT file_asset_id,provider_file_id FROM file_hub_locations WHERE main_company_slug=? AND storage_connection_id=? AND relative_path=? AND is_available=1 LIMIT 2").bind(tenant,binding.connectionId,pdfPath).all<{file_asset_id:string;provider_file_id:string}>()).results;
   const p=indexed[0];
   if(indexed.length>1||(prior.pdfAssetId&&(!p||p.file_asset_id!==prior.pdfAssetId))||(rec.pdfAssetId&&(!p||p.file_asset_id!==rec.pdfAssetId)))throw Error("PDF_INDEX_REVIEW");
   if(p){
    const foreign=await db.prepare("SELECT COUNT(*) n FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=? AND entity_type='DOCUMENT' AND entity_id<>?").bind(tenant,p.file_asset_id,prior.id).first<{n:number}>();
    if(Number(foreign?.n||0)>0)throw Error("PDF_INDEX_REVIEW");
   }
   const asset=await archiveVerifiedIsnetGoogleOriginal(c,tenant,binding.connectionId,binding.root,pdfPath,"application/pdf",pb,p?{assetId:p.file_asset_id,providerFileId:p.provider_file_id}:undefined,{priorVerifiedPdf:!!rec.pdfAssetId&&rec.pdfAssetId===p?.file_asset_id,report:checks=>{rec.pdfChecks=checks},stage:next=>{stage=next}});
   rec.pdfAssetId=asset;rec.pdfState="LINK_PENDING";rec.state="REVIEW_REQUIRED";rec.code="PDF_ERP_LINK_PENDING";
   stage="PDF_INDEX_RECHECK";
   const proof=(await db.prepare("SELECT provider_file_id FROM file_hub_locations WHERE main_company_slug=? AND storage_connection_id=? AND relative_path=? AND file_asset_id=? AND is_available=1 LIMIT 2").bind(tenant,binding.connectionId,pdfPath,asset).all<{provider_file_id:string}>()).results;
   if(proof.length!==1||!proof[0]?.provider_file_id||(p&&proof[0].provider_file_id!==p.provider_file_id))throw Error("PDF_INDEX_REVIEW");
   stage="PDF_ERP_LINK";
   await linkVerifiedOfficePdf(db,lease,{tenant,jobKey:key(tenant),scope:SCOPE,claimRaw,ettn:entry.ettn,documentId:prior.id,direction:entry.source.endsWith("_IN")?"INCOMING":"OUTGOING",kind:entry.source.startsWith("DISPATCH")?"IRSALIYE":"FATURA",connectionId:binding.connectionId,xmlAssetId:prior.xmlAssetId,xmlProviderId:prior.providerId,xmlPath:prior.path,pdfAssetId:asset,pdfProviderId:proof[0].provider_file_id,pdfPath});
   stage="PDF_ERP_READBACK";
   const after=await recoveryDocument(db,tenant,entry,binding);
   const sameXml=after.id===prior.id&&after.xmlAssetId===prior.xmlAssetId&&after.providerId===prior.providerId&&after.path===prior.path;
   const relation=await db.prepare("SELECT COUNT(*) n FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=? AND entity_type='DOCUMENT' AND entity_id=? AND relation_type='PDF'").bind(tenant,asset,prior.id).first<{n:number}>();
   const verified=verifiedOfficePdfRecovery(sameXml,asset,after.pdfAssetId,Number(relation?.n||0));rec.state=verified.state;rec.pdfState=verified.pdfState;delete rec.code;
  }
  // The verified item is recorded, never auto-advance the old bulk job.
  // A separately authorized fresh query/archive may replace it only after proof.
  if(rec.state==="VERIFIED"||rec.state==="PDF_PENDING"){
   const after=await recoveryDocument(db,tenant,entry,binding);
   if(after.id!==prior.id||after.xmlAssetId!==prior.xmlAssetId||after.providerId!==prior.providerId||after.path!==prior.path||(rec.state==="PDF_PENDING"&&after.pdfAssetId))throw Error("ARCHIVE_EXISTING_CONFLICT");
   j.error="ARCHIVE_RECONCILED_MANUAL_RESUME";delete rec.failureStage;delete rec.failureHttpStatus;
  }
 }catch(e){rec.state="REVIEW_REQUIRED";const detail=e as {stage?:string;status?:number};rec.failureStage=detail?.stage&&/^(PDF|XML|ARCHIVE)_[A-Z0-9_]{1,60}$/.test(detail.stage)?detail.stage:stage;rec.code=officeArchiveFailureCode(e,rec.failureStage);if(Number.isInteger(detail?.status)&&detail.status!>=100&&detail.status!<=599)rec.failureHttpStatus=detail.status;j.error="ARCHIVE_RESULT_UNCERTAIN";console.warn("ISNET_ARCHIVE_RECOVERY_FAILED",{stage:rec.failureStage,code:rec.code,httpStatus:rec.failureHttpStatus||null})}
 delete j.claim;
 if(!await save(db,lease,{raw:claimRaw,job:j},Date.now()))throw Error("ARCHIVE_RESULT_UNCERTAIN");
 return view(j);
}

export async function officeArchiveTick(db:DB,lease:OfficeFence,now=Date.now()){
 const s=await stored(db,lease.tenant);if(!s)return {busy:false,task:null};
 const j=s.job;
 if(j.claim){if(now-j.claim.at>CLAIM_TIMEOUT){j.state="REVIEW_REQUIRED";j.error="ARCHIVE_RESULT_UNCERTAIN";if(j.recovery){j.recovery.state="REVIEW_REQUIRED";j.recovery.code="ARCHIVE_RESULT_UNCERTAIN"}delete j.claim;await save(db,lease,s,now)}return{busy:true,task:null}}
 if(recoveryActive(j,now)){
  const rec=j.recovery!,entry=j.entries[j.cursor];
  try{const tax=await officeReadCompanyTax(db,lease.tenant,j.taxHash),binding=await bindingOf(db,lease.tenant,false);if(!entry||JSON.stringify(binding)!==JSON.stringify(rec.binding))throw Error("DRIVE_BINDING_CHANGED");if(rec.state==="QUEUED"){await recoveryDocument(db,lease.tenant,entry,binding);rec.state="RUNNING";if(!await save(db,lease,s,now))return{busy:true,task:null}}return {busy:true,task:{jobId:rec.id,...entry,from:j.from,to:j.to,taxCode:tax,fence:lease.fence}}}catch(e){rec.state="REVIEW_REQUIRED";rec.failureStage="ARCHIVE_RECOVERY_PREFLIGHT";rec.code=officeArchiveFailureCode(e,rec.failureStage);await save(db,lease,s,now);return{busy:true,task:null}}
 }
 if(!active(j,now))return {busy:false,task:null};
 try{
  await assertOfficeStartBoundary(db,lease.tenant,j.from);
  const tax=await officeReadCompanyTax(db,lease.tenant,j.taxHash);
  const binding=await bindingOf(db,lease.tenant,false);if(JSON.stringify(binding)!==JSON.stringify(j.binding))throw Error("DRIVE_BINDING_CHANGED");
  const entry=j.entries[j.cursor];if(!entry)throw Error("ARCHIVE_CURSOR_INVALID");
  if(j.state==="QUEUED"){j.state="RUNNING";if(!(await save(db,lease,s,now)))return{busy:true,task:null}}
  return {busy:true,task:{jobId:j.id,...entry,from:j.from,to:j.to,taxCode:tax,fence:lease.fence}};
 }catch{j.state="REVIEW_REQUIRED";j.error="ARCHIVE_CONFIGURATION_CHANGED";await save(db,lease,s,now);return{busy:true,task:null}}
}
function noteFailure(j:Job,error:unknown,stage="VALIDATE_SOURCE"){const safe=officeArchiveFailureCode(error,stage);j.failureCodes??={};j.failureCodes[safe]=(j.failureCodes[safe]||0)+1;j.failureStage=stage;j.failureCode=safe;j.failureSource=j.entries[j.cursor]?.source;}
function advance(j:Job){j.cursor++;delete j.claim;if(j.cursor>=j.entries.length)j.state=j.failed||j.pdfPending?"REVIEW_REQUIRED":"COMPLETE";else j.state="RUNNING"}
export async function acceptOfficeArchiveDocument(c:Context<Env>,lease:OfficeFence,form:FormData){
 const db=c.env.DB,tenant=lease.tenant,s=await stored(db,tenant),now=Date.now();if(s?.job.recovery&&form.get("jobId")===s.job.recovery.id)return acceptOfficeArchiveRecovery(c,lease,s,form,now);if(!s||!active(s.job,now)||s.job.claim)throw Error("ARCHIVE_CLAIM_UNAVAILABLE");
 const j=s.job,entry=j.entries[j.cursor];await assertOfficeStartBoundary(db,tenant,j.from);if(!entry||form.get("jobId")!==j.id||form.get("source")!==entry.source||form.get("ettn")!==entry.ettn||form.get("fence")!==lease.fence)throw Error("ARCHIVE_TASK_MISMATCH");
 const tax=await officeReadCompanyTax(db,tenant,j.taxHash),binding=await bindingOf(db,tenant,false);if(JSON.stringify(binding)!==JSON.stringify(j.binding))throw Error("DRIVE_BINDING_CHANGED");
 // First check again for an already imported identity, including duplicate/conflict.
 const existing=(await db.prepare("SELECT id,uuid,direction,document_type,xml_file_asset_id,pdf_file_asset_id FROM accounting_documents WHERE main_company_slug=? AND LOWER(uuid)=? AND deleted_at IS NULL LIMIT 2").bind(tenant,entry.ettn).all<Record<string,any>>()).results;
 const expectedDirection=entry.source.endsWith("_IN")?"INCOMING":"OUTGOING",kind=entry.source.startsWith("DISPATCH")?"IRSALIYE":"FATURA";
 const prior=existing[0];
 if(existing.length&&(existing.length!==1||prior!.direction!==expectedDirection||!txt(prior!.document_type).includes(kind)||!prior!.xml_file_asset_id)){j.state="REVIEW_REQUIRED";j.error="ARCHIVE_EXISTING_CONFLICT";if(!await save(db,lease,s,now))throw Error("ARCHIVE_CLAIM_UNAVAILABLE");return view(j)}
 if(prior?.pdf_file_asset_id){j.existing++;advance(j);if(!await save(db,lease,s,now))throw Error("ARCHIVE_CLAIM_UNAVAILABLE");return view(j)}
 if(form.get("result")==="FAILED"){noteFailure(j,form.get("errorCode"));j.failed++;advance(j);if(!await save(db,lease,s,now))throw Error("ARCHIVE_CLAIM_UNAVAILABLE");return view(j)}
 const xml=form.get("xml"),pdf=form.get("pdf");let xb:ArrayBuffer,pb:ArrayBuffer|null=null,identity:ReturnType<typeof validateOfficeArchiveXml>;
 try{
  if(!(xml instanceof File)||xml.size>OFFICE_ARCHIVE_MAX_BYTES||form.get("result")!=="OK")throw Error("UBL_FILE_REQUIRED");
  if(pdf!==null&&(!(pdf instanceof File)||xml.size+pdf.size>OFFICE_ARCHIVE_MAX_BYTES))throw Error("FILE_SIZE_INVALID");
  xb=await xml.arrayBuffer();identity=validateOfficeArchiveXml(xb,entry,tax,j.from,j.to);
  if(pdf instanceof File&&pdf.size){pb=await pdf.arrayBuffer();verifyIsnetDownloadedFile("pdf",pb,"application/pdf")}
 }catch(e){noteFailure(j,e);j.failed++;advance(j);if(!await save(db,lease,s,now))throw Error("ARCHIVE_CLAIM_UNAVAILABLE");return view(j)}
 // For an existing XML, only attach its unique sibling PDF in the same bound Drive. Never create a second invoice or guess an archive path.
 let existingXmlPath="",existingXmlProviderId="";
 if(prior){
  const locations=(await db.prepare("SELECT l.relative_path,l.provider_file_id FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug JOIN file_hub_relations r ON r.file_asset_id=a.id AND r.main_company_slug=a.main_company_slug AND r.entity_type='DOCUMENT' AND r.relation_type='XML' WHERE l.main_company_slug=? AND l.storage_connection_id=? AND l.file_asset_id=? AND r.entity_id=? AND l.is_available=1 AND a.status='AVAILABLE' AND UPPER(a.extension)='XML' LIMIT 2").bind(tenant,binding.connectionId,prior.xml_file_asset_id,prior.id).all<{relative_path:string;provider_file_id:string}>()).results;
  existingXmlPath=txt(locations[0]?.relative_path);existingXmlProviderId=txt(locations[0]?.provider_file_id);
  if(locations.length!==1||!existingXmlProviderId||!existingXmlPath.toLowerCase().endsWith(".xml")||(binding.root&&!existingXmlPath.startsWith(binding.root+"/"))){noteFailure(j,"PDF_XML_LOCATION_REVIEW","XML_ARCHIVE_INDEX");j.state="REVIEW_REQUIRED";j.error="ARCHIVE_RESULT_UNCERTAIN";if(!await save(db,lease,s,now))throw Error("ARCHIVE_CLAIM_UNAVAILABLE");return view(j)}
 }
 let verifiedModelNames:unknown[]|undefined;
 if(!prior&&usesOutgoingModelArchiveName(binding.root,entry.source,identity.no)){
  try{
   await assertOutgoingArchiveNumberAvailable(db,tenant,binding.connectionId,binding.root,entry.source,identity.no,entry.ettn);
   verifiedModelNames=await outgoingNamesFromVerifiedXml(db,tenant,xb,identity.no,entry.ettn);
  }catch(e){noteFailure(j,e,"VALIDATE_SOURCE");j.state="REVIEW_REQUIRED";j.error="ARCHIVE_NAME_REVIEW";if(!await save(db,lease,s,now))throw Error("ARCHIVE_CLAIM_UNAVAILABLE");return view(j)}
 }
 // Claim before any external side effect. No automatic replay after uncertain response.
 j.claim={id:crypto.randomUUID(),fence:lease.fence,at:now};if(!await save(db,lease,s,now))throw Error("ARCHIVE_CLAIM_UNAVAILABLE");
 const claimRaw=JSON.stringify(j),originalPath=(ext:string)=>flatArchiveOriginalPath(binding.root,entry.source,identity.no,entry.ettn,ext,verifiedModelNames);
 let stage="XML_ARCHIVE_INDEX";
 try{
  const xa=await archiveVerifiedIsnetGoogleOriginal(c,tenant,binding.connectionId,binding.root,existingXmlPath||originalPath("xml"),"application/xml",xb,prior?{assetId:txt(prior.xml_file_asset_id),providerFileId:existingXmlProviderId}:undefined);
  if(prior&&xa!==prior.xml_file_asset_id)throw Error("ARCHIVE_ORIGINAL_CONFLICT");
  if(prior)j.existing++;else j.xml++;
  if(!prior||pb)j.pendingIntake=(j.pendingIntake||0)+1;
  // Original XML/PDF upload and checksum/index proof are independent of the
  // existing scheduled canonical accounting intake. No second parser, no
  // synchronous multi-line document writes inside the office agent request.
  if(pb){
   stage="PDF_ARCHIVE_INDEX";
   await archiveVerifiedIsnetGoogleOriginal(c,tenant,binding.connectionId,binding.root,(existingXmlPath?existingXmlPath.replace(/\.xml$/i,".pdf"):originalPath("pdf")),"application/pdf",pb);
   j.pdf++;
  }else{j.pdfPending++;noteFailure(j,"PDF_PROVIDER_MISSING","PDF_SOURCE")}
  advance(j);
 }catch(e){noteFailure(j,e,stage);j.state="REVIEW_REQUIRED";j.error="ARCHIVE_RESULT_UNCERTAIN";delete j.claim}
 // If the leader expired, do not report success or retry; next leader exposes review.
 if(!await save(db,lease,{raw:claimRaw,job:j},Date.now()))throw Error("ARCHIVE_RESULT_UNCERTAIN");
 return view(j);
}

// Runs on the already-authorized native heartbeat. Never repeats an archive
// for a consumed manifest; index readiness may be rechecked without writes.
export async function maybeQueueOfficeAutoArchive(db:DB,lease:OfficeFence,now=Date.now(),verifyScope?:ScopeGate){
 const candidate=await getOfficeAutoArchiveCandidate(db,lease.tenant,now);if(!candidate||candidate.directIntake)return;
 const prior=await stored(db,lease.tenant);
 if(prior?.job.state==="REVIEW_REQUIRED"&&["ARCHIVE_RESULT_UNCERTAIN","ARCHIVE_RECONCILED_MANUAL_RESUME"].includes(prior.job.error||"")){await settleOfficeAutoArchive(db,lease,candidate.id,"REVIEW",prior.job.error!,now);return;}
 if(prior?.job.queryId===candidate.id){await settleOfficeAutoArchive(db,lease,candidate.id,"QUEUED","",now);return;}
 if(candidate.expired){await settleOfficeAutoArchive(db,lease,candidate.id,"REVIEW","READ_MANIFEST_REQUIRED",now);return;}
 try{await queueOfficeArchiveJob(db,lease.tenant,candidate.id,now,verifyScope);await settleOfficeAutoArchive(db,lease,candidate.id,"QUEUED","",now)}catch(e){const code=String((e as Error).message||"");
  if(code==="NO_MISSING_DOCUMENTS"){await settleOfficeAutoArchive(db,lease,candidate.id,"NOTHING","",now);return;}
  if(code==="ARCHIVE_REQUERY_REQUIRED"||code==="ARCHIVE_JOB_ALREADY_RUNNING"){const current=await stored(db,lease.tenant);if(current?.job.queryId===candidate.id){await settleOfficeAutoArchive(db,lease,candidate.id,"QUEUED","",now);return;}}
  if(code==="DRIVE_INDEX_NOT_READY"||code.startsWith("DRIVE_SCOPE_")||code==="ARCHIVE_JOB_ALREADY_RUNNING"){await settleOfficeAutoArchive(db,lease,candidate.id,"WAITING",code,now);return;}
  const safe=["DRIVE_BINDING_REQUIRED","DRIVE_WRITE_REQUIRED","DRIVE_COMPANY_FOLDER_AMBIGUOUS","DRIVE_ROOT_INVALID","ARCHIVE_JOB_LIMIT","READ_MANIFEST_REQUIRED","COMPANY_IDENTITY_CHANGED","SOURCE_IDENTITY_CONFLICT"].includes(code)?code:"ARCHIVE_STORAGE_UNAVAILABLE";await settleOfficeAutoArchive(db,lease,candidate.id,"REVIEW",safe,now);
 }
}
