// Internal R02 atomic persistence. No public route until R03 directory verification.
import {validatePriceDecision,type PriceDecision} from "./pricing-decision-evidence.ts";
import {readPriceAmount,type PriceScope} from "./pricing-domain.ts";
import {PricingStoreError} from "./pricing-store.ts";
type Value=string|number|null;
type Row=Record<string,unknown>;
type Bound<S>={bind(...values:Value[]):S;first<T=Row>():Promise<T|null>};
type AtomicDb<S extends Bound<S>>={prepare(sql:string):S;batch(statements:S[]):Promise<unknown>};
export type VerbalInput=Pick<PriceDecision,"outcome"|"ourContact"|"customerContact"|"priceGivenBy"|"decidedBy"|"sourceNote">&{
  requestId:string;scope:PriceScope;round:number;amount:string;occurredAt:string;channel:"PHONE"|"FACE_TO_FACE";
};
const clean=(v:unknown):v is string=>typeof v==="string"&&v.trim()===v&&v.length>0&&v.length<=200&&!/[\u0000-\u001f\u007f]/.test(v);
async function hash(value:unknown){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)))),b=>b.toString(16).padStart(2,"0")).join("");}
const party=(p:PriceDecision["decidedBy"])=>p?[p.tenant,p.company,p.person,p.department]:null;
export async function appendVerbalDecision<S extends Bound<S>>(db:AtomicDb<S>,tenant:string,actor:string,caseId:string,input:VerbalInput){
  if(![tenant,actor,caseId,input.requestId].every(clean)||!["PHONE","FACE_TO_FACE"].includes(input.channel)||!input.sourceNote||input.sourceNote.length>4000||!/^[1-9]\d{0,23}$/.test(input.amount))throw new PricingStoreError("PRICING_VERBAL_INVALID");
  const now=new Date().toISOString(),s=input.scope;
  const eventId="pv_"+await hash([tenant,caseId,actor,input.requestId]);
  const evidenceId=eventId+"_evidence";
  const d:PriceDecision={event:{scope:s,caseId,round:input.round,kind:"PHONE_DECLARATION",amount:input.amount,sourceAccount:actor,sourceMessage:input.requestId,sourceRow:"1",occurredAt:input.occurredAt},channel:input.channel,outcome:input.outcome,ourContact:input.ourContact,customerContact:input.customerContact,priceGivenBy:input.priceGivenBy,decidedBy:input.decidedBy,sourceNote:input.sourceNote,evidenceId,recordedBy:actor,recordedAt:now,customerAuthority:"UNCONFIRMED"};
  validatePriceDecision(d);readPriceAmount(d.event.amount);
  const c=await db.prepare("SELECT * FROM pricing_cases WHERE main_company_slug=? AND id=?").bind(tenant,caseId).first();
  if(!c)throw new PricingStoreError("PRICING_CASE_NOT_FOUND");
  if(s.tenant!==tenant||s.customer!==c.customer_id||s.model!==c.model_id||s.variant!==c.variant_key||s.technique!==c.operation_key)throw new PricingStoreError("PRICING_SCOPE_MISMATCH");
  const customer=await db.prepare("SELECT id FROM companies WHERE main_company_slug=? AND id=? AND deleted_at IS NULL").bind(tenant,s.customer).first();
  const model=await db.prepare("SELECT * FROM model_records WHERE main_company_slug=? AND id=?").bind(tenant,s.model).first();
  const links=model?[model.company_id,model.customer_id].filter(v=>typeof v==="string"&&v.trim()):[];
  if(!customer||!model||model.deleted_at||!links.length||links.some(v=>v!==s.customer))throw new PricingStoreError("PRICING_CANONICAL_LINK_UNCONFIRMED");
  const scopeKey=JSON.stringify([s.tenant,s.customer,s.model,s.variant,s.technique,s.specification,s.season,s.productionYear,s.unit,s.currency,s.tax,s.minQty,s.maxQty]);
  const digest=await hash([scopeKey,input.round,input.amount,input.occurredAt,input.channel,input.outcome,party(input.ourContact),party(input.customerContact),party(input.priceGivenBy),party(input.decidedBy),input.sourceNote,actor]);
  const giver=input.priceGivenBy;
  const event=db.prepare("INSERT INTO pricing_events(main_company_slug,id,case_id,kind,round_number,amount_scaled,currency,unit,tax,min_qty,max_qty,scope_key,source_kind,source_account_key,source_id,source_row_key,evidence_digest,actor_id,occurred_at) VALUES(?,?,?,'PHONE_DECLARATION',?,?,?,?,?,?,?,?,'USER',?,?,'1',?,?,?) ON CONFLICT(main_company_slug,case_id,source_kind,source_account_key,source_id,source_row_key,kind) DO NOTHING").bind(tenant,eventId,caseId,input.round,input.amount,s.currency,s.unit,s.tax,s.minQty,s.maxQty,scopeKey,actor,input.requestId,digest,actor,input.occurredAt);
  const evidence=db.prepare("INSERT INTO pricing_decision_evidence(main_company_slug,event_id,evidence_id,channel,outcome,our_person_id,customer_person_id,customer_department_id,giver_side,giver_person_id,decider_person_id,decider_department_id,authority_status,authority_evidence_id,recorded_by,recorded_at,source_note) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,'UNCONFIRMED',NULL,?,?,? FROM pricing_events WHERE main_company_slug=? AND id=? AND evidence_digest=? ON CONFLICT(main_company_slug,event_id) DO NOTHING").bind(tenant,eventId,evidenceId,input.channel,input.outcome,input.ourContact.person,input.customerContact.person,input.customerContact.department,giver?(giver.company===s.customer?"CUSTOMER":"OUR"):null,giver?.person??null,input.decidedBy?.person??null,input.decidedBy?.department??null,actor,now,input.sourceNote,tenant,eventId,digest);
  // D1 batch is atomic. Failed evidence insertion rolls back the price event.
  await db.batch([event,evidence]);
  const stored=await db.prepare("SELECT e.id,e.evidence_digest,d.evidence_id,d.recorded_at,d.authority_status FROM pricing_events e JOIN pricing_decision_evidence d ON d.main_company_slug=e.main_company_slug AND d.event_id=e.id WHERE e.main_company_slug=? AND e.id=?").bind(tenant,eventId).first();
  if(!stored||stored.evidence_digest!==digest||stored.evidence_id!==evidenceId)throw new PricingStoreError("PRICING_SOURCE_CONFLICT");
  return stored;
}
