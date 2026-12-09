// Exact production e-Arşiv SOAP contract, WSDL pin re-observed on DESEN
// 09.12.2026. Pure preparation and readback classification; no POST or claim.
import {LIVE_ENDPOINTS} from "./isnet-live-contract.ts";
import {LIVE_SEND_CONTRACT_SHA256} from "./isnet-live-send-contract.ts";
import {requireApprovedSend,type Profile,type Draft,type Approval,type ProviderResult} from "./isnet-official-acceptance.ts";
import {parseSoapXml} from "./isnet-soap-read.ts";
import {requireProviderUnsignedStructure} from "./isnet-soap-provider-numbering.ts";
const S="http://schemas.xmlsoap.org/soap/envelope/",T="http://tempuri.org/",M="http://schemas.datacontract.org/2004/07/EInvoice.Service.Model";
const U="urn:oasis:names:specification:ubl:schema:xsd:",B=U+"CommonBasicComponents-2",A=U+"CommonAggregateComponents-2";
const OP="SendArchiveInvoiceXmlWithoutInvoiceNumber";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,number=/^[A-Z0-9]{3}[0-9]{13}$/,hash=/^[a-f0-9]{64}$/;
type Node={uri:string;local:string;text:string;attrs:Record<string,string>;children:Node[]};
const one=(n:Node,uri:string,local:string)=>{const a=n.children.filter(x=>x.uri===uri&&x.local===local);if(a.length!==1)throw Error("ARCHIVE_CONTRACT_FIELD");return a[0]!};
const scalar=(n:Node,uri:string,local:string)=>{const x=one(n,uri,local);if(x.children.length)throw Error("ARCHIVE_CONTRACT_SCALAR");return x.text.trim()};
const digest=async(b:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new Uint8Array(b))),v=>v.toString(16).padStart(2,"0")).join("");
const fresh=(v:string,now:number)=>{const age=now-Date.parse(v);return Number.isFinite(age)&&age>=0&&age<=900000};
async function partyHash(n:Node,wrapper:string){
 const p=one(one(n,A,wrapper),A,"Party"),ids=p.children.filter(x=>x.uri===A&&x.local==="PartyIdentification").flatMap(x=>x.children.filter(y=>y.uri===B&&y.local==="ID"&&["VKN","TCKN"].includes(y.attrs.schemeID)));
 if(ids.length!==1||ids[0]!.attrs.schemeID!=="VKN"||ids[0]!.children.length||!/^\d{10}$/.test(ids[0]!.text.trim()))throw Error("ARCHIVE_B2B_PARTY_REQUIRED");
 return digest(new TextEncoder().encode(ids[0]!.text.trim()));
}
type Evidence={tenant:string;environment:"PROD";kind:"E_ARSIV";contractHash:string;wsdlVerifiedAt:string;senderHash:string;receiverHash:string;companyPermissionVerified:true;companyResponseSha256:string;companyVerifiedAt:string;series:string;recipientNonMemberVerified:true;recipientResponseSha256:string;recipientVerifiedAt:string;deliveryContractVerified:true;delivery:"KAGIT";internetSale:false;validation:{mode:"earchive";contentSha256:string;providerUnsignedInputVerified:true;validationCopySchemaVerified:true;validationCopySchematronVerified:true;verifiedAt:string}};
/** Caller must load trusted independent evidence. Empty address book results,
 * failed SOAP lookups and a missing mailbox are NOT nonmember evidence. */
