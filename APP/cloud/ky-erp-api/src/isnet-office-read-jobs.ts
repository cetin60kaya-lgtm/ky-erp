import {isOfficeXmlReviewCode} from "./isnet-intake-xml-diagnostic.ts";
// Scope-keyed read manifests in the existing json_store; the office leader executes one physical request at a time.
// Agent outcomes are device reports, never an official-send approval.
import {officeFenceCondition,type OfficeFence} from "./isnet-office-coordinator.ts";
import {NO_ACTIVE_RECOVERY_SQL,noActiveRecoveryArgs} from "./isnet-recovery-intent.ts";
import {originalPresentSql} from "./e-belge-document-integrity.ts";
const SCOPE="ISNET_OFFICE_READ_V1", PAGE=20, MAX=5000, TTL=30*60*1000;
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const READ_SOURCES=["INVOICE_IN","INVOICE_OUT","ARCHIVE_OUT","DISPATCH_IN","DISPATCH_OUT"] as const;
export type Source=typeof READ_SOURCES[number];
type DB=Cloudflare.Env["DB"];
type ReadDiagnostic={phase?:string;httpStatus?:number;providerResult?:string;providerCode?:string};
type ReadRetry={source:Source|"COMPANY";page:number;attempts:number;nextAt:number;code:string;diagnostic?:ReadDiagnostic};
type Counts={source:Source;total:number|null;seen:string[];missingIds?:string[];conflictIds?:string[];repairPdfIds?:string[];matched:number;withXml:number;withPdf:number;posted:number;complete:boolean;error?:string;diagnostic?:ReadDiagnostic;retryExhausted?:boolean};
type Job={id:string;from:string;to:string;expiresAt:number;state:"QUEUED"|"RUNNING"|"COMPLETE"|"REVIEW_REQUIRED";taxHash:string;companyVerified:boolean;index:number;page:number;counts:Counts[];updatedAt:number;error?:string;autoArchive?:boolean;directIntake?:boolean;autoArchiveState?:"WAITING"|"QUEUED"|"NOTHING"|"REVIEW";autoArchiveError?:string;autoArchiveNextAt?:number;retry?:ReadRetry;inflight?:{id:string;source:Source|"COMPANY";page:number};resumedAt?:number;resumeRequiresFreshManifest?:boolean;scheduledSlot?:number;intakeCanary?:boolean;strictOriginalPair?:true;approvedEntries?:{source:Source;ettn:string}[];manualApprovedAt?:number};
type Task={jobId:string;source:Source|"COMPANY";page:number;from:string;to:string;taxCode:string;fence:string;attemptId:string};
type ReadScope={from:string;to:string;sources:readonly Source[]};
type ReadSelection={jobId?:string;scope?:ReadScope;purpose?:"active"|"handoff"|"scheduled"|"manual";now?:number};
const key=(tenant:string,range:{from:string;to:string},sources:readonly Source[])=>[SCOPE,encodeURIComponent(tenant),range.from,range.to,[...sources].sort().join(",")].join(":");
function validatedSources(raw:unknown):Source[]{
 if(!Array.isArray(raw)||!raw.length||raw.length>READ_SOURCES.length||new Set(raw).size!==raw.length||raw.some(s=>!READ_SOURCES.includes(s)))throw Error("SOURCE_INVALID");
 return raw as Source[];
}
export function officeReadSelection(raw:{jobId?:string;from?:string;to?:string;sources?:string}):ReadSelection{
 if(raw.jobId!==undefined){if(!UUID.test(raw.jobId)||raw.from!==undefined||raw.to!==undefined||raw.sources!==undefined)throw Error("READ_SELECTION_INVALID");return{jobId:raw.jobId}}
 if(raw.from===undefined&&raw.to===undefined&&raw.sources===undefined)return{};
 const range=validateOfficeReadRange(raw.from,raw.to);
 return{scope:{...range,sources:validatedSources(raw.sources?.split(","))}};
}
const date=(v:unknown)=>{if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v))throw Error("DATE_INVALID");const n=Date.parse(v+"T00:00:00Z");if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,10)!==v)throw Error("DATE_INVALID");return n};
export function validateOfficeReadRange(from:unknown,to:unknown){const n=date(to)-date(from);if(n<0||n>30*86400000)throw Error("DATE_RANGE_MAX_31_DAYS");return{from:from as string,to:to as string}}
const sha=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),n=>n.toString(16).padStart(2,"0")).join("");
async function taxOf(db:DB,tenant:string){const r=await db.prepare("SELECT tax_number FROM main_companies WHERE slug=? AND is_active=1 LIMIT 2").bind(tenant).all<{tax_number:string}>();if(r.results.length!==1||!/^\d{10,11}$/.test(r.results[0]!.tax_number||""))throw Error("COMPANY_TAX_REQUIRED");return r.results[0]!.tax_number}
async function current(db:DB,tenant:string,selection:ReadSelection={}){
 // Legacy tenant rows remain readable and finish under their original ID.
 // All new rows use the complete immutable query scope.
 let filter="scope=? AND main_company_slug=?",args:unknown[]=[SCOPE,tenant];
 let order="CAST(json_extract(data,'$.updatedAt') AS INTEGER) DESC, updated_at DESC, rowid DESC";
 if(selection.jobId){filter+=" AND json_extract(data,'$.id')=?";args.push(selection.jobId)}
 if(selection.scope){
  const {from,to,sources}=selection.scope;
  filter+=" AND json_extract(data,'$.from')=? AND json_extract(data,'$.to')=? AND json_array_length(data,'$.counts')=? AND NOT EXISTS(SELECT 1 FROM json_each(data,'$.counts') c WHERE json_extract(c.value,'$.source') NOT IN ("+sources.map(()=>"?").join(",")+"))";
  args.push(from,to,sources.length,...sources);
 }
 if(selection.purpose==="active"){
  filter+=" AND json_extract(data,'$.state') IN ('QUEUED','RUNNING') AND json_extract(data,'$.expiresAt')>?";
  args.push(selection.now??Date.now());
  order="CASE WHEN json_extract(data,'$.state')='RUNNING' THEN 0 ELSE 1 END, created_at ASC, rowid ASC";
 }else if(selection.purpose==="handoff"){
  filter+=" AND json_extract(data,'$.state')='COMPLETE' AND json_extract(data,'$.companyVerified')=1 AND json_extract(data,'$.autoArchive')=1 AND json_extract(data,'$.autoArchiveState')='WAITING' AND COALESCE(json_extract(data,'$.autoArchiveNextAt'),0)<=?";
  args.push(selection.now??Date.now());order="CAST(json_extract(data,'$.updatedAt') AS INTEGER) ASC, rowid ASC";
 }else if(selection.purpose==="manual"){
  filter+=" AND json_type(data,'$.manualApprovedAt')='integer'";order="CAST(json_extract(data,'$.manualApprovedAt') AS INTEGER) DESC,rowid DESC";
 }else if(selection.purpose==="scheduled"){
  filter+=" AND json_type(data,'$.scheduledSlot')='integer'";
 }
 const row=await db.prepare("SELECT id,data FROM json_store WHERE "+filter+" ORDER BY "+order+" LIMIT 1").bind(...args).first<{id:string;data:string}>();
 return row?{id:row.id,raw:row.data,job:JSON.parse(row.data) as Job}:null;
}
const active=(job:Job,now:number)=>["QUEUED","RUNNING"].includes(job.state)&&job.expiresAt>now;
export function publicOfficeReadJob(job:Job|null,now=Date.now()){if(!job)return null;const handoffExpired=job.state==="COMPLETE"&&job.autoArchiveState==="WAITING"&&(now-job.updatedAt>TTL||now<job.updatedAt);return {id:job.id,from:job.from,to:job.to,companyVerified:job.companyVerified,state:["QUEUED","RUNNING"].includes(job.state)&&job.expiresAt<=now?"EXPIRED":job.state,updatedAt:job.updatedAt,error:job.error||null,autoArchive:job.autoArchive===true,directIntake:job.directIntake===true,intakeCanary:job.intakeCanary===true,autoArchiveState:handoffExpired?"REVIEW":job.autoArchiveState||null,manualApprovedAt:job.manualApprovedAt??null,approvedCount:job.approvedEntries?.length??null,autoArchiveError:handoffExpired?"READ_MANIFEST_REQUIRED":job.autoArchiveError||null,retry:job.retry||null,resumedAt:job.resumedAt||null,resumeRequiresFreshManifest:job.resumeRequiresFreshManifest===true,counts:job.counts.map(({seen,missingIds:_missingIds,conflictIds,repairPdfIds,...c})=>({...c,read:seen.length,missing:seen.length-c.matched-(conflictIds?.length??0),conflicts:conflictIds?.length??0,missingXml:c.matched-c.withXml,missingPdf:c.matched-c.withPdf,unposted:c.matched-c.posted,repairPdf:repairPdfIds?.length??0}))}}
export async function getOfficeReadJob(db:DB,tenant:string,now=Date.now(),selection:ReadSelection={}){return publicOfficeReadJob((await current(db,tenant,selection))?.job||null,now)}
export async function getOfficeManualApproval(db:DB,tenant:string,now=Date.now(),jobId?:string){
 if(jobId!==undefined&&!UUID.test(jobId))throw Error("READ_SELECTION_INVALID");
 if(jobId){const row=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(SCOPE+":MANUAL:"+encodeURIComponent(tenant)+":"+jobId,SCOPE,tenant).first<{data:string}>();if(row){const j=JSON.parse(row.data) as Job;return j.id===jobId?publicOfficeReadJob(j,now):null}}
 return getOfficeReadJob(db,tenant,now,jobId?{jobId}:{purpose:"manual"});
}
// Only an expired, untouched, complete manifest can be definitively closed.
export async function officeApprovalDidNotStart(db:DB,tenant:string,jobId:string,now=Date.now()){
 const found=await current(db,tenant,{jobId});
 const job=found?.job;
 if(!found||!job||job.id!==jobId||job.state!=="COMPLETE"||!job.companyVerified||
    job.manualApprovedAt!=null||job.autoArchive||job.autoArchiveState||job.resumeRequiresFreshManifest||
    now-job.updatedAt<=TTL||!job.counts.length||job.counts.some(c=>!c.complete||c.error||c.total!==c.seen.length))return false;
 const evidence=await db.prepare(`SELECT 1 AS found FROM json_store j
 WHERE j.id=? AND j.scope=? AND j.main_company_slug=? AND j.data=?
 AND NOT EXISTS(SELECT 1 FROM json_store x WHERE x.main_company_slug=?
 AND ((x.scope=? AND x.id=?) OR (x.scope IN ('ISNET_OFFICE_INTAKE_V1','ISNET_OFFICE_INTAKE_RECEIPT_V1','ISNET_OFFICE_ARCHIVE_V1')
 AND json_extract(x.data,'$.queryId')=?)))`)
 .bind(found.id,SCOPE,tenant,found.raw,tenant,SCOPE,SCOPE+":MANUAL:"+encodeURIComponent(tenant)+":"+jobId,jobId).first();
 return Boolean(evidence);
}
export async function getOfficeActiveReadJob(db:DB,tenant:string,now=Date.now()){return getOfficeReadJob(db,tenant,now,{purpose:"active",now})}
export async function queueOfficeReadJob(db:DB,tenant:string,input:{from:unknown;to:unknown;sources?:unknown;autoArchive?:boolean;directIntake?:boolean;scheduledSlot?:number;intakeCanary?:boolean;canaryScope?:unknown},now=Date.now()){
 const range=validateOfficeReadRange(input.from,input.to),sources=validatedSources(input.sources??READ_SOURCES);
 await assertOfficeStartBoundary(db,tenant,range.from);
 if(input.intakeCanary===true){
  if(input.autoArchive!==true||input.directIntake!==true||sources.length!==1||!["INVOICE_IN","DISPATCH_IN"].includes(sources[0]))throw Error("INTAKE_CANARY_INVALID");
  const scope=input.canaryScope as {from?:unknown;to?:unknown;source?:unknown}|null|undefined;
  if(!scope||typeof scope!=="object"||scope.from!==range.from||scope.to!==range.to||scope.source!==sources[0])throw Error("INTAKE_CANARY_SCOPE_MISMATCH");
 }else if(input.canaryScope!==undefined)throw Error("INTAKE_CANARY_SCOPE_MISMATCH");
 const taxHash=await sha(await taxOf(db,tenant)),id=key(tenant,range,sources),ts=new Date(now).toISOString();
 const job:Job={id:crypto.randomUUID(),...range,expiresAt:now+TTL,state:"QUEUED",taxHash,companyVerified:false,index:0,page:1,updatedAt:now,...(Number.isInteger(input.scheduledSlot)?{scheduledSlot:input.scheduledSlot}:{}),...(input.intakeCanary===true?{intakeCanary:true}:{}),...(input.autoArchive===true?{autoArchive:true,directIntake:input.directIntake===true,autoArchiveState:"WAITING" as const}:{}),counts:sources.map(source=>({source,total:null,seen:[],missingIds:[],repairPdfIds:[],matched:0,withXml:0,withPdf:0,posted:0,complete:false}))};
 // The scope lock covers every source in a multi-source manifest. Distinct
 // directions/types or periods may queue independently; an overlapping exact
 // source-period cannot replace an active query or an unconsumed handoff.
 const unlocked="NOT EXISTS(SELECT 1 FROM json_store r WHERE r.scope=? AND r.main_company_slug=? AND json_extract(r.data,'$.from')=? AND json_extract(r.data,'$.to')=? AND EXISTS(SELECT 1 FROM json_each(r.data,'$.counts') c WHERE json_extract(c.value,'$.source') IN ("+sources.map(()=>"?").join(",")+")) AND ((json_extract(r.data,'$.state') IN ('QUEUED','RUNNING') AND json_extract(r.data,'$.expiresAt')>?) OR (json_extract(r.data,'$.state')='COMPLETE' AND json_extract(r.data,'$.autoArchiveState')='WAITING' AND CAST(json_extract(r.data,'$.updatedAt') AS INTEGER) BETWEEN ? AND ?)))";
 const result=await db.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE "+NO_ACTIVE_RECOVERY_SQL+" AND "+unlocked+" ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at,created_at=excluded.created_at WHERE scope=excluded.scope AND main_company_slug=excluded.main_company_slug").bind(id,SCOPE,tenant,id,JSON.stringify(job),ts,ts,...noActiveRecoveryArgs(tenant,now),SCOPE,tenant,range.from,range.to,...sources,now,now-TTL,now).run();
 if(Number(result.meta.changes)!==1)throw Error("READ_JOB_ALREADY_RUNNING");return publicOfficeReadJob(job,now);
}
const expected=(job:Job)=>job.companyVerified?job.counts[job.index]?.source:"COMPANY";
const cleanError=(v:unknown)=>typeof v==="string"&&/^(?:PROVIDER|SOAP|WSDL|PAGING|XML|DATE|COMPANY|DOCUMENT|NETWORK|SIZE|SOURCE|IDENTITY|RESPONSE)_[A-Z0-9_]{1,60}$/.test(v)?v:"PROVIDER_READ_FAILED";
const MAX_PAGE_RETRIES=3;
export function retryableOfficeReadError(code:unknown){
 return ["PROVIDER_READ_FAILED","PROVIDER_RESULT_REJECTED","NETWORK_HTTP_ERROR","NETWORK_TIMEOUT","NETWORK_HTTP_5XX","NETWORK_RATE_LIMIT","NETWORK_UNAVAILABLE","SOAP_SERVER_FAULT"].includes(String(code||""));
}
function safeDiagnostic(value:unknown):ReadDiagnostic|undefined{
 if(!value||typeof value!=="object")return undefined;
 const v=value as Record<string,unknown>,out:ReadDiagnostic={};
 if(["WSDL","SOAP_HTTP","SOAP_ENVELOPE","SOAP_RESULT","PAGING","IDENTITY","READ"].includes(String(v.phase)))out.phase=String(v.phase);
 const http=Number(v.httpStatus);if(Number.isInteger(http)&&http>=100&&http<=599)out.httpStatus=http;
 if(["FAILURE","ERROR","FAILED","NON_SUCCESS","SERVER_FAULT","CLIENT_FAULT"].includes(String(v.providerResult)))out.providerResult=String(v.providerResult);
 if(typeof v.providerCode==="string"&&/^\d{1,6}$/.test(v.providerCode))out.providerCode=v.providerCode;
 return Object.keys(out).length?out:undefined;
}
type Report={jobId:string;source:Source|"COMPANY";page:number;fence:string;attemptId?:string;ok:boolean;error?:string;diagnostic?:ReadDiagnostic;companyVerified?:boolean;total?:number;ids?:string[]};
const logRead=(j:Job,phase:string,source:Source|"COMPANY",page:number,extra:Record<string,unknown>={})=>console.info(JSON.stringify({event:"ISNET_READ_PAGE",jobId:j.id,phase,source,page,...extra}));
const skipCompleted=(j:Job)=>{while(j.index<j.counts.length&&j.counts[j.index]?.complete)j.index++};

