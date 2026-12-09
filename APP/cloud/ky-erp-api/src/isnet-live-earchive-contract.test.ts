import test from "node:test";
import assert from "node:assert/strict";
import {buildArchiveProdUbl,buildProdUblFromOperatorDraft} from "./isnet-operator-ubl.ts";
import {prepareLiveArchiveNumberedRequest,parseLiveArchiveAcknowledgement,classifyArchiveReadback} from "./isnet-live-earchive-contract.ts";
import {prepareLiveProviderNumberedRequest,LIVE_SEND_CONTRACT_SHA256} from "./isnet-live-send-contract.ts";
import {LIVE_ENDPOINTS} from "./isnet-live-contract.ts";
import type {Draft,Approval,Profile} from "./isnet-official-acceptance.ts";
const sha=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,"0")).join("");
const address={street:"Sentetik",buildingNumber:"1",district:"Merkez",city:"Istanbul",postalCode:"34000",country:"Türkiye"};
const sender={id:"sender",taxNo:"0000000000",name:"Sentetik Tedarikci",taxOffice:"Sentetik",address},receiver={id:"receiver",taxNo:"1111111111",name:"Sentetik Alici",taxOffice:"Sentetik",address};
const input={environment:"PROD" as const,kind:"INVOICE" as const,delivery:"KAGIT" as const,internetSale:false as const,sender,receiver,localEttn:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",localDocumentNo:"LOC2026000000001",issueTime:"10:00:00",draft:{issueDate:"2026-12-09",partyId:"receiver",scenario:"EARSIVFATURA",currency:"TRY",lines:[{description:"Baski",quantity:"100",price:"10",vatRate:"20",discountRate:"10",unit:"C62"}]}};
async function fixture(){
 const u=buildArchiveProdUbl(input),now=Date.now(),at=new Date(now).toISOString(),contentSha256=await sha(u.xml),tenant="fixture";
 const draft:Draft&{kind:"E_ARSIV"}={tenant,environment:"PROD",kind:"E_ARSIV",direction:"OUTGOING",id:crypto.randomUUID(),ettn:u.localEttn,contentSha256,version:"1",status:"APPROVED"};
 const approval:Approval={tenant,environment:"PROD",draftId:draft.id,ettn:draft.ettn,contentSha256,version:"1",userId:"fixture",approvedAt:at,explicit:true};
 const profile:Profile={tenant,environment:"PROD",contractRevision:LIVE_SEND_CONTRACT_SHA256,endpoint:LIVE_ENDPOINTS.InvoiceService,reviewedEndpoints:[LIVE_ENDPOINTS.InvoiceService],credentialRef:"fixture",companyVerified:true,enabled:true,evidence:[{tenant,environment:"PROD",contractRevision:LIVE_SEND_CONTRACT_SHA256,companyVerified:true,providerVerified:true,evidenceId:"fixture",operation:"document.submit",kind:"E_ARSIV",direction:"OUTGOING"}]};
 const evidence={tenant,environment:"PROD" as const,kind:"E_ARSIV" as const,contractHash:LIVE_SEND_CONTRACT_SHA256,wsdlVerifiedAt:at,senderHash:await sha(sender.taxNo),receiverHash:await sha(receiver.taxNo),companyPermissionVerified:true as const,companyResponseSha256:"b".repeat(64),companyVerifiedAt:at,series:"ARS",recipientNonMemberVerified:true as const,recipientResponseSha256:"c".repeat(64),recipientVerifiedAt:at,deliveryContractVerified:true as const,delivery:"KAGIT" as const,internetSale:false as const,validation:{mode:"earchive" as const,contentSha256,providerUnsignedInputVerified:true as const,validationCopySchemaVerified:true as const,validationCopySchematronVerified:true as const,verifiedAt:at}};
 return {u,now,at,draft,approval,profile,evidence,base64:Buffer.from(u.xml).toString("base64")};
}
test("separate archive profile reuses ordinary discount totals; no automatic delivery or send",async()=>{
 const f=await fixture();assert.equal(f.u.kind,"E_ARSIV");assert.equal(f.u.net,"900.00");assert.equal(f.u.vat,"180.00");assert.equal(f.u.total,"1080.00");
 assert.match(f.u.xml,/<cbc:ProfileID>EARSIVFATURA/);assert.match(f.u.xml,/<cbc:DocumentTypeCode>EREPSENDT/);assert.equal(f.u.sendAllowed,false);
 assert.throws(()=>buildProdUblFromOperatorDraft(input),/UBL_UNSUPPORTED_SCENARIO/);
 const req=await prepareLiveArchiveNumberedRequest(f);assert.equal(req.sendAllowed,false);
 assert.match(req.body,/<m:ArchiveInvoiceContent>/);assert.match(req.body,/<m:SendMailAutomatically>false/);assert.doesNotMatch(req.body,/ReceiverTag|CompanyVendorNumber/);
 await assert.rejects(()=>prepareLiveArchiveNumberedRequest({...f,evidence:{...f.evidence,recipientNonMemberVerified:false as true}}),/REGISTRATION_REQUIRED/);
 await assert.rejects(()=>prepareLiveArchiveNumberedRequest({...f,evidence:{...f.evidence,validation:{...f.evidence.validation,mode:"efatura" as "earchive"}}}),/VALIDATION_REQUIRED/);
 const ordinary={...f,profile:{...f.profile,evidence:f.profile.evidence.map(e=>({...e,kind:"E_FATURA" as const}))},draft:{...f.draft,kind:"E_FATURA" as const},evidence:{...f.evidence,kind:"E_FATURA" as const,receiverTag:"urn:mail:fixture",tagVerifiedAt:f.at,providerTagVerified:true as const,providerNumberingVerified:true as const,providerNumberingVerifiedAt:f.at}};
 await assert.rejects(()=>prepareLiveProviderNumberedRequest(ordinary),/ARCHIVE_SEPARATE_CONTRACT_REQUIRED/);
});
const response='<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:t="http://tempuri.org/" xmlns:m="http://schemas.datacontract.org/2004/07/EInvoice.Service.Model"><s:Body><t:SendArchiveInvoiceXmlWithoutInvoiceNumberResponse><t:SendArchiveInvoiceXmlWithoutInvoiceNumberResult><m:Result>Success</m:Result><m:ArchiveInvoices><m:ArchiveInvoiceReturn><m:ArchiveInvoiceNumber>ARS2026000000001</m:ArchiveInvoiceNumber><m:Ettn>aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee</m:Ettn></m:ArchiveInvoiceReturn></m:ArchiveInvoices></t:SendArchiveInvoiceXmlWithoutInvoiceNumberResult></t:SendArchiveInvoiceXmlWithoutInvoiceNumberResponse></s:Body></s:Envelope>';
test("archive numbered acknowledgement cannot be confused with report acceptance",async()=>{
 const accepted=await parseLiveArchiveAcknowledgement(response,LIVE_SEND_CONTRACT_SHA256,"ARS");assert.equal(accepted.explicitAcceptance,true);assert.equal(accepted.finalStatusVerified,false);
 assert.equal((await parseLiveArchiveAcknowledgement(response,LIVE_SEND_CONTRACT_SHA256,"ABC")).explicitAcceptance,undefined);
 const f={status:"Fatura_Olusturuldu",approvalStatus:"Onaylandi",reportStatus:"Gibe_Gonderildi",sendingStatus:"Musteriye_Gonderilmedi",isCanceled:false,isContested:false};
 assert.equal(classifyArchiveReadback(f).providerFinalReported,false);
 const final={...f,reportStatus:"Gib_Raporu_Kabul_Etti"};assert.equal(classifyArchiveReadback(final).providerFinalReported,true);assert.equal(classifyArchiveReadback(final).customerDeliveryReported,false);
 assert.equal(classifyArchiveReadback({...final,isCanceled:true}).reviewRequired,true);
 assert.equal(classifyArchiveReadback({...final,isContested:true}).providerFinalReported,false);
 assert.throws(()=>classifyArchiveReadback({...final,reportStatus:"1300"}),/ENUM_REQUIRED/);
});

// @ts-expect-error native Windows agent JavaScript is intentionally independent of Worker bundling
import {parseLiveArchiveCompanyEvidence,parseArchiveRecipientLookup,queryLiveSendEvidence} from "../../../../TOOLS/isnet/office-live-evidence.mjs";
test("archive company permission and its own series never fall back to e-invoice or web sales",()=>{
 const xml='<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:t="http://tempuri.org/" xmlns:m="http://schemas.datacontract.org/2004/07/EInvoice.Service.Model"><s:Body><t:GetCompanyResponse><t:GetCompanyResult><m:Result>Success</m:Result><m:VknTckn>0000000000</m:VknTckn><m:BayiMi>false</m:BayiMi><m:EArsivEkleyebilir>true</m:EArsivEkleyebilir><m:EArsivSeri>ARS</m:EArsivSeri><m:EArsivWebSeri>WEB</m:EArsivWebSeri><m:Seri>INV</m:Seri></t:GetCompanyResult></t:GetCompanyResponse></s:Body></s:Envelope>';
 assert.equal(parseLiveArchiveCompanyEvidence(xml,"0000000000").series,"ARS");
 assert.throws(()=>parseLiveArchiveCompanyEvidence(xml.replace("<m:EArsivEkleyebilir>true","<m:EArsivEkleyebilir>false"),"0000000000"),/ARCHIVE_PERMISSION/);
 assert.throws(()=>parseLiveArchiveCompanyEvidence(xml.replace("<m:EArsivSeri>ARS</m:EArsivSeri>",""),"0000000000"),/FIELD/);
});

test("archive lookup separates registered, no-entry, failed and malformed responses",()=>{
 const wrap=(payload:string,result="Success")=>'<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:t="http://tempuri.org/" xmlns:m="http://schemas.datacontract.org/2004/07/EInvoice.Service.Model"><s:Body><t:GetTaxPayerResponse><t:GetTaxPayerResult><m:Result>'+result+'</m:Result>'+payload+'</t:GetTaxPayerResult></t:GetTaxPayerResponse></s:Body></s:Envelope>';
 const registered=wrap('<m:TaxPayers><m:TaxPayer><m:TaxPayerTaxCode>1111111111</m:TaxPayerTaxCode></m:TaxPayer></m:TaxPayers>');
 assert.equal(parseArchiveRecipientLookup(registered,"1111111111").recipientState,"EINVOICE_REGISTERED");
 const empty=parseArchiveRecipientLookup(wrap("<m:TaxPayers/>"),"1111111111");assert.equal(empty.recipientState,"NO_ENTRY_UNCONFIRMED");assert.equal(empty.recipientNonMemberVerified,undefined);
 assert.throws(()=>parseArchiveRecipientLookup(wrap("<m:TaxPayers/>","Failed"),"1111111111"),/REJECTED/);
 assert.throws(()=>parseArchiveRecipientLookup(registered,"2222222222"),/RECEIVER/);
 assert.throws(()=>parseArchiveRecipientLookup(wrap(""),"1111111111"),/FIELD/);
 assert.throws(()=>parseArchiveRecipientLookup(wrap('<m:TaxPayers xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="true"/>'),"1111111111"),/RESPONSE/);
});
test("archive native evidence query only invokes pinned read operations",async()=>{
 const ns='<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:t="http://tempuri.org/" xmlns:m="http://schemas.datacontract.org/2004/07/EInvoice.Service.Model"><s:Body>';
 const wrap=(op:string,inner:string)=>ns+'<t:'+op+'Response><t:'+op+'Result><m:Result>Success</m:Result>'+inner+'</t:'+op+'Result></t:'+op+'Response></s:Body></s:Envelope>';
 const calls:string[]=[],now=Date.now();
 const result=await queryLiveSendEvidence({senderTax:"0000000000",receiverTax:"1111111111",kind:"E_ARSIV"},{clock:()=>now,probe:async()=>({checkedAt:now,services:[{service:"InvoiceService",status:"WSDL_DISCOVERED",httpStatus:200,sha256:LIVE_SEND_CONTRACT_SHA256},{service:"AddressBookService",status:"WSDL_DISCOVERED",httpStatus:200,sha256:"f241ca3b9f469aa985fd1986c5641eaedf453e02dc9051f5e6e0c67ecb19ea4f"}]}),fetcher:async(url:string,init:RequestInit)=>{const body=String(init.body);calls.push(body);if(url===LIVE_ENDPOINTS.InvoiceService&&body.includes("<GetCompany "))return new Response(wrap("GetCompany","<m:VknTckn>0000000000</m:VknTckn><m:BayiMi>false</m:BayiMi><m:EArsivEkleyebilir>true</m:EArsivEkleyebilir><m:EArsivSeri>ARS</m:EArsivSeri>"));if(url===LIVE_ENDPOINTS.AddressBookService&&body.includes("<GetTaxPayer "))return new Response(wrap("GetTaxPayer","<m:TaxPayers/>"));throw Error("unexpected operation");}});
 assert.equal(calls.length,2);assert.equal(result.series,"ARS");assert.equal(result.recipientState,"NO_ENTRY_UNCONFIRMED");assert.equal(result.recipientNonMemberVerified,false);assert.equal(result.deliveryContractVerified,false);assert.ok(calls.every(c=>!c.includes("SendArchive")));
});

// @ts-expect-error native mjs intentionally independent of Worker
import {buildOfficeSendRequest,executeClaimedOfficeSend} from "../../../../TOOLS/isnet/office-live-send.mjs";
import {expectedOfficialQr,verifyDecodedOfficialQr} from "./isnet-official-qr.ts";
import {compareApprovedOriginal} from "./isnet-prod-reconcile-identity.ts";
test("archive Worker and native SOAP bytes match; mock single grant and first acceptance only",async()=>{
 const f=await fixture(),scope={tenant:f.draft.tenant,deviceId:"device",instanceId:crypto.randomUUID(),fence:crypto.randomUUID()};
 const t={...scope,environment:"PROD",kind:"E_ARSIV",claimId:crypto.randomUUID(),draftId:f.draft.id,ettn:f.draft.ettn,contentSha256:f.draft.contentSha256,senderHash:f.evidence.senderHash,receiverHash:f.evidence.receiverHash,receiverTag:"",expectedSeries:f.evidence.series,contractHash:LIVE_SEND_CONTRACT_SHA256,expiresAt:f.now+60000,base64:f.base64,recipientNonMemberVerified:true,deliveryContractVerified:true,delivery:"KAGIT",internetSale:false};
 const q=await prepareLiveArchiveNumberedRequest(f),n=buildOfficeSendRequest(t,scope,f.now);assert.deepEqual(n.headers,q.headers);assert.equal(n.body,q.body);assert.equal(n.endpoint,q.endpoint);
 assert.throws(()=>buildOfficeSendRequest({...t,recipientNonMemberVerified:false},scope,f.now),/ARCHIVE_CONTRACT/);
 assert.throws(()=>buildOfficeSendRequest({...t,kind:"E_FATURA",receiverTag:"urn:mail:test"},scope,f.now),/ARCHIVE_SEPARATE/);
 let used=false,posts=0;const deps={clock:()=>f.now,probe:async()=>({checkedAt:f.now,services:[{service:"InvoiceService",status:"WSDL_DISCOVERED",httpStatus:200,sha256:LIVE_SEND_CONTRACT_SHA256}]}),consumeClaim:async(binding:Record<string,unknown>)=>{if(used)return {granted:false};used=true;assert.equal(binding.requestSha256,await sha(q.body));return {...binding,granted:true,expiresAt:f.now+10000}},fetcher:async(_url:string,init:RequestInit)=>{posts++;assert.equal(init.body,q.body);return new Response(response)}};
 const a=await executeClaimedOfficeSend(t,scope,deps);assert.equal(a.status,"PROVIDER_ACCEPTED");assert.equal(a.finalStatusVerified,false);
 assert.equal((await executeClaimedOfficeSend(t,scope,deps)).status,"NOT_DISPATCHED");assert.equal(posts,1);
});
test("archive QR and readback enforce approved identity, profile, tax and amount",async()=>{
 const f=await fixture(),original=f.u.xml.replace("LOC2026000000001","ARS2026000000001"),identity={ettn:f.draft.ettn,documentNo:"ARS2026000000001"};
 compareApprovedOriginal(f.u.xml,original,"E_ARSIV",identity);
 const q=expectedOfficialQr(original,"E_ARSIV");assert.equal(q.senaryo,"EARSIVFATURA");assert.equal(q.odenecek,"1080.00");assert.equal(q.malhizmettoplam,"1000.00");
 const spaced:Record<string,string>={...q,"hesaplanankdv (20)":q["hesaplanankdv(20)"]!};delete spaced["hesaplanankdv(20)"];
 verifyDecodedOfficialQr(original,"E_ARSIV",JSON.stringify(spaced));
 assert.throws(()=>verifyDecodedOfficialQr(original,"E_ARSIV",JSON.stringify({...spaced,"hesaplanankdv(20)":"180.00"})),/DUPLICATE/);
 assert.throws(()=>verifyDecodedOfficialQr(original,"E_ARSIV",JSON.stringify({...spaced,odenecek:"1081.00"})));
 assert.throws(()=>expectedOfficialQr(original,"E_FATURA"),/SCENARIO/);
 assert.throws(()=>compareApprovedOriginal(f.u.xml,original.replace("1080.00","1081.00"),"E_ARSIV",identity),/CONTENT_CHANGED/);
});
