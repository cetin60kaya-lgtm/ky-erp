// Production office transport. Only a server-issued, durable one-time claim
// may authorize the fixed SOAP POST. Not called by the read-only heartbeat yet.
import {createHash} from "node:crypto";
import {LIVE_ENDPOINTS,probeLiveWsdl} from "./live-wsdl-probe.mjs";
import {parseSoapXml} from "./office-live-read.mjs";
export const LIVE_SEND_HASH="5811099a7a466428c756ad90da16f99dfd93b646dbc33e1ba483c7a175a6bac7";
const S="http://schemas.xmlsoap.org/soap/envelope/",T="http://tempuri.org/",M="http://schemas.datacontract.org/2004/07/EInvoice.Service.Model";
const U="urn:oasis:names:specification:ubl:schema:xsd:",B=U+"CommonBasicComponents-2",A=U+"CommonAggregateComponents-2",E=U+"CommonExtensionComponents-2";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,hash=/^[a-f0-9]{64}$/,id=/^[A-Za-z0-9_-]{1,100}$/;
const sha=b=>createHash("sha256").update(b).digest("hex");
const esc=s=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&apos;");
const info=k=>{if(k==="E_ARSIV")return {op:"SendArchiveInvoiceXmlWithoutInvoiceNumber",list:"ArchiveInvoices",item:"ArchiveInvoiceXml",content:"ArchiveInvoiceContent",returned:"ArchiveInvoiceReturn",number:"ArchiveInvoiceNumber",root:"Invoice",supplier:"AccountingSupplierParty",customer:"AccountingCustomerParty"};if(k==="E_FATURA")return {op:"SendInvoiceXmlWithoutInvoiceNumber",list:"Invoices",item:"InvoiceXml",content:"InvoiceContent",returned:"InvoiceReturn",number:"InvoiceNumber",root:"Invoice",supplier:"AccountingSupplierParty",customer:"AccountingCustomerParty"};if(k==="E_IRSALIYE")return {op:"SendDespatchAdviceXmlWithoutDespatchAdviceNumber",list:"DespatchAdvices",item:"DespatchAdviceXml",content:"DespatchAdviceContent",returned:"DespatchAdviceReturn",number:"DespatchAdviceNumber",root:"DespatchAdvice",supplier:"DespatchSupplierParty",customer:"DeliveryCustomerParty"};throw Error("LIVE_KIND_UNSUPPORTED")};
function one(n,uri,local){const v=n.children.filter(x=>x.uri===uri&&x.local===local);if(v.length!==1)throw Error("LIVE_XML_FIELD");return v[0]}
function scalar(n,uri,local){const x=one(n,uri,local);if(x.children.length)throw Error("LIVE_XML_SCALAR");return x.text.trim()}
function party(root,wrapper){const p=one(one(root,A,wrapper),A,"Party"),ids=p.children.filter(x=>x.uri===A&&x.local==="PartyIdentification").flatMap(x=>x.children.filter(y=>y.uri===B&&y.local==="ID"&&["VKN","TCKN"].includes(y.attrs.schemeID)));if(ids.length!==1||ids[0].children.length)throw Error("LIVE_PARTY");const v=ids[0].text.trim();if(!(ids[0].attrs.schemeID==="VKN"?/^\d{10}$/:/^\d{11}$/).test(v))throw Error("LIVE_PARTY");return sha(v)}
function checkScope(t,s,now){if(!t||!s||t.environment!=="PROD"||!id.test(t.tenant||"")||t.tenant!==s.tenant||!id.test(t.deviceId||"")||t.deviceId!==s.deviceId||!uuid.test(t.instanceId||"")||t.instanceId!==s.instanceId||!uuid.test(t.fence||"")||t.fence!==s.fence||!uuid.test(t.claimId||"")||!uuid.test(t.ettn||"")||!id.test(t.draftId||"")||!Number.isSafeInteger(t.expiresAt)||t.expiresAt<=now||t.expiresAt-now>90000||t.contractHash!==LIVE_SEND_HASH)throw Error("LIVE_TASK_SCOPE")}
export function buildOfficeSendRequest(t,s,now=Date.now()){
 checkScope(t,s,now);
 const i=info(t.kind),b=t.base64,archive=t.kind==="E_ARSIV";
 if(archive&&(t.recipientNonMemberVerified!==true||t.deliveryContractVerified!==true||t.delivery!=="KAGIT"||t.internetSale!==false||t.receiverTag))throw Error("LIVE_ARCHIVE_CONTRACT_REQUIRED");
 if(!hash.test(t.contentSha256||"")||!hash.test(t.senderHash||"")||!hash.test(t.receiverHash||"")||t.senderHash===t.receiverHash||(!archive&&!/^urn:mail:[^\s<>]{1,490}$/i.test(t.receiverTag||""))||!/^[A-Z0-9]{3}$/.test(t.expectedSeries||"")||typeof b!=="string"||b.length>14000000||!b.length||b.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(b))throw Error("LIVE_TASK_PAYLOAD");
 const bytes=Buffer.from(b,"base64");if(bytes.toString("base64")!==b||sha(bytes)!==t.contentSha256)throw Error("LIVE_TASK_HASH");
 const xml=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
 if(/<!DOCTYPE|<!ENTITY|urn:kyerp:qa:never-send|UNSIGNED_TEST_ONLY|NOT FOR SENDING|GONDERILMEYECEK|GÖNDERİLMEYECEK|RESM[IİÎ] BELGE DEĞ[IİÎ]LD[IİÎ]R/i.test(xml))throw Error("LIVE_TASK_DRAFT");
 const root=parseSoapXml(xml);if(root.local!==i.root||root.uri!==U+i.root+"-2"||scalar(root,B,"UUID").toLowerCase()!==t.ettn.toLowerCase()||!/^[A-Z0-9]{3}[0-9]{13}$/.test(scalar(root,B,"ID"))||party(root,i.supplier)!==t.senderHash||party(root,i.customer)!==t.receiverHash)throw Error("LIVE_TASK_IDENTITY");
 const profiles=root.children.filter(n=>n.uri===B&&n.local==="ProfileID");
 if(archive){if(scalar(root,B,"ProfileID")!=="EARSIVFATURA"||scalar(root,B,"InvoiceTypeCode")!=="SATIS"||scalar(root,B,"DocumentCurrencyCode")!=="TRY")throw Error("LIVE_ARCHIVE_PROFILE");const refs=root.children.filter(n=>n.uri===A&&n.local==="AdditionalDocumentReference");if(refs.length!==1||refs[0].children.length!==3||scalar(refs[0],B,"ID")!=="KAGIT"||scalar(refs[0],B,"DocumentTypeCode")!=="EREPSENDT"||scalar(refs[0],B,"IssueDate")!==scalar(root,B,"IssueDate"))throw Error("LIVE_ARCHIVE_DELIVERY");}else if(profiles.some(n=>n.text.trim()==="EARSIVFATURA"))throw Error("LIVE_ARCHIVE_SEPARATE_CONTRACT_REQUIRED");
 const ext=one(one(one(root,E,"UBLExtensions"),E,"UBLExtension"),E,"ExtensionContent");if(ext.children.length||ext.text.trim())throw Error("LIVE_TASK_SIGNATURE");
 const sig=one(root,A,"Signature");if(!scalar(sig,B,"ID")||scalar(one(one(sig,A,"DigitalSignatureAttachment"),A,"ExternalReference"),B,"URI")!=="#Signature")throw Error("LIVE_TASK_SIGNATURE");
 const inner="<m:"+i.list+"><m:"+i.item+"><m:"+i.content+">"+b+"</m:"+i.content+">"+(archive?"<m:SendMailAutomatically>false</m:SendMailAutomatically>":"<m:ReceiverTag>"+esc(t.receiverTag)+"</m:ReceiverTag>")+"</m:"+i.item+"></m:"+i.list+">";
 return {endpoint:LIVE_ENDPOINTS.InvoiceService,headers:{"Content-Type":"text/xml; charset=utf-8",SOAPAction:'"'+T+"IInvoiceService/"+i.op+'"'},body:'<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="'+S+'" xmlns:m="'+M+'"><s:Body><'+i.op+' xmlns="'+T+'"><request>'+inner+'</request></'+i.op+'></s:Body></s:Envelope>'};
}
async function boundedResponse(r){if(r.status<200||r.status>=300||!r.body)throw Error("LIVE_RESPONSE_HTTP");const reader=r.body.getReader(),parts=[];let size=0;try{for(;;){const x=await reader.read();if(x.done)break;size+=x.value.byteLength;if(size>4000000){await reader.cancel();throw Error("LIVE_RESPONSE_LIMIT")}parts.push(Buffer.from(x.value))}}finally{reader.releaseLock()}return Buffer.concat(parts)}
function acknowledgement(bytes,t){const root=parseSoapXml(new TextDecoder("utf-8",{fatal:true}).decode(bytes)),i=info(t.kind);if(root.uri!==S||root.local!=="Envelope")throw Error("LIVE_RESPONSE_ENVELOPE");const body=one(root,S,"Body");if(body.children.length!==1)throw Error("LIVE_RESPONSE_BODY");const res=one(one(body,T,i.op+"Response"),T,i.op+"Result");if(scalar(res,M,"Result")!=="Success")throw Error("LIVE_RESPONSE_UNKNOWN");const list=one(res,M,i.list);if(list.children.length!==1)throw Error("LIVE_RESPONSE_COUNT");const item=one(list,M,i.returned),ettn=scalar(item,M,"Ettn"),documentNo=scalar(item,M,i.number);if(!uuid.test(ettn)||!/^[A-Z0-9]{3}[0-9]{13}$/.test(documentNo)||!documentNo.startsWith(t.expectedSeries))throw Error("LIVE_RESPONSE_IDENTITY");return {status:"PROVIDER_ACCEPTED",providerEttn:ettn,documentNo,responseEvidenceSha256:sha(bytes),finalStatusVerified:false}}
/** consumeClaim MUST atomically change the existing server claim from ready to
 * dispatched; a lost grant, response or settlement must never be reissued.
 * No automatic retry. Probe is the actual read-only WSDL GET in production. */
