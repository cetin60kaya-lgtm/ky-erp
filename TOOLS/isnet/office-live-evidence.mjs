// Read-only production evidence, called only from the authorized office agent.
// No arbitrary URLs, no unfiltered taxpayer search, no document submission.
import {createHash} from "node:crypto";
import {LIVE_ENDPOINTS,probeLiveWsdl} from "./live-wsdl-probe.mjs";
import {LIVE_SEND_HASH} from "./office-live-send.mjs";
import {parseSoapXml} from "./office-live-read.mjs";
export const ADDRESS_WSDL_HASH="f241ca3b9f469aa985fd1986c5641eaedf453e02dc9051f5e6e0c67ecb19ea4f";
const S="http://schemas.xmlsoap.org/soap/envelope/",T="http://tempuri.org/",M="http://schemas.datacontract.org/2004/07/EInvoice.Service.Model",A="http://schemas.microsoft.com/2003/10/Serialization/Arrays";
const sha=x=>createHash("sha256").update(x).digest("hex"),tax=x=>typeof x==="string"&&/^\d{10,11}$/.test(x);
const one=(n,uri,local)=>{const a=n.children.filter(x=>x.uri===uri&&x.local===local);if(a.length!==1)throw Error("LIVE_EVIDENCE_FIELD");return a[0]};
const scalar=(n,uri,local)=>{const x=one(n,uri,local);if(x.children.length)throw Error("LIVE_EVIDENCE_SCALAR");return x.text.trim()};
const flag=(n,local)=>{const v=scalar(n,M,local);if(!["true","false","1","0"].includes(v))throw Error("LIVE_EVIDENCE_FLAG");return v==="true"||v==="1"};
function result(xml,op){const r=parseSoapXml(xml);if(r.uri!==S||r.local!=="Envelope")throw Error("LIVE_EVIDENCE_ENVELOPE");const b=one(r,S,"Body");if(b.children.length!==1)throw Error("LIVE_EVIDENCE_BODY");const v=one(one(b,T,op+"Response"),T,op+"Result");if(scalar(v,M,"Result")!=="Success")throw Error("LIVE_EVIDENCE_REJECTED");return v}
export function parseLiveCompanyEvidence(xml,expectedTax,kind){
 if(!tax(expectedTax)||!["E_FATURA","E_IRSALIYE"].includes(kind))throw Error("LIVE_EVIDENCE_INPUT");
 const n=result(xml,"GetCompany");
 if(scalar(n,M,"VknTckn")!==expectedTax)throw Error("LIVE_EVIDENCE_COMPANY");
 if(flag(n,"BayiMi"))throw Error("LIVE_EVIDENCE_DEALER_REVIEW");
 const invoice=kind==="E_FATURA";
 if(!flag(n,invoice?"FaturaKesebilir":"EIrsaliyeEkleyebilir"))throw Error("LIVE_EVIDENCE_PERMISSION");
 const series=scalar(n,M,invoice?"Seri":"IrsaliyeSeri");
 if(!/^[A-Z0-9]{3}$/.test(series))throw Error("LIVE_EVIDENCE_SERIES");
 return {senderHash:sha(expectedTax),series,companyResponseSha256:sha(xml)};
}
// Separate archive capability; use the live GetCompany field names, never
// fall back to the ordinary invoice or web-sales series.
export function parseLiveArchiveCompanyEvidence(xml,expectedTax){
 if(typeof expectedTax!=="string"||!/^\d{10}$/.test(expectedTax))throw Error("LIVE_EVIDENCE_INPUT");
 const n=result(xml,"GetCompany");
 if(scalar(n,M,"VknTckn")!==expectedTax)throw Error("LIVE_EVIDENCE_COMPANY");
 if(flag(n,"BayiMi"))throw Error("LIVE_EVIDENCE_DEALER_REVIEW");
 if(!flag(n,"EArsivEkleyebilir"))throw Error("LIVE_EVIDENCE_ARCHIVE_PERMISSION");
 const series=scalar(n,M,"EArsivSeri");
 if(!/^[A-Z0-9]{3}$/.test(series))throw Error("LIVE_EVIDENCE_ARCHIVE_SERIES");
 return {senderHash:sha(expectedTax),series,companyResponseSha256:sha(xml),companyPermissionVerified:true};
}
export function parseLiveReceiverEvidence(xml,expectedTax,kind,preferredTag){
 if(!tax(expectedTax)||!["E_FATURA","E_IRSALIYE"].includes(kind))throw Error("LIVE_EVIDENCE_INPUT");
 const op=kind==="E_FATURA"?"GetTaxPayer":"GetDespatchTaxPayer",n=result(xml,op),list=one(n,M,"TaxPayers");
 if(list.children.length!==1)throw Error("LIVE_EVIDENCE_TAXPAYER_COUNT");
 const p=one(list,M,"TaxPayer");if(scalar(p,M,"TaxPayerTaxCode")!==expectedTax)throw Error("LIVE_EVIDENCE_RECEIVER");
 const tags=one(p,M,"InboxTagList").children.map(x=>{if(x.uri!==A||x.local!=="string"||x.children.length||!/^urn:mail:[^\s<>]{1,490}$/i.test(x.text.trim()))throw Error("LIVE_EVIDENCE_TAG");return x.text.trim()});
 if(!tags.length||new Set(tags).size!==tags.length)throw Error("LIVE_EVIDENCE_TAG");
 const receiverTag=preferredTag===undefined&&tags.length===1?tags[0]:preferredTag;
 if(typeof receiverTag!=="string"||!tags.includes(receiverTag))throw Error("LIVE_EVIDENCE_TAG_SELECTION");
 return {receiverHash:sha(expectedTax),receiverTag,tagResponseSha256:sha(xml)};
}
// Empty successful list is observable evidence, not confirmed non-membership.
export function parseArchiveRecipientLookup(xml,expectedTax){
 if(!/^\d{10}$/.test(expectedTax))throw Error("LIVE_EVIDENCE_INPUT");
 const n=result(xml,"GetTaxPayer"),list=one(n,M,"TaxPayers");
 if(list.text.trim()||Object.keys(list.attrs).some(k=>k.endsWith(":nil")||k==="nil"))throw Error("LIVE_ARCHIVE_RECIPIENT_RESPONSE");
 const rows=list.children;
 if(rows.length===0)return {receiverHash:sha(expectedTax),recipientResponseSha256:sha(xml),recipientState:"NO_ENTRY_UNCONFIRMED"};
 if(rows.some(p=>p.uri!==M||p.local!=="TaxPayer"||scalar(p,M,"TaxPayerTaxCode")!==expectedTax))throw Error("LIVE_EVIDENCE_RECEIVER");
 return {receiverHash:sha(expectedTax),recipientResponseSha256:sha(xml),recipientState:"EINVOICE_REGISTERED"};
}
async function bounded(r){if(r.status!==200||!r.body)throw Error("LIVE_EVIDENCE_HTTP");const rd=r.body.getReader(),chunks=[];let n=0;try{for(;;){const x=await rd.read();if(x.done)break;n+=x.value.byteLength;if(n>4000000){await rd.cancel();throw Error("LIVE_EVIDENCE_LIMIT")}chunks.push(Buffer.from(x.value))}}finally{rd.releaseLock()}return new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks))}
async function read(fetcher,service,op,field,value){
 const body='<s:Envelope xmlns:s="'+S+'" xmlns:m="'+M+'"><s:Body><'+op+' xmlns="'+T+'"><request><m:'+field+'>'+value+'</m:'+field+'></request></'+op+'></s:Body></s:Envelope>';
 return bounded(await fetcher(LIVE_ENDPOINTS[service],{method:"POST",headers:{"Content-Type":"text/xml; charset=utf-8",SOAPAction:'"'+T+"I"+service+"/"+op+'"'},body,redirect:"manual",signal:AbortSignal.timeout(25000)}));
}
export async function queryLiveSendEvidence(input,{fetcher=fetch,probe=probeLiveWsdl,clock=Date.now}={}){
 const {senderTax,receiverTax,kind,preferredTag}=input||{};
 if(!tax(senderTax)||!tax(receiverTax)||senderTax===receiverTax||!["E_FATURA","E_IRSALIYE","E_ARSIV"].includes(kind))throw Error("LIVE_EVIDENCE_INPUT");
 if(kind==="E_ARSIV"&&(!/^\d{10}$/.test(senderTax)||!/^\d{10}$/.test(receiverTax)||preferredTag))throw Error("LIVE_ARCHIVE_SCOPE");
 const p=await probe(fetcher,clock),now=clock();
 if(!p||!Number.isSafeInteger(p.checkedAt)||p.checkedAt>now||now-p.checkedAt>60000)throw Error("LIVE_EVIDENCE_WSDL");
 for(const [service,hash] of [["InvoiceService",LIVE_SEND_HASH],["AddressBookService",ADDRESS_WSDL_HASH]])if(!p.services?.some(x=>x.service===service&&x.status==="WSDL_DISCOVERED"&&x.httpStatus===200&&x.sha256===hash))throw Error("LIVE_EVIDENCE_WSDL");
 const companyXml=await read(fetcher,"InvoiceService","GetCompany","CompanyTaxCode",senderTax);
 if(kind==="E_ARSIV"){
  const company=parseLiveArchiveCompanyEvidence(companyXml,senderTax),companyVerifiedAt=new Date(clock()).toISOString();
  const recipient=parseArchiveRecipientLookup(await read(fetcher,"AddressBookService","GetTaxPayer","TaxPayerTaxCode",receiverTax),receiverTax);
  return {environment:"PROD",kind,contractHash:LIVE_SEND_HASH,addressContractHash:ADDRESS_WSDL_HASH,wsdlVerifiedAt:new Date(p.checkedAt).toISOString(),...company,...recipient,companyVerifiedAt,recipientVerifiedAt:new Date(clock()).toISOString(),recipientNonMemberVerified:false,deliveryContractVerified:false};
 }
 const company=parseLiveCompanyEvidence(companyXml,senderTax,kind);
 const receiver=parseLiveReceiverEvidence(await read(fetcher,"AddressBookService",kind==="E_FATURA"?"GetTaxPayer":"GetDespatchTaxPayer","TaxPayerTaxCode",receiverTax),receiverTax,kind,preferredTag);
 return {environment:"PROD",kind,contractHash:LIVE_SEND_HASH,addressContractHash:ADDRESS_WSDL_HASH,wsdlVerifiedAt:new Date(p.checkedAt).toISOString(),...company,...receiver,providerTagVerified:true,providerNumberingVerified:true,providerNumberingVerifiedAt:new Date(clock()).toISOString(),tagVerifiedAt:new Date(clock()).toISOString()};
}
