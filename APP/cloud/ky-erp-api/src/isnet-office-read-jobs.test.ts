import {officeApprovalDidNotStart} from "./isnet-office-read-jobs.ts";
import {accountingAccess,accountingTenantReadAllowed,accountingTenantCandidates} from "./accounting-access-policy.ts";
import {readFileSync} from "node:fs";
import test from "node:test";import assert from "node:assert/strict";import {DatabaseSync} from "node:sqlite";
import {canResumeNewPeriod,queueOfficeReadJob,getOfficeReadJob,getOfficeManualApproval,officeReadTick,validateOfficeReadRange,selectOfficeIntakeCandidates,getOfficeReadDifference,authorizeOfficeReadIntake,completedOfficeReadManifest,getOfficeAutoArchiveCandidate,settleOfficeAutoArchive,getOfficeAutomation,saveOfficeAutomation,maybeQueueOfficeScheduledRead,officeAutomationRange,resumePartialOfficeRead,officeAutomationWeekday,OFFICE_AUTOMATION_POLICY} from "./isnet-office-read-jobs.ts";
import {getOfficeIntakeJob,queueOfficeIntakeJob,officeIntakeTick,acceptOfficeIntakeDocument,maybeQueueOfficeDirectIntake} from "./isnet-office-intake-jobs.ts";
import {authorizeOfficeDevice,heartbeatOfficeDevice,officeRegistry} from "./isnet-office-coordinator.ts";
class DB{sql=new DatabaseSync(":memory:");constructor(){this.sql.exec("CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,file_name TEXT,data TEXT,created_at TEXT,updated_at TEXT); CREATE TABLE main_companies(slug TEXT,tax_number TEXT,is_active INTEGER); INSERT INTO main_companies VALUES('firm-a','1234567890',1),('firm-b','2345678901',1); CREATE TABLE accounting_documents(main_company_slug TEXT,uuid TEXT,direction TEXT,document_type TEXT,deleted_at TEXT,xml_file_asset_id TEXT,pdf_file_asset_id TEXT,posted_at TEXT);");}prepare(q:string){return{bind:(...a:any[])=>({run:async()=>({meta:{changes:this.sql.prepare(q).run(...a).changes}}),first:async()=>this.sql.prepare(q).get(...a)||null,all:async()=>({results:this.sql.prepare(q).all(...a)})})}}}
const sha=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),n=>n.toString(16).padStart(2,"0")).join("");
async function fixture(){const db=new DB(),now=Date.now(),token="a".repeat(43),registry=officeRegistry(JSON.stringify([{tenant:"firm-a",deviceId:"PC1",enabled:true,secretHash:await sha(token),allowedIp:"8.8.8.8"}])),d=await authorizeOfficeDevice(registry,{tenant:"firm-a",deviceId:"PC1",instanceId:crypto.randomUUID(),presentedSecret:token,trustedEdgeIp:"8.8.8.8"}),lease=(await heartbeatOfficeDevice(db,d,now)).lease!;return {db:db as unknown as Cloudflare.Env["DB"],sql:db.sql,lease,now,device:d}}
test("dates are real and at most 31 days",()=>{assert.throws(()=>validateOfficeReadRange("2026-02-30","2026-03-01"));assert.throws(()=>validateOfficeReadRange("2026-01-01","2026-02-01"));assert.deepEqual(validateOfficeReadRange("2026-11-01","2026-11-28"),{from:"2026-11-01",to:"2026-11-28"})});
test("one tenant job, live fence, exact page, existing document match, no sensitive public fields",async()=>{const{db,sql,lease,now}=await fixture();const req={from:"2026-11-01",to:"2026-11-28",sources:["INVOICE_IN"]};await queueOfficeReadJob(db,"firm-a",req,now);await assert.rejects(()=>queueOfficeReadJob(db,"firm-a",req,now));assert.equal(await getOfficeReadJob(db,"firm-b",now),null);const first=(await officeReadTick(db,lease,null,now))!;assert.equal(first.source,"COMPANY");const report={jobId:first.jobId,source:first.source,page:first.page,fence:first.fence,ok:true,companyVerified:true};const next=(await officeReadTick(db,lease,report,now))!;assert.equal(next.source,"INVOICE_IN");const id=crypto.randomUUID();sql.prepare("INSERT INTO accounting_documents VALUES('firm-a',?,'INCOMING','GELEN_FATURA',NULL,'xml','pdf',NULL)").run(id);sql.prepare("INSERT INTO accounting_documents VALUES('firm-b',?,'INCOMING','GELEN_FATURA',NULL,'xml','pdf','yes')").run(id);const done={jobId:next.jobId,source:next.source,page:next.page,fence:next.fence,ok:true,total:1,ids:[id]};assert.equal(await officeReadTick(db,lease,done,now),null);const pub=await getOfficeReadJob(db,"firm-a",now);assert.equal(pub?.state,"COMPLETE");assert.equal(pub?.counts[0]?.matched,1);assert.equal(pub?.counts[0]?.posted,0);assert.equal(pub?.counts[0]?.withPdf,1);assert.doesNotMatch(JSON.stringify(pub),new RegExp(id+"|1234567890|taxHash|fence"));});
test("stale fence cannot advance job and duplicate provider page is review only",async()=>{const{db,sql,lease,now}=await fixture();await queueOfficeReadJob(db,"firm-a",{from:"2026-11-01",to:"2026-11-28",sources:["INVOICE_OUT"]},now);const first=(await officeReadTick(db,lease,null,now))!;const next=(await officeReadTick(db,lease,{jobId:first.jobId,source:first.source,page:1,fence:first.fence,ok:true,companyVerified:true},now))!;const id=crypto.randomUUID();const bad={jobId:next.jobId,source:next.source,page:1,fence:next.fence,ok:true,total:2,ids:[id,id]};assert.equal(await officeReadTick(db,lease,bad,now),null);assert.equal((await getOfficeReadJob(db,"firm-a",now))?.state,"REVIEW_REQUIRED");await queueOfficeReadJob(db,"firm-a",{from:"2026-11-01",to:"2026-11-28",sources:["INVOICE_OUT"]},now);sql.prepare("UPDATE json_store SET data=json_set(data,'$.expiresAt',?) WHERE scope='ISNET_OFFICE_LEASE_V1'").run(now-1);assert.equal(await officeReadTick(db,lease,null,now),null);assert.equal((await getOfficeReadJob(db,"firm-a",now))?.state,"QUEUED")});

test("missing document, XML and PDF are distinguished; only new and PDF repair enter manifest",async()=>{const{db,sql,lease,now}=await fixture();await queueOfficeReadJob(db,"firm-a",{from:"2026-11-01",to:"2026-11-28",sources:["INVOICE_OUT"]},now);const first=(await officeReadTick(db,lease,null,now))!;const next=(await officeReadTick(db,lease,{jobId:first.jobId,source:first.source,page:1,fence:first.fence,ok:true,companyVerified:true},now))!;const ids=Array.from({length:4},()=>crypto.randomUUID());const insert=sql.prepare("INSERT INTO accounting_documents VALUES('firm-a',?,'OUTGOING','GIDEN_FATURA',NULL,?,?,?)");insert.run(ids[0]!,"xml",null,"posted");insert.run(ids[1]!,null,"pdf",null);insert.run(ids[2]!,"xml","pdf",null);await officeReadTick(db,lease,{jobId:next.jobId,source:next.source,page:1,fence:next.fence,ok:true,total:4,ids},now);const pub=(await getOfficeReadJob(db,"firm-a",now))!;assert.equal(pub.state,"COMPLETE");assert.equal(pub.counts[0]?.missing,1);assert.equal(pub.counts[0]?.missingXml,1);assert.equal(pub.counts[0]?.missingPdf,1);assert.equal(pub.counts[0]?.unposted,2);assert.equal(pub.counts[0]?.repairPdf,1);const manifest=await completedOfficeReadManifest(db,"firm-a",pub.id,now);assert.deepEqual(manifest.entries.map(x=>x.ettn).sort(),[ids[0]!,ids[3]!].sort());assert.doesNotMatch(JSON.stringify(pub),new RegExp(ids[0]!));});

test("explicit auto handoff persists independently of browser, bounded wait and single consumption",async()=>{const{db,lease,now}=await fixture();await queueOfficeReadJob(db,"firm-a",{from:"2026-11-28",to:"2026-11-28",sources:["INVOICE_IN"],autoArchive:true},now);const first=(await officeReadTick(db,lease,null,now))!;const next=(await officeReadTick(db,lease,{jobId:first.jobId,source:"COMPANY",page:1,fence:first.fence,ok:true,companyVerified:true},now))!;await officeReadTick(db,lease,{jobId:next.jobId,source:next.source,page:1,fence:next.fence,ok:true,total:1,ids:[crypto.randomUUID()]},now);const c=(await getOfficeAutoArchiveCandidate(db,"firm-a",now))!;assert.equal(c.id,next.jobId);assert.equal(await getOfficeAutoArchiveCandidate(db,"firm-b",now),null);assert.equal(await settleOfficeAutoArchive(db,lease,c.id,"WAITING","DRIVE_INDEX_NOT_READY",now),true);assert.equal(await getOfficeAutoArchiveCandidate(db,"firm-a",now),null);assert.equal(await settleOfficeAutoArchive(db,lease,c.id,"QUEUED","",now),true);assert.equal(await getOfficeAutoArchiveCandidate(db,"firm-a",now),null);assert.equal((await getOfficeReadJob(db,"firm-a",now))?.autoArchiveState,"QUEUED");});

