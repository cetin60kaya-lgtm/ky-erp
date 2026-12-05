import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readMatchJob,startMatchJob,stepMatchJob,closeReviewedMatchJob,MATCH_JOB_SCOPE} from "./e-belge-reconciliation-job.ts";
function fixture(){
 const sql=new DatabaseSync(":memory:");sql.exec("CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,file_name TEXT,data TEXT,created_at TEXT,updated_at TEXT)");
 const db={prepare(q:string){return{bind(...args:any[]){return{q,args,async first(){return sql.prepare(q).get(...args)??null},async run(){return {meta:{changes:sql.prepare(q).run(...args).changes}}}}}}},async batch(stmts:any[]){sql.exec("BEGIN IMMEDIATE");try{const out=stmts.map(st=>({meta:{changes:sql.prepare(st.q).run(...st.args).changes}}));sql.exec("COMMIT");return out}catch(e){sql.exec("ROLLBACK");throw e}}} as unknown as Cloudflare.Env["DB"];
 return {sql,db};
}
test("durable batch start is idempotent, concurrent step has one write, stale cursor never replays, history survives",async()=>{
 const {db,sql}=fixture();try{
 const input={requestId:crypto.randomUUID(),expectedJobId:null};const start=()=>startMatchJob(db,"tenant",input,async()=>["d1","d2"]);
 const [a,b]=await Promise.all([start(),start()]);assert.equal(a?.jobId,b?.jobId);assert.equal(a?.total,2);assert.equal(await readMatchJob(db,"other"),null);
 let count=0;const run=async()=>{count++;return{status:"MATCHED"}};
 const step=()=>stepMatchJob(db,"tenant",{jobId:a!.jobId,expectedCursor:0},run);
 await Promise.all([step(),step()]);assert.equal(count,1);assert.equal((await readMatchJob(db,"tenant"))?.completed,1);
 await step();assert.equal(count,1);
 const done=await stepMatchJob(db,"tenant",{jobId:a!.jobId,expectedCursor:1},run);assert.equal(done?.state,"COMPLETE");assert.equal(count,2);
 assert.equal((await start())?.jobId,a?.jobId);
 const next=await startMatchJob(db,"tenant",{requestId:crypto.randomUUID(),expectedJobId:a!.jobId},async()=>["d3"]);
 assert.notEqual(next?.jobId,a?.jobId);assert.equal(sql.prepare("SELECT COUNT(*) n FROM json_store WHERE scope=?").get(MATCH_JOB_SCOPE+"_HISTORY")?.n,1);
 }finally{sql.close()}
});
test("uncertain partial result stops without replay or a replacement start",async()=>{
 const {db,sql}=fixture();try{
 const a=await startMatchJob(db,"tenant",{requestId:crypto.randomUUID(),expectedJobId:null},async()=>["d1","d2"]);
 let writes=0;const run=async()=>{writes++;throw Error("uncertain after write")};
 const result=await stepMatchJob(db,"tenant",{jobId:a!.jobId,expectedCursor:0},run);
 assert.equal(result?.state,"REVIEW_REQUIRED");assert.equal(result?.remaining,1);assert.equal(result?.results[0]?.code,"RECONCILE_OUTCOME_REVIEW");
 await stepMatchJob(db,"tenant",{jobId:a!.jobId,expectedCursor:1},run);assert.equal(writes,1);
 assert.equal((await startMatchJob(db,"tenant",{requestId:crypto.randomUUID(),expectedJobId:a!.jobId},async()=>["d3"]))?.jobId,a?.jobId);
 }finally{sql.close()}
});
test("lost result checkpoint leaves claim inspectable; time expiry does not replay",async()=>{
 const {db,sql}=fixture();try{
 const now=Date.now();const a=await startMatchJob(db,"tenant",{requestId:crypto.randomUUID(),expectedJobId:null},async()=>["d1"],()=>now);
 const row=sql.prepare("SELECT data FROM json_store").get();const j=JSON.parse(String(row?.data));j.claim={id:crypto.randomUUID(),documentId:"d1",at:now};sql.prepare("UPDATE json_store SET data=?").run(JSON.stringify(j));
 assert.equal((await readMatchJob(db,"tenant",()=>now+1))?.state,"IN_PROGRESS");
 assert.equal((await readMatchJob(db,"tenant",()=>now+180001))?.state,"REVIEW_REQUIRED");
 const out=await stepMatchJob(db,"tenant",{jobId:a!.jobId,expectedCursor:0},async()=>{throw Error("must not replay")},()=>now+180001);
 assert.equal(out?.error,"RECONCILE_OUTCOME_UNCERTAIN");assert.equal(out?.completed,0);
 }finally{sql.close()}
});

test("only explicitly reviewed exact expired receipt can close; history preserves claim and no replay occurs",async()=>{
 const {db,sql}=fixture();try{
 const now=Date.now(),a=await startMatchJob(db,"tenant",{requestId:crypto.randomUUID(),expectedJobId:null},async()=>["d1","d2"],()=>now);
 const row=sql.prepare("SELECT data FROM json_store").get();const j=JSON.parse(String(row?.data));j.claim={id:crypto.randomUUID(),documentId:"d1",at:now};sql.prepare("UPDATE json_store SET data=?").run(JSON.stringify(j));
 const input={jobId:a!.jobId,expectedCursor:0,expectedProgressAt:now,confirmed:true};
 await assert.rejects(closeReviewedMatchJob(db,"tenant",input,"owner",()=>now+1));
 await assert.rejects(closeReviewedMatchJob(db,"tenant",{...input,confirmed:false},"owner",()=>now+180001));
 const closed=await closeReviewedMatchJob(db,"tenant",input,"owner",()=>now+180001);
 assert.equal(closed?.state,"CLOSED_REVIEW");assert.equal(closed?.completed,0);assert.equal(closed?.remaining,2);assert.equal(closed?.closedReview?.claim?.documentId,"d1");
 const next=await startMatchJob(db,"tenant",{requestId:crypto.randomUUID(),expectedJobId:a!.jobId},async()=>["d2"],()=>now+180002);assert.notEqual(next?.jobId,a?.jobId);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM json_store WHERE scope=?").get(MATCH_JOB_SCOPE+"_HISTORY")?.n,1);
 }finally{sql.close()}
});
