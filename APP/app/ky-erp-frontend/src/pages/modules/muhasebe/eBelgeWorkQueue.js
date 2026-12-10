// Read-only candidates, never authority to reserve, approve or send an official document.
const text=v=>typeof v==="string"&&v.trim().length>0;
function verifiedWork(row){
 return Boolean(row&&row.companyType==="CUSTOMER"&&row.companyCardRole==="CUSTOMER"&&text(row.companyId)&&text(row.id)&&row.xmlPending===false&&row.workLifecycle?.review===false&&row.workLifecycle?.active===true&&row.workLifecycle.state!=="BILLED");
}
export function canPrepareDispatch(row){
 return verifiedWork(row)&&Array.isArray(row.workLifecycle.units)&&row.workLifecycle.units.some(u=>typeof u.unshipped==="number"&&Number.isFinite(u.unshipped)&&u.unshipped>0);
}
export function invoicePreparationCandidates(row){
 if(!verifiedWork(row)||row.workLifecycle.awaitingInvoice!==true||!Array.isArray(row.invoiceCandidates)||!Array.isArray(row.workLifecycle.invoiceCandidateIds)||!Array.isArray(row.outgoingDispatchIds))return [];
 const known=new Set(row.workLifecycle.invoiceCandidateIds.filter(text)),linked=new Set(row.outgoingDispatchIds.filter(text)),seen=new Set();
 return row.invoiceCandidates.filter(c=>{
  if(!c||c.reservationState!=="AVAILABLE"||!text(c.documentId)||!known.has(c.documentId)||!linked.has(c.documentId)||seen.has(c.documentId))return false;
  seen.add(c.documentId);return true;
 });
}