test("expired automatic handoff is visible as review without an online agent; live handoff cannot be overwritten",async()=>{
 const{db,lease,now}=await fixture(),req={from:"2026-11-28",to:"2026-11-28",sources:["INVOICE_IN"],autoArchive:true};
 await queueOfficeReadJob(db,"firm-a",req,now);
 const first=(await officeReadTick(db,lease,null,now))!;
 const next=(await officeReadTick(db,lease,{jobId:first.jobId,source:"COMPANY",page:1,fence:first.fence,ok:true,companyVerified:true},now))!;
 await officeReadTick(db,lease,{jobId:next.jobId,source:next.source,page:1,fence:next.fence,ok:true,total:1,ids:[crypto.randomUUID()]},now);
 const ttl=30*60*1000;
 assert.equal((await getOfficeReadJob(db,"firm-a",now+ttl))?.autoArchiveState,"WAITING");
 await assert.rejects(()=>queueOfficeReadJob(db,"firm-a",req,now+ttl));
 const expired=(await getOfficeReadJob(db,"firm-a",now+ttl+1))!;
 assert.equal(expired.autoArchiveState,"REVIEW");
 assert.equal(expired.autoArchiveError,"READ_MANIFEST_REQUIRED");
 assert.equal((await getOfficeAutoArchiveCandidate(db,"firm-a",now+ttl+1))?.expired,true);
 assert.equal((await queueOfficeReadJob(db,"firm-a",req,now+ttl+1))?.state,"QUEUED");
});

test("background automation requires explicit tenant setting and uses Istanbul rolling 14 days",async()=>{
 const {db}=await fixture();const now=Date.parse("2026-12-07T07:00:00Z");
 assert.deepEqual(await getOfficeAutomation(db,"firm-a"),{enabled:false,autoArchive:false});
 assert.equal(await maybeQueueOfficeScheduledRead(db,"firm-a",null,now),null);
 assert.deepEqual(officeAutomationRange(Date.parse("2026-11-29T21:30:00Z")),{from:"2026-11-17",to:"2026-11-30"});
 await saveOfficeAutomation(db,"firm-a",{enabled:true,autoArchive:true},now);
 assert.equal(await maybeQueueOfficeScheduledRead(db,"firm-b",null,now),null);
 assert.equal(await maybeQueueOfficeScheduledRead(db,"firm-a",{state:"RUNNING"},now),null);
 const job=await maybeQueueOfficeScheduledRead(db,"firm-a",{state:"REVIEW_REQUIRED",error:"ARCHIVE_RESULT_UNCERTAIN"},now);
 assert.ok(job);assert.equal(job.autoArchive,false);assert.equal(job.counts.length,5);
 assert.equal(await maybeQueueOfficeScheduledRead(db,"firm-a",null,now+1000),null);
 await saveOfficeAutomation(db,"firm-a",{enabled:false,autoArchive:false},now);
 assert.equal(await maybeQueueOfficeScheduledRead(db,"firm-a",null,now+3600000),null);
});
test("enabled archive consent starts a single scheduled read, never an archive directly",async()=>{
 const {db}=await fixture();const now=Date.parse("2026-12-07T07:00:00Z");await saveOfficeAutomation(db,"firm-a",{enabled:true,autoArchive:true},now);
 const job=await maybeQueueOfficeScheduledRead(db,"firm-a",null,now);
 assert.equal(job?.state,"QUEUED");assert.equal(job?.autoArchive,true);assert.equal(job?.companyVerified,false);
 assert.equal(await maybeQueueOfficeScheduledRead(db,"firm-a",null,now),null);
});

test("timeout and provider 5xx retry same page with durable backoff; duplicate reports cannot add or skip records",async()=>{
 const{db,lease,now}=await fixture();
 await queueOfficeReadJob(db,"firm-a",{from:"2026-11-21",to:"2026-12-04",sources:["INVOICE_OUT"]},now);
 const first=(await officeReadTick(db,lease,null,now))!;
 const page1=(await officeReadTick(db,lease,{...first,ok:true,companyVerified:true},now))!;
 const ids=Array.from({length:70},()=>crypto.randomUUID());
 const page2=(await officeReadTick(db,lease,{...page1,ok:true,total:70,ids:ids.slice(0,20)},now))!;
 assert.equal(page2.page,2);
 const failed={...page2,ok:false,error:"NETWORK_TIMEOUT",diagnostic:{phase:"SOAP_HTTP",unexpectedSecret:"never retained"}};
 assert.equal(await officeReadTick(db,lease,failed,now),null);
 assert.equal(await officeReadTick(db,lease,failed,now+1),null);
 let pub=(await getOfficeReadJob(db,"firm-a",now+1))!;assert.equal(pub.retry?.attempts,1);assert.equal(pub.counts[0]?.read,20);assert.doesNotMatch(JSON.stringify(pub),/unexpectedSecret|never retained/);
 await assert.rejects(completedOfficeReadManifest(db,"firm-a",pub.id,now+1),/READ_MANIFEST_REQUIRED/);
 const retry1=(await officeReadTick(db,lease,failed,now+11000))!;assert.equal(retry1.page,2);assert.notEqual(retry1.attemptId,page2.attemptId);
 const repeated=(await officeReadTick(db,lease,failed,now+11001))!;assert.equal(repeated.attemptId,retry1.attemptId);
 assert.equal(await officeReadTick(db,lease,{...retry1,ok:false,error:"NETWORK_HTTP_5XX",diagnostic:{httpStatus:503,phase:"SOAP_HTTP"}},now+11002),null);
 pub=(await getOfficeReadJob(db,"firm-a",now+11003))!;assert.equal(pub.retry?.attempts,2);assert.equal(pub.retry?.diagnostic?.httpStatus,503);
 const retry2=(await officeReadTick(db,lease,null,now+32000))!;assert.equal(retry2.page,2);
 const p3=(await officeReadTick(db,lease,{...retry2,ok:true,total:70,ids:ids.slice(20,40)},now+32001))!;
 const p4=(await officeReadTick(db,lease,{...p3,ok:true,total:70,ids:ids.slice(40,60)},now+32002))!;
 assert.equal(await officeReadTick(db,lease,{...p4,ok:true,total:70,ids:ids.slice(60)},now+32003),null);
 pub=(await getOfficeReadJob(db,"firm-a",now+32004))!;assert.equal(pub.state,"COMPLETE");assert.equal(pub.counts[0]?.read,70);assert.equal(pub.retry,null);
 const manifest=await completedOfficeReadManifest(db,"firm-a",pub.id,now+32004);assert.equal(new Set(manifest.entries.map(x=>x.ettn)).size,70);
});
test("legacy 20 of 70 partial read resumes only failed source, keeps four completed types, no auto archive",async()=>{
 const{db,sql,lease,now}=await fixture();await queueOfficeReadJob(db,"firm-a",{from:"2026-11-21",to:"2026-12-04"},now);
 const row=sql.prepare("SELECT data FROM json_store WHERE scope='ISNET_OFFICE_READ_V1'").get()!,job=JSON.parse(String(row.data));
 const ids=Array.from({length:70},()=>crypto.randomUUID());
 job.companyVerified=true;job.state="REVIEW_REQUIRED";job.index=5;job.counts=job.counts.map((c:any)=>c.source==="INVOICE_OUT"?{...c,total:70,seen:ids.slice(0,20),missingIds:ids.slice(0,20),error:"PROVIDER_READ_FAILED"}:{...c,total:1,seen:[crypto.randomUUID()],complete:true});for(const c of job.counts)if(c.complete)c.missingIds=[...c.seen];
 sql.prepare("UPDATE json_store SET data=? WHERE scope='ISNET_OFFICE_READ_V1'").run(JSON.stringify(job));
 const kept=JSON.stringify(job.counts.filter((c:any)=>c.complete));
 const resumed=await resumePartialOfficeRead(db,lease,now+1);assert.equal(resumed?.id,job.id);assert.equal(resumed?.autoArchive,false);
 const company=(await officeReadTick(db,lease,null,now+2))!;assert.equal(company.source,"COMPANY");
 let page=(await officeReadTick(db,lease,{...company,ok:true,companyVerified:true},now+3))!;
 for(let i=0;i<4;i++){assert.equal(page.source,"INVOICE_OUT");assert.equal(page.page,i+1);page=(await officeReadTick(db,lease,{...page,ok:true,total:70,ids:ids.slice(i*20,(i+1)*20)},now+4+i))!}
 const final=(await getOfficeReadJob(db,"firm-a",now+10))!;assert.equal(final.state,"COMPLETE");assert.equal(final.counts.find(c=>c.source==="INVOICE_OUT")?.read,70);
 const saved=JSON.parse(String(sql.prepare("SELECT data FROM json_store WHERE scope='ISNET_OFFICE_READ_V1'").get()!.data));assert.equal(JSON.stringify(saved.counts.filter((c:any)=>c.source!=="INVOICE_OUT")),kept);
 assert.equal(await getOfficeAutoArchiveCandidate(db,"firm-a",now+10),null);assert.equal(await resumePartialOfficeRead(db,lease,now+10),null);
});
test("permanent provider authorization failure is not retried; incomplete result cannot be archived",async()=>{
 const{db,lease,now}=await fixture();await queueOfficeReadJob(db,"firm-a",{from:"2026-11-21",to:"2026-12-04",sources:["INVOICE_OUT"]},now);
 const first=(await officeReadTick(db,lease,null,now))!,page=(await officeReadTick(db,lease,{...first,ok:true,companyVerified:true},now))!;
 assert.equal(await officeReadTick(db,lease,{...page,ok:false,error:"NETWORK_HTTP_ERROR",diagnostic:{httpStatus:403,phase:"SOAP_HTTP"}},now),null);
 const result=(await getOfficeReadJob(db,"firm-a",now))!;assert.equal(result.state,"REVIEW_REQUIRED");assert.equal(result.retry,null);await assert.rejects(completedOfficeReadManifest(db,"firm-a",result.id,now));
});


