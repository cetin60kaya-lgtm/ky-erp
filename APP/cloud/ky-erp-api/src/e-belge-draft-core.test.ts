import {test} from "node:test";
import assert from "node:assert/strict";
import {normalizeDraft} from "./e-belge-draft-core.ts";
const line={description:"Emprime",unit:"C62",quantity:"100",price:"10",vatRate:"20",discountRate:"0"};
const base={issueDate:"2026-11-26",partyId:"fixture",scenario:"TEMELFATURA",currency:"TRY",lines:[line]};
test("100 × 10 and 20% VAT; free sample and defects do not add amount",()=>{const r=normalizeDraft({...base,lines:[line,...["SAMPLE","FABRIC_DEFECT","PRINT_DEFECT"].map((freeKind,i)=>({...line,quantity:i?"5":"10",price:"0",vatRate:"0",freeKind}))]},"INVOICE");assert.equal(r.net,"1000.00");assert.equal(r.vat,"200.00");assert.equal(r.total,"1200.00");assert.ok(r.warnings.length);});
test("decimal comma and rounding",()=>{const r=normalizeDraft({...base,lines:[{...line,quantity:"1,005",price:"10",discountRate:"10"}]},"INVOICE");assert.equal(r.net,"9.04");assert.equal(r.vat,"1.81");assert.equal(r.total,"10.85");});
test("invalid values are blocked",()=>{for(const patch of [{quantity:"0"},{vatRate:"101"},{freeKind:"SAMPLE"},{catalogId:"OTHER:x"},{price:"1,2,3"}])assert.throws(()=>normalizeDraft({...base,lines:[{...line,...patch}]},"INVOICE"));assert.throws(()=>normalizeDraft({...base,issueDate:"2026-02-30"},"INVOICE"));});
test("dispatch quantity and delivery fields, no invoice pricing",()=>{const r=normalizeDraft({...base,scenario:"TEMELIRSALIYE",dispatchDate:"2026-11-26",dispatchTime:"10:30",deliveryAddress:"Fixture",driver:"Fixture",plate:"Fixture"},"DISPATCH");assert.equal(r.total,"0.00");assert.equal(r.lines[0].quantity,"100.000");assert.equal(r.warnings.length,0);});

test("source-linked draft can finish internal checks without certifying official remaining quantities",()=>{
 const sourced={...line,sourceDocumentId:"source-doc",sourceLineId:"source-line"};
 const inv=normalizeDraft({...base,lines:[sourced]},"INVOICE");
 assert.equal(inv.sourceReconciliationRequired,true);assert.equal(inv.blockingWarnings.length,0);assert.match(inv.warnings.join(" "),/resmî fatura mutabakatı/);
 const ds={...base,lines:[sourced],scenario:"TEMELIRSALIYE",dispatchDate:"2026-11-26",dispatchTime:"10:30",deliveryAddress:"Fixture",driver:"Fixture",plate:"Fixture"};
 const sevk=normalizeDraft(ds,"DISPATCH");assert.equal(sevk.sourceReconciliationRequired,true);assert.equal(sevk.blockingWarnings.length,0);
 assert.match(sevk.warnings.join(" "),/resmî sevk mutabakatı/);
 assert.ok(normalizeDraft({...ds,plate:""},"DISPATCH").blockingWarnings.length);
 assert.ok(normalizeDraft({...base,lines:[{...sourced,vatRate:"0"}]},"INVOICE").blockingWarnings.length);
 assert.equal(normalizeDraft(base,"INVOICE").sourceReconciliationRequired,false);
});

test("carrier company dispatch has separate required VKN; own vehicle remains protected",()=>{
 const ds={...base,scenario:"TEMELIRSALIYE",dispatchDate:"2026-11-26",dispatchTime:"10:30",deliveryAddress:"Fixture",driver:"",plate:"",transportMode:"CARRIER",carrier:"SENTETIK TASIMACI",carrierTaxNo:"0000000000"};
 const valid=normalizeDraft(ds,"DISPATCH");assert.equal(valid.transportMode,"CARRIER");assert.equal(valid.carrierTaxNo,"0000000000");assert.equal(valid.blockingWarnings.length,0);
 assert.ok(normalizeDraft({...ds,carrierTaxNo:""},"DISPATCH").blockingWarnings.length);
 assert.ok(normalizeDraft({...ds,transportMode:"OWN"},"DISPATCH").blockingWarnings.length);
 assert.throws(()=>normalizeDraft({...ds,carrierTaxNo:"00000000000"},"DISPATCH"),/10 haneli/);
});

test("partial withholding estimate is cent-exact, persisted, never a legal approval",()=>{
 const a=normalizeDraft({...base,lines:[{...line,withholdingTenths:"7",taxReviewCode:"601",taxReviewNote:"Sentetik inceleme",approved:true},{...line,quantity:"0.333",price:"1.2345",withholdingTenths:3}]},"INVOICE");
 assert.equal(a.net,"1000.41");assert.equal(a.vat,"200.08");assert.equal(a.total,"1200.49");
 assert.equal(a.withholdingEstimate,"140.02");assert.equal(a.estimatedPayable,"1060.47");
 assert.equal(a.lines[0].withholdingTenths,7);assert.equal(a.lines[0].withholdingEstimate,"140.00");assert.equal(a.lines[0].taxReviewCode,"601");assert.equal("approved" in a.lines[0],false);
 assert.deepEqual(normalizeDraft(a,"INVOICE"),a);assert.ok(a.blockingWarnings.length);
});
test("special tax inputs and zero/full-discount review fail closed",()=>{
 for(const patch of [{withholdingTenths:"10"},{withholdingTenths:"7.5"},{withholdingTenths:"-1"},{withholdingTenths:7,vatRate:"0"},{withholdingTenths:7,freeKind:"SAMPLE",price:"0",vatRate:"0"},{taxReviewCode:"abc"}])assert.throws(()=>normalizeDraft({...base,lines:[{...line,...patch}]},"INVOICE"));
 for(const patch of [{price:"0"},{discountRate:"100"},{taxReviewNote:"Unverified"}])assert.ok(normalizeDraft({...base,lines:[{...line,...patch}]},"INVOICE").blockingWarnings.length);
 const plain=normalizeDraft(base,"INVOICE");assert.equal(plain.blockingWarnings.length,0);assert.equal("withholdingEstimate" in plain,false);
});

test("optional invoice due date is preserved, validated and never copied to dispatch",()=>{assert.equal(normalizeDraft({...base,dueDate:"2026-12-26"},"INVOICE").dueDate,"2026-12-26");assert.throws(()=>normalizeDraft({...base,dueDate:"2026-11-25"},"INVOICE"),/Vade tarihi/);assert.throws(()=>normalizeDraft({...base,dueDate:"2026-02-30"},"INVOICE"));assert.equal(normalizeDraft(base,"INVOICE").dueDate,undefined);});
