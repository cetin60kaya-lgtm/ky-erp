import {useEffect,useState,useCallback} from "react";
import {apiPost} from "../../utils/api";
import {companyParams,getDesignCompanies} from "../../services/desenWorkflowApi";
import {openModel360Card} from "../../components/shared/model360Bridge";
import {WideModal} from "./DesenWorkflowShared";
const labels={MODEL_SOURCE:"Modeller / müşteri orijinalleri",MODEL_IMAGE:"Görseller",PLACEMENT:"Yerleşim Dosyaları",OUTGOING_DESIGN:"Giden Desenler"};
export default function DesenSourceOverview({activeMainCompany}){
 const [data,setData]=useState(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const [offset,setOffset]=useState(0);
 const [candidate,setCandidate]=useState(null),[companies,setCompanies]=useState([]),[companyId,setCompanyId]=useState(""),[confirmed,setConfirmed]=useState(false),[notice,setNotice]=useState("");
 const load=useCallback(async(offset=0)=>{
  setBusy(true);setError("");
  try{
   const response=await apiPost("/desen/bridge/source-overview",companyParams(activeMainCompany,{offset}));
   if(!response?.ok||response.data?.basis!=="FILE_HUB_INDEX_ONLY")throw Error("İndeks doğrulanamadı.");
   setData(response.data);setOffset(offset);
  }catch(e){setError(e?.message||"Drive indeks özeti okunamadı.");}finally{setBusy(false);}
 },[activeMainCompany]);
 useEffect(()=>{void load();},[load]);
 async function review(row){
  setCandidate(row);setCompanyId("");setConfirmed(false);setNotice("");setError("");
  try{setCompanies(await getDesignCompanies(activeMainCompany));}catch(e){setCompanies([]);setError(e?.message||"Firma listesi okunamadı.");}
 }
 async function createCard(){
  if(busy||!candidate||!companyId||!confirmed)return;
  setBusy(true);setError("");
  try{
   const response=await apiPost("/desen/bridge/source-card",companyParams(activeMainCompany,{...candidate,companyId,confirmedContent:true}));
   if(!response?.ok||!response.data?.modelId)throw Error("Model kimliği doğrulanamadı.");
   const r=response.data;setCandidate(null);setNotice(r.linked?(r.created?"Model kartı açıldı ve kaynak dosya bağlandı.":"Mevcut model kartına kaynak bağlandı."):"Model kartı doğrulandı; kaynak ilişkisi doğrulanmadı.");
   openModel360Card({modelId:r.modelId,tab:"design",source:"desen"});void load(offset); 
  }catch(e){setError(e?.message||"Model kartı doğrulanamadı.");}finally{setBusy(false);}
 }
 return <section className="dsg-card">
   <header className="dsg-card-head"><div><h2>Google Drive / File Hub · Gelen kaynaklar</h2><p>Dört dosya rolü, mevcut File Hub otomatik taramasından okunur. Buradaki düğme durumu yeniler; ikinci tarama başlatmaz. Kısmi sonuç toplam envanter değildir.</p></div><button className="dsg-btn" disabled={busy} onClick={()=>load()}>İndeksi Oku</button></header>
   {error&&<p role="alert" className="dsg-page-message">{error}</p>}{notice&&<p role="status">{notice}</p>}
   {busy&&!data?<p>İndeks okunuyor…</p>:null}
   {data&&<><div className="dsg-summary-grid reports">{data.roles.map(r=><article key={r.role} className={r.active?"blue":"orange"}><div><span>{labels[r.role]}</span><strong>{r.indexed==null?"—":r.sampleLimited?r.indexed+"+ (örnek)":r.indexed}</strong><small>{r.readStatus==="OK"?(r.linked+" bağlı · "+r.unlinked+" bağlantısız"+(r.sampleLimited?" · örnek sayfa":"")):r.readStatus==="READ_ERROR"?"İndeks okunamadı":r.readStatus==="AMBIGUOUS"?"Birden çok atama · kontrol gerekli":"Kaynak ataması doğrulanmadı"}{r.role==="MODEL_IMAGE"&&r.previewPending!=null?" · "+r.previewPending+" önizleme cache bekliyor":""}</small><small>{r.connectionStatus||"Bağlantı bilinmiyor"} · {r.syncState||"Tarama durumu bilinmiyor"}{r.pendingFolders!=null?" · "+r.pendingFolders+" klasör kaldı":""}</small><small>{r.deltaCheckedAt?"Son değişiklik kontrolü: "+new Date(r.deltaCheckedAt).toLocaleString("tr-TR"):"Değişiklik kontrolü doğrulanmadı"}</small><small>{r.lastSyncAt?"Son indeks: "+new Date(r.lastSyncAt).toLocaleString("tr-TR"):"Son indeks zamanı bilinmiyor"}</small></div></article>)}</div>
   <h3>Model klasöründen kart açma adayları</h3><p>Henüz model bağlantısı olmayan müşteri kaynakları. Dosya adı tek başına firma veya model kanıtı değildir; yalnız gerçek içerik ve müşteri doğrulanarak mevcut kart açılır veya yeni kart oluşturulur.</p>
   <div className="dsg-table-wrap"><table className="dsg-table"><thead><tr><th>Model klasörü</th><th>Kaynak</th><th>Drive değişikliği</th><th>İşlem</th></tr></thead><tbody>{data.candidates.map(r=><tr key={r.locationId}><td>{r.modelName||"İnceleme gerekli"}</td><td>{r.fileName}</td><td>{r.providerModifiedAt}</td><td><button className="dsg-btn" disabled={!r.canReview||busy} onClick={()=>review(r)}>Kartı kontrol et / aç</button></td></tr>)}</tbody></table></div>
   {data.candidateStatus!=="OK"?<p role="alert">Kaynak adayları okunamadı veya atama yok. Diğer rollerin bilgileri korunuyor.</p>:!data.candidates.length&&<p>Bu sayfada bağlantısız kaynak yok; sonraki sayfa varsa inceleyebilirsiniz.</p>}
   <button className="dsg-btn" disabled={busy||offset===0} onClick={()=>load(Math.max(0,offset-30))}>Önceki sayfa</button> <button className="dsg-btn" disabled={busy||data.nextOffset==null} onClick={()=>load(data.nextOffset)}>Sonraki kaynak sayfası</button></>}
   {candidate&&<WideModal title="Drive kaynağından model kartı" onClose={()=>{if(!busy)setCandidate(null);}}>
     <p><strong>{candidate.modelName}</strong> · {candidate.fileName}</p><p>Kaynak: {candidate.relativePath}</p>
     <label>Müşteri<select disabled={busy} value={companyId} onChange={e=>setCompanyId(e.target.value)}><option value="">Müşteri seçin</option>{companies.map(c=><option key={c.id} value={c.id}>{c.displayName||c.name}</option>)}</select></label>
     <label><input disabled={busy} type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Gerçek Drive içeriğini ve seçilen müşteri/model kimliğini kontrol ettim.</label>
     {error&&<p role="alert">{error}</p>}<button className="dsg-btn primary" disabled={busy||!companyId||!confirmed} onClick={createCard}>Mevcut kartı aç / yoksa oluştur</button>
   </WideModal>}
 </section>;
}