export function validateOfficeReport(raw:unknown,job:Job,lease:OfficeFence):Report|null{
 if(!raw||typeof raw!=="object")return null;const r=raw as Report;
 if(r.jobId!==job.id||r.source!==expected(job)||r.page!==job.page||r.fence!==lease.fence||typeof r.ok!=="boolean")return null;
 if(r.attemptId!==undefined&&r.attemptId!==job.inflight?.id)return null;
 if(!r.ok)return {...r,error:cleanError(r.error),diagnostic:safeDiagnostic(r.diagnostic)};
 if(r.source==="COMPANY"){if(r.companyVerified!==true)throw Error("COMPANY_IDENTITY_UNVERIFIED");return r}
 if(typeof r.total!=="number"||!Number.isSafeInteger(r.total)||r.total<0||r.total>MAX||!Array.isArray(r.ids)||r.ids.length>PAGE||r.ids.some(id=>typeof id!=="string"||!UUID.test(id)))throw Error("PAGING_INVALID");
 const ids=r.ids.map(id=>id.toLowerCase()),c=job.counts[job.index]!;
 if((c.total!==null&&r.total!==c.total)||new Set(ids).size!==ids.length||ids.some(id=>c.seen.includes(id))||ids.length!==Math.min(PAGE,Math.max(0,r.total-(r.page-1)*PAGE)))throw Error("PAGING_INCONSISTENT");
 return {...r,ids};
}
async function matchedPage(db:DB,tenant:string,source:Source,ids:string[]){
 if(!ids.length)return{matched:0,withXml:0,withPdf:0,posted:0,matchedIds:[] as string[],conflictIds:[] as string[],repairPdfIds:[] as string[]};
 const direction=source.endsWith("_IN")?"INCOMING":"OUTGOING",kind=source.startsWith("DISPATCH")?"IRSALIYE":source==="ARCHIVE_OUT"?"ARSIV":"FATURA";
 const placeholders=ids.map(()=>"?").join(",");
 const allRows=(await db.prepare("SELECT LOWER(uuid) uuid,COUNT(*) n,SUM(CASE WHEN direction=? AND document_type LIKE ? AND (?<>'FATURA' OR document_type NOT LIKE '%ARSIV%') THEN 1 ELSE 0 END) identity_count,MAX(CASE WHEN COALESCE(xml_file_asset_id,'')<>'' THEN 1 ELSE 0 END) xml,MAX(CASE WHEN COALESCE(pdf_file_asset_id,'')<>'' THEN 1 ELSE 0 END) pdf,MAX(CASE WHEN COALESCE(posted_at,'')<>'' THEN 1 ELSE 0 END) posted FROM accounting_documents WHERE main_company_slug=? AND deleted_at IS NULL AND LOWER(uuid) IN ("+placeholders+") GROUP BY LOWER(uuid)").bind(direction,"%"+kind+"%",kind,tenant,...ids).all<{uuid:string;n:number;identity_count:number;xml:number;pdf:number;posted:number}>()).results;
 const rows=allRows.filter(x=>x.n===1&&x.identity_count===1);
 const conflictIds=allRows.filter(x=>x.n!==1||x.identity_count!==1).map(x=>x.uuid);
 return {matchedIds:rows.map(x=>x.uuid),conflictIds,repairPdfIds:rows.filter(x=>x.xml===1&&x.pdf===0).map(x=>x.uuid),matched:rows.length,withXml:rows.filter(x=>x.xml).length,withPdf:rows.filter(x=>x.pdf).length,posted:rows.filter(x=>x.posted).length};
}
/** All writes are conditional on the same current job row and live leader fence.
 * A lost response repeats a read, never a financial write. Standby cannot settle.
 */
