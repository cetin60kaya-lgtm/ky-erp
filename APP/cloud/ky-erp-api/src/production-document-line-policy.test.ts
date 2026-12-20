import test from "node:test";
import assert from "node:assert/strict";
import { productionDocumentLineDecision as decide, productionDocumentReadMode, isProductionFoodServiceExpenseLine, summarizeProductionDocumentReview, isProductionBoyahaneIntakeReview } from "./production-document-line-policy.ts";
const line={documentKind:"RECEIVED",status:"APPROVED",recordScope:"OFFICIAL",lineId:"line-1",modelId:"model-1",companyId:"customer-1",modelCompanyId:"customer-1",quantity:100,unit:"ADET"};
test("exact model/customer line accepted; quantities remain separate by direction",()=>{
 assert.deepEqual(decide(line),{ok:true,quantity:100});
 assert.deepEqual(decide({...line,documentKind:"SHIPPED",quantity:60}),{ok:true,quantity:60});
 assert.deepEqual(decide({...line,documentKind:"INVOICED",quantity:50}),{ok:true,quantity:50});
});
test("ambiguous, header-only, unknown company or wrong unit never enter totals",()=>{
 for(const [patch,reason] of [
  [{conflict:true},"MODEL_LINK_CONFLICT"],[{lineId:""},"MODEL_LINE_UNMATCHED"],
  [{modelId:""},"MODEL_LINE_UNMATCHED"],[{modelCompanyId:""},"COMPANY_UNVERIFIED"],
  [{companyId:"customer-2"},"COMPANY_CONFLICT"],[{unit:"KG"},"UNIT_REVIEW"],
  [{quantity:null},"QUANTITY_REVIEW"],[{quantity:1.5},"QUANTITY_REVIEW"],
  [{status:"CANCELLED",ublVerified:true},"DOCUMENT_STATE_REVIEW"],
  [{invoiceType:"IADE"},"DOCUMENT_STATE_REVIEW"],[{status:"DRAFT",ublVerified:true},"DOCUMENT_STATE_REVIEW"],
  [{status:"INGESTED"},"DOCUMENT_UNVERIFIED"],
 ] as const) assert.deepEqual(decide({...line,...patch}),{ok:false,reason});
});

test("unresolved documents retain existing calculation without combining quantities",()=>{
 assert.equal(productionDocumentReadMode(126),"LEGACY_TRANSITION");
 assert.equal(productionDocumentReadMode(1),"LEGACY_TRANSITION");
 assert.equal(productionDocumentReadMode(NaN),"LEGACY_TRANSITION");
 assert.equal(productionDocumentReadMode(0),"CANONICAL_ACCOUNTING_LINES");
 assert.deepEqual(decide({...line,duplicateOfId:"original"}),{ok:false,reason:"DOCUMENT_DUPLICATE_REVIEW"});
});

test("only verified Can Yemek food-service receipts bypass production; no model quantity is assigned",()=>{
 const expense={...line,kind:"RECEIVED",direction:"INCOMING",documentType:"GELEN_IRSALIYE",ublVerified:true,
   modelId:"",supplierRole:"SUPPLIER",expenseCategory:"Yemek",supplierIdentity:"CAN YEMEK HİZMETLERİ SAN. TİC. LTD. ŞTİ."};
 for(const description of ["YEMEK","YOĞURT","  yogurt  "])assert.equal(isProductionFoodServiceExpenseLine({...expense,description}),true);
 for(const patch of [{description:"YEMEK TEST NUMUNESİ"},{description:"TEST NUMUNESİ"},{description:"YOĞURT BASKI"},{supplierIdentity:"BAŞKA YEMEK"},{supplierRole:"CUSTOMER"},{expenseCategory:""},{documentType:"GIDEN_IRSALIYE"},{direction:"OUTGOING"},{ublVerified:false},{recordScope:"TEST"},{status:"DUPLICATE"},{duplicateOfId:"prior"},{status:"IPTAL"},{conflict:true},{modelId:"real-model"},{lineId:""}]){
   assert.equal(isProductionFoodServiceExpenseLine({...expense,description:"YEMEK",...patch}),false,JSON.stringify(patch));
 }
 assert.deepEqual(decide(expense),{ok:false,reason:"MODEL_LINE_UNMATCHED"});
});

test("all outstanding reasons count even though only twelve examples per reason are shown",()=>{
 const xs=Array.from({length:484},(_,i)=>({reason:i<19?"UNIT_REVIEW":"MODEL_LINE_UNMATCHED",unit:i<19?"NIU":"C62",lineId:String(i)}));
 const groups=summarizeProductionDocumentReview(xs);
 assert.deepEqual(groups.map(g=>[g.reason,g.count,g.samples.length]),[["MODEL_LINE_UNMATCHED",465,12],["UNIT_REVIEW",19,12]]);
 assert.equal(groups[1].samples[0].unit,"NIU");
 assert.equal(groups.reduce((sum,g)=>sum+g.count,0),xs.length);
});

test("only verified supplier Boyahane receipts get the open product/LOT route and still block canonical switch",()=>{
 const good={reviewReason:"MODEL_LINE_UNMATCHED",lineId:"physical-line",companyId:"supplier",kind:"RECEIVED",
  direction:"INCOMING",documentType:"GELEN_IRSALIYE",recordScope:"OFFICIAL",status:"REVIEW_REQUIRED",supplierRole:"SUPPLIER",
  ublVerified:true,partyTaxNo:"1234567890",supplierTaxNo:"1234567890",routingType:"BOYAHANE",chemical:true,lotRequired:true,lotPolicy:"REQUIRED"};
 assert.equal(isProductionBoyahaneIntakeReview(good),true);
 for(const patch of [{supplierRole:"CUSTOMER"},{supplierTaxNo:"different"},{partyTaxNo:""},{companyId:""},{lineId:""},{recordScope:"DRAFT"},{ublVerified:false},{routingType:"STOCK"},{chemical:false,lotRequired:false,lotPolicy:"OPTIONAL"},{conflict:true},{modelId:"linked-model"},{status:"CANCELLED"},{duplicateOfId:"duplicate"},{kind:"INVOICED"},{reviewReason:"UNIT_REVIEW"}]){
  assert.equal(isProductionBoyahaneIntakeReview({...good,...patch}),false);
 }
 const total=[{reason:"BOYAHANE_INTAKE_REVIEW",documentId:"same-source",lineId:good.lineId},
              {reason:"MODEL_LINE_UNMATCHED",documentId:"actual-model",lineId:"another"}];
 assert.equal(summarizeProductionDocumentReview(total).reduce((n,g)=>n+g.count,0),2);
 assert.equal(productionDocumentReadMode(total.length),"LEGACY_TRANSITION");
});
