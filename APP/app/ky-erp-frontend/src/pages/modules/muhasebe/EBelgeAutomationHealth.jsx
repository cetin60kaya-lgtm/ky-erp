import {useEffect,useState} from "react";
import {apiGet} from "../../../utils/api";
import {canonicalCompanySlug} from "../../../utils/companyIdentity";
const metrics=[["validating","Doğrulama sırası"],["approval","Son onay adayı"],["queued","Gönderim kuyruğu"],["dispatched","Sağlayıcı yanıtı"],["reconciling","XML / PDF mutabakatı"],["review","İnceleme gerekli"],["expired","Süresi dolan"],["complete","Belge ve PDF doğrulandı"]];
export default function EBelgeAutomationHealth({slug,onOpenQueue}){
 const [view,setView]=useState(null),[refresh,setRefresh]=useState(0);
 useEffect(()=>{
  let live=true,running=false;
  const read=async()=>{if(!slug||running||document.visibilityState==="hidden")return;running=true;try{
   const raw=await apiGet("/e-belge/operator-automation-health",{mainCompanySlug:slug},{forceFresh:true,timeoutMs:12000});
   const v=raw?.ok===true?raw.data:raw?.data??raw;
   if(canonicalCompanySlug(v?.mainCompanySlug)!==slug||!["VERIFIED","LIMIT_REACHED"].includes(v.state)||!Number.isFinite(Date.parse(v.checkedAt)))throw Error("scope");
   if(v.state==="VERIFIED"&&!metrics.every(([k])=>Number.isSafeInteger(v.counts?.[k])&&v.counts[k]>=0))throw Error("counts");
   if(live)setView(v);
  }catch{if(live)setView({state:"UNAVAILABLE",counts:null})}finally{running=false}};
  void read();const timer=setInterval(()=>void read(),60000);const wake=()=>void read();document.addEventListener("visibilitychange",wake);window.addEventListener("online",wake);
  return()=>{live=false;clearInterval(timer);document.removeEventListener("visibilitychange",wake);window.removeEventListener("online",wake)};
 },[slug,refresh]);
 return <section className="eb-rev3-panel eb-rev3-wide"><header><h3>İşNet · İşlem sağlığı</h3><button type="button" onClick={()=>setRefresh(v=>v+1)}>Yenile</button></header>
 <p role="status">{!view?"İş kuyruğu doğrulanıyor…":view.state==="LIMIT_REACHED"?"Kayıt sınırı aşıldı; toplamlar doğrulanmadı.":view.state!=="VERIFIED"?"İş kuyruğu okunamadı; sayı bilinmiyor.":"Güncel D1 işlem günlüğü · tüm dönem · "+new Date(view.checkedAt).toLocaleTimeString("tr-TR",{timeZone:"Europe/Istanbul"})}</p>
 <div className="eb-rev3-metrics">{metrics.map(([k,label])=><div className={"eb-rev3-metric "+(["review","expired"].includes(k)?"amber":"")} key={k}><span>{label}</span><strong>{view?.state==="VERIFIED"?view.counts[k].toLocaleString("tr-TR"):"—"}</strong></div>)}</div>
 <p>Sonucu belirsiz belge tekrar gönderilmez. Bu sayaçlar gönderim onayı veya Drive arşiv kabulü değildir.</p><button type="button" onClick={onOpenQueue}>Gönderim Takibini Aç</button></section>;
}
