import {approvedDualRolePredicate} from "./e-belge-dual-role-authority.ts";
// Common operator-draft source reservation. Internal only, never proof of official remaining quantity.
// Draft payload is the reservation ledger: one SQLite/D1 write guards all source lines.
export const sourceEligible = `d.direction='OUTGOING' AND d.document_type='GIDEN_IRSALIYE'
 AND d.deleted_at IS NULL AND COALESCE(d.record_scope,'OFFICIAL')='OFFICIAL'
 AND d.xml_file_asset_id IS NOT NULL
 AND CASE WHEN json_valid(d.raw_metadata) THEN json_extract(d.raw_metadata,'$.ublVerified') ELSE 0 END=1
 AND UPPER(COALESCE(d.status,'')) NOT IN ('CANCELLED','CANCELED','REJECTED','IPTAL','REDDEDILDI')
 AND NOT EXISTS (SELECT 1 FROM accounting_document_relations r
 JOIN accounting_documents peer ON peer.main_company_slug=r.main_company_slug
 AND peer.id=CASE WHEN r.document_id=d.id THEN r.related_document_id ELSE r.document_id END
 WHERE r.main_company_slug=d.main_company_slug AND (r.document_id=d.id OR r.related_document_id=d.id)
 AND r.relation_type IN ('INVOICE_OF','DESPATCH_OF','DISPATCH_OF')
 AND peer.direction='OUTGOING' AND (peer.document_type LIKE '%FATURA%' OR peer.document_type LIKE '%INVOICE%' OR peer.document_type LIKE '%ARSIV%')
 AND peer.deleted_at IS NULL)`;
// Own outgoing dispatch -> invoice: reserve the WHOLE document for one active
// invoice draft, regardless of the selected line or requested quantity.
const invoiceDraftOwner = (excludeCurrent:boolean)=>`EXISTS (SELECT 1 FROM accounting_document_drafts a JOIN json_each(a.payload,'$.lines') j
 WHERE a.main_company_slug=d.main_company_slug AND a.kind='INVOICE' AND a.state IN ('DRAFT','CHECKED')
 ${excludeCurrent?"AND a.id<>?":""} AND json_extract(j.value,'$.sourceDocumentId')=d.id)`;
// Incoming dispatch -> outgoing dispatch: an official link may be exempted
// from the legacy review lock ONLY if the existing immutable PROD journal and
// its locked draft prove which quantities belong to this exact outgoing XML.
// The locked CHECKED draft remains the quantity ledger, so never count it twice.
const provenOutgoingAllocation = `peer.direction='OUTGOING' AND peer.document_type='GIDEN_IRSALIYE'
 AND r.relation_type IN ('DESPATCH_OF','DISPATCH_OF')
 AND EXISTS (SELECT 1 FROM json_store send JOIN accounting_document_drafts a
 ON a.main_company_slug=send.main_company_slug AND a.id=json_extract(send.data,'$.draftId')
 JOIN json_each(a.payload,'$.lines') j
 WHERE send.scope='ISNET_PROD_SEND_CLAIM_V1' AND send.main_company_slug=d.main_company_slug
 AND json_extract(send.data,'$.environment')='PROD' AND json_extract(send.data,'$.kind')='E_IRSALIYE'
 AND json_extract(send.data,'$.status')='PROVIDER_ACCEPTED'
 AND json_extract(send.data,'$.reconcile.provider1300Reported')=1
 AND json_extract(send.data,'$.reconcile.xmlVerified')=1
 AND json_extract(send.data,'$.reconcile.canonicalIntake')=1
 AND json_extract(send.data,'$.reconcile.documentId')=peer.id
 AND lower(json_extract(send.data,'$.providerEttn'))=lower(peer.uuid)
 AND json_extract(send.data,'$.documentNo')=peer.document_no
 AND a.kind='DISPATCH' AND a.state='CHECKED' AND a.party_company_id=d.party_company_id
 AND CAST(json_extract(send.data,'$.version') AS INTEGER)=a.version
 AND json_extract(j.value,'$.sourceDocumentId')=d.id)`;
