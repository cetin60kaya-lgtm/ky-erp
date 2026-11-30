import assert from "node:assert/strict";
import test from "node:test";
import { securityReviewScope, securityReviewFindings, securityAiPrompt, buildSecurityReview } from "./security-review-core.ts";
test("security review scopes never fall back to system for absent firm or user",()=>{
  assert.deepEqual(securityReviewScope({type:"COMPANY",companySlug:"a"}),{sql:" AND main_company_slug=?",binds:["a"]});
  assert.deepEqual(securityReviewScope({type:"SELF",userId:"u"}).binds,["u","u"]);
  assert.throws(()=>securityReviewScope({type:"COMPANY"}));
  assert.throws(()=>securityReviewScope({type:"SELF"}));
  assert.deepEqual(securityReviewScope({type:"SYSTEM",companySlug:"a"}).binds,["a"]);
});
test("advisory thresholds and AI numeric allowlist",()=>{
  const counts={total:8,failed:5,denied:1,suspicious:1,privileged:1,revoked:0};
  assert.equal(securityReviewFindings(counts).length,4);
  assert.deepEqual(securityReviewFindings({...counts,failed:0,denied:0,suspicious:0,privileged:0}),[]);
  assert.equal(securityAiPrompt({counts}),JSON.stringify(counts));
});
test("review database query binds scoped firm and reports source failure",async()=>{
  const binds:unknown[]=[];
  const db={prepare:(sql:string)=>({bind:(...v:unknown[])=>{assert.match(sql,/AND main_company_slug=\?/);binds.push(...v);return{first:async()=>({total:2,failed:1,denied:0,suspicious:0,privileged:1,revoked:0})}}})};
  const result=await buildSecurityReview(db,{type:"COMPANY",companySlug:"test-firm"},new Date("2026-11-30T00:00:00Z"));
  assert.deepEqual(binds,["2026-11-29T00:00:00.000Z","2026-11-30T00:00:00.000Z","test-firm"]);
  assert.equal(result.findings[0].code,"PRIVILEGED_CHANGE");
  await assert.rejects(()=>buildSecurityReview({prepare:()=>({bind:()=>({first:async()=>null})})},{type:"SYSTEM"}));
});
