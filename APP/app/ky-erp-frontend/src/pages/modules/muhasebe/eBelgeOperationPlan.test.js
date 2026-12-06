import test from "node:test";
import assert from "node:assert/strict";
import {collectOperationPlan} from "./eBelgeOperationPlan.js";
const row=(id,status="READY_FOR_APPROVAL")=>({id,status,document_no:id,updated_at:"v1",approval_ready:status==="READY_FOR_APPROVAL"?1:0,direction:"INCOMING",currency:"TRY",payable_total:120,tax_total:20});
test("tek plan farklı mali grupları okur ve işlenmiş/hatalı belgeleri dışarıda bırakır",async()=>{
 const calls=[];
 const items=await collectOperationPlan({tenant:"t",currentTenant:()=>"t",excludedIds:["b"],getPage:async p=>{calls.push(p.filter);return p.filter==="APPROVAL_WAIT"?{total:3,items:[row("a"),row("b"),row("p","POSTED")]}:{total:2,items:[row("c","FINALIZE_RETRY"),row("d","FINALIZING")]}}});
 assert.deepEqual(calls,["APPROVAL_WAIT","FINANCE_REVIEW"]);assert.deepEqual(items.map(x=>[x.id,x.recovery]),[["a",false],["c",true]]);
});
test("sayfa değişimi ve firma değişiminde plan oluşturulmaz",async()=>{
 await assert.rejects(()=>collectOperationPlan({tenant:"t",currentTenant:()=>"t",getPage:async p=>p.page===1?{total:51,items:Array.from({length:50},(_,i)=>row(String(i)))}:{total:50,items:[row("50")]}}),/Liste değişti/);
 let tenant="t";await assert.rejects(()=>collectOperationPlan({tenant:"t",currentTenant:()=>tenant,getPage:async()=>{tenant="x";return {total:0,items:[]}}}),/Firma/);
});
test("500 sınırı veya eksik liste varsa mali plan yok",async()=>{await assert.rejects(()=>collectOperationPlan({tenant:"t",currentTenant:()=>"t",getPage:async()=>({total:501,items:[]})}),/500/);await assert.rejects(()=>collectOperationPlan({tenant:"t",currentTenant:()=>"t",getPage:async()=>({total:1,items:[]})}),/tam okunamadı/)});
