import test from "node:test";
import assert from "node:assert/strict";
import {currentPriceDecision} from "./pricing-current-decision.ts";
import type {PriceDecision} from "./pricing-decision-evidence.ts";
import type {PriceScope} from "./pricing-domain.ts";
const scope:PriceScope={tenant:"t1",customer:"buyer",model:"m1",variant:"v1",technique:"print",specification:"front",season:"S1",productionYear:2027,unit:"PIECE",currency:"TRY",tax:"EXCLUDED",minQty:100,maxQty:100};
const our={tenant:"t1",company:"seller",person:"seller-1",department:null};
const customer={tenant:"t1",company:"buyer",person:"buyer-1",department:"team-a"};
const query={caseId:"c1",scope,quantity:100,asOf:"2026-12-09T09:00:00Z"};
function event(id:string,day:string,amount:string,kind:PriceDecision["outcome"]="PRICE_APPROVED"):PriceDecision{
 const at=`2026-12-${day}T08:00:00Z`;
 const written=kind==="ASSIGNED"||kind==="PRICE_GIVEN";
 return {event:{scope,caseId:"c1",round:1,kind:kind==="ASSIGNED"?"ASSIGNMENT":kind==="PRICE_GIVEN"?"OFFER_SENT":"PHONE_DECLARATION",amount,sourceAccount:"test",sourceMessage:id,sourceRow:"1",occurredAt:at},channel:written?"MAIL":"PHONE",outcome:kind,ourContact:our,customerContact:customer,priceGivenBy:our,decidedBy:kind==="PRICE_GIVEN"?null:customer,recordedBy:"user1",recordedAt:at,sourceNote:"synthetic",evidenceId:id,customerAuthority:"CONFIRMED"};
}
test("offer does not supersede approval",()=>{let r=currentPriceDecision(query,[event("a","01","80000"),event("b","02","90000","PRICE_GIVEN")]);assert.equal(r.state,"PRICE_APPROVED");assert.equal(r.agreedReference?.amount,"80000");assert.equal(r.latestOffer?.amount,"90000");});
test("written assignment matching verbal price",()=>{let r=currentPriceDecision(query,[event("a","01","80000"),event("b","02","80000","ASSIGNED")]);assert.equal(r.state,"ASSIGNED");assert.equal(r.latestAssignment?.assignedBy,"buyer-1");});
test("later approval different from assignment requires review",()=>{let r=currentPriceDecision(query,[event("a","01","80000","ASSIGNED"),event("b","02","90000")]);assert.equal(r.agreedReference,null);assert.ok(r.issues.includes("APPROVAL_ASSIGNMENT_PRICE_MISMATCH"));});
test("same-time conflicting approvals and disputed price block",()=>{let a=event("a","01","80000");assert.equal(currentPriceDecision(query,[a,event("b","01","90000")]).state,"REVIEW");assert.equal(currentPriceDecision(query,[a,event("c","02","80000","PRICE_REJECTED")]).agreedReference,null);});
test("unconfirmed authority cannot approve; cross-tenant and later records excluded",()=>{let a=event("a","01","80000");let b={...event("b","02","90000"),customerAuthority:"UNCONFIRMED" as const};assert.equal(currentPriceDecision(query,[a,b]).state,"REVIEW");let foreign={...a,event:{...a.event,scope:{...scope,tenant:"other"}}};assert.equal(currentPriceDecision(query,[foreign,event("c","10","90000")]).state,"OPEN");});
test("duplicate exact evidence is harmless, conflicting same key blocks",()=>{let a=event("a","01","80000");assert.equal(currentPriceDecision(query,[a,a]).state,"PRICE_APPROVED");assert.ok(currentPriceDecision(query,[a,event("a","02","90000")]).issues.includes("EVIDENCE_ID_CONFLICT"));});
