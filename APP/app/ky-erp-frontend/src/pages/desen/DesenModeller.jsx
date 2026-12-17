import DesenImageArrivals from "./DesenImageArrivals";
import DesenIndexQaImport from "./DesenIndexQaImport";
import {smallDesignPreviewUrl} from "./desenPreviewUrl";
import DesenArchivePreview from "./DesenArchivePreview";
import { finishManualDesignImage } from "./desenManualSave";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Archive,
  CheckSquare,
  Download,
  FileImage,
  Grid2X2,
  List,
  LoaderCircle,
  Layers3,
  MoreHorizontal,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  Factory,
  ScanLine,
  Search,
  Square,
} from "lucide-react";
import {
  analyzeDesignModels,
  archiveDesignModel,
  downloadDesignReport,
  getDesignCompanies,
  getDesignModels,
  getDesignModel,
  syncDesignDyehouse,
  updateDesignModel,
  uploadDesignWorkflowFile,
} from "../../services/desenWorkflowApi";
import DesenPlateFinder from "./DesenPlateFinder";
import { createProductionCenterModel } from "../../services/productionCenterApi";
import {openModel360Card} from "../../components/shared/model360Bridge";
import { loadModuleData, moduleLoadMessage } from "../../utils/resilientDataLoader";
import {
  DesenImage,
  ImagePreview,
  EmptyState,
  formatDate,
  ModelDetailModal,
  ModelEditorModal,
  MODEL_STATUSES,
  Pager,
  PRINT_AREAS,
  StatusBadge,
  WideModal,
} from "./DesenWorkflowShared";

function cardImage(model){return model.mainImage||model.dtfImage||null;}
function aiStatus(model) {
  return model.aiReviewStatus || (model.mainImage ? "PENDING" : "MISSING");
}
function aiPending(model) { return model.technicalEvidence?.placement!=="ARCHIVE_CLOSED"&&Boolean(model.mainImage) && ["PENDING","REVIEW"].includes(aiStatus(model)); }
function placementText(model){return Array.isArray(model.files)?(model.files.some(f=>["PLACEMENT","PLACEMENT_PDF","PLACEMENT_IMAGE","PLACEMENT_FILE"].includes(f.role))?"Var":"Yok"):"—";}
function FileRoles({model}){const files=model.files||[];const roles=[["DTF aday",["DTF_IMAGE"]],["Kaynak",["SOURCE_FILE","SOURCE_AI","SOURCE_PSD","MODEL_SOURCE"]],["Görsel",["MODEL_IMAGE"]],["Yerleşim",["PLACEMENT","PLACEMENT_PDF","PLACEMENT_IMAGE","PLACEMENT_FILE"]],["Giden Kalıplar",["OUTGOING_DESIGN"]]];return <div className="dsg-role-strip">{roles.map(([label,codes])=><span key={label}>{label}<strong>{files.filter(f=>codes.includes(f.role)).length}</strong></span>)}</div>;}
function AiStatus({model}) {
  const state=aiStatus(model);
  const label=({MISSING:"Ana görsel eksik",PENDING:"Görsel analizi sırada",REVIEW:"Görsel analizi / kaynak kontrolü",PREVIEW_ANALYZED:"AI: önizleme incelendi",ANALYZED:"AI: görsel incelendi"})[state] || "AI durumu bilinmiyor";
  return <span className={"dsg-ai-state "+(["ANALYZED","PREVIEW_ANALYZED"].includes(state)?"done":"waiting")} title="AI sonucu teknik kalıp veya üretim onayı değildir.">{label}</span>;
}