test("weekday automation uses Istanbul boundary and never starts a weekend job",async()=>{
 const {db}=await fixture();const friday=Date.parse("2026-12-04T20:59:59Z"),saturday=friday+1000,monday=Date.parse("2026-12-06T21:00:00Z");
 assert.equal(officeAutomationWeekday(friday),true);assert.equal(officeAutomationWeekday(saturday),false);assert.equal(officeAutomationWeekday(monday-1),false);assert.equal(officeAutomationWeekday(monday),true);
 await saveOfficeAutomation(db,"firm-a",{enabled:true,autoArchive:true},friday);
 assert.equal(await maybeQueueOfficeScheduledRead(db,"firm-a",null,saturday),null);
 const job=await maybeQueueOfficeScheduledRead(db,"firm-a",null,monday);assert.ok(job);assert.equal(job.autoArchive,true);assert.equal(job.counts.length,5);
 assert.deepEqual(officeAutomationRange(monday),{from:"2026-11-24",to:"2026-12-07"});
});
test("20 minute cadence waits for completion, blocks overlap and preserves uncertain archive",async()=>{
 const {db,sql}=await fixture();const now=Date.parse("2026-12-07T07:00:00Z");await saveOfficeAutomation(db,"firm-a",{enabled:true,autoArchive:true},now);
 const first=await maybeQueueOfficeScheduledRead(db,"firm-a",null,now);assert.ok(first);
 assert.equal(await maybeQueueOfficeScheduledRead(db,"firm-a",null,now+20*60000),null);
 sql.prepare("UPDATE json_store SET data=json_set(data,'$.state','COMPLETE','$.autoArchiveState','NOTHING','$.updatedAt',?) WHERE scope='ISNET_OFFICE_READ_V1'").run(now);
 assert.equal(OFFICE_AUTOMATION_POLICY.intervalMinutes,20);
 assert.equal(await maybeQueueOfficeScheduledRead(db,"firm-a",null,now+20*60000-1),null);
 assert.equal(await maybeQueueOfficeScheduledRead(db,"firm-a",{state:"RUNNING"},now+20*60000),null);
 const next=await maybeQueueOfficeScheduledRead(db,"firm-a",{state:"REVIEW_REQUIRED",error:"ARCHIVE_RECONCILED_MANUAL_RESUME"},now+20*60000);assert.ok(next);assert.equal(next.autoArchive,false);assert.notEqual(next.id,first.id);
});

test("independent intake runs with uncertain legacy archive and no Drive tables",async()=>{
 const {db,sql,lease,now}=await fixture();
 const ids=["11111111-2222-3333-4444-555555555555","11111111-2222-3333-4444-555555555556"];
 sql.prepare("INSERT INTO json_store VALUES(?,?,?,?,?,?,?)").run("ISNET_OFFICE_ARCHIVE_V1:firm-a","ISNET_OFFICE_ARCHIVE_V1","firm-a","old",JSON.stringify({state:"REVIEW_REQUIRED",error:"ARCHIVE_RESULT_UNCERTAIN"}),"old","old");
 await queueOfficeReadJob(db,"firm-a",{from:"2026-12-01",to:"2026-12-06",sources:["INVOICE_IN"],autoArchive:true,directIntake:true},now);
 const company=(await officeReadTick(db,lease,null,now))!,page=(await officeReadTick(db,lease,{...company,ok:true,companyVerified:true},now))!;
 assert.equal(await officeReadTick(db,lease,{...page,ok:true,total:2,ids},now),null);
 const manifest=(await getOfficeReadJob(db,"firm-a",now))!;
 await maybeQueueOfficeDirectIntake(db,lease,now);
 const j=(await getOfficeIntakeJob(db,"firm-a",now))!;assert.equal(j.total,2);assert.equal(j.queryId,manifest.id);
 await assert.rejects(()=>queueOfficeIntakeJob(db,lease,manifest.id,now));
 assert.equal(await getOfficeIntakeJob(db,"firm-b",now),null);
 const party=(tag:string,tax:string)=>"<cac:"+tag+"><cac:Party><cac:PartyIdentification><cbc:ID schemeID='VKN'>"+tax+"</cbc:ID></cac:PartyIdentification></cac:Party></cac:"+tag+">";
 const xml=(id:string)=>'<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"><cbc:ID>ABC2026000000001</cbc:ID><cbc:UUID>'+id+'</cbc:UUID><cbc:IssueDate>2026-12-01</cbc:IssueDate>'+party("AccountingSupplierParty","2345678901")+party("AccountingCustomerParty","1234567890")+"</Invoice>";
 const task=(await officeIntakeTick(db,lease,now)).task!;assert.equal(task.ettn,ids[0]);let writes=0;
 const form=new FormData();for(const k of ["jobId","source","ettn","fence"] as const)form.set(k,task[k]);form.set("result","OK");form.set("xml",new Blob([xml(ids[0]!)],{type:"application/xml"}),"original.xml");
 const first=await acceptOfficeIntakeDocument(db,lease,form,async input=>{writes++;assert.equal(input.identity.ettn,ids[0]);assert.equal(input.pdf,null);return {existing:false,pdf:false}},now);
 assert.equal(first?.registered,1);assert.equal(first?.pdfPending,1);
 await assert.rejects(()=>acceptOfficeIntakeDocument(db,lease,form,async()=>{writes++;return {existing:false,pdf:false}},now),/INTAKE_TASK_MISMATCH/);
 const next=(await officeIntakeTick(db,lease,Date.now())).task!;assert.equal(next.ettn,ids[1]);for(const k of ["jobId","source","ettn","fence"] as const)form.set(k,next[k]);form.set("xml",new Blob([xml(ids[0]!)],{type:"application/xml"}),"wrong.xml");
 const final=await acceptOfficeIntakeDocument(db,lease,form,async()=>{writes++;return {existing:false,pdf:false}},Date.now());
 assert.equal(writes,1);assert.equal(final?.processed,2);assert.equal(final?.failed,1);assert.equal(final?.state,"REVIEW_REQUIRED");
 assert.equal(JSON.parse(String(sql.prepare("SELECT data FROM json_store WHERE scope='ISNET_OFFICE_ARCHIVE_V1'").get()!.data)).error,"ARCHIVE_RESULT_UNCERTAIN");
});

