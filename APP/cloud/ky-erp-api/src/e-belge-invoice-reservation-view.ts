// Read-only projection of the existing atomic draft ledger, never an allocation authority.
type State="AVAILABLE"|"RESERVED"|"REVIEW_REQUIRED";
type Row={documentId:string;owners:number};
const MAX_IDS=10000;
export const invalidActiveInvoiceSql=`SELECT 1 AS bad FROM accounting_document_drafts
 WHERE main_company_slug=? AND kind='INVOICE' AND state IN ('DRAFT','CHECKED')
 AND CASE WHEN NOT json_valid(payload) THEN 1
 WHEN COALESCE(json_type(payload,'$.lines'),'')<>'array' THEN 1
 WHEN json_array_length(payload,'$.lines')=0 THEN 1
 ELSE EXISTS (
  SELECT 1 FROM json_each(payload,'$.lines') j
  WHERE CASE WHEN j.type<>'object' THEN 1
   WHEN COALESCE(json_type(j.value,'$.sourceDocumentId'),'text')<>'text'
     OR COALESCE(json_type(j.value,'$.sourceLineId'),'text')<>'text' THEN 1
   WHEN (TRIM(COALESCE(json_extract(j.value,'$.sourceDocumentId'),''))='') <>
        (TRIM(COALESCE(json_extract(j.value,'$.sourceLineId'),''))='') THEN 1
   WHEN LENGTH(COALESCE(json_extract(j.value,'$.sourceDocumentId'),''))>100
     OR LENGTH(COALESCE(json_extract(j.value,'$.sourceLineId'),''))>100 THEN 1
   WHEN COALESCE(json_extract(j.value,'$.sourceDocumentId'),'')<>TRIM(COALESCE(json_extract(j.value,'$.sourceDocumentId'),''))
     OR COALESCE(json_extract(j.value,'$.sourceLineId'),'')<>TRIM(COALESCE(json_extract(j.value,'$.sourceLineId'),'')) THEN 1
   ELSE 0 END
 ) END LIMIT 1`;
export const invoiceReservationViewSql=`SELECT CASE WHEN j.type='object' THEN json_extract(j.value,'$.sourceDocumentId') END documentId,COUNT(DISTINCT a.id) owners
 FROM accounting_document_drafts a
 JOIN json_each(CASE WHEN json_valid(a.payload) THEN a.payload ELSE '{}' END,'$.lines') j
 WHERE a.main_company_slug=? AND a.kind='INVOICE' AND a.state IN ('DRAFT','CHECKED')
 AND CASE WHEN j.type='object' THEN json_extract(j.value,'$.sourceDocumentId') END IN (SELECT value FROM json_each(?))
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
