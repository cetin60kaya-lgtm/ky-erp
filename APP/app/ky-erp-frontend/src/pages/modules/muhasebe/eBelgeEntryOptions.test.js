import test from "node:test";
import assert from "node:assert/strict";
import {OPERATOR_READ_TIMEOUT_MS,VAT_RATES,vatOptions,vatLabel,carrierVknInput,carrierVknError,SPECIAL_INVOICE_SCENARIOS,SPECIAL_INVOICE_TYPES} from "./eBelgeEntryOptions.js";
test("carrier input accepts only ten digits without weakening the carrier contract",()=>{
 assert.equal(carrierVknInput("01a234567890123"),"0123456789");
 assert.equal(carrierVknError("0123456789"),"");
 assert.equal(carrierVknError(""),"");
 assert.ok(carrierVknError("123"));assert.ok(carrierVknError("12345678901"));assert.ok(carrierVknError("ABCDEFGHIJ"));
});
test("VAT dropdown includes common and historical rates and preserves an existing exceptional value",()=>{
 assert.deepEqual(VAT_RATES,["0","1","8","10","18","20"]);
 assert.equal(vatOptions("20.00").value,"20");assert.equal(vatOptions("7.5").options.at(-1),"7.5");
 assert.equal(vatOptions("").value,"");assert.match(vatLabel("18"),/eski/);
 assert.equal(OPERATOR_READ_TIMEOUT_MS,12000);
 assert.ok(SPECIAL_INVOICE_SCENARIOS.some(([v])=>v==="IHRACAT"));assert.ok(SPECIAL_INVOICE_TYPES.some(([v])=>v==="TEVKIFAT"));
});

test("date shortcuts use calendar days and full-source transfer requires all available lines",async()=>{
 const {dateOffset,fullInvoiceSource,preparationFieldsReady}=await import("./eBelgeEntryOptions.js");
 assert.equal(dateOffset("2026-12-10",30),"2027-01-09");assert.equal(dateOffset("2026-02-30",7),"");
 const item={documentId:"d",lineId:"l",sourceState:"OPEN",quantity:5,internalRemaining:5,description:"test",unit:"C62"};
 assert.equal(fullInvoiceSource([item],"d"),true);assert.equal(fullInvoiceSource([{...item,internalRemaining:4}],"d"),false);assert.equal(fullInvoiceSource([item,item],"d"),false);assert.equal(fullInvoiceSource([{...item,sourceState:"INVOICE_DRAFT_RESERVED"}],"d"),false);
 const p={confirmedAddress:true,address:{street:"Test",buildingNumber:"1",district:"Test",city:"Test",postalCode:"34000"}};
 assert.equal(preparationFieldsReady(p,"1234567890"),true);assert.equal(preparationFieldsReady(p,"12345678901"),false);assert.equal(preparationFieldsReady({...p,firstName:"Test",familyName:"Test"},"12345678901"),true);
});
