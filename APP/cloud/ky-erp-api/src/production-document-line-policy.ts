// Shared, pure guard: a document line is never allocated by model name or header.
type Row = Record<string, any>;
const clean=(value:unknown)=>String(value??"").trim();
const upper=(value:unknown)=>clean(value).toLocaleUpperCase("tr-TR").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/İ/g,"I");
type Decision = {ok:true;quantity:number}|{ok:false;reason:string};
export function productionDocumentLineDecision(row:Row):Decision {
 const review=(reason:string):Decision=>({ok:false,reason});
 const kind=upper(row.documentKind),status=upper(row.status),scope=upper(row.recordScope);
 if(!["RECEIVED","SHIPPED","INVOICED"].includes(kind))return review("DOCUMENT_KIND_REVIEW");
 if(/CANCEL|IPTAL|REJECT|REDDED|VOID|DRAFT|TASLAK|RETURN|IADE/.test(status+" "+upper(row.documentType)+" "+upper(row.invoiceType)))return review("DOCUMENT_STATE_REVIEW");
 if(scope&&scope!=="OFFICIAL")return review("DOCUMENT_SCOPE_REVIEW");
 if(row.ublVerified!==true&&row.ublVerified!==1&&!["APPROVED","POSTED","PROCESSED"].includes(status))return review("DOCUMENT_UNVERIFIED");
 if(clean(row.duplicateOfId)||/DUPLICATE|MUKERRER/.test(status))return review("DOCUMENT_DUPLICATE_REVIEW");
 if(row.conflict)return review("MODEL_LINK_CONFLICT");
 if(!clean(row.lineId)||!clean(row.modelId))return review("MODEL_LINE_UNMATCHED");
 if(!clean(row.companyId)||!clean(row.modelCompanyId))return review("COMPANY_UNVERIFIED");
 if(clean(row.companyId)!==clean(row.modelCompanyId))return review("COMPANY_CONFLICT");
 if(upper(row.unit)!=="ADET")return review("UNIT_REVIEW");
 const quantity=Number(row.quantity);
 if(row.quantity===null||row.quantity===undefined||typeof row.quantity==="boolean"||!clean(row.quantity)||!Number.isSafeInteger(quantity)||quantity<=0)return review("QUANTITY_REVIEW");
 return {ok:true,quantity};
}

// Food-service receipts are operating expenses, not unfinished production.
export function isProductionFoodServiceExpenseLine(row:Row):boolean {
 const exactly=(v:unknown)=>upper(v).replace(/[^A-Z0-9]+/g," ").trim();
 return Boolean(row.lineId)&&!row.modelId&&!row.conflict&&
  exactly(row.kind)==="RECEIVED"&&exactly(row.direction)==="INCOMING"&&
  exactly(row.documentType)==="GELEN IRSALIYE"&&exactly(row.recordScope)==="OFFICIAL"&&
  (row.ublVerified===true||row.ublVerified===1)&&!clean(row.duplicateOfId)&&
  !/CANCEL|IPTAL|REJECT|REDDED|VOID|DRAFT|TASLAK|RETURN|IADE|DUPLICATE|MUKERRER/.test(upper(row.status)+" "+upper(row.invoiceType))&&
  exactly(row.supplierRole)==="SUPPLIER"&&exactly(row.expenseCategory)==="YEMEK"&&
  exactly(row.supplierIdentity)==="CAN YEMEK HIZMETLERI SAN TIC LTD STI"&&
  ["YEMEK","YOGURT"].includes(exactly(row.description));
}

// A review queue is a release gate, not a second quantity source. No automatic
// promotion while any document or line remains unresolved; legacy read only.
export function productionDocumentReadMode(reviewCount:number):"LEGACY_TRANSITION"|"CANONICAL_ACCOUNTING_LINES" {
 return Number.isSafeInteger(reviewCount)&&reviewCount===0?"CANONICAL_ACCOUNTING_LINES":"LEGACY_TRANSITION";
}

export function summarizeProductionDocumentReview(rows:readonly Row[]) {
 const groups=new Map<string,{reason:string;count:number;samples:Row[]}>();
 for(const row of rows){
   const reason=clean(row.reason)||"REVIEW_REQUIRED";
   const bucket=groups.get(reason)||{reason,count:0,samples:[]};
   bucket.count++;
   if(bucket.samples.length<12)bucket.samples.push(row);
   groups.set(reason,bucket);
 }
 return [...groups.values()].sort((a,b)=>b.count-a.count||a.reason.localeCompare(b.reason));
}

