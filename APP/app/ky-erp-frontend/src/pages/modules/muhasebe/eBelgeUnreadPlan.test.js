import test from "node:test";import assert from "node:assert/strict";import {collectUnreadPlan,applyUnreadPlan} from "./eBelgeUnreadPlan.js";
const params={mainCompanySlug:"firm-a",filter:"INCOMING_DISPATCH",readStatus:"UNREAD",from:"2026-12-14",to:"2026-12-14",q:"sample",status:"ALL",page:2,pageSize:50};
const rows=Array.from({length:137},(_,i)=>({id:"d"+i,main_company_slug:"firm-a",direction:"INCOMING",document_type:"GELEN_IRSALIYE",record_scope:"OFFICIAL"}));
const response=(p,data=rows)=>({items:data.slice((p.page-1)*100,p.page*100),total:data.length,page:p.page,pageSize:100});
test("collects all filtered pages twice before mutation",async()=>{
 const seen=[];const ids=await collectUnreadPlan({params,isCurrent:()=>true,getPage:async p=>{seen.push(p);return response(p)}});
 assert.equal(ids.length,137);assert.deepEqual(seen.map(p=>p.page),[1,2,1,2]);assert.ok(seen.every(p=>p.from===params.from&&p.to===params.to&&p.q===params.q&&p.filter===params.filter&&p.readStatus==="UNREAD"&&p.mainCompanySlug==="firm-a"));
 const r=await applyUnreadPlan({ids,tenant:"firm-a",isCurrent:()=>true,write:async id=>({mainCompanySlug:"firm-a",id,state:"READ"})});assert.deepEqual(r,{confirmed:137,total:137,stopped:false});
});
test("rejects wrong tenant/type, duplicate or changed snapshot",async()=>{
 for(const bad of [{...rows[0],main_company_slug:"firm-b"},{...rows[0],direction:"OUTGOING"},{...rows[0],document_type:"GELEN_FATURA"},{...rows[0],id:rows[1].id}])await assert.rejects(collectUnreadPlan({params,isCurrent:()=>true,getPage:async p=>response(p,[bad,...rows.slice(1)])}));
 let calls=0;await assert.rejects(collectUnreadPlan({params,isCurrent:()=>true,getPage:async p=>response(p,++calls>2?[{...rows[0],id:"changed"},...rows.slice(1)]:rows)}),/Liste değişti/);
});
test("stops on ambiguous receipt or changed scope without retry",async()=>{
 const attempted=[];const r=await applyUnreadPlan({ids:["a","b","c"],tenant:"firm-a",isCurrent:()=>true,write:async id=>{attempted.push(id);return {mainCompanySlug:"firm-a",id,state:id==="b"?"UNREAD":"READ"}}});
 assert.deepEqual(attempted,["a","b"]);assert.deepEqual(r,{confirmed:1,total:3,stopped:true});
});
