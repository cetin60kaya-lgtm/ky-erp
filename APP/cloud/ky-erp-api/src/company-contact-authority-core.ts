import {resolveCustomerAuthority,type RoleEvidence,type CustomerRole} from "./pricing-authority.ts";
type Row=Record<string,unknown>;
const roles=["PRICE_NEGOTIATOR","PRICE_APPROVER","ASSIGNER","TECHNICAL","DISPATCH","ACCOUNTING"] as const;
const text=(v:unknown)=>typeof v==="string"?v.trim():"";
export function roleEvidenceFromRow(r:Row):RoleEvidence{
 return {id:text(r.id),tenant:text(r.main_company_slug),customerId:text(r.company_id),departmentId:text(r.department_code),personId:text(r.contact_id),role:text(r.role) as CustomerRole,action:text(r.action) as RoleEvidence["action"],effectiveAt:text(r.effective_at),recordedAt:text(r.recorded_at),verifiedBy:text(r.verified_by),sourceId:text(r.id),verified:true};
}
export function validateAuthorityInput(input:unknown,now:string){
 if(!input||typeof input!=="object"||Array.isArray(input))throw Error("CONTACT_AUTHORITY_INVALID");
 const v=input as Row,keys=["requestId","role","action","effectiveAt","sourceNote"];
 if(Object.keys(v).length!==keys.length||keys.some(k=>!Object.prototype.hasOwnProperty.call(v,k)))throw Error("CONTACT_AUTHORITY_INVALID");
 const role=text(v.role) as CustomerRole,action=text(v.action),effectiveAt=text(v.effectiveAt),sourceNote=text(v.sourceNote),requestId=text(v.requestId);
 const at=Date.parse(effectiveAt),cutoff=Date.parse(now);
 if(!/^[A-Za-z0-9_-]{8,100}$/.test(requestId)||!roles.includes(role)||!["GRANT","REVOKE"].includes(action)||!Number.isFinite(at)||new Date(at).toISOString()!==effectiveAt||!Number.isFinite(cutoff)||at>cutoff||sourceNote.length<10||sourceNote.length>4000)throw Error("CONTACT_AUTHORITY_INVALID");
 return {requestId,role,action,effectiveAt,sourceNote};
}
export function reviewVerbalAuthority(event:Row,roles:readonly Row[],asOf:string){
 const outcome=text(event.outcome);
 if(!["PRICE_APPROVED","PRICE_REJECTED","ASSIGNED"].includes(outcome)||event.kind!=="PHONE_DECLARATION"||event.source_kind!=="USER"||event.authority_status!=="UNCONFIRMED"||!text(event.amount_scaled)||event.amount_scaled==="0")throw Error("PRICING_VERBAL_REVIEW_INVALID");
 return resolveCustomerAuthority({tenant:text(event.main_company_slug),customerId:text(event.customer_id),departmentId:text(event.decider_department_id),personId:text(event.decider_person_id),role:outcome==="ASSIGNED"?"ASSIGNER":"PRICE_APPROVER",occurredAt:text(event.occurred_at),asOf},roles.map(roleEvidenceFromRow));
}