// Historical relations without exact allocation evidence remain review-only.
export const incomingSourceEligible = `d.direction='INCOMING' AND d.document_type='GELEN_IRSALIYE'
 AND d.deleted_at IS NULL AND COALESCE(d.record_scope,'OFFICIAL')='OFFICIAL'
 AND d.xml_file_asset_id IS NOT NULL
 AND CASE WHEN json_valid(d.raw_metadata) THEN json_extract(d.raw_metadata,'$.ublVerified') ELSE 0 END=1
 AND UPPER(COALESCE(d.status,'')) NOT IN ('CANCELLED','CANCELED','REJECTED','IPTAL','REDDEDILDI')
 AND EXISTS (SELECT 1 FROM companies c WHERE c.id=d.party_company_id AND c.main_company_slug=d.main_company_slug
 AND c.deleted_at IS NULL AND c.is_active=1 AND UPPER(COALESCE(NULLIF(c.company_type,''),c.type,''))='CUSTOMER')
 AND NOT EXISTS (SELECT 1 FROM accounting_document_relations r JOIN accounting_documents peer
 ON peer.main_company_slug=r.main_company_slug AND peer.id=CASE WHEN r.document_id=d.id THEN r.related_document_id ELSE r.document_id END
 WHERE r.main_company_slug=d.main_company_slug AND (r.document_id=d.id OR r.related_document_id=d.id)
 AND peer.deleted_at IS NULL AND r.relation_type IN ('INVOICE_OF','DESPATCH_OF','DISPATCH_OF')
 AND (peer.document_type LIKE '%IRSALIYE%' OR peer.document_type LIKE '%DISPATCH%' OR peer.document_type LIKE '%DESPATCH%' OR peer.document_type LIKE '%FATURA%' OR peer.document_type LIKE '%INVOICE%' OR peer.document_type LIKE '%ARSIV%') AND NOT COALESCE((${provenOutgoingAllocation}),0))`;
// Only draft routes opt into this predicate. Official preparation and CHECK retain the original CUSTOMER-only predicate.
// The reviewed path is exclusively BOTH; legacy CUSTOMER uses its unchanged predicate.
export const reviewedIncomingSourceEligible=approvedDualRolePredicate;
const sourceQuantity = `l.quantity>0 AND l.quantity<=9999999.999
 AND ABS(l.quantity*1000-ROUND(l.quantity*1000))<0.00001`;
export const sourceLookupSql = `SELECT d.id AS documentId,d.document_no AS documentNo,l.id AS lineId,l.description,l.unit_code AS unit,l.quantity, CASE WHEN ${invoiceDraftOwner(false)} THEN 1 ELSE 0 END AS invoiceDraftReserved,
 COALESCE((SELECT SUM(CAST(ROUND(CAST(json_extract(j.value,'$.quantity') AS REAL)*1000) AS INTEGER))
 FROM accounting_document_drafts a JOIN json_each(a.payload,'$.lines') j
 WHERE a.main_company_slug=d.main_company_slug AND a.state IN ('DRAFT','CHECKED') AND a.kind='INVOICE'
 AND json_extract(j.value,'$.sourceDocumentId')=d.id AND json_extract(j.value,'$.sourceLineId')=l.id),0) AS reservedMilli
 FROM accounting_documents d JOIN accounting_document_lines l ON l.main_company_slug=d.main_company_slug AND l.document_id=d.id
 WHERE d.main_company_slug=? AND d.party_company_id=? AND d.document_no=? AND ${sourceEligible} AND ${sourceQuantity}
 ORDER BY d.id,l.line_no LIMIT 201`;
