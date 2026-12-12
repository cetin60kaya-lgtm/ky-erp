// Price authority and human communication evidence. Pure domain; not a mail or invoice action.
import {validateEvent, type PriceEvent} from "./pricing-domain.ts";
export type Party = {tenant:string; company:string; person:string; department:string|null};
export type PriceDecision = {
  event:PriceEvent;
  channel:"MAIL"|"PHONE"|"FACE_TO_FACE";
  outcome:"PRICE_GIVEN"|"PRICE_APPROVED"|"PRICE_REJECTED"|"ASSIGNED"|"DISCUSSION";
  // These are distinct: person negotiating for us, customer contact, actual decision maker.
  ourContact:Party;
  customerContact:Party;
  priceGivenBy:Party|null;
  decidedBy:Party|null;
  // Recorder is the authenticated internal user; not automatically the negotiator.
  recordedBy:string;
  recordedAt:string;
  sourceNote:string;
  evidenceId:string;
  // Resolved against firm/contact scope by the eventual authenticated API.
  customerAuthority:"CONFIRMED"|"UNCONFIRMED";
};
const nonempty=(s:unknown)=>typeof s==="string"&&s.trim().length>0;
const validDate=(s:string)=>/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(s)&&Number.isFinite(Date.parse(s));
function validParty(p:Party,tenant:string){return p.tenant===tenant&&nonempty(p.company)&&nonempty(p.person)&&(p.department===null||nonempty(p.department));}
export function validatePriceDecision(d:PriceDecision):void{
  validateEvent(d.event);
  const s=d.event.scope;
  if(!validParty(d.ourContact,s.tenant)||!validParty(d.customerContact,s.tenant)||d.customerContact.company!==s.customer||d.ourContact.company===s.customer
    ||!nonempty(d.recordedBy)||!validDate(d.recordedAt)||Date.parse(d.recordedAt)<Date.parse(d.event.occurredAt)
    ||!nonempty(d.sourceNote)||!nonempty(d.evidenceId)||!["MAIL","PHONE","FACE_TO_FACE"].includes(d.channel)
    ||!["PRICE_GIVEN","PRICE_APPROVED","PRICE_REJECTED","ASSIGNED","DISCUSSION"].includes(d.outcome)
    ||!["CONFIRMED","UNCONFIRMED"].includes(d.customerAuthority))throw new Error("PRICE_DECISION_EVIDENCE_INCOMPLETE");
  if(d.priceGivenBy&&(!validParty(d.priceGivenBy,s.tenant)||![d.ourContact.company,s.customer].includes(d.priceGivenBy.company)))throw new Error("PRICE_GIVER_SCOPE_MISMATCH");
  if(d.outcome==="PRICE_GIVEN"&&!d.priceGivenBy)throw new Error("PRICE_GIVER_MISSING");
  if(d.decidedBy&&(!validParty(d.decidedBy,s.tenant)||d.decidedBy.company!==s.customer))throw new Error("PRICE_DECIDER_SCOPE_MISMATCH");
  if(["PRICE_APPROVED","ASSIGNED","PRICE_REJECTED"].includes(d.outcome)&&!d.decidedBy)throw new Error("PRICE_DECIDER_MISSING");
  if(d.channel!=="MAIL"&&d.event.kind!=="PHONE_DECLARATION")throw new Error("VERBAL_EVIDENCE_KIND_MISMATCH");
  if(d.channel==="MAIL"){
    const expected=d.outcome==="PRICE_APPROVED"?"CUSTOMER_APPROVAL":d.outcome==="ASSIGNED"?"ASSIGNMENT":d.outcome==="PRICE_REJECTED"?"PRICE_REJECTED":d.outcome==="PRICE_GIVEN"&&d.priceGivenBy?.company===d.ourContact.company?"OFFER_SENT":null;
    if(d.outcome==="PRICE_GIVEN"&&d.priceGivenBy?.company===s.customer&&!["TARGET","CUSTOMER_REPORTED"].includes(d.event.kind))throw new Error("CUSTOMER_PRICE_KIND_MISMATCH");
    if(expected&&d.event.kind!==expected)throw new Error("MAIL_EVIDENCE_KIND_MISMATCH");
    if(d.event.kind==="PHONE_DECLARATION")throw new Error("MAIL_EVIDENCE_KIND_MISMATCH");
  }
}
export function priceDecisionStatus(d:PriceDecision){
  validatePriceDecision(d);
  const verbal=d.channel!=="MAIL";
  const confirmed=d.customerAuthority==="CONFIRMED";
  const approved=d.outcome==="PRICE_APPROVED"||d.outcome==="ASSIGNED";
  return {
    priceApproved:approved&&confirmed,
    // Verbal assignment is a declaration, not a verified written assignment.
    assigned:d.outcome==="ASSIGNED"&&confirmed&&!verbal,
    verbalAssignmentReported:d.outcome==="ASSIGNED"&&verbal,
    authorityReview:!confirmed&&["PRICE_APPROVED","ASSIGNED","PRICE_REJECTED"].includes(d.outcome),
    approvalSource:approved?(verbal?"VERBAL":"WRITTEN"):null,
    approvalBasis:approved?(d.outcome==="ASSIGNED"?"ASSIGNMENT_PRICE":"EXPLICIT_APPROVAL"):null,
    priceGivenBy:d.priceGivenBy?.person??null,
    customerContact:d.customerContact.person,
    priceApprovedBy:approved?d.decidedBy?.person??null:null,
    assignedBy:d.outcome==="ASSIGNED"?d.decidedBy?.person??null:null,
    recordedBy:d.recordedBy
  };
}
