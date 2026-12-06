// One allowlisted document family, independent of the existing workflow/status filter.
export const invoiceTypeSql="(d.document_type LIKE '%FATURA%' OR d.document_type LIKE '%ARSIV%' OR d.document_type LIKE '%INVOICE%' OR d.document_type LIKE '%IADE%')";
const predicates={
  INCOMING_INVOICE:`d.direction='INCOMING' AND ${invoiceTypeSql}`,
  OUTGOING_INVOICE:`d.direction='OUTGOING' AND ${invoiceTypeSql}`,
  INCOMING_DISPATCH:"d.direction='INCOMING' AND d.document_type LIKE '%IRSALIYE%'",
  OUTGOING_DISPATCH:"d.direction='OUTGOING' AND d.document_type LIKE '%IRSALIYE%'",
};
export function poolDocumentFamily(value:unknown):{key:string;sql:string}|null{
 const key=String(value??"").trim().toUpperCase()||"ALL";
 if(key==="ALL")return{key,sql:"1=1"};
 if(!Object.hasOwn(predicates,key))return null;
 return{key,sql:predicates[key as keyof typeof predicates]};
}
export const poolFamilyStatsSql=`SELECT COUNT(*) total,
 COALESCE(SUM(CASE WHEN ${predicates.INCOMING_INVOICE} THEN 1 ELSE 0 END),0) incomingInvoices,
 COALESCE(SUM(CASE WHEN ${predicates.OUTGOING_INVOICE} THEN 1 ELSE 0 END),0) outgoingInvoices,
 COALESCE(SUM(CASE WHEN ${predicates.INCOMING_DISPATCH} THEN 1 ELSE 0 END),0) incomingDispatches,
 COALESCE(SUM(CASE WHEN ${predicates.OUTGOING_DISPATCH} THEN 1 ELSE 0 END),0) outgoingDispatches,
 COALESCE(SUM(CASE WHEN d.document_type LIKE '%IRSALIYE%' THEN 1 ELSE 0 END),0) dispatches,
 COALESCE(SUM(CASE WHEN d.status='POSTED' THEN 1 ELSE 0 END),0) posted
 FROM accounting_documents d WHERE d.main_company_slug=? AND d.deleted_at IS NULL`;