export default function DesenModeller({ activeMainCompany, openModule }) {
  const [models, setModels] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [view, setView] = useState("cards");
  const [onlyMissingImages, setOnlyMissingImages] = useState(false);
  const [onlyAiPending,setOnlyAiPending]=useState(false);
  const [dataReady,setDataReady]=useState(false);
  const [staleList,setStaleList]=useState(false);
  const loadSeq=useRef(0);
  const activeScope = useRef(null);
  const tenantKey = String(activeMainCompany?.slug || activeMainCompany?.id || "");
  useLayoutEffect(() => {
    activeScope.current = {};
    return () => { activeScope.current = null; };
  }, [tenantKey]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [detail, setDetail] = useState(null);
  const detailSeq=useRef(0);
  const [detailLoading,setDetailLoading]=useState(null);
  const [imageZoom,setImageZoom]=useState(null);
  const [editor, setEditor] = useState(null);
  const [newModel, setNewModel] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [archiveScope,setArchiveScope]=useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [sendingModelId, setSendingModelId] = useState("");
  const [uploadingModelId, setUploadingModelId] = useState("");
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState({ q: new URLSearchParams(window.location.search).get("q") || "", companyId: "", status: "", printType:"", printAreaCode: "", placementStatus: "", dateField: "modelSourceCreatedAt", dateFrom: "", dateTo: "", sort: "created_desc" });
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(false);

  const load = useCallback(async () => {
    if (!activeMainCompany?.slug && !activeMainCompany?.id) return;
    const seq=++loadSeq.current;
    setLoading(true); setDataReady(false); setStaleList(false); setMessage("");
    try {
      const tenant = activeMainCompany?.slug || activeMainCompany?.id;
      const result = await loadModuleData({
        scope: `desen:${tenant}:modeller:${JSON.stringify(filters)}`,
        sources: {
          models: { critical: true, load: () => getDesignModels(activeMainCompany, {...filters,view:"compact"}) },
          companies: { fallback: [], load: () => getDesignCompanies(activeMainCompany) },
        },
      });
      if(seq!==loadSeq.current)return false;
      setDataReady(result.states.models.status==="success" && Array.isArray(result.data.models?.rows));
      setStaleList(result.states.models.status==="stale" && Array.isArray(result.data.models?.rows));
      if (result.states.models.status !== "error") {
        const modelPayload = result.data.models;
        setModels(modelPayload?.rows || []);

      }
      if (result.states.companies.status !== "error") setCompanies(result.data.companies || []);
      setMessage(moduleLoadMessage(
        result,
        "Desen Havuzu ana listesi yüklenemedi; son başarılı modeller korunuyor.",
        "Firma filtresi geçici olarak yenilenemedi; Desen Havuzu kullanılabilir.",
      ));
    } catch (error) { if(seq===loadSeq.current)setMessage(error?.message || "Desen Havuzu yüklenemedi."); }
    finally { if(seq===loadSeq.current)setLoading(false); }
  }, [activeMainCompany, filters]);

  useEffect(() => { setDataReady(false);setStaleList(false);setSelectedIds([]);const timer = window.setTimeout(load, 220); return () => {window.clearTimeout(timer);loadSeq.current+=1;}; }, [activeMainCompany?.slug, filters.q, filters.companyId, filters.status, filters.printType, filters.printAreaCode, filters.placementStatus, filters.dateField, filters.dateFrom, filters.dateTo, filters.sort, load]);
  useEffect(() => { detailSeq.current++;setDetailLoading(null);setDetail(null);setUploadingModelId("");setEditor(null);setNewModel(false);setArchiveScope(null);setImageZoom(null); }, [tenantKey]);
  useEffect(() => { setPage(0); }, [view, filters.q, filters.companyId, filters.status, filters.printType, filters.printAreaCode, filters.placementStatus, filters.dateField, filters.dateFrom, filters.dateTo, filters.sort]);

  const missingImagesCount = models.filter((model) => !cardImage(model)).length;
  const pendingAiCount=models.filter(aiPending).length;
  const displayedModels = onlyMissingImages ? models.filter((model) => !cardImage(model)) : onlyAiPending ? models.filter(aiPending) : models;
  const pageSize = view === "cards" ? 24 : 30;
  const pageCount = Math.ceil(displayedModels.length / pageSize);
  const visibleModels = displayedModels.slice(page * pageSize, page * pageSize + pageSize);

  const toggleSelection = (id) => setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const openImage=model=>{if(model.mainImage||model.dtfImage)setImageZoom(model);};
  const readDetail=async(model,edit=false)=>{
    const id=++detailSeq.current,scope=activeScope.current;
    setDetailLoading(model);setMessage("");
    try{const full=await getDesignModel(activeMainCompany,model.id);
      if(activeScope.current!==scope||detailSeq.current!==id)return;
      if(full?.id!==model.id)throw Error("Model detayı doğrulanamadı.");
      if(edit){setEditor(full);setDetail(null);}else{setDetail(full);setEditor(null);}
    }catch(e){if(activeScope.current===scope&&detailSeq.current===id)setMessage(e?.message||"Model detayı okunamadı.");}
    finally{if(activeScope.current===scope&&detailSeq.current===id)setDetailLoading(null);}
  };
  const openDetail=model=>void readDetail(model);
  const refreshDetail=async()=>{if(detail)await readDetail(detail);await load();};
  const openUnified = (model) => openModel360Card({modelId:model.id,tab:"general",source:"desen"});
  const openEditor = model=>void readDetail(model,true);
  const openTechnical = model => { window.history.pushState({}, "", "/desen/desen-yerlesim-is-akisi?modelId="+encodeURIComponent(model.id));window.dispatchEvent(new PopStateEvent("popstate")); };
  const goInbox = () => { window.history.pushState({}, "", "/desen/gelen-desenler"); window.dispatchEvent(new PopStateEvent("popstate")); };
  const archive = async (model) => {
    if (!window.confirm(`${model.modelName} arşive alınsın mı? Gerçek dosyalar silinmeyecek.`)) return;
    try { await archiveDesignModel(activeMainCompany, model.id); setDetail(null); await load(); }
    catch (error) { setMessage(error?.message || "Model arşivlenemedi."); }
  };
  const syncDyehouse = async (model) => {
    try { await syncDesignDyehouse(activeMainCompany, model.id); setMessage(`${model.modelName} Boyahane verisi güncellendi.`); setDetail(null); await load(); }
    catch (error) { setMessage(error?.message || "Boyahane senkronu tamamlanamadı."); }
  };
  const sendToProduction = async (model) => {
    if (!model?.id || sendingModelId) return;
    if(!model.technicalEvidence?.productionPrepared){setMessage("İmalata geçmeden önce gerçek teknik yerleşim ve kanal hazırlığı tamamlanmalı.");return;}
    setSendingModelId(model.id);
    setMessage("");
    try {
      const printRegions = (model.operations || []).map((region) => region.printAreaName).filter(Boolean);
      const result = await createProductionCenterModel(activeMainCompany, {
        designModelId: model.id, modelName: model.modelName, modelCode: model.modelCode || "",
        companyId: model.companyId || "", companyName: model.companyName || "",
        printRegions: printRegions.join(", ") || "Ön",
        imageUrl: model.mainImage?.previewUrl || model.mainImage?.thumbnailUrl || "",
        expectedQty: 0, sourceModule: "DESEN_HAVUZU",
      });
      setMessage(result?.duplicate ? "Model zaten İmalatta mevcut; kartı açılıyor." : "Desen modeli İmalata açıldı.");
      openModule?.("uretim", { tabKey: "uretim-merkezi" });
    } catch (error) {
      setMessage(error?.message || "Desen modeli İmalata aktarılamadı.");
    } finally { setSendingModelId(""); }
  };

  const uploadPreview = async (model, file) => {
    if (!file || uploadingModelId) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setMessage("Önizleme için JPEG, PNG veya WEBP seçin. Orijinal PSD/AI/PDF Google Drive File Hub'da kalır.");
      return;
    }
    const scope = activeScope.current;
    setUploadingModelId(model.id);
    setMessage("");
    try {
      const saved = await finishManualDesignImage(model, file, (id, selected) =>
        uploadDesignWorkflowFile(activeMainCompany, id, null, selected, "MODEL_IMAGE"));
      if (activeScope.current !== scope) return;
      openUnified(saved);
      void load();
    } catch (error) {
      if (activeScope.current === scope) setMessage(error?.message || "Model önizlemesi yüklenemedi.");
    } finally {
      if (activeScope.current === scope) setUploadingModelId("");
    }
  };

  const analyzeVisible = async () => {
    if(!dataReady||analyzing)return;
    const selected=selectedIds.length?models.filter(model=>selectedIds.includes(model.id)):visibleModels;
    const candidates=selected.filter(aiPending);
    const ids=candidates.slice(0,24).map(model=>model.id);
    if (!ids.length) {setMessage("Seçilen modellerde AI kontrolü bekleyen ana görsel yok.");return;}
    setAnalyzing(true); setMessage(`${ids.length} desen OCR, Pantone, figür ve desen tarifi için taranıyor…`);
    try {
      const result = await analyzeDesignModels(activeMainCompany, ids, { force: false, useVision: true });
      await load();
      setSelectedIds([]);
      setMessage(`AI kontrolü: ${result?.analyzed || 0} incelendi · ${result?.errors || 0} tekrar kontrol · ${result?.notReady || 0} görsel eksik · ${result?.skipped || 0} zaten incelenmiş. ${Math.max(0,candidates.length-ids.length)} seçili model sonraki grupta.`);
    } catch (error) { setMessage(error?.message || "Akıllı desen taraması tamamlanamadı."); }
    finally { setAnalyzing(false); }
  };

  return <>
    <section className="dsg-toolbar-card dsg-pool-toolbar">
      <div className="dsg-filter-grid">
        <label className="dsg-search"><Search size={16} /><input value={filters.q} onChange={(event) => setFilters((current) => ({ ...current, q: event.target.value }))} placeholder="Model, firma, Pantone veya desen ara" aria-label="Desen ara" /></label>
        <details className="dsg-filter-disclosure" open={advancedFiltersOpen} onToggle={(event) => setAdvancedFiltersOpen(event.currentTarget.open)}><summary>Detaylı Filtreler <span>{[filters.companyId, filters.status, filters.printType, filters.printAreaCode, filters.placementStatus, filters.dateFrom, filters.dateTo].filter(Boolean).length} aktif</span></summary><div className="dsg-filter-extra">
        <select value={filters.companyId} onChange={(event) => setFilters((current) => ({ ...current, companyId: event.target.value }))}><option value="">Tüm firmalar</option>{companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}</select>
        <select aria-label="Baskı türü" value={filters.printType} onChange={event=>setFilters(current=>({...current,printType:event.target.value}))}><option value="">Tüm baskı türleri</option><option value="EMP">EMP · teyitli iş iş</option><option value="DTF">DTF · teyitli iş</option><option value="UNKNOWN">Türü teyit bekliyor</option></select>
        <select value={filters.status} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value }))}><option value="">Tüm durumlar</option>{MODEL_STATUSES.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select>
        <select value={filters.printAreaCode} onChange={(event) => setFilters((current) => ({ ...current, printAreaCode: event.target.value }))}><option value="">Tüm baskı bölgeleri</option>{PRINT_AREAS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select>
        <select value={filters.placementStatus} onChange={(event) => setFilters((current) => ({ ...current, placementStatus: event.target.value }))}><option value="">Tüm yerleşimler</option><option value="REVIEW">Teknik kanıt eksik</option><option value="WAITING">Teknik iş bekliyor</option><option value="READY">Yerleşim Hazır</option><option value="REVISION_PENDING">Revize Bekliyor</option></select>
</div></details><div className="dsg-view-switch"><button className={view === "cards" ? "active" : ""} onClick={() => setView("cards")}><Grid2X2 size={16} /></button><button className={view === "list" ? "active" : ""} onClick={() => setView("list")}><List size={17} /></button></div>
      </div>
      <div className="dsg-toolbar-main dsg-daily-actions">
        <button className="dsg-btn primary" onClick={()=>setNewModel(true)} disabled={!dataReady}><Plus size={16}/> Yeni Model</button>
        <button className="dsg-btn" onClick={goInbox}><ScanLine size={16}/> Gelen Desenler</button>
        <button className="dsg-btn" onClick={analyzeVisible} disabled={analyzing||loading||!dataReady}>{analyzing?<LoaderCircle className="spin" size={16}/>:<ScanLine size={16}/>} AI Kontrol{selectedIds.length?` (${selectedIds.length} seçili)`:""}</button>
        <button className={`dsg-btn ${onlyAiPending?"active":""}`} aria-pressed={onlyAiPending} disabled={!dataReady} onClick={()=>{setOnlyMissingImages(false);setOnlyAiPending(v=>!v);setPage(0);setSelectedIds([]);}}>Görsel analizi ({dataReady?pendingAiCount:"—"})</button>
        <details className="dsg-daily-more"><summary>Diğer işlemler</summary><div><DesenIndexQaImport key={tenantKey} tenant={tenantKey} onImported={load} onOpenModel={openUnified}/><button className="dsg-btn" disabled={!dataReady} onClick={()=>setArchiveScope(tenantKey)}>Dosya ilişkilerini kontrol et</button>
          <button className="dsg-btn" disabled={!selectedIds.length||!dataReady} onClick={()=>setBulkOpen(true)}><CheckSquare size={16}/> Toplu Düzenle ({selectedIds.length})</button>
          <button className={`dsg-btn ${onlyMissingImages?"active":""}`} aria-pressed={onlyMissingImages} onClick={()=>{setOnlyAiPending(false);setOnlyMissingImages(v=>!v);setPage(0);setSelectedIds([]);}}><FileImage size={16}/> Görselsizler ({dataReady?missingImagesCount:"—"})</button>
          <button className="dsg-btn" onClick={load} disabled={loading}><RefreshCw size={16}/> Yenile</button>
          <button className="dsg-btn" disabled={!dataReady} onClick={()=>downloadDesignReport(activeMainCompany,filters).catch(error=>setMessage(error?.message||"CSV raporu indirilemedi."))}><Download size={16}/> CSV</button>
        </div></details>
      </div>
    </section>
    <DesenImageArrivals key={tenantKey} activeMainCompany={activeMainCompany} busy={Boolean(loading||detail||detailLoading||editor||newModel||imageZoom||bulkOpen||archiveScope||analyzing||sendingModelId||uploadingModelId||selectedIds.length)} onRefresh={load}/>
    {filters.q.trim().length>=2 && <DesenPlateFinder activeMainCompany={activeMainCompany} query={filters.q} />}
    {message && <div className="dsg-page-message">{message}</div>}
    <section className="dsg-results-head"><div><strong>{dataReady?displayedModels.length:"—"}</strong><span>{onlyMissingImages ? "görselsiz model" : onlyAiPending?"AI kontrol bekleyen":"model bulundu"}</span></div><span>{dataReady?`${models.length} model · ${missingImagesCount} ana görsel kaydı yok`:"Güncel liste doğrulanamadı"}</span><div className="dsg-result-filters"><label>Sırala<select aria-label="Model sıralaması" value={filters.sort} onChange={e=>setFilters(v=>({...v,sort:e.target.value}))}><option value="model_date_desc">Kaynak tarihi · yeni</option><option value="model_date_asc">Eski modeller</option><option value="name_asc">Model A-Z</option><option value="source_desc">Dosya tarihi · azalan</option><option value="source_asc">Dosya tarihi · artan</option><option value="file_added_desc">Son eklenen dosyalar</option><option value="file_added_asc">İlk eklenen dosyalar</option><option value="created_desc">Yeni açılan modeller</option><option value="created_asc">ERP kart tarihi · artan</option><option value="updated_desc">Son güncellenen</option></select></label><details className="dsg-date-dropdown"><summary>Tarih filtresi{filters.dateFrom||filters.dateTo?" •":""}</summary><div><label>Tarih türü<select value={filters.dateField} onChange={e=>setFilters(v=>({...v,dateField:e.target.value}))}><option value="modelSourceCreatedAt">Model tarihi</option><option value="sourceModifiedAt">Dosya değişikliği</option><option value="createdAt">ERP kart tarihi</option><option value="lastFileAddedAt">ERP dosya eklenme</option><option value="updatedAt">Son güncelleme</option></select></label><label>Başlangıç<input type="date" value={filters.dateFrom} onChange={e=>setFilters(v=>({...v,dateFrom:e.target.value}))}/></label><label>Bitiş<input type="date" value={filters.dateTo} onChange={e=>setFilters(v=>({...v,dateTo:e.target.value}))}/></label><button className="dsg-btn" onClick={()=>setFilters(v=>({...v,dateFrom:"",dateTo:"",dateField:"modelSourceCreatedAt",sort:"model_date_desc"}))}>Temizle</button></div></details></div></section>
    {loading ? <div className="dsg-loading"><LoaderCircle className="spin" /> Desen modelleri yükleniyor…</div> : !dataReady && !staleList ? <EmptyState icon={FileImage} title="Güncel model listesi doğrulanamadı" text="Güvenli işlem için listeyi yenileyin." action={<button className="dsg-btn" onClick={load}>Yenile</button>}/> : !displayedModels.length ? <EmptyState icon={FileImage} title={onlyMissingImages ? "Görselsiz model yok" : "Filtreye uygun model yok"} text={onlyMissingImages ? "Bu filtrede eksik görsel görünmüyor. Model kartları güncel listeyle kontrol edildi." : "Gelen klasörü tarayarak veya Yeni Model düğmesiyle ilk kaydı oluşturabilirsiniz."} action={!onlyMissingImages ? <button className="dsg-btn primary" onClick={() => setNewModel(true)}><Plus size={16} /> Yeni Model</button> : null} /> : <>{staleList&&<div className="dsg-page-message" role="status">Son doğrulanan liste · Geçici bağlantı sorunu. İşlemler için yeniden doğrulayın. <button className="dsg-btn" onClick={load}>Yenile</button></div>}<fieldset disabled={!dataReady} style={{border:0,padding:0,margin:0,minWidth:0}}>{view === "cards" ? <div className="dsg-model-grid">{visibleModels.map((model) => <ModelCard key={model.id} model={model} selected={selectedIds.includes(model.id)} onSelect={() => toggleSelection(model.id)} onImage={()=>openImage(model)} onDetail={() => openDetail(model)} onTechnical={()=>openTechnical(model)} onUnified={() => openUnified(model)} onUpload={(file) => uploadPreview(model, file)} uploadBusy={Boolean(uploadingModelId)} onEdit={() => openEditor(model)} onDyehouse={() => syncDyehouse(model)} onProduction={() => sendToProduction(model)} productionBusy={Boolean(sendingModelId)} />)}</div> : <ModelTable models={visibleModels} selectedIds={selectedIds} onSelect={toggleSelection} onImage={openImage} onDetail={openDetail} onTechnical={openTechnical} onUnified={openUnified} onEdit={openEditor} onProduction={sendToProduction} productionBusy={Boolean(sendingModelId)} />}<Pager index={page} count={pageCount} onPrevious={() => setPage((value) => Math.max(0, value - 1))} onNext={() => setPage((value) => Math.min(pageCount - 1, value + 1))} /></fieldset></>}
    {(newModel || editor) && <ModelEditorModal key={tenantKey} activeMainCompany={activeMainCompany} companies={companies} model={editor} onClose={() => { setNewModel(false); setEditor(null); }} onSaved={(saved) => { setNewModel(false); setEditor(null); if (saved?.id) openUnified(saved); void load(); }} />}
    {imageZoom&&<WideModal title={imageZoom.modelName+" · Model görseli"} subtitle={imageZoom.companyName} onClose={()=>setImageZoom(null)}><ImagePreview src={(imageZoom.mainImage||imageZoom.dtfImage)?.previewUrl||(imageZoom.mainImage||imageZoom.dtfImage)?.thumbnailUrl} alt={imageZoom.modelName}/></WideModal>}
    {detailLoading&&!detail&&<WideModal size="small" title={detailLoading.modelName} onClose={()=>{detailSeq.current++;setDetailLoading(null);}}><div className="dsg-loading"><LoaderCircle className="spin"/> Model bilgileri okunuyor…</div></WideModal>}
    {detail && <ModelDetailModal model={detail} activeMainCompany={activeMainCompany} models={models} onFilesUpdated={refreshDetail} onClose={() => setDetail(null)} onEdit={() => openEditor(detail)} onArchive={() => archive(detail)} onDyehouse={() => syncDyehouse(detail)} onInvoiceMail={() => openModule?.("muhasebe", { tabKey: "musteri-belgeleri", actionContext: { mailModelId: detail.id, mailModelName: detail.modelName, mailCompanyName: detail.companyName } })} />}
    {archiveScope===tenantKey && <DesenArchivePreview key={tenantKey} activeMainCompany={activeMainCompany} models={models} onClose={()=>setArchiveScope(null)} />}
    {bulkOpen && <BulkEditModal activeMainCompany={activeMainCompany} models={models.filter((model) => selectedIds.includes(model.id))} onClose={() => setBulkOpen(false)} onSaved={async () => { setBulkOpen(false); setSelectedIds([]); await load(); }} />}
  </>;
}

function ModelCard({ model, selected, onSelect, onImage, onDetail, onTechnical, onUnified, onUpload, uploadBusy, onEdit, onDyehouse, onProduction, productionBusy }) {
  const [menu, setMenu] = useState(false);
  const fileInputRef = useRef(null);
  const analysis = model.metadata?.analysis || {};
  const analysisTags = [...(analysis.pantoneCodes || []), ...(analysis.characters || []), ...(analysis.themes || []), ...(analysis.shapes || [])].filter(Boolean).slice(0, 4);
  return <article className={`dsg-model-card ${selected ? "selected" : ""}`}>
    <button className="dsg-select-btn" aria-label={model.modelName+" seç"} aria-pressed={selected} onClick={onSelect}>{selected ? <CheckSquare size={18} /> : <Square size={18} />}</button>
    <button className="dsg-model-image" onClick={onImage} disabled={!cardImage(model)} aria-label={model.modelName+" görselini büyüt"}>{cardImage(model) ? <DesenImage src={smallDesignPreviewUrl(cardImage(model).thumbnailUrl || cardImage(model).previewUrl)} alt={model.modelName} /> : <FileImage size={38} />}<span>{model.mainImage ? "Zoom" : model.dtfImage?"DTF aday görsel":"Görsel Yüklenecek"}</span></button>
    <div className="dsg-model-card-body"><div className="dsg-card-title"><div><h3><button type="button" className="dsg-model-name-action" onClick={onUnified}>{model.modelName}</button></h3><p>{model.companyName||"Cari eşleşmesi bekliyor"}</p><small>{model.printJobTypes?.length?model.printJobTypes.join(" + "):"Türü teyit bekliyor"}</small></div>{model.technicalEvidence?.placement!=="ARCHIVE_CLOSED"&&<StatusBadge value={model.status} />}</div>{model.technicalEvidence?.placement!=="ARCHIVE_CLOSED"&&<AiStatus model={model}/>}<FileRoles model={model}/><div className="dsg-recent-file"><strong>Model tarihi: {formatDate(model.modelSourceCreatedAt)}</strong><small title={model.lastFileName}>{model.lastFileName||"—"}</small></div><div className="dsg-area-tags">{model.operations.map((operation) => <span key={operation.id}>{operation.printAreaName}</span>)}</div>{["ANALYZED","PREVIEW_ANALYZED"].includes(aiStatus(model))&&analysisTags.length > 0 && <div className="dsg-analysis-tags">{analysisTags.map((tag) => <span key={tag}>{tag}</span>)}</div>}<div className="dsg-metrics"><span>Kanal<strong>{model.totals.activeChannelCount}</strong></span><span>Kalıp<strong>{model.totals.totalMoldCount}</strong></span><span>Benzersiz boya<strong>{model.totals.uniqueColorCount}</strong></span><span>Eksik renk<strong>{model.totals.unresolvedColorCount}</strong></span></div><div className="dsg-progress-lines"><span>Yerleşim <strong>{placementText(model)}</strong></span><span>Boyahane <strong>{model.technicalEvidence?.dyehouseReady?"Hazır":model.technicalEvidence?.hasChannels?"Kontrol gerekli":"—"}</strong></span></div><details className="dsg-card-tech"><summary>Teknik tarihler</summary><div className="dsg-date-meta"><small>ERP eklenme: {formatDate(model.createdAt)}</small><small>Dosya tarihi: {formatDate(model.sourceModifiedAt)}</small><small>{analysis.analyzedAt ? `Akıllı tarama: ${formatDate(analysis.analyzedAt)}` : `Güncelleme: ${formatDate(model.updatedAt)}`}</small></div></details></div>
    <footer><button className="dsg-btn" onClick={onUnified}><Layers3 size={15}/> Model 360°</button><button className="dsg-btn primary" onClick={onDetail}>Desen</button><button className="dsg-btn" onClick={onTechnical}>Yerleşim Bölgeleri</button>{!model.mainImage && <><button type="button" className="dsg-btn" disabled={uploadBusy} onClick={() => fileInputRef.current?.click()}><FileImage size={15} /> {uploadBusy ? "Yükleniyor…" : "Önizleme Yükle"}</button><input ref={fileInputRef} hidden type="file" accept="image/jpeg,image/png,image/webp" disabled={uploadBusy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) onUpload(file); }} /></>}<div className="dsg-more"><button className="dsg-icon-btn" aria-label="Diğer model işlemleri" aria-expanded={menu} onClick={() => setMenu((value) => !value)}><MoreHorizontal /></button>{menu && <div className="dsg-more-menu"><button onClick={()=>{setMenu(false);onEdit();}}><Pencil size={15}/> Düzenle</button><button onClick={onDyehouse}><Palette size={15} /> Boyahaneye Hazırla</button><button disabled={productionBusy} onClick={() => { setMenu(false); onProduction(); }}><Factory size={15} /> İmalata Al</button><button onClick={onDetail}><Archive size={15} /> Diğer işlemler</button></div>}</div></footer>
  </article>;
}

