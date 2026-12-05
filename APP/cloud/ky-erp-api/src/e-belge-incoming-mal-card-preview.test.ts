import { test } from "node:test";
import assert from "node:assert/strict";
import { previewIncomingMalCard } from "./e-belge-incoming-mal-card-preview";
const doc={direction:"INCOMING",document_type:"GELEN_FATURA",record_scope:"OFFICIAL",party_company_id:"supplier",uuid:"ettn",xml_file_asset_id:"xml",status:"REVIEW_REQUIRED",raw_metadata:{ublVerified:true}};
const line={description:"Boya 60 kg",supplier_product_code:"B60",unit_code:"KGM",tax_rate:20,raw_metadata:{productMatchSource:"NONE",routingType:"BOYAHANE",lotRequired:true,packageWeightKg:60}};
const files=[{id:"xml",extension:"XML"}];

test("Doğrulanmış ve bağlanmış gelen XML kalemi salt okunur aday gösterir",()=>{
  assert.deepEqual(previewIncomingMalCard(doc,line,files),{state:"REVIEW_ONLY",name:"Boya 60 kg",buyerCode:"",supplierCode:"B60",unit:"KGM",vatPct:20,routing:"BOYAHANE",lotRequired:true,packageWeightKg:60,packageReviewRequired:false});
});
test("PDF, ayrık XML ve doğrulanmamış XML aday üretmez",()=>{
  assert.equal(previewIncomingMalCard(doc,line,[{id:"xml",extension:"PDF"}]),null);
  assert.equal(previewIncomingMalCard(doc,line,[{id:"other",extension:"XML"}]),null);
  assert.equal(previewIncomingMalCard({...doc,raw_metadata:{}},line,files),null);
});
test("Kilitli, muhasebeleşmiş, taslak, iade ve giden kapsamı reddedilir",()=>{
  for(const patch of [{status:"FINALIZING"},{posted_at:"now"},{record_scope:"INTERNAL"},{document_type:"GELEN_IADE_FATURA"},{direction:"OUTGOING"}]){
    assert.equal(previewIncomingMalCard({...doc,...patch},line,files),null);
  }
});
test("Mevcut kart veya kimlik/ambalaj çakışması yeni aday üretmez",()=>{
  assert.equal(previewIncomingMalCard(doc,{...line,product_id:"p01"},files),null);
  for(const src of ["AMBIGUOUS","PACKAGE_CONFLICT","PRODUCT_CANDIDATE_OVERFLOW","EXACT_CODE"]){
    assert.equal(previewIncomingMalCard(doc,{...line,raw_metadata:{...line.raw_metadata,productMatchSource:src}},files),null);
  }
});
test("Eksik kod, bilinmeyen birim, boş KDV ve gider yönlendirme değerleri uydurulmaz",()=>{
  for(const patch of [{supplier_product_code:""},{unit_code:"BOX"},{tax_rate:null},{raw_metadata:{...line.raw_metadata,routingType:"EXPENSE"}}]){
    assert.equal(previewIncomingMalCard(doc,{...line,...patch},files),null);
  }
  assert.equal(previewIncomingMalCard(doc,{...line,tax_rate:0},files)?.vatPct,0);
});