test("three consecutive failures halt remaining intake; automatic query remains read-only",async()=>{
 const {db,sql,lease,now}=await fixture();
 const ids=Array.from({length:6},(_,i)=>"11111111-2222-3333-4444-"+String(555555555550+i));
 await queueOfficeReadJob(db,"firm-a",{from:"2026-12-01",to:"2026-12-06",sources:["INVOICE_IN"],autoArchive:true,directIntake:true},now);
 const company=(await officeReadTick(db,lease,null,now))!,page=(await officeReadTick(db,lease,{...company,ok:true,companyVerified:true},now))!;
 await officeReadTick(db,lease,{...page,ok:true,total:6,ids},now);
 await maybeQueueOfficeDirectIntake(db,lease,now);
 for(let i=0;i<3;i++){
  const task=(await officeIntakeTick(db,lease,now)).task!;assert.ok(task);
  const form=new FormData();for(const k of ["jobId","source","ettn","fence"] as const)form.set(k,task[k]);form.set("result","FAILED");form.set("errorCode","DOCUMENT_READ_FAILED");
  await acceptOfficeIntakeDocument(db,lease,form,async()=>{throw Error("unexpected ingest")},now);
 }
 const result=(await getOfficeIntakeJob(db,"firm-a",now))!;assert.equal(result.state,"REVIEW_REQUIRED");assert.equal(result.processed,3);assert.equal(result.remaining,3);assert.equal(result.failed,3);assert.equal(result.haltReason,"DOCUMENT_READ_FAILED");assert.equal(result.autoPaused,true);assert.equal(result.preflightVerified,false);
 assert.equal((await officeIntakeTick(db,lease,now)).task,null);
 const monday=Date.parse("2026-12-07T09:00:00Z");await saveOfficeAutomation(db,"firm-a",{enabled:true,autoArchive:true},monday);
 sql.prepare("UPDATE json_store SET data=json_set(data,'$.updatedAt',?) WHERE scope='ISNET_OFFICE_READ_V1'").run(monday-21*60000);
 const next=await maybeQueueOfficeScheduledRead(db,"firm-a",null,monday,undefined,true,result.autoPaused);assert.ok(next);assert.equal(next.autoArchive,false);
 assert.equal((await getOfficeIntakeJob(db,"firm-a",monday))?.id,result.id);
});
test("legacy all-failure receipt is paused and no invented success",async()=>{
 const {db,sql,now}=await fixture();
 sql.prepare("INSERT INTO json_store VALUES(?,?,?,?,?,?,?)").run("ISNET_OFFICE_INTAKE_V1:firm-a","ISNET_OFFICE_INTAKE_V1","firm-a","old",JSON.stringify({state:"REVIEW_REQUIRED",entries:[{}, {}, {}],cursor:3,registered:0,existing:0,failed:3,pdf:0,pdfPending:0,failureCodes:{DOCUMENT_READ_FAILED:3},updatedAt:now}),"old","old");
 const result=(await getOfficeIntakeJob(db,"firm-a",now))!;assert.equal(result.autoPaused,true);assert.equal(result.preflightVerified,false);assert.equal(result.remaining,0);
});

test("scheduler preserves completed manifest through handoff TTL, then allows fresh read",async()=>{
 const {db,sql}=await fixture();
 const now=Date.parse("2026-12-10T08:00:00Z");
 await saveOfficeAutomation(db,"firm-a",{enabled:true,autoArchive:true},now);
 const first=await maybeQueueOfficeScheduledRead(db,"firm-a",null,now);assert.ok(first);
 sql.prepare("UPDATE json_store SET data=json_set(data,'$.state','COMPLETE','$.autoArchiveState','WAITING','$.updatedAt',?) WHERE scope='ISNET_OFFICE_READ_V1'").run(now);
 const snapshot=sql.prepare("SELECT data FROM json_store WHERE scope='ISNET_OFFICE_READ_V1'").get()!.data;
 for(const offset of [20*60000,25*60000,30*60000]){
  assert.equal(await maybeQueueOfficeScheduledRead(db,"firm-a",null,now+offset),null);
  assert.equal(sql.prepare("SELECT data FROM json_store WHERE scope='ISNET_OFFICE_READ_V1'").get()!.data,snapshot);
 }
 const fresh=await maybeQueueOfficeScheduledRead(db,"firm-a",null,now+30*60000+1);
 assert.ok(fresh);assert.notEqual(fresh.id,first.id);assert.equal(fresh.state,"QUEUED");
});
test("concurrent automatic ticks preserve the single winning job without throwing",async()=>{
 const {db}=await fixture(),now=Date.parse("2026-12-10T08:00:00Z");
 await saveOfficeAutomation(db,"firm-a",{enabled:true,autoArchive:true},now);
 const results=await Promise.all([maybeQueueOfficeScheduledRead(db,"firm-a",null,now),maybeQueueOfficeScheduledRead(db,"firm-a",null,now)]);
 const winner=results.filter(x=>x!==null);assert.equal(winner.length,1);
 assert.equal((await getOfficeReadJob(db,"firm-a",now))?.id,winner[0]?.id);
});
test("removed company tax stops the read with a durable review receipt",async()=>{
 const {db,sql,lease,now}=await fixture();
 await queueOfficeReadJob(db,"firm-a",{from:"2026-12-01",to:"2026-12-10",sources:["INVOICE_IN"]},now);
 const task=(await officeReadTick(db,lease,null,now))!;assert.ok(task);
 sql.prepare("UPDATE main_companies SET tax_number=NULL WHERE slug='firm-a'").run();
 assert.equal(await officeReadTick(db,lease,{...task,ok:true,companyVerified:true},now),null);
 const status=(await getOfficeReadJob(db,"firm-a",now))!;
 assert.equal(status.state,"REVIEW_REQUIRED");assert.equal(status.error,"COMPANY_TAX_REQUIRED");
 assert.equal(status.companyVerified,false);
 await assert.rejects(()=>completedOfficeReadManifest(db,"firm-a",status.id,now),/READ_MANIFEST_REQUIRED/);
 assert.equal(await officeReadTick(db,lease,null,now+1),null);
});


test("direct scheduler operates on weekends, rotates incoming before outgoing and preserves source failure isolation",async()=>{
 const {db,sql}=await fixture(),start=Date.parse("2026-12-12T09:00:00Z"),interval=OFFICE_AUTOMATION_POLICY.directIntervalMinutes*60000;
 await saveOfficeAutomation(db,"firm-a",{enabled:true,autoArchive:true},start);
 const sequence=[...Array(2).fill(["INVOICE_IN","DISPATCH_IN","INVOICE_OUT","DISPATCH_OUT","ARCHIVE_OUT"])].flat();
 for(let i=0;i<sequence.length;i++){
  const now=start+i*interval;
  const job=await maybeQueueOfficeScheduledRead(db,"firm-a",null,now,undefined,true);assert.ok(job);assert.equal(job.counts.length,1);assert.equal(job.counts[0]?.source,sequence[i]);assert.equal(job.autoArchive,true);
  assert.equal(await maybeQueueOfficeScheduledRead(db,"firm-a",null,now,undefined,true),null);
  sql.prepare("UPDATE json_store SET data=json_set(data,'$.state',?,'$.autoArchiveState','NOTHING','$.updatedAt',?) WHERE scope='ISNET_OFFICE_READ_V1'").run(i===2?"REVIEW_REQUIRED":"COMPLETE",now);
  assert.equal(await maybeQueueOfficeScheduledRead(db,"firm-a",null,now+interval-1,undefined,true),null);
 }
});
test("direct automatic inbound source completes and queues intake before any outgoing search",async()=>{
 const {db,lease,now}=await fixture();await saveOfficeAutomation(db,"firm-a",{enabled:true,autoArchive:true},now);
 const job=await maybeQueueOfficeScheduledRead(db,"firm-a",null,now,lease,true);assert.ok(job);assert.deepEqual(job.counts.map(c=>c.source),["INVOICE_IN"]);
 const company=(await officeReadTick(db,lease,null,now))!,page=(await officeReadTick(db,lease,{...company,ok:true,companyVerified:true},now))!;
 assert.equal(page.source,"INVOICE_IN");await officeReadTick(db,lease,{...page,ok:true,total:1,ids:[crypto.randomUUID()]},now);
 await maybeQueueOfficeDirectIntake(db,lease,now);const intake=await getOfficeIntakeJob(db,"firm-a",now);assert.equal(intake?.total,1);assert.equal(intake?.queryId,job.id);assert.equal((await officeIntakeTick(db,lease,now)).task?.source,"INVOICE_IN");
});

