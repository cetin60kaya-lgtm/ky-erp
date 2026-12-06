import {approvalSnapshot} from "./eBelgeBulkApproval.js";

// Read a bounded, fresh, tenant-scoped selection; no financial write here.
export async function collectOperationPlan({tenant,currentTenant,getPage,isActive=()=>true,excludedIds=[],includeRecovery=true}){
 const excluded=new Set(excludedIds),seen=new Set(),readIds=new Set(),items=[];
 const check=()=>{if(!tenant||currentTenant()!==tenant||!isActive())throw Error("Firma veya ekran değişti; işlem hazırlanmadı.")};
 for(const [filter,recovery] of [["APPROVAL_WAIT",false],...(includeRecovery?[["FINANCE_REVIEW",true]]:[])]){
  let total=null,read=0;
  for(let page=1;page<=10;page++){
   check();
   const response=await getPage({mainCompanySlug:tenant,filter,page,pageSize:50,sortBy:"DATE",sortDirection:"DESC"});
   check();
   const rows=response?.items,n=Number(response?.total);
   if(!Array.isArray(rows)||!Number.isSafeInteger(n)||n<0||n>500||(total!==null&&total!==n))throw Error("Liste değişti veya 500 kayıt sınırını aştı; güncel listeyi kontrol edin.");
   total=n;read+=rows.length;
   if(read>total||(!rows.length&&read<total))throw Error("Belge listesi tam okunamadı.");
   for(const row of rows){if(!row?.id||readIds.has(row.id))throw Error("Belge listesi değişti; yeni işlem hazırlanmadı.");readIds.add(row.id)}
   for(const item of approvalSnapshot(rows,recovery)){
    if(seen.has(item.id))throw Error("Belge listesi değişti; yeni işlem hazırlanmadı.");
    seen.add(item.id);
    if(!excluded.has(item.id))items.push(item);
   }
   if(read===total)break;
   if(page===10)throw Error("Liste tam okunamadı.");
  }
 }
 check();return items;
}
