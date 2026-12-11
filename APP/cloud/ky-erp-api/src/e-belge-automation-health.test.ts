import test from "node:test";
import assert from "node:assert/strict";
import {projectAutomationHealth,readAutomationHealth} from "./e-belge-automation-health.ts";
type R=Parameters<typeof projectAutomationHealth>[0][number];
const now=1800000000000,prep="ISNET_PROD_PREPARATION_V1",send="ISNET_PROD_SEND_CLAIM_V1";
const row=(id:string,scope:string,status:string,patch:Partial<R>={}):R=>({scope,draftId:id,status,expiresAt:now+1000,reconcileState:null,version:1,currentVersion:1,draftState:"CHECKED",dueDate:null,sourceRequired:0,sourceProof:0,kind:"E_FATURA",finalVerified:0,canonicalIntake:0,pdfVerified:0,sourceVerified:0,...patch});
test("operational projection separates preflight, approval, dispatch, uncertainty and readback",()=>{
 const result=projectAutomationHealth([row("a",prep,"QUEUED"),row("b",prep,"READY_FOR_APPROVAL"),row("c",send,"READY"),row("d",send,"DISPATCHED"),row("e",send,"DISPATCHED",{expiresAt:now-90000}),row("f",send,"PROVIDER_ACCEPTED"),row("g",prep,"QUEUED",{expiresAt:now}),row("h",send,"PROVIDER_ACCEPTED",{reconcileState:"COMPLETE",finalVerified:1,canonicalIntake:1,pdfVerified:1}),row("i",send,"PROVIDER_ACCEPTED",{reconcileState:"COMPLETE"})],now);
 assert.deepEqual(result.counts,{validating:1,approval:1,queued:1,dispatched:1,reconciling:1,review:2,expired:1,complete:1});
});
test("claim dominates preparation, stale drafts and incomplete source/vade never appear approval-ready",()=>{
 const r=projectAutomationHealth([row("a",prep,"READY_FOR_APPROVAL"),row("a",send,"READY"),row("b",prep,"READY_FOR_APPROVAL",{currentVersion:2}),row("c",prep,"READY_FOR_APPROVAL",{dueDate:"2027-01-01"}),row("d",prep,"READY_FOR_APPROVAL",{sourceRequired:1}),row("e",prep,"READY_FOR_APPROVAL",{kind:"E_ARSIV"}),row("f",send,"PROVIDER_ACCEPTED",{reconcileState:"COMPLETE",sourceProof:1,finalVerified:1,canonicalIntake:1,pdfVerified:1})],now);
 assert.equal(r.counts?.queued,1);assert.equal(r.counts?.approval,0);assert.equal(r.counts?.review,4);
});
test("bounded scan never reports fabricated zeros; read failure and tenant mismatch fail closed",async()=>{
 assert.equal(projectAutomationHealth([row("a",send,"READY"),row("b",send,"READY")],now,1).counts,null);
 let sql="",args:unknown[]=[];
 const db={prepare:(q:string)=>{sql=q;return {bind:(...a:unknown[])=>{args=a;return {all:async()=>({success:true,results:[]})}}}}} as unknown as Parameters<typeof readAutomationHealth>[0];
 const result=await readAutomationHealth(db,"tenant-a",now);
 assert.equal(result.state,"VERIFIED");assert.equal(result.counts?.queued,0);
 assert.deepEqual(args,["tenant-a",prep,send,501]);assert.match(sql,/main_company_slug=\?/);assert.match(sql,/d.main_company_slug=j.main_company_slug/);assert.doesNotMatch(sql,/\b(?:UPDATE|INSERT|DELETE)\b/);
 await assert.rejects(readAutomationHealth(db," TENANT ",now),/AUTOMATION_SCOPE_REQUIRED/);
});
