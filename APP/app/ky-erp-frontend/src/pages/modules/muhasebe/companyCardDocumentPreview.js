import {verifiedBrowserDetail,verifiedOriginalBytes} from "./companyDocumentBrowserAdapter.js";
import {originalAsset,originalPdfBlob} from "./companyDocumentBrowserCore.js";

const value=v=>String(v??"").trim();
const tax=v=>value(v).replace(/[^0-9]/g,"");
const docType=v=>value(v).toUpperCase();
export const isPreviewDispatch=v=>/IRSALIYE|İRSALİYE|DISPATCH|DESPATCH/.test(docType(v));

export function verifyCompanyCardDocument(raw,scope,listed,freshMembership=null){
 const id=value(listed?.id),partyId=value(raw?.party_company_id),rawNo=value(raw?.document_no),originalNo=value(listed?.document_no);
 if(!scope.companyId||!id||!rawNo||rawNo!==originalNo||docType(raw?.document_type)!==docType(listed?.document_type)||
   value(raw?.direction)!==value(listed?.direction)||
   (value(listed?.uuid)&&value(listed.uuid).toLowerCase()!==value(raw?.uuid).toLowerCase()))throw Error("Firma kartındaki belge kimliği doğrulanamadı.");
 if (partyId ? partyId!==scope.companyId : !(
   freshMembership?.companyId===scope.companyId&&freshMembership.matchedByUniqueTax===true&&
   /^[0-9]{10,11}$/.test(tax(scope.companyTaxNo))&&tax(scope.companyTaxNo)===tax(raw?.party_tax_no)&&
   Array.isArray(freshMembership.items)&&freshMembership.items.some(r=>r.id===id&&value(r.document_no)===rawNo)
 )) throw Error("Belge seçili firmaya doğrulanmış kimlikle bağlı değil.");
 const direction=value(raw.direction),family=isPreviewDispatch(raw.document_type)?"DISPATCH":"INVOICE";
 const sourceScope={tenant:scope.tenant,direction,family};
 const detail=verifiedBrowserDetail(raw,sourceScope,id);
 return {detail,sourceScope,documentId:id,documentNo:rawNo,ettn:value(raw.uuid),
   issueDate:value(raw.issue_date),partyTaxNo:tax(raw.party_tax_no),
   pdf:originalAsset(detail,sourceScope,id,"PDF"),xml:originalAsset(detail,sourceScope,id,"XML")};
}

export async function readCompanyCardOriginal(document,kind,fetchBlob){
 const asset=kind==="PDF"?document.pdf:document.xml;
 if(!asset)throw Error("Belgeye bağlı orijinal "+kind+" yok.");
 const {detail,sourceScope,documentId}=document, metadata=detail.files.find(f=>f.id===asset.id);
 if(metadata?.status!=="AVAILABLE")throw Error("Bağlı orijinal "+kind+" arşivde kullanılamıyor.");
 // Reuse the existing exact-size/SHA bridge wherever the archival digest exists.
 // On legacy records without a digest, only the canonical File Hub asset can
 // be read. Require matching size when indexed, then validate type/identity.
 const sha=value(metadata.sha256);
 const blob=sha?await verifiedOriginalBytes(detail,sourceScope,documentId,asset.id,fetchBlob):await fetchBlob(asset.id);
 if(!(blob instanceof Blob)||!blob.size||
   (!sha&&Number(metadata.size_bytes)>0&&blob.size!==Number(metadata.size_bytes)))throw Error("Orijinal dosya boyutu doğrulanamadı.");
 if(kind==="PDF")return originalPdfBlob(blob);
 if(blob.size>12*1024*1024)throw Error("XML önizleme boyutu sınırı aşıldı; arşiv kaydını kontrol edin.");
 return blob;
}

const U="urn:oasis:names:specification:ubl:schema:xsd:",B=U+"CommonBasicComponents-2",A=U+"CommonAggregateComponents-2";
const kids=(root,name,uri)=>Array.from(root.children).filter(n=>n.localName===name&&n.namespaceURI===uri);
const uniqueText=(root,name,uri)=>{
 const xs=kids(root,name,uri);
 return xs.length===1&&!xs[0].children.length?value(xs[0].textContent):"";
};
export async function summarizeCompanyCardXml(blob,document,parseXml=text=>new DOMParser().parseFromString(text,"application/xml")){
 const source=await blob.text();
 if(/<!DOCTYPE\b|<!ENTITY\b/i.test(source))throw Error("Orijinal XML güvenli olarak okunamadı.");
 const xml=parseXml(source),r=xml.documentElement,invoice=document.sourceScope.family==="INVOICE",expected=invoice?"Invoice":"DespatchAdvice";
 if(!r||r.localName!==expected||r.namespaceURI!==U+expected+"-2"||xml.querySelector("parsererror"))throw Error("UBL XML belge türü doğrulanamadı.");
 const id=uniqueText(r,"ID",B),ettn=uniqueText(r,"UUID",B),date=uniqueText(r,"IssueDate",B);
 if(id!==document.documentNo||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(ettn)||(document.ettn&&ettn.toLowerCase()!==document.ettn.toLowerCase())||
   (document.issueDate&&date!==document.issueDate.slice(0,10)))throw Error("Orijinal XML kimliği belgeyle eşleşmedi.");
 const incoming=document.sourceScope.direction==="INCOMING";
 const partyName=invoice?(incoming?"AccountingSupplierParty":"AccountingCustomerParty"):(incoming?"DespatchSupplierParty":"DeliveryCustomerParty");
 const parties=kids(r,partyName,A).flatMap(v=>kids(v,"Party",A));
 if(/^[0-9]{10,11}$/.test(document.partyTaxNo)){
   const ids=parties.flatMap(v=>kids(v,"PartyIdentification",A)).flatMap(v=>kids(v,"ID",B));
   const identifiers=ids.filter(n=>["VKN","TCKN",""].includes(n.getAttribute("schemeID")||"")).map(n=>tax(n.textContent));
   if(parties.length!==1||!identifiers.includes(document.partyTaxNo))throw Error("XML cari kimliği belgeyle eşleşmedi.");
 }
 const all=kids(r,invoice?"InvoiceLine":"DespatchLine",A);
 const lines=all.slice(0,50).map((n,i)=>{
   const item=kids(n,"Item",A)[0], qty=kids(n,invoice?"InvoicedQuantity":"DeliveredQuantity",B)[0];
   return { key:i,description:item?uniqueText(item,"Name",B)||uniqueText(item,"Description",B):"",quantity:value(qty?.textContent),unit:value(qty?.getAttribute("unitCode")) };
 });
 return {id,ettn,date,lines,totalLines:all.length};
}