export async function officeReadTick(db:DB,lease:OfficeFence,report:unknown,now=Date.now()):Promise<Task|null>{
 const tenant=lease.tenant,stored=await current(db,tenant,{purpose:"active",now});if(!stored||!active(stored.job,now))return null;
 const job=stored.job,guard=officeFenceCondition(lease,tenant,now);let tax:string|null=null;
 try{tax=await taxOf(db,tenant)}catch(e){if(!(e instanceof Error)||e.message!=="COMPANY_TAX_REQUIRED")throw e}
 let validatedPage:{source:Source|"COMPANY";page:number;total:number;received:number;read:number}|undefined;
 const config=await getOfficeAutomation(db,tenant);
 if(config.startDate&&job.from<config.startDate){job.state="REVIEW_REQUIRED";job.error="DATE_BEFORE_SYSTEM_START";}
 else if(tax===null||await sha(tax)!==job.taxHash){job.state="REVIEW_REQUIRED";job.error=tax===null?"COMPANY_TAX_REQUIRED":"COMPANY_IDENTITY_CHANGED";}
 else {
  // Backoff is durable. A replayed failure cannot consume another retry while
  // the page is waiting. At dispatch, ignore the old report entirely.
  const waiting=!!job.retry&&job.retry.nextAt>0;
  if(waiting&&job.retry!.nextAt>now)return null;
  if(waiting){job.retry!.nextAt=0;delete job.inflight}
  let r:Report|null=null;
  if(!waiting)try{r=validateOfficeReport(report,job,lease)}catch(e){job.state="REVIEW_REQUIRED";job.error=cleanError((e as Error).message)}
  if(r){
   delete job.inflight;
   if(!r.ok){
    const code=r.error||"PROVIDER_READ_FAILED",previous=job.retry,attempts=previous?.source===r.source&&previous.page===r.page?previous.attempts+1:1;
    const retryable=retryableOfficeReadError(code)&&(!r.diagnostic?.httpStatus||r.diagnostic.httpStatus===429||r.diagnostic.httpStatus>=500||r.diagnostic.httpStatus===200);
    logRead(job,"PAGE_FAILED",r.source,r.page,{code,attempts,diagnostic:r.diagnostic||null,retryable});
    if(retryable&&attempts<=MAX_PAGE_RETRIES){
     job.retry={source:r.source,page:r.page,attempts,nextAt:now+Math.min(60000,10000*2**(attempts-1)),code,...(r.diagnostic?{diagnostic:r.diagnostic}:{})};
    }else{
     delete job.retry;
     if(r.source==="COMPANY"){job.state="REVIEW_REQUIRED";job.error=code;}
     else{const c=job.counts[job.index]!;c.error=code;c.diagnostic=r.diagnostic;c.retryExhausted=retryable;job.index++;job.page=1;skipCompleted(job);}
    }
   }
   else if(r.source==="COMPANY"){delete job.retry;job.companyVerified=true;job.state="RUNNING";skipCompleted(job);}
   else {
    const c=job.counts[job.index]!,ids=r.ids!;
    const m=await matchedPage(db,tenant,c.source,ids).catch(e=>{job.state="REVIEW_REQUIRED";job.error=cleanError((e as Error).message);return null});
    if(m){
     delete job.retry;delete c.error;delete c.diagnostic;delete c.retryExhausted;
     c.total=r.total!;c.seen.push(...ids);(c.missingIds??=[]).push(...ids.filter(id=>!m.matchedIds.includes(id)&&!m.conflictIds.includes(id)));(c.conflictIds??=[]).push(...m.conflictIds);(c.repairPdfIds??=[]).push(...m.repairPdfIds);
     c.matched+=m.matched;c.withXml+=m.withXml;c.withPdf+=m.withPdf;c.posted+=m.posted;
     validatedPage={source:r.source,page:r.page,total:r.total!,received:ids.length,read:c.seen.length};
     if(job.counts.reduce((n,x)=>n+x.seen.length,0)>MAX){job.state="REVIEW_REQUIRED";job.error="PAGING_JOB_LIMIT";}
     else if(c.seen.length===c.total){c.complete=true;job.index++;job.page=1;skipCompleted(job);}else job.page++;
    }
   }
  }
  if(job.index>=job.counts.length&&job.state!=="REVIEW_REQUIRED")job.state=job.counts.every(c=>c.complete)?"COMPLETE":"REVIEW_REQUIRED";
  if(job.state==="QUEUED")job.state="RUNNING";
 }
 const source=expected(job),sendTask=active(job,now)&&!!source&&!(job.retry&&job.retry.nextAt>now);
 if(sendTask&&(!job.inflight||job.inflight.source!==source||job.inflight.page!==job.page))job.inflight={id:crypto.randomUUID(),source:source!,page:job.page};
 job.updatedAt=now;
 const changed=await db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data=?"+guard.sql).bind(JSON.stringify(job),new Date(now).toISOString(),stored.id,SCOPE,tenant,stored.raw,...guard.args).run();
 if(Number(changed.meta.changes)!==1)return null;
 if(validatedPage)logRead(job,"PAGE_COMMITTED",validatedPage.source,validatedPage.page,{total:validatedPage.total,received:validatedPage.received,read:validatedPage.read});
 if(!sendTask||!source||!job.inflight||tax===null)return null;
 return{jobId:job.id,source,page:job.page,from:job.from,to:job.to,taxCode:tax,fence:lease.fence,attemptId:job.inflight.id};
}

