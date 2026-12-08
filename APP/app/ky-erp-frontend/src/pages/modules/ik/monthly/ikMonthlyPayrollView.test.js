import test from "node:test";
import assert from "node:assert/strict";
import { needsPayrollReview, mergeServerPayrollTotal } from "./ikMonthlyPayrollView.js";
const row = {salary:45000,road:1000,extra:2500,bank:28000,cash:20500,net:48500,diff:0};
test("full net is authoritative and EK is included once",()=>{
 assert.deepEqual(mergeServerPayrollTotal({net:46000},{total:48500,bank:28000,cash:20500}),{net:48500,total:48500,diff:0});
 assert.equal(needsPayrollReview(row),false);
});
test("stale and inconsistent server rows require review",()=>{
 assert.equal(needsPayrollReview({...row,sourceChangedSinceSave:true}),true);
 assert.equal(needsPayrollReview({...row,saved:{paymentReviewRequired:true}}),true);
 assert.equal(needsPayrollReview({...row,...mergeServerPayrollTotal({}, {total:47000,bank:28000,cash:20500})}),true);
 assert.equal(needsPayrollReview({...row,...mergeServerPayrollTotal({}, {total:"invalid",bank:28000,cash:20500})}),true);
});
