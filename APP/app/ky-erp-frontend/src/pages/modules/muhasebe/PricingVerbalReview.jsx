import {useEffect,useState,useRef} from "react";
import {apiGet,apiPost} from "../../../utils/api";
const unwrap=r=>r?.data?.data??r?.data??r;
export default function PricingVerbalReview({tenant,job,history,reload}){
 const [data,setData]=useState(null),[selected,setSelected]=useState(""),[note,setNote]=useState(""),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [refresh,setRefresh]=useState(0),guard=useRef(false);
 const path="/muhasebe/pricing/cases/"+encodeURIComponent(job.id);
 useEffect(()=>{
  let canceled=false;
  apiGet(path+"/verbal-reviews",{mainCompanySlug:tenant},{forceFresh:true}).then(r=>{if(canceled)return;const d=unwrap(r);if(!Array.isArray(d?.items))throw Error("Yetki teyit geçmişi doğrulanamadı.");setData(d.items);}).catch(e=>{if(!canceled)setError(e?.message||"Yetki teyitleri okunamadı.");});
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
 if(!declarations.length)return null;
 return <section className="prw-panel"><h3>Görüşme ve fiyat yetkisi teyidi</h3><p>Fiyat kabulü, fiyat reddi ve sözlü atama ayrı tutulur. Bu teyit üretim ataması veya resmî belge oluşturmaz.</p>{error?<p role="alert">{error}</p>:null}
 <div className="prw-scroll"><table><thead><tr><th>Tur / tarih</th><th>Sonuç</th><th>Yetki teyidi</th><th>İşlem</th></tr></thead><tbody>{declarations.map(h=>{const s=statuses.get(h.id);return <tr key={h.id}><td>{h.round_number} · {h.occurred_at}</td><td>{h.outcome}</td><td>{s?.status==="ROLE_REVIEW_CONFIRMED"?"Tarihli rol teyidi mevcut":s?.status==="ROLE_REVIEW_REQUIRED"?"Tekrar inceleme gerekli":data?"Teyit bekliyor":"Okunuyor / teyitsiz"}</td><td><button type="button" disabled={busy||!data||Boolean(s?.reviewId)} onClick={()=>{setSelected(h.id);setNote("");setConfirmed(false);setError("");}}>Teyit et</button></td></tr>;})}</tbody></table></div>
 {selected?<div className="prw-form"><label>Görüşme teyit açıklaması<textarea rows={3} maxLength={4000} value={note} disabled={busy} onChange={e=>{setNote(e.target.value);setConfirmed(false);}}/></label><label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> Gerçek görüşme ve fiyat kararını kontrol ettim.</label><button type="button" disabled={busy||!confirmed||note.trim().length<10} onClick={()=>void save()}>Teyidi Kaydet</button><button type="button" disabled={busy} onClick={()=>setSelected("")}>Vazgeç</button></div>:null}
 </section>;
}
