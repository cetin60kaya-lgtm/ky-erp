import {parseSoapXml} from "./isnet-soap-read.ts";
import {parseCanonicalEBelgeUbl} from "./e-belge-ubl.ts";
import {validateOfficeArchiveXml} from "./isnet-office-archive-identity.ts";
import {exactProductKey} from "./e-belge-exact-product.ts";
type N={local:string;uri:string;text:string;attrs:Record<string,string>;children:N[]};
type Row=Record<string,any>;
const U="urn:oasis:names:specification:ubl:schema:xsd:",A=U+"CommonAggregateComponents-2",B=U+"CommonBasicComponents-2";
export const KOZBEY={tenant:"mecit-hakan",companyId:"3200790a-7f0f-491c-a50b-975f00830821",tax:"5821145730",scope:"KOZBEY_XML_CATALOG_V1"} as const;
const text=(x:unknown)=>String(x??"").trim();
const nodes=(n:N,uri:string,local:string)=>n.children.filter(k=>k.uri===uri&&k.local===local);
const exactly=(n:N,uri:string,local:string)=>{const a=nodes(n,uri,local);if(a.length!==1)throw Error("KOZBEY_XML_ITEM_STRUCTURE");return a[0]!;};
const plain=(n:N)=>{if(n.children.length)throw Error("KOZBEY_XML_NONSCALAR");return text(n.text);};
export function kozIdentity(d:Row){return d.main_company_slug===KOZBEY.tenant&&d.party_company_id===KOZBEY.companyId&&d.party_tax_no===KOZBEY.tax&&d.direction==="INCOMING"&&d.record_scope==="OFFICIAL"&&["GELEN_FATURA","GELEN_IRSALIYE"].includes(d.document_type);}
const dec=(v:unknown)=>{const s=text(v);return /^\d+(?:\.\d+)?$/.test(s)&&Number(s)>0&&Number.isFinite(Number(s))?Number(s):0;};
const codeMatch=/^(AMB|TKB)\.\d{6}$/;
const nameKey=(name:string)=>exactProductKey(name.replace(/(?:^|[^0-9])\d+(?:[.,]\d+)?\s*KG\b/gi," "));
function packages(name:string,unit:string){
 const hits=[...name.matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*KG\b/gi)].map(z=>Number(z[1]!.replace(",",".")));
 if(hits.length>1||hits.some(v=>!Number.isFinite(v)||v<=0||v>1000)||unit==="KGM"&&hits.length)throw Error("KOZBEY_XML_PACKAGE_CONFLICT");
 return hits[0]||0;
}
export type KozItem={catalogCode:string;sellerCode:string;name:string;unit:"C62"|"KGM";packKg:number;quantity:number;lineNo:number;lotPolicy:"NONE";vatRate?:number};
export function readKozbeyXml(bytes:ArrayBuffer,d:Row,ownTax:string){
 if(!kozIdentity(d))throw Error("KOZBEY_XML_COMPANY");
 const xml=new TextDecoder("utf8",{fatal:true}).decode(bytes),dispatch=d.document_type==="GELEN_IRSALIYE";
 const identity=validateOfficeArchiveXml(bytes,{source:dispatch?"DISPATCH_IN":"INVOICE_IN",ettn:text(d.uuid).toLowerCase()},ownTax,text(d.issue_date),text(d.issue_date));
 if(identity.no!==d.document_no||identity.direction!=="INCOMING")throw Error("KOZBEY_XML_IDENTITY");
 const parsed=parseCanonicalEBelgeUbl(xml,"INCOMING");
 if(parsed.partyTaxNo!==KOZBEY.tax||parsed.supplierTaxNo!==KOZBEY.tax||parsed.customerTaxNo!==ownTax||parsed.rawMetadata?.ublVerified!==true)throw Error("KOZBEY_XML_PARTY");
 const root:N=parseSoapXml(xml);
 const lines=nodes(root,A,dispatch?"DespatchLine":"InvoiceLine");
 if(!lines.length||lines.length>20||lines.length!==parsed.lines.length)throw Error("KOZBEY_XML_LINE_COUNT");
 const rows=lines.map((n,i):KozItem=>{
  const q=exactly(n,B,dispatch?"DeliveredQuantity":"InvoicedQuantity"),unit=q.attrs.unitCode,quantity=dec(plain(q));
  const item=exactly(n,A,"Item"),name=plain(exactly(item,B,"Name"));
  const catalogCode=plain(exactly(exactly(item,A,"BuyersItemIdentification"),B,"ID"));
  const sellerCode=plain(exactly(exactly(item,A,"SellersItemIdentification"),B,"ID"));
  const parsedLine=parsed.lines[i];
  if(!codeMatch.test(catalogCode)||!/^[0-9]{1,12}$/.test(sellerCode)||!["C62","KGM"].includes(unit)||!quantity||
    unit==="C62"&&!Number.isSafeInteger(quantity)||!name||name.length>180||parsedLine.lotNo||parsedLine.productCode!==catalogCode||parsedLine.supplierProductCode!==sellerCode||
    parsedLine.unitCode!==unit||parsedLine.quantity!==quantity||parsedLine.description!==name)throw Error("KOZBEY_XML_ITEM_CONFLICT");
  const packKg=packages(name,unit);
  if(catalogCode.startsWith("TKB.")&&unit==="C62"&&!packKg)throw Error("KOZBEY_XML_PACKAGE_UNCLEAR");
  const subtotals=nodes(n,A,"TaxTotal").flatMap(t=>nodes(t,A,"TaxSubtotal")).filter(t=>
   nodes(t,A,"TaxCategory").flatMap(k=>nodes(k,A,"TaxScheme")).flatMap(k=>nodes(k,B,"TaxTypeCode")).some(k=>plain(k)==="0015"));
  const vat=subtotals.length===1?nodes(subtotals[0]!,B,"Percent"):[];
  const rate=vat.length===1?plain(vat[0]!):"";
  const vatRate=!dispatch&&/^\d{1,3}(?:\.0+)?$/.test(rate)&&Number(rate)<=100?Number(rate):undefined;
  return {catalogCode,sellerCode,name,unit:unit as "C62"|"KGM",packKg,quantity,lineNo:i+1,lotPolicy:"NONE",vatRate};
 });
 if(new Set(rows.map(v=>v.catalogCode)).size!==rows.length||new Set(rows.map(v=>v.sellerCode)).size!==rows.length)throw Error("KOZBEY_XML_DUPLICATE_ITEM");
 const references=nodes(root,A,"DespatchDocumentReference").map(ref=>({
  no:plain(exactly(ref,B,"ID")),date:plain(exactly(ref,B,"IssueDate"))
 }));
 return {items:rows,references};
}
export function matchKozbeySourceItem(row:Row,item:KozItem){
 return row.line_no===item.lineNo&&row.description===item.name&&row.product_code===item.catalogCode&&row.supplier_product_code===item.sellerCode&&row.unit_code===item.unit&&row.quantity===item.quantity;
}
export function sameKozbeyItem(a:KozItem,b:KozItem){
 return a.catalogCode===b.catalogCode&&a.sellerCode===b.sellerCode&&exactProductKey(a.name)===exactProductKey(b.name)&&a.unit===b.unit&&a.packKg===b.packKg;
}
export function selectKozbeyCatalog(item:KozItem,candidates:Row[],vatRate?:number){
 const ids=new Map(candidates.map(x=>[x.id,x]));
 if(ids.size>1)return {action:"REVIEW_COLLISION"} as const;
 const existing=ids.values().next().value as Row|undefined;
 if(existing){
  const code=text(existing.code),needsApproval=existing.source==="BOYAHANE"&&existing.approvalStatus!=="APPROVED";
  if(code!==item.catalogCode||nameKey(text(existing.name))!==nameKey(item.name)||!existing.active||
    existing.supplierTax&&existing.supplierTax!==KOZBEY.tax||existing.source==="BOYAHANE"&&!existing.supplierTax&&!exactProductKey(existing.supplierName).startsWith("KOZBEY AMBALAJ TEDARIK VE PAZARLAMA")&&!(needsApproval&&exactProductKey(existing.supplierName)==="KOZBEY")||
    existing.lotPolicy!=="NONE"||existing.packKg>0&&existing.packKg!==item.packKg||
    (existing.source==="BOYAHANE"?existing.unit!=="KG"||!item.catalogCode.startsWith("TKB."):!["ADET","C62"].includes(existing.unit)||item.unit!=="C62"||(Number(existing.packKg)||packages(text(existing.name),"C62"))!==item.packKg))return {action:"REVIEW_CATALOG_CONFLICT"} as const;
  return {action:needsApproval?"REFERENCE_PENDING":"LINK_EXISTING",productId:existing.id,source:existing.source} as const;
 }
 if(item.catalogCode.startsWith("TKB."))return {action:"REVIEW_CHEMICAL_MASTER"} as const;
 if(item.unit!=="C62"||typeof vatRate!=="number")return {action:"REVIEW_VAT_OR_UNIT"} as const;
 return {action:"CREATE_AMB",productId:`kozbey-xml:${item.catalogCode}`,source:"PRODUCTS"} as const;
}
export function verifiedKozbeySupplier(slug:string,row:Row|null){
 return slug===KOZBEY.tenant&&row?.id===KOZBEY.companyId&&row.tax_no===KOZBEY.tax&&Number(row.is_active)===1&&text(row.company_type||row.type).toUpperCase()==="SUPPLIER";
}
export function kozInbound(line:Row,profile:Row){
 return profile.kozbeyNoLotVerified===true&&text(line.documentDirection)==="INCOMING"&&text(line.documentPartyTaxNo)===KOZBEY.tax;
}
export function kozScopedCard(product:Row|null){
 const raw=product?.raw||{};
 return raw.supplierCompanyId===KOZBEY.companyId&&raw.supplierTax===KOZBEY.tax&&raw.lotPolicy==="NONE";
}
