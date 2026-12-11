// Readback comparison: provider may assign ID/UUID and add signature, but must
// not change the approved parties, lines, amounts, tax, shipment or references.
import {parseSoapXml} from "./isnet-soap-read.ts";
import {expectedOfficialQr} from "./isnet-official-qr.ts";
const U="urn:oasis:names:specification:ubl:schema:xsd:",B=U+"CommonBasicComponents-2",A=U+"CommonAggregateComponents-2",E=U+"CommonExtensionComponents-2";
type Node={uri:string;local:string;text:string;attrs:Record<string,string>;ns:Record<string,string>;children:Node[]};
type Kind="E_FATURA"|"E_IRSALIYE"|"E_ARSIV";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function root(xml:string,kind:Kind):Node{
 const n:Node=parseSoapXml(xml),name=kind!=="E_IRSALIYE"?"Invoice":"DespatchAdvice";
 if(!["E_FATURA","E_IRSALIYE","E_ARSIV"].includes(kind)||n.uri!==U+name+"-2"||n.local!==name)throw Error("LIVE_READBACK_KIND");
 return n;
}
function decimal(s:string){
 if(!/^\d{1,24}(?:\.\d{1,12})?$/.test(s))throw Error("LIVE_READBACK_NUMBER");
 const [i,f=""]=s.split(".");return BigInt(i!).toString()+"."+f.replace(/0+$/,"");
}
function project(n:Node):unknown{
 let text=n.text.trim();
 if(n.children.length&&text)throw Error("LIVE_READBACK_MIXED_CONTENT");
 if(n.uri===B&&!n.children.length&&/(Amount|Quantity|Percent|Numeric|Rate)$/.test(n.local))text=decimal(text);
 const attrs=Object.entries(n.attrs).filter(([k])=>k!=="xmlns"&&!k.startsWith("xmlns:")).map(([k,v])=>{
  const [prefix,local]=k.includes(":")?k.split(":"):["",k];return [prefix?n.ns[prefix!]||prefix:"",local,v];
 }).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
 return [n.uri,n.local,attrs,text,n.children.map(project)];
}
function ignored(n:Node){return n.uri===E&&n.local==="UBLExtensions"||n.uri===A&&n.local==="Signature"||n.uri===B&&["ID","UUID"].includes(n.local)}
function template(n:Node){
 if(n.uri!==A||n.local!=="AdditionalDocumentReference")return false;
 const c=n.children.filter(x=>x.uri===B&&["DocumentType","DocumentTypeCode"].includes(x.local));
 const a=n.children.filter(x=>x.uri===A&&x.local==="Attachment");
 return c.length>=1&&c.every(x=>x.text.trim().toUpperCase()==="XSLT"&&!x.children.length)&&a.length===1;
}
function scalar(n:Node,local:string){const a=n.children.filter(x=>x.uri===B&&x.local===local);if(a.length!==1||a[0]!.children.length||!a[0]!.text.trim())throw Error("LIVE_READBACK_IDENTITY");return a[0]!.text.trim()}
export function compareApprovedOriginal(approved:string,original:string,kind:Kind,identity:{ettn:string;documentNo:string}){
 if(!uuid.test(identity.ettn)||!/^[A-Z0-9]{3}[0-9]{13}$/.test(identity.documentNo))throw Error("LIVE_READBACK_IDENTITY");
 const a=root(approved,kind),b=root(original,kind);
 if(scalar(b,"UUID").toLowerCase()!==identity.ettn.toLowerCase()||scalar(b,"ID")!==identity.documentNo)throw Error("LIVE_READBACK_IDENTITY");
 const left=a.children.filter(n=>!ignored(n)),right=b.children.filter(n=>!ignored(n)&&!template(n));
 if(JSON.stringify(left.map(project))!==JSON.stringify(right.map(project)))throw Error("LIVE_READBACK_CONTENT_CHANGED");
 // This compares the legal business fields, not a cryptographic signature.
 const qa=expectedOfficialQr(approved,kind),qb=expectedOfficialQr(original,kind);
 for(const k of Object.keys(qa))if(!["ettn","no"].includes(k)&&qa[k]!==qb[k])throw Error("LIVE_READBACK_QR_FIELDS_CHANGED");
 return {date:qa.tarih!,senderTax:qa.vkntckn!,receiverTax:qa.avkntckn!};
}
// Verified on DESEN against the pinned PROD InvoiceService singleWsdl,
// 08.12.2026. Status and DetailStatus are different enum types, not numbers.
const statuses=new Set(["Onay_Bekliyor","Onaylandi","Reddedildi","Onay_Akisinda","Iade_Edildi","Gonderildi","Ziplendi","Gibe_Iletildi","Imza_Bekliyor","Gib_Tarafinda_Hata_Olustu","Sistem_Hatasi","Alici_Kabul_Etti","Alici_Reddetti","Alici_Iade_Etti","Otomatik_Onaylandi","Otomatik_Alici_Kabul_Etti","Uygulama_Yaniti_Yollaniyor","Uygulama_Yaniti_Hata_Aldi","Irsaliye_Yaniti_Yollaniyor","Irsaliye_Yaniti_Hata_Aldi"]);
const finalCompatible=new Set(["Gonderildi","Gibe_Iletildi","Alici_Kabul_Etti","Alici_Reddetti","Alici_Iade_Etti","Otomatik_Alici_Kabul_Etti","Uygulama_Yaniti_Yollaniyor","Uygulama_Yaniti_Hata_Aldi","Irsaliye_Yaniti_Yollaniyor","Irsaliye_Yaniti_Hata_Aldi"]);
const pending=new Set(["Zarflanmadi","Zarf_Kuyruga_Eklendi","Zarf_Isleniyor","Zarf_Basariyla_Islendi","Hedeften_Sistem_Yaniti_Gelmedi"]);
export function readbackProviderState(status:string,detail:string){
 if(!statuses.has(status)||typeof detail!=="string"||!/^[A-Za-z0-9_]{1,80}$/.test(detail))throw Error("LIVE_READBACK_STATUS_INVALID");
 const provider1300Reported=detail==="Basariyla_Tamamlandi"&&finalCompatible.has(status);
 // An envelope may be final at GIB even if the buyer rejects it; keep the
 // independent commercial Status visible. Unknown or contradictory enums
 // are reviewed, never translated into acceptance or retried as a send.
 const reviewRequired=(!provider1300Reported&&!pending.has(detail))||["Gib_Tarafinda_Hata_Olustu","Sistem_Hatasi","Reddedildi"].includes(status);
 return {status,detail,provider1300Reported,reviewRequired};
}
