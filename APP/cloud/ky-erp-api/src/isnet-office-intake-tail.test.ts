import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {continueIntakeTail,partialTailReady} from "./isnet-office-intake-jobs.ts";

test("partial hold resumes an untouched tail once, without changing the receipt or replaying a row",async()=>{
 const sql=new DatabaseSync(":memory:");
 try{
 sql.exec("CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,data TEXT,updated_at TEXT); CREATE TABLE main_companies(slug TEXT,tax_number TEXT,is_active INTEGER); INSERT INTO main_companies VALUES ('fixture','0000000000',1)");
 const db={prepare:(s:string)=>({bind:(...args:string[])=>({
  first:async()=>sql.prepare(s).get(...args),all:async()=>({results:sql.prepare(s).all(...args)}),
  run:async()=>({meta:sql.prepare(s).run(...args)})})})} as unknown as Cloudflare.Env["DB"];
 const entries=["ok","hold","next"].map(ettn=>({source:"INVOICE_IN" as const,ettn}));
 const code="INTAKE_PARTIAL_REVIEW";
 const job={id:"j",queryId:"q",from:"2026-12-01",to:"2026-12-13",entries,cursor:2,state:"REVIEW_REQUIRED" as const,
  expiresAt:5000,updatedAt:1000,registered:1,existing:0,failed:1,pdf:1,pdfPending:0,failureCodes:{[code]:1},haltReason:code,
  taxHash:createHash("sha256").update("0000000000").digest("hex"),documentReviews:[{...entries[1]!,code,reasons:[]}]};
 assert.ok(partialTailReady(job,1500));
 for(const delta of [{claim:{id:"a",at:1}},{haltReason:"INTAKE_RESULT_UNCERTAIN"},{canary:true},{cursor:3},{expiresAt:1499},{documentReviews:[]},{entries:[...entries,entries[0]!]}])assert.ok(!partialTailReady({...job,...delta},1500));
 sql.prepare("INSERT INTO json_store VALUES(?,?,?,?,NULL)").run("ISNET_OFFICE_INTAKE_V1:fixture","ISNET_OFFICE_INTAKE_V1","fixture",JSON.stringify(job));
 const resume=()=>continueIntakeTail(db,"fixture","j",2,1500);
 await assert.rejects(continueIntakeTail(db,"other","j",2,1500));
 await assert.rejects(continueIntakeTail(db,"fixture","j",1,1500));
 sql.exec("INSERT INTO json_store VALUES('block','ISNET_OFFICE_READ_V1','fixture','{\"state\":\"RUNNING\"}',NULL)");
 await assert.rejects(resume());
 sql.exec("DELETE FROM json_store WHERE id='block'");
 const results=await Promise.allSettled([resume(),resume()]);
 assert.equal(results.filter(r=>r.status==="fulfilled").length,1,JSON.stringify(results));
 const saved=JSON.parse(String(sql.prepare("SELECT data FROM json_store").get()!.data));
 assert.equal(saved.id,"j");assert.equal(saved.state,"QUEUED");assert.equal(saved.cursor,2);
 assert.deepEqual(saved.entries,entries);assert.deepEqual(saved.documentReviews,job.documentReviews);
 await assert.rejects(resume());
 }finally{sql.close()}
});
