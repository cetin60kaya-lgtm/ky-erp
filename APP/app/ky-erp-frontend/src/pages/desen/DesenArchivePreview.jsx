import { useState } from "react";
import { apiPost, apiFetch } from "../../utils/api";
import { companyParams } from "../../services/desenWorkflowApi";
import { WideModal } from "./DesenWorkflowShared";
import { renderVisualComparison } from "./desenVisualEvidence.js";
const roles={MODEL_SOURCE:"Modeller / müşteri orijinalleri",MODEL_IMAGE:"Görseller",PLACEMENT:"Yerleşim Dosyaları",OUTGOING_DESIGN:"Giden Desenler"};
const reasons={PLACEMENT_ROLE_CORRECTION:"Aynı Drive dosyasının mevcut rolü Yerleşim olarak düzeltilebilir",ROOT_OR_ROLE_UNVERIFIED:"Kök veya rol doğrulanamadı",REVISION_OR_HASH_UNVERIFIED:"Revizyon veya SHA-256 eksik",SAME_NAME_DIFFERENT_HASH:"Aynı ad, farklı SHA-256",EXISTING_RELATION_CONFLICT:"Mevcut model veya rol ilişkisi çakışıyor",MULTI_MODEL_OUTGOING:"Birden çok model içeren kalıp adayı",DUPLICATE_RELATIONS:"Mükerrer ilişki",EXISTING_RELATION_INDEX_ONLY:"Mevcut File Hub ilişkisi (canlı Drive teyidi değil)",MODEL_PART_REVISION_PROOF_REQUIRED:"Model, parça ve revizyon için bağımsız kanıt gerekli"};
export default function DesenArchivePreview({activeMainCompany,models,onClose,initialModelId="",onChanged}){
  const [modelId,setModelId]=useState(initialModelId);
  const [mode,setMode]=useState(initialModelId?"LINKED":"SUGGESTED"),[role,setRole]=useState(""),[query,setQuery]=useState(""),[allDates,setAllDates]=useState(true);
  const [from,setFrom]=useState("2026-09-05"),[to,setTo]=useState("2026-12-05");
  const [result,setResult]=useState(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const model=models.find(m=>m.id===modelId);
  const [reviewing,setReviewing]=useState(null),[reviewData,setReviewData]=useState({part:"",designRevision:"",boy:"",evidenceNote:"",confirmedContent:false,confirmRoleCorrection:false});
  const [reviewed,setReviewed]=useState({}),[selected,setSelected]=useState([]),[notice,setNotice]=useState("");
  const [roleCorrections,setRoleCorrections]=useState([]);
  const [visual,setVisual]=useState(null);
  async function compareVisual(){
    if(busy||!reviewing||reviewing.role!=="PLACEMENT")return;
    setBusy(true);setError("");setVisual(null);
    try{
      const coverPath=model?.mainImage?.previewUrl||model?.mainImage?.thumbnailUrl||model?.imageUrl;
      if(!/^\/api\/(file-hub|desen)\//.test(String(coverPath||"")))throw Error("Modelin doğrulanabilir kapak görseli yok.");
      const params=companyParams(activeMainCompany,{});
      const [cover,pdf]=await Promise.all([apiFetch(coverPath,{params,responseType:"blob",timeoutMs:20000}),apiFetch("/desen/bridge/archive-compare",{method:"POST",body:companyParams(activeMainCompany,{companyId:model.companyId,modelId,...reviewing}),responseType:"blob",timeoutMs:45000})]);
      setVisual(await renderVisualComparison(cover,pdf,reviewing.fileName,model.modelName));
    }catch(e){setError(e?.message||"Görsel karşılaştırma hazırlanamadı.");}finally{setBusy(false);}
  }
  const [linked,setLinked]=useState([]),[published,setPublished]=useState([]);
  async function reviewFile(){
    if(!reviewing||busy)return;
    setBusy(true);setError("");
    try{
      const payload=await apiPost("/desen/bridge/archive-review",companyParams(activeMainCompany,{companyId:model.companyId,modelId,...reviewing,...reviewData}));
      if(!payload?.ok||!["LINKABLE","ALREADY_LINKED","CORRECTION_READY"].includes(payload.data?.status))throw Error("Bağlama kanıtı doğrulanamadı.");
      if(payload.data.status==="ALREADY_LINKED")setLinked(prev=>[...new Set([...prev,reviewing.assetId])]);
      if(payload.data.status==="CORRECTION_READY")setRoleCorrections(prev=>[...new Set([...prev,reviewing.assetId])]);
      setReviewed(prev=>({...prev,[reviewing.assetId]:payload.data.reviewId}));
      setReviewing(null);setVisual(null);setNotice(payload.data.status==="ALREADY_LINKED"?"Mevcut ilişki korundu. Yayın için güncel içerik kanıtı hazır.":"Yetkili içerik incelemesi ve canlı Drive revizyonu kaydedildi. Henüz model bağlantısı veya mobil yayın yok.");
    }catch(e){setError(e?.message||"Kanıt reddedildi.");}finally{setBusy(false);}
  }
  async function bindSelected(){
    if(busy||!selected.length||selected.some(id=>!reviewed[id]))return;
    setBusy(true);setError("");
    try{
      const payload=await apiPost("/desen/bridge/archive-bind",companyParams(activeMainCompany,{companyId:model.companyId,modelId,reviewIds:selected.map(id=>reviewed[id]),confirmRoleCorrection:selected.length===1&&roleCorrections.includes(selected[0])}));
      if(!payload?.ok)throw Error("Bağlama doğrulanamadı.");
      if(payload.data.corrected===1){
        setNotice("Mevcut ilişki Yerleşim olarak düzeltildi. Kart, kapak ve Drive değişmedi. Mobil yayın için yeniden önizleyip içerik kanıtı alın.");
        setResult(null);setReviewed({});setRoleCorrections([]);setSelected([]);onChanged?.();return;
      }
      setNotice(payload.data.linked+" bağ kuruldu · "+payload.data.alreadyLinked+" zaten bağlı. Kapak ve Drive değişmedi. Mobil yayın yapılmadı.");
      setLinked(prev=>[...new Set([...prev,...selected])]);setSelected([]);onChanged?.();
    }catch(e){setError(e?.message||"Kanıt değişti; yeniden tarayın.");setResult(null);setReviewed({});setRoleCorrections([]);setSelected([]);}
    finally{setBusy(false);}
  }
  async function publishSelected(){
    if(busy||!selected.length||selected.some(id=>!linked.includes(id)||published.includes(id)))return;
    setBusy(true);setError("");
    try{
      const payload=await apiPost("/desen/bridge/archive-publish",companyParams(activeMainCompany,{companyId:model.companyId,modelId,reviewIds:selected.map(id=>reviewed[id]),confirmReadyPng:window.confirm("Varsa aynı adlı kayıtlı PNG’ler güncel PSD’nin tam tuvali olarak doğrulandı mı? Hayır seçerseniz yalnız kaynak yayınlanır.")}));
      if(!payload?.ok)throw Error("Mobil yayın doğrulanamadı.");
      setPublished(prev=>[...new Set([...prev,...selected])]);setSelected([]);setNotice(payload.data.published+" dosyanın yayın yetkisi doğrulandı. "+(payload.data.previewReady||0)+" hazır PNG bağlandı; "+(payload.data.previewPending||0)+" PNG bekliyor. Eksikler Model 360 > Dosyalar > Hazır PNG bağla ile tamamlanır. Dönüşüm başlatılmadı.");
    }catch(e){setError(e?.message||"Mobil yayın reddedildi.");}finally{setBusy(false);}
  }
  async function scan(offset=0){
    if(!model?.companyId||busy)return;
    setBusy(true);setError("");if(offset===0){setRoleCorrections([]);setSelected([]);setReviewed({});setLinked([]);setPublished([]);setReviewing(null);setVisual(null);}
    try{
      const response=await apiPost("/desen/bridge/archive-preview",companyParams(activeMainCompany,{companyId:model.companyId,modelId,from,to,offset,mode,role,query,allDates}));
      if(!response?.ok||response.data?.scanBasis!=="FILE_HUB_INDEX_ONLY")throw Error("Arşiv önizlemesi doğrulanamadı.");
      setResult(prev=>offset>0&&prev?{...response.data,items:[...new Map([...prev.items,...response.data.items].map(r=>[r.assetId+"-"+r.locationId,r])).values()],scanned:prev.scanned+response.data.scanned}:response.data);
    }catch(e){setResult(null);setError(e?.message||"Arşiv önizlemesi açılamadı.");}
    finally{setBusy(false);}
  }
  function reset(fn,value){fn(value);setResult(null);setError("");setReviewed({});setRoleCorrections([]);setSelected([]);setReviewing(null);setVisual(null);setLinked([]);setPublished([]);setNotice("");}
  return <WideModal title="Model dosyalarını eşleştir" onClose={onClose}>
    <p>Tek model kartı · dört ayrı kaynak. Önce mevcut ilişkileri görün; önerileri kontrol edin veya dosyayı adı farklı olsa da elle arayıp seçin. Bağlama ve mobil yayın ayrı işlemlerdir. Drive orijinalleri ve kapak değiştirilmez.</p>
    <div className="dsg-filter-grid">
      <label>Mevcut model<select disabled={busy||Boolean(initialModelId)} value={modelId} onChange={e=>reset(setModelId,e.target.value)}><option value="">Model seçin</option>{models.filter(m=>m.companyId).map(m=><option key={m.id} value={m.id}>{m.modelName} · {m.companyName||m.companyId}</option>)}</select></label>
      <label>Dosya listesi<select disabled={busy} value={mode} onChange={e=>reset(setMode,e.target.value)}><option value="LINKED">Bu modele bağlı dosyalar</option><option value="SUGGESTED">İsimden önerilenler</option><option value="MANUAL">Elle dosya ara ve seç</option></select></label>
      <label>Kaynak klasör<select disabled={busy} value={role} onChange={e=>reset(setRole,e.target.value)}><option value="">Dört kaynak</option>{Object.entries(roles).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      {mode==="MANUAL"&&<label>Dosya / klasör adı<input disabled={busy} value={query} placeholder="Dosya adının en az 2 harfi" onChange={e=>reset(setQuery,e.target.value)}/></label>}
      {mode!=="SUGGESTED"&&<label><input type="checkbox" disabled={busy} checked={allDates} onChange={e=>reset(setAllDates,e.target.checked)}/> Tüm indeks tarihleri</label>}
      <label>Drive değişiklik başlangıcı<input type="date" disabled={busy||(mode!=="SUGGESTED"&&allDates)} value={from} onChange={e=>reset(setFrom,e.target.value)}/></label>
      <label>Drive değişiklik bitişi<input type="date" disabled={busy||(mode!=="SUGGESTED"&&allDates)} value={to} onChange={e=>reset(setTo,e.target.value)}/></label>
      <button type="button" className="dsg-btn primary" disabled={!model?.companyId||busy||(mode==="MANUAL"&&query.trim().length<2)||((mode==="SUGGESTED"||!allDates)&&(!from||!to||from>to))} onClick={()=>scan()}>{busy?"Okunuyor…":mode==="MANUAL"?"İndekste ara":"Dosyaları göster"}</button>
    </div>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {reviewing&&<section><h3>Dosya içeriği ve revizyon incelemesi: {reviewing.fileName}</h3>
      <p>Drive dosya kimliği: {reviewing.providerFileId}. Gerçek dosyayı ve müşteri/model/parça kanıtını kendi yetkili Drive oturumunuzda kontrol edin. İsim benzerliği yeterli değildir. <a href={"https://drive.google.com/open?id="+encodeURIComponent(reviewing.providerFileId)} target="_blank" rel="noreferrer">Drive dosyasını aç</a></p>
      {reviewing.role==="PLACEMENT"&&<><button type="button" className="dsg-btn primary" disabled={busy} onClick={compareVisual}>{busy?"Karşılaştırılıyor…":"Model ve yerleşim görselini karşılaştır"}</button>{visual&&<div className="dsg-visual-evidence"><p><strong>Dosya adı:</strong> {visual.evidence.name?"Model adı bulundu":"Eşleşmedi"} · <strong>PDF metni:</strong> {visual.evidence.pdfText?"Model adı bulundu":"Bulunamadı"} · <strong>Görsel benzerlik:</strong> {visual.best?Math.round(visual.best.score*100)+"/100 (sayfa "+visual.best.page+")":"Yeterli detay yok"}. Bu değer güven olasılığı veya otomatik onay değildir. İlk {visual.pages.length}/{visual.totalPages} sayfa incelendi.</p><div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,230px),1fr))",gap:12}}><figure><img src={visual.cover} alt="Mevcut model kapağı" style={{width:"100%",maxHeight:420,objectFit:"contain"}}/><figcaption>Model görseli</figcaption></figure>{visual.pages.map(page=><figure key={page.page}><div style={{position:"relative"}}><img src={page.image} alt={"Yerleşim sayfası "+page.page} style={{width:"100%",display:"block"}}/>{visual.best?.page===page.page&&<div aria-hidden="true" style={{position:"absolute",border:"2px solid #2877cb",left:100*visual.best.x+"%",top:100*visual.best.y+"%",width:100*visual.best.w+"%",height:100*visual.best.h+"%",pointerEvents:"none"}}/>}</div><figcaption>Yerleşim · sayfa {page.page}</figcaption></figure>)}</div></div>}</>}
      {reviewing.manualSelected&&<p>Elle seçilen dosya: adı modelle uyuşmuyor. İçeriğin bu modele ait olduğunun sorumluluğu yetkili incelemededir.</p>}
      <label>Baskı bölgesi<select disabled={busy} value={reviewData.part} onChange={e=>setReviewData(p=>({...p,part:e.target.value}))}><option value="">Seçin</option>{["MODEL","FRONT","BACK","ARM","LEFT_SLEEVE","RIGHT_SLEEVE","NECK","NECK_LABEL","LEFT_LEG","RIGHT_LEG","POCKET","COLLAR","OTHER"].map(p=><option key={p}>{p}</option>)}</select></label>
      <label>Gerçek desen revizyonu<input disabled={busy} maxLength={80} value={reviewData.designRevision} onChange={e=>setReviewData(p=>({...p,designRevision:e.target.value}))}/></label>
      <label>BOY (giden PSD için zorunlu)<input disabled={busy} maxLength={80} value={reviewData.boy} onChange={e=>setReviewData(p=>({...p,boy:e.target.value}))}/></label>
      <label>Bağımsız içerik kanıtı / referansı<textarea disabled={busy} maxLength={300} value={reviewData.evidenceNote} onChange={e=>setReviewData(p=>({...p,evidenceNote:e.target.value}))}/></label>
      <label><input disabled={busy} type="checkbox" checked={reviewData.confirmedContent} onChange={e=>setReviewData(p=>({...p,confirmedContent:e.target.checked}))}/> Gerçek dosya içeriği, müşteri/model, baskı bölgesi ve revizyonu kontrol ettim.</label>
      {reviewing.reason==="PLACEMENT_ROLE_CORRECTION"&&<label><input disabled={busy} type="checkbox" checked={reviewData.confirmRoleCorrection} onChange={e=>setReviewData(p=>({...p,confirmRoleCorrection:e.target.checked}))}/> Bu dosyanın mevcut ilişkisini yalnızca Yerleşim olarak düzelt. Yeni kopya veya mobil yayın oluşturma.</label>}
      <button className="dsg-btn" disabled={busy} onClick={()=>{setReviewing(null);setVisual(null);}}>İptal</button><button className="dsg-btn primary" disabled={busy||!reviewData.confirmedContent||!reviewData.part||!reviewData.designRevision||reviewData.evidenceNote.trim().length<12||(reviewing.reason==='PLACEMENT_ROLE_CORRECTION'&&!reviewData.confirmRoleCorrection)} onClick={reviewFile}>Kanıtı doğrula (bağlama yok)</button>
    </section>}
    {result&&<><p>{result.scanned} indeks satırı okundu. Bu bir Drive yeniden taraması değildir. Eksik JPEG tek başına hata değildir.</p>{!result.items.length&&<p>Bu sayfada uygun dosya yok. Kaynak filtresini veya dosya adını değiştirin; sonraki sayfa varsa devam edin.</p>}
      <p>Bağlanabilir: {Object.keys(reviewed).filter(id=>!linked.includes(id)).length} · Zaten bağlı (indeks): {result.items.filter(r=>(r.status==="ALREADY_LINKED"||linked.includes(r.assetId))).length} · İnceleme gerekli: {result.items.filter(r=>r.status==="REVIEW_REQUIRED"&&!reviewed[r.assetId]).length}</p>
      {Object.entries(roles).map(([role,label])=><section key={role}><h3>{label}</h3><div className="dsg-table-wrap"><table className="dsg-table"><thead><tr><th>Dosya</th><th>Drive değişikliği / SHA-256</th><th>Durum</th></tr></thead><tbody>{result.items.filter(r=>r.role===role).map(r=><tr key={r.assetId+"-"+r.providerFileId}><td><a href={"https://drive.google.com/open?id="+encodeURIComponent(r.providerFileId)} target="_blank" rel="noreferrer">{r.fileName}</a><small>{r.relativePath}</small>{r.manualSelected&&<small>Elle seçilecek · isim farklı</small>}</td><td>{r.providerModifiedAt}<small style={{overflowWrap:"anywhere"}}>{r.sha256||"SHA-256 eksik"}</small></td><td>{published.includes(r.assetId)?"Mobilde yayımlandı":linked.includes(r.assetId)?"Zaten bağlı":reviewed[r.assetId]?"Bağlanabilir":r.status==="ALREADY_LINKED"?"Zaten bağlı (indeks)":"İnceleme Gerekli"}<small>{reasons[r.reason]||r.reason}</small>{reviewed[r.assetId]?<label><input type="checkbox" disabled={busy||published.includes(r.assetId)} checked={selected.includes(r.assetId)} onChange={e=>setSelected(p=>e.target.checked?(p.length<10?[...p,r.assetId]:p):p.filter(id=>id!==r.assetId))}/> Seç</label>:(r.reason==="MODEL_PART_REVISION_PROOF_REQUIRED"||r.reason==="PLACEMENT_ROLE_CORRECTION"||r.status==="ALREADY_LINKED")?<button type="button" className="dsg-btn" disabled={busy} onClick={()=>{setVisual(null);setReviewing(r);setReviewData({part:"",designRevision:"",boy:"",evidenceNote:"",confirmedContent:false,confirmRoleCorrection:false});}}>{r.status==="ALREADY_LINKED"?"Yayın için içerik kanıtı":"İçerik kanıtı"}</button>:null}</td></tr>)}</tbody></table></div></section>)}
      <button type="button" className="dsg-btn" disabled={busy||result.nextOffset==null} onClick={()=>scan(result.nextOffset)}>Sonraki tarama sayfası</button>
      <button type="button" className="dsg-btn primary" disabled={busy||!selected.length||selected.some(id=>linked.includes(id))||(selected.length!==1&&selected.some(id=>roleCorrections.includes(id)))} onClick={bindSelected}>{selected.some(id=>roleCorrections.includes(id))?"Mevcut rolü Yerleşim yap":"Seçilenleri Bağla ("+selected.length+")"}</button>
      <button type="button" className="dsg-btn" disabled={busy||!selected.length||selected.some(id=>!linked.includes(id)||published.includes(id))} onClick={publishSelected}>Seçilenleri Mobilde Yayımla ({selected.length})</button>
    </>}
  </WideModal>;
}
