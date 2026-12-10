// Only for a saved, unsigned working preview. No provider call, signature, ETTN or official numbering.
const U="urn:oasis:names:specification:ubl:schema:xsd:";
const C=U+"CommonBasicComponents-2",A=U+"CommonAggregateComponents-2",X="http://www.w3.org/1999/XSL/Transform";
const direct=(el,ns,name)=>Array.from(el?.children||[]).find(n=>n.namespaceURI===ns&&n.localName===name);
const get=(el,ns,name)=>direct(el,ns,name)?.textContent?.trim()||"";
const clean=v=>String(v??"").trim(),assert=(ok,message)=>{if(!ok)throw Error(message)};
const parse=(raw,max=20*1024*1024)=>{
 assert(typeof raw==="string"&&raw.length>0&&raw.length<=max&&!/<!DOCTYPE\b|<!ENTITY\b/i.test(raw),"Güvensiz veya geçersiz XML.");
 const d=new DOMParser().parseFromString(raw,"application/xml");
 assert(!d.getElementsByTagName("parsererror").length&&d.documentElement,"XML okunamadı.");return d
};
const partyTags=new Set(["WebsiteURI","PartyIdentification","PartyName","PostalAddress","PartyTaxScheme","Contact","Person"]);
const taxIds=p=>Array.from(p?.children||[]).filter(n=>n.namespaceURI===A&&n.localName==="PartyIdentification").flatMap(n=>{const id=direct(n,C,"ID");return id&&["VKN","TCKN"].includes(id.getAttribute("schemeID"))?[clean(id.textContent)]:[]});
const safeImage=src=>/^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/i.test(src)&&src.length<500000;
const htmlTags=new Set("html head title style body div span h1 h2 h3 h4 hr br table tbody thead tfoot tr td th img a b strong p ul ol li".split(" "));
const xTags=new Set("stylesheet transform template apply-templates attribute call-template choose decimal-format for-each if otherwise output param text value-of variable when with-param character-map output-character".split(" "));
const attrs=new Set("align alt border cellpadding cellspacing class colspan rowspan height href id src style table-layout target type valign width".split(" "));
const badStyle=/url\s*\(|@import|expression\s*\(|\\|behavior\s*:|-moz-binding/i;
const blockedExpr=/\b(?:document|doc|collection|uri-collection|unparsed-text(?:-available|-lines)?|json-doc|transform|evaluate|system-property|function-lookup|environment-variable|available-environment-variables)\s*\(/i;
function safeTemplate(doc,settings={}){
 const root=doc.documentElement;assert(root.namespaceURI===X&&["stylesheet","transform"].includes(root.localName),"Özgün XSLT şablonu bulunamadı.");
 const nodes=Array.from(root.getElementsByTagName("*"));assert(nodes.length<=30000,"Şablon çok büyük.");
 const logos=nodes.filter(n=>!n.namespaceURI&&n.localName==="img"&&n.getAttribute("alt")==="E-Fatura Logo"&&safeImage(n.getAttribute("src")||""));
 if(settings.logo){assert(safeImage(settings.logo)&&logos.length===2,"Firma logosunun konumu doğrulanamadı.");logos[1].setAttribute("src",settings.logo);}
 for(const n of [root,...nodes]){
  if(n.namespaceURI===X){
   assert(xTags.has(n.localName)&&!n.hasAttribute("extension-element-prefixes"),"Şablon desteklenmeyen XSLT işlemi içeriyor.");
   for(const a of Array.from(n.attributes)){
    if(a.localName==="disable-output-escaping"){n.removeAttributeNode(a);continue}
    assert(!blockedExpr.test(a.value),"Şablonda dış kaynak veya güvenli olmayan işlem var.");
   }
   if(n.localName==="attribute")assert(n.getAttribute("name")==="style","Şablonda dinamik güvenli olmayan özellik var.");
   if(n.localName==="output"){for(const k of ["doctype-public","doctype-system","use-character-maps"])n.removeAttribute(k);n.setAttribute("method","html")}
   if(n.localName==="character-map")n.remove();
   continue
  }
  assert(!n.namespaceURI&&htmlTags.has(n.localName),"Şablon desteklenmeyen HTML içeriyor.");
  if(n.localName==="img"){
   const src=n.getAttribute("src")||"",alt=n.getAttribute("alt")||"";
   if(alt!=="E-Fatura Logo"||!safeImage(src)){
    const span=doc.createElement("span");span.setAttribute("style","display:inline-block;width:140px;height:120px;border:1px solid #999;text-align:center;padding-top:20px;box-sizing:border-box");span.textContent="TASLAK / QR YOK";n.replaceWith(span);continue
   }
  }
  if(n.localName==="style")assert(!badStyle.test(n.textContent||""),"Şablonda dış stil kaynağı var.");
  for(const a of Array.from(n.attributes)){
   if(a.localName==="href"||a.localName==="target"){n.removeAttributeNode(a);continue}
   assert(!a.namespaceURI&&attrs.has(a.localName),"Şablonda güvenli olmayan HTML özelliği var.");
   if(a.localName==="style")assert(!badStyle.test(a.value),"Şablonda dış stil kaynağı var.");
   if(a.localName==="src")assert(n.localName==="img"&&safeImage(a.value),"Şablonda dış görsel kaynağı var.");
  }
 }
 return doc
}
const toCents=v=>{const s=clean(v);assert(/^\d+(?:\.\d{1,2})?$/.test(s),"Taslak tutarı doğrulanamadı.");const [w,d=""]=s.split(".");return BigInt(w)*100n+BigInt(d.padEnd(2,"0"))};
const scaled=(v,n)=>{const s=clean(v);assert(new RegExp("^\\d+(?:\\.\\d{1,"+n+"})?$").test(s),"Taslak miktar/fiyat doğrulanamadı.");const [w,d=""]=s.split(".");return BigInt(w)*10n**BigInt(n)+BigInt(d.padEnd(n,"0"))};
const cents=v=>{const s=v.toString().padStart(3,"0");return s.slice(0,-2)+"."+s.slice(-2)};
export function invoiceAmounts(p){
 let gross=0n,net=0n,vat=0n;const groups=new Map();
 const lines=p.lines.map(l=>{
  const g=(scaled(l.quantity,3)*scaled(l.price,4)+50000n)/100000n;
  const n=toCents(l.net),v=toCents(l.vat);assert(g>=n,"Taslak satır toplamı uyuşmuyor.");
  const rate=clean(l.vatRate),discount=clean(l.discountRate||"0");
  assert(n===g-(g*scaled(discount,2)+5000n)/10000n&&v===(n*scaled(rate,2)+5000n)/10000n,"Taslak iskonto/KDV tutarı uyuşmuyor.");
  gross+=g;net+=n;vat+=v;const old=groups.get(rate)||{net:0n,vat:0n,rate};groups.set(rate,{rate,net:old.net+n,vat:old.vat+v});
  return {...l,gross:g,netCents:n,vatCents:v,discount,rate}
 });
 assert(net===toCents(p.net)&&vat===toCents(p.vat)&&net+vat===toCents(p.total),"Sunucu toplamı ile taslak toplamı uyuşmuyor.");
 return {lines,gross,net,vat,groups:[...groups.values()]}
}
export function prepareIsnetDraftVisual(raw,draft,source,refs=[],recipient=null){
 const s=parse(raw),old=s.documentElement,p=draft?.payload,inv=draft?.kind==="INVOICE",root=inv?"Invoice":"DespatchAdvice";
 assert(p&&["INVOICE","DISPATCH"].includes(draft.kind)&&Array.isArray(p.lines)&&p.lines.length>0&&p.lines.length<=200,"Kayıtlı taslak gerekli.");
 assert(old.namespaceURI===U+root+"-2"&&old.localName===root,"İşNet XML belge türü uyuşmuyor.");
 assert(get(old,C,"ID")===source.documentNo&&get(old,C,"UUID").toLowerCase()===clean(source.ettn).toLowerCase()&&get(old,C,"IssueDate")===source.issueDate&&(recipient||get(old,C,"ProfileID")===p.scenario),"Özgün XML belge kimliği/senaryosu uyuşmuyor.");
 const sn=inv?"AccountingSupplierParty":"DespatchSupplierParty",rn=inv?"AccountingCustomerParty":"DeliveryCustomerParty",sender=direct(direct(old,A,sn),A,"Party"),receiver=direct(direct(old,A,rn),A,"Party");
 assert(taxIds(sender).length===1&&taxIds(sender)[0]===source.issuerTaxNo&&taxIds(receiver).length===1&&taxIds(receiver)[0]===source.recipientTaxNo&&clean(p.partyTaxNo)===(recipient?clean(recipient.taxNo):source.recipientTaxNo),"Özgün XML firma/cari kimliği uyuşmuyor.");
 const embedded=Array.from(old.children).filter(n=>n.namespaceURI===A&&n.localName==="AdditionalDocumentReference").map(n=>direct(direct(n,A,"Attachment"),C,"EmbeddedDocumentBinaryObject")).filter(n=>n&&n.getAttribute("mimeCode")==="application/xml");
 assert(embedded.length===1,"Belgede tek özgün XSLT bulunamadı.");
 const bytes=Uint8Array.from(atob(embedded[0].textContent.replace(/\s/g,"")),c=>c.charCodeAt(0));
 const stylesheet=safeTemplate(parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes),2*1024*1024),source.settings||{});
 const d=document.implementation.createDocument(U+root+"-2",root,null),o=d.documentElement;
 o.setAttributeNS("http://www.w3.org/2000/xmlns/","xmlns:cbc",C);o.setAttributeNS("http://www.w3.org/2000/xmlns/","xmlns:cac",A);
 const a=(parent,name)=>parent.appendChild(d.createElementNS(A,"cac:"+name));
 const c=(parent,name,value,properties={})=>{const n=d.createElementNS(C,"cbc:"+name);n.textContent=clean(value);for(const [k,v] of Object.entries(properties))n.setAttribute(k,v);return parent.appendChild(n)};
 const cur=clean(p.currency||"TRY");assert(/^[A-Z]{3}$/.test(cur),"Taslak para birimi geçersiz.");
 const m=(parent,key,value)=>c(parent,key,value,{currencyID:cur});
 for(const [k,v] of [["UBLVersionID","2.1"],["CustomizationID",get(old,C,"CustomizationID")],["ProfileID",p.scenario],["ID","TASLAK"],["CopyIndicator","false"],["UUID",""],["IssueDate",p.issueDate],[inv?"InvoiceTypeCode":"DespatchAdviceTypeCode",inv?"SATIS":"SEVK"]])c(o,k,v);
 if(!inv)c(o,"IssueTime",clean(p.dispatchTime)+":00");
 c(o,"Note","TASLAK - RESMİ BELGE DEĞİLDİR. Gönderim yapılmamıştır.");
 assert(![p.note,source.settings?.footer,...p.lines.map(l=>l.note)].some(v=>/\[BANKA\]/i.test(clean(v))),"Banka bilgisi belge notuna değil, onaylı firma şablonuna girilmelidir.");
 if(p.note)c(o,"Note",p.note);
 if(source.settings?.footer)c(o,"Note",source.settings.footer);
 if(!inv)for(const bank of source.settings?.banks||[])c(o,"Note","[BANKA]"+bank.iban+"|"+bank.currency+"|"+bank.name);
 if(inv)c(o,"DocumentCurrencyCode",cur);c(o,"LineCountNumeric",p.lines.length);
 const sourceIds=[...new Set(p.lines.map(l=>l.sourceDocumentId).filter(Boolean))];
 assert(sourceIds.length===refs.length&&sourceIds.every(id=>refs.some(r=>r.id===id&&r.documentNo&&r.issueDate)),"Kaynak irsaliye bağlantısı önizlemede doğrulanamadı.");
 for(const ref of refs){if(inv){const t=a(o,"DespatchDocumentReference");c(t,"ID",ref.documentNo);c(t,"IssueDate",ref.issueDate)}else c(o,"Note","Kaynak müşteri irsaliyesi: "+ref.documentNo+" / "+ref.issueDate)}
 for(const [key,party] of [[sn,sender],[rn,receiver]]){
  const next=a(a(o,key),"Party");
  if(key===rn&&recipient){
   assert(/^\d{10,11}$/.test(clean(recipient.taxNo))&&clean(recipient.name),"Güncel cari kimliği eksik.");
   c(a(next,"PartyIdentification"),"ID",recipient.taxNo,{schemeID:recipient.taxNo.length===11?"TCKN":"VKN"});
   c(a(next,"PartyName"),"Name",recipient.name);
   if(recipient.address)c(a(next,"PostalAddress"),"StreetName",recipient.address);
   if(recipient.taxOffice)c(a(a(next,"PartyTaxScheme"),"TaxScheme"),"Name",recipient.taxOffice);
   if(recipient.phone||recipient.email){const contact=a(next,"Contact");if(recipient.phone)c(contact,"Telephone",recipient.phone);if(recipient.email)c(contact,"ElectronicMail",recipient.email)}
  }else for(const n of Array.from(party.children))if(n.namespaceURI===A&&partyTags.has(n.localName)||n.namespaceURI===C&&partyTags.has(n.localName))next.appendChild(d.importNode(n,true))
 }
 // Only approved issuer payment destinations, never sample document bank accounts.
 if(inv)for(const bank of source.settings?.banks||[]){const means=a(o,"PaymentMeans");c(means,"PaymentMeansCode","30");const account=a(means,"PayeeFinancialAccount");c(account,"ID",bank.iban);c(account,"CurrencyCode",bank.currency);c(account,"PaymentNote",bank.name);}
 if(inv&&p.dueDate)c(a(o,"PaymentTerms"),"PaymentDueDate",p.dueDate);
 const tax=(parent,rows)=>{const t=a(parent,"TaxTotal");m(t,"TaxAmount",cents(rows.reduce((n,row)=>n+row.vat,0n)));for(const row of rows){const x=a(t,"TaxSubtotal");m(x,"TaxableAmount",cents(row.net));m(x,"TaxAmount",cents(row.vat));c(x,"Percent",row.rate);const sc=a(a(x,"TaxCategory"),"TaxScheme");c(sc,"Name","KDV");c(sc,"TaxTypeCode","0015")}};
 const totals=inv?invoiceAmounts(p):null;
 if(inv){
  tax(o,totals.groups);const t=a(o,"LegalMonetaryTotal");
  for(const [key,v] of [["LineExtensionAmount",totals.gross],["TaxExclusiveAmount",totals.net],["TaxInclusiveAmount",totals.net+totals.vat],["AllowanceTotalAmount",totals.gross-totals.net],["PayableAmount",totals.net+totals.vat]])m(t,key,cents(v))
 }else{
  const sh=a(o,"Shipment");c(sh,"ID","1");
  // The original İşNet dispatch XSLT reads this nested zero value even for unpriced shipments.
  m(a(sh,"GoodsItem"),"ValueAmount","0.00");if(p.transportMode!=="CARRIER"){const st=a(sh,"ShipmentStage");if(p.plate)c(a(a(st,"TransportMeans"),"RoadTransport"),"LicensePlateID",p.plate,{schemeID:"PLAKA"});if(p.driver){const dr=a(st,"DriverPerson");const names=clean(p.driver).split(/\s+/);c(dr,"FirstName",names.length>1?names.slice(0,-1).join(" "):names[0]);c(dr,"FamilyName",names.length>1?names.at(-1):"")}}
  const dl=a(sh,"Delivery");if(p.deliveryAddress)c(a(dl,"DeliveryAddress"),"StreetName",p.deliveryAddress);if(p.carrier){const cp=a(dl,"CarrierParty");if(p.transportMode==="CARRIER"&&/^\d{10}$/.test(p.carrierTaxNo||""))c(a(cp,"PartyIdentification"),"ID",p.carrierTaxNo,{schemeID:"VKN"});c(a(cp,"PartyName"),"Name",p.carrier);}
  const de=a(dl,"Despatch");c(de,"ActualDespatchDate",p.dispatchDate);c(de,"ActualDespatchTime",clean(p.dispatchTime)+":00");if(p.deliveryAddress)c(o,"Note","Teslim adresi: "+p.deliveryAddress)
 }
 for(const [i,l] of (totals?.lines||p.lines).entries()){
  const n=a(o,inv?"InvoiceLine":"DespatchLine");c(n,"ID",i+1);if(l.note)c(n,"Note",l.note);assert(/^[A-Z0-9]{2,3}$/.test(l.unit),"Taslak birimi geçersiz.");
  c(n,inv?"InvoicedQuantity":"DeliveredQuantity",l.quantity,{unitCode:l.unit});
  if(inv){m(n,"LineExtensionAmount",l.net);if(l.gross>l.netCents){const ac=a(n,"AllowanceCharge");c(ac,"ChargeIndicator","false");c(ac,"MultiplierFactorNumeric",Number(l.discount)/100);m(ac,"Amount",cents(l.gross-l.netCents));m(ac,"BaseAmount",cents(l.gross))}tax(n,[{rate:l.rate,net:l.netCents,vat:l.vatCents}])}
  else{c(n,"OutstandingQuantity","0",{unitCode:l.unit});c(n,"OversupplyQuantity","0",{unitCode:l.unit});c(a(n,"OrderLineReference"),"LineID",i+1)}
  c(a(n,"Item"),"Name",l.description);if(inv)m(a(n,"Price"),"PriceAmount",l.price);
  else {
   // This is an unsigned visual document only. The current dispatch editor has no prices.
   // Match the original archived unpriced dispatch: never copy a historical invoice price.
   const sh=a(n,"Shipment");c(sh,"ID",i+1);const goods=a(sh,"GoodsItem");m(goods,"ValueAmount","0.00");
   const line=a(goods,"InvoiceLine");c(line,"ID",i+1);m(line,"LineExtensionAmount","0.00");m(a(line,"Price"),"PriceAmount","0.00");
  }
 }
 return {document:d,stylesheet}
}
export async function renderIsnetDraftVisual(raw,draft,source,refs=[],recipient=null){
 const {document:doc,stylesheet}=prepareIsnetDraftVisual(raw,draft,source,refs,recipient);
 // Chrome's native XSLT is not a dependency. Pinned, locally bundled processor; no CDN.
 const {XSLTProcessor}=await import("@tradik/xslt-processor");
 const engine=new XSLTProcessor({xsltVersion:"1.0",maxTemplateDepth:128});
 const deny=()=>{throw Error("Şablon dış kaynak erişimi reddedildi.")};engine.setStylesheetLoader(deny);engine.setDocumentLoader(deny);engine.importStylesheet(stylesheet);
 const html=engine.transformToString(doc);assert(typeof html==="string"&&html.length<=6*1024*1024,"Şablon sonucu geçersiz.");
 const out=new DOMParser().parseFromString(html,"text/html");
 for(const n of Array.from(out.querySelectorAll("*"))){
  if(!htmlTags.has(n.localName)){n.remove();continue}
  for(const attr of Array.from(n.attributes)){
   if(!attrs.has(attr.localName)||attr.localName==="href"||attr.localName==="target"||attr.localName==="style"&&badStyle.test(attr.value)||attr.localName==="src"&&(n.localName!=="img"||!safeImage(attr.value)))n.removeAttributeNode(attr)
  }
  if(n.localName==="style"&&badStyle.test(n.textContent||""))n.remove();
 }
 assert(!Array.from(out.querySelectorAll("td,th")).some(n=>/^(?:NaN|[-+]?Infinity)(?:\s|$)/i.test(n.textContent.trim())),"Özgün şablonda geçersiz sayısal alan oluştu; kabul edilemez.");
 assert(out.body?.textContent.includes("TASLAK")&&out.body.textContent.includes("RESMİ BELGE DEĞİLDİR"),"Şablon taslak işaretini oluşturmadı.");
 assert(!out.body.textContent.includes(source.documentNo)&&!out.body.textContent.toLowerCase().includes(clean(source.ettn).toLowerCase()),"Eski belge kimliği çıktıdan ayrılamadı.");
 const meta=out.createElement("meta");meta.httpEquiv="Content-Security-Policy";meta.content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';";out.head.prepend(meta);
 const style=out.createElement("style");style.textContent="@page{size:A4;margin:10mm;}body{width:800px!important;margin:12px auto!important;background:white!important;}#budgetContainerTable>tbody>tr>td>table{margin-left:auto;margin-right:0;}@media print{body{margin:0!important;zoom:.87;}tr{break-inside:avoid;}}";out.head.append(style);
 const notice=out.createElement("div");notice.setAttribute("style","font:bold 14px Arial;text-align:center;color:#8b0000;border:2px solid #8b0000;padding:6px;margin:0 0 12px;");notice.textContent="TASLAK - RESMİ BELGE DEĞİLDİR | GÖNDERİLMEDİ";out.body.prepend(notice);
 return "<!doctype html>"+out.documentElement.outerHTML
}