test("explicit incoming canary limits fresh manifest to one document, preserves other candidates and never changes automation",async()=>{
 const {db,lease,now}=await fixture(),ids=[crypto.randomUUID(),crypto.randomUUID(),crypto.randomUUID()];
 await saveOfficeAutomation(db,"firm-a",{enabled:true,autoArchive:false},now);
 await assert.rejects(()=>queueOfficeReadJob(db,"firm-a",{from:"2026-12-01",to:"2026-12-10",sources:["INVOICE_OUT"],autoArchive:true,directIntake:true,intakeCanary:true},now),/INTAKE_CANARY_INVALID/);
 await queueOfficeReadJob(db,"firm-a",{from:"2026-12-01",to:"2026-12-10",sources:["INVOICE_IN"],autoArchive:true,directIntake:true,intakeCanary:true,canaryScope:{from:"2026-12-01",to:"2026-12-10",source:"INVOICE_IN"}},now);
 const company=(await officeReadTick(db,lease,null,now))!,page=(await officeReadTick(db,lease,{...company,ok:true,companyVerified:true},now))!;
 await officeReadTick(db,lease,{...page,ok:true,total:3,ids},now);
 await maybeQueueOfficeDirectIntake(db,lease,now);
 const j=(await getOfficeIntakeJob(db,"firm-a",now))!;assert.equal(j.canary,true);assert.equal(j.total,1);assert.equal(j.manifestTotal,3);
 const task=(await officeIntakeTick(db,lease,now)).task!;assert.equal(task.ettn,ids[0]);
 const form=new FormData();for(const k of ["jobId","source","ettn","fence"] as const)form.set(k,task[k]);form.set("result","FAILED");form.set("errorCode","WSDL_FIELD_ORDER_CHANGED");
 const done=await acceptOfficeIntakeDocument(db,lease,form,async()=>{throw Error("unexpected write")},now);
 assert.equal(done?.processed,1);assert.equal(done?.autoPaused,true);assert.equal(done?.haltReason,"WSDL_FIELD_ORDER_CHANGED");assert.equal((await officeIntakeTick(db,lease,now)).task,null);
 assert.equal((await completedOfficeReadManifest(db,"firm-a",j.queryId,now)).entries.length,3);
 assert.deepEqual(await getOfficeAutomation(db,"firm-a"),{enabled:true,autoArchive:false});
 assert.equal(await getOfficeIntakeJob(db,"firm-b",now),null);
});

test("single-document canary completes only with verified XML and PDF; missing PDF keeps auto paused",async()=>{
 for(const hasPdf of [true,false]){
  const {db,lease,now}=await fixture(),id=crypto.randomUUID(),second=crypto.randomUUID();
  await queueOfficeReadJob(db,"firm-a",{from:"2026-12-01",to:"2026-12-10",sources:["INVOICE_IN"],autoArchive:true,directIntake:true,intakeCanary:true,canaryScope:{from:"2026-12-01",to:"2026-12-10",source:"INVOICE_IN"}},now);
  const company=(await officeReadTick(db,lease,null,now))!,page=(await officeReadTick(db,lease,{...company,ok:true,companyVerified:true},now))!;
  await officeReadTick(db,lease,{...page,ok:true,total:2,ids:[id,second]},now);await maybeQueueOfficeDirectIntake(db,lease,now);
  const task=(await officeIntakeTick(db,lease,now)).task!,form=new FormData();
  for(const k of ["jobId","source","ettn","fence"] as const)form.set(k,task[k]);form.set("result","OK");
  const xml='<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"><cbc:ID>ABC2026000000001</cbc:ID><cbc:UUID>'+id+'</cbc:UUID><cbc:IssueDate>2026-12-01</cbc:IssueDate><cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">1234567890</cbc:ID></cac:PartyIdentification></cac:Party></cac:AccountingCustomerParty></Invoice>';
  form.set("xml",new Blob([xml],{type:"application/xml"}),"original.xml");
  let calls=0;const done=await acceptOfficeIntakeDocument(db,lease,form,async()=>{calls++;return {existing:false,pdf:hasPdf}},now);
  assert.equal(calls,1);assert.equal(done?.state,hasPdf?"COMPLETE":"REVIEW_REQUIRED");assert.equal(done?.autoPaused,!hasPdf);assert.equal(done?.registered,1);assert.equal(done?.processed,1);assert.equal(done?.manifestTotal,2);assert.equal((await officeIntakeTick(db,lease,Date.now())).task,null);
 }
});

 test("tenant takeover date persists, legacy automation updates preserve it, other tenants unaffected",async()=>{const{db}=await fixture();const now=Date.parse("2026-12-11T08:00:00Z");await saveOfficeAutomation(db,"firm-a",{enabled:true,autoArchive:false,startDate:"2026-12-01"},now);await saveOfficeAutomation(db,"firm-a",{enabled:true,autoArchive:true},now);assert.deepEqual(await getOfficeAutomation(db,"firm-a"),{enabled:true,autoArchive:true,startDate:"2026-12-01"});assert.deepEqual(await getOfficeAutomation(db,"firm-b"),{enabled:false,autoArchive:false});await assert.rejects(queueOfficeReadJob(db,"firm-a",{from:"2026-11-30",to:"2026-12-11"},now),/DATE_BEFORE_SYSTEM_START/);await assert.rejects(saveOfficeAutomation(db,"firm-a",{enabled:true,autoArchive:true,startDate:"2026-12-12"},now),/DATE_INVALID/);const job=await maybeQueueOfficeScheduledRead(db,"firm-a",null,now,undefined,true);assert.equal(job?.from,"2026-12-01");assert.equal(job?.to,"2026-12-11");assert.equal(job?.autoArchive,true);await assert.rejects(saveOfficeAutomation(db,"firm-a",{enabled:true,autoArchive:true,startDate:"2026-12-02"},now),/AUTOMATION_START_BUSY/);});
 test("configured first month is fully included and subsequent windows remain bounded",()=>{assert.deepEqual(officeAutomationRange(Date.parse("2026-12-31T12:00:00Z"),"2026-12-01"),{from:"2026-12-01",to:"2026-12-31"});assert.deepEqual(officeAutomationRange(Date.parse("2027-01-15T12:00:00Z"),"2026-12-01"),{from:"2026-12-16",to:"2027-01-15"});});
 test("only fully failed pre-start receipt without claim can permit a fresh period; new failure pauses",()=>{const config={enabled:true,autoArchive:true,startDate:"2026-12-01"};const old={from:"2026-11-30",state:"REVIEW_REQUIRED",registered:0,existing:0,failed:117,total:117,autoPaused:true,claimPending:false,error:"WSDL_FIELD_ORDER_CHANGED"};assert.equal(canResumeNewPeriod(config,old),true);for(const extra of [{from:"2026-12-01"},{claimPending:true},{registered:1},{error:"INTAKE_RESULT_UNCERTAIN"},{failed:1}])assert.equal(canResumeNewPeriod(config,{...old,...extra}),false);});

test("takeover date permits expired archive recovery but blocks active recovery and unresolved claims",async()=>{
 const {db,sql}=await fixture(),now=Date.parse("2026-12-11T08:00:00Z"),scope="ISNET_OFFICE_ARCHIVE_V1",id=scope+":firm-a",stamp=new Date(now).toISOString();
 const expired={state:"REVIEW_REQUIRED",recovery:{state:"RUNNING",expiresAt:now}};
 sql.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run(id,scope,"firm-a",id,JSON.stringify(expired),stamp,stamp);
 const input={enabled:false,autoArchive:false,startDate:"2026-12-01"};
 assert.equal((await saveOfficeAutomation(db,"firm-a",input,now)).startDate,"2026-12-01");
 const set=(v:unknown)=>sql.prepare("UPDATE json_store SET data=? WHERE id=?").run(JSON.stringify(v),id);
 for(const state of ["QUEUED","RUNNING"]){set({...expired,recovery:{state,expiresAt:now+1}});await assert.rejects(saveOfficeAutomation(db,"firm-a",{...input,startDate:"2026-12-02"},now),/AUTOMATION_START_BUSY/);}
 set({...expired,claim:{id:"pending"}});await assert.rejects(saveOfficeAutomation(db,"firm-a",{...input,startDate:"2026-12-02"},now),/AUTOMATION_START_BUSY/);
 assert.equal((await getOfficeAutomation(db,"firm-a")).startDate,"2026-12-01");
 assert.equal((await saveOfficeAutomation(db,"firm-b",input,now)).startDate,"2026-12-01");
 set(expired);assert.equal((await saveOfficeAutomation(db,"firm-a",{...input,startDate:"2026-12-02"},now)).startDate,"2026-12-02");
 assert.equal(sql.prepare("SELECT data FROM json_store WHERE id=?").get(id)?.data,JSON.stringify(expired));
});

