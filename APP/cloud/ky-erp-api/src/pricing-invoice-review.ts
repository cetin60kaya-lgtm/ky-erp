// Server-side manual evidence calculation. Not an official invoice allocation.
import type {persistedPriceReferences} from "./pricing-persisted-reference.ts";
import type {pricingInvoiceEvidence} from "./pricing-invoice-evidence.ts";
type Row=Record<string,unknown>;
type Ref=ReturnType<typeof persistedPriceReferences>["references"][number];
type Line=ReturnType<typeof pricingInvoiceEvidence>[number];
const positive=(v:unknown):v is string=>typeof v==="string"&&/^[1-9]\d{0,23}$/.test(v);
export function calculateInvoiceReview(job:Row,ref:Ref,line:Line){
 const s=ref.scope,p=ref.reference;
 if(!p||ref.issues.length||s.tenant!==job.main_company_slug||s.customer!==job.customer_id||s.model!==job.model_id||s.variant!==job.variant_key||s.technique!==job.operation_key)throw Error("PRICING_REFERENCE_REVIEW");
 if(!line.lineId||!line.documentId||!line.xmlLinked||line.issues.length||s.unit!=="PIECE"||line.unit!=="ADET"||s.tax!=="EXCLUDED"||s.currency!==line.currency||line.discountScaled!=="0")throw Error("PRICING_LINE_REVIEW");
 const quantity=line.quantity;
 if(typeof quantity!=="number"||!Number.isSafeInteger(quantity)||quantity<1||s.minQty!==s.maxQty||quantity>s.maxQty||!positive(p.amount)||!positive(line.unitPriceScaled)||!positive(line.lineTotalScaled))throw Error("PRICING_LINE_REVIEW");
 const day=line.issueDate;
 if(typeof day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day+"T00:00:00Z"))||new Date(Date.parse(day+"T00:00:00Z")).toISOString().slice(0,10)!==day||!Number.isFinite(Date.parse(p.at))||Date.parse(p.at)>=Date.parse(day+"T00:00:00+03:00"))throw Error("PRICING_INVOICE_DATE_REVIEW");
 const actual=BigInt(line.unitPriceScaled),agreed=BigInt(p.amount),qty=BigInt(quantity);
 if(actual*qty!==BigInt(line.lineTotalScaled))throw Error("PRICING_LINE_TOTAL_REVIEW");
 const delta=actual-agreed;
 return {referenceEvidenceId:p.evidenceId,quantity,currency:s.currency,referenceScaled:p.amount,actualScaled:line.unitPriceScaled,unitDeltaScaled:delta.toString(),totalDeltaScaled:(delta*qty).toString(),scope:s,sourceKind:"MANUAL_REVIEW_SNAPSHOT" as const};
}
