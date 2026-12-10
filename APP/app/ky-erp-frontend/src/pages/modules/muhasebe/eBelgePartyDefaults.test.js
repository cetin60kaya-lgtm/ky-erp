import test from "node:test";
import assert from "node:assert/strict";
import {applyPartyDocumentDefaults,partyDefaultsMatch} from "./eBelgePartyDefaults.js";
const defaults={scenario:"TEMELFATURA",vatRate:"10",currency:"TRY",invoiceNote:"Invoice",dispatchNote:"Dispatch",transportMode:"OWN",carrier:"Transport",driver:"Driver",plate:"TEST",carrierTaxNo:"",deliveryAddress:"Address"};
const draft={scenario:"TICARIFATURA",currency:"TRY",note:"",lines:[{vatRate:"20"},{vatRate:"0",freeKind:"SAMPLE"}],dispatchDate:"2026-12-09",dispatchTime:"16:30"};
test("default application preserves source, quantity, free items, archive scenario and actual time",()=>{
 const invoice=applyPartyDocumentDefaults(draft,defaults,true);
 assert.equal(invoice.scenario,"TEMELFATURA");assert.equal(invoice.lines[0].vatRate,"10");assert.equal(invoice.lines[1].vatRate,"0");
 assert.equal(applyPartyDocumentDefaults({...draft,scenario:"EARSIVFATURA"},defaults,true,true).scenario,"EARSIVFATURA");
 const dispatch=applyPartyDocumentDefaults(draft,defaults,false);assert.equal(dispatch.driver,"Driver");assert.equal(dispatch.plate,"TEST");assert.equal(dispatch.dispatchDate,draft.dispatchDate);assert.equal(dispatch.dispatchTime,draft.dispatchTime);
});
test("late profile response does not overwrite explicit edits or historical VAT",()=>{
 const edited={...draft,scenario:"TEMELFATURA",note:"manual",lines:[{vatRate:"8"},{catalogId:"HISTORY:x",vatRate:"20"}]};
 const result=applyPartyDocumentDefaults(edited,defaults,true,false,draft);assert.equal(result.note,"manual");assert.equal(result.lines[0].vatRate,"8");assert.equal(result.lines[1].vatRate,"20");assert.equal(partyDefaultsMatch(defaults,{...defaults,vatRate:"10.00"}),true);
});


test("late or explicit profile application cannot reinterpret entered prices in another currency",()=>{
 const foreign={...defaults,currency:"USD"};
 for(const price of ["100","0.01","12,","1.2345","invalid"]){
  const edited={...draft,lines:[{price,vatRate:"20",catalogId:"HISTORY:x"}]};
  for(const baseline of [draft,null]){
   const result=applyPartyDocumentDefaults(edited,foreign,true,false,baseline);
   assert.equal(result.currency,"TRY");assert.equal(result.lines[0].price,price);
  }
 }
 for(const price of ["0","0.00","0,0000",""]){
  const empty={...draft,lines:[{price,vatRate:"20"}]};
  assert.equal(applyPartyDocumentDefaults(empty,foreign,true,false,draft).currency,"USD");
 }
 const entered={...draft,currency:"EUR",lines:[{price:"100",vatRate:"20"}]};
 assert.equal(applyPartyDocumentDefaults(entered,foreign,true).currency,"EUR");
});