test("explicit canary scope is mandatory and cannot widen request dates or source",async()=>{
 const {db,lease,now}=await fixture();
 const request={from:"2026-12-14",to:"2026-12-14",sources:["INVOICE_IN"],autoArchive:true,directIntake:true,intakeCanary:true};
 const scope={from:request.from,to:request.to,source:"INVOICE_IN"};
 for(const canaryScope of [undefined,{...scope,from:"2026-12-01"},{...scope,to:"2026-12-15"},{...scope,source:"DISPATCH_IN"}])await assert.rejects(queueOfficeReadJob(db,"firm-a",{...request,canaryScope},now),/INTAKE_CANARY_SCOPE_MISMATCH/);
 assert.equal(await getOfficeReadJob(db,"firm-a",now),null);
 const job=await queueOfficeReadJob(db,"firm-a",{...request,canaryScope:scope},now);assert.equal(job?.from,request.from);assert.equal(job?.to,request.to);
 const company=(await officeReadTick(db,lease,null,now))!,page=(await officeReadTick(db,lease,{...company,ok:true,companyVerified:true},now))!;
 assert.equal(page.from,request.from);assert.equal(page.to,request.to);
});
test("single ETTN candidate is exact, case-normalized and never falls back to bulk",()=>{
 const first=crypto.randomUUID(),second=crypto.randomUUID(),held=crypto.randomUUID();
 const rows=[{source:"INVOICE_IN" as const,ettn:first,candidate:true},{source:"INVOICE_IN" as const,ettn:second,candidate:true},{source:"DISPATCH_IN" as const,ettn:held,candidate:false}];
 assert.equal(selectOfficeIntakeCandidates(rows).length,2);
 assert.deepEqual(selectOfficeIntakeCandidates(rows,{source:"INVOICE_IN",ettn:second.toUpperCase()}),[{source:"INVOICE_IN",ettn:second}]);
 for(const selector of [null,{},[],{source:"DISPATCH_IN",ettn:first},{source:"DISPATCH_IN",ettn:held},{source:"INVOICE_IN",ettn:crypto.randomUUID()}])assert.throws(()=>selectOfficeIntakeCandidates(rows,selector),/READ_SELECTION_/);
});
test("out-of-day original XML can never reach ingest",async()=>{
 const {db,lease,now}=await fixture(),id=crypto.randomUUID();
 await queueOfficeReadJob(db,"firm-a",{from:"2026-12-14",to:"2026-12-14",sources:["INVOICE_IN"],autoArchive:true,directIntake:true,intakeCanary:true,canaryScope:{from:"2026-12-14",to:"2026-12-14",source:"INVOICE_IN"}},now);
 const company=(await officeReadTick(db,lease,null,now))!,page=(await officeReadTick(db,lease,{...company,ok:true,companyVerified:true},now))!;
 await officeReadTick(db,lease,{...page,ok:true,total:1,ids:[id]},now);await maybeQueueOfficeDirectIntake(db,lease,now);
 const task=(await officeIntakeTick(db,lease,now)).task!,form=new FormData();
 for(const k of ["jobId","source","ettn","fence"] as const)form.set(k,task[k]);form.set("result","OK");
 const xml='<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"><cbc:ID>ABC2026000000001</cbc:ID><cbc:UUID>'+id+'</cbc:UUID><cbc:IssueDate>2026-12-10</cbc:IssueDate><cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">1234567890</cbc:ID></cac:PartyIdentification></cac:Party></cac:AccountingCustomerParty></Invoice>';
 form.set("xml",new Blob([xml],{type:"application/xml"}),"original.xml");
 let writes=0;const result=await acceptOfficeIntakeDocument(db,lease,form,async()=>{writes++;return {existing:false,pdf:true}},now);
 assert.equal(writes,0);assert.equal(result?.registered,0);assert.equal(result?.state,"REVIEW_REQUIRED");
});

test("single approved ETTN persists only that manifest entry; stale fingerprint and other tenant fail",async()=>{
 const {db,sql,lease,now}=await fixture();
 sql.exec("ALTER TABLE accounting_documents ADD COLUMN id TEXT; ALTER TABLE accounting_documents ADD COLUMN issue_date TEXT; ALTER TABLE accounting_documents ADD COLUMN document_no TEXT; ALTER TABLE accounting_documents ADD COLUMN raw_metadata TEXT; ALTER TABLE accounting_documents ADD COLUMN record_scope TEXT; CREATE TABLE file_hub_relations(main_company_slug TEXT,file_asset_id TEXT,entity_type TEXT,entity_id TEXT,relation_type TEXT); CREATE TABLE file_hub_assets(id TEXT,main_company_slug TEXT,extension TEXT,status TEXT);");
 const first=crypto.randomUUID(),second=crypto.randomUUID();
 const job=await queueOfficeReadJob(db,"firm-a",{from:"2026-12-14",to:"2026-12-14",sources:["INVOICE_OUT"]},now);
 const company=(await officeReadTick(db,lease,null,now))!,page=(await officeReadTick(db,lease,{...company,ok:true,companyVerified:true},now))!;
 await officeReadTick(db,lease,{...page,ok:true,total:2,ids:[first,second]},now);
 const report=(await getOfficeReadDifference(db,"firm-a",now))!;assert.equal(report.counts.candidates,2);
 await assert.rejects(authorizeOfficeReadIntake(db,"firm-b",job!.id,report.fingerprint,now,{source:"INVOICE_OUT",ettn:second}),/READ_MANIFEST_REQUIRED/);
 await assert.rejects(authorizeOfficeReadIntake(db,"firm-a",job!.id,"stale",now,{source:"INVOICE_OUT",ettn:second}),/READ_DIFFERENCE_CHANGED/);
 await assert.rejects(authorizeOfficeReadIntake(db,"firm-a",job!.id,report.fingerprint,now,{source:"DISPATCH_OUT",ettn:second}),/READ_SELECTION_NOT_CANDIDATE/);
 assert.equal((await getOfficeReadJob(db,"firm-a",now))?.autoArchive,false);
 await authorizeOfficeReadIntake(db,"firm-a",job!.id,report.fingerprint,now,{source:"INVOICE_OUT",ettn:second});
 assert.deepEqual((await completedOfficeReadManifest(db,"firm-a",job!.id,now)).entries,[{source:"INVOICE_OUT",ettn:second}]);
 assert.equal(sql.prepare("SELECT count(*) n FROM accounting_documents").get()?.n,0);
});

test("strict single selection cannot replace a prior partial review tail",async()=>{
 const {db,sql,lease,now}=await fixture();
 sql.exec("ALTER TABLE accounting_documents ADD COLUMN id TEXT; ALTER TABLE accounting_documents ADD COLUMN issue_date TEXT; ALTER TABLE accounting_documents ADD COLUMN document_no TEXT; ALTER TABLE accounting_documents ADD COLUMN raw_metadata TEXT; ALTER TABLE accounting_documents ADD COLUMN record_scope TEXT; CREATE TABLE file_hub_relations(main_company_slug TEXT,file_asset_id TEXT,entity_type TEXT,entity_id TEXT,relation_type TEXT); CREATE TABLE file_hub_assets(id TEXT,main_company_slug TEXT,extension TEXT,status TEXT);");
 const ettn=crypto.randomUUID(),scope="ISNET_OFFICE_INTAKE_V1",id=scope+":firm-a",stamp=new Date(now).toISOString(),held=JSON.stringify({id:crypto.randomUUID(),state:"REVIEW_REQUIRED",haltReason:"INTAKE_PARTIAL_REVIEW",cursor:1,entries:[{source:"INVOICE_IN",ettn:crypto.randomUUID()},{source:"INVOICE_IN",ettn:crypto.randomUUID()}],registered:1,existing:0,failed:1,expiresAt:now+60000,updatedAt:now});
 sql.prepare("INSERT INTO json_store VALUES(?,?,?,?,?,?,?)").run(id,scope,"firm-a",id,held,stamp,stamp);
 const j=await queueOfficeReadJob(db,"firm-a",{from:"2026-12-14",to:"2026-12-14",sources:["INVOICE_OUT"]},now);
 const company=(await officeReadTick(db,lease,null,now))!,page=(await officeReadTick(db,lease,{...company,ok:true,companyVerified:true},now))!;
 await officeReadTick(db,lease,{...page,ok:true,total:1,ids:[ettn]},now);
 const diff=(await getOfficeReadDifference(db,"firm-a",now))!;
 await assert.rejects(authorizeOfficeReadIntake(db,"firm-a",j.id,diff.fingerprint,now,{source:"INVOICE_OUT",ettn}),/READ_JOB_ALREADY_RUNNING/);
 assert.equal(sql.prepare("SELECT data FROM json_store WHERE id=?").get(id)?.data,held);
 assert.equal((await getOfficeReadJob(db,"firm-a",now))?.autoArchive,false);
});

test("independent source-period scopes, same-scope lock, and manifest isolation through real SQLite",async()=>{
 const {db,lease,now}=await fixture();
 const incoming={from:"2026-12-14",to:"2026-12-14",sources:["DISPATCH_IN"]};
 const outgoing={from:"2026-12-14",to:"2026-12-14",sources:["INVOICE_OUT"]};
 const a=(await queueOfficeReadJob(db,"firm-a",incoming,now))!;
 const b=(await queueOfficeReadJob(db,"firm-a",outgoing,now+1))!;
 assert.notEqual(a.id,b.id);
 await assert.rejects(queueOfficeReadJob(db,"firm-a",incoming,now+2),/READ_JOB_ALREADY_RUNNING/);
 const company=(await officeReadTick(db,lease,null,now+2))!;
 assert.equal(company.jobId,a.id);
 const first=(await officeReadTick(db,lease,{...company,ok:true,companyVerified:true},now+3))!;
 const ettn=crypto.randomUUID();
 await officeReadTick(db,lease,{...first,ok:true,total:1,ids:[ettn]},now+4);
 const other=(await officeReadTick(db,lease,null,now+5))!;
 assert.equal(other.jobId,b.id);
 const second=(await officeReadTick(db,lease,{...other,ok:true,companyVerified:true},now+6))!;
 await officeReadTick(db,lease,{...second,ok:true,total:0,ids:[]},now+7);
 assert.equal((await getOfficeReadJob(db,"firm-a",now+8,{jobId:a.id}))?.counts[0]?.read,1);
 assert.equal((await getOfficeReadJob(db,"firm-a",now+8,{scope:{from:incoming.from,to:incoming.to,sources:["DISPATCH_IN"]}}))?.id,a.id);
 assert.equal((await getOfficeReadJob(db,"firm-a",now+8,{jobId:b.id}))?.counts[0]?.read,0);
 assert.equal(await getOfficeReadJob(db,"firm-b",now+8,{jobId:a.id}),null);
 assert.deepEqual((await completedOfficeReadManifest(db,"firm-a",a.id,now+8)).entries,[{source:"DISPATCH_IN",ettn}]);
});

