import test from "node:test";
import assert from "node:assert/strict";
import {emptyProductionDraft,productionDraftKey,readProductionDraft,writeProductionDraft,markProductionPending,applyProductionReceipt} from "./productionDraftJournal.js";
const storage=()=>{const values=new Map();return {getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};};
test("same-tab reload recovers exact request payload, user and tenant isolation",()=>{
 const store=storage(),key=productionDraftKey("u1","t1","direct");
 const rows=[{id:"r",requestId:"req"}],payload=[{clientId:"r",requestId:"req",quantity:10}];
 const draft={...emptyProductionDraft(),rows:markProductionPending(rows,payload)};
 assert.equal(writeProductionDraft(store,key,draft),true);
 assert.deepEqual(readProductionDraft(store,key).draft,draft);
 assert.deepEqual(readProductionDraft(store,productionDraftKey("u2","t1","direct")).draft.rows,[]);
 assert.deepEqual(readProductionDraft(store,productionDraftKey("u1","t2","direct")).draft.rows,[]);
 assert.equal(readProductionDraft(store,"").blocked,true);
 assert.equal(writeProductionDraft(null,key,draft),false);
});
test("only verified receipts remove rows, uncertain errors remain locked",()=>{
 const rows=markProductionPending([{id:"a",requestId:"x"},{id:"b",requestId:"y"}],[{clientId:"a",requestId:"x"},{clientId:"b",requestId:"y"}]);
 const payload=rows.map(r=>r.pendingPayload);
 assert.throws(()=>applyProductionReceipt(rows,payload,{success:[{clientId:"a",id:"bad"}],failed:[]}));
 const result=applyProductionReceipt(rows,payload,{success:[{clientId:"a",id:"KYPR:"+"a".repeat(64)}],failed:[{clientId:"b",code:"PRODUCTION_ATOMIC_WRITE_FAILED",error:"unknown"}]});
 assert.deepEqual(result.okIds,["a"]);assert.equal(result.rows[0].pendingConfirmation,true);
 assert.deepEqual(result.rows[0].pendingPayload,payload[1]);
 const rejected=applyProductionReceipt(rows,payload,{success:[],failed:[{clientId:"a",code:"PRODUCTION_VALIDATION_FAILED"},{clientId:"b",code:"PRODUCTION_REQUEST_PAYLOAD_CONFLICT"}]});
 assert.equal(rejected.rows[0].pendingConfirmation,false);assert.equal(rejected.rows[1].pendingConfirmation,true);
});
test("corrupt pending journal is blocked rather than silently discarded",()=>{
 const store=storage(),key=productionDraftKey("u","t","smart");
 store.setItem(key,JSON.stringify({...emptyProductionDraft(),rows:[{id:"a",requestId:"x",pendingConfirmation:true}]}));
 assert.equal(readProductionDraft(store,key).blocked,true);
});
