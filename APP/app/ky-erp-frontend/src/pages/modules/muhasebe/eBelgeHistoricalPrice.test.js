import test from "node:test";
import assert from "node:assert/strict";
import {historicalPricePatch,catalogUnit} from "./eBelgeHistoricalPrice.js";
const item={currency:"TRY",issueDate:"2026-11-27",unit:"ADET",unitPrice:12.5,taxRate:20,quantity:1000,lineTotal:12500};
const ctx={currency:"TRY",issueDate:"2026-11-29",line:{unit:"C62",quantity:"7",discountRate:"5"}};
test("explicit history transfer returns only price and tax",()=>{assert.deepEqual(historicalPricePatch(item,ctx),{price:"12.5",vatRate:"20"});assert.equal(catalogUnit("AD"),"C62")});
test("reject mismatched currency, future date, missing tax, invalid price, free and dispatch lines",()=>{for(const patch of [{currency:"USD"},{issueDate:"2026-11-30"},{taxRate:null},{taxRate:101},{unitPrice:0},{unitPrice:-5},{unit:"KGM"}])assert.equal(historicalPricePatch({...item,...patch},ctx),null);assert.equal(historicalPricePatch(item,{...ctx,line:{...ctx.line,freeKind:"SAMPLE"}}),null);assert.equal(historicalPricePatch(item,{...ctx,invoice:false}),null)});
test("selecting another history item may adopt its unit, not its quantity",()=>{assert.deepEqual(historicalPricePatch({...item,unit:"KG"},ctx,false),{price:"12.5",vatRate:"20"});assert.deepEqual(historicalPricePatch({...item,taxRate:0},ctx),{price:"12.5",vatRate:"0"})});

test("source history transfers only the explicitly selected price, never tax or provenance",async()=>{
 const {sourceReferencePrice}=await import("./eBelgeHistoricalPrice.js");
 const item={origin:"HISTORY",id:"HISTORY:old",documentNo:"QA-01",issueDate:"2026-12-01",currency:"TRY",unit:"ADET",unitPrice:"14.25",taxRate:"20"};
 const context={currency:"TRY",issueDate:"2026-12-10",invoice:true,line:{sourceLineId:"l",sourceDocumentId:"d",unit:"C62",quantity:"50",vatRate:"10",price:"0"}};
 assert.deepEqual(sourceReferencePrice(item,context),{price:"14.25"});
 for(const patch of [{currency:"USD"},{unit:"KG"},{issueDate:"2026-12-11"},{unitPrice:"0"},{origin:"MODEL"},{documentNo:""}])assert.equal(sourceReferencePrice({...item,...patch},context),null);
 assert.equal(sourceReferencePrice(item,{...context,line:{...context.line,sourceLineId:""}}),null);
 assert.equal(sourceReferencePrice(item,{...context,line:{...context.line,freeKind:"SAMPLE"}}),null);
});
