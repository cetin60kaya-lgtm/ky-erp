import test from "node:test";
import assert from "node:assert/strict";
import {canPrepareDispatch,invoicePreparationCandidates,batchInvoiceCandidates} from "./eBelgeWorkQueue.js";
const row={id:"in",companyId:"c",companyType:"CUSTOMER",companyCardRole:"CUSTOMER",xmlPending:false,workLifecycle:{active:true,review:false,state:"PARTIAL",awaitingInvoice:true,units:[{unshipped:3}],invoiceCandidateIds:["out"]},outgoingDispatchIds:["out"],invoiceCandidates:[{documentId:"out",documentNo:"QA",reservationState:"AVAILABLE"}]};
test("verified lifecycle creates only exact source candidates",()=>{
 assert.equal(canPrepareDispatch(row),true);assert.deepEqual(invoicePreparationCandidates(row),row.invoiceCandidates);
 assert.equal(canPrepareDispatch({...row,workLifecycle:{...row.workLifecycle,units:[{unshipped:0}]}}),false);
 assert.deepEqual(invoicePreparationCandidates({...row,invoiceCandidates:[...row.invoiceCandidates,...row.invoiceCandidates,{documentId:"wrong"}]}),row.invoiceCandidates);
});
test("unverified role, XML, unknown lifecycle, missing source proof never offers draft",()=>{
 for(const r of [{...row,xmlPending:true},{...row,xmlPending:undefined},{...row,companyCardRole:"SUPPLIER"},{...row,companyId:""},{...row,workLifecycle:null},{...row,workLifecycle:{...row.workLifecycle,review:true}},{...row,workLifecycle:{...row.workLifecycle,active:false,state:"BILLED"}}]){
  assert.equal(canPrepareDispatch(r),false);assert.deepEqual(invoicePreparationCandidates(r),[]);
 }
 assert.deepEqual(invoicePreparationCandidates({...row,outgoingDispatchIds:[]}),[]);
 assert.deepEqual(invoicePreparationCandidates({...row,workLifecycle:{...row.workLifecycle,awaitingInvoice:false}}),[]);
});

test("existing, ambiguous or unreadable draft reservation suppresses new candidate",()=>{
 for(const reservationState of ["RESERVED","REVIEW_REQUIRED",undefined])assert.deepEqual(invoicePreparationCandidates({...row,invoiceCandidates:[{...row.invoiceCandidates[0],reservationState}]}),[]);
});

test("bulk candidates deduplicate exact source and reject cross-party conflict",()=>{
 const a={...row,companyName:"QA"};
 assert.deepEqual(batchInvoiceCandidates([a,a]),[{documentId:"out",documentNo:"QA",partyId:"c",partyName:"QA"}]);
 assert.deepEqual(batchInvoiceCandidates([a,{...a,companyId:"other"}]),[]);
 assert.deepEqual(batchInvoiceCandidates([{...a,invoiceCandidates:[{...a.invoiceCandidates[0],reservationState:"RESERVED"}]}]),[]);
});
