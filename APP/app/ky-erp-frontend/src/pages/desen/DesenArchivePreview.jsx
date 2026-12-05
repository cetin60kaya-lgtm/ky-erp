import { useState } from "react";
import { apiPost } from "../../utils/api";
import { companyParams } from "../../services/desenWorkflowApi";
import { WideModal } from "./DesenWorkflowShared";
const roles={MODEL_SOURCE:"Modeller / müşteri orijinalleri",MODEL_IMAGE:"Görseller",PLACEMENT:"Yerleşim Dosyaları",OUTGOING_DESIGN:"Giden Desenler"};
const reasons={PLACEMENT_ROLE_CORRECTION:"Aynı Drive dosyasının mevcut rolü Yerleşim olarak düzeltilebilir",ROOT_OR_ROLE_UNVERIFIED:"Kök veya rol doğrulanamadı",REVISION_OR_HASH_UNVERIFIED:"Revizyon veya SHA-256 eksik",SAME_NAME_DIFFERENT_HASH:"Aynı ad, farklı SHA-256",EXISTING_RELATION_CONFLICT:"Mevcut model veya rol ilişkisi çakışıyor",MULTI_MODEL_OUTGOING:"Birden çok model içeren kalıp adayı",DUPLICATE_RELATIONS:"Mükerrer ilişki",EXISTING_RELATION_INDEX_ONLY:"Mevcut File Hub ilişkisi (canlı Drive teyidi değil)",MODEL_PART_REVISION_PROOF_REQUIRED:"Model, parça ve revizyon için bağımsız kanıt gerekli"};
export default function DesenArchivePreview({activeMainCompany,models,onClose}){
  const [modelId,setModelId]=useState("");
  const [from,setFrom]=useState("2026-09-05"),[to,setTo]=useState("2026-12-05");
  const [result,setResult]=useState(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const model=models.find(m=>m.id===modelId);
  const [reviewing,setReviewing]=useState(null),[reviewData,setReviewData]=useState({part:"",designRevision:"",boy:"",evidenceNote:"",confirmedContent:false,confirmRoleCorrection:false});
  const [reviewed,setReviewed]=useState({}),[selected,setSelected]=useState([]),[notice,setNotice]=useState("");
  const [roleCorrections,setRoleCorrections]=useState([]);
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
      setReviewing(null);setNotice(payload.data.status==="ALREADY_LINKED"?"Mevcut ilişki korundu. Yayın için güncel içerik kanıtı hazır.":"Yetkili içerik incelemesi ve canlı Drive revizyonu kaydedildi. Henüz model bağlantısı veya mobil yayın yok.");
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
        setResult(null);setReviewed({});setRoleCorrections([]);setSelected([]);return;
      }
      setNotice(payload.data.linked+" bağ kuruldu · "+payload.data.alreadyLinked+" zaten bağlı. Kapak ve Drive değişmedi. Mobil yayın yapılmadı.");
      setLinked(prev=>[...new Set([...prev,...selected])]);setSelected([]);
    }catch(e){setError(e?.message||"Kanıt değişti; yeniden tarayın.");setResult(null);setReviewed({});setRoleCorrections([]);setSelected([]);}
    finally{setBusy(false);}
  }
  async function publishSelected(){
    if(busy||!selected.length||selected.some(id=>!linked.includes(id)||published.includes(id)))return;
    setBusy(true);setError("");
    try{
      const payload=await apiPost("/desen/bridge/archive-publish",companyParams(activeMainCompany,{companyId:model.companyId,modelId,reviewIds:selected.map(id=>reviewed[id])}));
      if(!payload?.ok)throw Error("Mobil yayın doğrulanamadı.");
      setPublished(prev=>[...new Set([...prev,...selected])]);setSelected([]);setNotice(payload.data.published+" dosya yetkili KY DESEN görüntüleyicisine yayımlandı. Üretim başlangıcı oluşturulmadı.");
    }catch(e){setError(e?.message||"Mobil yayın reddedildi.");}finally{setBusy(false);}
  }
  async function scan(offset=0){
    if(!model?.companyId||busy)return;
    setBusy(true);setError("");if(offset===0){setRoleCorrections([]);setSelected([]);setReviewed({});setLinked([]);setPublished([]);setReviewing(null);}
    try{
      const response=await apiPost("/desen/bridge/archive-preview",companyParams(activeMainCompany,{companyId:model.companyId,modelId,from,to,offset}));
      if(!response?.ok||response.data?.scanBasis!=="FILE_HUB_INDEX_ONLY")throw Error("Arşiv önizlemesi doğrulanamadı.");
      setResult(prev=>offset>0&&prev?{...response.data,items:[...new Map([...prev.items,...response.data.items].map(r=>[r.assetId+"-"+r.locationId,r])).values()],scanned:prev.scanned+response.data.scanned}:response.data);
    }catch(e){setResult(null);setError(e?.message||"Arşiv önizlemesi açılamadı.");}
    finally{setBusy(false);}
  }
  function reset(fn,value){fn(value);setResult(null);setError("");setReviewed({});setRoleCorrections([]);setSelected([]);setReviewing(null);setLinked([]);setPublished([]);setNotice("");}
  return <WideModal title="Drive Eşleştirme Önizlemesi" onClose={onClose}>
    <p>Salt okunur File Hub aday listesi. Drive değişiklik tarihi üretim tarihi değildir. İsim yalnız adaydır. Yetkili içerik incelemesi ve canlı Drive kanıtı bağlamadan ayrıdır; mobil yayın ayrı onayla yapılır. Kapak değiştirilmez.</p>
    <div className="dsg-filter-grid">
      <label>Mevcut model<select disabled={busy} value={modelId} onChange={e=>reset(setModelId,e.target.value)}><option value="">Model seçin</option>{models.filter(m=>m.companyId).map(m=><option key={m.id} value={m.id}>{m.modelName} · {m.companyName||m.companyId}</option>)}</select></label>
      <label>Drive değişiklik başlangıcı<input type="date" disabled={busy} value={from} onChange={e=>reset(setFrom,e.target.value)}/></label>
      <label>Drive değişiklik bitişi<input type="date" disabled={busy} value={to} onChange={e=>reset(setTo,e.target.value)}/></label>
      <button type="button" className="dsg-btn primary" disabled={!model?.companyId||busy||!from||!to||from>to} onClick={()=>scan()}>{busy?"Taranıyor…":"Önizle"}</button>
    </div>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {reviewing&&<section><h3>Dosya içeriği ve revizyon incelemesi: {reviewing.fileName}</h3>
      <p>Drive dosya kimliği: {reviewing.providerFileId}. Gerçek dosyayı ve müşteri/model/parça kanıtını kendi yetkili Drive oturumunuzda kontrol edin. İsim benzerliği yeterli değildir.</p>
      <label>Baskı bölgesi<select disabled={busy} value={reviewData.part} onChange={e=>setReviewData(p=>({...p,part:e.target.value}))}><option value="">Seçin</option>{["MODEL","FRONT","BACK","ARM","LEFT_SLEEVE","RIGHT_SLEEVE","NECK","NECK_LABEL","LEFT_LEG","RIGHT_LEG","POCKET","COLLAR","OTHER"].map(p=><option key={p}>{p}</option>)}</select></label>
      <label>Gerçek desen revizyonu<input disabled={busy} maxLength={80} value={reviewData.designRevision} onChange={e=>setReviewData(p=>({...p,designRevision:e.target.value}))}/></label>
      <label>BOY (giden PSD için zorunlu)<input disabled={busy} maxLength={80} value={reviewData.boy} onChange={e=>setReviewData(p=>({...p,boy:e.target.value}))}/></label>
      <label>Bağımsız içerik kanıtı / referansı<textarea disabled={busy} maxLength={300} value={reviewData.evidenceNote} onChange={e=>setReviewData(p=>({...p,evidenceNote:e.target.value}))}/></label>
      <label><input disabled={busy} type="checkbox" checked={reviewData.confirmedContent} onChange={e=>setReviewData(p=>({...p,confirmedContent:e.target.checked}))}/> Gerçek dosya içeriği, müşteri/model, baskı bölgesi ve revizyonu kontrol ettim.</label>
      {reviewing.reason==="PLACEMENT_ROLE_CORRECTION"&&<label><input disabled={busy} type="checkbox" checked={reviewData.confirmRoleCorrection} onChange={e=>setReviewData(p=>({...p,confirmRoleCorrection:e.target.checked}))}/> Bu dosyanın mevcut ilişkisini yalnızca Yerleşim olarak düzelt. Yeni kopya veya mobil yayın oluşturma.</label>}
      <button className="dsg-btn" disabled={busy} onClick={()=>setReviewing(null)}>İptal</button><button className="dsg-btn primary" disabled={busy||!reviewData.confirmedContent||!reviewData.part||!reviewData.designRevision||reviewData.evidenceNote.trim().length<12||(reviewing.reason==='PLACEMENT_ROLE_CORRECTION'&&!reviewData.confirmRoleCorrection)} onClick={reviewFile}>Kanıtı doğrula (bağlama yok)</button>
    </section>}
    {result&&<><p>{result.scanned} indeks satırı tarandı. Bu sayfa tam Drive envanteri değildir. Eksik JPEG tek başına hata değildir.</p>
      <p>Bağlanabilir: {Object.keys(reviewed).filter(id=>!linked.includes(id)).length} · Zaten bağlı (indeks): {result.items.filter(r=>(r.status==="ALREADY_LINKED"||linked.includes(r.assetId))).length} · İnceleme gerekli: {result.items.filter(r=>r.status==="REVIEW_REQUIRED"&&!reviewed[r.assetId]).length}</p>
      {Object.entries(roles).map(([role,label])=><section key={role}><h3>{label}</h3><div className="dsg-table-wrap"><table className="dsg-table"><thead><tr><th>Dosya</th><th>Drive değişikliği / SHA-256</th><th>Durum</th></tr></thead><tbody>{result.items.filter(r=>r.role===role).map(r=><tr key={r.assetId+"-"+r.providerFileId}><td>{r.fileName}<small>{r.relativePath}</small></td><td>{r.providerModifiedAt}<small style={{overflowWrap:"anywhere"}}>{r.sha256||"SHA-256 eksik"}</small></td><td>{published.includes(r.assetId)?"Mobilde yayımlandı":linked.includes(r.assetId)?"Zaten bağlı":reviewed[r.assetId]?"Bağlanabilir":r.status==="ALREADY_LINKED"?"Zaten bağlı (indeks)":"İnceleme Gerekli"}<small>{reasons[r.reason]||r.reason}</small>{reviewed[r.assetId]?<label><input type="checkbox" disabled={busy||published.includes(r.assetId)} checked={selected.includes(r.assetId)} onChange={e=>setSelected(p=>e.target.checked?(p.length<10?[...p,r.assetId]:p):p.filter(id=>id!==r.assetId))}/> Seç</label>:(r.reason==="MODEL_PART_REVISION_PROOF_REQUIRED"||r.reason==="PLACEMENT_ROLE_CORRECTION"||r.status==="ALREADY_LINKED")?<button type="button" className="dsg-btn" disabled={busy} onClick={()=>{setReviewing(r);setReviewData({part:"",designRevision:"",boy:"",evidenceNote:"",confirmedContent:false,confirmRoleCorrection:false});}}>{r.status==="ALREADY_LINKED"?"Yayın için içerik kanıtı":"İçerik kanıtı"}</button>:null}</td></tr>)}</tbody></table></div></section>)}
      <button type="button" className="dsg-btn" disabled={busy||result.nextOffset==null} onClick={()=>scan(result.nextOffset)}>Sonraki tarama sayfası</button>
      <button type="button" className="dsg-btn primary" disabled={busy||!selected.length||selected.some(id=>linked.includes(id))||(selected.length!==1&&selected.some(id=>roleCorrections.includes(id)))} onClick={bindSelected}>{selected.some(id=>roleCorrections.includes(id))?"Mevcut rolü Yerleşim yap":"Seçilenleri Bağla ("+selected.length+")"}</button>
      <button type="button" className="dsg-btn" disabled={busy||!selected.length||selected.some(id=>!linked.includes(id)||published.includes(id))} onClick={publishSelected}>Seçilenleri Mobilde Yayımla ({selected.length})</button>
    </>}
  </WideModal>;
}
