import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {readSingleElectricityLateFee as prove} from "./e-belge-electricity-fee-proof.ts";
const n=(name:string,s:string)=>`<cbc:${name}>${s}</cbc:${name}>`;
const a=(name:string,s:string)=>`<cac:${name}>${s}</cac:${name}>`;
const m=(name:string,s:string)=>`<cbc:${name} currencyID="TRY">${s}</cbc:${name}>`;
const tax=a("TaxTotal",m("TaxAmount","2.02")+a("TaxSubtotal",m("TaxableAmount","10.10")+m("TaxAmount","2.02")+a("TaxCategory",a("TaxScheme",n("TaxTypeCode","0015")))));
const legal=a("LegalMonetaryTotal",m("LineExtensionAmount","10.10")+m("TaxExclusiveAmount","10.10")+m("TaxInclusiveAmount","12.12")+m("PayableAmount","12.12"));
const line=a("InvoiceLine",n("ID","1")+'<cbc:InvoicedQuantity unitCode="C62">0</cbc:InvoicedQuantity>'+m("LineExtensionAmount","10.10")+a("Item",n("Name","Gecikme Bedeli"))+a("Price",m("PriceAmount","0")));
function xml(t=tax,l=legal,s=line){return '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2">'+n("InvoiceTypeCode","SATIS")+n("DocumentCurrencyCode","TRY")+t+l+s+"</Invoice>";}
test("one true zero-quantity fee uses authoritative header VAT without synthesizing line VAT",()=>{
 assert.deepEqual(prove(xml()),{netCents:1010,vatCents:202,totalCents:1212,source:"UBL_HEADER_SINGLE_ELECTRICITY_LATE_FEE",roundingConflict:false});
 assert.equal(prove(xml(tax,legal.replace("</cac:LegalMonetaryTotal>",m("PayableRoundingAmount","0")+"</cac:LegalMonetaryTotal>")))?.roundingConflict,false);
 assert.equal(line.includes("TaxAmount"),false);
});
test("payable echoed as rounding remains an explicit conflict, not waived",()=>{
 for(const value of ["12.12","0.01"]){
   const changed=legal.replace("</cac:LegalMonetaryTotal>",m("PayableRoundingAmount",value)+"</cac:LegalMonetaryTotal>");
   assert.equal(prove(xml(tax,changed))?.roundingConflict,true);
 }
});
test("ordinary goods, duplicate line, wrong currency, price, quantity, missing nodes and explicit zero VAT are ineligible",()=>{
 for(const input of [xml(tax,legal,line+line),xml(tax,legal,line.replace("Gecikme Bedeli","Elektrik Tuketimi")),
  xml(tax,legal,line.replace('unitCode="C62">0','unitCode="C62">1')),xml(tax,legal,line.replace('unitCode="C62"','unitCode="NIU"')),
  xml(tax,legal,line.replace(m("PriceAmount","0"),m("PriceAmount","0.01"))),xml(tax,legal,line.replace(m("PriceAmount","0"),"")),
  xml(tax,legal,line.replace("</cac:InvoiceLine>",a("TaxTotal",m("TaxAmount","0"))+"</cac:InvoiceLine>")),
  xml(tax.replace('currencyID="TRY"','currencyID="USD"')),xml(tax.replace("0015","9015")),xml(tax+tax),
  xml(tax.replace("2.02","2.01")),xml(tax,legal.replace("12.12","12.13")),
  xml(tax,legal.replace("</cac:LegalMonetaryTotal>",m("PrepaidAmount","0.01")+"</cac:LegalMonetaryTotal>")),
  xml().replace("<cbc:InvoiceTypeCode>SATIS","<cbc:InvoiceTypeCode>IADE"),"<!DOCTYPE Invoice>"+xml()]){
  assert.equal(prove(input),null,input);
 }
});
test("standard source and posting safety controls remain mandatory",()=>{
 const s=readFileSync(new URL("./e-belge-center-cloud.ts",import.meta.url),"utf8");
 for(const proof of ["validateOfficeArchiveXml(bytes,{source:\"INVOICE_IN\",ettn:ettn.toLowerCase()}","await officePairSha(bytes)!==sha","parsed.supplierTaxNo!==partyTax",
  "raw.routingType!==\"EXPENSE\"","raw.lotPolicy!==\"NONE\"","ELECTRICITY_FEE_ROUNDING_CONFLICT","ELECTRICITY_FEE_SOURCE_CHANGED",
  'officePdfReviewCode==="INTAKE_PDF_MISSING"','NOT IN (\'POSTED\',\'APPROVED\',\'FINALIZING\',\'FINALIZE_RETRY\')',
  "await claimEBelgeFinalization", "INTAKE_PDF_REVIEW_REQUIRED"]) assert.ok(s.includes(proof),proof);
});
