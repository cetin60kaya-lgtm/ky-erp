import test from "node:test";
import assert from "node:assert/strict";
import {officeCanaryScope} from "./isnetOfficeTransferRange.js";
const selected=["INVOICE_IN","DISPATCH_IN"];
test("selected single day is never widened to month",()=>{
 const result=officeCanaryScope({from:"2026-12-14",to:"2026-12-14",selected,source:"INVOICE_IN",startDate:"2026-12-01"});
 assert.deepEqual(result,{from:"2026-12-14",to:"2026-12-14",sources:["INVOICE_IN"],intakeCanary:true,canaryScope:{from:"2026-12-14",to:"2026-12-14",source:"INVOICE_IN"}});
});
test("explicit month and weekly dates remain independent",()=>{
 for(const from of ["2026-12-01","2026-12-08"])assert.equal(officeCanaryScope({from,to:"2026-12-14",selected,source:"DISPATCH_IN"}).from,from);
});
test("invalid date, before integration start and unselected source refuse canary",()=>{
 for(const input of [{from:"2026-12-15"},{from:"2026-11-30"},{from:"2026-02-30"},{selected:["DISPATCH_IN"]},{source:"INVOICE_OUT"}])assert.throws(()=>officeCanaryScope({from:"2026-12-14",to:"2026-12-14",selected,source:"INVOICE_IN",startDate:"2026-12-01",...input}));
});
