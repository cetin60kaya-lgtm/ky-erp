import { useState } from "react";
import { apiPost } from "../../utils/api";
import { companyParams } from "../../services/desenWorkflowApi";
import { WideModal } from "./DesenWorkflowShared";
const roles={MODEL_SOURCE:"Modeller / müşteri orijinalleri",MODEL_IMAGE:"Görseller",PLACEMENT:"Yerleşim Dosyaları",OUTGOING_DESIGN:"Giden Desenler"};
const reasons={ROOT_OR_ROLE_UNVERIFIED:"Kök veya rol doğrulanamadı",REVISION_OR_HASH_UNVERIFIED:"Revizyon veya SHA-256 eksik",SAME_NAME_DIFFERENT_HASH:"Aynı ad, farklı SHA-256",EXISTING_RELATION_CONFLICT:"Mevcut model veya rol ilişkisi çakışıyor",MULTI_MODEL_OUTGOING:"Birden çok model içeren kalıp adayı",DUPLICATE_RELATIONS:"Mükerrer ilişki",EXISTING_RELATION_INDEX_ONLY:"Mevcut File Hub ilişkisi (canlı Drive teyidi değil)",MODEL_PART_REVISION_PROOF_REQUIRED:"Model, parça ve revizyon için bağımsız kanıt gerekli"};
export default function DesenArchivePreview({activeMainCompany,models,onClose}){
  const [modelId,setModelId]=useState("");
  const [from,setFrom]=useState("2026-09-05"),[to,setTo]=useState("2026-12-05");
  const [result,setResult]=useState(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const model=models.find(m=>m.id===modelId);
  async function scan(offset=0){
    if(!model?.companyId||busy)return;
    setBusy(true);setError("");
    try{
      const response=await apiPost("/desen/bridge/archive-preview",companyParams(activeMainCompany,{companyId:model.companyId,modelId,from,to,offset}));
      if(!response?.ok||response.data?.scanBasis!=="FILE_HUB_INDEX_ONLY")throw Error("Arşiv önizlemesi doğrulanamadı.");
      setResult(response.data);
    }catch(e){setResult(null);setError(e?.message||"Arşiv önizlemesi açılamadı.");}
    finally{setBusy(false);}
  }
  function reset(fn,value){fn(value);setResult(null);setError("");}
  return <WideModal title="Drive Eşleştirme Önizlemesi" onClose={onClose}>
    <p>Salt okunur File Hub aday listesi. Drive değişiklik tarihi üretim tarihi değildir. Canlı Drive ve model/parça kanıtı olmadan bağlama veya mobil yayın yapılmaz.</p>
    <div className="dsg-filter-grid">
      <label>Mevcut model<select disabled={busy} value={modelId} onChange={e=>reset(setModelId,e.target.value)}><option value="">Model seçin</option>{models.filter(m=>m.companyId).map(m=><option key={m.id} value={m.id}>{m.modelName} · {m.companyName||m.companyId}</option>)}</select></label>
      <label>Drive değişiklik başlangıcı<input type="date" disabled={busy} value={from} onChange={e=>reset(setFrom,e.target.value)}/></label>
      <label>Drive değişiklik bitişi<input type="date" disabled={busy} value={to} onChange={e=>reset(setTo,e.target.value)}/></label>
      <button type="button" className="dsg-btn primary" disabled={!model?.companyId||busy||!from||!to||from>to} onClick={()=>scan()}>{busy?"Taranıyor…":"Önizle"}</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {result&&<><p>{result.scanned} indeks satırı tarandı. Bu sayfa tam Drive envanteri değildir. Eksik JPEG tek başına hata değildir.</p>
      <p>Bağlanabilir: 0 · Zaten bağlı (indeks): {result.items.filter(r=>r.status==="ALREADY_LINKED").length} · İnceleme gerekli: {result.items.filter(r=>r.status==="REVIEW_REQUIRED").length}</p>
      {Object.entries(roles).map(([role,label])=><section key={role}><h3>{label}</h3><div className="dsg-table-wrap"><table className="dsg-table"><thead><tr><th>Dosya</th><th>Drive değişikliği / SHA-256</th><th>Durum</th></tr></thead><tbody>{result.items.filter(r=>r.role===role).map(r=><tr key={r.assetId+"-"+r.providerFileId}><td>{r.fileName}<small>{r.relativePath}</small></td><td>{r.providerModifiedAt}<small style={{overflowWrap:"anywhere"}}>{r.sha256||"SHA-256 eksik"}</small></td><td>{r.status==="ALREADY_LINKED"?"Zaten bağlı (indeks)":"İnceleme Gerekli"}<small>{reasons[r.reason]||r.reason}</small></td></tr>)}</tbody></table></div></section>)}
      <button type="button" className="dsg-btn" disabled={busy||result.nextOffset==null} onClick={()=>scan(result.nextOffset)}>Sonraki tarama sayfası</button>
      <button type="button" className="dsg-btn" disabled title="Canlı kanıt ve güvenli bağlama henüz tamamlanmadı">Seçilenleri Bağla</button>
    </>}
  </WideModal>;
}
