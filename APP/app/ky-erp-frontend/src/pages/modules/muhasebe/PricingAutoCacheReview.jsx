import {useState,useRef} from "react";
import {apiGet,apiPost} from "../../../utils/api";
const unwrap=r=>r?.data?.data??r?.data??r;
const kinds={TABLE_CANDIDATE:"Tablo adayı",ATTACHMENT_REVIEW:"Ek incelemesi",TEXT_REVIEW:"Metin incelemesi"};
export default function PricingAutoCacheReview({tenant,account,onInspect}){
 const [data,setData]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[confirmed,setConfirmed]=useState(false);
 const guard=useRef(false),path="/mail/accounts/"+encodeURIComponent(account)+"/pricing-cache-review";
 async function load(change){
  if(guard.current)return;
  guard.current=true;setBusy(true);setError("");
  try{
   if(change!==undefined){const d=unwrap(await apiPost(path+"/approve?mainCompanySlug="+encodeURIComponent(tenant),{mainCompanySlug:tenant,enabled:change}));if(d?.accountId!==account||d.enabled!==change)throw Error("Ayar doğrulanamadı.");setConfirmed(false);}
   const d=unwrap(await apiGet(path,{mainCompanySlug:tenant},{forceFresh:true}));if(d?.accountId!==account||d.source!=="LOCAL_CACHE"||!Array.isArray(d.rows))throw Error("Kuyruk kapsamı doğrulanamadı.");setData(d);
  }catch(e){setError(e?.message||"Otomatik inceleme durumu okunamadı.");setData(null);}
  finally{guard.current=false;setBusy(false);}
 }
 return <section className="prw-panel"><h3>Otomatik fiyat kaynak incelemesi</h3><p>Mevcut ERP arşivi, son üç hafta içi günü ve önceden indekslenen değişen kaynaklar. Yeni Outlook izni istemez; Graph senkronu ayrı. Hiçbir fiyat, onay veya gönderim üretmez.</p>
 <button type="button" disabled={busy} onClick={()=>void load()}>Kuyruk durumunu getir / yenile</button>{error?<p role="alert">{error}</p>:null}{busy?<p role="status">İşleniyor…</p>:null}
 {data?<><p>{data.enabled?"Etkin — mevcut cron ile taranır":"Kapalı"} · Sağlayıcı arşivi tamlığı teyitsiz.</p>
 {data.canManage?<><label><input type="checkbox" disabled={busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Bu hesap için otomatik önbellek incelemesi ayarını değiştirmeyi onaylıyorum.</label><button type="button" disabled={busy||!confirmed} onClick={()=>void load(!data.enabled)}>{data.enabled?"Otomatik incelemeyi durdur":"Otomatik incelemeyi etkinleştir"}</button></>:null}
 <div className="prw-scroll"><table><thead><tr><th>Klasör</th><th>Son inceleme</th><th>Durum</th></tr></thead><tbody>{data.folders.map(f=><tr key={f.id}><td>{f.name}</td><td>{f.lastScanAt||"Henüz yok"}</td><td>{!f.enabled?"Senkron kapalı":f.error||"İnceleme"}</td></tr>)}</tbody></table></div>
 {data.enabled?<div className="prw-scroll"><table><thead><tr><th>Konu</th><th>Tür</th><th>Satır</th><th>İşlem</th></tr></thead><tbody>{data.rows.map(m=><tr key={m.id}><td>{m.subject||"(Konusuz)"}</td><td>{kinds[m.review_kind]||"İnceleme"}</td><td>{m.row_count}</td><td><button type="button" disabled={busy} onClick={()=>onInspect(m)}>İncele</button></td></tr>)}</tbody></table>{!data.rows.length?<p>Güncel aday bulunamadı.</p>:null}{data.truncated?<p>İlk 100 aday gösteriliyor; toplu tarih taraması kullanılabilir.</p>:null}</div>:null}</>:null}
 </section>;
}