// A legacy partial, recent read-only job may be recovered once. Re-read only
// the failed document types from their first supported page, since the live
// service does not expose a snapshot cursor. The completed four types and
// their manifest identities remain byte-for-byte intact.
export async function resumePartialOfficeRead(db:DB,lease:OfficeFence,now=Date.now()){
 const tenant=lease.tenant,stored=await current(db,tenant);if(!stored)return null;
 const j=stored.job;
 const {startDate}=await getOfficeAutomation(db,tenant);if(startDate&&j.from<startDate)return null;
 if(j.state!=="REVIEW_REQUIRED"||j.autoArchive===true||j.resumedAt||!j.companyVerified||j.error||now-j.updatedAt>2*60*60*1000||now<j.updatedAt)return null;
 const incomplete=j.counts.filter(c=>!c.complete);
 if(!incomplete.length||!j.counts.some(c=>c.complete)||incomplete.some(c=>!retryableOfficeReadError(c.error)||c.retryExhausted!==undefined))return null;
 if(await sha(await taxOf(db,tenant))!==j.taxHash)return null;
 j.resumeRequiresFreshManifest=now-j.updatedAt>TTL;
 j.counts=j.counts.map(c=>c.complete?c:{source:c.source,total:null,seen:[],missingIds:[],repairPdfIds:[],matched:0,withXml:0,withPdf:0,posted:0,complete:false});
 j.index=0;skipCompleted(j);j.page=1;j.companyVerified=false;j.state="QUEUED";j.updatedAt=now;j.expiresAt=now+TTL;j.resumedAt=now;j.autoArchive=false;delete j.autoArchiveState;delete j.autoArchiveError;delete j.autoArchiveNextAt;delete j.retry;delete j.inflight;
 const guard=officeFenceCondition(lease,tenant,now);
 const result=await db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data=? AND "+NO_ACTIVE_RECOVERY_SQL+guard.sql).bind(JSON.stringify(j),new Date(now).toISOString(),stored.id,SCOPE,tenant,stored.raw,...noActiveRecoveryArgs(tenant,now),...guard.args).run();
 if(Number(result.meta.changes)!==1)return null;
 logRead(j,"PARTIAL_READ_RESUMED",j.counts[j.index]!.source,1,{completedTypes:j.counts.filter(c=>c.complete).length});
 return publicOfficeReadJob(j,now);
}