function ModelTable({ models, selectedIds, onSelect, onImage, onDetail, onTechnical, onUnified, onEdit, onProduction, productionBusy }) {
  return <div className="dsg-card dsg-table-wrap"><table className="dsg-table model-list dsg-compact-list"><thead><tr><th>Seç</th><th>Görsel</th><th>Model / Firma</th><th>Model tarihi / dosya</th><th>Baskı</th><th>Hazırlık</th><th>AI kontrol</th><th>Durum</th><th>İşlem</th></tr></thead><tbody>
    {models.map(model=><tr key={model.id} onClick={event=>{if(!event.target?.closest?.("button,a,input,select,textarea,[role=button]"))onDetail(model);}}>
      <td><button className="dsg-icon-btn" aria-label={model.modelName+" seç"} aria-pressed={selectedIds.includes(model.id)} onClick={()=>onSelect(model.id)}>{selectedIds.includes(model.id)?<CheckSquare size={17}/>:<Square size={17}/>}</button></td>
      <td><button className="dsg-table-thumb dsg-large-thumb" aria-label={model.modelName+" görselini büyüt"} disabled={!cardImage(model)} onClick={e=>{e.stopPropagation();onImage(model);}}>{cardImage(model)?<DesenImage src={smallDesignPreviewUrl(cardImage(model).thumbnailUrl||cardImage(model).previewUrl)} alt={model.mainImage?"":"DTF aday görsel"}/>:<FileImage/>}</button></td>
      <td><button type="button" className="dsg-model-name-action" onClick={()=>onUnified(model)}>{model.modelName}</button><small>{model.companyName||"Cari bekliyor"}</small><small>{model.printJobTypes?.length?model.printJobTypes.join(" + "):"Türü teyit bekliyor"}</small>{model.dtfImage&&<small>DTF · aday görsel</small>}</td><td className="dsg-recent-file"><strong>{formatDate(model.modelSourceCreatedAt)}</strong><small title={model.lastFileName}>{model.lastFileName||"Dosya tarihi kayıtlı değil"}</small></td>
      <td>{model.operations.map(operation=>operation.printAreaName).join(", ")}<small>{model.totals.activeChannelCount} kanal · {model.totals.totalMoldCount} kalıp · {model.totals.uniqueColorCount} boya</small></td>
      <td>Yerleşim: {placementText(model)}<small>Boyahane: {model.operations.length&&model.operations.every(o=>o.dyehouseStatus==="READY")?"Hazır":"Bekliyor"} · {model.totals.unresolvedColorCount} eksik renk</small></td>
      <td>{model.technicalEvidence?.placement==="ARCHIVE_CLOSED"?"—":<AiStatus model={model}/>}</td><td>{model.technicalEvidence?.placement==="ARCHIVE_CLOSED"?"—":<StatusBadge value={model.status}/>}</td>
      <td><div className="dsg-list-actions"><button className="dsg-btn primary" onClick={()=>onDetail(model)}>Desen</button><button className="dsg-btn" onClick={()=>onUnified(model)}>Model 360°</button><button className="dsg-btn" onClick={()=>onTechnical(model)}>Yerleşim Bölgeleri</button><button className="dsg-icon-btn" aria-label="Deseni düzenle" title="Düzenle" onClick={()=>onEdit(model)}><Pencil size={16}/></button><button className="dsg-icon-btn" aria-label="İmalata al" title="İmalata al" onClick={()=>onProduction(model)} disabled={productionBusy}><Factory size={16}/></button></div></td>
    </tr>)}
  </tbody></table></div>;
}

function BulkEditModal({ activeMainCompany, models, onClose, onSaved }) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const save = async () => {
    if (!status) return setMessage("Uygulanacak durum seçilmelidir.");
    setBusy(true);
    try { for (const model of models) await updateDesignModel(activeMainCompany, model.id, { status }); onSaved(); }
    catch (error) { setMessage(error?.message || "Toplu güncelleme tamamlanamadı."); }
    finally { setBusy(false); }
  };
  return <WideModal size="small" title="Toplu Model Düzenle" subtitle={`${models.length} seçili modele aynı durum uygulanacak.`} onClose={onClose} footer={<><span className="dsg-foot-message">{message}</span><button className="dsg-btn ghost" onClick={onClose}>Vazgeç</button><button className="dsg-btn primary" onClick={save} disabled={busy}>Uygula</button></>}><div className="dsg-form-grid"><label>Yeni durum<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">Durum seçin</option>{MODEL_STATUSES.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></label><div className="dsg-bulk-list">{models.map((model) => <span key={model.id}>{model.modelName} · {model.companyName}</span>)}</div></div></WideModal>;
}
