// R03: authority is established by verified, dated role evidence, never a display name or email domain.
export type CustomerRole = "PRICE_NEGOTIATOR" | "PRICE_APPROVER" | "ASSIGNER" | "TECHNICAL" | "DISPATCH" | "ACCOUNTING";
export type RoleEvidence = {
  id:string; tenant:string; customerId:string; departmentId:string; personId:string;
  role:CustomerRole; action:"GRANT"|"REVOKE"; effectiveAt:string; recordedAt:string;
  verifiedBy:string; sourceId:string; verified:boolean;
};
export type AuthorityQuery = {
  tenant:string; customerId:string; departmentId:string; personId:string;
  role:CustomerRole; occurredAt:string; asOf:string;
};
const roles = new Set<string>(["PRICE_NEGOTIATOR","PRICE_APPROVER","ASSIGNER","TECHNICAL","DISPATCH","ACCOUNTING"]);
const validId=(v:unknown):v is string=>typeof v==="string"&&v.length>0&&v.length<=200&&v.trim()===v&&!/[\u0000-\u001f\u007f]/.test(v);
function instant(value:string){
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value))throw new Error("PRICING_AUTHORITY_DATE_INVALID");
  const n=Date.parse(value);
  if(!Number.isFinite(n)||new Date(n).toISOString()!==(value.length===20?value.replace("Z",".000Z"):value))throw new Error("PRICING_AUTHORITY_DATE_INVALID");
  return n;
}
export function resolveCustomerAuthority(q:AuthorityQuery,records:readonly RoleEvidence[]){
  if(![q.tenant,q.customerId,q.departmentId,q.personId].every(validId)||!roles.has(q.role))throw new Error("PRICING_AUTHORITY_SCOPE_INVALID");
  const occurred=instant(q.occurredAt),asOf=instant(q.asOf);
  if(occurred>asOf)throw new Error("PRICING_AUTHORITY_DATE_INVALID");
  const matching=records.filter(r=>r.tenant===q.tenant&&r.customerId===q.customerId&&r.departmentId===q.departmentId&&r.personId===q.personId&&r.role===q.role);
  const seen=new Map<string,string>();
  const entries: {r:RoleEvidence; effective:number}[]=[];
  for(const r of matching){
    if(![r.id,r.verifiedBy,r.sourceId].every(validId)||!["GRANT","REVOKE"].includes(r.action)||typeof r.verified!=="boolean")throw new Error("PRICING_AUTHORITY_EVIDENCE_INVALID");
    const effective=instant(r.effectiveAt),recorded=instant(r.recordedAt);
    if(recorded>asOf||effective>occurred)continue;
    const signature=JSON.stringify([r.action,r.effectiveAt,r.recordedAt,r.verifiedBy,r.sourceId,r.verified]);
    if(seen.has(r.id)){if(seen.get(r.id)!==signature)return {status:"REVIEW" as const,evidenceId:null,reason:"EVIDENCE_CONFLICT"};continue;}
    seen.set(r.id,signature);entries.push({r,effective});
  }
  entries.sort((a,b)=>b.effective-a.effective||a.r.id.localeCompare(b.r.id));
  const latest=entries[0];
  if(!latest)return {status:"UNCONFIRMED" as const,evidenceId:null,reason:"NO_EVIDENCE"};
  const same=entries.filter(e=>e.effective===latest.effective);
  if(same.some(e=>!e.r.verified)||same.some(e=>e.r.action!==latest.r.action))return {status:"REVIEW" as const,evidenceId:null,reason:"AMBIGUOUS_ROLE"};
  if(latest.r.action==="REVOKE")return {status:"UNCONFIRMED" as const,evidenceId:latest.r.id,reason:"REVOKED"};
  return {status:"CONFIRMED" as const,evidenceId:latest.r.id,reason:"VERIFIED_ROLE"};
}