/** Route a known supplier chemical receipt to its existing product/LOT desk.
 * This only labels a review row; it neither clears the release gate nor
 * assumes that a source LOT identifier represents a posted receipt.
 */
export function isProductionBoyahaneIntakeReview(row:Row):boolean {
 const truth=(value:unknown)=>value===true||value===1||value==="1";
 const key=(value:unknown)=>upper(value).replace(/[^A-Z0-9]+/g," ").trim();
 const tax=(v:unknown)=>clean(v).replace(/[^0-9]/g,"");
 const documentTax=tax(row.partyTaxNo),supplierTax=tax(row.supplierTaxNo);
 return /^\d{10,11}$/.test(documentTax)&&documentTax===supplierTax&&row.reviewReason==="MODEL_LINE_UNMATCHED"&&Boolean(clean(row.lineId))&&!clean(row.modelId)&&!row.conflict&&
  key(row.kind)==="RECEIVED"&&key(row.direction)==="INCOMING"&&key(row.documentType)==="GELEN IRSALIYE"&&
  key(row.recordScope)==="OFFICIAL"&&truth(row.ublVerified)&&Boolean(clean(row.xmlAssetId))&&Boolean(clean(row.companyId))&&row.supplierActive===true&&
  ["SUPPLIER","TEDARIKCI","SATICI"].includes(key(row.supplierRole))&&key(row.routingType)==="BOYAHANE"&&
  truth(row.chemical)&&Boolean(clean(row.status))&&!clean(row.duplicateOfId)&&
  !/CANCEL|IPTAL|REJECT|REDDED|VOID|DRAFT|TASLAK|RETURN|IADE|DUPLICATE|MUKERRER/.test(upper(row.status)+" "+upper(row.invoiceType));
}

export function boyahaneIntakeReviewReason(row:Row) {
 if(!row.productMatched)return "BOYAHANE_PRODUCT_REVIEW";
 const lotRequired=row.lotRequired===true||row.lotRequired===1||row.lotRequired==="1"||upper(row.lotPolicy)==="REQUIRED";
 if(lotRequired&&!row.sourceLotPresent)return "BOYAHANE_LOT_REVIEW";
 return "BOYAHANE_RECEIPT_REVIEW";
}

export function summarizeProductionOpenReviews(modelRows:readonly Row[],boyahaneRows:readonly Row[]){
 const documents=new Map<string,Row>();
 for(const row of boyahaneRows){
   const key=clean(row.documentId);
   if(!key)continue;
   const doc=documents.get(key)||{documentId:key,documentNo:clean(row.documentNo),companyName:clean(row.companyName),lineCount:0};
   doc.lineCount++;
   documents.set(key,doc);
 }
 return {
   documentReviewCount:modelRows.length,
   documentReviewReasons:summarizeProductionDocumentReview(modelRows),
   documentReviewTotalCount:modelRows.length+boyahaneRows.length,
   boyahaneDocumentReviewCount:boyahaneRows.length,
   boyahaneDocumentReviewReasons:summarizeProductionDocumentReview(boyahaneRows),
   boyahaneDocumentReviewDocumentCount:documents.size,
   boyahaneDocumentReviewDocuments:[...documents.values()].slice(0,100),
   documentActivitySource:productionDocumentReadMode(modelRows.length),
 };
}

// Owner-confirmed chemical LOT desk identities for the existing tenant; this
// is only review routing, not an inventory profile or a stock/LOT write.
// An explicitly saved supplier profile overrides these verified identities.
const ownerConfirmedChemicalLotSuppliers:Readonly<Record<string,readonly string[]>>={
 "mecit-hakan":[
   "84d037cd-63d0-4b98-adef-6695d2650af7", // Selvi Kimya
   "789b52c5-55d9-4fbb-a72b-db050843312b", // Turan Kimya
   "aee45870-318f-4740-a3ba-b58bf3f6f0e3", // Serimak
 ],
};
export function approvedBoyahaneLotSupplier(tenant:string,companyId:string,profiles:readonly Row[]) {
 if(!clean(tenant)||!clean(companyId))return false;
 const matches=profiles.filter(row=>clean(row.companyId||row.fileName)===companyId);
 if(matches.length)return matches.length===1&&matches[0].isChemicalSupplier===true&&matches[0].requireLot===true&&
   ![false,0,"0","false"].includes(matches[0].isActive??matches[0].active);
 return ownerConfirmedChemicalLotSuppliers[tenant]?.includes(companyId)===true;
}
