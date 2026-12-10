import {resolveCustomerAuthority} from "./pricing-authority.ts";
import {roleEvidenceFromRow} from "./company-contact-authority-core.ts";
import {persistedScope} from "./pricing-persisted-reference.ts";
import type {selectPricingMailCell} from "./pricing-mail-candidate.ts";
type Row=Record<string,unknown>;
type Candidate=ReturnType<typeof selectPricingMailCell>;
const text=(v:unknown)=>typeof v==="string"?v.trim():"";
export async function writtenSourceHash(value:unknown){
 return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)))),b=>b.toString(16).padStart(2,"0")).join("");
}
export function writtenDecisionScope(job:Row,candidate:Candidate,draft:Row|null,outcome:string){
 if(!["PRICE_APPROVED","PRICE_REJECTED","ASSIGNED","ASSIGNED_UNPRICED"].includes(outcome)||!Number.isSafeInteger(candidate.quantity)||!candidate.quantity)throw Error("WRITTEN_SCOPE_REVIEW");
 if(outcome==="ASSIGNED_UNPRICED"){
  if(candidate.cell.raw.trim()||candidate.cell.amount!==null||draft)throw Error("WRITTEN_UNPRICED_REVIEW");
  return {scope:null,scopeKey:null,round:null,amount:null,kind:null};
 }
 if(!draft||draft.kind!=="DRAFT"||draft.source_kind!=="USER"||candidate.cell.role==="TARGET"||!candidate.cell.round||!candidate.cell.amount||!/^[1-9]\d{0,23}$/.test(candidate.cell.amount))throw Error("WRITTEN_PRICE_REVIEW");
 const scope=persistedScope(job,draft);
 if(scope.minQty!==candidate.quantity||scope.maxQty!==candidate.quantity||Number(draft.round_number)!==candidate.cell.round||scope.technique!==candidate.cell.operation)throw Error("WRITTEN_SCOPE_REVIEW");
 // The user selects the commercial scope; customer amount is never copied from a draft.
 return {scope,scopeKey:text(draft.scope_key),round:candidate.cell.round,amount:candidate.cell.amount,kind:outcome==="ASSIGNED"?"ASSIGNMENT":outcome==="PRICE_REJECTED"?"PRICE_REJECTED":"CUSTOMER_APPROVAL"};
}
export function writtenAuthority(source:Row,rows:readonly Row[],asOf:string){
 const role=source.outcome==="ASSIGNED"||source.outcome==="ASSIGNED_UNPRICED"?"ASSIGNER":"PRICE_APPROVER";
 const result=resolveCustomerAuthority({tenant:text(source.main_company_slug),customerId:text(source.customer_id),departmentId:text(source.department_code),personId:text(source.customer_person_id),role,occurredAt:text(source.occurred_at),asOf},rows.map(roleEvidenceFromRow));
 const granted=rows.find(r=>r.id===result.evidenceId);
 return result.status==="CONFIRMED"&&granted&&text(granted.contact_email).toLowerCase()===text(source.sender_email).toLowerCase()?result.evidenceId:null;
}
