// Production contract from the live InvoiceService singleWsdl observed twice on
// DESEN on 08.12.2026 (HTTP 200). This module prepares a request only.
// It does NOT grant a provider capability, create a claim or send a document.
import {LIVE_ENDPOINTS} from "./isnet-live-contract.ts";
import {requireApprovedSend,type Profile,type Draft,type Approval,type ProviderResult} from "./isnet-official-acceptance.ts";
import {parseSoapXml} from "./isnet-soap-read.ts";
import {requireProviderUnsignedStructure,parseProviderNumberedTestResponse} from "./isnet-soap-provider-numbering.ts";

export const LIVE_SEND_CONTRACT_SHA256="5811099a7a466428c756ad90da16f99dfd93b646dbc33e1ba483c7a175a6bac7";
const S="http://schemas.xmlsoap.org/soap/envelope/",T="http://tempuri.org/",M="http://schemas.datacontract.org/2004/07/EInvoice.Service.Model";
const U="urn:oasis:names:specification:ubl:schema:xsd:",B=U+"CommonBasicComponents-2",A=U+"CommonAggregateComponents-2";
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,HASH=/^[a-f0-9]{64}$/;
type Kind="E_FATURA"|"E_IRSALIYE";
type Node={uri:string;local:string;text:string;attrs:Record<string,string>;children:Node[]};
const info=(kind:Kind)=>{
 if(kind==="E_FATURA")return {op:"SendInvoiceXmlWithoutInvoiceNumber",list:"Invoices",item:"InvoiceXml",content:"InvoiceContent",root:"Invoice",supplier:"AccountingSupplierParty",customer:"AccountingCustomerParty"};
 if(kind==="E_IRSALIYE")return {op:"SendDespatchAdviceXmlWithoutDespatchAdviceNumber",list:"DespatchAdvices",item:"DespatchAdviceXml",content:"DespatchAdviceContent",root:"DespatchAdvice",supplier:"DespatchSupplierParty",customer:"DeliveryCustomerParty"};
 throw Error("LIVE_KIND_UNSUPPORTED");
};
const one=(n:Node,uri:string,local:string)=>{const nodes=n.children.filter(x=>x.uri===uri&&x.local===local);if(nodes.length!==1)throw Error("LIVE_UBL_IDENTITY_FIELD");return nodes[0];};
const scalar=(n:Node)=>{if(n.children.length)throw Error("LIVE_UBL_IDENTITY_FIELD");return n.text.trim();};
const digest=async(b:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new Uint8Array(b))),v=>v.toString(16).padStart(2,"0")).join("");
const esc=(s:string)=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&apos;");
const fresh=(date:string,now:number)=>{const age=now-Date.parse(date);return Number.isFinite(age)&&age>=0&&age<=15*60000;};
async function partyHash(root:Node,wrapper:string){
 const p=one(one(root,A,wrapper),A,"Party");
 const ids=p.children.filter(x=>x.uri===A&&x.local==="PartyIdentification").flatMap(x=>x.children.filter(n=>n.uri===B&&n.local==="ID"&&["VKN","TCKN"].includes(n.attrs.schemeID)));
 if(ids.length!==1)throw Error("LIVE_UBL_PARTY_IDENTITY");
 const id=scalar(ids[0]);if(!(ids[0].attrs.schemeID==="VKN"?/^\d{10}$/:/^\d{11}$/).test(id))throw Error("LIVE_UBL_PARTY_IDENTITY");
 return digest(new TextEncoder().encode(id));
}
type LiveEvidence={tenant:string;environment:"PROD";kind:Kind;contractHash:string;wsdlVerifiedAt:string;senderHash:string;receiverHash:string;receiverTag:string;tagVerifiedAt:string;providerTagVerified:true;providerNumberingVerified:true;providerNumberingVerifiedAt:string;series:string;validation:{contentSha256:string;providerUnsignedInputVerified:true;validationCopySchemaVerified:true;validationCopySchematronVerified:true;verifiedAt:string}};
/** Evidence must be loaded from trusted server records, never directly from a client body. */
export async function prepareLiveProviderNumberedRequest(args:{profile:Profile;draft:Draft&{kind:Kind};approval:Approval;base64:string;evidence:LiveEvidence;now:number}){
 const {profile,draft,approval,base64,evidence:e,now}=args,i=info(draft.kind);
 if(profile.environment!=="PROD"||draft.environment!=="PROD"||profile.endpoint!==LIVE_ENDPOINTS.InvoiceService||profile.contractRevision!==LIVE_SEND_CONTRACT_SHA256)throw Error("LIVE_PROFILE_REQUIRED");
 requireApprovedSend(profile,draft,approval,now);
 if(!e||e.tenant!==draft.tenant||e.kind!==draft.kind||e.environment!=="PROD"||e.contractHash!==LIVE_SEND_CONTRACT_SHA256||!fresh(e.wsdlVerifiedAt,now))throw Error("LIVE_CONTRACT_UNVERIFIED");
 if(e.providerNumberingVerified!==true||!fresh(e.providerNumberingVerifiedAt,now)||!/^[A-Z0-9]{3}$/.test(e.series))throw Error("LIVE_NUMBERING_UNVERIFIED");
 if(e.providerTagVerified!==true||!fresh(e.tagVerifiedAt,now)||!HASH.test(e.senderHash)||!HASH.test(e.receiverHash)||e.senderHash===e.receiverHash||!/^urn:mail:[^\s<>]{1,490}$/i.test(e.receiverTag))throw Error("LIVE_RECEIVER_TAG_UNVERIFIED");
 if(!e.validation||e.validation.contentSha256!==draft.contentSha256||e.validation.providerUnsignedInputVerified!==true||e.validation.validationCopySchemaVerified!==true||e.validation.validationCopySchematronVerified!==true||!fresh(e.validation.verifiedAt,now))throw Error("LIVE_UBL_VALIDATION_REQUIRED");
 if(!base64||base64.length>14000000||base64.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))throw Error("LIVE_PAYLOAD_INVALID");
 const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));if(await digest(bytes)!==draft.contentSha256.toLowerCase())throw Error("LIVE_UBL_HASH_MISMATCH");
 const xml=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
 if(/urn:kyerp:qa:never-send|UNSIGNED_TEST_ONLY|NOT FOR SENDING|GONDERILMEYECEK|GÖNDERİLMEYECEK|RESM[IİÎ] BELGE DEĞ[Iİ]LD[Iİ]R/i.test(xml))throw Error("LIVE_DRAFT_MARKER");
 const root:Node=parseSoapXml(xml);
 if(root.children.some(n=>n.uri===B&&n.local==="ProfileID"&&n.text.trim()==="EARSIVFATURA"))throw Error("LIVE_ARCHIVE_SEPARATE_CONTRACT_REQUIRED");
 if(root.local!==i.root||root.uri!==U+i.root+"-2")throw Error("LIVE_UBL_KIND_MISMATCH");
 const ettn=scalar(one(root,B,"UUID")),localNumber=scalar(one(root,B,"ID"));
 if(!UUID.test(ettn)||ettn.toLowerCase()!==draft.ettn.toLowerCase()||!/^[A-Z0-9]{3}[0-9]{13}$/.test(localNumber))throw Error("LIVE_UBL_DOCUMENT_IDENTITY");
 if(await partyHash(root,i.supplier)!==e.senderHash||await partyHash(root,i.customer)!==e.receiverHash)throw Error("LIVE_UBL_PARTY_MISMATCH");
 requireProviderUnsignedStructure(bytes,draft.kind);
 const inner="<m:"+i.list+"><m:"+i.item+"><m:"+i.content+">"+base64+"</m:"+i.content+"><m:ReceiverTag>"+esc(e.receiverTag)+"</m:ReceiverTag></m:"+i.item+"></m:"+i.list+">";
 // Direct company mode only. A vendor-numbered company needs separate verified evidence.
 return {endpoint:LIVE_ENDPOINTS.InvoiceService,headers:{"Content-Type":"text/xml; charset=utf-8","SOAPAction":'"'+T+"IInvoiceService/"+i.op+'"'},body:'<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="'+S+'" xmlns:m="'+M+'"><s:Body><'+i.op+' xmlns="'+T+'"><request>'+inner+'</request></'+i.op+'></s:Body></s:Envelope>',contractHash:LIVE_SEND_CONTRACT_SHA256,expectedSeries:e.series,sendAllowed:false as const};
}
/** The live WSDL has the same numbered response QNames as the tested TEST contract.
 * Reuse the existing pure parser, require the verified production series, and
 * never interpret a first acknowledgement as final GIB status. */
export async function parseLiveNumberedAcknowledgement(xml:string,kind:Kind,contractHash:string,expectedSeries:string):Promise<ProviderResult>{
 if(contractHash!==LIVE_SEND_CONTRACT_SHA256||!/^[A-Z0-9]{3}$/.test(expectedSeries))return {transport:"RESPONSE"};
 const r=await parseProviderNumberedTestResponse(xml,kind);
 if(r.explicitAcceptance!==true||!r.documentNo?.startsWith(expectedSeries))return {transport:"RESPONSE"};
 return {...r,finalStatusVerified:false};
}
