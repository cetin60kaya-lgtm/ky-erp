import test from "node:test";
import assert from "node:assert/strict";
import {verifiedImageArrivals,autoOpenArrival} from "./desenImageArrivals.js";
const id="model-0001",identity={id,source:"CANONICAL_MODEL_RECORDS",qrUrl:"https://kyerp.net/mobile/desen/"+id,model360Url:"https://kyerp.net/?modelId="+id};
const row={id:"relation-1",identity,role:"DTF_IMAGE"};
test("only canonical arrival identity can open the existing Model 360",()=>{
 assert.equal(autoOpenArrival([row],false,true),row);
 assert.deepEqual(verifiedImageArrivals([row,row]),[row]);
 assert.equal(autoOpenArrival([{...row,identity:{...identity,qrUrl:"https://example.com"}}],false,true),null);
 assert.equal(autoOpenArrival([{...row,identity:{...identity,model360Url:"https://example.com"}}],false,true),null);
 assert.equal(autoOpenArrival([{...row,role:"RIP_PDF"}],false,true),null);
});
test("busy, invisible and simultaneous arrivals never interrupt an open model",()=>{
 assert.equal(autoOpenArrival([row],true,true),null);
 assert.equal(autoOpenArrival([row],false,false),null);
 assert.equal(autoOpenArrival([row,{...row,id:"relation-2"}],false,true),null);
});
