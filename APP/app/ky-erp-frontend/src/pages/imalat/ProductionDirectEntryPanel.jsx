import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, CheckCircle2, ClipboardList, Edit3, ImageIcon, Plus, RotateCcw, Save, Search, ShieldAlert, Trash2, X } from "lucide-react";
import { createPortal } from "react-dom";
import { createProductionSerialEntries, createProductionCenterModel, getProductionCenterRecent, reviewProductionDraft } from "../../services/productionCenterApi";
import { validateDirectProduction, validCount } from "./productionDirectEntryValidation";
import { availableProductionRegions, filterProductionModels, productionLineNet } from "./productionDirectEntryOptions";
import { assetUrl } from "../desen/DesenWorkflowShared";
import { productionImagePath } from "./productionModelImage";
import "./productionDirectEntry.css";
import {useProductionDraft} from "./useProductionDraft";
import {markProductionPending,applyProductionReceipt} from "./productionDraftJournal";

const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Istanbul" });
const asText = (value) => String(value ?? "").trim();
const machineKey = (machine) => asText(machine?.id || machine?.machineNo || machine?.no);
const machineLabel = (machine) => [machine?.machineNo, machine?.machineName].filter(Boolean).join(" · ");
const nameOf = (model) => asText(model?.modelName || model?.modelAdi);
const imageOf = (model) => asText(model?.modelImageUrl || model?.imageUrl || model?.mainImage?.previewUrl);
const imageSource = (model) => {
  const path = productionImagePath(imageOf(model));
  return path ? assetUrl(path) : "";
};
function ModelImage({ model, variant }) {
  const src = imageSource(model);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return <span className={`${variant} pde-image-frame`}><ImageIcon size={16} aria-hidden="true" />
    {src && !failed ? <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} /> : null}</span>;
}
const modelKey = (model) => asText(model?.id || model?.modelId);
const operatorForShift = (machine, shift) => asText(shift === "Gece"
  ? (machine?.nightOperator ?? machine?.geceMakinaci ?? "")
  : (machine?.dayOperator ?? machine?.gunduzMakinaci ?? ""));
const blankEntry = () => ({ dispatchExempt: false, modelId: "", date: today(), quantity: "", shift: "Gündüz", machineId: "",
  ground: "", printRegion: "", printDefectQty: "0", fabricDefectQty: "0", operatorName: "" });
const MAX_QUEUED_ROWS = 100;