export async function completedOfficeReadManifest(db:DB,tenant:string,jobId:string,now=Date.now()){
 const saved=await current(db,tenant,{jobId}),job=saved?.job;if(!job||job.id!==jobId||job.state!=="COMPLETE"||!job.companyVerified||job.resumeRequiresFreshManifest||now-job.updatedAt>30*60*1000||now<job.updatedAt)throw Error("READ_MANIFEST_REQUIRED");
 await assertOfficeStartBoundary(db,tenant,job.from);
 if(await sha(await taxOf(db,tenant))!==job.taxHash)throw Error("COMPANY_IDENTITY_CHANGED");
 if(job.counts.some(c=>!c.complete||c.error||c.total!==c.seen.length||!Array.isArray(c.missingIds)||c.missingIds.length!==c.seen.length-c.matched-(c.conflictIds?.length??0)||!Array.isArray(c.repairPdfIds)))throw Error("READ_MANIFEST_REQUIRED");
 const entries=job.counts.flatMap(c=>[...(c.missingIds||[]).map(ettn=>({source:c.source,ettn})),...(c.repairPdfIds||[]).map(ettn=>({source:c.source,ettn}))]);
 const chosen=job.approvedEntries??entries;
 if(!Array.isArray(chosen)||chosen.some(e=>!entries.some(x=>x.source===e.source&&x.ettn===e.ettn))||new Set(chosen.map(x=>x.ettn)).size!==chosen.length)throw Error("SOURCE_IDENTITY_CONFLICT");
 if(job.strictOriginalPair&&(!job.approvedEntries||chosen.length!==1))throw Error("READ_SELECTION_INVALID");
 return {from:job.from,to:job.to,taxHash:job.taxHash,entries:chosen,...(job.strictOriginalPair?{strictOriginalPair:true as const}:{})};
}
// A bounded, read-only view of the last verified manifest, never a provider scan.
// Provider pages contain ETTN only, so missing individual dates cannot be inferred.
export async function getOfficeReadDifference(db:DB,tenant:string,now=Date.now(),selection:ReadSelection={}){
 const j=(await current(db,tenant,selection))?.job;
 if(!j||j.state!=="COMPLETE"||!j.companyVerified||j.counts.some(c=>!c.complete||c.error||c.total!==c.seen.length)||await sha(await taxOf(db,tenant))!==j.taxHash)return null;
 const entries=j.counts.flatMap(c=>c.seen.map(ettn=>({source:c.source,ettn:ettn.toLowerCase()})));
 if(entries.length>MAX||entries.some(e=>!UUID.test(e.ettn)))throw Error("READ_MANIFEST_REQUIRED");
 const frequency=new Map<string,number>();for(const e of entries)frequency.set(e.ettn,(frequency.get(e.ettn)||0)+1);
 type Row={uuid:string;direction:string;document_type:string;issue_date:string;document_no:string;xml_file_asset_id:string|null;pdf_file_asset_id:string|null;xml:number;pdf:number};
 const map=new Map<string,Row[]>(),ids=[...frequency.keys()];
 for(let offset=0;offset<ids.length;offset+=80){const chunk=ids.slice(offset,offset+80);
 const rows=(await db.prepare("SELECT lower(trim(d.uuid)) uuid,d.direction,d.document_type,d.issue_date,d.document_no,d.xml_file_asset_id,d.pdf_file_asset_id,CASE WHEN "+originalPresentSql("XML")+" THEN 1 ELSE 0 END xml,CASE WHEN "+originalPresentSql("PDF")+" THEN 1 ELSE 0 END pdf FROM accounting_documents d WHERE d.main_company_slug=? AND d.deleted_at IS NULL AND (d.record_scope IS NULL OR d.record_scope='OFFICIAL') AND lower(trim(d.uuid)) IN ("+chunk.map(()=>"?").join(",")+")").bind(tenant,...chunk).all<Row>()).results;
 for(const row of rows){const list=map.get(row.uuid)||[];list.push(row);map.set(row.uuid,list)}
 }
 const {startDate}=await getOfficeAutomation(db,tenant);
 const intakeRow=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope=\'ISNET_OFFICE_INTAKE_V1\' AND main_company_slug=?").bind("ISNET_OFFICE_INTAKE_V1:"+tenant,tenant).first<{data:string}>();
 const previous=intakeRow?JSON.parse(intakeRow.data):null;
 const held=new Set<string>([...(Array.isArray(previous?.heldXmlReviews)?previous.heldXmlReviews:[]),...(Array.isArray(previous?.documentReviews)?previous.documentReviews:[])].filter((r:any)=>isOfficeXmlReviewCode(r?.code)&&UUID.test(r.ettn)).map((r:any)=>String(r.ettn).toLowerCase()));
 const manifestCandidates=new Set(j.counts.flatMap(c=>[...(c.missingIds||[]),...(c.repairPdfIds||[])].map(id=>c.source+":"+id)));
 const rows=entries.map(e=>{const candidates=map.get(e.ettn)||[],d=candidates.length===1?candidates[0]:null,direction=e.source.endsWith("_IN")?"INCOMING":"OUTGOING",kind=e.source.startsWith("DISPATCH")?"IRSALIYE":e.source==="ARCHIVE_OUT"?"ARSIV":"FATURA";
 const sameKind=d&&(kind==="FATURA"?d.document_type.includes("FATURA")&&!d.document_type.includes("ARSIV"):d.document_type.includes(kind));
 const conflict=(frequency.get(e.ettn)||0)!==1||candidates.length>1||!!d&&(!sameKind||d.direction!==direction||!d.issue_date||d.issue_date<j.from||d.issue_date>j.to||Boolean(startDate&&d.issue_date<startDate));
 const state=conflict?"CONFLICT":d?"MATCHED":"MISSING";
 const xml=d?(d.xml===1?"INDEXED":d.xml_file_asset_id?"REVIEW":"MISSING"):"UNKNOWN",pdf=d?(d.pdf===1?"INDEXED":d.pdf_file_asset_id?"REVIEW":"MISSING"):"UNKNOWN";
 const quarantined=held.has(e.ettn),candidate=!quarantined&&manifestCandidates.has(e.source+":"+e.ettn)&&(state==="MISSING"||state==="MATCHED"&&xml==="INDEXED"&&pdf==="MISSING");
 return {...e,direction,kind,state,erpDate:d?.issue_date||null,erpDocumentNo:d?.document_no||null,providerDate:null,xml,pdf,quarantined,candidate};
 });
 const allErp=(await db.prepare("SELECT lower(trim(d.uuid)) uuid,d.direction,d.document_type,d.issue_date,d.document_no,d.xml_file_asset_id,d.pdf_file_asset_id,CASE WHEN "+originalPresentSql("XML")+" THEN 1 ELSE 0 END xml,CASE WHEN "+originalPresentSql("PDF")+" THEN 1 ELSE 0 END pdf FROM accounting_documents d WHERE d.main_company_slug=? AND d.deleted_at IS NULL AND (d.record_scope IS NULL OR d.record_scope='OFFICIAL') AND d.issue_date>=? AND d.issue_date<=? AND d.direction IN ('INCOMING','OUTGOING') ORDER BY d.issue_date,d.id LIMIT 5001").bind(tenant,j.from,j.to).all<Row>()).results;
 if(allErp.length>5000)throw Error("READ_MANIFEST_REQUIRED");
 const selectedSources=new Set(j.counts.map(c=>c.source));
 const erpOnly=allErp.flatMap(d=>{
 if(d.uuid&&frequency.has(d.uuid))return [];
 const kind=d.document_type.includes("IRSALIYE")?"IRSALIYE":d.document_type.includes("ARSIV")?"ARSIV":d.document_type.includes("FATURA")?"FATURA":"";
 const source:Source|null=kind==="ARSIV"?(d.direction==="OUTGOING"?"ARCHIVE_OUT":null):kind==="IRSALIYE"?(d.direction==="INCOMING"?"DISPATCH_IN":"DISPATCH_OUT"):kind==="FATURA"?(d.direction==="INCOMING"?"INVOICE_IN":"INVOICE_OUT"):null;
 if(!source||!selectedSources.has(source))return [];
 return [{source,ettn:UUID.test(d.uuid||"")?d.uuid:null,direction:d.direction,kind,state:"ERP_ONLY",erpDate:d.issue_date,erpDocumentNo:d.document_no,providerDate:null,xml:d.xml===1?"INDEXED":d.xml_file_asset_id?"REVIEW":"MISSING",pdf:d.pdf===1?"INDEXED":d.pdf_file_asset_id?"REVIEW":"MISSING",candidate:false}];
 });
 const fingerprint=await sha(JSON.stringify({jobId:j.id,updatedAt:j.updatedAt,startDate,rows,erpOnly}));
 return {readOnly:true,jobId:j.id,from:j.from,to:j.to,companyVerified:true,manifestUpdatedAt:j.updatedAt,fresh:now>=j.updatedAt&&now-j.updatedAt<=TTL,providerIndividualDatesAvailable:false,originalBytesVerified:false,fingerprint,rows,erpOnly,counts:{erpOnly:erpOnly.length,matched:rows.filter(x=>x.state==="MATCHED").length,missing:rows.filter(x=>x.state==="MISSING").length,conflict:rows.filter(x=>x.state==="CONFLICT").length,candidates:rows.filter(x=>x.candidate).length,quarantined:rows.filter(x=>x.quarantined).length}};
}

