import { useEffect, useEffectEvent, useRef, useState } from "react";
import { apiGet, apiPost, apiPut, getApiActiveMainCompanySlug } from "../../../utils/api";
import { openModel360Card } from "../../../components/shared/model360Bridge";
import { model360PreviewUrl } from "../../imalat/productionModelLinkQueue";
import "./eBelgeInvoiceModelLink.css";

const dataOf = (response) => {
  if (!response || response.ok === false) throw Error(response?.error?.message || "İşlem tamamlanamadı.");
  return response.data ?? response;
};
export default function EBelgeInvoiceModelLink({ documentId, line, mainCompanySlug, onLinked, productionQueue = false, suggestions = [], onSaving }) {
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[view,setView]=useState(null);
  const [query,setQuery]=useState(""),[chosen,setChosen]=useState(""),[message,setMessage]=useState("");
  const [creating,setCreating]=useState(false),[name,setName]=useState(""),[note,setNote]=useState(""),[saved,setSaved]=useState(null);
  const operation=useRef(false);
  const contextSource=productionQueue?"imalat":"e-belge";
  const tenant=String(mainCompanySlug || "");
  const path="/e-belge/documents/"+encodeURIComponent(documentId)+"/lines/"+encodeURIComponent(line.id)+"/model";
  const checkTenant=()=>{if(!tenant||getApiActiveMainCompanySlug()!==tenant)throw Error("Ana firma değişti. Belgeyi yeniden açın.");};
  const load=async (term="", selectId="")=>{
    if(operation.current)return;
    operation.current=true;setOpen(true);setBusy(true);setMessage("");
    try{checkTenant();const d=dataOf(await apiGet(path,{mainCompanySlug:tenant,q:term},{forceFresh:true}));checkTenant();setView(d);
      const ranked=d.candidates.filter(card=>card.rank>0);
      const indexed=!term&&suggestions.length===1&&d.candidates.some(card=>card.id===suggestions[0].modelId)?suggestions[0].modelId:"";
      setChosen((selectId&&d.candidates.some(card=>card.id===selectId)?selectId:"")||indexed||(!term&&ranked.length&&(ranked.length===1||ranked[0].rank>ranked[1].rank)?ranked[0].id:""));}
    catch(e){setView(null);setMessage(e.message);}
    finally{operation.current=false;setBusy(false);}
  };
  const initialLoad=useEffectEvent(()=>{if(productionQueue)void load();});
  useEffect(()=>{ initialLoad(); },[]);
  const link=async (make=false)=>{
    if(!view||operation.current||(!make&&!chosen))return;
    operation.current=true;setBusy(true);setMessage("");onSaving?.(true);
    let card=null;
    try{
      checkTenant();let id=chosen;
      if(make){
        const modelName=name.trim();
        if(!modelName||!view.canCreate)throw Error("Model adı ve Desen kartı açma yetkisi gerekli.");
        card=dataOf(await apiPost("/desen/workflow/models",{mainCompanySlug:tenant,modelName,modelCode:modelName,companyId:view.companyId,companyName:view.companyName,notes:note.trim(),sourceType:"EBELGE"}));
        id=String(card.id||card.modelId||"");
        if(!id)throw Error("Model kartı kimliği doğrulanamadı.");
        setCreating(false);setChosen(id);
      }
      checkTenant();
      const proof=dataOf(await apiPut(path,{mainCompanySlug:tenant,modelId:id,lineVersion:view.lineVersion,confirm:true}));
      checkTenant();setSaved(proof);setOpen(false);setMessage("");if(productionQueue)onLinked?.(proof);else void onLinked?.();
    }catch(e){setMessage((card?"Kart hazır; belge bağı tamamlanmadı. ":"")+e.message);}
    finally{operation.current=false;setBusy(false);onSaving?.(false);}
  };
  const knownLinks=view?.linked??line.model_links;
  const linked=saved?.modelId || (knownLinks?.length===1?knownLinks[0]:"");
  return <div className="eb-model-link">
    {linked?(productionQueue?<a href={model360PreviewUrl(linked)} target="_blank" rel="noreferrer">{saved?.modelName || "Bağlı kart"} · Desen 360</a>:<button type="button" onClick={()=>openModel360Card({modelId:linked,source:contextSource})}>{saved?.modelName || "Bağlı kart"} · Desen 360</button>):<button type="button" disabled={busy} onClick={()=>open?setOpen(false):load("")}>{open?"Model seçimini kapat":knownLinks?.length>1?"Bağ çelişkisini gör":productionQueue?"Kayıtlı modeli bağla":"Modeli eşle"}</button>}
    {open&&<div aria-label="Belge kalemi model eşlemesi">
      {view&&<><small>{view.companyName} · {line.description || "Belge kalemi"}</small>
      {productionQueue&&!creating&&!linked&&suggestions.length>0&&<div className="pml-bar" aria-label="Aynı carideki indeks önerileri">{suggestions.filter(row=>row.modelName||view.candidates.some(card=>card.id===row.modelId)).map(row=><button type="button" key={row.modelId} disabled={busy} aria-pressed={chosen===row.modelId} onClick={()=>{if(view.candidates.some(card=>card.id===row.modelId))setChosen(row.modelId);else{setQuery(row.modelName);void load(row.modelName,row.modelId);}}}>{row.modelName || view.candidates.find(card=>card.id===row.modelId)?.name}{Number.isFinite(row.confidence)?(" · %"+Math.round(row.confidence > 1 ? row.confidence : row.confidence * 100)+" öneri"):""}</button>)}</div>}
      {view.linked?.length>1?<p role="status">Birden çok kayıtlı bağ var; üzerine yazılmaz.</p>:!linked&&<>
        {!creating&&<><label>Desen kartı ara <input value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();void load(query);}}}/></label>
        <button type="button" onClick={()=>load(query)} disabled={busy}>Ara</button>
        <label>Kart seç <select value={chosen} onChange={e=>setChosen(e.target.value)}><option value="">Kart seçin</option>{view.candidates.map(row=><option key={row.id} value={row.id}>{row.name}{row.code&&row.code!==row.name?" · "+row.code:""}{row.match?" · "+row.match:""}</option>)}</select></label>
        {chosen&&<>{productionQueue?<a href={model360PreviewUrl(chosen)} target="_blank" rel="noreferrer">Desen 360 önizle</a>:<button type="button" onClick={()=>openModel360Card({modelId:chosen,source:contextSource})}>Desen 360 önizle</button>}<button type="button" onClick={()=>link()} disabled={busy}>{productionQueue?"Bağla ve sonraki":"Seçili modeli bağla"}</button></>}
        {!view.candidates.length&&<small>Bu aramada mevcut kart görünmedi.</small>}
        {view.canCreate&&<button type="button" onClick={()=>setCreating(true)}>{productionQueue?"Yeni model aç ve bağla":"Yeni model"}</button>}</>}
        {creating&&<><label>Model adı <input value={name} maxLength={160} onChange={e=>setName(e.target.value)}/></label>
        <label>Açıklama (isteğe bağlı) <input value={note} maxLength={500} onChange={e=>setNote(e.target.value)}/></label>
        <small>Görsel sonradan eklenebilir. Cari: {view.companyName}</small>
        <button type="button" disabled={busy||!name.trim()} onClick={()=>link(true)}>Kart aç ve bağla</button>
        <button type="button" disabled={busy} onClick={()=>setCreating(false)}>Vazgeç</button></>}
      </>}</>}
      {busy&&<small role="status">İşleniyor…</small>}{message&&<small role="alert">{message}</small>}
    </div>}
  </div>;
}
