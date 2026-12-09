// Read model only. Never promotes a discussion, target or offer to an approval.
import {comparableAt,validScope,type PriceScope} from "./pricing-domain.ts";
import {priceDecisionStatus,type PriceDecision} from "./pricing-decision-evidence.ts";

export function currentPriceDecision(input:{caseId:string;scope:PriceScope;quantity:number;asOf:string},records:readonly PriceDecision[]){
  const cutoff=Date.parse(input.asOf);
  if(!input.caseId.trim()||!validScope(input.scope)||!Number.isSafeInteger(input.quantity)||input.quantity<input.scope.minQty||input.quantity>input.scope.maxQty||!Number.isFinite(cutoff))throw new Error("PRICE_QUERY_SCOPE_INVALID");
  const eligible=records.filter(d=>d.event.caseId===input.caseId&&comparableAt(d.event.scope,input.scope,input.quantity));
  const issues=new Set<string>();
  const seen=new Map<string,string>();
  const entries=eligible.map(d=>({d,s:priceDecisionStatus(d),at:Date.parse(d.event.occurredAt)})).filter(r=>r.at<=cutoff&&Date.parse(r.d.recordedAt)<=cutoff).filter(r=>{
    const key=r.d.evidenceId;
    const serialized=JSON.stringify(r.d);
    if(seen.has(key)){if(seen.get(key)!==serialized)issues.add("EVIDENCE_ID_CONFLICT");return false;}
    seen.set(key,serialized);return true;
  }).sort((a,b)=>b.at-a.at||a.d.evidenceId.localeCompare(b.d.evidenceId));
  const approvals=entries.filter(r=>r.s.priceApproved);
  const assignments=entries.filter(r=>r.s.assigned);
  const approval=approvals[0]??null;
  const assignment=assignments[0]??null;
  const latestOffer=entries.find(r=>r.d.outcome==="PRICE_GIVEN"&&r.d.priceGivenBy?.company===r.d.ourContact.company)??null;
  if(approval){
    if(approvals.some(r=>r.at===approval.at&&r.d.event.amount!==approval.d.event.amount))issues.add("APPROVAL_CONFLICT");
    if(entries.some(r=>r.at>=approval.at&&r.d.outcome==="PRICE_REJECTED"&&r.d.event.amount===approval.d.event.amount))issues.add("APPROVAL_REJECTED_OR_DISPUTED");
    if(entries.some(r=>r.at>=approval.at&&r.s.authorityReview))issues.add("DECISION_AUTHORITY_UNCONFIRMED");
  }else if(entries.some(r=>r.s.authorityReview))issues.add("DECISION_AUTHORITY_UNCONFIRMED");
  if(assignment&&assignments.some(r=>r.at===assignment.at&&r.d.event.amount!==assignment.d.event.amount))issues.add("ASSIGNMENT_CONFLICT");
  if(assignment&&approval&&assignment.d.event.amount!==approval.d.event.amount)issues.add("APPROVAL_ASSIGNMENT_PRICE_MISMATCH");
  const summary=(r:(typeof entries)[number]|null)=>r?{evidenceId:r.d.evidenceId,amount:r.d.event.amount,at:r.d.event.occurredAt,channel:r.d.channel,priceGivenBy:r.s.priceGivenBy,priceApprovedBy:r.s.priceApprovedBy,assignedBy:r.s.assignedBy,recordedBy:r.s.recordedBy}:null;
  return {latestOffer:summary(latestOffer),latestApproval:summary(approval),latestAssignment:summary(assignment),verbalAssignmentReported:entries.some(r=>r.s.verbalAssignmentReported),issues:[...issues],
    // Validated commercial reference, not an authorization to invoice or send.
    agreedReference:issues.size===0?summary(approval):null,
    state:issues.size?"REVIEW":assignment?"ASSIGNED":approval?"PRICE_APPROVED":latestOffer?"OFFERED":"OPEN"};
}
