export const reviewOptions=[
 ["ALL","Tümü"],["DOCUMENT","Belge hatası"],["MODEL","Üretim / model"],["PHYSICAL","Ürün / ambalaj / LOT"],["MATCHING","Fatura – irsaliye eşleşmesi"],["ARCHIVE","Drive arşivi"]
];
export const operationReviewOwners={ISSUE:"DOCUMENT",MODEL_REVIEW:"MODEL",PHYSICAL_REVIEW:"PHYSICAL",ARCHIVE_REVIEW:"ARCHIVE"};
export const isFinancialDocument=type=>!/IRSALIYE|İRSALİYE|DISPATCH|DESPATCH/i.test(String(type||""))&&/FATURA|INVOICE|ARSIV|ARŞIV|IADE/i.test(String(type||""));
export const isDispatchDocument=type=>/IRSALIYE|İRSALİYE|DISPATCH|DESPATCH/i.test(String(type||""));
export function reviewLabels(row){
 return [
  [row.document_issue_count,"Belge kontrolü"],
  [row.model_issue_count,"Model takibi"],
  [row.physical_issue_count,"Ürün / LOT"],
  [row.matching_issue_count,"Eşleştirme"],
  [row.archive_issue_count,"Drive arşivi"]
 ].filter(([count])=>Number(count)>0).map(([count,label])=>({count:Number(count),label}));
}
export function reviewOwnerLabel(issue,financial){
 switch(issue.review_owner){
  case "MODEL":return "Üretim / model";
  case "PHYSICAL":return "Ürün / ambalaj / LOT";
  case "MATCHING":return "Fatura – irsaliye eşleşmesi";
  case "ARCHIVE":return "Drive arşivi";
  default:if(issue.production_followup)return "Üretim / model";return ["ERROR","CRITICAL"].includes(issue.severity)?(financial?"Mali / belge engeli":"Belge engeli"):"Belge uyarısı";
 }
}
export function archiveLabel(value){
 return ({PENDING:"Drive: bekliyor",COMPLETED:"Drive: arşiv işi tamamlandı",PROCESSING:"Drive: işleniyor",FAILED:"Drive: hata",RETRY:"Drive: yeniden deneme"})[value]||(value?"Drive: "+value:"Drive: doğrulanmadı");
}
