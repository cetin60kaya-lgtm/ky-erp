import {useRef,useState} from "react";
import {apiFetch,apiUrl,clearApiGetCache} from "../../utils/api";
const path="/desen/index-qa";
const loopback=url=>url.protocol==="http:"&&["localhost","127.0.0.1","[::1]"].includes(url.hostname);
export default function DesenIndexQaImport({tenant,onImported,onOpenModel}){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[result,setResult]=useState(null);
 const input=useRef(null),pending=useRef(false);
 const local=import.meta.env.DEV&&import.meta.env.VITE_DESEN_INDEX_QA==="1"&&loopback(new URL(window.location.href))&&loopback(new URL(apiUrl(path),window.location.origin))&&/^qa-[a-z0-9-]+$/.test(tenant);
 if(!local)return null;
 const options={params:{mainCompanySlug:tenant},headers:{"X-KYERP-Tenant-Slug":tenant},redirect:"error",suppressUnauthorized:true};
 async function show(){if(pending.current)return;pending.current=true;setBusy(true);setMessage("");try{const reply=await apiFetch(path,options);if(reply?.data?.mode!=="ISOLATED_TEST"||reply.data.tenant!==tenant)throw Error("İzole TEST hedefi doğrulanamadı.");setOpen(true);}catch(e){setMessage(e?.message||"İzole TEST erişimi yok.");}finally{pending.current=false;setBusy(false);}}
 async function submit(event){event.preventDefault();if(pending.current)return;const file=input.current?.files?.[0];if(!file||file.size>4*1024*1024){setMessage("En fazla 4 MB V1 indeks JSON dosyası seçin.");return;}
  if(!window.confirm("Yalnız izole TEST firmasına içe aktarılacak. Devam edilsin mi?"))return;
  pending.current=true;setBusy(true);setMessage("");setResult(null);
  try{const raw=await file.text();const reply=await apiFetch(path,{...options,method:"POST",headers:{...options.headers,"Content-Type":"application/json"},body:raw,timeoutMs:60000});const data=reply?.data;if(!["RESTORED","ALREADY_RESTORED"].includes(data?.status)||!Array.isArray(data.modelIds))throw Error("İçe aktarım sonucu doğrulanamadı.");setResult(data);clearApiGetCache();await onImported?.();}
  catch(e){setMessage(e?.message||"İçe aktarım doğrulanamadı; otomatik tekrar yok.");}finally{pending.current=false;setBusy(false);}}
 return <><button type="button" className="dsg-btn" disabled={busy} onClick={show}>TEST indeks içe aktar</button>{!open&&message&&<span role="alert">{message}</span>}{open&&<div className="dsg-modal-backdrop" style={{position:"fixed",inset:0,zIndex:1500,display:"grid",placeItems:"center",background:"#0007"}}><div role="dialog" aria-modal="true" aria-label="TEST indeks içe aktar" style={{background:"var(--surface,#fff)",color:"var(--text,#111)",padding:20,borderRadius:12,width:"min(92vw,560px)",maxHeight:"90vh",overflow:"auto"}}><h3>DESEN 360 · İzole TEST içe aktarım</h3><p>Firma: {tenant}. Ortak kaynaklar önceden hazır olmalı. Drive yazımı yok.</p><form onSubmit={submit}><input ref={input} type="file" accept=".json,application/json" required disabled={busy}/><button className="dsg-btn primary" disabled={busy} type="submit">{busy?"İşleniyor…":"İçe aktar"}</button></form>{message&&<p role="alert">{message}</p>}{result&&<section role="status"><p>{result.status==="ALREADY_RESTORED"?"Aynı paket zaten kayıtlı":"İçe aktarım doğrulandı"} · Yeni satır: {result.inserted}</p>{result.modelIds.map(id=><button className="dsg-btn" type="button" key={id} disabled={busy} onClick={()=>{setOpen(false);onOpenModel?.({id});}}>Model 360 · {id}</button>)}</section>}<button className="dsg-btn" type="button" disabled={busy} onClick={()=>setOpen(false)}>Kapat</button></div></div>}</>;
}
