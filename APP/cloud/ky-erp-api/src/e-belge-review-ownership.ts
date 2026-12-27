// Read-only work queues. Classification never resolves or weakens an issue.
export const reviewOwners = ["ALL","DOCUMENT","MODEL","PHYSICAL","MATCHING","ARCHIVE"] as const;
export type ReviewOwner = typeof reviewOwners[number];
const physicalCodes = ["PRODUCT_UNMATCHED","PRODUCT_IDENTITY_REVIEW","PRODUCT_ROUTING_REVIEW","PACKAGE_STOCK_REVIEW_REQUIRED","LOT_REQUIRED","LOT_CONFLICT","PHYSICAL_RECEIPT_PENDING"];
const matchingCodes = ["DISPATCH_UNMATCHED","DISPATCH_QUANTITY_MISMATCH","DISPATCH_REFERENCE_MISSING","DISPATCH_RECONCILE_REVIEW"];
const modelCodes = ["MODEL_NOT_FOUND","MODEL_MATCH_REVIEW"];
const sqlCodes = (codes: string[]) => codes.map(code=>"'"+code+"'").join(",");
export function readReviewOwner(value:unknown):ReviewOwner|null {
 const owner=String(value??"").trim().toUpperCase()||"ALL";
 return reviewOwners.includes(owner as ReviewOwner)?owner as ReviewOwner:null;
}
export function issueOwner(issue:Record<string,unknown>,direction:unknown):Exclude<ReviewOwner,"ALL"> {
 const code=String(issue.issue_code??"");
 if(String(issue.severity??"").toUpperCase()==="CRITICAL")return "DOCUMENT";
 if(code==="CANONICAL_ARCHIVE_PENDING")return "ARCHIVE";
 if(direction==="OUTGOING"&&issue.field_name==="model"&&modelCodes.includes(code))return "MODEL";
 if(physicalCodes.includes(code))return "PHYSICAL";
 if(matchingCodes.includes(code))return "MATCHING";
 return "DOCUMENT"; // Unknown warning/error must remain visible.
}
export function ownerCaseSql(){
 return `CASE WHEN UPPER(COALESCE(i.severity,''))='CRITICAL' THEN 'DOCUMENT' WHEN i.issue_code='CANONICAL_ARCHIVE_PENDING' THEN 'ARCHIVE'
 WHEN d.direction='OUTGOING' AND i.field_name='model' AND i.issue_code IN (${sqlCodes(modelCodes)}) THEN 'MODEL'
 WHEN i.issue_code IN (${sqlCodes(physicalCodes)}) THEN 'PHYSICAL'
 WHEN i.issue_code IN (${sqlCodes(matchingCodes)}) THEN 'MATCHING' ELSE 'DOCUMENT' END`;
}
export function reviewIssueSql(owner:Exclude<ReviewOwner,"ALL">){
 // INFO is not an exception; known archive-pending info has its own queue.
 return `i.main_company_slug=d.main_company_slug AND i.document_id=d.id AND i.is_resolved=0 AND (${ownerCaseSql()})='${owner}' AND (${owner==="ARCHIVE"?"1=1":"UPPER(COALESCE(i.severity,'')) IN ('WARNING','ERROR','CRITICAL')"})`;
}
export function reviewWhereSql(owner:ReviewOwner){
 return owner==="ALL"?"1=1":`EXISTS(SELECT 1 FROM accounting_document_issues i WHERE ${reviewIssueSql(owner)})`;
}
export function reviewCountSql(owner:Exclude<ReviewOwner,"ALL">){
 return `(SELECT COUNT(*) FROM accounting_document_issues i WHERE ${reviewIssueSql(owner)})`;
}
// A Boyahane queue is restricted to incoming documents with explicit Boyahane
// routing on a canonical line; other physical issues remain in the general queue.
export const boyahaneReviewSql=`d.direction='INCOMING' AND EXISTS(SELECT 1 FROM accounting_document_lines l
 WHERE l.main_company_slug=d.main_company_slug AND l.document_id=d.id
 AND UPPER(COALESCE(json_extract(CASE WHEN json_valid(l.raw_metadata) THEN l.raw_metadata ELSE '{}' END,'$.routingType'),''))='BOYAHANE')`;
