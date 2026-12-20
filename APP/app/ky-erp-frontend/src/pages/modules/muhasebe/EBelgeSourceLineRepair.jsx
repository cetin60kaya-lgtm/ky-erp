import {useRef,useState} from "react";
import {apiGet,apiPut,getApiActiveMainCompanySlug} from "../../../utils/api";

const requireData=response=>{
 if(response?.ok!==true||!response.data)throw Error(response?.error?.message||"Kalem onarımı doğrulanamadı.");
 return response.data;
};

export default function EBelgeSourceLineRepair({documentId,tenant,pdf,onOpenPdf,onChanged}){
 const [busy,setBusy]=useState(false),[preview,setPreview]=useState(null),[confirm,setConfirm]=useState(false),[error,setError]=useState(""),[receipt,setReceipt]=useState(null);
 const flight=useRef(false), path="/e-belge/documents/"+encodeURIComponent(documentId)+"/source-line-repair";
 const check=()=>{if(!tenant||getApiActiveMainCompanySlug()!==tenant)throw Error("Firma değişti. Belgeyi yeniden açın.");};
 const run=async fn=>{
  if(flight.current)return;
  flight.current=true;setBusy(true);setError("");
  try{check();await fn();check();}
  catch(e){setError(e?.message||"Belge işlemi tamamlanamadı.");}
  finally{flight.current=false;setBusy(false);}
 };
 const inspect=()=>run(async()=>{
  setPreview(null);setConfirm(false);
  const next=requireData(await apiGet(path,{mainCompanySlug:tenant},{forceFresh:true,timeoutMs:45_000}));
  check();
  if(next.documentId!==documentId||!Array.isArray(next.rows)||!next.rows.length||next.pdf?.id!==pdf?.id)throw Error("Belge ve özgün ekler uyuşmadı.");
  setPreview(next);
 });
 const apply=()=>run(async()=>{
  if(!confirm||!preview||!preview.digest||!Number.isFinite(preview.expiresAt)||Date.now()>=preview.expiresAt){setPreview(null);setConfirm(false);throw Error("Onay süresi doldu. Kalemleri yeniden önizleyin.");}
  const saved=requireData(await apiPut(path,{mainCompanySlug:tenant,digest:preview.digest,issuedAt:preview.issuedAt,confirm:true},{timeoutMs:45_000}));
  check();
  if(saved.documentId!==documentId||saved.digest!==preview.digest||saved.lines?.length!==preview.rows.length)throw Error("Onarım makbuzu doğrulanamadı; belgeyi yeniden kontrol edin.");
  setReceipt(saved);setPreview(null);setConfirm(false);
 });
 return <section className="eb-document-control-summary" aria-label="Özgün XML’den kalem kurtarma">
  <header><strong>Eksik belge kalemleri</strong>{!receipt&&<button type="button" disabled={busy} onClick={inspect}>{busy?"Doğrulanıyor…":"XML kalemlerini önizle"}</button>}</header>
  {error&&<p role="alert">{error}</p>}
  {preview&&<div>
   <p>{preview.documentNo} · {preview.companyName}. Yalnız {preview.rows.length} kalem eklenir. Belge durumu, cari hesap ve stok değişmez.</p>
   <ul>{preview.rows.map(line=><li key={line.id}>{line.lineNo}. {line.description} · {Number(line.quantity).toLocaleString("tr-TR")} {line.unitCode==="C62"?"adet":line.unitCode}</li>)}</ul>
   <button type="button" disabled={busy} onClick={()=>onOpenPdf?.(pdf)}>Orijinal PDF’yi aç</button>
   <label><input type="checkbox" checked={confirm} disabled={busy} onChange={e=>setConfirm(e.target.checked)} /> Bu belgeye yalnız gösterilen kalemleri eklemeyi onaylıyorum.</label>
   <button type="button" disabled={busy||!confirm} onClick={apply}>Onayla ve kalemleri ekle</button>
  </div>}
  {receipt&&<p role="status">{receipt.lines.length} kalem eklendi ve doğrulandı. <button type="button" onClick={()=>void onChanged?.()}>Belgeyi yenile</button></p>}
 </section>;
}
