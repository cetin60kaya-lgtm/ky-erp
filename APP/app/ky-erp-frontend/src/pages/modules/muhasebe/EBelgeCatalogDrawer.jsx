import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {Search,X,Plus,ChevronRight} from "lucide-react";
import "./eBelgeCatalogDrawer.css";
import {historicalPricePatch} from "./eBelgeHistoricalPrice.js";
const types=[["ALL","Tümü"],["MODEL","Modeller"],["PRODUCT","Ürünler"],["HISTORY","Geçmiş kalemler"]];
const labels={MODEL:"Model",PRODUCT:"Ürün",HISTORY:"Geçmiş fatura"};
const fmt=v=>v==null||v===""||!Number.isFinite(Number(v))?"—":Number(v).toLocaleString("tr-TR",{maximumFractionDigits:4});
const dateLabel=v=>/^\d{4}-\d{2}-\d{2}$/.test(v||"")?v.split("-").reverse().join("."):v||"—";
const currencyValue=(v,c)=>v==null||v===""?"—":fmt(v)+(c?" "+c:"");
const unitLabel=v=>({C62:"ADET",KGM:"KG",MTR:"METRE",MTK:"M²"}[v]||v||"—");
export default function EBelgeCatalogDrawer({partyName,partyTaxNo,lineNumber,selectedId,priceContext,query,items,loading,error,onQuery,onClose,onSelect,onManual}){
 const dialog=useRef(null),search=useRef(null),[filter,setFilter]=useState("ALL"),[manual,setManual]=useState(false),[name,setName]=useState(""),[unit,setUnit]=useState("C62");
 useEffect(()=>{const el=dialog.current;if(!el)return;const previous=document.activeElement;if(!el.open)el.showModal();search.current?.focus();return()=>{if(el.open)el.close();if(previous instanceof HTMLElement&&previous.isConnected)previous.focus()}},[]);
 const visible=filter==="ALL"?items:items.filter(x=>x.origin===filter);
 return createPortal(<dialog ref={dialog} className="eb-catalog-drawer" aria-labelledby="eb-catalog-title" onCancel={e=>{e.preventDefault();onClose()}} onClick={e=>{if(e.target===e.currentTarget)onClose()}}>
  <div className="eb-catalog-shell"><header className="eb-catalog-head"><div><small>KALEM {lineNumber} · {partyName||"Cari seçilmedi"}</small><h2 id="eb-catalog-title">Model / Ürün Seç</h2>{partyName&&<div className="eb-catalog-party-id">VKN / TCKN: <b>{partyTaxNo||"Kayıtlı değil"}</b></div>}</div><button type="button" aria-label="Kapat" onClick={onClose}><X size={20}/></button></header>
   <div className="eb-catalog-tools"><label className="eb-catalog-search"><Search size={18}/><input ref={search} value={query} onChange={e=>{setManual(false);onQuery(e.target.value)}} placeholder="Model kodu, ürün adı veya geçmiş kalem" aria-label="Katalog ara"/></label>
    <div className="eb-catalog-tabs" aria-label="Katalog türü">{types.map(([id,label])=><button key={id} type="button" aria-pressed={!manual&&filter===id} onClick={()=>{setFilter(id);setManual(false)}}>{label}</button>)}</div>
    <button className="eb-catalog-new" type="button" onClick={()=>{setName(query.trim());setManual(true)}}><Plus size={16}/> Yeni serbest ürün / hizmet kalemi</button>
   </div>
   {manual?<form className="eb-catalog-manual" onSubmit={e=>{e.preventDefault();if(name.trim())onManual({description:name.trim(),unit})}}><h3>Yeni kalem</h3><p>Yalnız bu belge taslağına eklenir. Kalıcı ürün kartı veya stok kaydı oluşturmaz.</p><label>Ürün / hizmet adı<input required maxLength={240} value={name} onChange={e=>setName(e.target.value)}/></label><label>Birim<select value={unit} onChange={e=>setUnit(e.target.value)}>{[["C62","ADET"],["KGM","KG"],["MTR","METRE"],["MTK","M²"]].map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><button className="eb-catalog-select" type="submit" disabled={!name.trim()}>Kaleme Ekle</button><button type="button" onClick={()=>setManual(false)}>Aramaya Dön</button></form>:<>
    <div className="eb-catalog-meta" role="status">{loading?"Aranıyor…":error?"Arama başarısız":!query.trim()&&!partyName?"Cari seçin veya arama yapın":!query.trim()?"Son satış kalemleri · "+visible.length+" kayıt":visible.length+" sonuç · dönen kayıtlar"}</div>
    {error&&<p className="eb-catalog-error" role="alert">{error}</p>}
    {!loading&&!error&&Boolean(query.trim()||partyName)&&visible.length===0&&<p className="eb-catalog-empty">Bu filtrede sonuç bulunamadı. Aramayı değiştirin.</p>}
    <div className="eb-catalog-list" aria-label="Arama sonuçları"><table className="eb-catalog-table"><thead><tr><th>Mal / Hizmet</th><th>Tarih / Belge</th><th>Miktar</th><th>Birim fiyat</th><th>KDV %</th><th>Kalem tutarı</th><th>İşlem</th></tr></thead><tbody>{visible.map(item=><tr key={item.id} className={item.id===selectedId?"eb-catalog-chosen":undefined}><td data-label="Mal / Hizmet"><span className="eb-catalog-item"><button className="eb-catalog-name-select" type="button" onClick={()=>onSelect(item)}>{item.description}</button><small>{[labels[item.origin]||item.origin,item.modelCode||item.code,item.origin==="MODEL"&&item.companyId===""?"Cari bağı eksik":""].filter(Boolean).join(" · ")}</small></span></td><td data-label="Tarih / Belge"><span className="eb-catalog-date">{dateLabel(item.issueDate)}<small>{item.documentNo||""}</small></span></td><td data-label="Miktar">{fmt(item.quantity)} <small>{unitLabel(item.unit)}</small></td><td data-label="Birim fiyat">{currencyValue(item.unitPrice,item.currency)}</td><td data-label="KDV %">{fmt(item.taxRate)}</td><td data-label="Kalem tutarı">{currencyValue(item.lineTotal,item.currency)}</td><td data-label="İşlem"><button type="button" aria-label={item.description+" kaleme aktar"} onClick={()=>onSelect(item)}>{item.id===selectedId?"Seçili · Aktar":"Kaleme Aktar"} <ChevronRight size={14}/></button>{item.origin==="HISTORY"&&priceContext?.invoice&&<button type="button" className="eb-catalog-price-action" disabled={!historicalPricePatch(item,priceContext,false)} title="Eski birim fiyat ve KDV oranını aktar; güncel oranı kontrol et" onClick={()=>onSelect(item,true)}>Fiyat + KDV Al</button>}</td></tr>)}</tbody></table></div>
   </>}
   <footer className="eb-catalog-footer">Kaleme Aktar yalnız ürün ve birimi alır. Fiyat + KDV Al geçmiş fiyatı ve oranı da aktarır; güncel fiyatı ve vergi oranını kontrol edin.</footer>
  </div>
 </dialog>,document.body)
}
