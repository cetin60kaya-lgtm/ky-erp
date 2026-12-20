import {parseSoapXml} from "./isnet-soap-read.ts";

const U="urn:oasis:names:specification:ubl:schema:xsd:";
const A=U+"CommonAggregateComponents-2", B=U+"CommonBasicComponents-2";
type Node={local:string;uri:string;text:string;attrs:Record<string,string>;children:Node[]};
const children=(node:Node,local:string)=>node.children.filter(n=>n.local===local);
function one(node:Node,uri:string,local:string){
 const values=children(node,local);
 if(values.length!==1||values[0]!.uri!==uri)throw Error("ELECTRICITY_FEE_SHAPE");
 return values[0]!;
}
function scalar(node:Node){if(node.children.length)throw Error("ELECTRICITY_FEE_SHAPE");return node.text.trim();}
function money(parent:Node,name:string){
 const n=one(parent,B,name),v=scalar(n);
 if(n.attrs.currencyID!=="TRY"||!/^\d{1,11}(?:\.\d{1,2})?$/.test(v))throw Error("ELECTRICITY_FEE_AMOUNT");
 const [whole,fraction=""]=v.split(".");
 return Number(whole)*100+Number(fraction.padEnd(2,"0"));
}
const normalize=(s:string)=>s.toLocaleUpperCase("tr-TR").replace(/İ/g,"I").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/\s+/g," ").trim();

type Proof={netCents:number;vatCents:number;totalCents:number;source:"UBL_HEADER_SINGLE_ELECTRICITY_LATE_FEE";roundingConflict:boolean};

/** Read the document-level VAT for an exact, single non-stock late-fee invoice.
 * Returns audit evidence only, not substituted XML line values. */
export function readSingleElectricityLateFee(xml:string):Proof|null{
 try{
  if(/<!DOCTYPE\b|<!ENTITY\b/i.test(xml))return null;
  const r:Node=parseSoapXml(xml);
  if(r.local!=="Invoice"||r.uri!==U+"Invoice-2"||scalar(one(r,B,"DocumentCurrencyCode"))!=="TRY"||scalar(one(r,B,"InvoiceTypeCode"))!=="SATIS")return null;
  if(["WithholdingTaxTotal","AllowanceCharge","DespatchDocumentReference"].some(key=>children(r,key).length))return null;
  const line=one(r,A,"InvoiceLine");
  if(["TaxTotal","WithholdingTaxTotal","AllowanceCharge","DespatchLineReference"].some(key=>children(line,key).length))return null;
  const qty=one(line,B,"InvoicedQuantity");
  if(qty.attrs.unitCode!=="C62"||!/^0(?:\.0+)?$/.test(scalar(qty))||money(one(line,A,"Price"),"PriceAmount")!==0)return null;
  const item=one(line,A,"Item");
  if(item.children.length!==1||!["GECIKME BEDELI","GECIKME ZAMMI"].includes(normalize(scalar(one(item,B,"Name")))))return null;
  const net=money(line,"LineExtensionAmount"), legal=one(r,A,"LegalMonetaryTotal"),tax=one(r,A,"TaxTotal"),sub=one(tax,A,"TaxSubtotal");
  if(children(legal,"PrepaidAmount").length)return null;
  const roundingConflict=children(legal,"PayableRoundingAmount").length>0&&money(legal,"PayableRoundingAmount")!==0;
  for(const name of ["AllowanceTotalAmount","ChargeTotalAmount"]){if(children(legal,name).length&&money(legal,name)!==0)return null;}
  const vat=money(tax,"TaxAmount"),total=money(legal,"PayableAmount");
  if(net<=0||vat<=0||net+vat!==total||money(legal,"LineExtensionAmount")!==net||money(legal,"TaxExclusiveAmount")!==net||
   money(legal,"TaxInclusiveAmount")!==total||money(sub,"TaxableAmount")!==net||money(sub,"TaxAmount")!==vat)return null;
  const category=one(sub,A,"TaxCategory");
  if(scalar(one(one(category,A,"TaxScheme"),B,"TaxTypeCode"))!=="0015"||children(category,"TaxExemptionReason").length||children(category,"TaxExemptionReasonCode").length)return null;
  return {netCents:net,vatCents:vat,totalCents:total,roundingConflict,source:"UBL_HEADER_SINGLE_ELECTRICITY_LATE_FEE" as const};
 }catch{return null;}
}
