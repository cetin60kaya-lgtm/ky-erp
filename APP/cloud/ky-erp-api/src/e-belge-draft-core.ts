// Canonical outgoing draft calculations. No tax exemption or GIB acceptance inferred.
export type DraftKind = "INVOICE" | "DISPATCH";
const clean = (v:unknown,max=500) => typeof v==="string" ? v.trim().slice(0,max) : "";
const digits = (v:unknown,scale:number,maxWhole:number):bigint => {
  const s=String(v??"").trim().replace(",",".");
  if(!new RegExp("^\\d{1,"+maxWhole+"}(?:\\.\\d{1,"+scale+"})?$").test(s)) throw new Error("Geçersiz veya fazla hassas sayısal alan.");
  const [whole,fraction=""]=s.split(".");
  return BigInt(whole+fraction.padEnd(scale,"0"));
};
const round=(n:bigint,d:bigint)=>(n+d/2n)/d;
const decimal=(n:bigint,scale:number)=>{const s=n.toString().padStart(scale+1,"0");return s.slice(0,-scale)+"."+s.slice(-scale)};
const date=(v:unknown)=>{const s=clean(v,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isFinite(Date.parse(s+"T00:00:00Z"))||new Date(s+"T00:00:00Z").toISOString().slice(0,10)!==s)throw new Error("Geçerli belge tarihi gerekir.");return s;};
export function normalizeDraft(value:unknown,kind:DraftKind) {
  if(!value||typeof value!=="object"||Array.isArray(value))throw new Error("Taslak verisi gerekli.");
  const x=value as Record<string,any>;
  const issueDate=date(x.issueDate),partyId=clean(x.partyId,100),currency=clean(x.currency,3).toUpperCase()||"TRY";
  if(!partyId)throw new Error("Kayıtlı cari seçin.");
  if(!["TRY","USD","EUR","GBP"].includes(currency))throw new Error("Desteklenmeyen para birimi.");
  const invoice=kind==="INVOICE";
  const dueDate=invoice&&x.dueDate?date(x.dueDate):"";
  if(dueDate&&dueDate<issueDate)throw Error("Vade tarihi belge tarihinden önce olamaz.");
  const scenario=clean(x.scenario,30);
  if(!(invoice?["TEMELFATURA","TICARIFATURA","EARSIVFATURA"]:["TEMELIRSALIYE"]).includes(scenario))throw new Error("Belge senaryosu geçersiz.");
  if(!Array.isArray(x.lines)||!x.lines.length||x.lines.length>200)throw new Error("1–200 belge kalemi gerekir.");
  let net=0n,vat=0n,withholding=0n;
  const sources=new Set<string>();
  const lines=x.lines.map((raw:Record<string,unknown>,i:number)=>{
    if(!raw||typeof raw!=="object")throw new Error("Geçersiz kalem.");
    const description=clean(raw.description,500),unit=clean(raw.unit,20);
    if(!description||!unit)throw new Error((i+1)+". kalemin adı ve birimi gerekli.");
    const quantity=digits(raw.quantity,3,7);
    if(quantity<=0n)throw new Error("Adet sıfırdan büyük olmalı.");
    const freeKind=clean(raw.freeKind,30);
    if(freeKind&&!["SAMPLE","FABRIC_DEFECT","PRINT_DEFECT"].includes(freeKind))throw new Error("Bedelsiz kalem tipi geçersiz.");
    const price=invoice?digits(raw.price,4,7):0n;
    const rate=invoice?digits(raw.vatRate,2,3):0n;
    const discount=invoice?digits(raw.discountRate??"0",2,3):0n;
    if(rate>10000n||discount>10000n)throw new Error("Yüzde 0–100 aralığında olmalı.");
    if(freeKind&&(price!==0n||rate!==0n||discount!==0n))throw new Error("Bedelsiz kalemde fiyat, KDV ve iskonto sıfır olmalı.");
    const gross=round(quantity*price,100000n);
    const lineNet=gross-round(gross*discount,10000n);
    const lineVat=round(lineNet*rate,10000n);
    const tenths=String(raw.withholdingTenths??"").trim();
    if(tenths!==""&&!/^[0-9]$/.test(tenths))throw new Error("Kısmi tevkifat payı 1–9/10 olmalıdır.");
    const withholdingTenths=Number(tenths||0);
    const taxReviewCode=clean(raw.taxReviewCode,10),taxReviewNote=clean(raw.taxReviewNote,500);
    if(taxReviewCode&&!/^\d{3}$/.test(taxReviewCode))throw new Error("Vergi inceleme kodu üç haneli olmalıdır.");
    if(!invoice&&(withholdingTenths||taxReviewCode||taxReviewNote))throw new Error("Vergi incelemesi yalnız fatura taslağı içindir.");
    if(withholdingTenths&&(freeKind||lineVat<=0n))throw new Error("Tevkifat ön hesabı için pozitif KDV ve ücretli kalem gerekir.");
    const withheld=round(lineVat*BigInt(withholdingTenths),10n);
    withholding+=withheld;net+=lineNet;vat+=lineVat;
    const catalogId=clean(raw.catalogId,150);
    if(catalogId&&!/^(MODEL|PRODUCT|HISTORY):.+$/.test(catalogId))throw Error("Geçersiz katalog kimliği.");
    const sourceDocumentId=clean(raw.sourceDocumentId,100),sourceLineId=clean(raw.sourceLineId,100);
    if(raw.sourceDocumentId||raw.sourceLineId){
      if(!sourceDocumentId||!sourceLineId||sourceDocumentId!==raw.sourceDocumentId||sourceLineId!==raw.sourceLineId||catalogId)throw Error("Geçersiz irsaliye kaynak kimliği.");
      const key=JSON.stringify([sourceDocumentId,sourceLineId]);
      if(sources.has(key))throw Error("Aynı kaynak kalemi bir taslakta iki kez kullanılamaz.");
      sources.add(key);
    }
    const approvedPriceToken=raw.approvedPriceToken===undefined||raw.approvedPriceToken===""?"":raw.approvedPriceToken;
    if(approvedPriceToken!==""&&(typeof approvedPriceToken!=="string"||!(/^[a-f0-9]{64}$/).test(approvedPriceToken)||!invoice||scenario==="EARSIVFATURA"||!sourceLineId||freeKind||discount!==0n||price<=0n))throw Error("Onaylı fiyat kapsamı geçersiz.");
    return {...(sourceLineId?{sourceDocumentId,sourceLineId}:{}),...(approvedPriceToken?{approvedPriceToken:approvedPriceToken as string}:{}),catalogId,description,unit,quantity:decimal(quantity,3),price:decimal(price,4),vatRate:decimal(rate,2),discountRate:decimal(discount,2),freeKind,note:clean(raw.note,500),net:decimal(lineNet,2),vat:decimal(lineVat,2),...(withholdingTenths?{withholdingTenths,withholdingEstimate:decimal(withheld,2)}:{}),...(taxReviewCode?{taxReviewCode}:{}),...(taxReviewNote?{taxReviewNote}:{})};
  });
  const deliveryAddress=clean(x.deliveryAddress,500),driver=clean(x.driver,160),plate=clean(x.plate,32),carrier=clean(x.carrier,160),dispatchDate=invoice?"":date(x.dispatchDate),dispatchTime=invoice?"":clean(x.dispatchTime,5);
  const transportMode=invoice?"":clean(x.transportMode,20)||"OWN",carrierTaxNo=invoice?"":clean(x.carrierTaxNo,20);
  if(!invoice&&!["OWN","CARRIER"].includes(transportMode))throw Error("Sevk taşıma türü geçersiz.");
  if(!invoice&&carrierTaxNo&&!/^\d{10}$/.test(carrierTaxNo))throw Error("Taşıyıcı firma VKN 10 haneli olmalıdır.");
  if(!invoice&&(!/^([01]\d|2[0-3]):[0-5]\d$/.test(dispatchTime)||!deliveryAddress))throw new Error("Sevk saati ve teslim adresi gerekli.");
  if(!invoice&&dispatchDate<issueDate)throw new Error("Fiili sevk tarihi belge tarihinden önce olamaz.");
  const warnings:string[]=[];
  if(invoice&&lines.some((l:typeof lines[number])=>l.freeKind))warnings.push("Bedelsiz kalemlerin vergi/istisna kabulü ayrı doğrulanmalıdır.");
  if(invoice&&lines.some((l:typeof lines[number])=>l.vatRate==="0.00"&&!l.freeKind))warnings.push("Sıfır KDV için yasal dayanak doğrulanmalıdır.");
  if(invoice&&lines.some((l:typeof lines[number])=>l.price==="0.0000"&&!l.freeKind))warnings.push("Sıfır fiyatlı ücretli kalem için bedelsizlik ve vergi dayanağı incelenmelidir.");
  if(invoice&&lines.some((l:typeof lines[number])=>l.discountRate==="100.00"))warnings.push("Tam iskonto için bedelsiz işlem ve vergi dayanağı incelenmelidir.");
  if(invoice&&lines.some((l:typeof lines[number])=>l.withholdingTenths))warnings.push("Tevkifat tutarı yalnız ön hesaptır; alıcı, malzeme temini, güncel sınır, GİB kodu ve sağlayıcı kabulü doğrulanmadan gönderilemez.");
  if(invoice&&lines.some((l:typeof lines[number])=>l.taxReviewCode||l.taxReviewNote))warnings.push("Vergi inceleme bilgisi kullanıcı beyanıdır; resmî vergi onayı değildir.");
  if(!invoice&&transportMode==="OWN"&&(!driver||!plate))warnings.push("Kendi araçla sevkte sürücü ve plaka doğrulanmalıdır.");
  if(!invoice&&transportMode==="CARRIER"&&(!carrier||!carrierTaxNo))warnings.push("Taşıyıcı firmanın unvanı ve 10 haneli VKN doğrulanmalıdır.");
  if(invoice&&currency!=="TRY")warnings.push("Döviz kuru ve yasal dönüşüm kontrolü tamamlanmalıdır.");
  // Internal CHECK is distinct from official reconciliation/send. Source
  // capacity and identity are checked atomically in the draft write guard.
  const blockingWarnings=[...warnings],sourceReconciliationRequired=sources.size>0;
  if(sourceReconciliationRequired)warnings.push(invoice?"Kaynak irsaliyelerin resmî fatura mutabakatı doğrulanmadan gönderim yapılamaz.":"Gelen kaynak irsaliyenin resmî sevk mutabakatı doğrulanmadan gönderim yapılamaz.");
  return {blockingWarnings,sourceReconciliationRequired,issueDate,...(dueDate?{dueDate}:{}),partyId,currency,scenario,note:clean(x.note,2000),lines,deliveryAddress,driver,plate,carrier,transportMode,carrierTaxNo,dispatchDate,dispatchTime,net:decimal(net,2),vat:decimal(vat,2),total:decimal(net+vat,2),...(invoice&&lines.some(l=>l.withholdingTenths)?{withholdingEstimate:decimal(withholding,2),estimatedPayable:decimal(net+vat-withholding,2)}:{}),warnings};
}
