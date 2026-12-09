// A recorded accounting line is not itself a price agreement. Exact model audit is reused.
type Row=Record<string,unknown>;
const text=(v:unknown)=>typeof v==="string"?v.trim():"";
function amount(v:unknown):string|null{
  if(typeof v==="number"&&!Number.isFinite(v))return null;
  if(typeof v!=="number"&&typeof v!=="string")return null;
  const s=String(v).trim();
  if(!/^(?:0|[1-9]\d{0,15})(?:\.\d{1,4})?$/.test(s))return null;
  const [whole,part=""]=s.split(".");
  return (BigInt(whole)*10000n+BigInt(part.padEnd(4,"0"))).toString();
}
function meta(v:unknown):Row{
  try{const m=typeof v==="string"?JSON.parse(v):v;return m&&typeof m==="object"&&!Array.isArray(m)?m as Row:{};}catch{return{};}
}
export function pricingInvoiceEvidence(rows:readonly Row[],auditItems:readonly Row[],companyConflict:boolean,truncated:boolean){
  const unique=new Map<string,Row>(),duplicates=new Set<string>();
  for(const r of rows){
    const key=JSON.stringify([text(r.document_id),text(r.line_id)]);
    if(unique.has(key)){
      if(JSON.stringify(unique.get(key))!==JSON.stringify(r))duplicates.add(key);
    }else unique.set(key,r);
  }
  return auditItems.filter(i=>i.kind==="INVOICED").map(i=>{
    const key=JSON.stringify([text(i.documentId),text(i.lineId)]),r=unique.get(key),issues:string[]=[];
    if(truncated)issues.push("SOURCE_TRUNCATED");
    if(companyConflict)issues.push("MODEL_COMPANY_CONFLICT");
    if(!r||duplicates.has(key))issues.push("LINE_EVIDENCE_CONFLICT");
    if(i.status!=="VERIFIED_LINE")issues.push(text(i.status)||"LINE_UNVERIFIED");
    const currency=text(r?.currency).toUpperCase(),unitPrice=amount(r?.unit_price),discount=amount(r?.discount_total),tax=amount(r?.tax_amount),total=amount(r?.line_total);
    if(!/^[A-Z]{3}$/.test(currency)||unitPrice===null||unitPrice==="0"||discount===null||tax===null||total===null)issues.push("PRICE_FIELDS_REVIEW");
    const m=meta(r?.document_raw_metadata),xmlLinked=Boolean(text(r?.xml_file_asset_id));
    if(!xmlLinked||!(m.ublVerified===true||m.ublVerified===1))issues.push("ORIGINAL_XML_NOT_CONFIRMED");
    // Only expose the ERP-recorded value for an exact, non-conflicting linked line.
    const readable=Boolean(r)&&!companyConflict&&!duplicates.has(key)&&i.status==="VERIFIED_LINE"&&/^[A-Z]{3}$/.test(currency)&&unitPrice!==null&&unitPrice!=="0";
    return {documentId:text(i.documentId),lineId:text(i.lineId),documentNo:text(i.documentNo),issueDate:text(r?.issue_date)||null,quantity:i.quantity??null,unit:text(i.unit),currency:readable?currency:null,unitPriceScaled:readable?unitPrice:null,discountScaled:readable?discount:null,taxScaled:readable?tax:null,lineTotalScaled:readable?total:null,xmlLinked,issues,comparisonStatus:"PRICE_AGREEMENT_SCOPE_REQUIRED",priceDifference:null};
  });
}
