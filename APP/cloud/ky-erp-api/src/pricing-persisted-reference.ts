// Read model derived from immutable persisted events and independently checked role reviews.
import {validScope,validateEvent,sameCommercialScope,type PriceScope,type PriceEvent} from "./pricing-domain.ts";
import {currentPriceDecision} from "./pricing-current-decision.ts";
import {validatePriceDecision,type PriceDecision,type Party} from "./pricing-decision-evidence.ts";
type Row=Record<string,unknown>;
const text=(v:unknown)=>typeof v==="string"?v.trim():"";
const decisionKinds=["PRICE_APPROVED","PRICE_REJECTED","ASSIGNED","PRICE_GIVEN","DISCUSSION"];
export function persistedScope(job:Row,row:Row):PriceScope{
 const a=JSON.parse(text(row.scope_key));
 if(!Array.isArray(a)||a.length!==13)throw Error("PRICE_SCOPE_INVALID");
 const [tenant,customer,model,variant,technique,specification,season,productionYear,unit,currency,tax,minQty,maxQty]=a;
 const scope={tenant,customer,model,variant,technique,specification,season,productionYear,unit,currency,tax,minQty,maxQty} as PriceScope;
 if(!validScope(scope)||tenant!==job.main_company_slug||customer!==job.customer_id||model!==job.model_id||variant!==job.variant_key||technique!==job.operation_key||row.main_company_slug!==tenant||row.case_id!==job.id||row.currency!==currency||row.unit!==unit||row.tax!==tax||row.min_qty!==minQty||row.max_qty!==maxQty)throw Error("PRICE_SCOPE_INVALID");
 return scope;
}
function event(job:Row,r:Row,s:PriceScope):PriceEvent{
 const e={scope:s,caseId:text(job.id),round:Number(r.round_number),kind:text(r.kind) as PriceEvent["kind"],amount:text(r.amount_scaled),sourceAccount:text(r.source_account_key),sourceMessage:text(r.source_id),sourceRow:text(r.source_row_key),occurredAt:text(r.occurred_at)};
 validateEvent(e);if(e.amount==="0")throw Error("PRICE_AMOUNT_INVALID");return e;
}
function decision(e:PriceEvent,r:Row,verified:boolean):PriceDecision{
 const s=e.scope,internal="main:"+s.tenant;
 const party=(company:string,person:unknown,department:unknown):Party=>({tenant:s.tenant,company,person:text(person),department:text(department)||null});
 if(!decisionKinds.includes(text(r.outcome))||!["PHONE","FACE_TO_FACE","MAIL"].includes(text(r.channel))||r.recorded_by!==r.actor_id)throw Error("PRICE_DECISION_INVALID");
 const d:PriceDecision={event:e,channel:r.channel as PriceDecision["channel"],outcome:r.outcome as PriceDecision["outcome"],ourContact:party(internal,r.our_person_id,null),customerContact:party(s.customer,r.customer_person_id,r.customer_department_id),priceGivenBy:r.giver_person_id?party(r.giver_side==="OUR"?internal:s.customer,r.giver_person_id,null):null,decidedBy:r.decider_person_id?party(s.customer,r.decider_person_id,r.decider_department_id):null,recordedBy:text(r.recorded_by),recordedAt:text(r.recorded_at),sourceNote:text(r.source_note),evidenceId:text(r.evidence_id),customerAuthority:verified?"CONFIRMED":"UNCONFIRMED"};
 validatePriceDecision(d);return d;
}
export function persistedPriceReferences(job:Row,rows:readonly Row[],confirmed:ReadonlySet<string>,asOf:string,canonical:boolean){
 const issues=new Set<string>(),groups=new Map<string,{scope:PriceScope;drafts:PriceEvent[];decisions:PriceDecision[]}>();
 if(!canonical)issues.add("CANONICAL_MODEL_REVIEW");
 for(const r of rows){
  try{
   if(!(r.source_kind==="USER"&&["DRAFT","PHONE_DECLARATION"].includes(text(r.kind))||r.source_kind==="MAIL"&&["CUSTOMER_APPROVAL","PRICE_REJECTED","ASSIGNMENT"].includes(text(r.kind))))throw Error("UNHANDLED_EVENT");
   const scope=persistedScope(job,r),e=event(job,r,scope);
   if(Date.parse(e.occurredAt)>Date.parse(asOf))throw Error("FUTURE_EVENT");
   const key=text(r.scope_key),group=groups.get(key)??{scope,drafts:[],decisions:[]};
   if(e.kind==="DRAFT")group.drafts.push(e);
   else group.decisions.push(decision(e,r,confirmed.has(text(r.id))));
   groups.set(key,group);
  }catch{issues.add("EVENT_EVIDENCE_REVIEW");}
 }
 const entries=[...groups.values()];
 const references=entries.map(g=>{
  const scopedIssues=new Set(issues);
  const s=g.scope;
  if(s.minQty!==s.maxQty||entries.some(h=>h!==g&&sameCommercialScope(h.scope,s)&&h.scope.minQty<=s.maxQty&&h.scope.maxQty>=s.minQty))scopedIssues.add("QUANTITY_BAND_REVIEW");
  const ds=g.drafts.sort((a,b)=>b.round-a.round||Date.parse(b.occurredAt)-Date.parse(a.occurredAt));
  const latest=ds[0]??null;
  const result=currentPriceDecision({caseId:text(job.id),scope:s,quantity:s.minQty,asOf},g.decisions);
  for(const i of result.issues)scopedIssues.add(i);
  const newest=result.latestApproval;
  if(newest&&g.decisions.some(d=>d.outcome==="PRICE_REJECTED"&&Date.parse(d.event.occurredAt)>=Date.parse(newest.at)))scopedIssues.add("LATER_REJECTION_REVIEW");
  if(newest&&g.decisions.some(d=>d.outcome==="ASSIGNED"&&d.event.amount!==newest.amount&&d.customerAuthority==="CONFIRMED"))scopedIssues.add("VERBAL_ASSIGNMENT_PRICE_REVIEW");
  const ref=scopedIssues.size?null:result.agreedReference;
  return {scope:s,latestDraft:latest?{amount:latest.amount,round:latest.round,at:latest.occurredAt}:null,lastApproval:result.latestApproval,lastAssignment:result.latestAssignment,reference:ref,state:scopedIssues.size?"REVIEW":result.state,issues:[...scopedIssues]};
 });
 return {references,issues:[...issues],source:"REVIEWED_PRICE_REFERENCE",asOf};
}