// Browse the selected customer's verified sources; the exact-ID path is for one-click conversion.
export const sourceBrowseSql=sourceLookupSql
 .replace("d.document_no AS documentNo,","d.document_no AS documentNo,substr(d.issue_date,1,10) AS issueDate,(SELECT COUNT(*) FROM accounting_document_lines all_lines WHERE all_lines.main_company_slug=d.main_company_slug AND all_lines.document_id=d.id) AS sourceLineCount,")
 .replace("d.document_no=?","(?='' OR d.document_no=?) AND (?='' OR d.id=?)")
 .replace("ORDER BY d.id,l.line_no LIMIT 201","ORDER BY date(d.issue_date) DESC,d.id,l.line_no,l.id LIMIT ? OFFSET ?");
export const incomingSourceBrowseSql=sourceBrowseSql.replace(sourceEligible,incomingSourceEligible).replace("CASE WHEN "+invoiceDraftOwner(false)+" THEN 1 ELSE 0 END AS invoiceDraftReserved","0 AS invoiceDraftReserved").replace("a.kind='INVOICE'","a.kind='DISPATCH'");
export const incomingReviewedSourceBrowseSql=incomingSourceBrowseSql.replace(incomingSourceEligible,reviewedIncomingSourceEligible);
// All source references are validated again inside the same INSERT/UPDATE that persists
// the reservation. The current draft is excluded for edits; cancelled drafts release capacity.
export function sourceReservationGuard(tenant:string,draftId:string,partyId:string,payload:string,kind:"INVOICE"|"DISPATCH"="INVOICE",allowReviewedDual=false){
 if(kind==="DISPATCH"&&allowReviewedDual){
  let lines:Record<string,any>[];try{lines=JSON.parse(payload).lines;}catch{return {sql:" AND 0",args:[]};}
  if(!Array.isArray(lines)||!lines.length||lines.length>200||lines.some(l=>!l||typeof l.sourceDocumentId!=="string"||!l.sourceDocumentId||typeof l.sourceLineId!=="string"||!l.sourceLineId||typeof l.quantity!=="string"||!/^[0-9]{1,7}(?:\.[0-9]{1,3})?$/.test(l.quantity)||Number(l.quantity)<=0)||new Set(lines.map(l=>l.sourceDocumentId)).size!==1||new Set(lines.map(l=>l.sourceLineId)).size!==lines.length)return {sql:" AND 0",args:[]};
  const docId=lines[0].sourceDocumentId;
  // Snapshot authorization evaluated once, separately from per-line quantity checks, in the same atomic statement.
  const authority=` AND EXISTS(SELECT 1 FROM ebelge_document_role_candidates v JOIN ebelge_document_role_reviews r ON r.main_company_slug=v.main_company_slug AND r.document_id=v.document_id AND r.party_company_id=v.party_company_id AND r.document_version=v.document_version AND r.xml_asset_id=v.xml_asset_id AND r.xml_sha256=v.xml_sha256 AND r.party_tax_no=v.party_tax_no AND r.lines_json=v.lines_json WHERE v.main_company_slug=? AND v.document_id=? AND v.party_company_id=? AND r.role='CUSTOMER_WORK')`;
  const capacity=` AND NOT EXISTS(SELECT 1 FROM json_each(?,'$.lines') requested WHERE NOT EXISTS(SELECT 1 FROM accounting_documents d JOIN accounting_document_lines l ON l.main_company_slug=d.main_company_slug AND l.document_id=d.id
   WHERE d.main_company_slug=? AND d.party_company_id=? AND d.id=? AND d.id=json_extract(requested.value,'$.sourceDocumentId') AND l.id=json_extract(requested.value,'$.sourceLineId')
   AND l.description=json_extract(requested.value,'$.description') AND l.unit_code=json_extract(requested.value,'$.unit') AND ${sourceQuantity}
   AND CAST(ROUND(CAST(json_extract(requested.value,'$.quantity') AS REAL)*1000) AS INTEGER)>0
   AND CAST(ROUND(CAST(json_extract(requested.value,'$.quantity') AS REAL)*1000) AS INTEGER)+COALESCE((SELECT SUM(CAST(ROUND(CAST(json_extract(j.value,'$.quantity') AS REAL)*1000) AS INTEGER)) FROM accounting_document_drafts a JOIN json_each(CASE WHEN json_valid(a.payload) THEN a.payload ELSE '{}' END,'$.lines') j WHERE a.main_company_slug=d.main_company_slug AND a.id<>? AND a.kind='DISPATCH' AND a.state IN ('DRAFT','CHECKED') AND CASE WHEN j.type='object' THEN json_extract(j.value,'$.sourceDocumentId') END=d.id AND CASE WHEN j.type='object' THEN json_extract(j.value,'$.sourceLineId') END=l.id),0)<=CAST(ROUND(l.quantity*1000) AS INTEGER)))`;
  return {sql:authority+capacity,args:[tenant,docId,partyId,payload,tenant,partyId,docId,draftId]};
 }
 const sql=` AND NOT EXISTS (
 SELECT 1 FROM json_each(?,'$.lines') requested
 WHERE COALESCE(json_extract(requested.value,'$.sourceLineId'),'')<>''
 AND NOT EXISTS (
 SELECT 1 FROM accounting_documents d JOIN accounting_document_lines l
 ON l.main_company_slug=d.main_company_slug AND l.document_id=d.id
 WHERE d.main_company_slug=? AND d.party_company_id=?
 AND d.id=json_extract(requested.value,'$.sourceDocumentId') AND l.id=json_extract(requested.value,'$.sourceLineId')
 AND l.description=json_extract(requested.value,'$.description') AND l.unit_code=json_extract(requested.value,'$.unit')
 AND ${kind==="DISPATCH"?incomingSourceEligible:sourceEligible} AND ${sourceQuantity}
 ${kind==="INVOICE"?"AND NOT "+invoiceDraftOwner(true):""}
 AND CAST(ROUND(CAST(json_extract(requested.value,'$.quantity') AS REAL)*1000) AS INTEGER)
 + COALESCE((SELECT SUM(CAST(ROUND(CAST(json_extract(j.value,'$.quantity') AS REAL)*1000) AS INTEGER))
 FROM accounting_document_drafts a JOIN json_each(a.payload,'$.lines') j
 WHERE a.main_company_slug=d.main_company_slug AND a.id<>? AND a.kind='${kind==="DISPATCH"?"DISPATCH":"INVOICE"}' AND a.state IN ('DRAFT','CHECKED')
 AND json_extract(j.value,'$.sourceDocumentId')=d.id AND json_extract(j.value,'$.sourceLineId')=l.id),0)
 <= CAST(ROUND(l.quantity*1000) AS INTEGER)
 ))`;
 return {sql,args:[payload,tenant,partyId,...(kind==="INVOICE"?[draftId]:[]),draftId]};
}

// Exact lookup explains a blocked outgoing source instead of pretending it never existed.
export const billedOutgoingSourceSql = `SELECT d.document_no AS documentNo,peer.document_no AS invoiceNo
 FROM accounting_documents d JOIN accounting_document_relations r ON r.main_company_slug=d.main_company_slug AND (r.document_id=d.id OR r.related_document_id=d.id)
 JOIN accounting_documents peer ON peer.main_company_slug=d.main_company_slug AND peer.id=CASE WHEN r.document_id=d.id THEN r.related_document_id ELSE r.document_id END
 WHERE d.main_company_slug=? AND d.party_company_id=? AND d.direction='OUTGOING' AND d.document_type='GIDEN_IRSALIYE' AND d.deleted_at IS NULL
 AND (?='' OR d.document_no=?) AND (?='' OR d.id=?)
 AND r.relation_type IN ('INVOICE_OF','DESPATCH_OF','DISPATCH_OF') AND peer.direction='OUTGOING' AND peer.deleted_at IS NULL
 AND (peer.document_type LIKE '%FATURA%' OR peer.document_type LIKE '%INVOICE%' OR peer.document_type LIKE '%ARSIV%') LIMIT 2`;
