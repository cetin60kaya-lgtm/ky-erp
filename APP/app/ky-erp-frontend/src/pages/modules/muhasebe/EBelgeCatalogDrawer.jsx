import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {Search,X,Plus,ChevronRight} from "lucide-react";
import "./eBelgeCatalogDrawer.css";
const types=[["ALL","Tümü"],["MODEL","Modeller"],["PRODUCT","Ürünler"],["HISTORY","Geçmiş kalemler"]];
const labels={MODEL:"Model",PRODUCT:"Ürün",HISTORY:"Geçmiş fatura"};
const unitLabel=v=>({C62:"ADET",KGM:"KG",MTR:"METRE",MTK:"M²"}[v]||v||"—");
export default function EBelgeCatalogDrawer({partyName,lineNumber,selectedId,query,items,loading,error,onQuery,onClose,onSelect,onManual}){
 const dialog=useRef(null),search=useRef(null),[filter,setFilter]=useState("ALL"),[manual,setManual]=useState(false),[name,setName]=useState(""),[unit,setUnit]=useState("C62");
 useEffect(()=>{const el=dialog.current;if(!el)return;const previous=document.activeElement;if(!el.open)el.showModal();search.current?.focus();return()=>{if(el.open)el.close();if(previous instanceof HTMLElement&&previous.isConnected)previous.focus()}},[]);
 const visible=filter==="ALL"?items:items.filter(x=>x.origin===filter);
 return createPortal(<dialog ref={dialog} className="eb-catalog-drawer" aria-labelledby="eb-catalog-title" onCancel={e=>{e.preventDefault();onClose()}} onClick={e=>{if(e.target===e.currentTarget)onClose()}}>
  <div className="eb-catalog-shell"><header className="eb-catalog-head"><div><small>KALEM {lineNumber} · {partyName||"Cari seçilmedi"}</small><h2 id="eb-catalog-title">Model / Ürün Seç</h2></div><button type="button" aria-label="Kapat" onClick={onClose}><X size={20}/></button></header>
   <div className="eb-catalog-tools"><label className="eb-catalog-search"><Search size={18}/><input ref={search} value={query} onChange={e=>{setManual(false);onQuery(e.target.value)}} placeholder="Model kodu, ürün adı veya geçmiş kalem" aria-label="Katalog ara"/></label>
    <div className="eb-catalog-tabs" aria-label="Katalog türü">{types.map(([id,label])=><button key={id} type="button" aria-pressed={!manual&&filter===id} onClick={()=>{setFilter(id);setManual(false)}}>{label}</button>)}</div>
    <button className="eb-catalog-new" type="button" onClick={()=>{setName(query.trim());setManual(true)}}><Plus size={16}/> Yeni serbest ürün / hizmet kalemi</button>
   </div>
   {manual?<form className="eb-catalog-manual" onSubmit={e=>{e.preventDefault();if(name.trim())onManual({description:name.trim(),unit})}}><h3>Yeni kalem</h3><p>Yalnız bu belge taslağına eklenir. Kalıcı ürün kartı veya stok kaydı oluşturmaz.</p><label>Ürün / hizmet adı<input required maxLength={240} value={name} onChange={e=>setName(e.target.value)}/></label><label>Birim<select value={unit} onChange={e=>setUnit(e.target.value)}>{[["C62","ADET"],["KGM","KG"],["MTR","METRE"],["MTK","M²"]].map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><button className="eb-catalog-select" type="submit" disabled={!name.trim()}>Kaleme Ekle</button><button type="button" onClick={()=>setManual(false)}>Aramaya Dön</button></form>:<>
    <div className="eb-catalog-meta" role="status">{loading?"Aranıyor…":error?"Arama başarısız":query.trim().length<2?"En az iki karakter yazın":visible.length+" sonuç · dönen kayıtlar"}</div>
    {error&&<p className="eb-catalog-error" role="alert">{error}</p>}
    {!loading&&!error&&query.trim().length>=2&&visible.length===0&&<p className="eb-catalog-empty">Bu filtrede sonuç bulunamadı. Aramayı değiştirin.</p>}
    <div className="eb-catalog-list" aria-label="Arama sonuçları">{visible.map(item=><button key={item.id} type="button" className="eb-catalog-row" aria-pressed={item.id===selectedId} onClick={()=>onSelect(item)}><span className="eb-catalog-item"><strong>{item.description}</strong><small>{[labels[item.origin]||item.origin,item.modelCode||item.documentNo||item.code,item.origin==="MODEL"&&item.companyId===""?"Cari bağı eksik":""].filter(Boolean).join(" · ")}</small></span><span className="eb-catalog-unit">{unitLabel(item.unit)}</span><ChevronRight size={17}/></button>)}</div>
   </>}
   <footer className="eb-catalog-footer">Seçim yalnız açık belge kalemine uygulanır. Fiyat ve vergi ayrıca kontrol edilir.</footer>
  </div>
 </dialog>,document.body)
}