export default function ProductionDirectEntryPanel({
  activeMainCompany, draftKey, dispatchPolicySupported = false, models = [], machines = [], companies = [],
  onSaved, onModelCreated, preselectModelId = "", openRequestToken = 0,
  modalOpen = false, onClose, optionsLoading = false, onRefreshOptions,
}) {
  const modalRef = useRef(null);
  const [entry, setEntry] = useState(blankEntry);
  const [query, setQuery] = useState("");
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [suggestionIndex, setSuggestionIndex] = useState(0);
  const [createdModel, setCreatedModel] = useState(null);
  const [newModelOpen, setNewModelOpen] = useState(false);
  const [newModelName, setNewModelName] = useState("");
  const [newModelCompanyId, setNewModelCompanyId] = useState("");
  const [newModelRegion, setNewModelRegion] = useState("Ön");
  const [creatingModel, setCreatingModel] = useState(false);
  const {draft,update:updateDraft,storageError,blocked}=useProductionDraft(draftKey);
  const queue=draft.rows;
  const setQueue=(fn,required=false)=>updateDraft(current=>({...current,rows:typeof fn==="function"?fn(current.rows):fn}),required);
  const [selectedIds, setSelectedIds] = useState([]);
  const [editingId, setEditingId] = useState("");
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [recent, setRecent] = useState([]);
  const [recentError, setRecentError] = useState(false);
  const saveLock = useRef(false);
  const [aiReview, setAiReview] = useState(null);
  const [checkingAi,setCheckingAi]=useState(false);
  const reviewKey = JSON.stringify(queue.map(row=>[row.requestId,row.modelId,row.machineId,row.printRegion,row.date,row.shift,row.quantity,row.printDefectQty,row.fabricDefectQty,row.pendingConfirmation===true,row.dispatchExempt===true]));
  const confirmedReview = aiReview?.key===reviewKey ? aiReview : null;
  const appliedPreselect = useRef("");
  const allModels = useMemo(() => createdModel && !models.some((m) => modelKey(m) === modelKey(createdModel))
    ? [...models, createdModel] : models, [models, createdModel]);
  const selectedModel = allModels.find((m) => modelKey(m) === entry.modelId);
  const selectedMachine = machines.find((m) => machineKey(m) === entry.machineId);
  const regions = useMemo(() => availableProductionRegions(selectedModel), [selectedModel]);
  const suggestions = useMemo(() => filterProductionModels(allModels, query, 9), [allModels, query]);
  const exactMatch = useMemo(() => allModels.some((m) => !m.isVirtual &&
    nameOf(m).localeCompare(asText(query), "tr", { sensitivity: "base" }) === 0), [allModels, query]);
  const draftNet = productionLineNet(entry);
  const queuedGross = queue.reduce((sum, line) => sum + Number(line.quantity), 0);
  const queuedNet = queue.reduce((sum, line) => sum + productionLineNet(line), 0);
  const activeTenant = activeMainCompany?.slug || activeMainCompany?.id;
  const tenantRef=useRef(activeTenant);
  tenantRef.current=activeTenant;
  useEffect(()=>{tenantRef.current=activeTenant;return()=>{tenantRef.current=null;};},[activeTenant]);

  const loadRecent = useCallback(async () => {
    if (!activeTenant) return;
    try {
      const result = await getProductionCenterRecent(activeMainCompany, { limit: 8 });
      setRecent(Array.isArray(result) ? result : []);
      setRecentError(false);
    } catch {
      setRecentError(true);
    }
  }, [activeMainCompany, activeTenant]);

  useEffect(() => { if (modalOpen) void loadRecent(); }, [modalOpen, loadRecent]);
  useEffect(() => {
    setEntry(blankEntry());
    setAiReview(null);
    setSelectedIds([]);
    setEditingId("");
    setQuery("");
    setCreatedModel(null);
    setNewModelOpen(false);
    setError("");
    setMessage("");
    appliedPreselect.current = "";
  }, [activeMainCompany?.slug, activeMainCompany?.id]);
  useEffect(() => {
    if (!preselectModelId || appliedPreselect.current === `${openRequestToken}:${preselectModelId}`) return;
    const model = allModels.find((m) => modelKey(m) === preselectModelId && !m.isVirtual);
    if (!model) return;
    appliedPreselect.current = `${openRequestToken}:${preselectModelId}`;
    setEntry((current) => ({ ...current, dispatchExempt: false, modelId: modelKey(model),
      printRegion: availableProductionRegions(model)[0],
      ground: asText(model.groundColor) || current.ground }));
    setQuery(nameOf(model));
    setSuggestionsOpen(false);
  }, [preselectModelId, openRequestToken, allModels]);
  useEffect(() => {
    if (!modalOpen) return undefined;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = window.requestAnimationFrame(() => modalRef.current?.focus({ preventScroll: true }));
    return () => {
      window.cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, [modalOpen]);

  function clearFeedback() { setError(""); setMessage(""); }
  function field(key, value) {
    clearFeedback();
    setEntry((current) => ({ ...current, [key]: value }));
  }
  function pickModel(model) {
    setEntry((current) => ({ ...current,
      dispatchExempt: false, modelId: modelKey(model), printRegion: availableProductionRegions(model)[0],
      ground: asText(model.groundColor) || current.ground }));
    setQuery(nameOf(model));
    setSuggestionsOpen(false);
    setNewModelOpen(false);
    clearFeedback();
  }
  function changeQuery(value) {
    setQuery(value);
    setEntry((current) => ({ ...current, dispatchExempt: false, modelId: "", printRegion: "Ön" }));
    setSuggestionIndex(0);
    setSuggestionsOpen(true);
    setNewModelOpen(false);
    clearFeedback();
  }
  function handleSearchKey(event) {
    if (event.key === "Escape") { setSuggestionsOpen(false); return; }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setSuggestionsOpen(true);
      setSuggestionIndex((current) => Math.max(0, Math.min(suggestions.length - 1,
        current + (event.key === "ArrowDown" ? 1 : -1))));
    }
    if (event.key === "Enter" && suggestionsOpen && suggestions.length) {
      event.preventDefault();
      pickModel(suggestions[suggestionIndex] || suggestions[0]);
    }
  }
  function changeMachine(id) {
    const machine = machines.find((m) => machineKey(m) === id);
    setEntry((current) => ({ ...current, machineId: id, operatorName: operatorForShift(machine, current.shift) }));
    clearFeedback();
  }
  function changeShift(shift) {
    setEntry((current) => ({ ...current, shift, operatorName: operatorForShift(selectedMachine, shift) }));
    clearFeedback();
  }
  function openNewModel() {
    setNewModelName(asText(query));
    setNewModelCompanyId("");
    setNewModelRegion("Ön");
    setNewModelOpen(true);
    setSuggestionsOpen(false);
    clearFeedback();
  }
  async function createModel() {
    if (creatingModel || saving) return;
    const modelName = asText(newModelName);
    if (modelName.length < 2) { setError("Yeni model adı en az iki karakter olmalıdır."); return; }
    if (!newModelCompanyId || !companies.some((c) => asText(c.id) === newModelCompanyId)) {
      setError("Yeni modeli açmak için Muhasebe’de kayıtlı aktif firmayı seçin.");
      return;
    }
    const company = companies.find((c) => asText(c.id) === newModelCompanyId);
    const same = allModels.find((m) => !m.isVirtual &&
      nameOf(m).localeCompare(modelName, "tr", { sensitivity: "base" }) === 0 &&
      asText(m.companyId) === newModelCompanyId);
    if (same) { pickModel(same); setMessage("Bu model zaten kayıtlı; mevcut model seçildi."); return; }
    setCreatingModel(true);
    clearFeedback();
    try {
      const created = await createProductionCenterModel(activeMainCompany, {
        modelName, companyId: newModelCompanyId,
        companyName: company?.name || company?.firmaAdi || "",
        expectedQty: 0, printRegions: newModelRegion,
        sourceModule: "IMALAT_MANUAL",
      });
      if (!modelKey(created)) throw new Error("Yeni modelin kimliği alınamadı, ekranı yenileyin.");
      const next = { ...created, modelName, companyName: company?.name || company?.firmaAdi || "",
        companyId: newModelCompanyId, printRegions: [{ regionName: newModelRegion }] };
      setCreatedModel(next);
      pickModel(next);
      setMessage(created?.duplicate ? "Mevcut model bulundu ve seçildi." : "Yeni model oluşturuldu. Üretim satırını girebilirsiniz.");
      await onModelCreated?.();
    } catch (cause) {
      setError(cause?.message || "Model oluşturulamadı; girilen ad korundu.");
    } finally { setCreatingModel(false); }
  }
  function clearEntry() {
    setEntry(blankEntry()); setQuery(""); setEditingId("");
    setSuggestionsOpen(false); setNewModelOpen(false); clearFeedback();
  }
  function stage(event) {
    event.preventDefault();
    if (saving || creatingModel || blocked) return;
    if (!activeTenant) { setError("Önce ana firma seçin."); return; }
    const issue = validateDirectProduction(entry);
    if (issue) { setError(issue); return; }
    if (!selectedModel || selectedModel.isVirtual || !selectedMachine || selectedMachine.isActive === false) {
      setError("Kayıtlı model ve aktif makine seçin."); return;
    }
    if (!regions.includes(entry.printRegion)) { setError("Model için geçerli bir baskı bölgesi seçin."); return; }
    if (!editingId && queue.length >= MAX_QUEUED_ROWS) {
      setError("En fazla 100 satır hazırlanabilir. Önce mevcut satırları kaydedin."); return;
    }
    const row = {
      ...entry,
      id: editingId || crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      modelName: nameOf(selectedModel),
      companyName: asText(selectedModel.companyName),
      machineName: asText(selectedMachine.machineName || selectedMachine.makineAdi),
      quantity: validCount(entry.quantity, true),
      printDefectQty: validCount(entry.printDefectQty),
      fabricDefectQty: validCount(entry.fabricDefectQty),
    };
    setQueue((current) => editingId ? current.map((line) => line.id === editingId ? row : line) : [...current, row]);
    setEditingId("");
    setEntry((current) => ({ ...current, dispatchExempt: false, quantity: "", printDefectQty: "0", fabricDefectQty: "0" }));
    setMessage(editingId ? "Satır güncellendi; toplu kayıt bekliyor." : "Satır eklendi; toplu kayıt bekliyor.");
    setError("");
  }
  function editLine(row) {
    if(row.pendingConfirmation){setError("Bu satırın kayıt sonucu belirsiz. Önce aynı kimlikle Toplu Kaydet yapın.");return;}
    setEntry({ dispatchExempt: row.dispatchExempt === true, modelId: row.modelId, date: row.date, shift: row.shift,
      quantity: String(row.quantity), machineId: row.machineId, ground: row.ground,
      printRegion: row.printRegion, printDefectQty: String(row.printDefectQty),
      fabricDefectQty: String(row.fabricDefectQty), operatorName: row.operatorName });
    setQuery(row.modelName);
    setEditingId(row.id);
    setSuggestionsOpen(false);
    clearFeedback();
  }
  function removeSelected() {
    if (!selectedIds.length || saving) return;
    if(queue.some(row=>selectedIds.includes(row.id)&&row.pendingConfirmation)){setError("Belirsiz kayıtlar silinemez; önce aynı işlem kimliğiyle sonucu doğrulayın.");return;}
    setQueue((current) => current.filter((row) => !selectedIds.includes(row.id)));
    if (selectedIds.includes(editingId)) setEditingId("");
    setSelectedIds([]); clearFeedback();
  }
  function clearQueue() {
    if (saving || !queue.length) return;
    if(queue.some(row=>row.pendingConfirmation)){setError("Belirsiz kayıtları önce doğrulayın.");return;}
    if (!window.confirm("Henüz kaydedilmemiş tüm üretim satırlarını temizlemek istiyor musunuz?")) return;
    setQueue([]); setSelectedIds([]); setEditingId(""); clearFeedback();
  }
  async function saveAll() {
    if (saveLock.current || saving || creatingModel || !queue.length || blocked) return;
    if (!activeTenant) { setError("Önce ana firma seçin."); return; }
    if (editingId) { setError("Düzenlediğiniz satır için önce Satırı Güncelle'ye basın."); return; }
    saveLock.current = true; setSaving(true); setProgress(0); clearFeedback();
    // Retry of uncertain receipts keeps the original IDs. Do not send those rows
    // to the AI again; its advisory decision cannot confirm a server receipt.
    const newRows=queue.filter(row=>!row.pendingConfirmation);
    if(newRows.length&&!confirmedReview){
      setCheckingAi(true);
      let review;
      try{
        const result=await reviewProductionDraft(activeMainCompany,newRows);
        if(result?.reviewedRows!==newRows.length||result?.advisory!==true||!["CLEAR","REVIEW"].includes(result?.status)||!result.message)throw Error("AI kontrolü doğrulanamadı.");
        review={key:reviewKey,status:result.status,message:result.message};
      }catch{
        review={key:reviewKey,status:"UNAVAILABLE",message:"Yapay zekâ kontrolü tamamlanamadı. Satırları elle kontrol edin."};
      }finally{setCheckingAi(false);}
      if(tenantRef.current!==activeTenant){saveLock.current=false;setSaving(false);return;}
      setAiReview(review);
      if(review.status!=="CLEAR"){saveLock.current=false;setSaving(false);return;}
    }
    let saved = 0;
    let failure = "";
    // One user action, bounded requests; each row keeps its old permanent ID.
    // No auto-retry on a timeout, and never drop rows without an exact receipt.
    for(let offset=0;offset<queue.length;offset+=15){
      if(tenantRef.current!==activeTenant){failure="Ana firma değişti; kalan kayıtlar gönderilmedi.";break;}
      const chunk=queue.slice(offset,offset+15);
      try{
        const payload=chunk.map(row=>row.pendingPayload||({
          clientId:row.id,requestId:row.requestId,modelId:row.modelId,date:row.date,
          dispatchExempt:row.dispatchExempt===true,
          quantity:row.quantity,shift:row.shift,machineId:row.machineId,machineName:row.machineName,
          ground:row.ground,printRegion:row.printRegion,printDefectQty:row.printDefectQty,
          fabricDefectQty:row.fabricDefectQty,testQty:0,operatorName:row.operatorName,
        }));
        if(!dispatchPolicySupported && payload.some(row => row.dispatchExempt)){
          failure="İrsaliye istisnası doğrulanamadı. Listeyi yenileyin.";break;
        }
        if(!setQueue(current=>markProductionPending(current,payload),true)){
          failure="Taslak güvenle saklanamadı; bu satırlar sunucuya gönderilmedi.";break;
        }
        const result=await createProductionSerialEntries(activeMainCompany,payload);
        if(tenantRef.current!==activeTenant){saveLock.current=false;setSaving(false);return;}
        let receipt;
        if(!setQueue(current=>{receipt=applyProductionReceipt(current,payload,result);return receipt.rows;},true))
          throw Error("Kayıt cevabı yerelde saklanamadı; aynı kimlikle doğrulayın.");
        saved+=receipt.okIds.length;setProgress(saved);
        setSelectedIds(current=>current.filter(id=>!receipt.okIds.includes(id)));
        if(receipt.failure)failure=receipt.failure;
      }catch(cause){
        if(tenantRef.current!==activeTenant){saveLock.current=false;setSaving(false);return;}
        failure=(cause?.message||"Bağlantı kesildi.")+" Sonucu belirsiz satırlar aynı işlem kimliğiyle korundu.";
        break;
      }
    }
    saveLock.current = false; setSaving(false);
    if(tenantRef.current!==activeTenant)return;
    if (saved) {
      await Promise.allSettled([loadRecent(), onSaved?.()]);
      window.dispatchEvent(new CustomEvent("kyerp:production-refresh", { detail: { source: "production-serial-entry" } }));
    }
    if (failure) setError(saved ? saved + " satır kaydedildi. Kalan satırlar korundu: " + failure : failure);
    else setMessage(saved + " üretim satırı başarıyla kaydedildi.");
    setAiReview(null);
  }

  const selectAll = queue.length > 0 && selectedIds.length === queue.length;
  function requestClose() {
    if (saving || creatingModel) return;
    if(storageError&&queue.length&&!window.confirm("Taslak güvenle saklanamadı. Bu pencereyi kapatmak istiyor musunuz?"))return;
    setSuggestionsOpen(false);
    onClose?.();
  }
  function handleDialogKey(event) {
    if (event.key === "Escape") {
      event.stopPropagation();
      if (suggestionsOpen) { setSuggestionsOpen(false); return; }
      requestClose();
    }
    if (event.key === "Tab") {
      const items = [...event.currentTarget.querySelectorAll(
        'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[href],[tabindex]:not([tabindex="-1"])'
      )].filter((element) => element.getClientRects().length > 0);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  }
  if (!modalOpen) return null;
  return createPortal(
    <div className="pde-modal-overlay" onClick={(event) => {
      // Fare, dokunmatik ve kalem: yalnız modalın dışındaki karartılmış
      // boş alana tıklamak pencereyi kapatır; form içindeki boşluk kapatmaz.
      if (event.target !== event.currentTarget) return;
      requestClose();
    }}>
      <section className="pde-modal pde-shell" id="direct-production-entry" role="dialog"
        aria-modal="true" aria-labelledby="pde-modal-title" aria-describedby="pde-modal-description"
        ref={modalRef} tabIndex={-1} onKeyDown={handleDialogKey}
        onClick={(event) => event.stopPropagation()}>
        <header className="pde-modal-header">
          <div className="pde-modal-heading">
            <span className="pde-eyebrow"><ClipboardList size={15}/> GÜNLÜK İMALAT</span>
            <h2 id="pde-modal-title">Üretim Girişi</h2>
            <p id="pde-modal-description">Modeli seç, üretim satırlarını hazırla ve toplu kaydet.</p>
          </div>
          <div className="pde-modal-top-actions">
            <span className="pde-count">{queue.length} hazır satır</span>
            <button type="button" className="pde-modal-close" onClick={requestClose}
              disabled={saving || creatingModel} aria-label="Üretim girişi penceresini kapat" title="Kapat">
              <X size={19}/>
            </button>
          </div>
        </header>
        <div className="pde-modal-scroll">
        {storageError?<div className="pde-error" role="alert">Taslak saklama kullanılamıyor. Güvenli kayıt için tarayıcı oturum depolaması gerekli; sunucuya yeni satır gönderilmeyecek.</div>:queue.length?<p className="pde-progress">Hazırlanan satırlar bu tarayıcı sekmesinde firma ve kullanıcı bazında saklanır.</p>:null}
        {(!allModels.length || !machines.length) ? <div className="pde-error" role="status">
          <ShieldAlert size={16}/>
          {optionsLoading ? "Model ve makine listeleri yükleniyor…" : !allModels.length ? "Kayıtlı model listesi alınamadı veya henüz model yok." : "Aktif makine tanımı bulunamadı."}
          <button type="button" onClick={() => onRefreshOptions?.()} disabled={optionsLoading}>Listeleri Yenile</button>
        </div> : null}
        <form className="pde-form" onSubmit={stage}>
          <div className="pde-main-grid">
            <div className="pde-model-search pde-field">
              <label htmlFor="pde-model-input">Model Adı *</label>
              <div className="pde-combobox">
                <div className="pde-input-with-icon"><Search size={15}/>
                  <input id="pde-model-input" autoComplete="off" role="combobox" aria-autocomplete="list"
                    aria-expanded={suggestionsOpen} aria-controls="pde-model-options"
                    value={query} onChange={(event) => changeQuery(event.target.value)}
                    onFocus={() => setSuggestionsOpen(true)} onKeyDown={handleSearchKey}
                    placeholder="Model adı, kodu veya model ID yazın" />
                </div>
                {suggestionsOpen && <div className="pde-combobox-menu" id="pde-model-options" role="listbox">
                  {suggestions.map((model, index) =>
                    <button key={modelKey(model)} type="button" role="option"
                      aria-selected={modelKey(model) === entry.modelId}
                      className={index === suggestionIndex ? "pde-option pde-active" : "pde-option"}
                      onMouseDown={(event) => event.preventDefault()} onClick={() => pickModel(model)}>
                      <ModelImage model={model} variant="pde-option-image" />
                      <span className="pde-option-name">{nameOf(model)}<small>{model.companyName || "Firma tanımsız"} · ID: {modelKey(model)}</small></span>
                      {modelKey(model) === entry.modelId && <Check size={14}/>}
                    </button>)}
                  {!suggestions.length && <div className="pde-no-match">Kayıtlı model bulunamadı.</div>}
                  {asText(query).length >= 3 && suggestions.length === 0 && !exactMatch &&
                    <button type="button" className="pde-create-choice"
                      onMouseDown={(event) => event.preventDefault()} onClick={openNewModel}>
                      <Plus size={15}/> Kayıtlı model yok · Yeni model kartı aç: <strong>{asText(query)}</strong>
                    </button>}
                </div>}
              </div>
            </div>
            <label><span>Tarih *</span><input type="date" value={entry.date} required
              onChange={(event) => field("date", event.target.value)}/></label>
            <label><span>Makine No / Adı *</span><select value={entry.machineId} required
              onChange={(event) => changeMachine(event.target.value)}>
                <option value="">Makine seç</option>
                {machines.filter((m) => m.isActive !== false).map((m) =>
                  <option value={machineKey(m)} key={machineKey(m)}>{machineLabel(m)}</option>)}
              </select></label>
            <label><span>Vardiya *</span><select value={entry.shift} onChange={(event) => changeShift(event.target.value)}>
              <option>Gündüz</option><option>Gece</option></select></label>
            <label><span>Adet *</span><input type="number" min="1" step="1" value={entry.quantity}
              onChange={(event) => field("quantity", event.target.value)} placeholder="0" inputMode="numeric"/></label>
            <label><span>Zemin</span><input value={entry.ground} onChange={(event) => field("ground", event.target.value)}
              placeholder="Örn. EKRU"/></label>
            <label><span>Baskı Bölgesi *</span><select required value={entry.printRegion}
              onChange={(event) => field("printRegion", event.target.value)}>
              <option value="">Bölge seçin</option>
              {regions.map((region) => <option key={region} value={region}>{region}</option>)}
            </select></label>
            <label><span>Baskı Sakatı</span><input type="number" min="0" step="1"
              value={entry.printDefectQty} inputMode="numeric"
              onChange={(event) => field("printDefectQty", event.target.value)}/></label>
            <label><span>Kumaş Sakatı</span><input type="number" min="0" step="1"
              value={entry.fabricDefectQty} inputMode="numeric"
              onChange={(event) => field("fabricDefectQty", event.target.value)}/></label>
            <label className="pde-operator"><span>Makinacı * <small>{entry.shift === "Gece" ? "Gece — ayrı kayıt / elle yazılabilir" : "Gündüz — elle yazılabilir"}</small></span>
              <input required value={entry.operatorName} onChange={(event) => field("operatorName", event.target.value)}
                placeholder="Makinacıyı girin"/></label>
          </div>
          {newModelOpen && <section className="pde-new-model" aria-label="Yeni model oluştur">
            <div className="pde-new-title"><strong>Yeni Model</strong><span>Önce Desen Havuzu ve firma eşleşmesini kontrol edin. Zorunluysa yetkili olarak yeni model oluşturun.</span></div>
            <div className="pde-new-fields">
              <label><span>Model Adı *</span><input value={newModelName}
                onChange={(event) => setNewModelName(event.target.value)} maxLength={150}/></label>
              <label><span>Firma</span><select value={newModelCompanyId}
                onChange={(event) => setNewModelCompanyId(event.target.value)}>
                <option value="">Firma seçin (zorunlu)</option>
                {companies.map((company) => <option key={company.id} value={company.id}>
                  {company.name || company.firmaAdi} · {String(company.type || company.companyType || "").toUpperCase() === "CUSTOMER" ? "Müşteri" : "Cari"} · {String(company.id).slice(0, 8)}
                </option>)}
              </select></label>
              <label><span>İlk Baskı Bölgesi</span><select value={newModelRegion}
                onChange={(event) => setNewModelRegion(event.target.value)}>
                {availableProductionRegions(null).map((region) => <option key={region}>{region}</option>)}
              </select></label>
            </div>
            {!companies.length && <div className="pde-error" role="status">Aktif firma bulunamadı. Muhasebe → Firmalar & Cari kayıtlarını kontrol edin.</div>}
            <div className="pde-new-actions">
              <button type="button" onClick={() => setNewModelOpen(false)} disabled={creatingModel}>Vazgeç</button>
              <button type="button" onClick={createModel} disabled={creatingModel || saving}>
                <Plus size={15}/>{creatingModel ? "Oluşturuluyor..." : "Modeli Oluştur ve Seç"}</button>
            </div>
          </section>}
          {selectedModel && <div className="pde-context">
            <ModelImage model={selectedModel} variant="pde-selected-image" />
            <div className="pde-selected-details"><strong>{nameOf(selectedModel)}</strong><span>Model ID: {modelKey(selectedModel)}</span><span>{selectedModel.companyName || "Firma tanımsız"} · {regions.join(", ")}</span></div>
          </div>}
          {dispatchPolicySupported && <label style={{display:"flex",alignItems:"center",gap:8,padding:"8px 0",cursor:"pointer"}}>
            <input type="checkbox" style={{width:18,height:18}} checked={entry.dispatchExempt === true}
              disabled={saving || !selectedModel} onChange={event => field("dispatchExempt", event.target.checked)} />
            İrsaliye başka firmada · Bu fiş için irsaliye bekleme
          </label>}
          <div className="pde-bottom">
            <div className="pde-net"><small>Net sağlam</small><strong className={draftNet < 0 ? "pde-negative" : ""}>
              {Number.isFinite(draftNet) ? draftNet.toLocaleString("tr-TR") : "—"}</strong>
              <small>Adet − baskı sakatı − kumaş sakatı</small></div>
            <div className="pde-submit">
              <button type="button" className="pde-reset" disabled={saving || creatingModel} onClick={clearEntry}>
                <RotateCcw size={15}/> Alanları Temizle</button>
              {editingId && <button type="button" className="pde-reset" onClick={() => { setEditingId(""); clearEntry(); }}>Düzenlemeyi İptal Et</button>}
              <button className="pde-save" type="submit" disabled={saving || creatingModel || !allModels.length || !machines.length}>
                <Plus size={16}/>{editingId ? "Satırı Güncelle" : "Satır Ekle"}</button>
            </div>
          </div>
        </form>
        <div className="pde-queue">
          <div className="pde-queue-head"><div><strong>Seri Giriş Listesi</strong>
            <small>{queue.length} hazır satır • {queuedGross.toLocaleString("tr-TR")} adet • {queuedNet.toLocaleString("tr-TR")} net</small>
          </div><div className="pde-queue-actions">
            <button type="button" onClick={removeSelected} disabled={!selectedIds.length || saving}>
              <Trash2 size={14}/> Seçiliyi Sil</button>
            <button type="button" onClick={clearQueue} disabled={!queue.length || saving}>
              <RotateCcw size={14}/> Tümünü Temizle</button>
            <button type="button" className="pde-bulk-save" onClick={saveAll} disabled={blocked || !queue.length || saving || creatingModel}>
              <Save size={15}/>{checkingAi ? "AI kontrol ediyor…" : saving ? progress + " / " + queue.length + " Kaydediliyor" : confirmedReview && confirmedReview.status!=="CLEAR" ? "Kontrol ettim, kaydet" : "Toplu Kaydet (" + queue.length + ")"}</button>
          </div></div>
          {queue.length ? <div className="pde-queue-scroll"><table><thead><tr>
            <th><input aria-label="Tüm hazır satırları seç" type="checkbox" checked={selectAll}
              onChange={(e) => setSelectedIds(e.target.checked ? queue.map((r) => r.id) : [])} disabled={saving}/></th>
            <th>Model</th><th>Tarih</th><th>Makine</th><th>Vardiya</th><th>Adet</th><th>Zemin</th><th>Bölge</th>
            <th>Baskı Sakat</th><th>Kumaş Sakat</th><th>Net</th><th>Makinacı</th><th>İşlem</th>
          </tr></thead><tbody>{queue.map((row) => <tr key={row.id}>
            <td><input aria-label={row.modelName + " satırını seç"} type="checkbox"
              checked={selectedIds.includes(row.id)} disabled={saving}
              onChange={(e) => setSelectedIds((current) => e.target.checked ? [...current, row.id] : current.filter((id) => id !== row.id))}/></td>
            <td><strong>{row.modelName}</strong><small>{row.companyName || ""}</small>{row.dispatchExempt && <small>İrsaliye başka firmada</small>}</td>
            <td>{row.date}</td><td>{row.machineName || row.machineId}</td><td>{row.shift}</td>
            <td>{Number(row.quantity).toLocaleString("tr-TR")}</td><td>{row.ground || "—"}</td><td>{row.printRegion}</td>
            <td>{row.printDefectQty}</td><td>{row.fabricDefectQty}</td><td>{productionLineNet(row).toLocaleString("tr-TR")}</td>
            <td>{row.operatorName}</td><td>{row.pendingConfirmation?<small role="status">Sonuç doğrulanacak</small>:row.warnings?.[0]?<small>{row.warnings[0]}</small>:null}<button type="button" disabled={saving||row.pendingConfirmation} onClick={() => editLine(row)}>
              <Edit3 size={13}/> Düzenle</button></td>
          </tr>)}</tbody></table></div>
          : <div className="pde-queue-empty">Üstteki alanları doldurup <strong>Satır Ekle</strong> deyin; satırlar burada birikir. Kaydetmeden D1'e yazılmaz.</div>}
          {confirmedReview && confirmedReview.status!=="CLEAR" && <div className="pde-error" role="alert"><ShieldAlert size={15}/> {confirmedReview.message} <span>Satırları düzeltebilir veya manuel kontrolünüzden sonra kaydedebilirsiniz. AI kesin onay vermez.</span></div>}
          {error && <div className="pde-error" role="alert"><ShieldAlert size={15}/>{error}</div>}
          {message && <div className="pde-success" role="status"><CheckCircle2 size={15}/>{message}</div>}
          {saving && <p className="pde-progress" role="status">{checkingAi ? "Yapay zekâ taslak satırlarını kontrol ediyor. Henüz üretim kaydı yazılmadı." : "Kayıtlar güvenli biçimde işleniyor. İşlem sırasında sayfayı kapatmayın."}</p>}
        </div>
      <section className="pde-recent" aria-label="Son kaydedilen üretimler">
        <div className="pde-recent-head"><strong>Son Kaydedilen Üretimler</strong>
          <button type="button" onClick={loadRecent} title="Son üretimleri yenile"><RotateCcw size={14}/> Yenile</button></div>
        {recentError && <small role="status">Son üretim listesi alınamadı. Giriş alanını kullanabilirsiniz.</small>}
        {recent.length ? <div className="pde-recent-scroll"><table><thead><tr>
          <th>Tarih</th><th>Model</th><th>Adet</th><th>Makine</th><th>Vardiya</th><th>Makinacı</th>
        </tr></thead><tbody>{recent.map((row, index) => <tr key={row.id || index}>
          <td>{row.date || row.tarih}</td><td>{row.modelName || row.model || "—"}</td>
          <td>{Number(row.grossQty || row.adet || 0).toLocaleString("tr-TR")}</td>
          <td>{row.machineId || row.makinaNo || "—"}</td><td>{row.shift || row.vardiya || "—"}</td>
          <td>{row.operatorName || row.makinaci || "—"}</td>
        </tr>)}</tbody></table></div>
        : <p className="pde-empty-recent">Henüz kayıtlı üretim görünmüyor. İlk kaydedilen fiş burada listelenecek.</p>}
      </section>
        </div>
        <footer className="pde-modal-footer">
          <span>{queue.length ? queue.length + " satır hazır · " + queuedGross.toLocaleString("tr-TR") + " adet · " + queuedNet.toLocaleString("tr-TR") + " net" : "Satır ekleyene kadar kayıt oluşturulmaz."}</span>
          <div><button type="button" onClick={requestClose} disabled={saving || creatingModel}>Kapat</button>
            <button type="button" className="pde-modal-save" onClick={saveAll}
              disabled={blocked || !queue.length || saving || creatingModel || Boolean(editingId)}>
              <Save size={15}/> {checkingAi ? "AI kontrol ediyor…" : saving ? "Kaydediliyor..." : confirmedReview && confirmedReview.status!=="CLEAR" ? "Kontrol ettim, kaydet" : "Toplu Kaydet (" + queue.length + ")"}
            </button></div>
        </footer>
      </section>
    </div>,
    document.body,
  );
}