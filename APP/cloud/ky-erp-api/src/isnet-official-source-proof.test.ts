import test from "node:test";
import assert from "node:assert/strict";
import {verifySourceOriginal,resolveOfficialSourceAllocations} from "./isnet-official-source-proof.ts";
const U="urn:oasis:names:specification:ubl:schema:xsd:",id="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",sender="0000000000",receiver="1111111111";
const row={id:"source",uuid:id,document_no:"ABC2026000000001",issue_date:"2026-12-08",direction:"INCOMING",document_type:"GELEN_IRSALIYE",party_company_id:"p",xml_file_asset_id:"asset"};
const lines=[{id:"source-line",line_no:1,description:"Model A",unit_code:"C62",quantity:5000}];
const party=(n:string,tax:string)=>'<a:'+n+'><a:Party><a:PartyIdentification><b:ID schemeID="VKN">'+tax+'</b:ID></a:PartyIdentification></a:Party></a:'+n+'>';
const xml=(out=false)=>'<DespatchAdvice xmlns="'+U+'DespatchAdvice-2" xmlns:b="'+U+'CommonBasicComponents-2" xmlns:a="'+U+'CommonAggregateComponents-2"><b:ID>'+row.document_no+'</b:ID><b:UUID>'+id+'</b:UUID><b:IssueDate>'+row.issue_date+'</b:IssueDate>'+party("DespatchSupplierParty",out?sender:receiver)+party("DeliveryCustomerParty",out?receiver:sender)+'<a:DespatchLine><b:ID>7</b:ID><b:DeliveredQuantity unitCode="C62">5000.000</b:DeliveredQuantity><a:Item><b:Name>Model A</b:Name></a:Item></a:DespatchLine></DespatchAdvice>';
test("original source XML binds real UBL line ID, identity, parties and exact canonical quantities",()=>{
 const p=verifySourceOriginal(row,xml(),lines,"INCOMING",sender,receiver);assert.equal(p.lines.get("source-line")?.ublLineId,"7");assert.equal(p.lines.get("source-line")?.quantityMilli,5000000);
 for(const bad of [xml().replace("5000.000","4000"),xml().replace("Model A","Model B"),xml().replace('unitCode="C62"','unitCode="KGM"'),xml(true),xml().replace(id,"bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee")])assert.throws(()=>verifySourceOriginal(row,bad,lines,"INCOMING",sender,receiver));
 assert.throws(()=>verifySourceOriginal(row,xml(),[{...lines[0],line_no:2}],"INCOMING",sender,receiver));
});
const payload=(q:string,kind="INVOICE")=>JSON.stringify({partyId:"p",issueDate:"2026-12-09",scenario:kind==="DISPATCH"?"TEMELIRSALIYE":"TEMELFATURA",currency:"TRY",dispatchDate:"2026-12-09",dispatchTime:"12:00",deliveryAddress:"Sentetik adres",driver:"Test Driver",plate:"TEST",lines:[{sourceDocumentId:"source",sourceLineId:"source-line",description:"Model A",quantity:q,unit:"C62",price:"1",vatRate:"20"}]});
function mock(out:boolean,eligible=true){
 const db={prepare:(sql:string)=>({bind:(...args:any[])=>({first:async()=>sql.startsWith("SELECT 1")?(eligible?{ok:1}:null):{...row,direction:out?"OUTGOING":"INCOMING",document_type:out?"GIDEN_IRSALIYE":"GELEN_IRSALIYE"},all:async()=>({results:lines})})})} as unknown as Cloudflare.Env["DB"];
 return db;
}
test("partial outgoing dispatch can be allocated, own dispatch invoice requires its full quantity",async()=>{
 const p=await resolveOfficialSourceAllocations(mock(false),"tenant","draft","DISPATCH",payload("4000","DISPATCH"),sender,receiver,async()=>xml());
 assert.equal(p[0]?.allocations[0]?.quantity,"4000.000");assert.equal(p[0]?.allocations[0]?.sourceUblLineId,"7");assert.match(p[0]?.xmlSha256||"",/^[a-f0-9]{64}$/);
 await assert.rejects(()=>resolveOfficialSourceAllocations(mock(true),"tenant","draft","INVOICE",payload("4000"),sender,receiver,async()=>xml(true)),/FULL_QUANTITY/);
 assert.equal((await resolveOfficialSourceAllocations(mock(true),"tenant","draft","INVOICE",payload("5000"),sender,receiver,async()=>xml(true)))[0]?.allocations[0]?.quantity,"5000.000");
 await assert.rejects(()=>resolveOfficialSourceAllocations(mock(false,false),"tenant","draft","DISPATCH",payload("1000","DISPATCH"),sender,receiver,async()=>xml()),/RESERVATION_CHANGED/);
});
