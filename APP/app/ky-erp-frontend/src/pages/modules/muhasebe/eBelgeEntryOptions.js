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
 ["IADE","İade"],["TEVKIFAT","Tevkifat"],["ISTISNA","İstisna"],["OZELMATRAH","Özel matrah"],["IHRACKAYITLI","İhraç kayıtlı"],["TEVKIFATIADE","Tevkifatlı iade"]
];
export function carrierVknInput(v){return String(v??"").replace(/\D/g,"").slice(0,10)}
export function carrierVknError(v){return v&&!/^\d{10}$/.test(v)?"Taşıyıcı firma VKN 10 rakam olmalıdır. 11 haneli TCKN taşıyıcı firma VKN alanında desteklenmez.":""}
