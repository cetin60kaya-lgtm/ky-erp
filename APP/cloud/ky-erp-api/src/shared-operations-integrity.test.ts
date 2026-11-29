import test from "node:test";
import assert from "node:assert/strict";
import {aggregateLotUsage,productionRequestFingerprint,exactPositiveNumber} from "./boyahane-production-policy.ts";
import {model360CanonicalLineAudit} from "./model-360-document-lines-core.ts";
import {exactOperationTenant,boyahaneAccess} from "./operation-tenant-policy.ts";
test("Boyahane repeats same lot: aggregate usage and reject mixed product",()=>{
 const lines=[{lotId:"l",productId:"p",referenceGram:500},{lotId:"l",productId:"p",referenceGram:600}];
 const result=aggregateLotUsage(lines,2);assert.equal(result.ok,true);
 if(result.ok)assert.ok(Math.abs(result.lots.get("l")!.kg-2.2)<1e-9);
 assert.equal(aggregateLotUsage([lines[0],{...lines[1],productId:"q"}],1).ok,false);
 assert.equal(exactPositiveNumber(true),null);assert.equal(exactPositiveNumber(-1),null);
 assert.notEqual(productionRequestFingerprint({jobId:"j"},lines,1),productionRequestFingerprint({jobId:"j"},lines,2));
});
test("Model 360 obeys same verified accounting policy as Imalat",()=>{
 const row={document_id:"d",line_id:"l",model_id:"m",link_count:1,document_type:"INVOICE",direction:"OUTGOING",party_company_id:"c",document_status:"APPROVED",record_scope:"OFFICIAL",quantity:10,unit_code:"C62"};
 assert.equal(model360CanonicalLineAudit([row],"c").totals.invoiced,10);
 for(const change of [{document_status:"CANCELLED"},{document_status:"DRAFT"},{document_status:"NEW"},{record_scope:"TEST"},{duplicate_of_id:"other"},{quantity:0},{quantity:1.5},{line_raw_metadata:'{"modelId":"other"}'}]){
  const audit=model360CanonicalLineAudit([{...row,...change}],"c");assert.equal(audit.verifiedLineCount,0);assert.equal(audit.totals.invoiced,null);
 }
});
test("operation tenant rejects conflicting identifiers; viewer cannot write",()=>{
 assert.equal(exactOperationTenant(["tenant-a","tenant-b"]),"");
 assert.equal(exactOperationTenant(["Tenant-A","tenant-a"]),"tenant-a");
 assert.equal(exactOperationTenant([]),"");
 const viewer={role:"USER",permissions:[{moduleKey:"BOYAHANE",canView:true}]};
 assert.equal(boyahaneAccess(viewer,"GET","/api/boyahane/jobs"),true);
 assert.equal(boyahaneAccess(viewer,"POST","/api/boyahane/productions"),false);
 assert.equal(boyahaneAccess({role:"USER",permissions:[]},"GET","/api/boyahane/jobs"),false);
});
