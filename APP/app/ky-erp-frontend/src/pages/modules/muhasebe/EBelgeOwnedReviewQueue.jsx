import {useEffect,useState} from "react";
import {getEBelgePool} from "../../../services/eBelgeApi";
import {canonicalCompanySlug} from "../../../utils/companyIdentity";
import {getApiActiveMainCompanySlug} from "../../../utils/api";
import {isDispatchDocument,isFinancialDocument,reviewLabels} from "./eBelgeReviewOwnership.js";

// Same canonical document, no second intake, no write or automatic approval.
export default function EBelgeOwnedReviewQueue({activeMainCompany,owner,physicalRouting="",openDocument,title}){
 const slug=canonicalCompanySlug(activeMainCompany),[open,setOpen]=useState(false),[page,setPage]=useState(1),[reload,setReload]=useState(0),[result,setResult]=useState(null),[error,setError]=useState("");
 const key=[slug,owner,physicalRouting,page,reload].join(":");
 const data=result?.key===key?result.data:null;
 useEffect(()=>{
  if(!open||!slug)return;
  let live=true;setError("");
  getEBelgePool({mainCompanySlug:slug,filter:"ALL",reviewOwner:owner,physicalRouting,page,pageSize:20},{forceFresh:true}).then(value=>{
   if(!live)return;
   if(canonicalCompanySlug(value?.mainCompanySlug)!==slug||value.reviewOwner!==owner||value.physicalRouting!==physicalRouting||value.filterKey!=="ALL"||!Array.isArray(value.items)||!Number.isSafeInteger(Number(value.total)))throw Error("Belge kontrol kapsamı doğrulanamadı.");
   setResult({key,data:value});
  }).catch(e=>{if(live){setResult(null);setError(e.message||"Kontroller okunamadı.")}});
  return()=>{live=false};
 },[open,slug,owner,physicalRouting,page,reload,key]);
 function inspect(row){
  if(!data||getApiActiveMainCompanySlug()!==slug)return;
  openDocument?.(row);
 }
 return <section className="ebo-workspace" aria-label={title}>
  <div className="ebo-heading"><h3>{title}</h3><button type="button" onClick={()=>setOpen(v=>!v)}>{open?"Listeyi Kapat":"Kontrolleri Göster"}</button></div>
  {open&&<><div className="ebo-actions"><button type="button" onClick={()=>setReload(v=>v+1)}>Yenile</button><span>{data?data.total+" belge":"Liste doğrulanıyor"}</span></div>
   {error?<p role="alert">{error}</p>:!data?<p role="status">Belge kontrolleri okunuyor…</p>:<>
    <div className="ebo-table-scroll"><table className="ebo-draft-table"><thead><tr><th>Belge</th><th>Tür</th><th>Kontrol</th><th>İşlem</th></tr></thead><tbody>{data.items.map(row=><tr key={row.id}>
     <td data-label="Belge">{row.document_no||"Belge numarası yok"}</td><td data-label="Tür">{row.direction==="INCOMING"?"Gelen":"Giden"} {isDispatchDocument(row.document_type)?"irsaliye":isFinancialDocument(row.document_type)?"fatura":"belge"}</td>
     <td data-label="Kontrol">{reviewLabels(row).map(x=>x.label+" · "+x.count).join(" / ")}</td>
     <td data-label="İşlem"><button type="button" onClick={()=>inspect(row)}>Belgeyi Aç</button></td>
    </tr>)}</tbody></table></div>
    {!data.items.length&&<p>Bu kapsamda açık kontrol yok.</p>}
    <div className="ebo-actions"><button type="button" disabled={page<=1} onClick={()=>setPage(v=>v-1)}>Önceki</button><span>{page}. sayfa</span><button type="button" disabled={page*data.pageSize>=data.total} onClick={()=>setPage(v=>v+1)}>Sonraki</button></div>
   </>}
  </>}
 </section>;
}
