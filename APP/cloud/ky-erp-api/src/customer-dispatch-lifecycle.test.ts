import test from "node:test";
import assert from "node:assert/strict";
import {customerWorkLifecycle,type WorkDocument,type WorkEdge} from "./customer-dispatch-lifecycle.ts";
const d=(id:string,kind:WorkDocument["kind"],quantity:number,extra:Partial<WorkDocument>={}):WorkDocument=>({id,kind,party:"customer",tax:"0000000000",verified:true,valid:true,lines:[{key:"model-a",unit:"AD",quantity}],...extra});
const edge=(a:string,b:string,type="DISPATCH_OF"):WorkEdge=>({a,b,type});
const run=(source:WorkDocument,docs:WorkDocument[],edges:WorkEdge[],complete=true)=>customerWorkLifecycle(source,new Map([source,...docs].map(x=>[x.id,x])),edges,complete);
test("5000 incoming, first 4000 invoice, last 1000 dispatch then invoice: only final moves to passive",()=>{
 const source=d("s","INCOMING",5000),one=d("d1","DISPATCH",4000),i1=d("i1","INVOICE",4000),two=d("d2","DISPATCH",1000),i2=d("i2","INVOICE",1000);
 const first=[edge("s","d1"),edge("d1","i1","INVOICE_OF")];
 const partial=run(source,[one,i1],first);assert.equal(partial.state,"PARTIAL");assert.equal(partial.active,true);assert.equal(partial.units[0]?.remaining,1000);assert.equal(partial.units[0]?.unshipped,1000);
 const waiting=run(source,[one,i1,two],[...first,edge("s","d2")]);assert.equal(waiting.active,true);assert.equal(waiting.awaitingInvoice,true);assert.equal(waiting.units[0]?.awaitingInvoice,1000);
 const final=run(source,[one,i1,two,i2],[...first,edge("s","d2"),edge("d2","i2","INVOICE_OF"),...first]);assert.equal(final.state,"BILLED");assert.equal(final.active,false);assert.equal(final.units[0]?.remaining,0);assert.equal(final.units[0]?.billed,5000);
});
test("full dispatch alone stays active; link alone and partial or mismatched invoice never close",()=>{
 const s=d("s","INCOMING",5000),o=d("d","DISPATCH",5000),i=d("i","INVOICE",5000);
 assert.equal(run(s,[o],[edge("s","d")]).state,"AWAITING_INVOICE");
 const edges=[edge("s","d"),edge("d","i","INVOICE_OF")];
 for(const wrong of [d("i","INVOICE",4000),{...i,verified:false},{...i,valid:false},{...i,party:"other"},{...i,lines:[{key:"other-model",unit:"AD",quantity:5000}]}]){
  assert.equal(run(s,[o,wrong],edges).state,"REVIEW_REQUIRED");
 }
 assert.equal(run(s,[i],[edge("s","i","INVOICE_OF")]).state,"REVIEW_REQUIRED");
 assert.equal(run(s,[o,i],edges,false).active,true);
 assert.equal(run(s,[o,i,d("s2","INCOMING",1000)],[...edges,edge("s2","d")]).state,"REVIEW_REQUIRED");
 assert.equal(run(s,[o,i,d("d2","DISPATCH",1000)],[...edges,edge("d2","i","INVOICE_OF")]).state,"REVIEW_REQUIRED");
});
test("over allocation, duplicate line identities and mixed units never falsely close",()=>{
 const s=d("s","INCOMING",5000),o=d("d","DISPATCH",6000),i=d("i","INVOICE",6000),edges=[edge("s","d"),edge("d","i","INVOICE_OF")];
 assert.equal(run(s,[o,i],edges).state,"REVIEW_REQUIRED");
 const mixed={...s,lines:[...s.lines,{key:"cloth",unit:"KG",quantity:2.5}]};
 const result=run(mixed,[],[]);assert.equal(result.state,"OPEN");assert.equal(result.units.length,2);
 assert.equal(run({...s,lines:[...s.lines,...s.lines]},[],[]).state,"REVIEW_REQUIRED");
});

test("invoice preparation candidates require exact verified outgoing relations and remaining capacity",()=>{
 const source=d("s","INCOMING",5000),one=d("d1","DISPATCH",4000),two=d("d2","DISPATCH",1000),i=d("i","INVOICE",4000);
 const edges=[edge("s","d1"),edge("s","d2"),edge("d1","i","INVOICE_OF")];
 assert.deepEqual(run(source,[one,two,i],edges).invoiceCandidateIds,["d2"]);
 assert.deepEqual(run(source,[one,two,i],edges,false).invoiceCandidateIds,[]);
 assert.deepEqual(run(source,[one,{...two,verified:false},i],edges).invoiceCandidateIds,[]);
 assert.deepEqual(run(source,[one,two,i],[...edges,edge("d2","unknown")]).invoiceCandidateIds,[]);
 assert.deepEqual(run(source,[one,d("d2","DISPATCH",2000),i],edges).invoiceCandidateIds,[]);
 assert.deepEqual(run(source,[one,two,i,d("i2","INVOICE",1000)],[...edges,edge("d2","i2","INVOICE_OF")]).invoiceCandidateIds,[]);
 assert.deepEqual(run(source,[two],[]).invoiceCandidateIds,[]);
});