test("one conflicting ETTN is isolated while other page candidates proceed",async()=>{
 const {db,sql,lease,now}=await fixture();
 const ids=[crypto.randomUUID(),crypto.randomUUID(),crypto.randomUUID()];
 const q=sql.prepare("INSERT INTO accounting_documents VALUES('firm-a',?,?,?,NULL,'xml','pdf',NULL)");
 q.run(ids[0],"INCOMING","GELEN_FATURA");q.run(ids[0],"INCOMING","GELEN_FATURA");
 q.run(ids[1],"OUTGOING","GIDEN_FATURA");
 const j=await queueOfficeReadJob(db,"firm-a",{from:"2026-12-14",to:"2026-12-14",sources:["INVOICE_IN"]},now);
 const first=(await officeReadTick(db,lease,null,now))!;
 const next=(await officeReadTick(db,lease,{...first,ok:true,companyVerified:true},now))!;
 await officeReadTick(db,lease,{...next,ok:true,total:3,ids},now);
 const pub=await getOfficeReadJob(db,"firm-a",now,{jobId:j.id});
 assert.equal(pub?.state,"COMPLETE");assert.equal(pub?.counts[0]?.conflicts,2);assert.equal(pub?.counts[0]?.missing,1);
 assert.deepEqual((await completedOfficeReadManifest(db,"firm-a",j.id,now)).entries,[{source:"INVOICE_IN",ettn:ids[2]}]);
 assert.equal(sql.prepare("SELECT count(*) n FROM accounting_documents").get()?.n,3);
});

test("clock simulation executes real source reports for four rotations; measured source gaps include work time, no overwrite or duplicate candidates",async()=>{
 const {db,sql,now,device}=await fixture(),minute=60000,gap=4*minute,work=2000;
 await saveOfficeAutomation(db,"firm-a",{enabled:true,autoArchive:true,startDate:"2026-12-01"},now);
 const srcs=OFFICE_AUTOMATION_POLICY.directSources,ids=new Map<string,string>(),events:Record<string,number[]>={},last=new Map<string,string>();
 for(const source of new Set(srcs)){const id=crypto.randomUUID();ids.set(source,id);const direction=source.endsWith("_IN")?"INCOMING":"OUTGOING",kind=source.startsWith("DISPATCH")?"IRSALIYE":source==="ARCHIVE_OUT"?"ARSIV":"FATURA";sql.prepare("INSERT INTO accounting_documents VALUES('firm-a',?,?,?,NULL,'xml','pdf',NULL)").run(id,direction,kind)}
 let t=now;
 for(let i=0;i<20;i++){
  const lease=(await heartbeatOfficeDevice(db,device,t)).lease!;
  const j=(await maybeQueueOfficeScheduledRead(db,"firm-a",null,t,lease,true))!;assert.ok(j);
  const source=srcs[i%srcs.length]!;assert.equal(j.counts[0]?.source,source);
  (events[source]??=[]).push(t);
  for(const [other,id] of last)if(other!==source)assert.equal((await getOfficeReadJob(db,"firm-a",t,{jobId:id}))?.id,id);
  const c=(await officeReadTick(db,lease,null,t))!;
  const page=(await officeReadTick(db,lease,{...c,ok:true,companyVerified:true},t+1000))!;
  const report={...page,ok:true,total:1,ids:[ids.get(source)!]};
  await officeReadTick(db,lease,report,t+work);
  await officeReadTick(db,lease,report,t+work);
  const done=(await getOfficeReadJob(db,"firm-a",t+work,{jobId:j.id}))!;
  assert.equal(done.counts[0]?.matched,1);assert.equal(done.counts[0]?.missing,0);
  assert.equal((await completedOfficeReadManifest(db,"firm-a",j.id,t+work)).entries.length,0);
  assert.equal(await settleOfficeAutoArchive(db,lease,j.id,"NOTHING","",t+work),true);
  last.set(source,j.id);
  assert.equal(await maybeQueueOfficeScheduledRead(db,"firm-a",null,t+work+gap-1,undefined,true),null);
  t+=work+gap;
 }
 const observed=Object.fromEntries(Object.entries(events).map(([source,ts])=>[source,{queries:ts.length,maxGapSeconds:Math.max(...ts.slice(1).map((x,i)=>(x-ts[i]!)/1000))}]));
 for(const source of ["INVOICE_IN","DISPATCH_IN","INVOICE_OUT","DISPATCH_OUT","ARCHIVE_OUT"]){
  assert.equal(observed[source]?.queries,4);
  assert.equal(observed[source]?.maxGapSeconds,1210);
  assert.ok(observed[source]!.maxGapSeconds<=1800);
 }
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM accounting_documents").get()?.n,5);
 assert.equal(OFFICE_AUTOMATION_POLICY.directIdealMaxSourceGapMinutes.INVOICE_IN,20);
 assert.equal(OFFICE_AUTOMATION_POLICY.directIdealMaxSourceGapMinutes.ARCHIVE_OUT,20);
 console.log("SOURCE_TIMING_PROOF",JSON.stringify({observed,workSeconds:2,minJobGapSeconds:240,providerCapacityVerified:false}));
});

test("clock simulation keeps the minimum gap after rate-limited retry, preserves other source receipts and excludes repeated ETTN",async()=>{
 const {db,sql,device,now}=await fixture();
 await saveOfficeAutomation(db,"firm-a",{enabled:true,autoArchive:true,startDate:"2026-12-01"},now);
 const lease=(await heartbeatOfficeDevice(db,device,now)).lease!,id=crypto.randomUUID();
 sql.prepare("INSERT INTO accounting_documents VALUES('firm-a',?,'INCOMING','GELEN_FATURA',NULL,'xml','pdf',NULL)").run(id);
 const j=(await maybeQueueOfficeScheduledRead(db,"firm-a",null,now,lease,true))!;
 const company=(await officeReadTick(db,lease,null,now))!,page=(await officeReadTick(db,lease,{...company,ok:true,companyVerified:true},now+1000))!;
 const failure={...page,ok:false,error:"NETWORK_RATE_LIMIT",diagnostic:{phase:"SOAP_HTTP",httpStatus:429}};
 assert.equal(await officeReadTick(db,lease,failure,now+2000),null);
 const wait=(await getOfficeReadJob(db,"firm-a",now+2000,{jobId:j.id}))!.retry!;
 assert.equal(wait.code,"NETWORK_RATE_LIMIT");assert.equal(wait.attempts,1);assert.equal(wait.nextAt,now+12000);
 assert.equal(await officeReadTick(db,lease,failure,wait.nextAt-1),null);
 assert.equal(await maybeQueueOfficeScheduledRead(db,"firm-a",null,wait.nextAt-1,lease,true),null);
 const retry=(await officeReadTick(db,lease,failure,wait.nextAt))!;assert.notEqual(retry.attemptId,page.attemptId);assert.equal(retry.jobId,j.id);assert.equal(retry.source,"INVOICE_IN");
 const replay=(await officeReadTick(db,lease,{...page,ok:true,total:1,ids:[id]},wait.nextAt+1))!;
 assert.equal(replay.attemptId,retry.attemptId);
 const doneAt=wait.nextAt+2000;
 await officeReadTick(db,lease,{...retry,ok:true,total:1,ids:[id]},doneAt);
 assert.equal((await completedOfficeReadManifest(db,"firm-a",j.id,doneAt)).entries.length,0);
 assert.equal(await settleOfficeAutoArchive(db,lease,j.id,"NOTHING","",doneAt),true);
 const gap=OFFICE_AUTOMATION_POLICY.directIntervalMinutes*60000;
 assert.equal(await maybeQueueOfficeScheduledRead(db,"firm-a",null,doneAt+gap-1,undefined,true),null);
 const t=doneAt+gap,l=(await heartbeatOfficeDevice(db,device,t)).lease!;
 const next=(await maybeQueueOfficeScheduledRead(db,"firm-a",null,t,l,true))!;
 assert.equal(next.counts[0]?.source,"DISPATCH_IN");assert.equal((await getOfficeReadJob(db,"firm-a",t,{jobId:j.id}))?.counts[0]?.matched,1);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM accounting_documents").get()?.n,1);
 console.log("RATE_LIMIT_RETRY_PROOF",JSON.stringify({source:"INVOICE_IN",httpStatus:429,retryWaitSeconds:10,oldReportIgnored:true,afterCompletionGapSeconds:240,nextSource:"DISPATCH_IN",duplicateCandidates:0,providerLimitVerified:false}));
});