export async function executeClaimedOfficeSend(t,s,{consumeClaim,fetcher=fetch,probe=probeLiveWsdl,clock=Date.now}={}){
 const out={claimId:t?.claimId,localEttn:t?.ettn,fence:t?.fence,status:"NOT_DISPATCHED"};
 let req;try{req=buildOfficeSendRequest(t,s,clock());if(typeof consumeClaim!=="function")return out;const p=await probe(fetcher,clock),now=clock();checkScope(t,s,now);if(!p||!Number.isSafeInteger(p.checkedAt)||p.checkedAt>now||now-p.checkedAt>60000||!p.services?.some(x=>x.service==="InvoiceService"&&x.status==="WSDL_DISCOVERED"&&x.httpStatus===200&&x.sha256===LIVE_SEND_HASH))return out}catch{return out}
 // Freeze the exact request and immutable binding before the one-time claim.
 const binding={claimId:t.claimId,tenant:t.tenant,deviceId:t.deviceId,instanceId:t.instanceId,fence:t.fence,localEttn:t.ettn,contentSha256:t.contentSha256,contractHash:LIVE_SEND_HASH,requestSha256:sha(req.body)};
 const responseTask={kind:t.kind,expectedSeries:t.expectedSeries};
 let grant;try{grant=await consumeClaim(binding)}catch{return {...out,status:"UNKNOWN_REVIEW_REQUIRED"}}
 if(!grant||grant.granted!==true)return out;
 if(Object.entries(binding).some(([k,v])=>grant[k]!==v)||!Number.isSafeInteger(grant.expiresAt)||grant.expiresAt<=clock()||grant.expiresAt>t.expiresAt)return {...out,status:"UNKNOWN_REVIEW_REQUIRED"};
 try{const r=await fetcher(req.endpoint,{method:"POST",headers:req.headers,body:req.body,redirect:"manual",signal:AbortSignal.timeout(35000)});return {...out,...acknowledgement(await boundedResponse(r),responseTask)}}catch{return {...out,status:"UNKNOWN_REVIEW_REQUIRED"}}
}
