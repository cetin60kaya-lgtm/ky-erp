import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error native mjs has no declaration file
import {parseLiveCompanyEvidence,parseLiveReceiverEvidence,queryLiveSendEvidence,ADDRESS_WSDL_HASH} from "../../../../TOOLS/isnet/office-live-evidence.mjs";
// @ts-expect-error native mjs has no declaration file
import {LIVE_SEND_HASH} from "../../../../TOOLS/isnet/office-live-send.mjs";
const S="http://schemas.xmlsoap.org/soap/envelope/",T="http://tempuri.org/",M="http://schemas.datacontract.org/2004/07/EInvoice.Service.Model",A="http://schemas.microsoft.com/2003/10/Serialization/Arrays";
const sender="00000000000",receiver="1111111111",tag="urn:mail:fixture";
const envelope=(op:string,body:string)=>'<s:Envelope xmlns:s="'+S+'" xmlns:t="'+T+'" xmlns:m="'+M+'" xmlns:a="'+A+'"><s:Body><t:'+op+'Response><t:'+op+'Result><m:Result>Success</m:Result>'+body+'</t:'+op+'Result></t:'+op+'Response></s:Body></s:Envelope>';
const company=envelope("GetCompany",'<m:VknTckn>'+sender+'</m:VknTckn><m:BayiMi>false</m:BayiMi><m:FaturaKesebilir>true</m:FaturaKesebilir><m:EIrsaliyeEkleyebilir>true</m:EIrsaliyeEkleyebilir><m:Seri> ABC </m:Seri><m:IrsaliyeSeri> XYZ </m:IrsaliyeSeri>');
const recipient=(op:string,extra="")=>envelope(op,'<m:TaxPayers><m:TaxPayer><m:TaxPayerTaxCode>'+receiver+'</m:TaxPayerTaxCode><m:InboxTagList><a:string>'+tag+'</a:string>'+extra+'</m:InboxTagList></m:TaxPayer></m:TaxPayers>');
test("production permissions and trimmed series are bound to actual company, dealer mode not inferred",()=>{
 assert.equal(parseLiveCompanyEvidence(company,sender,"E_FATURA").series,"ABC");
 assert.equal(parseLiveCompanyEvidence(company,sender,"E_IRSALIYE").series,"XYZ");
 assert.throws(()=>parseLiveCompanyEvidence(company,receiver,"E_FATURA"),/COMPANY/);
 assert.throws(()=>parseLiveCompanyEvidence(company.replace("<m:BayiMi>false","<m:BayiMi>true"),sender,"E_FATURA"),/DEALER/);
 assert.throws(()=>parseLiveCompanyEvidence(company.replace("<m:FaturaKesebilir>true","<m:FaturaKesebilir>false"),sender,"E_FATURA"),/PERMISSION/);
 assert.throws(()=>parseLiveCompanyEvidence(company.replace(" ABC "," A "),sender,"E_FATURA"),/SERIES/);
});
test("one verified inbox may auto-select; multiple aliases require exact selection",()=>{
 const xml=recipient("GetTaxPayer");
 assert.equal(parseLiveReceiverEvidence(xml,receiver,"E_FATURA").receiverTag,tag);
 assert.throws(()=>parseLiveReceiverEvidence(xml,sender,"E_FATURA"),/RECEIVER/);
 const multi=recipient("GetTaxPayer","<a:string>urn:mail:other</a:string>");
 assert.throws(()=>parseLiveReceiverEvidence(multi,receiver,"E_FATURA"),/TAG_SELECTION/);
 assert.equal(parseLiveReceiverEvidence(multi,receiver,"E_FATURA","urn:mail:other").receiverTag,"urn:mail:other");
 assert.throws(()=>parseLiveReceiverEvidence(xml,receiver,"E_FATURA","urn:mail:other"),/TAG_SELECTION/);
 assert.equal(parseLiveReceiverEvidence(recipient("GetDespatchTaxPayer"),receiver,"E_IRSALIYE").receiverTag,tag);
});
test("only two pinned read operations; no raw taxpayer code in returned evidence",async()=>{
 const now=Date.now(),clock=()=>now;
 const probe=async()=>({checkedAt:now,services:[{service:"InvoiceService",status:"WSDL_DISCOVERED",httpStatus:200,sha256:LIVE_SEND_HASH},{service:"AddressBookService",status:"WSDL_DISCOVERED",httpStatus:200,sha256:ADDRESS_WSDL_HASH}]});
 let calls=0;const fetcher=async(url:string,init:any)=>{calls++;assert.equal(init.redirect,"manual");assert.doesNotMatch(init.body,/SendInvoice|SendDespatch/);if(url.includes("/InvoiceService/")){assert.match(init.body,/<m:CompanyTaxCode>00000000000/);return new Response(company)}assert.match(init.body,/<m:TaxPayerTaxCode>1111111111/);return new Response(recipient("GetTaxPayer"))};
 const evidence=await queryLiveSendEvidence({senderTax:sender,receiverTax:receiver,kind:"E_FATURA"},{probe,fetcher,clock});
 assert.equal(calls,2);assert.equal(evidence.series,"ABC");assert.equal(evidence.providerTagVerified,true);assert.doesNotMatch(JSON.stringify(evidence),/00000000000|1111111111/);
 await assert.rejects(()=>queryLiveSendEvidence({senderTax:sender,receiverTax:"",kind:"E_FATURA"},{probe,fetcher,clock}));
 await assert.rejects(()=>queryLiveSendEvidence({senderTax:sender,receiverTax:receiver,kind:"E_FATURA"},{probe:async()=>({checkedAt:now,services:[]}),fetcher,clock}),/WSDL/);assert.equal(calls,2);
});
