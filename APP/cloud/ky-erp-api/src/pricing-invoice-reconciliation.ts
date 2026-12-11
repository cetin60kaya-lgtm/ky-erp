// Read-only reconciliation of existing immutable manual reviews, not an accounting allocation.
import {validScope,type PriceScope} from "./pricing-domain.ts";
import {calculateInvoiceReview} from "./pricing-invoice-review.ts";
type Row=Record<string,unknown>;
type Ref=Parameters<typeof calculateInvoiceReview>[1];
type Line=Parameters<typeof calculateInvoiceReview>[2];
const text=(v:unknown)=>typeof v==="string"?v:"";
const positive=(v:unknown):v is string=>typeof v==="string"&&/^[1-9]\d{0,23}$/.test(v);
const scopeKey=(s:PriceScope)=>JSON.stringify([s.tenant,s.customer,s.model,s.variant,s.technique,s.specification,s.season,s.productionYear,s.unit,s.currency,s.tax,s.minQty,s.maxQty]);
export function summarizeInvoiceReviews(job:Row,reviews:readonly Row[],refs:readonly Ref[],lines:readonly Line[],truncated:boolean){
 const issues=new Set<string>(),groups=new Map<string,{scope:PriceScope;reviewedQuantity:number;currentQuantity:number;negative:bigint;positive:bigint;currentDelta:bigint;reviewCount:number;currentCount:number}>();
 const seen=new Set<string>(),items=[];
 if(truncated)issues.add("REVIEW_HISTORY_TRUNCATED");
 for(const r of reviews){
  const id=text(r.id),key=JSON.stringify([r.document_id,r.line_id]);
  let reason="CURRENT_MANUAL_REVIEW";
  try{
   if(!id||seen.has(key)||r.main_company_slug!==job.main_company_slug||r.case_id!==job.id)throw Error("REVIEW_IDENTITY_CONFLICT");seen.add(key);
   const s=JSON.parse(text(r.scope_key)) as PriceScope;
   if(!validScope(s)||s.tenant!==job.main_company_slug||s.customer!==job.customer_id||s.model!==job.model_id||s.variant!==job.variant_key||s.technique!==job.operation_key||s.currency!==r.currency||s.minQty!==s.maxQty)throw Error("REVIEW_SCOPE_CONFLICT");
   const q=r.quantity;
   if(typeof q!=="number"||!Number.isSafeInteger(q)||q<=0||!positive(r.reference_scaled)||!positive(r.actual_scaled))throw Error("REVIEW_AMOUNT_CONFLICT");
   const delta=BigInt(r.actual_scaled)-BigInt(r.reference_scaled),total=delta*BigInt(q);
   if(delta.toString()!==r.unit_delta_scaled||total.toString()!==r.total_delta_scaled)throw Error("REVIEW_AMOUNT_CONFLICT");
   const k=scopeKey(s),g=groups.get(k)??{scope:s,reviewedQuantity:0,currentQuantity:0,negative:0n,positive:0n,currentDelta:0n,reviewCount:0,currentCount:0};
   if(!Number.isSafeInteger(g.reviewedQuantity+q))throw Error("REVIEW_QUANTITY_OVERFLOW");
   g.reviewedQuantity+=q;g.reviewCount++;if(total<0n)g.negative+=total;else g.positive+=total;
   const snapshot=JSON.parse(text(r.snapshot_json)) as Row;
   const ref=refs.filter(x=>scopeKey(x.scope)===k&&x.reference?.evidenceId===r.reference_evidence_id),line=lines.filter(x=>x.documentId===r.document_id&&x.lineId===r.line_id);
   if(snapshot.documentVersion!==r.live_document_version||snapshot.lineVersion!==r.live_line_version||r.xml_asset_id!==r.live_asset_id||text(r.xml_sha256)!==text(r.live_xml_sha256).toLowerCase()||r.live_asset_status!=="AVAILABLE")reason="DOCUMENT_OR_XML_CHANGED";
   else if(ref.length!==1)reason="PRICE_REFERENCE_CHANGED_OR_UNCONFIRMED";
   else if(line.length!==1)reason="CURRENT_LINE_UNRESOLVED";
   else{
    try{const actual=calculateInvoiceReview(job,ref[0],line[0]);if(actual.quantity!==q||actual.actualScaled!==r.actual_scaled||actual.referenceScaled!==r.reference_scaled||actual.totalDeltaScaled!==r.total_delta_scaled)reason="CURRENT_VALUES_CHANGED";}
    catch{reason="CURRENT_LINE_UNRESOLVED";}
   }
   if(reason==="CURRENT_MANUAL_REVIEW"){g.currentQuantity+=q;g.currentDelta+=total;g.currentCount++;}
   else issues.add(reason);
   groups.set(k,g);
  }catch(e){reason=e instanceof Error?e.message:"REVIEW_INVALID";issues.add(reason);}
  items.push({id,documentId:r.document_id,lineId:r.line_id,status:reason});
 }
 const summaries=[...groups.values()].map(g=>{
  if(g.reviewedQuantity>g.scope.maxQty)issues.add("REVIEWED_QUANTITY_EXCEEDS_SCOPE");
  return {scope:g.scope,reviewedQuantity:g.reviewedQuantity,currentQuantity:g.currentQuantity,reviewCount:g.reviewCount,currentCount:g.currentCount,underbilledScaled:truncated?null:g.negative.toString(),overbilledScaled:truncated?null:g.positive.toString(),netDeltaScaled:truncated?null:(g.negative+g.positive).toString(),currentDeltaScaled:truncated?null:g.currentDelta.toString(),quantityStatus:g.reviewedQuantity>g.scope.maxQty?"EXCEEDS_SCOPE":g.reviewedQuantity===g.scope.maxQty?"REVIEWED_SCOPE_QUANTITY":"PARTIAL_REVIEW"};
 });
 return {source:"MANUAL_INVOICE_RECONCILIATION",summaries,items,issues:[...issues],truncated,complete:false,allocationVerified:false};
}
// Payment plans are shown only at document level. They are not apportioned across model lines.
export function documentPaymentPlans(rows:readonly Row[],customerId:string){
 return rows.map(r=>({documentId:r.source_document_id,id:r.id,currency:r.currency,status:r.status,plannedAmount:r.amount,recordedPaidAmount:r.paid_amount,dueDate:r.due_date,scope:r.counterparty_type==="COMPANY"&&r.counterparty_id===customerId?"DOCUMENT_PLAN_ONLY":"COUNTERPARTY_REVIEW",allocationVerified:false}));
}
