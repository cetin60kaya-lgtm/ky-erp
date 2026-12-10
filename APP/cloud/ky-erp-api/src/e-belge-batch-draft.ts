import {normalizeDraft} from "./e-belge-draft-core.ts";
import {sourceEligible} from "./e-belge-source-reservation.ts";
import {invalidActiveInvoiceSql} from "./e-belge-invoice-reservation-view.ts";
type Row=Record<string,unknown>;
const text=(x:unknown)=>typeof x==="string"&&x.trim()===x&&x.length>0;
const validDay=(x:unknown):x is string=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+"T00:00:00Z"))&&new Date(x+"T00:00:00Z").toISOString().slice(0,10)===x;
export function buildSourceInvoiceDraft(rows:readonly Row[],documentId:string,partyId:string,scenario:string,today:string){
 const seen=new Set<string>();
 if(!["TEMELFATURA","TICARIFATURA"].includes(scenario)||!text(documentId)||!text(partyId)||!rows.length||rows.length>200)throw Error("SOURCE_NOT_COMPLETE");
 const lines=rows.map(r=>{
  const q=r.quantity;
  if(r.documentId!==documentId||typeof r.lineId!=="string"||!text(r.lineId)||seen.has(r.lineId)||!text(r.description)||!text(r.unit)||typeof q!=="number"||!Number.isFinite(q)||q<=0||q>9999999.999||Math.abs(q*1000-Math.round(q*1000))>0.00001||r.sourceLineCount!==rows.length||r.invoiceDraftReserved!==0||r.reservedMilli!==0||!validDay(r.issueDate)||r.issueDate>today)throw Error("SOURCE_NOT_COMPLETE");
  seen.add(r.lineId);
  return {sourceDocumentId:documentId,sourceLineId:r.lineId,description:r.description,unit:r.unit,quantity:q.toFixed(3),price:"0",vatRate:"0",discountRate:"0",freeKind:"",note:""};
 });
 const draft=normalizeDraft({partyId,issueDate:today,scenario,currency:"TRY",lines},"INVOICE");
 if(!draft.blockingWarnings.length)throw Error("SOURCE_NOT_COMPLETE");
 return draft;
}
// Additional atomic full-document gate; existing sourceReservationGuard still guards ownership.
export function fullSourceInvoiceGuard(tenant:string,partyId:string,documentId:string,draft:ReturnType<typeof normalizeDraft>){
 const sql=` AND NOT EXISTS (${invalidActiveInvoiceSql}) AND EXISTS (SELECT 1 FROM accounting_documents d
 JOIN companies c ON c.main_company_slug=d.main_company_slug AND c.id=d.party_company_id
 WHERE d.main_company_slug=? AND d.party_company_id=? AND d.id=? AND ${sourceEligible}
 AND UPPER(COALESCE(d.status,'')) NOT IN ('','DRAFT','PENDING','FAILED','UNKNOWN_REVIEW_REQUIRED')
 AND date(d.issue_date) IS NOT NULL AND substr(d.issue_date,1,10)<=?
 AND c.deleted_at IS NULL AND c.is_active=1 AND UPPER(COALESCE(NULLIF(c.company_type,''),c.type,''))='CUSTOMER'
 AND (SELECT COUNT(*) FROM accounting_document_lines l WHERE l.main_company_slug=d.main_company_slug AND l.document_id=d.id)=?
 AND NOT EXISTS (SELECT 1 FROM accounting_document_lines l WHERE l.main_company_slug=d.main_company_slug AND l.document_id=d.id AND NOT EXISTS (
 SELECT 1 FROM json_each(?,'$.lines') j WHERE json_extract(j.value,'$.sourceDocumentId')=d.id AND json_extract(j.value,'$.sourceLineId')=l.id
 AND json_extract(j.value,'$.description')=l.description AND json_extract(j.value,'$.unit')=l.unit_code
 AND l.quantity>0 AND ABS(l.quantity*1000-ROUND(l.quantity*1000))<0.00001
 AND CAST(ROUND(l.quantity*1000) AS INTEGER)=CAST(ROUND(CAST(json_extract(j.value,'$.quantity') AS REAL)*1000) AS INTEGER)
 )))`;
 return {sql,args:[tenant,tenant,partyId,documentId,draft.issueDate,draft.lines.length,JSON.stringify(draft)]};
}
