import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
// @ts-expect-error native mjs has no declaration file
import {buildOfficeSendRequest,executeClaimedOfficeSend,LIVE_SEND_HASH} from "../../../../TOOLS/isnet/office-live-send.mjs";
const U="urn:oasis:names:specification:ubl:schema:xsd:",S="http://schemas.xmlsoap.org/soap/envelope/",T="http://tempuri.org/",M="http://schemas.datacontract.org/2004/07/EInvoice.Service.Model";
const sha=(v:string|Buffer)=>createHash("sha256").update(v).digest("hex");
const now=Date.parse("2026-12-08T10:00:00Z"),clock=()=>now;
const ettn="11111111-2222-3333-4444-555555555555",assigned="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const scope={tenant:"fixture",deviceId:"fixture-device",instanceId:"22222222-2222-3333-4444-555555555555",fence:"33333333-2222-3333-4444-555555555555"};
const sender="00000000000",receiver="0000000000";
function fixture(kind="E_FATURA"){
 const invoice=kind==="E_FATURA",root=invoice?"Invoice":"DespatchAdvice";
 const party=(tag:string,id:string,scheme:string)=>'<a:'+tag+'><a:Party><a:PartyIdentification><b:ID schemeID="'+scheme+'">'+id+'</b:ID></a:PartyIdentification></a:Party></a:'+tag+'>';
 const xml='<'+root+' xmlns="'+U+root+'-2" xmlns:b="'+U+'CommonBasicComponents-2" xmlns:a="'+U+'CommonAggregateComponents-2" xmlns:e="'+U+'CommonExtensionComponents-2"><e:UBLExtensions><e:UBLExtension><e:ExtensionContent/></e:UBLExtension></e:UBLExtensions><b:ID>LOC2026000000001</b:ID><b:UUID>'+ettn+'</b:UUID><a:Signature><b:ID>'+sender+'</b:ID><a:DigitalSignatureAttachment><a:ExternalReference><b:URI>#Signature</b:URI></a:ExternalReference></a:DigitalSignatureAttachment></a:Signature>'+party(invoice?"AccountingSupplierParty":"DespatchSupplierParty",sender,"TCKN")+party(invoice?"AccountingCustomerParty":"DeliveryCustomerParty",receiver,"VKN")+'</'+root+'>';
 return {...scope,environment:"PROD",kind,claimId:"44444444-2222-3333-4444-555555555555",draftId:"draft",ettn,contentSha256:sha(xml),senderHash:sha(sender),receiverHash:sha(receiver),receiverTag:"urn:mail:fixture&alias",expectedSeries:"TST",contractHash:LIVE_SEND_HASH,expiresAt:now+80000,base64:Buffer.from(xml).toString("base64")};
}
const probe=async()=>({checkedAt:now,services:[{service:"InvoiceService",status:"WSDL_DISCOVERED",httpStatus:200,sha256:LIVE_SEND_HASH}]});
function response(kind:string,series="TST"){
 const invoice=kind==="E_FATURA",op=invoice?"SendInvoiceXmlWithoutInvoiceNumber":"SendDespatchAdviceXmlWithoutDespatchAdviceNumber",list=invoice?"Invoices":"DespatchAdvices",item=invoice?"InvoiceReturn":"DespatchAdviceReturn",num=invoice?"InvoiceNumber":"DespatchAdviceNumber";
 return '<s:Envelope xmlns:s="'+S+'" xmlns:t="'+T+'" xmlns:m="'+M+'"><s:Body><t:'+op+'Response><t:'+op+'Result><m:Result>Success</m:Result><m:'+list+'><m:'+item+'><m:Ettn>'+assigned+'</m:Ettn><m:'+num+'>'+series+'2026000000001</m:'+num+'></m:'+item+'></m:'+list+'></t:'+op+'Result></t:'+op+'Response></s:Body></s:Envelope>';
}
test("both production kinds use only pinned endpoint and escaped receiver alias",()=>{
 for(const kind of ["E_FATURA","E_IRSALIYE"]){
  const t=fixture(kind),q=buildOfficeSendRequest(t,scope,now);
  assert.equal(q.endpoint,"https://einvoiceservice.isnet.net.tr/InvoiceService/ServiceContract/InvoiceService.svc");
  assert.match(q.headers.SOAPAction,kind==="E_FATURA"?/SendInvoiceXmlWithoutInvoiceNumber/:/SendDespatchAdviceXmlWithoutDespatchAdviceNumber/);
  assert.match(q.body,/fixture&amp;alias/);assert.doesNotMatch(q.body,/CompanyVendorNumber/);
  for(const invalid of [{...t,environment:"TEST"},{...t,expiresAt:now},{...t,tenant:"other"},{...t,contentSha256:"a".repeat(64)},{...t,senderHash:"a".repeat(64)}])assert.throws(()=>buildOfficeSendRequest(invalid,scope,now));
 }
});
test("one-time grant precedes a single POST; returned ETTN is distinct and not final",async()=>{
 for(const kind of ["E_FATURA","E_IRSALIYE"]){
  const t=fixture(kind);let grantUsed=false,posts=0;
  const consumeClaim=async(binding:Record<string,unknown>)=>{assert.equal(binding.contentSha256,t.contentSha256);if(grantUsed)return {granted:false};grantUsed=true;return {...binding,granted:true,expiresAt:now+1000}};
  const fetcher=async(_url:string,init:RequestInit)=>{assert.equal(grantUsed,true);assert.equal(init.method,"POST");assert.equal(init.redirect,"manual");posts++;return new Response(response(kind))};
  const args={consumeClaim,fetcher,probe,clock};
  const a=await executeClaimedOfficeSend(t,scope,args);assert.equal(a.status,"PROVIDER_ACCEPTED");assert.equal(a.localEttn,ettn);assert.equal(a.providerEttn,assigned);assert.equal(a.finalStatusVerified,false);
  const b=await executeClaimedOfficeSend(t,scope,args);assert.equal(b.status,"NOT_DISPATCHED");assert.equal(posts,1);
 }
});
test("missing claim, changed contract, invalid grant and network uncertainty fail closed",async()=>{
 const t=fixture();let posts=0,claims=0;
 const fetcher=async()=>{posts++;throw Error("network")};
 const grant=async(binding:Record<string,unknown>)=>{claims++;return {...binding,granted:true,expiresAt:now+1000}};
 assert.equal((await executeClaimedOfficeSend(t,scope,{fetcher,probe,clock})).status,"NOT_DISPATCHED");
 assert.equal((await executeClaimedOfficeSend(t,scope,{fetcher,probe:async()=>({checkedAt:now,services:[]}),clock,consumeClaim:grant})).status,"NOT_DISPATCHED");
 assert.equal(claims,0);assert.equal(posts,0);
 assert.equal((await executeClaimedOfficeSend(t,scope,{fetcher,probe,clock,consumeClaim:async(b:Record<string,unknown>)=>({...b,granted:true,expiresAt:now+1000,requestSha256:"bad"})})).status,"UNKNOWN_REVIEW_REQUIRED");
 assert.equal(posts,0);
 assert.equal((await executeClaimedOfficeSend(t,scope,{fetcher,probe,clock,consumeClaim:grant})).status,"UNKNOWN_REVIEW_REQUIRED");assert.equal(posts,1);
 assert.equal((await executeClaimedOfficeSend(t,scope,{fetcher:async()=>new Response(response(t.kind,"BAD")),probe,clock,consumeClaim:grant})).status,"UNKNOWN_REVIEW_REQUIRED");
});
