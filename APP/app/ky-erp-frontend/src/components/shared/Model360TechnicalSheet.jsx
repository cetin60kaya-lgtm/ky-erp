import {useEffect,useMemo,useRef,useState} from "react";
import {apiFetch} from "../../utils/api";
import {canonicalModelQr} from "./model360Qr.js";
import {PREVIEW_ONLY,buildTechnicalSheet,makeSheetPdf,renderTechnicalSheet,setSheetJpegDensity,sheetAreas,sheetOriginalSource} from "./desenTechnicalSheet";

async function readRgb(source,tenant,signal) {
  if (!source) return null;
  const blob=await apiFetch(source.path,{signal,responseType:"blob",timeoutMs:18000,redirect:"error",
    params:{mainCompanySlug:tenant},headers:{"X-KYERP-Tenant-Slug":tenant}});
  if(blob?.type!==source.mime||!blob.size||blob.size>25*1024*1024) return null;
  if(source.sha256) {
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer())),
      byte=>byte.toString(16).padStart(2,"0")).join("");
    if(hash!==source.sha256) return null;
  }
  const picture=await createImageBitmap(blob);
  if(picture.width*picture.height>50_000_000){picture.close();return null;}
  return picture;
}
function downloadBlob(blob,name) {
  const url=URL.createObjectURL(blob);
  const anchor=document.createElement("a");anchor.href=url;anchor.download=name;
  document.body.append(anchor);anchor.click();anchor.remove();
  window.setTimeout(()=>URL.revokeObjectURL(url),60_000);
}

export default function Model360TechnicalSheet({identity,modelId,tenant,design}) {
  const official=canonicalModelQr(identity,modelId);
  const areas=sheetAreas(design,modelId);
  const [picked,setPicked]=useState("");
  const areaId=areas.length===1?areas[0].id:picked;
  const [open,setOpen]=useState(false);
  const [ready,setReady]=useState("");
  const [sources,setSources]=useState(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [viewKey,setViewKey]=useState(0);
  const canvas=useRef(null);
  useEffect(()=>{
    if(!open||!official||!tenant)return;
    const controller=new AbortController();
    let current=true,rgb;
    setSources(null);setError("");setReady("");
    const source=sheetOriginalSource(design,modelId,tenant);
    const params={mainCompanySlug:tenant};
    const getPlates=apiFetch("/desen/plates/model/"+encodeURIComponent(modelId),{params,headers:{"X-KYERP-Tenant-Slug":tenant},signal:controller.signal,redirect:"error"})
      .then(response=>response?.ok===true?response.data:null).catch(()=>null);
    const getRgb=readRgb(source,tenant,controller.signal).then(result=>{
      if(!current){result?.close();return null;}
      rgb=result;return result;
    }).catch(()=>null);
    Promise.all([getPlates,getRgb]).then(([plates,image])=>{
      if(current)setSources({plates,image,key:viewKey});
    });
    return ()=>{current=false;controller.abort();rgb?.close();};
  },[open,official,modelId,tenant,design,viewKey]);
  const sheet=useMemo(()=>buildTechnicalSheet({identity,modelId,design,areaId,plates:sources?.plates,originalReady:!!sources?.image}),
    [identity,modelId,design,areaId,sources]);
  // Match readiness to the exact source attempt and selected area, not a previous canvas.
  const key=open&&sources?.key===viewKey&&sheet&&!sheet.overflow?viewKey+":"+areaId:"";
  useEffect(()=>{
    setReady("");setError("");
    if(!key||!canvas.current)return;
    try{
      renderTechnicalSheet({canvas:canvas.current,sheet,rgb:sources?.image,document,qrRenderer:window.QRCode});
      setReady(key);
    }catch{setError("Teknik föy çizilemedi. Yerel QR veya tuval kullanılamıyor.");}
  },[key,sources,sheet]);
  async function exportSheet(kind){
    if(!canvas.current||!key||key!==ready||busy)return;
    setBusy(true);setError("");
    try{
      // Start encoding before awaiting so a later selection cannot change these pixels.
      const blob=await new Promise(resolve=>canvas.current.toBlob(resolve,"image/jpeg",0.96));
      if(!blob)throw Error("JPEG önizleme hazırlanamadı.");
      const bytes=setSheetJpegDensity(new Uint8Array(await blob.arrayBuffer()));
      const result=kind==="pdf"?makeSheetPdf(bytes):new Blob([bytes],{type:"image/jpeg"});
      downloadBlob(result,"teknik-foy-onizleme-"+modelId+"."+kind);
    }catch{setError("Teknik föy dosyası oluşturulamadı.");}
    finally{setBusy(false);}
  }
  return <section className="m360-sheet" aria-label="Teknik föy önizlemesi">
    <button type="button" disabled={!official||!tenant||!areas.length||busy} onClick={()=>{
      setReady("");setSources(null);setError("");setViewKey(value=>value+1);setOpen(value=>!value);
    }}>{open?"Teknik föyü kapat":"Teknik Föy Önizle / PDF veya JPG"}</button>
    {!official?<small>Resmî model kimliği doğrulanmadan föy açılmaz.</small>:null}
    {official&&!areas.length?<small>Bu modelde kayıtlı baskı bölgesi yok.</small>:null}
    {open?<div className="m360-sheet-body">
      <strong>{PREVIEW_ONLY}</strong>
      {areas.length>1?<label>Baskı bölgesi <select value={picked} disabled={busy} onChange={e=>setPicked(e.target.value)}>
        <option value="">Seçiniz</option>
        {areas.map(area=><option value={area.id} key={area.id}>{area.printAreaName||area.printAreaCode}</option>)}
      </select></label>:null}
      {!sources?<small role="status">Kayıtlı ölçüler ve bağlı RGB kontrol ediliyor…</small>:null}
      {sources&&sheet?<ul>{sheet.notes.map(note=><li key={note}>{note}</li>)}</ul>:null}
      {error?<p role="alert">{error}</p>:null}
      <canvas ref={canvas} hidden={!key||ready!==key} aria-label="A4 teknik föy önizlemesi"/>
      <div className="m360-sheet-actions">
        <button type="button" disabled={!key||ready!==key||busy} onClick={()=>exportSheet("pdf")}>Önizleme PDF indir</button>
        <button type="button" disabled={!key||ready!==key||busy} onClick={()=>exportSheet("jpg")}>Önizleme JPG indir</button>
      </div>
    </div>:null}
  </section>;
}
