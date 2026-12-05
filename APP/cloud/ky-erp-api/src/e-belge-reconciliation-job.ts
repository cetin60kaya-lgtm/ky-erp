// Durable tenant-scoped reconciliation run; no finance, source or document
// creation. A lost response must never blindly replay an ambiguous write.
type DB=Cloudflare.Env["DB"];
type Entry={documentId:string;status:string;code?:string};
// Old receipts stopped after saving a failed result and advancing the cursor.
// Such a checkpoint is safe to resume, unlike a live or uncertain claim.
const checkpointedReview=(j:Job)=>j.state==="REVIEW_REQUIRED"&&!j.claim&&j.cursor>0&&j.results.at(-1)?.status==="ERROR"&&j.results.at(-1)?.documentId===j.ids[j.cursor-1];
type Claim={id:string;documentId:string;at:number};
type Job={jobId:string;requestId:string;state:"RUNNING"|"COMPLETE"|"REVIEW_REQUIRED"|"CLOSED_REVIEW";ids:string[];cursor:number;results:Entry[];claim?:Claim;createdAt:number;lastProgressAt:number;error?:string;closedReview?:{actor:string;at:number;claim?:Claim;reason:string}};
export const MATCH_JOB_SCOPE="EBELGE_RECONCILE_JOB_V1";
const key=(tenant:string)=>MATCH_JOB_SCOPE+":"+tenant;
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const bad=(code:string)=>Object.assign(Error(code),{code});
const safeCode=(v:unknown)=>typeof v==="string"&&/^[A-Z][A-Z0-9_]{1,70}$/.test(v)?v:"RECONCILE_OUTCOME_REVIEW";
const stamp=(at:number)=>new Date(at).toISOString();
const MAX_DOCS=500,CLAIM_TTL=3*60*1000;
async function load(db:DB,tenant:string){
 const row=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(key(tenant),MATCH_JOB_SCOPE,tenant).first<{data:string}>();
 if(!row)return null;
 const j=JSON.parse(row.data) as Job;
 if(!uuid(j.jobId)||!uuid(j.requestId)||!Array.isArray(j.ids)||!Array.isArray(j.results)||!Number.isSafeInteger(j.cursor)||j.cursor<0||j.cursor>j.ids.length||j.results.length!==j.cursor||!["RUNNING","COMPLETE","REVIEW_REQUIRED","CLOSED_REVIEW"].includes(j.state)||(j.claim&&(j.claim.documentId!==j.ids[j.cursor]||!uuid(j.claim.id)||!Number.isFinite(j.claim.at))))throw bad("RECONCILE_JOB_INVALID");
 return {raw:row.data,job:j};
}
function view(j:Job|null,now:number){
 if(!j)return null;
 const stale=Boolean(j.claim&&now-j.claim.at>=CLAIM_TTL);
 const resumable=checkpointedReview(j);
 const state=stale?"REVIEW_REQUIRED":j.claim?"IN_PROGRESS":resumable?(j.cursor===j.ids.length?"COMPLETE":"RUNNING"):j.state;
 const failed=j.results.filter(row=>row.status==="ERROR").length;
 return {jobId:j.jobId,requestId:j.requestId,state,total:j.ids.length,completed:j.cursor,remaining:j.ids.length-j.cursor,failed,successful:j.cursor-failed,results:j.results,activeDocumentId:j.claim?.documentId||null,lastProgressAt:j.lastProgressAt,closedReview:j.closedReview??null,error:stale?"RECONCILE_OUTCOME_UNCERTAIN":resumable?null:j.error||null};
}
export async function readMatchJob(db:DB,tenant:string,clock=Date.now){return view((await load(db,tenant))?.job??null,clock())}
async function replace(db:DB,tenant:string,before:string,j:Job,at:number){
 const result=await db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data IS ?").bind(JSON.stringify(j),stamp(at),key(tenant),MATCH_JOB_SCOPE,tenant,before).run();
 return Number(result.meta?.changes)===1;
}
export async function startMatchJob(db:DB,tenant:string,input:{requestId:unknown;expectedJobId:unknown},select:()=>Promise<string[]>,clock=Date.now){
 if(!tenant||!uuid(input.requestId)||!(input.expectedJobId===null||uuid(input.expectedJobId)))throw bad("RECONCILE_REQUEST_REQUIRED");
 const before=await load(db,tenant),now=clock(),old=before?.job;
 // Repeated starts and a competing tab return the existing receipt. Only
 // an observed COMPLETE receipt plus a new explicit request can start again.
 if(old&&(old.requestId===input.requestId||!["COMPLETE","CLOSED_REVIEW"].includes(view(old,now)!.state)||old.claim))return view(old,now);
 if((old?.jobId??null)!==input.expectedJobId)throw bad("RECONCILE_JOB_REFRESH_REQUIRED");
 const ids=[...new Set(await select())];
 if(ids.length>MAX_DOCS||ids.some(id=>typeof id!=="string"||!id||id.length>160))throw bad("RECONCILE_DOCUMENT_LIMIT");
 const j:Job={jobId:crypto.randomUUID(),requestId:input.requestId,state:ids.length?"RUNNING":"COMPLETE",ids,cursor:0,results:[],createdAt:now,lastProgressAt:now};
 if(!before){
  const q=await db.prepare("INSERT OR IGNORE INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").bind(key(tenant),MATCH_JOB_SCOPE,tenant,key(tenant),JSON.stringify(j),stamp(now),stamp(now)).run();
  if(Number(q.meta?.changes)!==1)return readMatchJob(db,tenant,clock);
 }else{
  const history=key(tenant)+":"+old!.jobId;
  // A previous receipt survives new work. CAS and history write are one batch.
  const q=await db.batch([
   db.prepare("INSERT OR IGNORE INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) SELECT ?,?,main_company_slug,?,data,?,? FROM json_store WHERE id=? AND scope=? AND main_company_slug=? AND data IS ?").bind(history,MATCH_JOB_SCOPE+"_HISTORY",history,stamp(now),stamp(now),key(tenant),MATCH_JOB_SCOPE,tenant,before.raw),
   db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data IS ? AND EXISTS(SELECT 1 FROM json_store h WHERE h.id=? AND h.main_company_slug=? AND h.scope=? AND h.data IS ?)").bind(JSON.stringify(j),stamp(now),key(tenant),MATCH_JOB_SCOPE,tenant,before.raw,history,tenant,MATCH_JOB_SCOPE+"_HISTORY",before.raw)
  ]);
  if(Number(q[1]?.meta?.changes)!==1)return readMatchJob(db,tenant,clock);
 }
 return view(j,now);
}
export async function stepMatchJob(db:DB,tenant:string,input:{jobId:unknown;expectedCursor:unknown},run:(id:string)=>Promise<{status?:unknown;reason?:unknown}>,clock=Date.now){
 if(!uuid(input.jobId)||!Number.isSafeInteger(input.expectedCursor)||Number(input.expectedCursor)<0)throw bad("RECONCILE_REQUEST_REQUIRED");
 const record=await load(db,tenant);if(!record)throw bad("RECONCILE_JOB_REFRESH_REQUIRED");
 const j=record.job;
 if(j.jobId!==input.jobId||j.cursor!==input.expectedCursor||view(j,clock())?.state!=="RUNNING"||j.claim)return view(j,clock());
 const id=j.ids[j.cursor];if(!id)throw bad("RECONCILE_JOB_INVALID");
 if(checkpointedReview(j)){j.state="RUNNING";delete j.error;}
 j.claim={id:crypto.randomUUID(),documentId:id,at:clock()};
 if(!await replace(db,tenant,record.raw,j,clock()))return readMatchJob(db,tenant,clock);
 const claimedRaw=JSON.stringify(j);
 let result:Entry;
 try{
  const value=await run(id);
  result={documentId:id,status:safeCode(value.status),...(value.reason?{code:safeCode(value.reason)}:{})};
 }catch(e){
  const code=safeCode((e as {code?:unknown})?.code);
  // Quarantine this document in the durable receipt and move to the next
  // independent document. Never retry it within this receipt. If the receipt
  // write itself fails, the existing claim still fences further execution.
  result={documentId:id,status:"ERROR",code};
 }
 j.results.push(result);j.cursor++;delete j.claim;j.lastProgressAt=clock();
 if(j.state==="RUNNING"&&j.cursor===j.ids.length)j.state="COMPLETE";
 // Lost checkpoint after a possible write leaves the claim intact in D1.
 if(!await replace(db,tenant,claimedRaw,j,clock()))return readMatchJob(db,tenant,clock);
 return view(j,clock());
}