export async function prepareLiveArchiveNumberedRequest(x:{profile:Profile;draft:Draft&{kind:"E_ARSIV"};approval:Approval;base64:string;evidence:Evidence;now:number}){
 const {profile,draft,approval,base64,evidence:e,now}=x;
 if(draft.kind!=="E_ARSIV"||draft.environment!=="PROD"||profile.environment!=="PROD"||profile.endpoint!==LIVE_ENDPOINTS.InvoiceService||profile.contractRevision!==LIVE_SEND_CONTRACT_SHA256)throw Error("ARCHIVE_PROFILE_REQUIRED");
 requireApprovedSend(profile,draft,approval,now);
 if(!e||e.tenant!==draft.tenant||e.environment!=="PROD"||e.kind!=="E_ARSIV"||e.contractHash!==LIVE_SEND_CONTRACT_SHA256||!fresh(e.wsdlVerifiedAt,now))throw Error("ARCHIVE_WSDL_REQUIRED");
 if(e.companyPermissionVerified!==true||!hash.test(e.companyResponseSha256)||!fresh(e.companyVerifiedAt,now)||!/^[A-Z0-9]{3}$/.test(e.series))throw Error("ARCHIVE_COMPANY_SERIES_REQUIRED");
 if(e.recipientNonMemberVerified!==true||!hash.test(e.recipientResponseSha256)||!fresh(e.recipientVerifiedAt,now)||!hash.test(e.senderHash)||!hash.test(e.receiverHash)||e.senderHash===e.receiverHash)throw Error("ARCHIVE_RECIPIENT_REGISTRATION_REQUIRED");
 if(e.deliveryContractVerified!==true||e.delivery!=="KAGIT"||e.internetSale!==false)throw Error("ARCHIVE_DELIVERY_CONTRACT_REQUIRED");
 const v=e.validation;
 if(!v||v.mode!=="earchive"||v.contentSha256!==draft.contentSha256||v.providerUnsignedInputVerified!==true||v.validationCopySchemaVerified!==true||v.validationCopySchematronVerified!==true||!fresh(v.verifiedAt,now))throw Error("ARCHIVE_VALIDATION_REQUIRED");
 if(!base64||base64.length>14000000||base64.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))throw Error("ARCHIVE_PAYLOAD_INVALID");
 const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));if(await digest(bytes)!==draft.contentSha256)throw Error("ARCHIVE_PAYLOAD_CHANGED");
 const xml=new TextDecoder("utf-8",{fatal:true}).decode(bytes),root:Node=parseSoapXml(xml);
 if(/urn:kyerp:qa:never-send|UNSIGNED_TEST_ONLY|NOT FOR SENDING|GONDERILMEYECEK|GÖNDERİLMEYECEK|RESM[IİÎ] BELGE DEĞ[Iİ]LD[Iİ]R/i.test(xml))throw Error("ARCHIVE_DRAFT_MARKER");
 if(root.uri!==U+"Invoice-2"||root.local!=="Invoice"||scalar(root,B,"ProfileID")!=="EARSIVFATURA"||scalar(root,B,"InvoiceTypeCode")!=="SATIS"||scalar(root,B,"DocumentCurrencyCode")!=="TRY"||scalar(root,B,"UUID").toLowerCase()!==draft.ettn.toLowerCase()||!number.test(scalar(root,B,"ID")))throw Error("ARCHIVE_UBL_IDENTITY");
 if(await partyHash(root,"AccountingSupplierParty")!==e.senderHash||await partyHash(root,"AccountingCustomerParty")!==e.receiverHash)throw Error("ARCHIVE_PARTY_CHANGED");
 const refs=root.children.filter(n=>n.uri===A&&n.local==="AdditionalDocumentReference");
 // No arbitrary mail templates, URLs or web-sale extras in this first scope.
 if(refs.length!==1||scalar(refs[0]!,B,"DocumentTypeCode")!=="EREPSENDT"||scalar(refs[0]!,B,"ID")!=="KAGIT"||scalar(refs[0]!,B,"IssueDate")!==scalar(root,B,"IssueDate")||refs[0]!.children.length!==3)throw Error("ARCHIVE_DELIVERY_MISMATCH");
 requireProviderUnsignedStructure(bytes,"E_FATURA");
 const body='<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="'+S+'" xmlns:m="'+M+'"><s:Body><'+OP+' xmlns="'+T+'"><request><m:ArchiveInvoices><m:ArchiveInvoiceXml><m:ArchiveInvoiceContent>'+base64+'</m:ArchiveInvoiceContent><m:SendMailAutomatically>false</m:SendMailAutomatically></m:ArchiveInvoiceXml></m:ArchiveInvoices></request></'+OP+'></s:Body></s:Envelope>';
 return {endpoint:LIVE_ENDPOINTS.InvoiceService,headers:{"Content-Type":"text/xml; charset=utf-8","SOAPAction":'"'+T+"IInvoiceService/"+OP+'"'},body,expectedSeries:e.series,contractHash:LIVE_SEND_CONTRACT_SHA256,sendAllowed:false as const};
}
export async function parseLiveArchiveAcknowledgement(xml:string,contractHash:string,series:string):Promise<ProviderResult>{
 const unknown:ProviderResult={transport:"RESPONSE"};
 if(contractHash!==LIVE_SEND_CONTRACT_SHA256||!/^[A-Z0-9]{3}$/.test(series)||xml.length>4000000)return unknown;
 try{const root:Node=parseSoapXml(xml);if(root.uri!==S||root.local!=="Envelope")return unknown;
 const b=one(root,S,"Body");if(b.children.length!==1)return unknown;
 const r=one(one(b,T,OP+"Response"),T,OP+"Result");if(scalar(r,M,"Result")!=="Success")return unknown;
 const l=one(r,M,"ArchiveInvoices");if(l.children.length!==1)return unknown;
 const item=one(l,M,"ArchiveInvoiceReturn"),ettn=scalar(item,M,"Ettn"),documentNo=scalar(item,M,"ArchiveInvoiceNumber");
 if(!uuid.test(ettn)||!number.test(documentNo)||!documentNo.startsWith(series))return unknown;
 return {transport:"RESPONSE",explicitAcceptance:true,ettn,documentNo,responseEvidenceSha256:await digest(new TextEncoder().encode(xml)),finalStatusVerified:false};
 }catch{return unknown}
}
// Actual ArchiveInvoice enum values observed in pinned live WSDL. GİB report
// acceptance is distinct from invoice creation, approval and customer delivery.
export function classifyArchiveReadback(x:{status:string;approvalStatus:string;reportStatus:string;sendingStatus:string;isCanceled:boolean;isContested:boolean}){
 const sets=[["Fatura_Hazirlaniyor","Fatura_Imzalaniyor","Pdf_Hazirlaniyor","Pdf_Imzalaniyor","Fatura_Olusturuldu","Silindi"],["Onay_Bekliyor","Onaylandi","Reddedildi","Onay_Akisinda"],["Gibe_Otomatik_Raporlanacaktir","Gibe_Gonderiliyor","Gibe_Gonderildi","Gibe_Gonderilirken_Sistem_Hatasi_Olustu","Gib_Tarafinda_Hata_Olustu","Gib_Raporu_Kabul_Etti"],["Musteriye_Gonderilmedi","Musteriye_Gonderiliyor","Musteriye_Gonderildi","Musteriye_Gonderilirken_Hata_Olustu"]];
 if(![x.status,x.approvalStatus,x.reportStatus,x.sendingStatus].every((v,i)=>sets[i]!.includes(v))||typeof x.isCanceled!=="boolean"||typeof x.isContested!=="boolean")throw Error("ARCHIVE_READBACK_ENUM_REQUIRED");
 const created=x.status==="Fatura_Olusturuldu",approved=x.approvalStatus==="Onaylandi",reported=x.reportStatus==="Gib_Raporu_Kabul_Etti";
 const review=x.isCanceled||x.isContested||x.status==="Silindi"||x.approvalStatus==="Reddedildi"||x.reportStatus.includes("Hata")||x.sendingStatus.includes("Hata")||(reported&&(!created||!approved));
 return {created,approved,reportAccepted:reported&&!review,customerDeliveryReported:x.sendingStatus==="Musteriye_Gonderildi",reviewRequired:review,providerFinalReported:created&&approved&&reported&&!review};
}
