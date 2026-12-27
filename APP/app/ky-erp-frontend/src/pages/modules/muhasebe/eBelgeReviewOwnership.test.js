import test from "node:test";
import assert from "node:assert/strict";
import {isFinancialDocument,isDispatchDocument,reviewLabels,reviewOwnerLabel,archiveLabel,operationReviewOwners} from "./eBelgeReviewOwnership.js";
test("fatura, irsaliye ve bilinmeyen tür mali kapsamda ayrıdır",()=>{
 for(const x of ["E_FATURA","E_ARSIV","INVOICE","IADE_FATURA"])assert.equal(isFinancialDocument(x),true);
 for(const x of ["E_IRSALIYE","DESPATCH","FATURA_IRSALIYE","UNKNOWN",null])assert.equal(isFinancialDocument(x),false);
 assert.equal(isDispatchDocument("E_IRSALIYE"),true);
});
test("bir belgede beş kontrol aynı anda izlenebilir, durum birbirini silmez",()=>{
 assert.deepEqual(reviewLabels({status:"POSTED",document_issue_count:1,model_issue_count:1,physical_issue_count:1,matching_issue_count:1,archive_issue_count:1}).map(x=>x.label),["Belge kontrolü","Model takibi","Ürün / LOT","Eşleştirme","Drive arşivi"]);
 assert.deepEqual(reviewLabels({document_issue_count:0,model_issue_count:0}),[]);
 assert.equal(reviewOwnerLabel({review_owner:"MODEL",severity:"ERROR"},true),"Üretim / model");
 assert.equal(reviewOwnerLabel({review_owner:"DOCUMENT",severity:"ERROR"},false),"Belge engeli");
 assert.equal(operationReviewOwners.ISSUE,"DOCUMENT");
 assert.match(archiveLabel("COMPLETED"),/arşiv işi tamamlandı/);
});
