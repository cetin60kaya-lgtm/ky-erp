import test from "node:test";
import assert from "node:assert/strict";
import {recoveryRequestFor,submitRecoveryIntent} from "./isnetRecoveryRequest.js";
const old={id:"job",updatedAt:100,recovery:{id:"old",state:"REVIEW_REQUIRED"}},intent=recoveryRequestFor(old,null,()=>"request");
test("lost response reads persisted intent without repeating POST",async()=>{let posts=0;const r=await submitRecoveryIntent({intent,post:async()=>{posts++;throw Object.assign(Error("timeout"),{code:"REQUEST_TIMEOUT"})},read:async()=>({...old,updatedAt:101,recovery:{id:"request",state:"VERIFIED"}})});assert.equal(r.observed,true);assert.equal(posts,1)});
test("unchanged status does not claim success; explicit repeat uses same intent",async()=>{const r=await submitRecoveryIntent({intent,post:async()=>{throw Object.assign(Error("timeout"),{code:"REQUEST_TIMEOUT"})},read:async()=>old});assert.equal(r.observed,false);assert.equal(recoveryRequestFor(old,intent,()=>"new"),intent);assert.equal(recoveryRequestFor({...old,updatedAt:102},intent,()=>"new").requestId,"new")});
test("authorization rejection does not retry or convert to success",async()=>{let read=0;await assert.rejects(submitRecoveryIntent({intent,post:async()=>{throw Object.assign(Error("denied"),{status:403})},read:async()=>{read++;return old}}),/denied/);assert.equal(read,0)});
