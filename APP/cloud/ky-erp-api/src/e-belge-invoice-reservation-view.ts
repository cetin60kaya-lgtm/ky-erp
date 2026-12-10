// Read-only projection of the existing atomic draft ledger, never an allocation authority.
type State="AVAILABLE"|"RESERVED"|"REVIEW_REQUIRED";
type Row={documentId:string;owners:number};
const MAX_IDS=10000;
export const invalidActiveInvoiceSql=`SELECT 1 AS bad FROM accounting_document_drafts
 WHERE main_company_slug=? AND kind='INVOICE' AND state IN ('DRAFT','CHECKED')
 AND CASE WHEN json_valid(payload) THEN COALESCE(json_type(payload,'$.lines'),'')<>'array' ELSE 1 END LIMIT 1`;
export const invoiceReservationViewSql=`SELECT json_extract(j.value,'$.sourceDocumentId') documentId,COUNT(DISTINCT a.id) owners
 FROM accounting_document_drafts a
 JOIN json_each(CASE WHEN json_valid(a.payload) THEN a.payload ELSE '{}' END,'$.lines') j
 WHERE a.main_company_slug=? AND a.kind='INVOICE' AND a.state IN ('DRAFT','CHECKED')
 AND json_extract(j.value,'$.sourceDocumentId') IN (SELECT value FROM json_each(?))
 GROUP BY 1 LIMIT 10001`;
export function projectInvoiceReservations(ids:readonly string[],rows:readonly Row[]):Map<string,State>{
 if(ids.length>MAX_IDS||rows.length>MAX_IDS)throw Error("RESERVATION_LIMIT");
 const m=new Map<string,State>(ids.map(id=>[id,"AVAILABLE"]));
 const seen=new Set<string>();
 for(const r of rows){
  if(!m.has(r.documentId)||seen.has(r.documentId)||!Number.isSafeInteger(r.owners)||r.owners<1)throw Error("RESERVATION_RESULT_INVALID");
  seen.add(r.documentId);m.set(r.documentId,r.owners===1?"RESERVED":"REVIEW_REQUIRED");
 }
 return m;
}
export async function readInvoiceDraftReservations(db:Pick<D1Database,"prepare"|"batch">,tenant:string,ids:readonly string[]){
 if(!tenant||tenant!==tenant.trim().toLowerCase()||ids.length>MAX_IDS||ids.some(id=>typeof id!=="string"||!id.trim()||id.length>100))throw Error("RESERVATION_SCOPE_INVALID");
 if(!ids.length)return new Map<string,State>();
 // D1 batch uses one transactional snapshot for the health and grouped lookup.
 const [invalid,grouped]=await db.batch([
  db.prepare(invalidActiveInvoiceSql).bind(tenant),
  db.prepare(invoiceReservationViewSql).bind(tenant,JSON.stringify([...new Set(ids)]))
 ]);
 if(!invalid?.success||!grouped?.success||!Array.isArray(invalid.results)||invalid.results.length||!Array.isArray(grouped.results))throw Error("RESERVATION_UNAVAILABLE");
 return projectInvoiceReservations(ids,grouped.results as Row[]);
}
