// Independent, tenant-fenced İşNet original intake. No Drive binding or root
// scan in this module. Reuse the native agent's existing archiveTask transport.
import {officeFenceCondition,type OfficeFence} from "./isnet-office-coordinator.ts";
import {assertOfficeStartBoundary,completedOfficeReadManifest,officeReadCompanyTax,getOfficeAutoArchiveCandidate,settleOfficeAutoArchive,type Source} from "./isnet-office-read-jobs.ts";
import {validateOfficeArchiveXml,OFFICE_ARCHIVE_MAX_BYTES} from "./isnet-office-archive-identity.ts";
import {verifyIsnetDownloadedFile} from "./isnet-file-validation.ts";
import {safeOfficeXmlReviewReasons,isOfficeXmlReviewCode} from "./isnet-intake-xml-diagnostic.ts";
import {officePdfPendingCode,type OfficePdfPendingCode} from "./isnet-office-intake-pdf.ts";
import {verifyStrictOfficePair,type StrictPairCommit,type StrictOriginalProof} from "./isnet-office-strict-pair.ts";
import {NO_ACTIVE_RECOVERY_SQL,noActiveRecoveryArgs} from "./isnet-recovery-intent.ts";
type DB=Cloudflare.Env["DB"];
type Entry={source:Source;ettn:string};
type Identity=ReturnType<typeof validateOfficeArchiveXml>;
type Job={id:string;queryId:string;from:string;to:string;taxHash:string;entries:Entry[];cursor:number;state:"QUEUED"|"RUNNING"|"COMPLETE"|"REVIEW_REQUIRED";expiresAt:number;updatedAt:number;registered:number;existing:number;pdf:number;pdfPending:number;pdfMatched?:number;pdfReadbackOnly?:number;pdfPendingCodes?:Record<string,number>;failed:number;businessReviewCount?:number;businessReviews?:{source:Source;ettn:string;code:"INTAKE_SOURCE_LINE_REVIEW"}[];error?:string;failureCodes:Record<string,number>;documentReviews?:{source:Source;ettn:string;code:string;reasons:string[]}[];heldXmlReviews?:{source:Source;ettn:string;code:string;reasons:string[]}[];lastFailure?:{code:string;count:number};haltReason?:string;claim?:{id:string;at:number};canary?:boolean;continueAfterPartial?:number;manifestTotal?:number;strictOriginalPair?:true;strictPairReceipt?:{source:Source;ettn:string;date:string;documentNo:string;xmlSha256:string;pdfSha256:string}};
type Saved={raw:string;job:Job};
type Ingest=(input:{entry:Entry;identity:Identity;xml:ArrayBuffer;pdf:ArrayBuffer|null;pdfInputIssue?:OfficePdfPendingCode;strictPair?:StrictPairCommit})=>Promise<{existing:boolean;pdf:boolean;pdfReviewCode?:OfficePdfPendingCode;pdfVerification?:"PROVIDER_MATCH"|"READBACK_ONLY";businessReviewCode?:"INTAKE_SOURCE_LINE_REVIEW"}>;
const SCOPE="ISNET_OFFICE_INTAKE_V1",TTL=3*60*60*1000,CLAIM_TTL=5*60*1000;
const key=(tenant:string)=>SCOPE+":"+tenant;
const active=(j:Job,now:number)=>["QUEUED","RUNNING"].includes(j.state)&&j.expiresAt>now;
// Legacy full failures are also paused, without rewriting their receipt.
export function officeIntakeAutoPaused(j:Pick<Job,"state"|"haltReason"|"failed"|"registered"|"existing"|"entries">|null){
 return Boolean(j&&j.state==="REVIEW_REQUIRED"&&(j.haltReason||(j.entries.length>=3&&j.failed===j.entries.length&&j.registered+j.existing===0)));
}
export function partialTailReady(j:Job,now:number){
 const previous=j.entries[j.cursor-1];
 const review=j.documentReviews?.at(-1);
 return j.state==="REVIEW_REQUIRED"&&!j.claim&&!j.canary&&!j.strictOriginalPair&&j.haltReason==="INTAKE_PARTIAL_REVIEW"&&
  j.expiresAt>now&&now>=j.updatedAt&&j.cursor<j.entries.length&&j.cursor===j.registered+j.existing+j.failed&&
  j.registered+j.existing>0&&j.failed===1&&j.documentReviews?.length===1&&review?.code===j.haltReason&&
  previous?.ettn===review.ettn&&previous.source===review.source&&!j.continueAfterPartial&&
  new Set(j.entries.map(e=>e.ettn.toLowerCase())).size===j.entries.length;
}
// Only advance the original cursor. Never retry, modify or clear the pending document.
export async function continueIntakeTail(db:DB,tenant:string,id:unknown,cursor:unknown,now=Date.now()){
 const s=await stored(db,tenant);
 if(!s||s.job.id!==id||s.job.cursor!==cursor||!partialTailReady(s.job,now))throw Error("TAIL_NOT_READY");
 const j=s.job;
 await assertOfficeStartBoundary(db,tenant,j.from);
 await officeReadCompanyTax(db,tenant,j.taxHash);
 j.continueAfterPartial=j.cursor;
 j.state="QUEUED";delete j.haltReason;j.updatedAt=now;
 const idle="NOT EXISTS(SELECT 1 FROM json_store other WHERE other.main_company_slug=? AND other.scope IN ('ISNET_OFFICE_READ_V1','ISNET_OFFICE_ARCHIVE_V1') AND (json_extract(other.data,'$.state') IN ('QUEUED','RUNNING') OR json_extract(other.data,'$.autoArchiveState')='WAITING' OR json_extract(other.data,'$.claim.id') IS NOT NULL))";
 const result=await db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data=? AND "+NO_ACTIVE_RECOVERY_SQL+" AND "+idle)
 .bind(JSON.stringify(j),new Date(now).toISOString(),key(tenant),SCOPE,tenant,s.raw,...noActiveRecoveryArgs(tenant,now),tenant).run();
 if(Number(result.meta.changes)!==1)throw Error("TAIL_CHANGED");
 return view(j,now);
}
function view(j:Job|null,now=Date.now()){return j?{canContinueTail:partialTailReady(j,now),id:j.id,queryId:j.queryId,from:j.from,to:j.to,state:["QUEUED","RUNNING"].includes(j.state)&&j.expiresAt<=now?"EXPIRED":j.state,total:j.entries.length,canary:j.canary===true,strictOriginalPair:j.strictOriginalPair===true,strictPairReceipt:j.strictPairReceipt||null,manifestTotal:j.manifestTotal??j.entries.length,processed:j.cursor,remaining:j.entries.length-j.cursor,haltReason:j.haltReason||null,autoPaused:officeIntakeAutoPaused(j),claimPending:!!j.claim,preflightVerified:j.registered+j.existing>0,registered:j.registered,existing:j.existing,pdf:j.pdf,pdfPending:j.pdfPending,pdfMatched:j.pdfMatched??0,pdfReadbackOnly:j.pdfReadbackOnly??0,pdfPendingCodes:j.pdfPendingCodes||{},failed:j.failed,businessReviewCount:j.businessReviewCount??0,businessReviews:j.businessReviews||[],error:j.error||null,failureCodes:j.failureCodes,documentReviews:j.documentReviews||[],heldXmlReviews:j.heldXmlReviews||[],updatedAt:j.updatedAt}:null}
async function stored(db:DB,tenant:string):Promise<Saved|null>{const row=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(key(tenant),SCOPE,tenant).first<{data:string}>();return row?{raw:row.data,job:JSON.parse(row.data) as Job}:null}
const receiptScope="ISNET_OFFICE_INTAKE_RECEIPT_V1",receiptKey=(tenant:string,queryId:string)=>receiptScope+":"+encodeURIComponent(tenant)+":"+queryId;
export async function getOfficeIntakeJob(db:DB,tenant:string,now=Date.now(),queryId?:string){
 const current=(await stored(db,tenant))?.job;
 if(!queryId||current?.queryId===queryId)return view(current||null,now);
 if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(queryId))throw Error("READ_SELECTION_INVALID");
 const row=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(receiptKey(tenant,queryId),receiptScope,tenant).first<{data:string}>();
 const prior=row?JSON.parse(row.data) as Job:null;
 return view(prior?.queryId===queryId?prior:null,now);
}
export async function isOfficeIntakeTask(db:DB,tenant:string,jobId:unknown){return typeof jobId==="string"&&(await stored(db,tenant))?.job.id===jobId}
async function save(db:DB,lease:OfficeFence,s:Saved,now:number){const g=officeFenceCondition(lease,lease.tenant,now);s.job.updatedAt=now;const x=await db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data=?"+g.sql).bind(JSON.stringify(s.job),new Date(now).toISOString(),key(lease.tenant),SCOPE,lease.tenant,s.raw,...g.args).run();return Number(x.meta.changes)===1}
export async function queueOfficeIntakeJob(db:DB,lease:OfficeFence,queryId:string,now=Date.now(),canary=false){
 const m=await completedOfficeReadManifest(db,lease.tenant,queryId,now);
 const previousSaved=await stored(db,lease.tenant),previous=previousSaved?.job,held=new Map<string,{source:Source;ettn:string;code:string;reasons:string[]}>();
 if(m.strictOriginalPair&&previous?.state==="REVIEW_REQUIRED"&&previous.haltReason==="INTAKE_PARTIAL_REVIEW"&&previous.cursor<previous.entries.length)throw Error("INTAKE_JOB_ALREADY_RUNNING");
 for(const r of [...(previous?.heldXmlReviews||[]),...(previous?.documentReviews||[])])if(isOfficeXmlReviewCode(r.code))held.set(r.ettn.toLowerCase(),r);
 m.entries=m.entries.filter(e=>!held.has(e.ettn.toLowerCase()));
 if(!m.entries.length)throw Error("NO_MISSING_DOCUMENTS");
 if(!canary&&m.entries.length>500)throw Error("INTAKE_JOB_LIMIT");
 if(canary&&m.entries.some(e=>!["INVOICE_IN","DISPATCH_IN"].includes(e.source)))throw Error("INTAKE_CANARY_INVALID");
 const j:Job={id:crypto.randomUUID(),queryId,...m,...(canary?{entries:m.entries.slice(0,1),canary:true,manifestTotal:m.entries.length}:{}),cursor:0,state:"QUEUED",expiresAt:now+TTL,updatedAt:now,registered:0,existing:0,pdf:0,pdfPending:0,failed:0,failureCodes:{},heldXmlReviews:[...held.values()]};
 const id=key(lease.tenant),ts=new Date(now).toISOString(),g=officeFenceCondition(lease,lease.tenant,now);
 if(previousSaved&&previous&&previous.queryId!==queryId&&!previous.claim&&!active(previous,now)){
  const oldId=receiptKey(lease.tenant,previous.queryId);
  const kept=await db.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM json_store WHERE id=? AND scope=? AND main_company_slug=? AND data=?)"+g.sql+" ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at WHERE scope=excluded.scope AND main_company_slug=excluded.main_company_slug").bind(oldId,receiptScope,lease.tenant,oldId,previousSaved.raw,ts,ts,id,SCOPE,lease.tenant,previousSaved.raw,...g.args).run();
  if(Number(kept.meta.changes)!==1)throw Error("INTAKE_JOB_ALREADY_RUNNING");
 }
 const x=await db.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE 1=1"+g.sql+" ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at WHERE scope=excluded.scope AND main_company_slug=excluded.main_company_slug AND json_extract(data,'$.queryId')<>json_extract(excluded.data,'$.queryId') AND data=? AND json_extract(data,'$.claim.id') IS NULL AND (json_extract(data,'$.state') NOT IN ('QUEUED','RUNNING') OR json_extract(data,'$.expiresAt')<=?)"+(m.strictOriginalPair?" AND NOT (json_extract(data,'$.state')='REVIEW_REQUIRED' AND COALESCE(json_extract(data,'$.haltReason'),'')='INTAKE_PARTIAL_REVIEW' AND json_extract(data,'$.cursor')<json_array_length(json_extract(data,'$.entries')))":"")).bind(id,SCOPE,lease.tenant,id,JSON.stringify(j),ts,ts,...g.args,previousSaved?.raw??"",now).run();
 if(Number(x.meta.changes)!==1)throw Error("INTAKE_JOB_ALREADY_RUNNING");
 return view(j,now);
}
export async function maybeQueueOfficeDirectIntake(db:DB,lease:OfficeFence,now=Date.now()){
 const c=await getOfficeAutoArchiveCandidate(db,lease.tenant,now);if(!c?.directIntake)return;
 const prior=await stored(db,lease.tenant);
 if(prior?.job.queryId===c.id){await settleOfficeAutoArchive(db,lease,c.id,"QUEUED","",now);return}
 if(c.expired){await settleOfficeAutoArchive(db,lease,c.id,"REVIEW","READ_MANIFEST_REQUIRED",now);return}
 try{await queueOfficeIntakeJob(db,lease,c.id,now,c.intakeCanary);await settleOfficeAutoArchive(db,lease,c.id,"QUEUED","",now)}
 catch(e){const code=(e as Error).message;if(code==="NO_MISSING_DOCUMENTS")await settleOfficeAutoArchive(db,lease,c.id,"NOTHING","",now);
 else if(code==="INTAKE_JOB_ALREADY_RUNNING"){const actual=await stored(db,lease.tenant);if(actual?.job.queryId===c.id)await settleOfficeAutoArchive(db,lease,c.id,"QUEUED","",now);else await settleOfficeAutoArchive(db,lease,c.id,"WAITING",code,now)}
 else await settleOfficeAutoArchive(db,lease,c.id,"REVIEW",["INTAKE_JOB_LIMIT","READ_MANIFEST_REQUIRED","COMPANY_IDENTITY_CHANGED","SOURCE_IDENTITY_CONFLICT"].includes(code)?code:"INTAKE_STORAGE_UNAVAILABLE",now)}
}
// Fail closed on uncertainty after a write; stop repeated identical failures
// before exhausting the manifest. Individual unrelated issues remain isolated.
function fail(j:Job,code:string,reasons:unknown=[]){
 const safe=/^[A-Z][A-Z0-9_]{1,79}$/.test(code)?code:"INTAKE_DOCUMENT_REVIEW";
 j.failed++;j.failureCodes[safe]=(j.failureCodes[safe]||0)+1;j.error=safe;
 const entry=j.entries[j.cursor];if(entry)(j.documentReviews??=[]).push({source:entry.source,ettn:entry.ettn,code:safe,reasons:isOfficeXmlReviewCode(safe)?safeOfficeXmlReviewReasons(reasons):[]});
 j.lastFailure={code:safe,count:j.lastFailure?.code===safe?j.lastFailure.count+1:1};
 if(j.canary||["INTAKE_RESULT_UNCERTAIN","INTAKE_ERP_WRITE_FAILED","INTAKE_PARTIAL_REVIEW","INTAKE_DOCUMENT_REVIEW"].includes(safe)||j.lastFailure.count>=3)j.haltReason=safe;
}
function advance(j:Job){if(j.canary&&j.pdfPending>0)j.haltReason="INTAKE_CANARY_PDF_PENDING";j.cursor++;delete j.claim;j.state=j.haltReason?"REVIEW_REQUIRED":j.cursor>=j.entries.length?(j.failed||j.pdfPending?"REVIEW_REQUIRED":"COMPLETE"):"RUNNING"}
export async function officeIntakeTick(db:DB,lease:OfficeFence,now=Date.now()){
 const s=await stored(db,lease.tenant);if(!s)return {busy:false,task:null};const j=s.job;
 if(j.claim){if(j.strictOriginalPair)return {busy:true,task:null};if(now-j.claim.at>CLAIM_TTL){fail(j,"INTAKE_RESULT_UNCERTAIN");advance(j);await save(db,lease,s,now)}return {busy:true,task:null}}
 if(!active(j,now))return {busy:false,task:null};
 const entry=j.entries[j.cursor];if(!entry)return {busy:false,task:null};
 try{await assertOfficeStartBoundary(db,lease.tenant,j.from);const tax=await officeReadCompanyTax(db,lease.tenant,j.taxHash);
 if(j.state==="QUEUED"){j.state="RUNNING";if(!await save(db,lease,s,now))return {busy:true,task:null}}
 return {busy:true,task:{jobId:j.id,...entry,from:j.from,to:j.to,taxCode:tax,fence:lease.fence,...(j.strictOriginalPair?{strictOriginalPair:true}:{})}};
 }catch(e){j.state="REVIEW_REQUIRED";j.error=(e as Error).message==="DATE_BEFORE_SYSTEM_START"?"DATE_BEFORE_SYSTEM_START":"COMPANY_IDENTITY_CHANGED";await save(db,lease,s,now);return {busy:true,task:null}}
}
export async function acceptOfficeIntakeDocument(db:DB,lease:OfficeFence,form:FormData,ingest:Ingest,now=Date.now()){
 const s=await stored(db,lease.tenant);if(!s||!active(s.job,now)||s.job.claim)throw Error("INTAKE_CLAIM_UNAVAILABLE");
 const j=s.job,entry=j.entries[j.cursor];await assertOfficeStartBoundary(db,lease.tenant,j.from);
 if(!entry||form.get("jobId")!==j.id||form.get("source")!==entry.source||form.get("ettn")!==entry.ettn||form.get("fence")!==lease.fence)throw Error("INTAKE_TASK_MISMATCH");
 const tax=await officeReadCompanyTax(db,lease.tenant,j.taxHash);
 let xml:ArrayBuffer,identity:Identity,pdf:ArrayBuffer|null=null,pdfInputIssue:OfficePdfPendingCode="INTAKE_PDF_MISSING",pairProof:StrictOriginalProof|undefined;
 try{const x=form.get("xml"),p=form.get("pdf");if(form.get("result")==="FAILED")throw Error(String(form.get("errorCode")||"DOCUMENT_READ_FAILED"));if(form.get("result")!=="OK"||!(x instanceof File)||x.size>OFFICE_ARCHIVE_MAX_BYTES)throw Error("UBL_FILE_REQUIRED");
 xml=await x.arrayBuffer();identity=validateOfficeArchiveXml(xml,entry,tax,j.from,j.to);
 // Optional PDF cannot suppress an independently valid XML. An invalid or
 // missing PDF remains visibly pending and is never attached to the document.
 if(p instanceof File&&p.size){if(x.size+p.size>OFFICE_ARCHIVE_MAX_BYTES||p.size>8*1024*1024)pdfInputIssue="INTAKE_PDF_INPUT_LIMIT";else{try{const bytes=await p.arrayBuffer();const mime=(p.type||"application/pdf").split(";")[0].trim().toLowerCase();if(!["application/pdf","application/octet-stream"].includes(mime))throw Error("mime");verifyIsnetDownloadedFile("pdf",bytes,mime);pdf=bytes}catch{pdfInputIssue="INTAKE_PDF_FORMAT_REVIEW"}}}
 if(j.strictOriginalPair){
   if(j.entries.length!==1||j.cursor!==0)throw Error("INTAKE_STRICT_SCOPE");
   pairProof=await verifyStrictOfficePair(form,{jobId:j.id,fence:lease.fence,...entry,from:j.from,to:j.to,tax,taxHash:j.taxHash},xml,pdf);
 }
 }catch(e){
  if(j.strictOriginalPair){j.state="REVIEW_REQUIRED";j.haltReason=j.error=String((e as Error).message).match(/^[A-Z_]{3,90}$/)?.[0]||"INTAKE_STRICT_PRECHECK_FAILED";if(!await save(db,lease,s,now))throw Error("INTAKE_CLAIM_UNAVAILABLE");return view(j,now)}
  fail(j,(e as Error).message);advance(j);if(!await save(db,lease,s,now))throw Error("INTAKE_CLAIM_UNAVAILABLE");return view(j,now)}
 j.claim={id:crypto.randomUUID(),at:now};if(!await save(db,lease,s,now))throw Error("INTAKE_CLAIM_UNAVAILABLE");
 const raw=JSON.stringify(j);
 if(j.strictOriginalPair){
  if(!pairProof||!pdf)throw Error("INTAKE_STRICT_PROOF_REQUIRED");
  const completed={...j,registered:1,pdf:1,pdfMatched:1,cursor:1,state:"COMPLETE" as const,updatedAt:Date.now(),strictPairReceipt:{source:entry.source,ettn:entry.ettn,date:pairProof.date,documentNo:pairProof.documentNo,xmlSha256:pairProof.xmlSha256,pdfSha256:pairProof.pdfSha256}};
  delete completed.claim;
  try{
   await ingest({entry,identity,xml,pdf,strictPair:{qrText:String(form.get("qrText")),lease,jobId:j.id,claimedRaw:raw,proof:pairProof,completedRaw:JSON.stringify(completed)}});
  }catch(e){
   // Never retry a possibly committed operation. Read the atomic receipt first.
   const actual=await stored(db,lease.tenant);
   if(actual?.raw===JSON.stringify(completed))return view(actual.job);
   if(actual?.raw!==raw)throw Error("INTAKE_RESULT_UNCERTAIN");
   const code=String((e as {code?:string})?.code||(e as Error).message);
   if(code==="INTAKE_RESULT_UNCERTAIN")throw Error(code);
   j.state="REVIEW_REQUIRED";j.haltReason=j.error=/^[A-Z_]{3,90}$/.test(code)?code:"INTAKE_STRICT_FAILED";delete j.claim;
   if(!await save(db,lease,{raw,job:j},Date.now()))throw Error("INTAKE_RESULT_UNCERTAIN");
   return view(j);
  }
  const actual=await stored(db,lease.tenant);
  if(actual?.raw!==JSON.stringify(completed))throw Error("INTAKE_RESULT_UNCERTAIN");
  return view(actual.job);
 }
 try{const result=await ingest({entry,identity,xml,pdf,...(!pdf?{pdfInputIssue}:{})});if(result.existing)j.existing++;else j.registered++;
 if(result.businessReviewCode==="INTAKE_SOURCE_LINE_REVIEW"){
  j.businessReviewCount=(j.businessReviewCount??0)+1;(j.businessReviews??=[]).push({source:entry.source,ettn:entry.ettn,code:result.businessReviewCode});
 }
 if(result.pdf){j.pdf++;if(result.pdfVerification==="PROVIDER_MATCH")j.pdfMatched=(j.pdfMatched||0)+1;else if(result.pdfVerification==="READBACK_ONLY")j.pdfReadbackOnly=(j.pdfReadbackOnly||0)+1;}else{j.pdfPending++;const code=officePdfPendingCode(result.pdfReviewCode||pdfInputIssue);const counts=j.pdfPendingCodes??={};counts[code]=(counts[code]||0)+1;(j.documentReviews??=[]).push({source:entry.source,ettn:entry.ettn,code,reasons:[]});}delete j.lastFailure}
 catch(e){const code=String((e as {code?:string})?.code||(e as Error).message||"INTAKE_DOCUMENT_REVIEW");fail(j,code,(e as {reviewReasons?:unknown})?.reviewReasons)}
 advance(j);
 if(!await save(db,lease,{raw,job:j},Date.now()))throw Error("INTAKE_RESULT_UNCERTAIN");
 return view(j);
}
