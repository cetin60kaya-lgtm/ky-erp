// Freeze the exact server-side unread filter before any state mutation.
const familyOf=row=>/IRSALIYE|İRSALİYE|DISPATCH|DESPATCH/i.test(row?.document_type||"")?"INCOMING_DISPATCH":/FATURA|INVOICE|ARSIV|ARŞIV/i.test(row?.document_type||"")?"INCOMING_INVOICE":"";
export async function collectUnreadPlan({params,getPage,isCurrent,limit=2000}){
 if(!params.mainCompanySlug||params.readStatus!=="UNREAD"||!["INCOMING_INVOICE","INCOMING_DISPATCH"].includes(params.filter))throw Error("Okunmamış gelen belge filtresi gerekli.");
 const check=()=>{if(!isCurrent())throw Error("Firma veya filtre değişti; işlem durduruldu.");};
 const {page:ignoredPage,pageSize:ignoredSize,...scope}=params;
 // Omit pagination alone, never dates, search, direction or selected family.
 void ignoredPage;void ignoredSize;
 const read=async()=>{
  let total=null;const ids=new Set();
  for(let page=1;;page++){
   check();
   const response=await getPage({...scope,page,pageSize:100});check();
   if(!Array.isArray(response?.items)||!Number.isSafeInteger(response.total)||response.total<0||response.total>limit||response.page!==page||response.pageSize!==100)throw Error("Belge kapsamı doğrulanamadı; filtreyi daraltın.");
   if(total===null)total=response.total;
   if(total!==response.total||response.items.length!==Math.min(100,Math.max(0,total-(page-1)*100)))throw Error("Liste değişti; yeniden okuyun.");
   for(const row of response.items){
    if(typeof row.id!=="string"||!row.id||ids.has(row.id)||row.main_company_slug!==scope.mainCompanySlug||row.direction!=="INCOMING"||familyOf(row)!==scope.filter||(row.record_scope&&row.record_scope!=="OFFICIAL"))throw Error("Belge kapsamı çelişkili; işlem yapılmadı.");
    ids.add(row.id);
   }
   if(ids.size===total)return [...ids].sort();
  }
 };
 const a=await read(),b=await read();
 if(JSON.stringify(a)!==JSON.stringify(b))throw Error("Liste değişti; yeniden okuyun.");
 return a;
}
export async function applyUnreadPlan({ids,tenant,isCurrent,write}){
 let confirmed=0;
 for(const id of ids){
  if(!isCurrent())return {confirmed,total:ids.length,stopped:true};
  try{
   const raw=await write(id),r=raw?.ok===true?raw.data:raw;
   if(r?.mainCompanySlug!==tenant||r.id!==id||r.state!=="READ")return {confirmed,total:ids.length,stopped:true};
   confirmed++;
  }catch{return {confirmed,total:ids.length,stopped:true}}
 }
 return {confirmed,total:ids.length,stopped:false};
}
