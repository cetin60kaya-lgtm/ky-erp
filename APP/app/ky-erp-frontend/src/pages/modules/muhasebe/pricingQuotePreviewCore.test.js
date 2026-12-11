import test from "node:test";
import assert from "node:assert/strict";
import {quoteTsv,quoteCells} from "./pricingQuotePreviewCore.js";
test("copy table has safe literal cells, no internal fields and exact price",()=>{const line={model:"=test",plm:"123",variant:"blue\nred",specification:"front",quantity:100,unit:"PIECE",amount:"85000",currency:"TRY",tax:"EXCLUDED",sourceNote:"hidden"};assert.equal(quoteCells(line)[4],"8,50 TRY");const text=quoteTsv([line]);assert.ok(text.includes("'=test / 123"));assert.ok(text.includes("blue red"));assert.ok(!text.includes("hidden"));});
