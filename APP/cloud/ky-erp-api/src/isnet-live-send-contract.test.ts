import test from "node:test";import assert from "node:assert/strict";
import {prepareLiveProviderNumberedRequest,parseLiveNumberedAcknowledgement,LIVE_SEND_CONTRACT_SHA256} from "./isnet-live-send-contract.ts";
import {LIVE_ENDPOINTS} from "./isnet-live-contract.ts";
import type {Draft,Profile,Approval} from "./isnet-official-acceptance.ts";
const U="urn:oasis:names:specification:ubl:schema:xsd:",S="http://schemas.xmlsoap.org/soap/envelope/",T="http://tempuri.org/",M="http://schemas.datacontract.org/2004/07/EInvoice.Service.Model";
const ettn="11111111-2222-3333-4444-555555555555",assigned="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const hash=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),v=>v.toString(16).padStart(2,"0")).join("");
const sender="00000000000",receiver="0000000000",kind="E_FATURA" as const;
const party=(tag:string,id:string,scheme:string)=>"<a:"+tag+"><a:Party><a:PartyIdentification><b:ID schemeID='"+scheme+"'>"+id+"</b:ID></a:PartyIdentification></a:Party></a:"+tag+">";
const xml='<Invoice xmlns="'+U+'Invoice-2" xmlns:b="'+U+'CommonBasicComponents-2" xmlns:a="'+U+'CommonAggregateComponents-2" xmlns:e="'+U+'CommonExtensionComponents-2"><e:UBLExtensions><e:UBLExtension><e:ExtensionContent/></e:UBLExtension></e:UBLExtensions><b:ID>LOC2026000000001</b:ID><b:UUID>'+ettn+'</b:UUID><a:Signature><b:ID>'+sender+'</b:ID><a:DigitalSignatureAttachment><a:ExternalReference><b:URI>#Signature</b:URI></a:ExternalReference></a:DigitalSignatureAttachment></a:Signature>'+party("AccountingSupplierParty",sender,"TCKN")+party("AccountingCustomerParty",receiver,"VKN")+'</Invoice>';
async function fixture(){
 const now=Date.now(),at=new Date(now).toISOString(),contentSha256=await hash(xml);
 const draft:Draft&{kind:typeof kind}={tenant:"fixture",environment:"PROD",kind,direction:"OUTGOING",id:"one",version:"1",ettn,contentSha256,status:"APPROVED"};
 const profile:Profile={tenant:draft.tenant,environment:"PROD",contractRevision:LIVE_SEND_CONTRACT_SHA256,endpoint:LIVE_ENDPOINTS.InvoiceService,reviewedEndpoints:[LIVE_ENDPOINTS.InvoiceService],credentialRef:"fixture",companyVerified:true,enabled:true,evidence:[{tenant:draft.tenant,environment:"PROD",contractRevision:LIVE_SEND_CONTRACT_SHA256,companyVerified:true,providerVerified:true,evidenceId:"fixture",operation:"document.submit",kind,direction:"OUTGOING"}]};
 const approval:Approval={tenant:draft.tenant,environment:"PROD",draftId:draft.id,version:draft.version,ettn,contentSha256,userId:"fixture",approvedAt:at,explicit:true};
 const evidence={tenant:draft.tenant,environment:"PROD" as const,kind,contractHash:LIVE_SEND_CONTRACT_SHA256,wsdlVerifiedAt:at,senderHash:await hash(sender),receiverHash:await hash(receiver),receiverTag:"urn:mail:fixture&alias",tagVerifiedAt:at,providerTagVerified:true as const,providerNumberingVerified:true as const,providerNumberingVerifiedAt:at,series:"TST",validation:{contentSha256,providerUnsignedInputVerified:true as const,validationCopySchemaVerified:true as const,validationCopySchematronVerified:true as const,verifiedAt:at}};
 return {now,draft,profile,approval,evidence,base64:Buffer.from(xml).toString("base64")};
}
test("production-only prepared request preserves verified TCKN and VKN, does not send",async()=>{
 const f=await fixture(),req=await prepareLiveProviderNumberedRequest(f);
 assert.equal(req.endpoint,LIVE_ENDPOINTS.InvoiceService);
 assert.equal(req.headers.SOAPAction,'"http://tempuri.org/IInvoiceService/SendInvoiceXmlWithoutInvoiceNumber"');
 assert.ok(req.body.indexOf("InvoiceContent>")<req.body.indexOf("ReceiverTag>"));
 assert.match(req.body,/fixture&amp;alias/);assert.equal(req.sendAllowed,false);
 assert.doesNotMatch(req.body,/CompanyVendorNumber/);
 await assert.rejects(()=>prepareLiveProviderNumberedRequest({...f,profile:{...f.profile,environment:"TEST"}}),/LIVE_PROFILE_REQUIRED/);
 await assert.rejects(()=>prepareLiveProviderNumberedRequest({...f,profile:{...f.profile,evidence:[]}}),/CAPABILITY_NOT_VERIFIED/);
 await assert.rejects(()=>prepareLiveProviderNumberedRequest({...f,approval:{...f.approval,version:"other"}}),/APPROVAL_MISMATCH/);
 await assert.rejects(()=>prepareLiveProviderNumberedRequest({...f,evidence:{...f.evidence,wsdlVerifiedAt:"2020-01-01"}}),/LIVE_CONTRACT_UNVERIFIED/);
 await assert.rejects(()=>prepareLiveProviderNumberedRequest({...f,evidence:{...f.evidence,receiverHash:"a".repeat(64)}}),/LIVE_UBL_PARTY_MISMATCH/);
 await assert.rejects(()=>prepareLiveProviderNumberedRequest({...f,base64:"QUJD"}),/LIVE_UBL_HASH_MISMATCH/);
});
test("production acknowledgement must match verified series and never means final",async()=>{
 const op="SendInvoiceXmlWithoutInvoiceNumber";
 const response='<s:Envelope xmlns:s="'+S+'" xmlns:t="'+T+'" xmlns:m="'+M+'"><s:Body><t:'+op+'Response><t:'+op+'Result><m:Result>Success</m:Result><m:Invoices><m:InvoiceReturn><m:Ettn>'+assigned+'</m:Ettn><m:InvoiceNumber>TST2026000000001</m:InvoiceNumber></m:InvoiceReturn></m:Invoices></t:'+op+'Result></t:'+op+'Response></s:Body></s:Envelope>';
 const result=await parseLiveNumberedAcknowledgement(response,kind,LIVE_SEND_CONTRACT_SHA256,"TST");
 assert.equal(result.ettn,assigned);assert.equal(result.explicitAcceptance,true);assert.equal(result.finalStatusVerified,false);
 assert.equal((await parseLiveNumberedAcknowledgement(response,kind,LIVE_SEND_CONTRACT_SHA256,"BAD")).explicitAcceptance,undefined);
 assert.equal((await parseLiveNumberedAcknowledgement(response,kind,"a".repeat(64),"TST")).explicitAcceptance,undefined);
});
