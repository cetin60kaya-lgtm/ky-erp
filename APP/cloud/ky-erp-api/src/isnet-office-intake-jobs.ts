// Independent, tenant-fenced İşNet original intake. No Drive binding or root
// scan in this module. Reuse the native agent's existing archiveTask transport.
import {officeFenceCondition,type OfficeFence} from "./isnet-office-coordinator.ts";
import {assertOfficeStartBoundary,completedOfficeReadManifest,officeReadCompanyTax,getOfficeAutoArchiveCandidate,settleOfficeAutoArchive,type Source} from "./isnet-office-read-jobs.ts";
import {validateOfficeArchiveXml,OFFICE_ARCHIVE_MAX_BYTES} from "./isnet-office-archive-identity.ts";
import {verifyIsnetDownloadedFile} from "./isnet-file-validation.ts";
import {officePdfPendingCode,type OfficePdfPendingCode} from "./isnet-office-intake-pdf.ts";
type DB=Cloudflare.Env["DB"];
type Entry={source:Source;ettn:string};
type Identity=ReturnType<typeof validateOfficeArchiveXml>;
type Job={id:string;queryId:string;from:string;to:string;taxHash:string;entries:Entry[];cursor:number;state:"QUEUED"|"RUNNING"|"COMPLETE"|"REVIEW_REQUIRED";expiresAt:number;updatedAt:number;registered:number;existing:number;pdf:number;pdfPending:number;failed:number;error?:string;failureCodes:Record<string,number>;pdfPendingCodes?:Record<string,number>;lastFailure?:{code:string;count:number};haltReason?:string;claim?:{id:string;at:number};canary?:boolean;manifestTotal?:number};
type Saved={raw:string;job:Job};
type Ingest=(input:{entry:Entry;identity:Identity;xml:ArrayBuffer;pdf:ArrayBuffer|null})=>Promise<{existing:boolean;pdf:boolean;pdfReviewCode?:OfficePdfPendingCode}>;
const SCOPE="ISNET_OFFICE_INTAKE_V1",TTL=3*60*60*1000,CLAIM_TTL=5*60*1000;
const key=(tenant:string)=>SCOPE+":"+tenant;
const active=(j:Job,now:number)=>["QUEUED","RUNNING"].includes(j.state)&&j.expiresAt>now;
// Legacy full failures are also paused, without rewriting their receipt.
export function officeIntakeAutoPaused(j:Pick<Job,"state"|"haltReason"|"failed"|"registered"|"existing"|"entries">|null){
 return Boolean(j&&j.state==="REVIEW_REQUIRED"&&(j.haltReason||(j.entries.length>=3&&j.failed===j.entries.length&&j.registered+j.existing===0)));
}
function view(j:Job|null,now=Date.now()){return j?{id:j.id,queryId:j.queryId,from:j.from,to:j.to,state:["QUEUED","RUNNING"].includes(j.state)&&j.expiresAt<=now?"EXPIRED":j.state,total:j.entries.length,canary:j.canary===true,manifestTotal:j.manifestTotal??j.entries.length,processed:j.cursor,remaining:j.entries.length-j.cursor,haltReason:j.haltReason||null,autoPaused:officeIntakeAutoPaused(j),claimPending:!!j.claim,preflightVerified:j.registered+j.existing>0,registered:j.registered,existing:j.existing,pdf:j.pdf,pdfPending:j.pdfPending,failed:j.failed,error:j.error||null,failureCodes:j.failureCodes,pdfPendingCodes:j.pdfPendingCodes||{},updatedAt:j.updatedAt}:null}
async function stored(db:DB,tenant:string):Promise<Saved|null>{const row=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(key(tenant),SCOPE,tenant).first<{data:string}>();return row?{raw:row.data,job:JSON.parse(row.data) as Job}:null}
export async function getOfficeIntakeJob(db:DB,tenant:string,now=Date.now()){return view((await stored(db,tenant))?.job||null,now)}
export async function isOfficeIntakeTask(db:DB,tenant:string,jobId:unknown){return typeof jobId==="string"&&(await stored(db,tenant))?.job.id===jobId}
async function save(db:DB,lease:OfficeFence,s:Saved,now:number){const g=officeFenceCondition(lease,lease.tenant,now);s.job.updatedAt=now;const x=await db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data=?"+g.sql).bind(JSON.stringify(s.job),new Date(now).toISOString(),key(lease.tenant),SCOPE,lease.tenant,s.raw,...g.args).run();return Number(x.meta.changes)===1}
export async function queueOfficeIntakeJob(db:DB,lease:OfficeFence,queryId:string,now=Date.now(),canary=false){
 const m=await completedOfficeReadManifest(db,lease.tenant,queryId,now);
 if(!m.entries.length)throw Error("NO_MISSING_DOCUMENTS");
 if(!canary&&m.entries.length>500)throw Error("INTAKE_JOB_LIMIT");
 if(canary&&m.entries.some(e=>!["INVOICE_IN","DISPATCH_IN"].includes(e.source)))throw Error("INTAKE_CANARY_INVALID");
 const j:Job={id:crypto.randomUUID(),queryId,...m,...(canary?{entries:m.entries.slice(0,1),canary:true,manifestTotal:m.entries.length}:{}),cursor:0,state:"QUEUED",expiresAt:now+TTL,updatedAt:now,registered:0,existing:0,pdf:0,pdfPending:0,failed:0,failureCodes:{}};
 const id=key(lease.tenant),ts=new Date(now).toISOString(),g=officeFenceCondition(lease,lease.tenant,now);
 const x=await db.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE 1=1"+g.sql+" ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at WHERE scope=excluded.scope AND main_company_slug=excluded.main_company_slug AND json_extract(data,'$.queryId')<>json_extract(excluded.data,'$.queryId') AND json_extract(data,'$.claim.id') IS NULL AND (json_extract(data,'$.state') NOT IN ('QUEUED','RUNNING') OR json_extract(data,'$.expiresAt')<=?)").bind(id,SCOPE,lease.tenant,id,JSON.stringify(j),ts,ts,...g.args,now).run();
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
function fail(j:Job,code:string){
 const safe=/^[A-Z][A-Z0-9_]{1,79}$/.test(code)?code:"INTAKE_DOCUMENT_REVIEW";
 j.failed++;j.failureCodes[safe]=(j.failureCodes[safe]||0)+1;j.error=safe;
 // All XML review subtypes retain the old consecutive-failure safety threshold.
 const group=safe.startsWith("INTAKE_XML_")?"INTAKE_XML_REVIEW":safe;
 const priorGroup=j.lastFailure?.code.startsWith("INTAKE_XML_")?"INTAKE_XML_REVIEW":j.lastFailure?.code;
 j.lastFailure={code:safe,count:priorGroup===group?(j.lastFailure?.count??0)+1:1};
 if(j.canary||["INTAKE_RESULT_UNCERTAIN","INTAKE_ERP_WRITE_FAILED","INTAKE_PARTIAL_REVIEW","INTAKE_DOCUMENT_REVIEW"].includes(safe)||j.lastFailure.count>=3)j.haltReason=safe;
}
function advance(j:Job){if(j.canary&&j.pdfPending>0)j.haltReason="INTAKE_CANARY_PDF_PENDING";j.cursor++;delete j.claim;j.state=j.haltReason?"REVIEW_REQUIRED":j.cursor>=j.entries.length?(j.failed||j.pdfPending?"REVIEW_REQUIRED":"COMPLETE"):"RUNNING"}
export async function officeIntakeTick(db:DB,lease:OfficeFence,now=Date.now()){
 const s=await stored(db,lease.tenant);if(!s)return {busy:false,task:null};const j=s.job;
 if(j.claim){if(now-j.claim.at>CLAIM_TTL){fail(j,"INTAKE_RESULT_UNCERTAIN");advance(j);await save(db,lease,s,now)}return {busy:true,task:null}}
 if(!active(j,now))return {busy:false,task:null};
 const entry=j.entries[j.cursor];if(!entry)return {busy:false,task:null};
 try{await assertOfficeStartBoundary(db,lease.tenant,j.from);const tax=await officeReadCompanyTax(db,lease.tenant,j.taxHash);
 if(j.state==="QUEUED"){j.state="RUNNING";if(!await save(db,lease,s,now))return {busy:true,task:null}}
 return {busy:true,task:{jobId:j.id,...entry,from:j.from,to:j.to,taxCode:tax,fence:lease.fence}};
 }catch(e){j.state="REVIEW_REQUIRED";j.error=(e as Error).message==="DATE_BEFORE_SYSTEM_START"?"DATE_BEFORE_SYSTEM_START":"COMPANY_IDENTITY_CHANGED";await save(db,lease,s,now);return {busy:true,task:null}}
}
export async function acceptOfficeIntakeDocument(db:DB,lease:OfficeFence,form:FormData,ingest:Ingest,now=Date.now()){
 const s=await stored(db,lease.tenant);if(!s||!active(s.job,now)||s.job.claim)throw Error("INTAKE_CLAIM_UNAVAILABLE");
 const j=s.job,entry=j.entries[j.cursor];await assertOfficeStartBoundary(db,lease.tenant,j.from);
 if(!entry||form.get("jobId")!==j.id||form.get("source")!==entry.source||form.get("ettn")!==entry.ettn||form.get("fence")!==lease.fence)throw Error("INTAKE_TASK_MISMATCH");
 const tax=await officeReadCompanyTax(db,lease.tenant,j.taxHash);
 let xml:ArrayBuffer,identity:Identity,pdf:ArrayBuffer|null=null,pdfInputIssue:OfficePdfPendingCode="INTAKE_PDF_MISSING";
 try{const x=form.get("xml"),p=form.get("pdf");if(form.get("result")==="FAILED")throw Error(String(form.get("errorCode")||"DOCUMENT_READ_FAILED"));if(form.get("result")!=="OK"||!(x instanceof File)||x.size>OFFICE_ARCHIVE_MAX_BYTES)throw Error("UBL_FILE_REQUIRED");
 xml=await x.arrayBuffer();identity=validateOfficeArchiveXml(xml,entry,tax,j.from,j.to);
 // Optional PDF cannot suppress an independently valid XML. An invalid or
 // missing PDF remains visibly pending and is never attached to the document.
 if(p instanceof File&&p.size){if(x.size+p.size>OFFICE_ARCHIVE_MAX_BYTES)pdfInputIssue="INTAKE_PDF_INPUT_LIMIT";else{try{const bytes=await p.arrayBuffer();verifyIsnetDownloadedFile("pdf",bytes,p.type||"application/pdf");pdf=bytes}catch{pdfInputIssue="INTAKE_PDF_FORMAT_REVIEW"}}}
 }catch(e){fail(j,(e as Error).message);advance(j);if(!await save(db,lease,s,now))throw Error("INTAKE_CLAIM_UNAVAILABLE");return view(j,now)}
 j.claim={id:crypto.randomUUID(),at:now};if(!await save(db,lease,s,now))throw Error("INTAKE_CLAIM_UNAVAILABLE");
 const raw=JSON.stringify(j);
 try{const result=await ingest({entry,identity,xml,pdf});if(result.existing)j.existing++;else j.registered++;if(result.pdf)j.pdf++;else{j.pdfPending++;const code=officePdfPendingCode(result.pdfReviewCode==="INTAKE_PDF_MISSING"||!result.pdfReviewCode?(pdf?result.pdfReviewCode:pdfInputIssue):result.pdfReviewCode);const counts=j.pdfPendingCodes??(j.pdfPendingCodes={});counts[code]=(counts[code]||0)+1;}delete j.lastFailure}
 catch(e){const code=String((e as {code?:string})?.code||(e as Error).message||"INTAKE_DOCUMENT_REVIEW");fail(j,code)}
 advance(j);
 if(!await save(db,lease,{raw,job:j},Date.now()))throw Error("INTAKE_RESULT_UNCERTAIN");
 return view(j);
}
