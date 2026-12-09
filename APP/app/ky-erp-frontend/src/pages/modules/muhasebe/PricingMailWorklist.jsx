import {useEffect,useRef,useState} from "react";
import {apiGet} from "../../../utils/api";
import PricingAutoCacheReview from "./PricingAutoCacheReview.jsx";
const unwrap=r=>r?.data?.data??r?.data??r;
const kinds={TABLE_CANDIDATE:"Tablo adayı",ATTACHMENT_REVIEW:"Ek incelemesi",TEXT_REVIEW:"Metin incelemesi",NO_SIGNAL_REVIEW:"Belirsiz kaynak"};
export default function PricingMailWorklist({tenant,account,onInspect}){
  const [from,setFrom]=useState(""),[to,setTo]=useState(""),[result,setResult]=useState(null),[items,setItems]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const seq=useRef(0);
  useEffect(()=>()=>{seq.current+=1;},[]);
  async function scan(more=false){
    const token=++seq.current;setBusy(true);setError("");
    if(!more){setItems([]);setResult(null);}
    try{
      if(!more&&Boolean(from)!==Boolean(to))throw Error("İki tarih de girilmeli veya ikisi de boş bırakılmalı.");
      const p={mainCompanySlug:tenant,accountId:account,...(more?{from:result.window.from,to:result.window.to,beforeAt:result.next.at,beforeId:result.next.id}:from?{from,to}:{})};
      const d=unwrap(await apiGet("/mail/pricing-worklist",p,{forceFresh:true}));
      if(token!==seq.current)return;
      if(d?.accountId!==account||d.source!=="LOCAL_CACHE"||!Array.isArray(d.items)||!d.window)throw Error("Kaynak kapsamı doğrulanamadı.");
      setResult(d);setItems(old=>more?[...new Map([...old,...d.items].map(m=>[m.id,m])).values()]:d.items);
    }catch(e){if(token===seq.current)setError(e?.message||"Toplu inceleme başarısız.");}
    finally{if(token===seq.current)setBusy(false);}
  }
  return <section className="prw-panel">
    <PricingAutoCacheReview key={account} tenant={tenant} account={account} onInspect={onInspect}/>
    <h3>Toplu fiyat kaynak incelemesi</h3><p>Gelen, gönderilen ve özel fiyat klasörlerinin mevcut ERP arşivini birlikte tarar. Boş tarih: son üç iş günü (hafta içi). Gönderim, okundu değişikliği ve kesin fiyat kaydı yok.</p>
    <div className="prw-actions"><label>Başlangıç<input type="date" value={from} disabled={busy} onChange={e=>setFrom(e.target.value)}/></label><label>Bitiş<input type="date" value={to} disabled={busy} onChange={e=>setTo(e.target.value)}/></label><button type="button" disabled={busy} onClick={()=>void scan()}>Toplu tara</button></div>
    {error?<p role="alert">{error}</p>:null}{busy?<p role="status">Kaynaklar taranıyor…</p>:null}
    {result?<><p>{result.window.from} — {result.window.to} · {items.length} önbellek kaydı incelendi. Sağlayıcı arşivinin tamamlandığı doğrulanmadı.</p>
    {result.missingFolders?.length?<p>Eksik klasör: {result.missingFolders.join(", ")}</p>:null}
    {result.unknownDateCount>0?<p>Tarihi belirsiz {result.unknownDateCount} arşiv kaydı ayrıca incelenmeli.</p>:null}
    <div className="prw-scroll"><table><thead><tr><th>Klasör</th><th>Son tam senkron</th><th>Durum</th></tr></thead><tbody>{result.folders.map(f=><tr key={f.id}><td>{f.name}</td><td>{f.lastSuccessAt||"Teyitsiz"}</td><td>{!f.enabled?"Kapalı":f.pending?"Bekleyen / hata":"Durum kontrolü"}</td></tr>)}</tbody></table></div>
    <div className="prw-scroll"><table><thead><tr><th>Tarih</th><th>Konu</th><th>İnceleme</th><th>Model satırı</th><th>İşlem</th></tr></thead><tbody>{items.map(m=><tr key={m.id}><td>{m.occurredAt}</td><td>{m.subject||"(Konusuz)"}</td><td>{kinds[m.reviewKind]||"İnceleme"}</td><td>{m.rowCount}</td><td><button type="button" disabled={busy} onClick={()=>onInspect(m)}>Kaynağı incele</button></td></tr>)}</tbody></table></div>
    {result.next?<button type="button" disabled={busy} onClick={()=>void scan(true)}>Sonraki 10 kaydı incele</button>:<p>Bu tarih aralığındaki mevcut önbellek sayfalarının sonu. Yeni senkronizasyon ayrı kontrol edilir.</p>}</>:null}
  </section>;
}
