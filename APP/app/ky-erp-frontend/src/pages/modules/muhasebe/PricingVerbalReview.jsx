import {useEffect,useState,useRef} from "react";
import {apiGet,apiPost} from "../../../utils/api";
import {displayPrice} from "./pricingWorkspaceCore.js";
import PricingInvoiceComparison from "./PricingInvoiceComparison.jsx";
const unwrap=r=>r?.data?.data??r?.data??r;
export default function PricingVerbalReview({tenant,job,history,reload}){
 const [written,setWritten]=useState([]);
 const [references,setReferences]=useState([]),[globalIssues,setGlobalIssues]=useState([]);
 const [data,setData]=useState(null),[selected,setSelected]=useState(""),[note,setNote]=useState(""),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [refresh,setRefresh]=useState(0),guard=useRef(false);
 const path="/muhasebe/pricing/cases/"+encodeURIComponent(job.id);
 useEffect(()=>{
  let canceled=false;setData(null);setWritten([]);setReferences([]);setGlobalIssues([]);
  apiGet(path+"/verbal-reviews",{mainCompanySlug:tenant},{forceFresh:true}).then(r=>{if(canceled)return;const d=unwrap(r);if(!Array.isArray(d?.items))throw Error("Yetki teyit geçmişi doğrulanamadı.");setData(d.items);setWritten(Array.isArray(d.written)?d.written:[]);setReferences(Array.isArray(d.references)?d.references:[]);setGlobalIssues(Array.isArray(d.issues)?d.issues:[]);}).catch(e=>{if(!canceled)setError(e?.message||"Yetki teyitleri okunamadı.");});
  return()=>{canceled=true;};
 },[path,tenant,reload,refresh]);
 const declarations=history.filter(h=>h.kind==="PHONE_DECLARATION"&&["PRICE_APPROVED","PRICE_REJECTED","ASSIGNED"].includes(h.outcome));
 const statuses=new Map((data??[]).map(r=>[r.eventId,r]));
 async function save(){
  if(guard.current||!selected||!confirmed||note.trim().length<10)return;
  guard.current=true;setBusy(true);setError("");
  try{
   const d=unwrap(await apiPost(path+"/verbal-declarations/"+encodeURIComponent(selected)+"/approve?mainCompanySlug="+encodeURIComponent(tenant),{mainCompanySlug:tenant,sourceNote:note.trim()}));
   if(!d?.id||d.event_id!==selected)throw Error("Görüşme teyidi doğrulanamadı.");
   setSelected("");setNote("");setConfirmed(false);setRefresh(v=>v+1);
  }catch(e){setError(e?.message||"Görüşme teyidi kaydedilemedi.");}
  finally{guard.current=false;setBusy(false);}
 }

 return <section className="prw-panel"><h3>Son fiyat referansı ve görüşme teyidi</h3><p>Fiyat kabulü, fiyat reddi ve sözlü atama ayrı tutulur. Bu teyit üretim ataması veya resmî belge oluşturmaz.</p>{error?<p role="alert">{error}</p>:null}
 {globalIssues.length?<p role="alert">{globalIssues.join(" · ")}</p>:null}
 {data?<div className="prw-scroll"><table><thead><tr><th>Kapsam / adet</th><th>Son taslak</th><th>Teyitli fiyat referansı</th><th>Karar veren</th><th>Durum</th></tr></thead><tbody>{references.map((r,i)=><tr key={i}><td>{r.scope.specification} · {r.scope.season} · {r.scope.minQty}–{r.scope.maxQty} {r.scope.unit} · KDV {r.scope.tax==="INCLUDED"?"dahil":"hariç"}</td><td>{r.latestDraft?displayPrice(r.latestDraft.amount)+" "+r.scope.currency:"—"}</td><td>{r.reference?displayPrice(r.reference.amount)+" "+r.scope.currency:"—"}</td><td>{r.reference?.priceApprovedBy||"—"}</td><td>{r.reference?(r.reference.channel==="MAIL"?"Yazılı fiyat teyidi":"Sözlü fiyat teyidi"):r.issues.length?r.issues.join(" · "):"Onaylı fiyat yok"}</td></tr>)}</tbody></table>{!references.length?<p>Fiyat referansı bulunamadı.</p>:null}</div>:null}
 <div className="prw-scroll"><table><thead><tr><th>Tur / tarih</th><th>Sonuç</th><th>Yetki teyidi</th><th>İşlem</th></tr></thead><tbody>{declarations.map(h=>{const s=statuses.get(h.id);return <tr key={h.id}><td>{h.round_number} · {h.occurred_at}</td><td>{h.outcome}</td><td>{s?.status==="ROLE_REVIEW_CONFIRMED"?"Tarihli rol teyidi mevcut":s?.status==="ROLE_REVIEW_REQUIRED"?"Tekrar inceleme gerekli":data?"Teyit bekliyor":"Okunuyor / teyitsiz"}</td><td><button type="button" disabled={busy||!data||Boolean(s?.reviewId)} onClick={()=>{setSelected(h.id);setNote("");setConfirmed(false);setError("");}}>Teyit et</button></td></tr>;})}</tbody></table></div>
 {selected?<div className="prw-form"><label>Görüşme teyit açıklaması<textarea rows={3} maxLength={4000} value={note} disabled={busy} onChange={e=>{setNote(e.target.value);setConfirmed(false);}}/></label><label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> Gerçek görüşme ve fiyat kararını kontrol ettim.</label><button type="button" disabled={busy||!confirmed||note.trim().length<10} onClick={()=>void save()}>Teyidi Kaydet</button><button type="button" disabled={busy} onClick={()=>setSelected("")}>Vazgeç</button></div>:null}
 {written.length?<div className="prw-scroll"><h4>Yazılı kararlar ve fiyatsız atamalar</h4><table><thead><tr><th>Tarih</th><th>Karar</th><th>Adet</th><th>Fiyat</th><th>Yetki</th></tr></thead><tbody>{written.map(w=><tr key={w.id}><td>{w.occurredAt}</td><td>{w.outcome==="ASSIGNED_UNPRICED"?"Fiyatsız atama":w.outcome}</td><td>{w.quantity}</td><td>{w.amount===null?"Fiyat bekliyor":displayPrice(w.amount)}</td><td>{w.status==="ROLE_REVIEW_CONFIRMED"?"Teyitli":"İnceleme"}</td></tr>)}</tbody></table></div>:null}
 {data?<PricingInvoiceComparison key={JSON.stringify(references)} tenant={tenant} job={job} references={references}/>:null}
 </section>;
}
