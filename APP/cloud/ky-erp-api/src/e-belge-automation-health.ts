// Read-only Cloudflare D1 operational projection, not a second send queue.
// Never returns UBL, recipients, identifiers, provider credentials or payloads.
const PREP="ISNET_PROD_PREPARATION_V1",SEND="ISNET_PROD_SEND_CLAIM_V1";
export const AUTOMATION_HEALTH_LIMIT=500;
export const AUTOMATION_SEND_GRACE_MS=90000;
type Row={scope:string;draftId:unknown;status:unknown;expiresAt:unknown;reconcileState:unknown;version:unknown;currentVersion:unknown;draftState:unknown;dueDate:unknown;sourceRequired:unknown;sourceProof:unknown;kind:unknown;finalVerified:unknown;canonicalIntake:unknown;pdfVerified:unknown;sourceVerified:unknown};
const counts=()=>({validating:0,approval:0,queued:0,dispatched:0,reconciling:0,review:0,expired:0,complete:0});
export function projectAutomationHealth(rows:Row[],now:number,limit=AUTOMATION_HEALTH_LIMIT){
 if(rows.length>limit)return {state:"LIMIT_REACHED",counts:null,checkedAt:new Date(now).toISOString()};
 const c=counts(),seen=new Set<string>();
 const ordered=[...rows].sort((a,b)=>Number(b.scope===SEND)-Number(a.scope===SEND));
 for(const r of ordered){
  if(typeof r.draftId!=="string"||!r.draftId.trim()){c.review++;continue}
  if(seen.has(r.draftId))continue;
  if(r.scope!==SEND&&r.scope!==PREP){c.review++;continue}
  if(r.scope===PREP&&(r.currentVersion==null||r.draftState!=="CHECKED"||String(r.currentVersion)!==String(r.version)))continue;
  seen.add(r.draftId);
  const expiry=typeof r.expiresAt==="number"&&Number.isFinite(r.expiresAt)?r.expiresAt:0;
  if(r.scope===SEND){
   switch(r.status){
    case "READY":if(expiry<=now)c.expired++;else c.queued++;break;
    case "DISPATCHED":if(!expiry||expiry+AUTOMATION_SEND_GRACE_MS<=now)c.review++;else c.dispatched++;break;
    case "PROVIDER_ACCEPTED":
     if(r.reconcileState==="REVIEW_REQUIRED")c.review++;
     else if(r.reconcileState==="COMPLETE"){if(r.finalVerified===1&&r.canonicalIntake===1&&r.pdfVerified===1&&(!r.sourceProof||r.sourceVerified===1))c.complete++;else c.review++}
     else c.reconciling++;
     break;
    case "EXPIRED_REVIEW_REQUIRED":c.expired++;break;
    default:c.review++;
   }
  }else if(expiry<=now)c.expired++;
  else if(r.status==="QUEUED"||r.status==="VALIDATING")c.validating++;
  else if(r.status==="READY_FOR_APPROVAL"&&r.kind!=="E_ARSIV"&&!r.dueDate&&(!r.sourceRequired||r.sourceProof))c.approval++;
  else c.review++;
 }
 return {state:"VERIFIED",counts:c,checkedAt:new Date(now).toISOString()};
}
export async function readAutomationHealth(db:Pick<D1Database,"prepare">,tenant:string,now=Date.now()){
 if(!tenant||tenant!==tenant.trim().toLowerCase())throw Error("AUTOMATION_SCOPE_REQUIRED");
 // CASE protects JSON functions from malformed legacy data. Fetch metadata only.
 const r=await db.prepare(`WITH j AS (
  SELECT scope,main_company_slug,CASE WHEN json_valid(data) THEN data ELSE '{}' END v
  FROM json_store WHERE main_company_slug=? AND scope IN (?,?)
 )
 SELECT j.scope,json_extract(j.v,'$.draftId') draftId,json_extract(j.v,'$.status') status,
 json_extract(j.v,'$.expiresAt') expiresAt,json_extract(j.v,'$.reconcile.state') reconcileState,
 json_extract(j.v,'$.version') version,d.version currentVersion,d.state draftState,
 CASE WHEN json_valid(d.payload) THEN json_extract(d.payload,'$.dueDate') END dueDate,
 CASE WHEN json_valid(d.payload) THEN json_extract(d.payload,'$.sourceReconciliationRequired') END sourceRequired,
 json_extract(j.v,'$.sourceProofSha256') IS NOT NULL sourceProof,json_extract(j.v,'$.kind') kind,
 CASE WHEN json_extract(j.v,'$.kind')='E_ARSIV' THEN json_extract(j.v,'$.reconcile.archiveFinalReported')=1 AND json_extract(j.v,'$.reconcile.xmlVerified')=1 ELSE json_extract(j.v,'$.reconcile.provider1300Reported')=1 AND json_extract(j.v,'$.reconcile.xmlVerified')=1 END finalVerified,
 json_extract(j.v,'$.reconcile.canonicalIntake') canonicalIntake,
 json_extract(j.v,'$.reconcile.pdfState')='VERIFIED' AND json_extract(j.v,'$.reconcile.qrVerified')=1 AND json_extract(j.v,'$.reconcile.canonicalPdf')=1 pdfVerified,
 json_extract(j.v,'$.reconcile.sourceRelationVerified') sourceVerified
 FROM j LEFT JOIN accounting_document_drafts d ON d.main_company_slug=j.main_company_slug AND d.id=json_extract(j.v,'$.draftId')
 LIMIT ?`).bind(tenant,PREP,SEND,AUTOMATION_HEALTH_LIMIT+1).all<Row>();
 if(!r.success||!Array.isArray(r.results))throw Error("AUTOMATION_HEALTH_READ_FAILED");
 return projectAutomationHealth(r.results,now);
}
