import test from 'node:test';
import assert from 'node:assert/strict';
import {productionBillingDisplay as calc} from './production-billing-display.ts';
const receipt={documentNo:'T001',orderNo:'PO1'}, line={documentId:'I1',dispatchNo:'T001',orderNo:'PO1'};
const proof={state:"PARTIAL",review:false,verifiedInvoiceIds:["I1"],units:[{unit:"AD",incoming:3600,billed:1000,remaining:2600}]};
const blank={dispatchBalanceQty:null,netInvoiceCeilingQty:null,verifiedBilledQty:null,billingState:"REVIEW_REQUIRED"};
const shared={dispatchBalanceQty:2600,verifiedBilledQty:1000,billingState:"PARTIAL"};
const fixture={canonical:true,received:3600,net:3300,billed:1000,receipts:[receipt],invoices:[line],production:[line],proof};
test('3600 / 3300 / 1000: balance and production ceiling are distinct',()=>assert.deepEqual(calc(fixture),{...shared,netInvoiceCeilingQty:2300}));
test('legacy and missing receipt evidence stay blank',()=>{for(const patch of [{canonical:false},{receipts:[]},{receipts:[receipt,receipt]},{received:0}])assert.deepEqual(calc({...fixture,...patch}),blank);});
test('different or missing invoice identity is not allocated',()=>{for(const invoices of [[{...line,documentId:'OTHER'}],[{...line,documentId:undefined}],[]])assert.deepEqual(calc({...fixture,invoices}),blank);});
test('canonical id and verified amount take precedence over invoice display metadata',()=>assert.deepEqual(calc({...fixture,invoices:[{documentId:'I1',dispatchNo:'OUTGOING-DISP'}]}),{...shared,netInvoiceCeilingQty:2300}));
test('unrelated or absent production does not authorize a ceiling',()=>{for(const production of [[],[{...line,dispatchNo:'T002'}],[line,{...line,orderNo:'PO2'}]])assert.deepEqual(calc({...fixture,production}),{...shared,netInvoiceCeilingQty:null});});
test('ceiling stops at verified receipt even if overproduced',()=>assert.deepEqual(calc({...fixture,net:4000}),{...shared,netInvoiceCeilingQty:2600}));
test('a genuine zero is distinct from an unknown result',()=>assert.deepEqual(calc({...fixture,net:1000}),{...shared,netInvoiceCeilingQty:0}));
test('quantity conflicts do not present a possible billable amount',()=>{assert.equal(calc({...fixture,net:900}).netInvoiceCeilingQty,null);assert.equal(calc({...fixture,billed:3700}).dispatchBalanceQty,null);});

test("metadata alone, different canonical invoice IDs and unverified quantity never authorize a number",()=>{for(const proof of [undefined,{...fixture.proof,review:true},{...fixture.proof,verifiedInvoiceIds:["OTHER"]},{...fixture.proof,units:[{unit:"AD",incoming:3600,billed:999,remaining:2601}]}])assert.deepEqual(calc({...fixture,proof}),blank);});