// The existing read job is the only handoff. No new scan or write job until
// the reviewed report fingerprint and same completed manifest are confirmed.
export function selectOfficeIntakeCandidates(rows:readonly {source:Source;ettn:string;candidate:boolean}[],selection?:unknown){
 const startedAt=Date.now();
 const candidates=rows.filter(r=>r.candidate).map(r=>({source:r.source,ettn:r.ettn}));
 if(selection===undefined)return candidates;
 if(!selection||typeof selection!=="object"||Array.isArray(selection))throw Error("READ_SELECTION_INVALID");
 const s=selection as {source?:unknown;ettn?:unknown};
 if(typeof s.ettn!=="string"||!UUID.test(s.ettn)||!READ_SOURCES.includes(s.source as Source))throw Error("READ_SELECTION_INVALID");
 const chosen=candidates.filter(r=>r.source===s.source&&r.ettn===String(s.ettn).toLowerCase());
 if(chosen.length!==1)throw Error("READ_SELECTION_NOT_CANDIDATE");
 return chosen;
}
export async function authorizeOfficeReadIntake(db:DB,tenant:string,jobId:unknown,fingerprint:unknown,now=Date.now(),selection?:unknown){
 const startedAt=Date.now();
 if(typeof jobId!=="string"||!UUID.test(jobId))throw Error("READ_MANIFEST_REQUIRED");
 const saved=await current(db,tenant,{jobId}),j=saved?.job;
 if(!saved||!j||j.id!==jobId||j.state!=="COMPLETE"||j.autoArchive===true||j.resumeRequiresFreshManifest||now<j.updatedAt||now-j.updatedAt>TTL)throw Error("READ_MANIFEST_REQUIRED");
 await assertOfficeStartBoundary(db,tenant,j.from);
 if(j.counts.some(c=>!c.complete||c.error||c.total!==c.seen.length||!Array.isArray(c.missingIds)||c.missingIds.length!==c.seen.length-c.matched-(c.conflictIds?.length??0)||!Array.isArray(c.repairPdfIds)))throw Error("READ_MANIFEST_REQUIRED");
 const report=await getOfficeReadDifference(db,tenant,now,{jobId});
 if(!report||!report.fresh||report.jobId!==jobId||report.fingerprint!==fingerprint)throw Error("READ_DIFFERENCE_CHANGED");
 const chosen=selectOfficeIntakeCandidates(report.rows,selection);
 if(!chosen.length)throw Error("NO_MISSING_DOCUMENTS");
 if(chosen.length>500||new Set(chosen.map(r=>r.ettn)).size!==chosen.length)throw Error("READ_MANIFEST_REQUIRED");
 if(selection!==undefined){if(!report.rows.some(r=>r.source===chosen[0]?.source&&r.ettn===chosen[0]?.ettn&&r.state==="MISSING"))throw Error("READ_SELECTION_NOT_CANDIDATE");j.strictOriginalPair=true;}
 j.approvedEntries=chosen;j.manualApprovedAt=now;j.autoArchive=true;j.directIntake=true;j.autoArchiveState="WAITING";
 const idle="NOT EXISTS(SELECT 1 FROM json_store x WHERE x.main_company_slug=? AND x.scope IN ('ISNET_OFFICE_INTAKE_V1','ISNET_OFFICE_ARCHIVE_V1') AND (json_extract(x.data,'$.claim.id') IS NOT NULL OR "+(selection!==undefined?"(x.scope='ISNET_OFFICE_INTAKE_V1' AND json_extract(x.data,'$.state')='REVIEW_REQUIRED' AND json_extract(x.data,'$.haltReason')='INTAKE_PARTIAL_REVIEW' AND json_extract(x.data,'$.cursor')<json_array_length(json_extract(x.data,'$.entries'))) OR ":"")+"(json_extract(x.data,'$.state') IN ('QUEUED','RUNNING') AND json_extract(x.data,'$.expiresAt')>?)))";
 if(now+Math.max(0,Date.now()-startedAt)-j.updatedAt>TTL)throw Error("READ_MANIFEST_REQUIRED");
 const approvedKey=SCOPE+":MANUAL:"+encodeURIComponent(tenant)+":"+j.id;
 const x=await db.prepare("UPDATE json_store SET id=?,file_name=?,data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data=? AND unixepoch('subsec')*1000<=? AND "+idle+" AND "+NO_ACTIVE_RECOVERY_SQL).bind(approvedKey,approvedKey,JSON.stringify(j),new Date(now).toISOString(),saved.id,SCOPE,tenant,saved.raw,startedAt+TTL-(now-j.updatedAt),tenant,now,...noActiveRecoveryArgs(tenant,now)).run();
 if(Number(x.meta.changes)!==1)throw Error("READ_JOB_ALREADY_RUNNING");
 return publicOfficeReadJob(j,now);
}
export async function officeReadCompanyTax(db:DB,tenant:string,expectedHash:string){const tax=await taxOf(db,tenant);if(await sha(tax)!==expectedHash)throw Error("COMPANY_IDENTITY_CHANGED");return tax}

