import test from "node:test";
import assert from "node:assert/strict";
import {priceDecisionStatus,validatePriceDecision,type PriceDecision,type Party} from "./pricing-decision-evidence.ts";
const our:Party={tenant:"t1",company:"seller",person:"seller-1",department:null};
const customer:Party={tenant:"t1",company:"buyer",person:"buyer-1",department:"team-a"};
const approver:Party={...customer,person:"buyer-2"};
const d:PriceDecision={event:{scope:{tenant:"t1",customer:"buyer",model:"m1",variant:"v1",technique:"print",specification:"front",season:"S1",productionYear:2027,unit:"PIECE",currency:"TRY",tax:"EXCLUDED",minQty:100,maxQty:100},caseId:"case1",round:1,kind:"PHONE_DECLARATION",amount:"80000",sourceAccount:"manual",sourceMessage:"call1",sourceRow:"1",occurredAt:"2026-12-01T10:00:00Z"},channel:"PHONE",outcome:"PRICE_APPROVED",ourContact:our,customerContact:customer,priceGivenBy:our,decidedBy:approver,recordedBy:"erp-user-2",recordedAt:"2026-12-01T10:01:00Z",sourceNote:"synthetic verbal confirmation",evidenceId:"record1",customerAuthority:"CONFIRMED"};
test("telephone approval without assignment preserves all people",()=>{const s=priceDecisionStatus(d);assert.equal(s.priceApproved,true);assert.equal(s.assigned,false);assert.equal(s.approvalSource,"VERBAL");assert.equal(s.priceGivenBy,"seller-1");assert.equal(s.customerContact,"buyer-1");assert.equal(s.priceApprovedBy,"buyer-2");assert.equal(s.recordedBy,"erp-user-2");});
test("unknown authority is review only",()=>{const s=priceDecisionStatus({...d,customerAuthority:"UNCONFIRMED"});assert.equal(s.priceApproved,false);assert.equal(s.authorityReview,true);});
test("mail assignment with explicit price can establish approval; no unknown price giver invented",()=>{const s=priceDecisionStatus({...d,channel:"MAIL",outcome:"ASSIGNED",event:{...d.event,kind:"ASSIGNMENT"},priceGivenBy:null});assert.equal(s.assigned,true);assert.equal(s.priceApproved,true);assert.equal(s.assignedBy,"buyer-2");assert.equal(s.priceGivenBy,null);});
test("verbal assignment is not written assignment",()=>{const s=priceDecisionStatus({...d,outcome:"ASSIGNED"});assert.equal(s.verbalAssignmentReported,true);assert.equal(s.assigned,false);});
test("price given by customer is not approval",()=>{const s=priceDecisionStatus({...d,outcome:"PRICE_GIVEN",decidedBy:null,priceGivenBy:customer});assert.equal(s.priceGivenBy,"buyer-1");assert.equal(s.priceApproved,false);assert.equal(s.priceApprovedBy,null);});
test("wrong company, tenant, missing approver and wrong channel fail closed",()=>{for(const bad of [{...d,decidedBy:null},{...d,decidedBy:{...approver,tenant:"t2"}},{...d,customerContact:{...customer,company:"other"}},{...d,channel:"MAIL" as const},{...d,recordedAt:"2026-11-01T10:00:00Z"}])assert.throws(()=>validatePriceDecision(bad));});
test("incoming customer price is not a sent offer; explicit rejection is separate",()=>{
 const incoming:PriceDecision={...d,channel:"MAIL",outcome:"PRICE_GIVEN",priceGivenBy:customer,decidedBy:null,event:{...d.event,kind:"TARGET"}};
 assert.equal(priceDecisionStatus(incoming).priceApproved,false);
 assert.throws(()=>validatePriceDecision({...incoming,event:{...incoming.event,kind:"OFFER_SENT"}}));
 assert.equal(priceDecisionStatus({...d,channel:"MAIL",outcome:"PRICE_REJECTED",event:{...d.event,kind:"PRICE_REJECTED"}}).priceApproved,false);
});
