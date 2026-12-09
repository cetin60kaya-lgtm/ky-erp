import test from "node:test";
import assert from "node:assert/strict";
import {draftAmountPreview} from "./eBelgeDraftAmountPreview.js";
const row=(values={})=>({description:"Baskı",unit:"C62",quantity:"100",price:"10",vatRate:"20",discountRate:"0",...values});
test("invoice preview calculates exact cents and line discounts",()=>{
 const a=draftAmountPreview([row({discountRate:"10"}),row({quantity:"0,333",price:"1,2345",vatRate:"20"})]);
 assert.deepEqual(a,{gross:"1000.41",discount:"100.00",net:"900.41",vat:"180.08",total:"1080.49",items:[{net:"900.00",vat:"180.00",total:"1080.00"},{net:"0.41",vat:"0.08",total:"0.49"}]});
});
test("incomplete or malformed inputs never become silent zero totals",()=>{
 for(const values of [{vatRate:""},{description:""},{quantity:"0"},{price:"1.23456"},{discountRate:"101"},{freeKind:"SAMPLE"}])assert.equal(draftAmountPreview([row(values)]),null);
 assert.equal(draftAmountPreview([row({freeKind:"SAMPLE",price:"0",vatRate:"0"})]).total,"0.00");
});

test("withholding estimate is separate from gross invoice total and rejects invalid input",()=>{
 const p=draftAmountPreview([row({withholdingTenths:7}),row({quantity:"0.333",price:"1.2345",withholdingTenths:3})]);
 assert.equal(p.total,"1200.49");assert.equal(p.withholdingEstimate,"140.02");assert.equal(p.estimatedPayable,"1060.47");
 assert.equal(p.items[0].withholdingEstimate,"140.00");
 for(const values of [{withholdingTenths:10},{withholdingTenths:7,vatRate:"0"},{taxReviewCode:"abc"},{freeKind:"SAMPLE",price:"0",vatRate:"0",withholdingTenths:7}])assert.equal(draftAmountPreview([row(values)]),null);
});