// Only a user-authorized read job may chain into an archive job. Persist the
// handoff with the same live leader fence, independently of browser polling.
export async function getOfficeAutoArchiveCandidate(db:DB,tenant:string,now=Date.now()){
 const s=await current(db,tenant,{purpose:"handoff",now});const j=s?.job;
 if(!j||j.state!=="COMPLETE"||!j.companyVerified||j.autoArchive!==true||j.autoArchiveState!=="WAITING"||(j.autoArchiveNextAt||0)>now)return null;
 return {id:j.id,directIntake:j.directIntake===true,intakeCanary:j.intakeCanary===true,expired:now-j.updatedAt>TTL||now<j.updatedAt};
}
export async function settleOfficeAutoArchive(db:DB,lease:OfficeFence,id:string,state:"WAITING"|"QUEUED"|"NOTHING"|"REVIEW",code="",now=Date.now()){
 const s=await current(db,lease.tenant,{jobId:id});if(!s||s.job.id!==id||s.job.autoArchiveState!=="WAITING")return false;
 const j=s.job;j.autoArchiveState=state;j.autoArchiveError=code||undefined;j.autoArchiveNextAt=state==="WAITING"?now+60000:undefined;
 // Keep original completion timestamp: retries must never extend the manifest TTL.
 const guard=officeFenceCondition(lease,lease.tenant,now);
 const x=await db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data=?"+guard.sql).bind(JSON.stringify(j),new Date(now).toISOString(),s.id,SCOPE,lease.tenant,s.raw,...guard.args).run();return Number(x.meta.changes)===1;
}

