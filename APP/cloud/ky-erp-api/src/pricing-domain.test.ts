import test from "node:test";
import assert from "node:assert/strict";
import { parseTurkishPrice, readPriceAmount, validScope, priceEventKey, comparableAt, latestPrice, priceDifference, calculateCostQuote, type PriceScope, type PriceEvent } from "./pricing-domain.ts";

// Synthetic identifiers and amounts only. No real messages or customer data.
const scope: PriceScope={tenant:"tenant-a",customer:"customer-1",model:"sample-001",variant:"blue",technique:"screen",specification:"front-only-v1",season:"S1",productionYear:2027,unit:"PIECE",currency:"TRY",tax:"EXCLUDED",minQty:1000,maxQty:3000};
const event=(overrides:Partial<PriceEvent>={}):PriceEvent=>({scope,caseId:"case-a",round:1,kind:"OFFER_SENT",amount:"123000",sourceAccount:"account-a",sourceMessage:"message-a",sourceRow:"row-1",occurredAt:"2026-01-01T10:00:00Z",...overrides});
test("exact money and explicit locale; missing is not zero",()=>{
  assert.equal(parseTurkishPrice("12,30"),"123000");
  assert.equal(parseTurkishPrice("1.234,5678"),"12345678");
  assert.equal(parseTurkishPrice("0"),"0");
  for(const x of ["","8.5","1.000","8 TL","1,23456","-2","1.234,56,7"]) assert.throws(()=>parseTurkishPrice(x));
  assert.throws(()=>readPriceAmount(""));
  assert.throws(()=>readPriceAmount("1.25"));
});
test("no cross-tenant, unit, variant, year, technique or condition comparisons",()=>{
  assert.equal(comparableAt(scope,scope,2000),true);
  for(const changed of [{tenant:"tenant-b"},{customer:"customer-2"},{model:"sample-002"},{variant:"red"},{unit:"SET" as const},{currency:"USD"},{tax:"INCLUDED" as const},{productionYear:2028},{specification:"front-and-neck"},{technique:"transfer"},{season:"S2"},{minQty:2500}]) {
    assert.equal(comparableAt(scope,{...scope,...changed},2000),false);
  }
  assert.equal(comparableAt(scope,scope,0),false);
  assert.equal(validScope({...scope,variant:""}),false);
  assert.equal(validScope({...scope,minQty:4000}),false);
});
test("target, sent offer, approval, assignment and invoice remain independent",()=>{
  const first=event();
  const second=event({round:2,amount:"120000",sourceMessage:"message-b"});
  const target=event({round:3,kind:"TARGET",amount:"110000"});
  const approval=event({round:3,kind:"CUSTOMER_APPROVAL",amount:"115000"});
  const assignment=event({round:3,kind:"ASSIGNMENT",amount:"114000"});
  const invoice=event({round:3,kind:"INVOICED",amount:"113000"});
  const events=[first,second,target,approval,assignment,invoice];
  assert.equal(latestPrice(events,"case-a",scope,2000,"OFFER_SENT"),second);
  assert.equal(latestPrice(events,"case-a",scope,2000,"ASSIGNMENT"),assignment);
  assert.equal(latestPrice(events,"case-a",scope,2000,"PHONE_DECLARATION"),null);
  assert.equal(latestPrice(events,"different-case",scope,2000,"OFFER_SENT"),null);
  assert.equal(latestPrice(events,"case-a",{...scope,tenant:"tenant-b"},2000,"OFFER_SENT"),null);
});
test("conflicting simultaneous evidence must stop, not silently overwrite",()=>{
  assert.throws(()=>latestPrice([event(),event({amount:"124000",sourceMessage:"message-b"})],"case-a",scope,2000,"OFFER_SENT"),/PRICE_EVIDENCE_CONFLICT/);
});
test("idempotency is source row, account, tenant, model, round and kind scoped",()=>{
  const base=event();
  assert.equal(priceEventKey(base),priceEventKey({...base}));
  for(const changed of [{sourceRow:"row-2"},{sourceAccount:"account-b"},{scope:{...scope,tenant:"tenant-b"}},{scope:{...scope,variant:"red"}},{round:2},{kind:"TARGET" as const}]) assert.notEqual(priceEventKey(base),priceEventKey({...base,...changed}));
  assert.throws(()=>priceEventKey(event({sourceMessage:""})),/PRICE_EVIDENCE_INCOMPLETE/);
});
test("price difference preserves exact sign and amount; set cannot become piece",()=>{
  assert.deepEqual(priceDifference(event({kind:"ASSIGNMENT"}),event({kind:"INVOICED",amount:"120000"}),2000),{unitDelta:"-3000",totalDelta:"-6000000"});
  assert.throws(()=>priceDifference(event(),event({scope:{...scope,unit:"SET"}}),2000),/PRICE_NOT_COMPARABLE/);
  assert.throws(()=>priceDifference(event(),event({caseId:"case-b"}),2000),/PRICE_NOT_COMPARABLE/);
});
test("cost quote applies gross margin, not markup, and rounds upward",()=>{
  assert.deepEqual(calculateCostQuote({quantity:3000,setup:"18000000",variablePerUnit:"54000",marginBasisPoints:2500}),{costPerUnit:"60000",quotePerUnit:"80000",totalQuote:"240000000"});
  assert.deepEqual(calculateCostQuote({quantity:3,setup:"1",variablePerUnit:"0",marginBasisPoints:0}),{costPerUnit:"1",quotePerUnit:"1",totalQuote:"3"});
  assert.throws(()=>calculateCostQuote({quantity:0,setup:"0",variablePerUnit:"1",marginBasisPoints:0}));
  assert.throws(()=>calculateCostQuote({quantity:1,setup:"0",variablePerUnit:"1",marginBasisPoints:10000}));
});