/** Explicit owner review closes the old receipt only. Never rerun the claimed
 * document, mark it matched, advance the cursor or change a financial row. */
export async function closeReviewedMatchJob(db:DB,tenant:string,input:{jobId:unknown;expectedCursor:unknown;expectedProgressAt:unknown;confirmed:unknown},actor:string,clock=Date.now){
 if(!actor||!uuid(input.jobId)||input.confirmed!==true||!Number.isSafeInteger(input.expectedCursor)||!Number.isSafeInteger(input.expectedProgressAt))throw bad("RECONCILE_REVIEW_CONFIRM_REQUIRED");
 const record=await load(db,tenant);if(!record)throw bad("RECONCILE_JOB_REFRESH_REQUIRED");
 const j=record.job,now=clock(),v=view(j,now)!;
 if(j.jobId!==input.jobId||j.cursor!==input.expectedCursor||j.lastProgressAt!==input.expectedProgressAt||v.state!=="REVIEW_REQUIRED")throw bad("RECONCILE_JOB_REFRESH_REQUIRED");
 j.closedReview={actor,at:now,...(j.claim?{claim:j.claim}:{}),reason:v.error||"RECONCILE_OUTCOME_REVIEW"};
 delete j.claim;j.state="CLOSED_REVIEW";j.lastProgressAt=now;
 if(!await replace(db,tenant,record.raw,j,now))throw bad("RECONCILE_JOB_REFRESH_REQUIRED");
 return view(j,now);
}