const AUTO_SCOPE="ISNET_OFFICE_AUTOMATION_V1";
// Direct intake uses one source per job, so a failed outgoing service cannot invalidate a completed incoming manifest.
const DIRECT_ROTATION=["INVOICE_IN","DISPATCH_IN","INVOICE_OUT","DISPATCH_OUT","ARCHIVE_OUT"] as const;
// Four minutes is a minimum gap between jobs, not a per-source SLA.
const DIRECT_JOB_GAP_MINUTES=4;
export function officeDirectSourceCadence(){
 return Object.fromEntries(READ_SOURCES.map(source=>{
  const slots=DIRECT_ROTATION.flatMap((s,i)=>s===source?[i]:[]);
  const maxGap=Math.max(...slots.map((slot,i)=>((slots[(i+1)%slots.length]! - slot + DIRECT_ROTATION.length)%DIRECT_ROTATION.length||DIRECT_ROTATION.length)*DIRECT_JOB_GAP_MINUTES));
  return [source,maxGap];
 })) as Record<Source,number>;
}
export const OFFICE_AUTOMATION_POLICY={intervalMinutes:20,weekdaysOnly:true,lookbackDays:14,timeZone:"Europe/Istanbul",directIntervalMinutes:DIRECT_JOB_GAP_MINUTES,directWeekdaysOnly:false,directSources:DIRECT_ROTATION,directIdealMaxSourceGapMinutes:officeDirectSourceCadence(),directTimingBasis:"MINIMUM_GAP_AFTER_JOB_UPDATE",incomingTargetMinutes:4,providerCapacityVerified:false} as const;
export function nextOfficeDirectSlot(previous:unknown){return typeof previous==="number"&&Number.isInteger(previous)&&previous>=0&&previous<DIRECT_ROTATION.length?(previous+1)%DIRECT_ROTATION.length:0;}
const AUTO_INTERVAL=OFFICE_AUTOMATION_POLICY.intervalMinutes*60*1000;
export function officeAutomationWeekday(now:number){
 const day=new Intl.DateTimeFormat("en-US",{timeZone:OFFICE_AUTOMATION_POLICY.timeZone,weekday:"short"}).format(new Date(now));
 return !["Sat","Sun"].includes(day);
}
type Automation={enabled:boolean;autoArchive:boolean;startDate?:string};
export async function assertOfficeStartBoundary(db:DB,tenant:string,from:string){const {startDate}=await getOfficeAutomation(db,tenant);if(startDate&&from<startDate)throw Error("DATE_BEFORE_SYSTEM_START");}
export function canResumeNewPeriod(config:Automation,prior:{from?:string;state?:string;registered?:number;existing?:number;failed?:number;total?:number;claimPending?:boolean;autoPaused?:boolean;error?:string|null}|null){return Boolean(config.startDate&&prior?.from&&prior.from<config.startDate&&prior.state==="REVIEW_REQUIRED"&&prior.autoPaused===true&&prior.claimPending===false&&prior.registered===0&&prior.existing===0&&prior.failed===prior.total&&Number(prior.failed)>0&&["WSDL_FIELD_ORDER_CHANGED","INTAKE_XML_REVIEW"].includes(prior.error||""));}
export async function getOfficeAutomation(db:DB,tenant:string):Promise<Automation>{
 const row=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(AUTO_SCOPE+":"+tenant,AUTO_SCOPE,tenant).first<{data:string}>();
 if(!row)return {enabled:false,autoArchive:false};
 const v=JSON.parse(row.data);if(v.startDate!==undefined)date(v.startDate);return {enabled:v.enabled===true,autoArchive:v.enabled===true&&v.autoArchive===true,...(v.startDate?{startDate:v.startDate}:{})};
}
export async function saveOfficeAutomation(db:DB,tenant:string,input:Automation,now=Date.now()){
 if(typeof input.enabled!=="boolean"||typeof input.autoArchive!=="boolean"||(!input.enabled&&input.autoArchive))throw Error("AUTOMATION_INVALID");
 const previous=await getOfficeAutomation(db,tenant),startDate=input.startDate===undefined?previous.startDate:input.startDate;
 if(startDate!==undefined){date(startDate);if(startDate>officeAutomationRange(now).to)throw Error("DATE_INVALID");}
 const changedBoundary=startDate!==previous.startDate;
 const id=AUTO_SCOPE+":"+tenant,stamp=new Date(now).toISOString(),next={enabled:input.enabled,autoArchive:input.autoArchive,...(startDate?{startDate}:{})};
 // Changing the cutoff never interrupts a claimed write, active read, or recovery.
 const idle="NOT EXISTS(SELECT 1 FROM json_store j WHERE j.main_company_slug=? AND j.scope IN ('ISNET_OFFICE_READ_V1','ISNET_OFFICE_INTAKE_V1','ISNET_OFFICE_ARCHIVE_V1') AND (json_extract(j.data,'$.claim.id') IS NOT NULL OR (json_extract(j.data,'$.state') IN ('QUEUED','RUNNING') AND json_extract(j.data,'$.expiresAt')>?) OR (json_extract(j.data,'$.recovery.state') IN ('QUEUED','RUNNING') AND json_extract(j.data,'$.recovery.expiresAt')>?)))";
 const result=await db.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE "+(changedBoundary?idle:"1=1")+" ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at WHERE scope=excluded.scope AND main_company_slug=excluded.main_company_slug AND COALESCE(json_extract(data,'$.startDate'),'')=?").bind(id,AUTO_SCOPE,tenant,id,JSON.stringify(next),stamp,stamp,...(changedBoundary?[tenant,now,now]:[]),previous.startDate||"").run();
 if(Number(result.meta.changes)!==1)throw Error("AUTOMATION_START_BUSY");
 return await getOfficeAutomation(db,tenant);
}
export function officeAutomationRange(now:number,startDate?:string){
 const day=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(now));
 const rolling=new Date(Date.parse(day+"T00:00:00Z")-(startDate?30:OFFICE_AUTOMATION_POLICY.lookbackDays-1)*86400000).toISOString().slice(0,10);
 if(startDate){date(startDate);if(startDate>day)throw Error("DATE_INVALID");}
 return {from:startDate&&startDate>rolling?startDate:rolling,to:day};
}
// Called only by the existing authorized leader heartbeat. A manual or scheduled
// live job and its archive handoff cannot be overwritten. No send or ledger write.
export async function maybeQueueOfficeScheduledRead(db:DB,tenant:string,archive:{state?:string;error?:string|null}|null,now=Date.now(),lease?:OfficeFence,directIntake=false,intakePaused=false){
 const config=await getOfficeAutomation(db,tenant);if(!config.enabled||(!directIntake&&!officeAutomationWeekday(now)))return null;
 if(archive&&["QUEUED","RUNNING"].includes(archive.state||""))return null;
 if(await current(db,tenant,{purpose:"active",now}))return null;
 const handoff=await current(db,tenant,{purpose:"handoff",now});
 if(handoff&&now>=handoff.job.updatedAt&&now-handoff.job.updatedAt<=TTL)return null;
 const prior=await current(db,tenant);
 if(prior?.job.state==="REVIEW_REQUIRED"&&(!config.startDate||prior.job.from>=config.startDate)&&prior.job.autoArchive!==true&&prior.job.scheduledSlot===undefined&&prior.job.counts.some(c=>c.complete)&&prior.job.counts.some(c=>!c.complete)){
  if(lease){const resumed=await resumePartialOfficeRead(db,lease,now);if(resumed)return resumed;}
  // Direct rotation queues a separate single-source scope; keep the partial
  // multi-source receipt available by id but do not starve independent reads.
  if(!directIntake)return null;
 }
 const cadence=directIntake?OFFICE_AUTOMATION_POLICY.directIntervalMinutes*60000:AUTO_INTERVAL;
 if(prior&&(active(prior.job,now)||now-prior.job.updatedAt<cadence))return null;
 // Match the atomic queue guard: the completed manifest owns the handoff
 // until its original TTL expires. Heartbeats must not repeatedly try to replace it.
 if(prior?.job.state==="COMPLETE"&&prior.job.autoArchiveState==="WAITING"&&now-prior.job.updatedAt<=TTL&&now>=prior.job.updatedAt)return null;
 const archiveBlocked=archive?.state==="REVIEW_REQUIRED"||archive?.state==="EXPIRED";
 const scheduled=await current(db,tenant,{purpose:"scheduled"});
 const slot=nextOfficeDirectSlot(scheduled?.job.scheduledSlot??prior?.job.scheduledSlot);
 try{return await queueOfficeReadJob(db,tenant,{...officeAutomationRange(now,config.startDate),...(directIntake?{sources:[DIRECT_ROTATION[slot]],scheduledSlot:slot}:{}),autoArchive:config.autoArchive&&(directIntake||!archiveBlocked)&&!intakePaused,directIntake},now)}
 catch(e){
  // A competing heartbeat/manual query or an active recovery won the atomic guard.
  // Preserve it; propagate genuine storage/identity errors for diagnosis.
  if(e instanceof Error&&e.message==="READ_JOB_ALREADY_RUNNING")return null;
  throw e;
 }
}
