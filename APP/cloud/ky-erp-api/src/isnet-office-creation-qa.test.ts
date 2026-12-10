import test from "node:test";import assert from "node:assert/strict";
// @ts-expect-error native mjs has no declaration file
import {runOfficeCreationQa} from "../../../../TOOLS/isnet/office-creation-qa.mjs";
const from="2026-12-09T08:00:00.000Z",to="2026-12-09T09:00:00.000Z",tax="1234567890";
const env={KYERP_ISNET_QA_TAX_CODE:tax},clock=()=>Date.parse("2026-12-10T15:00:00Z");
test("explicit bounded QA, no requests without valid consent and local identity",async()=>{
 let calls=0;const probe=async()=>{calls++;throw Error("should not run")};
 for(const [args,e] of [[["--send",from,to],env],[["--read-only",from,to],{}],[["--read-only",from,"2026-12-12T09:00:00.000Z"],env],[["--read-only",from,to,tax],env]] as [string[],Record<string,string>][])assert.equal((await runOfficeCreationQa(args,e,{probe,clock})).state,"INPUT_INVALID");
 assert.equal(calls,0);
});
test("both sources independently verified; no identity or raw provider data in receipt",async()=>{
 const seen:string[]=[];const probe=async(input:any)=>{seen.push(input.source);assert.equal(input.taxCode,tax);return {ok:true,source:input.source,companyVerified:true,fromUtc:from,toUtc:to,total:1,pages:1,olderIssueDates:1,ids:[tax]}};
 const result=await runOfficeCreationQa(["--read-only",from,to],env,{probe,clock});assert.deepEqual(seen,["INVOICE_IN","DISPATCH_IN"]);assert.equal(result.state,"CONTRACT_SAMPLE_VERIFIED");assert.equal(result.arrivalSemanticsVerified,false);assert.equal(result.productionSwitchAuthorized,false);assert.doesNotMatch(JSON.stringify(result),new RegExp(tax));
});
test("empty or failed source never implies full acceptance; other source still checked",async()=>{
 const empty=async(input:any)=>({ok:true,source:input.source,companyVerified:true,fromUtc:from,toUtc:to,total:0,pages:1,olderIssueDates:0});
 assert.equal((await runOfficeCreationQa(["--read-only",from,to],env,{probe:empty,clock})).state,"NONEMPTY_SAMPLE_REQUIRED");
 const failed=async(input:any)=>input.source==="INVOICE_IN"?{ok:false,error:"NETWORK_TIMEOUT",diagnostic:{secret:tax}}:empty(input);
 const r=await runOfficeCreationQa(["--read-only",from,to],env,{probe:failed,clock});assert.equal(r.state,"REVIEW_REQUIRED");assert.equal(r.results.length,2);assert.equal(r.results[1]?.ok,true);assert.doesNotMatch(JSON.stringify(r),new RegExp(tax));
});
