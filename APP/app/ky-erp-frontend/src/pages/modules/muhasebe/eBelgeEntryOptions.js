// Normal operator draft supports only the currently verified UBL contract.
// Legacy rates remain available for historical documents, not tax advice.
export const OPERATOR_READ_TIMEOUT_MS=12000;
export const VAT_RATES=["0","1","8","10","18","20"];
export const vatLabel=v=>["8","18"].includes(v)?v+" (eski)":v;
export function vatOptions(value){
 const raw=String(value??"");
 const numeric=raw.trim()!==""&&Number.isFinite(Number(raw))?String(Number(raw)):raw;
 return {value:numeric,options:numeric&&!VAT_RATES.includes(numeric)?[...VAT_RATES,numeric]:VAT_RATES};
}
export const SPECIAL_INVOICE_SCENARIOS=[
 ["IHRACAT","İhracat"],["KAMU","Kamu"],["YOLCUBERABERFATURA","Yolcu beraber eşya"],["HKS","Hal kayıt sistemi"],["ENERJI","Enerji"],["ILAC_TIBBICIHAZ","İlaç / tıbbi cihaz"],["YATIRIMTESVIK","Yatırım teşvik"],["IDIS","İDİS"]
];
export const SPECIAL_INVOICE_TYPES=[
 ["IADE","İade"],["TEVKIFAT","Tevkifat"],["ISTISNA","İstisna"],["OZELMATRAH","Özel matrah"],["IHRACKAYITLI","İhraç kayıtlı"],["TEVKIFATIADE","Tevkifatlı iade"],["KONAKLAMAVERGISI","Konaklama vergisi"]
];
export function carrierVknInput(v){return String(v??"").replace(/\D/g,"").slice(0,10)}
export function carrierVknError(v){return v&&!/^\d{10}$/.test(v)?"Taşıyıcı firma VKN 10 rakam olmalıdır. 11 haneli TCKN taşıyıcı firma VKN alanında desteklenmez.":""}

export const SPECIAL_DISPATCH_SCENARIOS=[["HKSIRSALIYE","Hal kayıt sistemi"],["IDISIRSALIYE","İDİS"]];
export function dateOffset(value,days){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isSafeInteger(days))return "";
 const d=new Date(value+"T00:00:00Z");
 if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==value)return "";
 d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);
}
const nonEmpty=v=>typeof v==="string"&&v.trim().length>0;
const positiveQuantity=v=> (typeof v==="number"||typeof v==="string"&&v.trim()!=="")&&Number.isFinite(Number(v))&&Number(v)>0;
export function usableDispatchSource(s){
 return Boolean(s&&nonEmpty(s.documentId)&&nonEmpty(s.lineId)&&nonEmpty(s.description)&&nonEmpty(s.unit)&&["OPEN","PARTIAL"].includes(s.sourceState)&&positiveQuantity(s.quantity)&&positiveQuantity(s.internalRemaining)&&Number(s.internalRemaining)<=Number(s.quantity));
}
export function fullInvoiceSource(items,documentId){
 return nonEmpty(documentId)&&Array.isArray(items)&&items.length>0&&items.length<=200&&items.every(s=>usableDispatchSource(s)&&s.documentId===documentId&&s.sourceState==="OPEN"&&Number(s.internalRemaining)===Number(s.quantity))&&new Set(items.map(s=>s.lineId)).size===items.length;
}
export function shipmentValueInput(v){
 const value=String(v??"").trim().replace(",",".");
 return /^\d{1,15}(?:\.\d{1,2})?$/.test(value)?value:"";
}
export function preparationFieldsReady(p,taxNo){
 const a=p?.address;return Boolean(p?.confirmedAddress&&a&&["street","buildingNumber","district","city"].every(k=>String(a[k]||"").trim())&&/^\d{5}$/.test(a.postalCode||"")&&(/^\d{10}$/.test(taxNo)||/^\d{11}$/.test(taxNo)&&String(p.firstName||"").trim()&&String(p.familyName||"").trim()));
}
