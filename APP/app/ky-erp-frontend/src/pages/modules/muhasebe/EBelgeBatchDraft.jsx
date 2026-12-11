import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {apiPost} from "../../../utils/api";
import {canonicalCompanySlug} from "../../../utils/companyIdentity";
import "./eBelgeOperator.css";
const MAX=10;
export default function EBelgeBatchDraft({slug,candidates,onClose,onOpenReviewDrafts}){
 const ref=useRef(null),live=useRef(true),lock=useRef(false);
 const [selected,setSelected]=useState([]),[scenario,setScenario]=useState(""),[busy,setBusy]=useState(false),[results,setResults]=useState([]),[finished,setFinished]=useState(false);
 useEffect(()=>{live.current=true;const el=ref.current,previous=document.activeElement;if(el&&!el.open)el.showModal();return()=>{live.current=false;if(el?.open)el.close();if(previous instanceof HTMLElement&&previous.isConnected)previous.focus()}},[]);
 const toggle=id=>setSelected(old=>old.includes(id)?old.filter(x=>x!==id):old.length<MAX?[...old,id]:old);
 async function prepare(){
  if(lock.current||finished||!selected.length||!["TEMELFATURA","TICARIFATURA"].includes(scenario))return;
  const items=candidates.filter(c=>selected.includes(c.documentId));
  if(items.length!==selected.length||items.length>MAX)return;
  lock.current=true;setBusy(true);setResults([]);
  try{
   for(const item of items){
    if(!live.current)break;
    const id=crypto.randomUUID();
    try{
     const raw=await apiPost("/e-belge/operator-source-invoice-draft",{mainCompanySlug:slug,id,partyId:item.partyId,documentId:item.documentId,scenario,currency:"TRY",confirmInternalDraft:true});
     const r=raw?.ok===true?raw.data:raw?.data??raw;
     if(canonicalCompanySlug(r?.mainCompanySlug)!==slug||r?.draftId!==id||r?.state!=="DRAFT"||r?.sendAllowed!==false)throw Error("Taslak yanıtı doğrulanamadı.");
     if(live.current)setResults(old=>[...old,{...item,state:"CREATED"}]);
    }catch{
     if(live.current)setResults(old=>[...old,{...item,state:"REVIEW_REQUIRED"}]);
     break; // Unknown transport outcome: stop, never replay automatically.
    }
   }
  }finally{lock.current=false;if(live.current){setBusy(false);setFinished(true)}}
 }
 return createPortal(<dialog ref={ref} className="ebo-history-modal ebo-batch-modal" aria-labelledby="batch-source-title" onCancel={e=>{e.preventDefault();if(!lock.current)onClose()}}><div className="ebo-history-shell ebo-workspace">
 <header className="ebo-heading"><h3 id="batch-source-title">Toplu Fatura Taslağı Hazırla</h3><button type="button" disabled={busy} onClick={onClose}>Kapat / Listeyi Yenile</button></header>
 <p>En fazla {MAX} doğrulanmış giden irsaliye seçin. Her belge ayrı iç taslak olur. Fiyat ve KDV bilinmediğinden sıfır yer tutucuyla kaydedilir; iç onay ve resmî gönderim engellenir.</p>
 <label>Normal fatura senaryosu · seçilen tüm belgeler için<select value={scenario} disabled={busy||finished} onChange={e=>setScenario(e.target.value)}><option value="">Seçin</option><option value="TICARIFATURA">Ticari fatura</option><option value="TEMELFATURA">Temel fatura</option></select></label>
 <p>Para birimi: TRY. Bu seçime uymayan belgeyi toplu hazırlamaya dahil etmeyin.</p>
 <div className="ebo-actions"><button type="button" disabled={busy||finished} onClick={()=>setSelected(candidates.slice(0,MAX).map(c=>c.documentId))}>İlk {MAX} Adayı Seç</button><button type="button" disabled={busy||finished} onClick={()=>setSelected([])}>Seçimi Temizle</button><span>{selected.length}/{MAX} seçili</span></div>
 <div className="ebo-batch-list">{candidates.map(c=><label key={c.documentId} className="ebo-batch-choice"><input type="checkbox" checked={selected.includes(c.documentId)} disabled={busy||finished||(!selected.includes(c.documentId)&&selected.length>=MAX)} onChange={()=>toggle(c.documentId)}/><span>{c.partyName} · {c.documentNo||"Doğrulanmış sevk"}</span></label>)}</div>
 {results.length>0&&<div role="status">{results.map(r=><p key={r.documentId}>{r.documentNo||r.partyName} · {r.state==="CREATED"?"İç taslak kaydedildi; fiyat/KDV bekliyor":"Sonuç doğrulanamadı veya kaynak değişti. Taslakları kontrol edin; kalanlar başlatılmadı."}</p>)}</div>}
 <footer className="ebo-batch-footer"><button type="button" className="ebo-primary-action" disabled={busy||finished||!selected.length||!scenario} onClick={()=>void prepare()}>{busy?"Taslaklar hazırlanıyor…":finished?"İşlem sona erdi":selected.length+" iç taslağı oluştur (gönderim yok)"}</button>{finished&&results.length>0&&onOpenReviewDrafts&&<button type="button" onClick={onOpenReviewDrafts}>Fiyat / KDV bekleyen taslakları aç</button>}</footer>
 </div></dialog>,document.body);
}
