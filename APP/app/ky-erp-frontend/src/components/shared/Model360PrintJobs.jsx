import {useEffect,useRef,useState} from "react";
import {apiGet,apiPost,apiFetch} from "../../utils/api";
import {canonicalModelQr} from "./model360Qr.js";
import {JOB_STAGES,JOB_STATUS,JOB_KINDS,latestJobs,jobOptionAllowed,parsePantoneLines,jobSheetSpec,drawJobSheet} from "./desenPrintJobs.js";
import DesenImage from "../../pages/desen/DesenImage";
const empty=(type="EMP")=>({type,stage:"COLLECTION",part:"",size:"",variant:"",expectedRevision:0,evidence:{},pantone:"",whiteSpot:false,ripSettings:false,printed:false,printNote:"",confirmed:false});
const unwrap=v=>v?.data?.data??v?.data??v;
const fileLabels={JPEG:"Model JPEG",PDF:"Üretim PDF",PRT:"Üretim PRT",TEST_PRT:"Deneme PRT",PSD:"Emprime PSD",MOLD:"Kalıp / yerleşim",LAYOUT:"DTF eş yerleşim",PANTONE_SHEET:"Aynı revizyon Pantone föyü"};
async function verifiedBitmap(tenant,modelId,evidence,signal){
 if(!evidence||!evidence.current)throw Error("Kaynak revizyonu doğrulanmadı.");
 const path="/model-files/"+encodeURIComponent(modelId)+"/file/"+encodeURIComponent(evidence.assetId);
 const blob=await apiFetch(path,{params:{mainCompanySlug:tenant},headers:{"X-KYERP-Tenant-Slug":tenant},signal,responseType:"blob",timeoutMs:20000,redirect:"error"});
 if(!blob||blob.type!==evidence.mime||blob.size<4||blob.size>25*1024*1024)throw Error("Kaynak biçimi doğrulanamadı.");
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer())),n=>n.toString(16).padStart(2,"0")).join("");
 if(hash!==evidence.sha256)throw Error("Kaynak değişmiş; eski revizyon görseli oluşturulmadı.");
 const bitmap=await createImageBitmap(blob);
 if(bitmap.width*bitmap.height>50_000_000){bitmap.close();throw Error("Görsel önizleme sınırını aşıyor.");}
 return bitmap;
}
export default function Model360PrintJobs({tenant,modelId,identity,canEdit,onSaved}){
 const path="/desen/workflow/models/"+encodeURIComponent(modelId)+"/print-jobs";
 const [data,setData]=useState(null),[message,setMessage]=useState(""),[busy,setBusy]=useState(false),[edit,setEdit]=useState(null),[sheet,setSheet]=useState(null),[ready,setReady]=useState(false);
 const [withdraw,setWithdraw]=useState(null),[reason,setReason]=useState("");
 const [version,setVersion]=useState(0);
 const [archiveNotice,setArchiveNotice]=useState("");
 const canvas=useRef(null);
 const alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false};},[]);
 useEffect(()=>{
  let active=true;setMessage("");setData(null);
  apiGet(path,{mainCompanySlug:tenant}).then(raw=>{const next=unwrap(raw);if(!active)return;if(!canonicalModelQr(next?.identity,modelId)||!Array.isArray(next.options)||!Array.isArray(next.revisions))throw Error("Model iş kimliği doğrulanamadı.");setData(next);}).catch(e=>{if(active)setMessage(e?.message||"İş kayıtları okunamadı.");});
  return()=>{active=false};
 },[path,tenant,modelId,version]);
 useEffect(()=>{
  setReady(false);if(!sheet||!canvas.current)return;
  const spec=jobSheetSpec(identity,modelId,sheet);if(!spec){setMessage("Güncel doğrulanmış JPEG gerekli.");return;}
  const ac=new AbortController();let active=true;let motif,source;
  (async()=>{try{
   motif=await verifiedBitmap(tenant,modelId,spec.image,ac.signal);
   if(spec.sheet&&spec.pantone.status==="OPERATOR_CONFIRMED"&&spec.pantone.codes.some(c=>c.sample))source=await verifiedBitmap(tenant,modelId,spec.sheet,ac.signal);
   if(active){drawJobSheet(canvas.current,spec,motif,source,document,window.QRCode);setReady(true);}
  }catch(e){if(active)setMessage(e?.message||"Pantone JPEG hazırlanamadı.");}finally{motif?.close();source?.close();}})();
  return()=>{active=false;ac.abort();};
 },[sheet,identity,modelId,tenant]);
 const jobs=latestJobs(data?.revisions);
 const setField=(key,value)=>setEdit(old=>({...old,[key]:value,confirmed:false}));
 const startRevision=r=>{setSheet(null);setWithdraw(null);setEdit({...empty(r.fields.type),...r.fields,expectedRevision:r.revision,evidence:Object.fromEntries((r.evidence||[]).filter(e=>e.current).map(e=>[e.kind,e.relationId])),pantone:(r.pantone?.codes||[]).map(c=>c.slot+" | "+c.code+(c.sample?" | "+c.sample.join(","):"")).join("\n")});};
 async function archiveRevision(record,verifiedIdentity=identity){
  const spec=jobSheetSpec(verifiedIdentity,modelId,record);if(!spec)throw Error("Pantone arşivi için doğrulanmış güncel JPEG gerekli.");
  const controller=new AbortController();let motif,source;
  try{
   motif=await verifiedBitmap(tenant,modelId,spec.image,controller.signal);
   if(spec.sheet&&spec.pantone.status==="OPERATOR_CONFIRMED"&&spec.pantone.codes.some(c=>c.sample))source=await verifiedBitmap(tenant,modelId,spec.sheet,controller.signal);
   if(!alive.current)throw Error("Model penceresi kapandı; arşiv gönderilmedi.");
   const target=document.createElement("canvas");
   drawJobSheet(target,spec,motif,source,document,window.QRCode);
   const blob=await new Promise(resolve=>target.toBlob(resolve,"image/jpeg",0.94));
   if(!blob||!alive.current)throw Error("Pantone JPEG üretilemedi veya pencere kapandı.");
   const form=new FormData();form.append("jobId",record.jobId);form.append("revision",String(record.revision));form.append("file",blob,"PANTONE-ONIZLEME.jpg");
   const result=unwrap(await apiFetch(path+"/pantone-archive",{method:"POST",body:form,params:{mainCompanySlug:tenant},headers:{"X-KYERP-Tenant-Slug":tenant},timeoutMs:60000,redirect:"error"}));
   if(result?.status!=="VERIFIED"||!result.assetId)throw Error("Drive arşiv sonucu doğrulanamadı.");
   return result;
  }finally{motif?.close();source?.close();controller.abort();}
 }
 async function archiveExisting(record){
  if(busy||record.archive)return;
  setBusy(true);setArchiveNotice("");
  try{await archiveRevision(record);if(alive.current){setArchiveNotice("Pantone önizlemesi arşivlendi ve doğrulandı.");setVersion(v=>v+1);}}
  catch(e){if(alive.current){setArchiveNotice("Pantone arşivi bekliyor: "+(e?.message||"Doğrulanamadı."));setVersion(v=>v+1);}}
  finally{if(alive.current)setBusy(false);}
 }
 async function save(event){
  event.preventDefault();if(busy||!edit?.confirmed)return;
  setBusy(true);setMessage("");
  try{
   const evidence=Object.entries(edit.evidence).filter(([,id])=>id).map(([kind,relationId])=>{const file=data.options.find(o=>o.relationId===relationId);if(!file||!jobOptionAllowed(edit.type,kind,file))throw Error("Kaynak dosyayı yeniden seçin.");return {kind,relationId,sha256:file.sha256};});
   const result=unwrap(await apiPost(path+"?mainCompanySlug="+encodeURIComponent(tenant),{...edit,mainCompanySlug:tenant,evidence,pantone:parsePantoneLines(edit.pantone),ripPdfSha256:evidence.find(e=>e.kind==="PDF")?.sha256}));
   if(!canonicalModelQr(result?.identity,modelId)||result?.revision?.modelId!==modelId)throw Error("İş kayıt sonucu doğrulanamadı; yeniden göndermeden yenileyin.");
   if(alive.current){
    setEdit(null);setArchiveNotice("");
    if(jobSheetSpec(result.identity,modelId,result.revision)){
     try{await archiveRevision(result.revision,result.identity);if(alive.current)setArchiveNotice("İş ve Pantone önizlemesi arşivlendi.");}
     catch(e){if(alive.current)setArchiveNotice("İş kaydedildi. Pantone arşivi bekliyor: "+(e?.message||"Doğrulanamadı."));}
    }else setArchiveNotice("İş kaydedildi; Pantone arşivi için doğrulanmış JPEG bekleniyor.");
    if(alive.current){setVersion(v=>v+1);onSaved?.();}
   }
  }catch(e){if(alive.current)setMessage(e?.message||"İş kaydedilemedi; yeniden kontrol edin.");}finally{if(alive.current)setBusy(false);}
 }
 async function undo(event){
  event.preventDefault();if(busy||!withdraw||!reason.trim())return;
  setBusy(true);setMessage("");
  try{const result=unwrap(await apiPost(path+"?mainCompanySlug="+encodeURIComponent(tenant),{...withdraw.fields,expectedRevision:withdraw.revision,action:"WITHDRAW",reason,confirmed:true,mainCompanySlug:tenant}));
   if(result?.revision?.status!=="WITHDRAWN"||!canonicalModelQr(result?.identity,modelId))throw Error("Geri alma sonucu doğrulanamadı.");
   if(alive.current){setWithdraw(null);setReason("");setVersion(v=>v+1);onSaved?.();}
  }catch(e){if(alive.current)setMessage(e?.message||"Geri alma doğrulanamadı.");}finally{if(alive.current)setBusy(false);}
 }
 async function download(){
  if(!ready||!canvas.current)return;
  const blob=await new Promise(resolve=>canvas.current.toBlob(resolve,"image/jpeg",0.94));if(!blob){setMessage("JPEG oluşturulamadı.");return;}
  const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=modelId+"-"+sheet.fields.type+"-REV"+sheet.revision+"-PANTONE-ONIZLEME.jpg";a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
 }
 return <section className="m360-sheet" aria-label="EMP ve DTF iş kayıtları">
  <h3>Emprime ve DTF · Bağımsız işler</h3>
  <p>Aynı model ve QR. Her işin aşaması, bedeni, parçası, kaynakları ve revizyonları ayrıdır. Eski dosya baskı tamamlandı sayılmaz.</p>
  {message&&<p role="alert">{message}</p>}
  {archiveNotice&&<p role="status">{archiveNotice}</p>}
  {!data?<button type="button" disabled={busy} onClick={()=>setVersion(v=>v+1)}>İş kayıtlarını yenile</button>:<>
   {!jobs.length&&<p>Türü teyit bekliyor · Henüz teyitli iş kaydı yok.</p>}
   {["EMP","DTF"].map(type=><section key={type}><h4>{type==="EMP"?"Emprime":"DTF"}</h4>
    <div className="m360-operation-grid">{jobs.filter(j=>j.fields.type===type).map(job=><article key={job.jobId}>
     <b>{JOB_STAGES[job.fields.stage]} · {job.fields.part} / {job.fields.size} / {job.fields.variant}</b>
     <span>REV {job.revision} · {JOB_STATUS[job.status]||job.status}</span>
     <span>{job.at?.slice(0,16).replace("T"," ")} · {job.actor}</span>
     {job.reason&&<small>{job.reason}</small>}
     <span>Pantone: {job.pantone?.status==="OPERATOR_CONFIRMED"?"Föy operatör teyidi":job.pantone?.status==="CONFLICT"?"Çelişki · incele":"Teyit bekliyor"}</span>
     {(job.pantone?.codes||[]).map((c,i)=><small key={i}>{c.slot}: {c.code}</small>)}
     {(job.evidence||[]).map(e=><div key={e.kind}><small>{fileLabels[e.kind]}: {e.fileName} {e.current?"":"· Kaynak değişmiş"}</small>{e.kind==="JPEG"&&e.current&&<DesenImage src={e.previewUrl+"?variant=small"} mainCompanySlug={tenant} alt={e.fileName} style={{width:"100%",height:100,objectFit:"contain"}}/>}</div>)}
     {job.printRecord&&<small>Operatör beyanı: {job.printRecord.note} · {job.printRecord.at}</small>}
     {jobSheetSpec(identity,modelId,job)&&<button type="button" onClick={()=>{setEdit(null);setSheet(job);}}>Pantone JPEG önizle</button>}
     {job.archive?.status==="VERIFIED"?<div><small>Drive Pantone arşivi · {job.archive.fileName}</small>{job.status!=="SOURCE_CHANGED_REVIEW"&&<DesenImage src={"/api/file-hub/files/"+encodeURIComponent(job.archive.assetId)+"/preview"} mainCompanySlug={tenant} alt="Arşivlenmiş Pantone önizlemesi" style={{width:"100%",maxHeight:180,objectFit:"contain"}}/>}</div>:job.archive?<small>Drive arşivi inceleme bekliyor · tekrar otomatik gönderilmez.</small>:canEdit&&jobSheetSpec(identity,modelId,job)?<button type="button" disabled={busy} onClick={()=>archiveExisting(job)}>Pantone arşivle</button>:null}
     {canEdit&&<button type="button" disabled={busy} onClick={()=>startRevision(job)}>Yeni revizyon</button>}
     {canEdit&&!job.withdrawn&&<button type="button" disabled={busy} onClick={()=>{setEdit(null);setSheet(null);setWithdraw(job);setReason("");}}>İşi geri al</button>}
     <details><summary>Revizyon geçmişi ({data.revisions.filter(r=>r.jobId===job.jobId).length})</summary>{data.revisions.filter(r=>r.jobId===job.jobId).sort((a,b)=>b.revision-a.revision).map(r=><div key={r.revision}><strong>REV {r.revision} · {JOB_STATUS[r.status]||r.status}</strong><small> {r.at} · {r.actor}</small>{(r.evidence||[]).map(e=><p key={e.kind}>{fileLabels[e.kind]} · {e.fileName} · SHA {e.sha256.slice(0,12)} · {e.current?"Güncel":"Tarihî / değişmiş"}</p>)}{(r.pantone?.codes||[]).map((p,i)=><small key={i}>{p.slot}: {p.code} </small>)}{r.printRecord&&<p>{r.printRecord.note}</p>}{r.reason&&<p>{r.reason}</p>}</div>)}</details>
    </article>)}</div>
    {canEdit&&<button type="button" disabled={busy} onClick={()=>{setSheet(null);setWithdraw(null);setEdit(empty(type));}}>+ {type} işi aç</button>}
   </section>)}
  </>}
  {withdraw&&<form onSubmit={undo} className="m360-entry"><label>Geri alma nedeni<input required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label><button type="submit" disabled={busy}>Geri al · geçmiş korunur</button><button type="button" disabled={busy} onClick={()=>setWithdraw(null)}>Vazgeç</button></form>}
  {edit&&data&&<form className="m360-entry" onSubmit={save}><h4>{edit.type} · REV {edit.expectedRevision+1}</h4>
   <div className="m360-entry-grid"><label>Aşama<select disabled={busy||edit.expectedRevision>0} value={edit.stage} onChange={e=>setField("stage",e.target.value)}>{Object.entries(JOB_STAGES).map(([code,label])=><option key={code} value={code}>{label}</option>)}</select></label>
   {["part","size","variant"].map((key,i)=><label key={key}>{["Parça","Beden","Varyant"][i]}<input required maxLength={80} disabled={busy||edit.expectedRevision>0} value={edit[key]} onChange={e=>setField(key,e.target.value)}/></label>)}
   {JOB_KINDS[edit.type].map(kind=><label key={kind}>{fileLabels[kind]}<select disabled={busy} value={edit.evidence[kind]||""} onChange={e=>setEdit(old=>({...old,evidence:{...old.evidence,[kind]:e.target.value},whiteSpot:false,ripSettings:false,printed:false,confirmed:false}))}><option value="">Bağlı dosya seç</option>{data.options.filter(p=>jobOptionAllowed(edit.type,kind,p)).map(p=><option key={p.relationId} value={p.relationId}>{p.fileName} · {p.sha256.slice(0,8)}</option>)}</select></label>)}</div>
   <label>Baskı Pantone kodları (zemin, altlık ve aksesuar hariç)<textarea rows={4} value={edit.pantone} onChange={e=>setField("pantone",e.target.value)} placeholder="Renk adı | 17-1463 TCX | 0.1,0.2,0.08,0.08"/></label>
   <small>Renk kutusu için aynı revizyonun JPEG/PNG föyündeki x,y,en,boy oranları (0–1). Belirsiz veya çelişkili kodlar saklanır, renk uydurulmaz.</small>
   {edit.type==="DTF"&&<><label><input type="checkbox" disabled={!edit.evidence.PDF||busy} checked={edit.whiteSpot} onChange={e=>setField("whiteSpot",e.target.checked)}/> Operatör: PDF ayrı 1 px dar beyaz spot kontrolü yaptım</label><label><input type="checkbox" disabled={!edit.evidence.PDF||!edit.evidence.PRT||busy} checked={edit.ripSettings} onChange={e=>setField("ripSettings",e.target.checked)}/> Operatör: PRT bu PDF revizyonuna ait, ölçü/yön/kopya kontrol edildi</label></>}
   <label><input type="checkbox" disabled={busy} checked={edit.printed} onChange={e=>setField("printed",e.target.checked)}/> Gerçek baskı yaptım (operatör kaydı)</label>{edit.printed&&<label>Baskı notu<input required maxLength={500} value={edit.printNote} onChange={e=>setField("printNote",e.target.value)}/></label>}
   <label><input type="checkbox" disabled={busy} checked={edit.confirmed} onChange={e=>setEdit(old=>({...old,confirmed:e.target.checked}))}/> İş türünü, aşamayı, kaynakları ve girilen Pantone referanslarını teyit ediyorum.</label>
   <button type="submit" disabled={busy||!edit.confirmed}>Revizyonu kaydet</button><button type="button" disabled={busy} onClick={()=>setEdit(null)}>Vazgeç</button>
  </form>}
  {sheet&&<div className="m360-sheet-body"><button type="button" onClick={()=>{setSheet(null);setReady(false);}}>Önizlemeyi kapat</button><canvas ref={canvas} hidden={!ready} aria-label="İş revizyonu Pantone JPEG" style={{maxWidth:"100%",height:"auto"}}/><button type="button" disabled={!ready} onClick={download}>Pantone önizleme JPG indir</button></div>}
 </section>;
}
