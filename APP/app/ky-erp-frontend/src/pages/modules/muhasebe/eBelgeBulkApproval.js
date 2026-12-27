import {isFinancialDocument} from "./eBelgeReviewOwnership.js";
// A batch is a fixed user-approved list, never an open-ended query.
// No automatic retry; check actual posted state after an uncertain response.
export function approvalSnapshot(rows,recovery=false){
 const seen=new Set();
 return (rows||[]).filter(r=>r?.id&&isFinancialDocument(r.document_type)&&(recovery?r.status==="FINALIZE_RETRY":Number(r.approval_ready)===1)&&r.updated_at&&!r.posted_at&&r.status!=="POSTED"&&!seen.has(r.id)&&seen.add(r.id)).map(r=>({id:r.id,documentNo:r.document_no,version:r.updated_at,recovery,direction:r.direction,currency:r.currency,amount:Number(r.payable_total),tax:Number(r.tax_total)}));
}
export function approvalTotals(rows){
 const totals=new Map();
 for(const r of rows){const key=r.direction+":"+r.currency;const t=totals.get(key)||{direction:r.direction,currency:r.currency,count:0,amount:0,tax:0};t.count++;t.amount+=Number(r.amount)||0;t.tax+=Number(r.tax)||0;totals.set(key,t)}
 return [...totals.values()];
}
export async function runApprovalBatch(items,{tenant,currentTenant,finalize,read,onProgress=()=>{},isActive=()=>true}){
 const results=[];
 for(const row of items){
  if(!isActive()||currentTenant()!==tenant)break;
  let response,reason="";
  try{response=await finalize(row.id,{confirmed:true,expectedUpdatedAt:row.version,bulkApproval:true,bulkRecovery:row.recovery===true,mainCompanySlug:tenant});}
  catch(e){reason=e?.message||"İşlem yanıtı alınamadı."}
  if(currentTenant()!==tenant||!isActive()){results.push({...row,state:"UNKNOWN",reason:"Firma veya ekran değişti; belge durumunu okuyun."});onProgress([...results]);break}
  let actual;
  try{actual=await read(row.id,tenant)}catch(e){reason=reason||e?.message||"Belge durumu okunamadı."}
  const same=actual?.id===row.id&&actual?.main_company_slug===tenant;
  const posted=same&&actual.status==="POSTED"&&Boolean(actual.posted_at);
  const changed=same&&actual.updated_at!==row.version;
  const state=posted?(actual.postingEvidence&&actual.postingEvidence.state!=="RECORDED"?"REVIEW":response?.idempotent?"ALREADY_POSTED":"POSTED"):same&&["REVIEW_REQUIRED","INGESTED","READY_FOR_APPROVAL","FINALIZE_RETRY"].includes(actual.status)?"REVIEW":"UNKNOWN";
  results.push({...row,state,reason:posted&&state!=="REVIEW"?"":reason||(changed?"Belge değişti; yeniden inceleyin.":"Kesin kayıt doğrulanamadı.")});
  onProgress([...results]);
 }
 return results;
}