test("operator bulk approval retains route tenant and write permission plus explicit confirmation gates",()=>{
 const route=readFileSync(new URL("./isnet-office-routes.ts",import.meta.url),"utf8");
 const post=route.slice(route.indexOf('app.post("/api/isnet/office/read-job"'),route.indexOf('app.get("/api/isnet/office/status"'));
 assert.match(post,/!user\|\|!accountingTenantReadAllowed\(user,candidates\[0\]!\)\|\|!accountingAccess\(user,"POST",c.req.path\)/);
 const approve=post.slice(post.indexOf('if(body?.action==="APPROVE_DIFFERENCE"'));
 assert.match(approve,/!accountingAccess\(user,"POST","\/api\/isnet\/office\/archive-job"\)\|\|body.confirm!==true/);
 assert.match(approve,/authorizeOfficeReadIntake\(c.env.DB,tenant,body.jobId,body.fingerprint/);
});

test("real accounting policy denies read-only users, cross-tenant approval and mixed tenant inputs",()=>{
 const readOnly={role:"ACCOUNTING",mainCompanySlug:"firm-a",permissions:[{moduleKey:"MUHASEBE",canView:true,canCreate:false}]};
 const writer={...readOnly,permissions:[{moduleKey:"MUHASEBE",canView:true,canCreate:true}]};
 assert.equal(accountingAccess(readOnly,"GET","/api/isnet/office/read-job"),true);
 for(const path of ["/api/isnet/office/read-job","/api/isnet/office/archive-job"]){assert.equal(accountingAccess(readOnly,"POST",path),false);assert.equal(accountingAccess(writer,"POST",path),true)}
 assert.equal(accountingTenantReadAllowed(writer,"firm-a"),true);assert.equal(accountingTenantReadAllowed(writer,"firm-b"),false);
 assert.equal(accountingTenantCandidates("firm-a","firm-b",{mainCompanySlug:"firm-a"}).length,2);
});

test("manual approval survives same-scope query refresh, cold lookup and next receipt; concurrent approval and replay fail closed",async()=>{
 const {db,sql,lease,now}=await fixture(),tenant="firm-a";
 sql.exec("ALTER TABLE accounting_documents ADD COLUMN id TEXT; ALTER TABLE accounting_documents ADD COLUMN issue_date TEXT; ALTER TABLE accounting_documents ADD COLUMN document_no TEXT; ALTER TABLE accounting_documents ADD COLUMN raw_metadata TEXT; ALTER TABLE accounting_documents ADD COLUMN record_scope TEXT; CREATE TABLE file_hub_relations(main_company_slug TEXT,file_asset_id TEXT,entity_type TEXT,entity_id TEXT,relation_type TEXT); CREATE TABLE file_hub_assets(id TEXT,main_company_slug TEXT,extension TEXT,status TEXT);");
 await saveOfficeAutomation(db,tenant,{enabled:true,autoArchive:false,startDate:"2026-12-01"},now);
 const req={from:"2026-12-14",to:"2026-12-15",sources:["INVOICE_IN"]},a=crypto.randomUUID(),b=crypto.randomUUID();
 async function query(ids:string[]){
  const j=(await queueOfficeReadJob(db,tenant,req,now))!,c=(await officeReadTick(db,lease,null,now))!,t=(await officeReadTick(db,lease,{...c,ok:true,companyVerified:true},now))!;
  await officeReadTick(db,lease,{...t,ok:true,total:ids.length,ids},now);return j.id;
 }
 const first=await query([a]),diff=await getOfficeReadDifference(db,tenant,now,{jobId:first});
 const expired=now+30*60*1000+1;
 assert.equal(await officeApprovalDidNotStart(db,tenant,first,now),false);
 assert.equal(await officeApprovalDidNotStart(db,"other",first,expired),false);
 assert.equal(await officeApprovalDidNotStart(db,tenant,first,expired),true);
 const approved=await authorizeOfficeReadIntake(db,tenant,first,diff!.fingerprint,now);
 assert.equal(await officeApprovalDidNotStart(db,tenant,first,expired),false);
 assert.equal(approved?.approvedCount,1);assert.equal((await getOfficeManualApproval(db,tenant,now))?.id,first);
 await assert.rejects(authorizeOfficeReadIntake(db,tenant,first,diff!.fingerprint,now),/READ_MANIFEST_REQUIRED/);
 await assert.rejects(queueOfficeReadJob(db,tenant,req,now),/READ_JOB_ALREADY_RUNNING/);
 await maybeQueueOfficeDirectIntake(db,lease,now);
 const firstReceipt=await getOfficeIntakeJob(db,tenant,now,first);assert.equal(firstReceipt?.queryId,first);
 const second=await query([b]);assert.notEqual(second,first);
 assert.equal((await getOfficeReadJob(db,tenant,now,{jobId:first}))?.id,first);
 assert.equal((await getOfficeManualApproval(db,tenant,now))?.id,first);
 const diff2=await getOfficeReadDifference(db,tenant,now,{jobId:second});
 await assert.rejects(authorizeOfficeReadIntake(db,tenant,second,diff2!.fingerprint,now),/READ_JOB_ALREADY_RUNNING/);
 assert.equal((await getOfficeIntakeJob(db,tenant,now,first))?.id,firstReceipt?.id);
 // Simulate the already-tested terminal ingest receipt at the DB boundary.
 sql.prepare("UPDATE json_store SET data=json_set(data,'$.state','COMPLETE','$.cursor',1,'$.registered',1,'$.pdf',1) WHERE id=?").run("ISNET_OFFICE_INTAKE_V1:"+tenant);
 const completed=await getOfficeIntakeJob(db,tenant,now,first);
 await authorizeOfficeReadIntake(db,tenant,second,diff2!.fingerprint,now);await maybeQueueOfficeDirectIntake(db,lease,now);
 const newReceipt=await getOfficeIntakeJob(db,tenant,now,second);
 assert.notEqual(newReceipt?.id,completed?.id);assert.equal(newReceipt?.queryId,second);
 assert.deepEqual(await getOfficeIntakeJob(db,tenant,now,first),completed);
 assert.equal((await getOfficeManualApproval(db,tenant,now,first))?.id,first);
 assert.equal(await getOfficeIntakeJob(db,"firm-b",now,first),null);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM accounting_documents").get()?.n,0);
});
 
test("stale partial manual check does not starve the direct scheduler or overwrite its receipt",async()=>{
 const {db,sql,lease,now}=await fixture();
 const day=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
 await saveOfficeAutomation(db,"firm-a",{enabled:true,autoArchive:false,startDate:day},now);
 const manual=await queueOfficeReadJob(db,"firm-a",{from:day,to:day,sources:["INVOICE_OUT","ARCHIVE_OUT"]},now);
 const row=sql.prepare("SELECT data FROM json_store WHERE scope='ISNET_OFFICE_READ_V1'").get()!;
 const j=JSON.parse(String(row.data));
 j.companyVerified=true;j.state="REVIEW_REQUIRED";
 j.counts=j.counts.map((c:any)=>c.source==="ARCHIVE_OUT"?{...c,total:0,complete:true}:{...c,error:"PROVIDER_READ_FAILED"});
 sql.prepare("UPDATE json_store SET data=? WHERE scope='ISNET_OFFICE_READ_V1'").run(JSON.stringify(j));
 const raw=JSON.stringify(j);
 assert.equal(await maybeQueueOfficeScheduledRead(db,"firm-a",null,now+1000,undefined,true),null);
 const later=now+3*60*60*1000;
 const fresh=(await heartbeatOfficeDevice(db,(await fixture()).device,later)).lease!;
 const launched=await maybeQueueOfficeScheduledRead(db,"firm-a",null,later,fresh,true);
 assert.deepEqual(launched?.counts.map(c=>c.source),["INVOICE_IN"]);
 assert.equal(launched?.autoArchive,false);
 assert.equal((await getOfficeReadJob(db,"firm-a",later,{jobId:manual.id}))?.state,"REVIEW_REQUIRED");
 assert.equal(sql.prepare("SELECT data FROM json_store WHERE json_extract(data,'$.id')=?").get(manual.id)?.data,raw);
 assert.equal(await maybeQueueOfficeScheduledRead(db,"firm-a",null,later+1,fresh,true),null);
});