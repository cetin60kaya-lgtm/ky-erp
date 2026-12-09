// GIB Karekod Standardi Kilavuzu v1.0, sections 2.1, 2.2 and 2.3.
// https://ebelge.gib.gov.tr/dosyalar/kilavuzlar/Karekod_veya_Barkod_Standardi_Kilavuzu_V.1.0.pdf
// Pure read-only comparison of decoded QR text against original provider XML.
// This does NOT decode a PDF, prove authenticity, submit or mark a document official.
import {parseSoapXml} from "./isnet-soap-read.ts";
type Kind="E_FATURA"|"E_IRSALIYE"|"E_ARSIV";
type Node={uri:string;local:string;text:string;attrs:Record<string,string>;children:Node[]};
const U="urn:oasis:names:specification:ubl:schema:xsd:",A=U+"CommonAggregateComponents-2",B=U+"CommonBasicComponents-2";
const find=(n:Node,uri:string,k:string)=>n.children.filter(x=>x.uri===uri&&x.local===k);
function one(n:Node,uri:string,k:string){const a=find(n,uri,k);if(a.length!==1)throw Error("QR_XML_FIELD:"+k);return a[0]!}
function scalar(n:Node){if(n.children.length||!n.text.trim())throw Error("QR_XML_SCALAR");return n.text.trim()}
const val=(n:Node,k:string)=>scalar(one(n,B,k));
function party(n:Node,k:string){
 const p=one(one(n,A,k),A,"Party"),ids=find(p,A,"PartyIdentification").flatMap(x=>find(x,B,"ID")).filter(x=>["VKN","TCKN"].includes(x.attrs.schemeID||""));
 if(ids.length!==1)throw Error("QR_PARTY_IDENTITY");
 const id=scalar(ids[0]!);if(!(ids[0]!.attrs.schemeID==="VKN"?/^\d{10}$/:/^\d{11}$/).test(id))throw Error("QR_PARTY_IDENTITY");
 return id
}
function dec(v:string){if(!/^\d{1,18}(?:\.\d{1,6})?$/.test(v))throw Error("QR_DECIMAL");const [i,f=""]=v.split(".");return BigInt(i!)*1000000n+BigInt(f.padEnd(6,"0"))}
function amount(n:Node,k:string,currency:string){const x=one(n,B,k);if(x.attrs.currencyID!==currency)throw Error("QR_CURRENCY");return dec(scalar(x))}
function fmt(n:bigint){const s=n.toString().padStart(7,"0"),f=s.slice(-6).replace(/0+$/,"").padEnd(2,"0");return s.slice(0,-6)+"."+f}
const date=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+"T00:00:00Z"))&&new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s;
export function expectedOfficialQr(xml:string,kind:Kind):Record<string,string>{
 if(typeof xml!=="string"||xml.length>20*1024*1024||/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error("QR_XML_INVALID");
 const root:Node=parseSoapXml(xml),inv=kind==="E_FATURA"||kind==="E_ARSIV",name=inv?"Invoice":"DespatchAdvice";
 if(!["E_FATURA","E_IRSALIYE","E_ARSIV"].includes(kind)||root.local!==name||root.uri!==U+name+"-2")throw Error("QR_KIND");
 const p:Record<string,string>={vkntckn:party(root,inv?"AccountingSupplierParty":"DespatchSupplierParty"),avkntckn:party(root,inv?"AccountingCustomerParty":"DeliveryCustomerParty"),senaryo:val(root,"ProfileID"),tip:val(root,inv?"InvoiceTypeCode":"DespatchAdviceTypeCode"),tarih:val(root,"IssueDate"),no:val(root,"ID"),ettn:val(root,"UUID")};
 if(!date(p.tarih!)||!/^[A-Z0-9]{3}[0-9]{13}$/.test(p.no!)||p.no!.slice(3,7)!==p.tarih!.slice(0,4)||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(p.ettn!))throw Error("QR_DOCUMENT_IDENTITY");
 if(inv){
  if(!(kind==="E_ARSIV"?["EARSIVFATURA"]:["TEMELFATURA","TICARIFATURA"]).includes(p.senaryo!)||p.tip!=="SATIS")throw Error("QR_SCENARIO_NOT_SUPPORTED");
  const currency=val(root,"DocumentCurrencyCode");if(!/^[A-Z]{3}$/.test(currency))throw Error("QR_CURRENCY");p.parabirimi=currency;
  const total=one(root,A,"LegalMonetaryTotal");for(const [key,field] of [["malhizmettoplam","LineExtensionAmount"],["vergidahil","TaxInclusiveAmount"],["odenecek","PayableAmount"]])p[key!]=fmt(amount(total,field!,currency));
  const grouped=new Map<string,{base:bigint,tax:bigint}>();
  for(const t of find(root,A,"TaxTotal"))for(const row of find(t,A,"TaxSubtotal")){
   const scheme=one(one(row,A,"TaxCategory"),A,"TaxScheme");if(val(scheme,"TaxTypeCode")!=="0015")continue;
   const rate=fmt(dec(val(row,"Percent"))).replace(/\.0+$/,"").replace(/(\.\d*?)0+$/,"$1");
   const old=grouped.get(rate)||{base:0n,tax:0n};grouped.set(rate,{base:old.base+amount(row,"TaxableAmount",currency),tax:old.tax+amount(row,"TaxAmount",currency)});
  }
  if(!grouped.size)throw Error("QR_VAT_REQUIRED");
  for(const [rate,v] of grouped){p["kdvmatrah("+rate+")"]=fmt(v.base);p["hesaplanankdv("+rate+")"]=fmt(v.tax)}
 }else{
  if(p.senaryo!=="TEMELIRSALIYE"||p.tip!=="SEVK")throw Error("QR_SCENARIO_NOT_SUPPORTED");
  const shipment=one(root,A,"Shipment"),delivery=one(shipment,A,"Delivery"),dispatch=one(delivery,A,"Despatch");
  p.sevktarihi=val(dispatch,"ActualDespatchDate");p.sevkzamani=val(dispatch,"ActualDespatchTime");
  if(!date(p.sevktarihi)||!/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(p.sevkzamani))throw Error("QR_DISPATCH_DATE");
  const carriers=find(delivery,A,"CarrierParty");if(carriers.length>1)throw Error("QR_CARRIER");
  if(carriers.length){const ids=find(carriers[0]!,A,"PartyIdentification").flatMap(x=>find(x,B,"ID")).filter(x=>x.attrs.schemeID==="VKN");if(ids.length!==1||!/^\d{10}$/.test(scalar(ids[0]!)))throw Error("QR_CARRIER");p.tasiyicivkn=scalar(ids[0]!)}
  const plates=find(shipment,A,"ShipmentStage").flatMap(x=>find(x,A,"TransportMeans")).flatMap(x=>find(x,A,"RoadTransport")).flatMap(x=>find(x,B,"LicensePlateID"));
  if(plates.length>1)throw Error("QR_PLATE");
  if(plates.length){if(plates[0]!.attrs.schemeID!=="PLAKA")throw Error("QR_PLATE");p.plaka=scalar(plates[0]!)}
  if(!p.plaka&&!p.tasiyicivkn)throw Error("QR_TRANSPORT_REQUIRED");
 }
 return p
}
export function verifyDecodedOfficialQr(xml:string,kind:Kind,decodedText:string):void{
 const expected=expectedOfficialQr(xml,kind);
 if(typeof decodedText!=="string"||decodedText.length>8192)throw Error("QR_DECODED_INVALID");
 const actual:unknown=JSON.parse(decodedText);
 if(!actual||typeof actual!=="object"||Array.isArray(actual))throw Error("QR_DECODED_INVALID");
 const raw=actual as Record<string,unknown>;
 // Reject repeated keys, including keys spelled with JSON escapes. The QR format uses a flat object.
 const keys=[...decodedText.matchAll(/"((?:[^"\\]|\\.)*)"\s*:/g)].map(m=>JSON.parse('"'+m[1]+'"'));
 if(keys.length!==new Set(keys).size||keys.length!==Object.keys(raw).length)throw Error("QR_DUPLICATE_FIELD");
 // GIB section 2.2 example uses a space before the VAT rate in calculated tax keys.
 const obj:Record<string,unknown>=Object.create(null);for(const [k,v] of Object.entries(raw)){const key=kind==="E_ARSIV"?k.replace(/^hesaplanankdv \(/,"hesaplanankdv("):k;if(Object.hasOwn(obj,key))throw Error("QR_DUPLICATE_FIELD");obj[key]=v;}
 for(const [k,v] of Object.entries(expected)){
  const x=obj[k];if(typeof x!=="string")throw Error("QR_FIELD_MISMATCH:"+k);
  const monetary=["malhizmettoplam","vergidahil","odenecek"].includes(k)||/^(kdvmatrah|hesaplanankdv)\(/.test(k);
  if(monetary?dec(x)!==dec(v):k==="ettn"?x.toLowerCase()!==v.toLowerCase():x!==v)throw Error("QR_FIELD_MISMATCH:"+k);
 }
 if(Object.keys(obj).some(k=>!(k in expected)))throw Error("QR_UNEXPECTED_FIELD");
}
