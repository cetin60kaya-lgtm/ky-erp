import {persistedScope} from "./pricing-persisted-reference.ts";
import {customerQuoteLine} from "./pricing-customer-profile.ts";
type Row=Record<string,unknown>;
const text=(v:unknown)=>typeof v==="string"?v.trim():"";
export function draftCustomerQuote(rows:readonly Row[]){
 if(!rows.length||rows.length>30)throw Error("QUOTE_SELECTION_INVALID");
 const customers=new Set(rows.map(r=>text(r.customer_id))),tenants=new Set(rows.map(r=>text(r.main_company_slug)));
 if(customers.size!==1||tenants.size!==1||customers.has("")||tenants.has(""))throw Error("QUOTE_CUSTOMER_MISMATCH");
 const seen=new Set<string>();
 const lines=rows.map(r=>{
  if(r.kind!=="DRAFT"||r.source_kind!=="USER"||!text(r.model_name)||r.case_id!==r.job_id)throw Error("QUOTE_DRAFT_INVALID");
  const scope=persistedScope({...r,id:r.job_id},r);
  if(scope.minQty!==scope.maxQty||!["PIECE","SET","POSITION"].includes(scope.unit)||!/^[1-9]\d{0,23}$/.test(text(r.amount_scaled)))throw Error("QUOTE_SCOPE_UNCONFIRMED");
  const key=JSON.stringify([r.job_id,r.scope_key]);
  if(seen.has(key))throw Error("QUOTE_DUPLICATE_SCOPE");seen.add(key);
  // Only user-selected, exact source drafts. Never include history, internal notes or approval identity.
  return customerQuoteLine({model:text(r.model_name),plm:text(r.model_code),variant:scope.variant,specification:scope.specification,quantity:scope.minQty,unit:scope.unit,amount:text(r.amount_scaled),currency:scope.currency,tax:scope.tax});
 });
 return {customerName:text(rows[0].company_name),lines,source:"CUSTOMER_QUOTE_PREVIEW",sent:false};
}
