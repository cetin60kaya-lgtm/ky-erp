import { useState } from "react";
import { apiGet, apiPost, apiPut, getApiActiveMainCompanySlug } from "../../../utils/api";
import { openModel360Card } from "../../../components/shared/model360Bridge";
import "./eBelgeInvoiceModelLink.css";

const dataOf = (response) => {
  if (!response || response.ok === false) throw Error(response?.error?.message || "İşlem tamamlanamadı.");
  return response.data ?? response;
};
export default function EBelgeInvoiceModelLink({ documentId, line, mainCompanySlug, onLinked }) {
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[view,setView]=useState(null);
  const [query,setQuery]=useState(""),[chosen,setChosen]=useState(""),[message,setMessage]=useState("");
  const [creating,setCreating]=useState(false),[name,setName]=useState(""),[note,setNote]=useState(""),[saved,setSaved]=useState(null);
  const tenant=String(mainCompanySlug || "");
  const path="/e-belge/documents/"+encodeURIComponent(documentId)+"/lines/"+encodeURIComponent(line.id)+"/model";
  const checkTenant=()=>{if(!tenant||getApiActiveMainCompanySlug()!==tenant)throw Error("Ana firma değişti. Belgeyi yeniden açın.");};
  const load=async (term="")=>{
    if(busy)return;
    setOpen(true);setBusy(true);setMessage("");
    try{checkTenant();const d=dataOf(await apiGet(path,{mainCompanySlug:tenant,q:term},{forceFresh:true}));checkTenant();setView(d);
      const ranked=d.candidates.filter(card=>card.rank>0);
      setChosen(!term&&ranked.length&&(ranked.length===1||ranked[0].rank>ranked[1].rank)?ranked[0].id:"");}
    catch(e){setView(null);setMessage(e.message);}
    finally{setBusy(false);}
  };
  const link=async (make=false)=>{
    if(!view||busy||(!make&&!chosen))return;
    setBusy(true);setMessage("");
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
      checkTenant();setSaved(proof);setOpen(false);setMessage("");void onLinked?.();
    }catch(e){setMessage((card?"Kart hazır; belge bağı tamamlanmadı. ":"")+e.message);}
    finally{setBusy(false);}
  };
  const knownLinks=view?.linked??line.model_links;
  const linked=saved?.modelId || (knownLinks?.length===1?knownLinks[0]:"");
  return <div className="eb-model-link">
    {linked?<button type="button" onClick={()=>openModel360Card({modelId:linked,source:"e-belge"})}>{saved?.modelName || "Bağlı kart"} · Desen 360</button>:<button type="button" disabled={busy} onClick={()=>open?setOpen(false):load("")}>{open?"Model seçimini kapat":knownLinks?.length>1?"Bağ çelişkisini gör":"Modeli eşle"}</button>}
    {open&&<div aria-label="Belge kalemi model eşlemesi">
      {view&&<><small>{view.companyName} · {line.description || "Belge kalemi"}</small>
      {view.linked?.length>1?<p role="status">Birden çok kayıtlı bağ var; üzerine yazılmaz.</p>:!linked&&<>
        {!creating&&<><label>Desen kartı ara <input value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();void load(query);}}}/></label>
        <button type="button" onClick={()=>load(query)} disabled={busy}>Ara</button>
        <label>Kart seç <select value={chosen} onChange={e=>setChosen(e.target.value)}><option value="">Kart seçin</option>{view.candidates.map(row=><option key={row.id} value={row.id}>{row.name}{row.code&&row.code!==row.name?" · "+row.code:""}{row.match?" · "+row.match:""}</option>)}</select></label>
        {chosen&&<><button type="button" onClick={()=>openModel360Card({modelId:chosen,source:"e-belge"})}>Desen 360 önizle</button><button type="button" onClick={()=>link()} disabled={busy}>Seçili modeli bağla</button></>}
        {!view.candidates.length&&<small>Bu aramada mevcut kart görünmedi.</small>}
        {view.canCreate&&<button type="button" onClick={()=>setCreating(true)}>Yeni model</button>}</>}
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
