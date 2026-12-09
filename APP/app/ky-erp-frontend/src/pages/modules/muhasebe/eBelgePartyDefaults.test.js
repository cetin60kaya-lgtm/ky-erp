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
