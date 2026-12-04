import test from "node:test";
import assert from "node:assert/strict";
import {scopeRequestFor,submitScopeRequest} from "./isnetScopeRequest.js";
test("continuation never restarts a saved scan",()=>{assert.deepEqual(scopeRequestFor({state:"SCANNING",proofId:"p"},"r"),{action:"VERIFY_SCOPE",requestId:"r",expectedProofId:"p",restart:false})});
test("timeout or 5xx reads durable result without issuing another POST",async()=>{for(const error of ["Timeout","503"]){let reads=0,posts=0;const result=await submitScopeRequest({uuid:()=>"r",read:async()=>++reads===1?null:{proofId:"p",state:"SCANNING",requestId:"r"},post:async()=>{posts++;throw Error(error)}});assert.equal(posts,1);assert.equal(reads,2);assert.equal(result.observed,true);assert.equal(result.scope.proofId,"p")}});
test("unavailable state prevents creating a new scan",async()=>{let posts=0;await assert.rejects(submitScopeRequest({uuid:()=>"r",read:async()=>{throw Error("503")},post:async()=>{posts++}}));assert.equal(posts,0)});
