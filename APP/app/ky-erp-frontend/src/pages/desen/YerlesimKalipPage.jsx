import {apiUpload} from "../../utils/api";
import {RegionIcon} from "./DesenRegionPicker";
import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import {FileImage,Filter,LoaderCircle,Pencil,RefreshCw,Upload} from "lucide-react";
import DesenRegionPicker from "./DesenRegionPicker";
import DesenPlacementPlan from "./DesenPlacementPlan";
import DesenPlateFinder from "./DesenPlateFinder";
import {openModel360Card} from "../../components/shared/model360Bridge";
import {createDesignOperation,getDesignModel,getDesignModels,updateDesignOperation,uploadDesignWorkflowFile} from "../../services/desenWorkflowApi";
import {DesenImage,EmptyState,ImagePreview,Pager,WideModal} from "./DesenWorkflowShared";
const technicalLabel={READY:"Yerleşim hazır",WAITING:"Teknik iş bekliyor",REVIEW:"Teknik kanıt eksik",REVISION_PENDING:"Revize bekliyor",ARCHIVE_CLOSED:"—"};
const OPEN=new Set(["WAITING","REVIEW","REVISION_PENDING"]);
export default function YerlesimKalipPage({activeMainCompany}){
 const [models,setModels]=useState([]),[mode,setMode]=useState(()=>new URLSearchParams(window.location.search).get("modelId")?"NEW":"ALL"),[q,setQ]=useState(""),[company,setCompany]=useState(""),[modelId,setModelId]=useState(()=>new URLSearchParams(window.location.search).get("modelId")||""),[active,setActive]=useState(null),[page,setPage]=useState(0),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[pending,setPending]=useState(null);
 const [sort,setSort]=useState("model_date_desc"),[placementFilter,setPlacementFilter]=useState("");
 const seq=useRef(0);
 const load=useCallback(async()=>{const id=++seq.current;setLoading(true);setMessage("");try{const res=await getDesignModels(activeMainCompany,{sort:"model_date_desc"});if(!Array.isArray(res?.rows))throw Error("Model listesi doğrulanamadı.");if(id===seq.current)setModels(res.rows);}catch(e){if(id===seq.current)setMessage(e.message||"Model listesi okunamadı.");}finally{if(id===seq.current)setLoading(false);}},[activeMainCompany]);
 const invalidateLoad=useCallback(()=>{seq.current++;},[]);
 useEffect(()=>{void load();return invalidateLoad;},[load,invalidateLoad]);
 const companies=useMemo(()=>[...new Map(models.filter(m=>m.companyId).map(m=>[m.companyId,m.companyName||m.companyId])).entries()].sort((a,b)=>a[1].localeCompare(b[1],"tr")), [models]);
 const filtered=useMemo(()=>models.filter(m=>(!company||m.companyId===company)&&(!q.trim()||[m.modelName,m.modelCode,m.companyName].join(" ").toLocaleLowerCase("tr-TR").includes(q.trim().toLocaleLowerCase("tr-TR")))),[models,q,company]);
 const model=filtered.find(m=>m.id===modelId);
 const operations=useMemo(()=>filtered.flatMap(m=>(m.operations||[]).map(o=>({model:m,operation:o}))),[filtered]);
 const hasPlacement=m=>(m.files||[]).some(f=>["PLACEMENT","PLACEMENT_PDF","PLACEMENT_IMAGE","PLACEMENT_FILE"].includes(f.role||f.fileRole));
 const rows=operations.filter(({operation:o})=>mode==="OPEN"?OPEN.has(o.placementEvidence):mode==="ARCHIVE"?o.placementEvidence==="ARCHIVE_CLOSED":mode==="READY"?o.placementEvidence==="READY":true).filter(({model:m})=>!placementFilter||(placementFilter==="yes"?hasPlacement(m):!hasPlacement(m))).sort((a,b)=>{if(sort==="name_asc")return a.model.modelName.localeCompare(b.model.modelName,"tr");const field=sort.startsWith("file_added")?"lastFileAddedAt":"modelSourceCreatedAt";const x=Date.parse(a.model[field])||0,y=Date.parse(b.model[field])||0;return Number(!x)-Number(!y)||(sort.endsWith("_asc")?x-y:y-x)||String(a.model.id).localeCompare(String(b.model.id));});
 useEffect(()=>setPage(0),[mode,q,company,sort,placementFilter]);
 function choose(code,label,position){if(!model||loading||busy)return;const existing=model.operations.find(o=>o.printAreaCode===code);if(existing){setActive({model,operation:existing,position});return;}setPending({modelId:model.id,code,label,position});}
 async function createRegion(){if(!pending||busy)return;setBusy(true);setMessage("");try{const current=await getDesignModel(activeMainCompany,pending.modelId);if(!current?.id)throw Error("Model doğrulanamadı.");let op=current.operations.find(o=>o.printAreaCode===pending.code);let saved=current;if(!op){try{saved=await createDesignOperation(activeMainCompany,current.id,{printAreaCode:pending.code,printAreaName:pending.code==="FRONT"?"Ön":pending.label});}catch(e){if(e.code!=="OPERATION_EXISTS")throw e;saved=await getDesignModel(activeMainCompany,current.id);}op=saved.operations?.find(o=>o.printAreaCode===pending.code);}if(!op)throw Error("Baskı bölgesi kaydı doğrulanamadı.");setPending(null);setActive({model:saved,operation:op,position:pending.position});setModels(old=>old.map(m=>m.id===saved.id?saved:m));}catch(e){setMessage(e.message||"Bölge oluşturulamadı.");}finally{setBusy(false);}}
 const pageCount=Math.ceil(rows.length/30);
 return <>
 <section className="dsg-card"><header className="dsg-card-head"><div><h2>Yerleşim / Kalıp</h2><p>Mevcut modellerin baskı bölgeleri ve yerleşimleri.</p></div><button type="button" className="dsg-btn" onClick={load} disabled={loading}><RefreshCw size={16}/> Yenile</button></header>
 <div className="dsg-work-tabs" role="group" aria-label="Yerleşim görünümü">{[["OPEN","Aktif işler"],["NEW","Yerleşim Bölgeleri"],["READY","Hazır"],["ALL","Tüm kayıtlar"]].map(([v,l])=><button type="button" key={v} className="dsg-btn" aria-pressed={mode===v} onClick={()=>setMode(v)}>{l}{v==="OPEN"?" ("+operations.filter(({operation:o})=>OPEN.has(o.placementEvidence)).length+")":""}</button>)}</div>
 <div className="dsg-work-select"><label><span>Model veya firma ara</span><input value={q} onChange={e=>{setQ(e.target.value);setModelId("");}} placeholder="Model adı"/></label><label><span>Firma</span><select value={company} onChange={e=>{setCompany(e.target.value);setModelId("");}}><option value="">Tüm firmalar</option>{companies.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label></div>
 {mode==="NEW"&&<><div className="dsg-work-select" style={{marginTop:10}}><label><span>Model kartı</span><select value={modelId} disabled={loading} onChange={e=>setModelId(e.target.value)}><option value="">Model seçin ({filtered.length})</option>{filtered.map(m=><option value={m.id} key={m.id}>{m.modelName} · {m.companyName}</option>)}</select></label></div>{model?<div className="dsg-work-model"><span className="dsg-row-thumb">{model.mainImage?<DesenImage src={model.mainImage.thumbnailUrl||model.mainImage.previewUrl} alt=""/>:<FileImage/>}</span><div><strong>{model.modelName}</strong><p>{model.companyName}</p></div><button type="button" className="dsg-btn" onClick={()=>openModel360Card({modelId:model.id,tab:"design",source:"desen"})}>Model 360</button></div>:<p className="dsg-work-note">Mevcut modeli seçin. İkinci model kartı oluşturulmaz.</p>}<DesenRegionPicker frontVariants operations={model?.operations||[]} disabled={!model||loading||busy} onSelect={choose}/><p className="dsg-work-note">Ön orta ve göğüs, ön baskı kaydında ayrı desen parçaları ve referans mesafeleriyle tanımlanır.</p></>}
 </section>
 {message&&<p role="alert" className="dsg-page-message">{message}</p>}
 {loading?<div className="dsg-loading"><LoaderCircle className="spin"/> Model listesi yükleniyor…</div>:mode!=="NEW"&&<section className="dsg-card"><header className="dsg-card-head"><div><h2>{mode==="ARCHIVE"?"Geçmiş yerleşim arşivi":"Baskı bölgesi kayıtları"}</h2><p>{mode==="ARCHIVE"?"Geçmiş kayıtlar üretim onayı değildir.":"Teknik kartı açarak yerleşimi tamamlayın."}</p></div><div className="dsg-result-filters"><span>{rows.length} bölge</span><label>Yerleşim<select value={placementFilter} onChange={e=>setPlacementFilter(e.target.value)}><option value="">Tümü</option><option value="yes">Yerleşimi olan</option><option value="no">Yerleşimi olmayan</option></select></label><label>Sırala<select value={sort} onChange={e=>setSort(e.target.value)}><option value="model_date_desc">Yeni modeller</option><option value="model_date_asc">Eski modeller</option><option value="file_added_desc">Son eklenen dosyalar</option><option value="file_added_asc">İlk eklenen dosyalar</option><option value="name_asc">Model A-Z</option></select></label></div></header>{!rows.length?<EmptyState icon={Filter} title={mode==="OPEN"?"Aktif iş yok":"Bu filtrede kayıt yok"} text="Yeni bir yerleşim bölgesi açabilir veya tüm kayıtları inceleyebilirsiniz." action={<button type="button" className="dsg-btn primary" onClick={()=>setMode("ALL")}>Tüm kayıtlar</button>}/>:<><div className="dsg-table-wrap"><table className="dsg-table"><thead><tr><th>Görsel</th><th>Model / Firma</th><th>Baskı bölgesi</th><th>Yerleşim</th><th>İşlem</th></tr></thead><tbody>{rows.slice(page*30,page*30+30).map(({model:m,operation:o})=><tr key={m.id+":"+o.id} onDoubleClick={()=>setActive({model:m,operation:o})} style={{cursor:"pointer"}}><td><span className="dsg-row-thumb">{m.mainImage?<DesenImage src={m.mainImage.thumbnailUrl||m.mainImage.previewUrl} alt=""/>:<FileImage/>}</span></td><td><strong>{m.modelName}</strong><br/><small>{m.companyName}</small></td><td>{o.printAreaName}</td><td>{hasPlacement(m)?"Var":"Yok"}{o.placementEvidence==="READY"?" · Hazır":""}</td><td><button type="button" className="dsg-btn" onClick={()=>setActive({model:m,operation:o})}><Pencil size={14}/> Aç</button></td></tr>)}</tbody></table></div><Pager index={page} count={pageCount} onPrevious={()=>setPage(v=>Math.max(0,v-1))} onNext={()=>setPage(v=>Math.min(pageCount-1,v+1))}/></>}</section>}
 {q.trim().length>=2&&<DesenPlateFinder activeMainCompany={activeMainCompany} query={q}/>}
 {pending&&<WideModal size="small" title="Yeni baskı bölgesi" subtitle={pending.label} onClose={()=>{if(!busy)setPending(null);}} footer={<><button type="button" className="dsg-btn" disabled={busy} onClick={()=>setPending(null)}>Vazgeç</button><button type="button" className="dsg-btn primary" disabled={busy} onClick={createRegion}>Bölgeyi oluştur</button></>}><p>Mevcut model kartına yeni teknik bölge eklenir. Üretim onayı verilmez.</p>{message&&<p role="alert">{message}</p>}</WideModal>}
 {active&&<PlacementModal key={active.operation.id} activeMainCompany={activeMainCompany} model={active.model} operation={active.operation} position={active.position} onClose={()=>setActive(null)} onSaved={()=>{setActive(null);void load();}}/>}
 </>;
}
function PlacementModal({ activeMainCompany, model, operation, position, onClose, onSaved }) {
  const [draft, setDraft] = useState({ moldType: operation.moldType || "UNDEFINED", moldWidth: operation.moldWidth || "", moldHeight: operation.moldHeight || "", placementStatus: operation.placementStatus || "WAITING", productionReady: operation.productionReady || false, notes: operation.notes || "" });
  const [file, setFile] = useState(null);
  const [linkedPlacement,setLinkedPlacement]=useState(operation.placementFileId||"");
  const [uploaded,setUploaded]=useState(null);
  const [regionFile,setRegionFile]=useState(null);
  const [regionUploaded,setRegionUploaded]=useState(null);
  const [plan,setPlan]=useState(operation.placementPlan||[]);
  const [manualConfirmed,setManualConfirmed]=useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const placement = (model.files || []).find((item) => item.id === linkedPlacement);
  const regionImage=(model.files||[]).find(item=>item.id===operation.regionImageFileId&&item.operationId===operation.id);
  const channelImage = (model.files || []).find((item) => item.id === operation.channelImageFileId);
  const localPreview = useMemo(() => file ? URL.createObjectURL(file) : "", [file]);
  useEffect(() => () => { if (localPreview) URL.revokeObjectURL(localPreview); }, [localPreview]);
  const update = (key, value) => setDraft((current) => ({ ...current, [key]: value }));
  const save = async () => {
    if (busy) return;
    if (draft.productionReady && draft.placementStatus !== "READY") {
      setMessage("Üretime hazır işaretlemek için yerleşim durumu da Hazır olmalıdır.");
      return;
    }
    const ready = draft.placementStatus === "READY" || draft.productionReady;
    const preservedManual=operation.placementApproval?.kind==="MANUAL_PLAN"&&JSON.stringify(plan)===JSON.stringify(operation.placementPlan||[]);
    const width = Number(draft.moldWidth), height = Number(draft.moldHeight);
    if (ready && !manualConfirmed && !preservedManual && (draft.moldType === "UNDEFINED" || !Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0)) {
      setMessage("Hazır işaretlemek için kalıp tipini, eni ve boyu doğru girin.");
      return;
    }
    if (ready && !manualConfirmed && !preservedManual && !file && !placement) {
      setMessage("PDF yüklemeden onay için beden tablosunu doldurun ve manuel teknik onayı işaretleyin.");
      return;
    }
    if (draft.productionReady && (operation.totals?.activeChannelCount || 0) === 0) {
      setMessage("Üretime hazırlamak için baskı kanalları da tamamlanmalıdır.");
      return;
    }
    setBusy(true); setMessage("");
    try {
      let placementFileId = linkedPlacement || "";
      let regionImageFileId=operation.regionImageFileId||"";
      if (file) {
        let upload=uploaded?.source===file?uploaded.result:null;
        if(!upload){if(file.type==="application/pdf"||/\.pdf$/i.test(file.name)){const form=new FormData();form.append("file",file);form.append("fileRole","PLACEMENT");const slug=activeMainCompany?.slug||activeMainCompany?.id||"";const response=await apiUpload("/model-files/"+encodeURIComponent(model.id)+"/upload?mainCompanySlug="+encodeURIComponent(slug),form);if(!response?.data?.archived||!response.data.assetId)throw Error("Drive yerleşim kaydı doğrulanamadı.");upload={file:{id:response.data.assetId}};}else{upload=await uploadDesignWorkflowFile(activeMainCompany,model.id,operation.id,file,"PLACEMENT_IMAGE");}setUploaded({source:file,result:upload});}
        placementFileId=upload?.file?.id||"";
        if (!placementFileId) throw new Error("Yerleşim dosyası sunucudan doğrulanamadı; teknik kayıt tamamlanmadı.");
      }
      if(regionFile){const result=regionUploaded?.source===regionFile?regionUploaded.result:await uploadDesignWorkflowFile(activeMainCompany,model.id,operation.id,regionFile,"REGION_IMAGE");setRegionUploaded({source:regionFile,result});regionImageFileId=result?.file?.id||"";if(!regionImageFileId)throw Error("Bölge görseli doğrulanamadı.");}
      await updateDesignOperation(activeMainCompany, operation.id, {
        modelId:model.id,regionImageFileId,
        ...draft,
        placementFileId,
        placementStatus: draft.placementStatus,
        placementPlan:plan,
        manualPlacementConfirmed:manualConfirmed,
      });
      onSaved();
    } catch (error) { setMessage(error?.message || "Teknik kayıt tamamlanamadı."); }
    finally { setBusy(false); }
  };
  const originalDraft={moldType:operation.moldType||"UNDEFINED",moldWidth:operation.moldWidth||"",moldHeight:operation.moldHeight||"",placementStatus:operation.placementStatus||"WAITING",productionReady:operation.productionReady||false,notes:operation.notes||""};
  const dirty=JSON.stringify(draft)!==JSON.stringify(originalDraft)||JSON.stringify(plan)!==JSON.stringify(operation.placementPlan||[])||linkedPlacement!==(operation.placementFileId||"")||Boolean(file||regionFile||manualConfirmed);
  return <WideModal title="Yerleşim / Kalıp" subtitle={`${model.modelName} · ${model.companyName} · ${operation.printAreaName}`} onClose={onClose} onSave={save} dirty={dirty} footer={<><span className="dsg-foot-message">{message}</span><button className="dsg-btn ghost" onClick={onClose}>Vazgeç</button><button className="dsg-btn primary" onClick={save} disabled={busy||!dirty}>Kaydet</button></>}>
    <button type="button" className="dsg-btn" onClick={()=>openModel360Card({modelId:model.id,tab:"design",source:"desen"})}>Model 360 · Dosyalar</button>
    <div className="dsg-placement-summary"><div><ImagePreview src={model.mainImage?.previewUrl} /><strong>Model Görseli</strong></div><div><ImagePreview src={channelImage?.previewUrl} /><strong>Kanal Görseli</strong></div><div>{(file?.type==="application/pdf"||placement?.contentType==="application/pdf")?<span>Yerleşim PDF · dosyayı Model 360 veya yükleme kaydından açın.</span>:<ImagePreview src={localPreview || placement?.previewUrl} />}<strong>Yerleşim Görseli / PDF</strong></div></div>
    <div className="dsg-editor-summary compact"><div><span>Model</span><strong>{model.modelName}</strong></div><div><span>Firma</span><strong>{model.companyName}</strong></div><div><span>Baskı Bölgesi</span><strong>{operation.printAreaName}</strong></div><div><span>Kanal / Kalıp</span><strong>{(operation.totals?.activeChannelCount || 0)} / {(operation.totals?.totalMoldCount || 0)}</strong></div><div><span>Benzersiz Boya</span><strong>{(operation.totals?.uniqueColorCount || 0)}</strong></div></div>
    <div className="dsg-form-grid four placement-form"><label>Kalıp tipi<select value={draft.moldType} onChange={(event) => update("moldType", event.target.value)}><option value="UNDEFINED">Belirsiz</option><option value="K_BOY">K-Boy</option><option value="B_BOY">B-Boy</option><option value="SPECIAL">Özel</option></select></label><label>En (cm)<input type="number" step="0.1" value={draft.moldWidth} onChange={(event) => update("moldWidth", event.target.value)} /></label><label>Boy (cm)<input type="number" step="0.1" value={draft.moldHeight} onChange={(event) => update("moldHeight", event.target.value)} /></label><label>Kontrol durumu<select value={draft.placementStatus} onChange={(event) => update("placementStatus", event.target.value)}>{operation.placementStatus==="ARCHIVE_CLOSED"&&<option value="ARCHIVE_CLOSED">İşlem durumu korunuyor</option>}<option value="WAITING">Yerleşim Bekliyor / yeniden aç</option><option value="READY">Hazır</option><option value="REVISION_PENDING">Revize Bekliyor</option></select></label><label className="dsg-file-input"><Upload size={18} /> Yerleşim Görseli / PDF<input type="file" accept=".jpg,.jpeg,.png,.webp,.pdf" onChange={(event) => setFile(event.target.files?.[0] || null)} /><span>{file?.name || placement?.originalFileName || "Dosya seçilmedi"}</span></label><label className="span-3">Teknik Not<textarea value={draft.notes} onChange={(event) => update("notes", event.target.value)} /></label><label className="dsg-check-label"><input type="checkbox" checked={draft.productionReady} onChange={(event) => update("productionReady", event.target.checked)} /> Üretime Hazır</label></div>
    <section className="dsg-card"><h3>Baskı bölgesi görseli</h3><div className="dsg-work-model"><RegionIcon code={operation.printAreaCode} position={position}/>{regionImage?.previewUrl&&<ImagePreview src={regionImage.previewUrl} alt="Bölge görseli"/>}<label className="dsg-file-input">Görsel seç<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>setRegionFile(e.target.files?.[0]||null)}/><span>{regionFile?.name||regionImage?.fileName||"İsteğe bağlı"}</span></label></div><p className="dsg-work-note">Seçilen bölgenin önizlemesidir; model kapağı değişmez.</p></section>
    <DesenPlacementPlan preferredPosition={position} selectedPlacementId={linkedPlacement} onSelectPlacement={setLinkedPlacement} activeMainCompany={activeMainCompany} model={model} operation={operation} file={file} rows={plan} onChange={value=>{setPlan(value);setManualConfirmed(false);}} confirmed={manualConfirmed} onConfirmed={setManualConfirmed}/>
  </WideModal>;
}
