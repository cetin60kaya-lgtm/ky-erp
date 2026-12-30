import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Boxes,
  CheckCircle2,
  CircleAlert,
  CirclePlus,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  History,
  ImageIcon,
  Layers3,
  Pencil,
  RefreshCcw,
  Save,
  Search,
  Settings2,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import {
  createProductionCenterEntry,
  createProductionCenterModel,
  deleteProductionCenterEntry,
  getProductionCenter,
  getProductionCenterDictionaries,
  getProductionCenterModel,
  reviewProductionDraft,
  updateProductionCenterEntry,
  updateProductionCenterModel,
} from "../../services/productionCenterApi";
import { getDesignModels } from "../../services/desenWorkflowApi";
import { assetUrl } from "../desen/DesenWorkflowShared";
import { loadModuleData, moduleLoadMessage } from "../../utils/resilientDataLoader";
import ProductionSmartEntryDrawer from "./ProductionSmartEntryDrawer";
import ProductionHistoryImportDrawer from "./ProductionHistoryImportDrawer";
import ProductionDirectEntryPanel from "./ProductionDirectEntryPanel";
import ProductionBoyahaneReviewCard from "./ProductionBoyahaneReviewCard.jsx";
import ProductionModelLinkQueue from "./ProductionModelLinkQueue.jsx";
import { productionImagePath } from "./productionModelImage";
import {openModel360Card} from "../../components/shared/model360Bridge";
import "./productionControlCenterV2.css";
import {useAuth} from "../../context/AuthContext";
import {productionDraftKey} from "./productionDraftJournal";
import {validateDirectProduction,validCount} from "./productionDirectEntryValidation";

const PAGE_SIZE = 100;
const WORKFLOW = {
  IMALATTA: {
    title: "İmalatta", description: "Bugün çalışılan modeller ve günlük üretim fişleri.",
    steps: ["Kayıtlı modeli seç", "Makine ve üretim fişini gir", "Biten iş Tamamlanan'a geçer"],
  },
  IRSALIYE: {
    title: "İrsaliye Bekleyen", description: "İrsaliyesi beklenen işler. Başka firmaya ait fişleri Detay’dan ayırabilirsiniz.",
    steps: ["Bekleyen modeli incele", "e-Belge'den irsaliyeyi eşleştir", "Eşleşince bu havuzdan çıkar"],
  },
  TAMAMLANAN: {
    title: "Tamamlanan Üretimler", description: "Biten ve geçmiş üretimler; yeni irsaliye borcu oluşturulmaz.",
    steps: ["Modeli veya tarihi bul", "Görsel ve üretim fişini incele", "Gerekirse Üretim Raporu'na git"],
  },
  FATURA: {
    title: "Fatura Kontrol", description: "Yalnız yeni işlerde açık kalan faturalandırılacak adetler.",
    steps: ["İrsaliye ve plan adedini karşılaştır", "Kısmi faturayı incele", "e-Belge'den kalan faturayı eşleştir"],
  },
  ARSIV: {
    title: "Geçmiş Üretim Arşivi", description: "Tarihsel fişler salt okunur; resmi belge onayı anlamına gelmez.",
    steps: ["Arşiv yılını seç", "Modeli ve üretim tarihini bul", "Kaydedilmiş fişi görüntüle"],
  },
};
const periodDates = (period) => {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(start);
  if (["LAST_7", "LAST_30", "LAST_60"].includes(period)) start.setDate(start.getDate() - ({ LAST_7: 6, LAST_30: 29, LAST_60: 59 })[period]);
  else if (period === "TODAY") { /* start and end are today */ }
  else if (period === "YESTERDAY") { start.setDate(start.getDate() - 1); end.setDate(end.getDate() - 1); }
  else if (period === "THIS_MONTH") start.setDate(1);
  else if (period === "PREV_MONTH") { start.setMonth(start.getMonth() - 1, 1); end.setDate(0); }
  else return { startDate: "", endDate: "" };
  const iso = (d) => [d.getFullYear(), String(d.getMonth()+1).padStart(2,"0"), String(d.getDate()).padStart(2,"0")].join("-");
  return { startDate: iso(start), endDate: iso(end) };
};

const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
};
const asNumber = (value) => {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
};
const qty = (value) =>
  asNumber(value).toLocaleString("tr-TR", { maximumFractionDigits: 3 });
const dateText = (value) => {
  if (!value) return "-";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? String(value).slice(0, 10)
    : parsed.toLocaleDateString("tr-TR");
};

const productionDateTime = (row) => {
  const date = row.productionLastAt || row.productionStartAt;
  if (!date) {
    return { date: row.createdAt ? dateText(row.createdAt) : "—",
      time: row.createdAt ? "Model kartı tarihi · fiş yok" : "Üretim fişi yok" };
  }
  const timestamp = String(row.productionLastTimestamp || "");
  let time = "";
  if (/T\d{2}:\d{2}/.test(timestamp)) {
    const parsed = new Date(timestamp);
    const zoned = /(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp);
    time = zoned && !Number.isNaN(parsed.getTime())
      ? parsed.toLocaleTimeString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" })
      : timestamp.match(/T(\d{2}:\d{2})/)?.[1] || "";
  }
  return { date: dateText(date), time: time ? `Kayıt: ${time}` : "Saat bilgisi yok" };
};

function machineId(machine) {
  return String(machine?.id || machine?.machineNo || machine?.no || "");
}
function machineName(machine) {
  return String(
    machine?.machineName || machine?.makineAdi || machine?.ad || machine?.machineNo || "",
  );
}
function operatorFor(machine, shift) {
  if (!machine) return "";
  return String(shift || "").toLocaleLowerCase("tr-TR").includes("gece")
    ? (machine.nightOperator ?? machine.geceMakinaci ?? "")
    : (machine.dayOperator ?? machine.gunduzMakinaci ?? "");
}
function statusLabel(value) {
  return {
    NEW_MODEL: "Yeni model",
    DISPATCH_WAITING: "İrsaliye bekliyor",
    DISPATCH_EXEMPT: "İrsaliye beklenmiyor",
    PRODUCTION_OPEN: "Üretim bekliyor",
    INVOICE_OPEN: "Fatura bekliyor",
    OVER_PRODUCTION: "Fazla üretim",
    OVER_INVOICED: "Fazla fatura",
    COMPLETED: "Tamamlandı",
  }[value] || value || "Yeni model";
}
function statusTone(value) {
  if (value === "COMPLETED") return "success";
  if (["OVER_PRODUCTION", "OVER_INVOICED"].includes(value)) return "danger";
  if (value === "INVOICE_OPEN") return "violet";
  if (value === "PRODUCTION_OPEN" || value === "DISPATCH_EXEMPT") return "blue";
  return "warning";
}
function imageSrc(value) {
  const resolved = productionImagePath(value);
  return resolved ? assetUrl(resolved) : "";
}

function Drawer({ open, title, subtitle, onClose, children, footer, wide = false }) {
  if (!open) return null;
  return (
    <div className="pc2-layer" onMouseDown={onClose} role="presentation">
      <aside
        className={`pc2-drawer ${wide ? "wide" : ""}`}
        role="dialog"
        aria-modal="true"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="pc2-drawer-head">
          <div><h2>{title}</h2>{subtitle ? <p>{subtitle}</p> : null}</div>
          <button type="button" className="pc2-icon" onClick={onClose} aria-label="Kapat"><X size={19} /></button>
        </header>
        <div className="pc2-drawer-body">{children}</div>
        {footer ? <footer className="pc2-drawer-foot">{footer}</footer> : null}
      </aside>
    </div>
  );
}

function defaultModelDraft() {
  return {
    modelName: "",
    modelCode: "",
    companyId: "",
    expectedQty: "",
    printRegions: "Ön",
    orderNo: "",
    dispatchNo: "",
  };
}

function productionEntryPreferenceKey(activeMainCompany) {
  return `kyerp.production.entry-preferences.${activeMainCompany?.slug || activeMainCompany?.id || "default"}`;
}

function readProductionEntryPreferences(activeMainCompany) {
  try {
    const raw = window.localStorage.getItem(productionEntryPreferenceKey(activeMainCompany));
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeProductionEntryPreferences(activeMainCompany, patch) {
  try {
    const current = readProductionEntryPreferences(activeMainCompany);
    window.localStorage.setItem(
      productionEntryPreferenceKey(activeMainCompany),
      JSON.stringify({ ...current, ...patch }),
    );
  } catch {
    // Yerel tercih kaydı başarısız olsa da üretim girişi çalışmaya devam eder.
  }
}
function defaultEntry(model, dictionaries, source = null, preferences = {}) {
  const firstMachine = dictionaries?.machines?.[0];
  const region =
    source?.printArea ||
    model?.printRegions?.[0]?.regionName ||
    model?.operationRows?.[0]?.region ||
    "Ön";
  const shift = source?.shift || preferences.shift || "G\u00fcnd\u00fcz";
  const preferredMachineId = String(preferences.machineId || "");
  const selectedMachine = source
    ? dictionaries?.machines?.find((item) => machineId(item) === String(source.machineId || ""))
    : dictionaries?.machines?.find((item) => machineId(item) === preferredMachineId) || firstMachine;
  return {
    id: source?.id || "",
    updatedAt: source?.updatedAt || "",
    requestId: source?.requestId || crypto.randomUUID(),
    modelId: model?.id || source?.modelId || "",
    date: source?.date || today(),
    printRegion: region,
    quantity: source?.grossQty || "",
    printDefectQty: source?.printDefectQty || "",
    fabricDefectQty: source?.fabricDefectQty || "",
    testQty: source?.testQty || "",
    machineId: selectedMachine ? machineId(selectedMachine) : source?.machineId || "",
    machineName: selectedMachine ? machineName(selectedMachine) : source?.machineName || "",
    shift,
    ground: source?.ground || model?.groundColor || "",
    operatorName:
      (source ? (source.operatorName ?? "") : (selectedMachine ? operatorFor(selectedMachine, shift) : "")),
    batchNo: source?.batchNo || model?.defaultDispatchNo || "GENEL",
    dispatchNo: source?.dispatchExempt ? "" : source?.dispatchNo || model?.defaultDispatchNo || "",
    orderNo: source?.orderNo || model?.orderNo || "",
    note: source?.note || "",
  };
}

const productionReviewLabel=(reason)=>({
          LEGACY_DOCUMENT_REVIEW:"Eski belge kaynağı",DOCUMENT_WITHOUT_LINES:"Kalem eksik",MODEL_LINE_UNMATCHED:"Model bağlantısı eksik",SUPPLIER_ROUTING_REVIEW:"Tedarikçi ürün sınıfı kontrolü",MODEL_LINK_CONFLICT:"Birden fazla model",COMPANY_CONFLICT:"Cari uyuşmuyor",COMPANY_UNVERIFIED:"Cari doğrulanmadı",DOCUMENT_UNVERIFIED:"Belge doğrulanmadı",DOCUMENT_STATE_REVIEW:"Belge durumu kontrol edilmeli",DOCUMENT_DUPLICATE_REVIEW:"Mükerrer belge",UNIT_REVIEW:"Birim uyuşmuyor",QUANTITY_REVIEW:"Adet geçersiz"
        })[reason] || "İnceleme gerekli";

export default function ProductionControlCenterPageV2({ activeMainCompany, pool = "IMALATTA" }) {
  const auditTenant=String(activeMainCompany?.slug||"");
  const {user}=useAuth();
  const ownerId=String(user?.id||user?.userId||"");
  const [center, setCenter] = useState({ rows: [], summary: {}, pagination: {} });
  const [dictionaries, setDictionaries] = useState({ models: [], machines: [], operators: [], companies: [] });
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ALL");

  const [period, setPeriod] = useState("ALL");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [archiveYear, setArchiveYear] = useState(()=>String(new Date().getFullYear()));
  const [page, setPage] = useState(1);
  const [designOpen, setDesignOpen] = useState(false);
  const [smartOpen, setSmartOpen] = useState(false);
  const [quickSelectedModel, setQuickSelectedModel] = useState("");
  const [openRequestToken, setOpenRequestToken] = useState(0);
  const [directEntryModalOpen, setDirectEntryModalOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [planDraft, setPlanDraft] = useState({ modelId: "", modelName: "", expectedQty: "", orderNo: "", groundColor: "", expectedUpdatedAt: "" });
  const [modelDraft, setModelDraft] = useState(defaultModelDraft());
  const [detail, setDetail] = useState(null);
  const [entryOpen, setEntryOpen] = useState(false);
  const [entry, setEntry] = useState(defaultEntry(null, {}));
  const [saving, setSaving] = useState(false);
  const requestSeq = useRef(0);
  const listCache = useRef(new Map());
  const companyRef = useRef(activeMainCompany);
  companyRef.current = activeMainCompany;
  const tenantKey = String(activeMainCompany?.slug || activeMainCompany?.id || "");
  const queryKey = JSON.stringify([tenantKey, pool, search, status, startDate, endDate, pool === "ARSIV" ? archiveYear : "", page]);
  const directDraftKey=productionDraftKey(ownerId,tenantKey,"direct");
  const smartDraftKey=productionDraftKey(ownerId,tenantKey,"smart");
  const saveLock = useRef(false);
  const entryModel = dictionaries.models.find((row) => String(row.id || row.modelId) === String(entry.modelId)) || null;
  const entryPrintRegions = (entryModel?.printRegions || [])
    .map((region) => typeof region === "string" ? region : region?.regionName || region?.name || region?.printAreaName || "")
    .filter(Boolean);

  const load = useCallback(async () => {
    const ticket = ++requestSeq.current;
    if (!tenantKey) {
      setCenter({ rows: [], summary: {}, pagination: {}, __queryKey: queryKey });
      setDictionaries({ models: [], machines: [], operators: [], companies: [] });
      setLoading(false);
      setListError("İmalat merkezi için ana firma seçin.");
      return;
    }
    setLoading(true);
    setListError("");
    const company = companyRef.current;
    const tenant = tenantKey;
    let timeoutId;
    try {
      const loadResult = await Promise.race([loadModuleData({
        scope: `imalat:${tenant}:merkez:${search}:${status}:${pool}:${startDate}:${endDate}:${archiveYear}:${page}`,
        sources: {
          center: {
            critical: true,
            load: () => getProductionCenter(company, {
              search,
              status,
              pool,
              startDate,
              endDate,
              year: pool === "ARSIV" ? archiveYear : "",
              page,
              pageSize: PAGE_SIZE,
              _ts: Date.now(),
            }),
          },
          dictionaries: { fallback: {}, load: () => getProductionCenterDictionaries(company) },
        },
      }), new Promise((_, reject) => {
        timeoutId = window.setTimeout(() => reject(new Error("Üretim listesi zamanında yüklenemedi. Yenile ile tekrar deneyin.")), 30000);
      })]);
      if (ticket !== requestSeq.current) return;
      if (loadResult.states.center.status !== "error") {
        const next = loadResult.data.center || { rows: [], summary: {}, pagination: {} };
        const total = Number(next.pagination?.total || 0);
        const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        const snapshot = { ...next, __queryKey: queryKey };
        listCache.current.set(queryKey, snapshot);
        setCenter(snapshot);
      } else {
        setListError("İmalat listesine erişilemedi. Yenile ile tekrar deneyin.");
      }
      if (loadResult.states.dictionaries.status !== "error") {
        const dict = loadResult.data.dictionaries;
        setDictionaries({
          dispatchPolicySupported: dict?.dispatchPolicySupported === true,
          models: Array.isArray(dict?.models) ? dict.models : [],
          machines: Array.isArray(dict?.machines) ? dict.machines : [],
          operators: Array.isArray(dict?.operators) ? dict.operators : [],
          companies: Array.isArray(dict?.companies) ? dict.companies : [],
        });
      }
      setMessage(moduleLoadMessage(
        loadResult,
        "İmalat ana listesi yüklenemedi; son başarılı üretim verisi korunuyor.",
        "Makine veya sözlük bilgileri geçici olarak yenilenemedi; imalat listesi kullanılabilir.",
      ));
    } catch (error) {
      if (ticket === requestSeq.current) setListError(error?.message || "İmalat merkezi yüklenemedi. Yenile ile tekrar deneyin.");
    } finally {
      if (timeoutId) window.clearTimeout(timeoutId);
      if (ticket === requestSeq.current) setLoading(false);
    }
  }, [tenantKey, queryKey, search, status, pool, startDate, endDate, archiveYear, page]);

  useEffect(() => {
    setPage(1);
    setDetail(null);
    setEntryOpen(false);
    setQuickSelectedModel("");
    setDirectEntryModalOpen(false);
    setSmartOpen(false);
    listCache.current.clear();
    setCenter({ rows: [], summary: {}, pagination: {}, __queryKey: "" });
    setDictionaries({ models: [], machines: [], operators: [], companies: [] });
  }, [activeMainCompany?.slug, activeMainCompany?.id]);
  useEffect(() => {
    const timer = window.setTimeout(load, 150);
    return () => { window.clearTimeout(timer); requestSeq.current += 1; };
  }, [load]);

  useEffect(() => {
    setPage(1);
    setStatus("ALL");
    setSearch("");
    setDetail(null);
    // Eski kayıtları sıfırlama: aktif sorgu anahtarı havuzlar arası sızıntıyı engeller.
  }, [pool]);

  const visibleCenter = center.__queryKey === queryKey ? center : listCache.current.get(queryKey);
  const dataReady = Boolean(visibleCenter);
  const summary = visibleCenter?.summary || {};
  const visibleRows = visibleCenter?.rows || [];
  const recordTotal = visibleCenter?.pagination?.total;
  const isInitialLoad = !dataReady && (loading || !listError);

  // e-Belge'de irsaliye veya fatura değişirse üretim / kalan / faturalanan miktar güncel kalır.
  useEffect(() => {
    const refresh = () => { void load(); };
    window.addEventListener("kyerp:accounting-refresh", refresh);
    return () => window.removeEventListener("kyerp:accounting-refresh", refresh);
  }, [load]);

  async function openDetail(row) {
    setMessage("");
    try {
      const full = await getProductionCenterModel(activeMainCompany, row.id);
      setDetail(full);
    } catch (error) {
      setMessage(error?.message || "Model detayı açılamadı.");
    }
  }

  function focusQuick(model) {
    if (!model) return;
    setQuickSelectedModel(String(model.id || model.modelId || ""));
    setOpenRequestToken((current) => current + 1);
    setDirectEntryModalOpen(true);
  }

  function openEntry(model, source = null) {
    if (!model) return;
    setEntry(defaultEntry(model, dictionaries, source, readProductionEntryPreferences(activeMainCompany)));
    setEntryOpen(true);
  }

  async function toggleDispatch(row) {
    if (!tenantKey || saveLock.current || !detail || !row.updatedAt) return;
    const dispatchExempt = !row.dispatchExempt;
    const action = dispatchExempt ? "İrsaliye başka firmada olarak işaretlensin mi?" : "Normal irsaliye takibine dönülsün mü?";
    if (!window.confirm([detail.modelName, dateText(row.date), row.printArea, qty(row.grossQty) + " adet"].join(" · ") + "\n" + action)) return;
    saveLock.current = true;
    setSaving(true);
    try {
      const result = await updateProductionCenterEntry(activeMainCompany, row.id, {
        modelId: detail.id, expectedUpdatedAt: row.updatedAt, dispatchPolicyOnly: true, dispatchExempt,
      });
      if (String(companyRef.current?.slug || companyRef.current?.id || "") !== tenantKey) return;
      if (result?.id !== row.id || result.dispatchExempt !== dispatchExempt) throw Error("İrsaliye seçimi doğrulanamadı.");
      setDetail(null);
      listCache.current.clear();
      window.dispatchEvent(new CustomEvent("kyerp:production-refresh", { detail: { source: "imalat", modelId: detail.id } }));
      await load();
      setMessage(dispatchExempt ? "Bu fiş için irsaliye beklenmeyecek." : "Fiş normal irsaliye takibine döndü.");
    } catch (error) {
      setDetail(null);
      setMessage(error?.message || "İrsaliye seçimi güncellenemedi.");
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }

  async function saveEntry() {
    if (saveLock.current || saving) return;
    if (!(activeMainCompany?.slug || activeMainCompany?.id)) {
      setMessage("Üretim fişi için ana firma seçin.");
      return;
    }
    const issue=validateDirectProduction(entry);
    if(issue){setMessage(issue);return;}
    const test=validCount(entry.testQty);
    const defects=asNumber(entry.printDefectQty)+asNumber(entry.fabricDefectQty)+Number(test);
    if(test===null||defects>asNumber(entry.quantity)){setMessage("Sakat ve test toplamı geçersiz veya üretim adedinden büyük.");return;}
    saveLock.current = true;
    setSaving(true);
    try {
      let reviewMessage="";
      try{
        const review=await reviewProductionDraft(activeMainCompany,[{...entry,quantity:Number(entry.quantity),printDefectQty:Number(entry.printDefectQty||0),fabricDefectQty:Number(entry.fabricDefectQty||0)}]);
        if(review?.reviewedRows!==1||review?.advisory!==true||!["CLEAR","REVIEW"].includes(review?.status))throw Error("AI sonucu doğrulanamadı.");
        if(review.status==="REVIEW")reviewMessage=review.message||"Yapay zekâ kontrol önerdi.";
      }catch{reviewMessage="Yapay zekâ kontrolü tamamlanamadı.";}
      if(String(companyRef.current?.slug||companyRef.current?.id||"")!==tenantKey)return;
      if(reviewMessage&&!window.confirm(reviewMessage+"\nFişi elle kontrol ettiniz mi?"))return;
      if (entry.id) await updateProductionCenterEntry(activeMainCompany, entry.id, entry);
      else await createProductionCenterEntry(activeMainCompany, entry);
      setEntryOpen(false);
      setMessage(`${entry.id ? "Üretim kaydı güncellendi" : "Üretim kaydedildi"}: ${qty(entry.quantity)} adet.`);
      window.dispatchEvent(new CustomEvent("kyerp:production-refresh", { detail: { source: "imalat", modelId: entry.modelId } }));
      await load();
      if (detail?.id === entry.modelId) {
        const full = await getProductionCenterModel(activeMainCompany, entry.modelId);
        setDetail(full);
      }
    } catch (error) {
      setMessage(error?.message || "Üretim kaydı tamamlanamadı.");
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }

  async function removeEntry(row) {
    if (!window.confirm(`${qty(row.grossQty)} adet ${row.printArea || "üretim"} kaydı silinsin mi?`)) return;
    try {
      await deleteProductionCenterEntry(activeMainCompany, row.id);
      setMessage("Üretim kaydı arşivlendi.");
      window.dispatchEvent(new CustomEvent("kyerp:production-refresh", { detail: { source: "imalat", modelId: detail?.id || "" } }));
      await load();
      if (detail?.id) setDetail(await getProductionCenterModel(activeMainCompany, detail.id));
    } catch (error) {
      setMessage(error?.message || "Üretim kaydı silinemedi.");
    }
  }

  function openModelPlan(model) {
    if (!model || model.isVirtual) {
      setMessage("İşlem için kalıcı model kartı gerekiyor.");
      return;
    }
    setPlanDraft({
      modelId: model.id,
      modelName: model.modelName || "",
      expectedQty: String(model.expectedQty ?? model.incomingQty ?? 0),
      orderNo: model.orderNo || "",
      groundColor: model.groundColor || "",
      expectedUpdatedAt: model.updatedAt || "",
    });
    setPlanOpen(true);
  }

  async function saveModelPlan() {
    if (saving || !planDraft.modelId) return;
    const expectedQty = Number(planDraft.expectedQty);
    if (!Number.isFinite(expectedQty) || expectedQty < 0) {
      setMessage("Hedef üretim adedi geçersiz.");
      return;
    }
    setSaving(true);
    try {
      await updateProductionCenterModel(activeMainCompany, planDraft.modelId, {
        expectedQty, orderNo: planDraft.orderNo, groundColor: planDraft.groundColor,
        expectedUpdatedAt: planDraft.expectedUpdatedAt,
      });
      setPlanOpen(false);
      await load();
      const full = await getProductionCenterModel(activeMainCompany, planDraft.modelId);
      setDetail(full);
      setMessage("Modelin imalat planı güncellendi. Desen, irsaliye ve fatura kayıtları değiştirilmedi.");
      window.dispatchEvent(new CustomEvent("kyerp:production-refresh", { detail: { source: "imalat", modelId: planDraft.modelId } }));
    } catch (error) {
      setMessage(error?.message || "İmalat planı düzenlenemedi.");
    } finally { setSaving(false); }
  }

  async function saveManualModel() {
    if (!modelDraft.modelName.trim()) {
      setMessage("Model adı zorunludur.");
      return;
    }
    setSaving(true);
    try {
      const company = dictionaries.companies.find((row) => row.id === modelDraft.companyId);
      const saved = await createProductionCenterModel(activeMainCompany, {
        ...modelDraft,
        companyName: company?.name || "",
        expectedQty: asNumber(modelDraft.expectedQty),
        sourceModule: "IMALAT_MANUAL",
      });
      setModelOpen(false);
      setModelDraft(defaultModelDraft());
      await load();
      const full = await getProductionCenterModel(activeMainCompany, saved.id || saved.modelId);
      setDetail(null);
      focusQuick(full);
      setMessage(saved?.duplicate ? "Model zaten üretimdeydi; giriş alanı açıldı." : "Yeni model açıldı; üretim satırını girin.");
      window.dispatchEvent(new CustomEvent("kyerp:production-refresh", { detail: { source: "imalat", modelId: saved.id || saved.modelId } }));
    } catch (error) {
      setMessage(error?.message || "Model üretime açılamadı.");
    } finally {
      setSaving(false);
    }
  }

  async function takeDesignToProduction(design) {
    setSaving(true);
    try {
      const regions = (design.operations || [])
        .map((operation) => operation.printAreaName)
        .filter(Boolean);
      const saved = await createProductionCenterModel(activeMainCompany, {
        designModelId: design.id,
        modelName: design.modelName,
        modelCode: design.modelCode || "",
        companyId: design.companyId || "",
        companyName: design.companyName || "",
        expectedQty: 0,
        printRegions: regions.length ? regions : ["Ön"],
        imageUrl: design.mainImage?.previewUrl || design.mainImage?.thumbnailUrl || "",
        sourceModule: "DESEN_HAVUZU",
      });
      setDesignOpen(false);
      await load();
      const full = await getProductionCenterModel(activeMainCompany, saved.id || saved.modelId);
      setDetail(null);
      setMessage(saved?.duplicate ? `${design.modelName} zaten üretimdeydi; mevcut kart açıldı.` : `${design.modelName} Desen Havuzundan üretime açıldı.`);
      focusQuick(full);
    } catch (error) {
      setMessage(error?.message || "Desen modeli üretime alınamadı.");
    } finally {
      setSaving(false);
    }
  }

  function changeEntryMachine(nextId) {
    const machine = dictionaries.machines.find((row) => machineId(row) === String(nextId));
    setEntry((current) => ({
      ...current,
      machineId: nextId,
      machineName: machineName(machine),
      operatorName: operatorFor(machine, current.shift),
    }));
    writeProductionEntryPreferences(activeMainCompany, { machineId: String(nextId) });
  }

  function changeShift(nextShift) {
    const machine = dictionaries.machines.find((row) => machineId(row) === String(entry.machineId));
    setEntry((current) => ({
      ...current,
      shift: nextShift,
      operatorName: operatorFor(machine, nextShift),
    }));
    writeProductionEntryPreferences(activeMainCompany, { shift: nextShift });
  }

  return (
    <div className="pc2-page">
      <section className="pc2-head">
        <div>
          <h1>{WORKFLOW[pool]?.title || "Üretim Merkezi"}</h1>
          <p>{pool==="IMALATTA"?"Modeli seç, fişi gir. Toplu kayıtta yapay zekâ kontrolü yapılır.":WORKFLOW[pool]?.description||"Model ve üretim takibi."}</p>
        </div>
        <div className="pc2-actions">
          {pool === "IMALATTA" ? <>
            <button className="primary" type="button" onClick={() => { setDirectEntryModalOpen(true); setOpenRequestToken((current) => current + 1); }}><Layers3 size={16} /> Üretim Girişi</button>
            <button type="button" onClick={()=>setSmartOpen(true)}><Zap size={16}/> Metinden Seri Giriş</button>
            <details className="pc2-more-actions"><summary>Diğer işlemler</summary><div className="pc2-more-menu">
              <button type="button" onClick={() => setDesignOpen(true)}><ImageIcon size={16}/> Desenlerden Model Al</button>
              <button type="button" onClick={() => setModelOpen(true)}><CirclePlus size={16}/> Yeni Model</button>
            </div></details>
          </> : null}
          {pool === "IRSALIYE" ? <a className="pc2-link-action" href="/e-belge/eslestirmeler"><FileCheck2 size={16}/> İrsaliye Eşleştirme</a> : null}
          {pool === "FATURA" && auditTenant ? <ProductionModelLinkQueue key={auditTenant} tenant={auditTenant} onChanged={load} /> : null}
          {pool === "FATURA" ? <a className="pc2-link-action" href="/e-belge/giden-faturalar"><FileText size={16}/> Giden Faturalara Git</a> : null}
          {pool === "TAMAMLANAN" ? <a className="pc2-link-action" href="/uretim/uretim-raporlari"><History size={16}/> Üretim Raporlarını Aç</a> : null}
          {pool === "ARSIV" ? <button type="button" onClick={() => setHistoryOpen(true)}><FileSpreadsheet size={16}/> Geçmiş CSV Aktar</button> : null}
        </div>
      </section>

      <details className="pc2-workflow-help"><summary>Bu ekranda nasıl çalışılır?</summary><section className="pc2-workflow-guide" aria-label="Bu ekranın iş sırası">
        {WORKFLOW[pool]?.steps.map((step, index) => <div key={step} className="pc2-workflow-step">
          <span className="pc2-workflow-index">{index + 1}</span><span>{step}</span>
        </div>)}
      </section></details>
      {message ? <div className="pc2-notice"><CircleAlert size={17} /> {message}</div> : null}
      {listError ? <div className="pc2-notice warning" role="alert"><CircleAlert size={17} /> {listError} <button type="button" onClick={load} disabled={loading}>Tekrar Yükle</button></div> : null}


      {dataReady && Number(summary.documentReviewTotalCount)>0 ? <div className="pc2-notice" aria-label="Toplam açık belge kontrolleri">
        {summary.documentReviewTotalCount} açık belge / kalem · İmalat {summary.documentReviewCount || 0} · Boyahane {summary.boyahaneDocumentReviewCount || 0}
      </div> : null}
      {dataReady&&<ProductionBoyahaneReviewCard summary={summary} tenant={auditTenant} />}

      {dataReady && Number(summary.documentReviewCount)>0 ? <details className="pc2-notice warning">
        <summary>İmalat belge / kalem kontrolü · {summary.documentReviewCount} açık · {summary.documentActivitySource==="LEGACY_TRANSITION"?"Geçiş kontrolü":"Doğrulanmamış adetler toplam dışı"}</summary>
        <p>{summary.documentActivitySource==="LEGACY_TRANSITION"?"Yeni belge hesapları henüz devrede değil. Mevcut İmalat hesapları korunuyor; bu adetler resmî belge mutabakatı olarak kullanılamaz. Canonical doğrulanmış satırlar eski toplamlarla birleştirilmez.":"Bu sayı seçili ana firmanın tamamına aittir. Eski veya belirsiz belgeler kesin model adedi olarak kullanılmadı."}</p>
        {summary.documentActivitySource==="LEGACY_TRANSITION"&&summary.canonicalDocumentTotals ? <p>Yeni kaynaktan kesin doğrulanan: Gelen {qty(summary.canonicalDocumentTotals.received)} · Sevk {qty(summary.canonicalDocumentTotals.shipped)} · Fatura {qty(summary.canonicalDocumentTotals.invoiced)} adet (kısmi kontrol; toplam değildir).</p>:null}
        <a href="/e-belge/eslestirmeler">Belge eşleştirme merkezine git</a>
        {Array.isArray(summary.documentReviewReasons) ? <div className="pc2-review-groups">{summary.documentReviewReasons.map(group=><details key={group.reason}><summary>{productionReviewLabel(group.reason)}: {group.count}</summary><ul>{group.samples.map((item,index)=><li key={item.documentId+":"+(item.lineId||index)}>{item.reason!=="LEGACY_DOCUMENT_REVIEW" && /^[a-f0-9-]{36}$/i.test(item.documentId||"") && auditTenant?<a href={(item.reason==="SUPPLIER_ROUTING_REVIEW"?"/e-belge/gelen-irsaliyeler":"/e-belge/eslestirmeler")+"?firma="+encodeURIComponent(auditTenant)+"&documentId="+encodeURIComponent(item.documentId)}>{item.documentNo||"Belgeyi aç"}</a>:item.documentNo||"Belge numarası yok"}{item.unit?" · XML birimi: "+item.unit:""}{item.label?" · "+item.label:""}</li>)}</ul>{group.count>group.samples.length?<small>İlk {group.samples.length} örnek gösteriliyor; sayaç tüm grubu kapsıyor.</small>:null}</details>)}</div> : <ul>{(summary.documentReview||[]).slice(0,20).map((item,index)=><li key={item.documentId+":"+(item.lineId||index)}>{item.documentNo||"Belge numarası yok"} · {({
          LEGACY_DOCUMENT_REVIEW:"Eski belge kaynağı",DOCUMENT_WITHOUT_LINES:"Kalem eksik",MODEL_LINE_UNMATCHED:"Model bağlantısı eksik",SUPPLIER_ROUTING_REVIEW:"Tedarikçi ürün sınıfı kontrolü",MODEL_LINK_CONFLICT:"Birden fazla model",COMPANY_CONFLICT:"Cari uyuşmuyor",COMPANY_UNVERIFIED:"Cari doğrulanmadı",DOCUMENT_UNVERIFIED:"Belge doğrulanmadı",DOCUMENT_STATE_REVIEW:"Belge durumu kontrol edilmeli",DOCUMENT_DUPLICATE_REVIEW:"Mükerrer belge",UNIT_REVIEW:"Birim uyuşmuyor",QUANTITY_REVIEW:"Adet geçersiz"
        })[item.reason]||"İnceleme gerekli"}</li>)}</ul>}
      </details> : null}
      <ProductionDirectEntryPanel dispatchPolicySupported={dictionaries.dispatchPolicySupported} key={directDraftKey} draftKey={directDraftKey} activeMainCompany={activeMainCompany} models={dictionaries.models} machines={dictionaries.machines} companies={dictionaries.companies} preselectModelId={quickSelectedModel} openRequestToken={openRequestToken} modalOpen={directEntryModalOpen} onClose={() => setDirectEntryModalOpen(false)} optionsLoading={loading} onRefreshOptions={load} onSaved={load} onModelCreated={load} />

      <section className="pc2-toolbar pc2-period-toolbar" aria-label="Üretim dönem filtresi">
        <label>Dönem <select aria-label="Üretim dönemi" value={period} onChange={(event) => {
          const next = event.target.value; const dates = periodDates(next);
          setPeriod(next); setStartDate(dates.startDate); setEndDate(dates.endDate); setPage(1);
        }}>
          <option value="ALL">Tüm tarihler</option><option value="TODAY">Bugün</option><option value="YESTERDAY">Dün</option><option value="LAST_7">Son 7 gün</option><option value="LAST_30">Son 30 gün</option>
          <option value="LAST_60">Son 60 gün</option><option value="THIS_MONTH">Bu ay</option>
          <option value="PREV_MONTH">Geçen ay</option><option value="CUSTOM">Özel tarih</option>
        </select></label>
        {period === "CUSTOM" ? <div className="pc2-period-dates">
          <label>Başlangıç <input type="date" aria-label="Başlangıç tarihi" max={endDate || undefined} value={startDate} onChange={(e)=>{setStartDate(e.target.value);setPage(1);}} /></label>
          <label>Bitiş <input type="date" aria-label="Bitiş tarihi" min={startDate || undefined} value={endDate} onChange={(e)=>{setEndDate(e.target.value);setPage(1);}} /></label>
        </div> : null}
        {pool === "ARSIV" ? <label>Arşiv yılı <select value={archiveYear} onChange={(e)=>{setArchiveYear(e.target.value);setPage(1);}}>{Array.from({length:9},(_,i)=>String(new Date().getFullYear()-i)).map(year=><option key={year} value={year}>{year}</option>)}</select></label> : null}
        {period !== "ALL" ? <button type="button" onClick={()=>{setPeriod("ALL");setStartDate("");setEndDate("");setPage(1);}}>Filtreyi sıfırla</button> : null}
        <span className="pc2-period-note">Tarih filtresi yalnız bu listedeki kayıtları etkiler.</span>
      </section>
      {pool === "ARSIV" ? <p className="pc2-notice"><History size={16} /> Geçmiş üretimler arşiv amaçlıdır. İrsaliye ve fatura durumu geçmiş kayıtlara otomatik onay verilerek değiştirilmez.</p> : null}
      <section className="pc2-metrics pc2-metrics-compact" aria-label="Seçili bölümün özeti">
        <Metric label={pool === "ARSIV" ? "Geçmiş model" : pool === "TAMAMLANAN" ? "Tamamlanan model" : pool === "IRSALIYE" ? "İrsaliye bekleyen" : pool === "FATURA" ? "Fatura kontrolü" : "Aktif üretim"} value={!dataReady ? "—" : summary.modelCount || 0} helper="Bu bölümün kayıt sayısı" />
        {pool === "FATURA" ? <>
          <Metric label="Fatura takip toplamı" value={dataReady && summary.documentTotalsVerified===true ? qty(summary.totalInvoicedQty) : "—"} helper="Doğrulanmış belge satırları; iş bazında mutabakat ayrı" tone="success" />
          <Metric label="Takip bakiyesi" value={dataReady ? qty(summary.totalInvoiceRemainingQty) : "—"} helper="İrsaliye / plan; fatura üst sınırı değil" tone="warning" />
        </> : pool === "IRSALIYE" ? <>
          <Metric label="Planlanan / hedef" value={dataReady ? qty(summary.totalIncomingQty) : "—"} helper="İrsaliye gelmeden önceki hedef" />
          <Metric label="Üretilen net" value={dataReady ? qty(summary.totalCompletedNetQty) : "—"} helper="Fişlerden hesaplanan" tone="success" />
        </> : pool === "IMALATTA" ? <>
          <Metric label="Üretilen net" value={dataReady ? qty(summary.totalCompletedNetQty) : "—"} helper="Baskı ve kumaş sakatı düşülmüş" tone="success" />
          <Metric label="Üretimi açık model" value={dataReady ? qty(summary.productionOpenCount) : "—"} helper="Hedefine ulaşmamış işler" tone="warning" />
        </> : <>
          <Metric label="Brüt üretilen" value={dataReady ? qty(summary.totalCompletedGrossQty) : "—"} helper="İşlem fişlerinin toplamı" />
          <Metric label="Net sağlam adet" value={dataReady ? qty(summary.totalCompletedNetQty) : "—"} helper="Sakat / test düşülmüş" tone="success" />
        </>}
      </section>

      <section className="pc2-toolbar pc2-list-toolbar">
        <label className="pc2-search"><Search size={16} /><input value={search} onChange={(event) => { setPage(1); setSearch(event.target.value); }} placeholder="Model ID, model adı, firma veya sipariş no" aria-label="Üretim modeli ara" /></label>
        <span className="pc2-record-total">{!dataReady ? (loading ? "Yükleniyor…" : "Veri alınamadı") : `${recordTotal ?? visibleRows.length} kayıt`}</span>
        <button type="button" onClick={load} disabled={loading}><RefreshCcw size={15} /> Yenile</button>
      </section>

      <nav className="pc2-pagination" aria-label="İmalat kayıt sayfaları">
        <button type="button" disabled={loading || !dataReady || page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>← Önceki</button>
        <span>Sayfa {page} / {dataReady ? Math.max(1, Math.ceil(Number(recordTotal || 0) / PAGE_SIZE)) : "—"}</span>
        <button type="button" disabled={loading || !dataReady || page * PAGE_SIZE >= Number(recordTotal || 0)} onClick={() => setPage((value) => value + 1)}>Sonraki →</button>
      </nav>

      <section className="pc2-table-card pc2-main-list">
        <div className="pc2-table-wrap">
          <table>
            <thead><tr>
              <th>Görsel</th><th>Model / Firma</th><th>Üretim / model tarihi</th>
              {pool === "IMALATTA" ? <><th>Hedef</th><th>Üretim</th><th>Kalan</th><th>Durum</th></> : null}
              {pool === "IRSALIYE" ? <><th>Beklenen adet</th><th>Üretilen</th><th>İrsaliye</th></> : null}
              {pool === "TAMAMLANAN" ? <><th>Brüt</th><th>Net</th><th>Durum</th></> : null}
              {pool === "FATURA" ? <><th>İrsaliye adedi</th><th>Faturalanan</th><th>İrsaliye bakiyesi / net üst sınır</th><th>Durum</th></> : null}
              {pool === "ARSIV" ? <><th>Net adet</th><th>Durum</th></> : null}
              <th>İşlem</th>
            </tr></thead>
            <tbody>
              {isInitialLoad ? <tr><td colSpan={{IMALATTA:8,IRSALIYE:7,TAMAMLANAN:7,FATURA:8,ARSIV:6}[pool] || 8}>İmalat kayıtları yükleniyor…</td></tr> : null}
              {!loading && dataReady && !visibleRows.length ? <tr><td colSpan={{IMALATTA:8,IRSALIYE:7,TAMAMLANAN:7,FATURA:8,ARSIV:6}[pool] || 8}>
                <div className="pc2-empty"><Boxes size={28} /><strong>{({IMALATTA:"Aktif üretim bulunamadı.",IRSALIYE:"İrsaliye eşleşmesi bekleyen yeni iş yok.",TAMAMLANAN:"Tamamlanmış üretim bulunamadı.",FATURA:"Fatura kontrolü gereken iş yok.",ARSIV:"Bu dönemde geçmiş üretim kaydı yok."})[pool]}</strong>
                  <span>Dönemi değiştirebilir veya model aramasını temizleyebilirsiniz.</span>
                  {pool === "IMALATTA" ? <button className="primary" type="button" onClick={() => {setDirectEntryModalOpen(true);setOpenRequestToken((v)=>v+1);}}><Layers3 size={16}/> Üretim Fişi Gir</button> : null}
                </div>
              </td></tr> : null}
              {visibleRows.map((row) => <tr key={row.id} className="pc2-main-row">
                <td className="pc2-list-thumb"><ModelThumbnail row={row} onOpen={() => openDetail(row)} /></td>
                <td className="pc2-list-model"><strong>{row.modelName}</strong><small>{row.companyName || "Firma bekliyor"}</small>
                  {row.dispatchExemptCount > 0 && <small>{row.dispatchExemptCount} fiş · İrsaliye başka firmada</small>}</td>
                <td data-label="Tarih"><strong>{productionDateTime(row).date}</strong><small>{productionDateTime(row).time}</small></td>
                {pool === "IMALATTA" ? <>
                  <td data-label="Hedef">{qty(row.incomingQty)}</td><td data-label="Üretim">{qty(row.completedGrossQty)}</td><td data-label="Kalan">{qty(row.productionRemainingQty)}</td>
                  <td data-label="Durum"><span className={`pc2-status ${statusTone(row.legacyApproved ? "COMPLETED" : row.status)}`}>{row.legacyApproved ? "Tamamlandı" : statusLabel(row.status)}</span></td>
                </> : null}
                {pool === "IRSALIYE" ? <>
                  <td data-label="Beklenen">{qty(row.incomingQty)}</td><td data-label="Üretilen">{qty(row.regularGrossQty ?? row.completedGrossQty)}</td>
                  <td data-label="İrsaliye"><span className="pc2-status warning">Eşleşmedi</span></td>
                </> : null}
                {pool === "TAMAMLANAN" ? <>
                  <td data-label="Brüt">{qty(row.completedGrossQty)}</td><td data-label="Net">{qty(row.completedNetQty)}</td>
                  <td data-label="Durum"><span className="pc2-status success">{row.legacyApproved ? "Geçmiş tamamlandı" : "Tamamlandı"}</span></td>
                </> : null}
                {pool === "FATURA" ? <>
                  <td data-label="İrsaliye">{Number(row.dispatchCount || 0) > 0 ? qty(row.dispatchQty) : <span className="pc2-readonly">Plan: {qty(row.incomingQty)}</span>}</td><td data-label="Faturalanan">{row.verifiedBilledQty == null ? "—" : qty(row.verifiedBilledQty)}</td><td data-label="İrsaliye bakiyesi / net üst sınır"><strong>{row.dispatchBalanceQty == null ? "—" : qty(row.dispatchBalanceQty)}</strong><small>Net üst sınır: {row.netInvoiceCeilingQty == null ? "—" : qty(row.netInvoiceCeilingQty)}</small></td>
                  <td data-label="Durum"><span className="pc2-status warning">{{BILLED:"Faturalandı",PARTIAL:"Kısmi",AWAITING_INVOICE:"Faturalanmadı",OPEN:"Faturalanmadı",REVIEW_REQUIRED:"Mutabakat gerekli"}[row.billingState] || "Mutabakat gerekli"}</span></td>
                </> : null}
                {pool === "ARSIV" ? <>
                  <td data-label="Net">{qty(row.completedNetQty)}</td><td data-label="Durum"><span className="pc2-status success">Geçmiş tamamlandı</span></td>
                </> : null}
                <td className="pc2-list-actions"><div className="pc2-row-actions">
                  {pool === "IMALATTA" ? <button className="primary" type="button" onClick={() => focusQuick(row)}><Layers3 size={14}/> Fiş Gir</button> : null}
                  {pool === "IRSALIYE" ? <a href="/e-belge/eslestirmeler" className="pc2-action-link"><FileCheck2 size={13}/> Eşleştir</a> : null}
                  {pool === "FATURA" ? <a href="/e-belge/giden-faturalar" className="pc2-action-link"><FileText size={13}/> Faturalar</a> : null}
                  <button type="button" onClick={() => openModel360Card({modelId:row.id,tab:"general",source:"imalat"})}>Model 360°</button><button type="button" onClick={() => openDetail(row)}>Detay</button>
                </div></td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </section>

      <ProductionHistoryImportDrawer
        open={historyOpen}
        activeMainCompany={activeMainCompany}
        onClose={() => setHistoryOpen(false)}
        onImported={load}
      />

      <ProductionSmartEntryDrawer
        key={smartDraftKey} draftKey={smartDraftKey}
        open={smartOpen}
        activeMainCompany={activeMainCompany}
        onClose={() => setSmartOpen(false)}
        onSaved={load}
      />

      <DesignPickerDrawer
        open={designOpen}
        activeMainCompany={activeMainCompany}
        onClose={() => setDesignOpen(false)}
        onChoose={takeDesignToProduction}
        saving={saving}
      />

      <Drawer
        open={modelOpen}
        title="Yeni Model Aç"
        subtitle="Desende henüz olmayan veya hızlı başlanacak işi manuel üretime aç."
        onClose={() => setModelOpen(false)}
        footer={<><button type="button" onClick={() => setModelOpen(false)}>Vazgeç</button><button type="button" className="primary" onClick={saveManualModel} disabled={saving}><Save size={15} /> {saving ? "Kaydediliyor" : "Modeli Aç"}</button></>}
      >
        <div className="pc2-form-grid two">
          <label>Model adı *<input value={modelDraft.modelName} onChange={(event) => setModelDraft((current) => ({ ...current, modelName: event.target.value }))} autoFocus /></label>
          <label>Firma<select value={modelDraft.companyId} onChange={(event) => setModelDraft((current) => ({ ...current, companyId: event.target.value }))}><option value="">Firma bekliyor</option>{dictionaries.companies.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
          <label>Hedef / gelen adet<input type="number" min="0" value={modelDraft.expectedQty} onChange={(event) => setModelDraft((current) => ({ ...current, expectedQty: event.target.value }))} placeholder="İrsaliye yoksa boş bırak" /></label>
          <label>Baskı bölgeleri<input value={modelDraft.printRegions} onChange={(event) => setModelDraft((current) => ({ ...current, printRegions: event.target.value }))} placeholder="Ön, Arka, Kol" /></label>
          <label>Sipariş no<input value={modelDraft.orderNo} onChange={(event) => setModelDraft((current) => ({ ...current, orderNo: event.target.value }))} /></label>
          <label>İrsaliye no<input value={modelDraft.dispatchNo} onChange={(event) => setModelDraft((current) => ({ ...current, dispatchNo: event.target.value }))} /></label>
        </div>
      </Drawer>

      <Drawer
        open={planOpen}
        title="İmalat Planını Düzenle"
        subtitle={planDraft.modelName}
        onClose={() => setPlanOpen(false)}
        footer={<><button type="button" onClick={() => setPlanOpen(false)}>Vazgeç</button><button className="primary" type="button" disabled={saving} onClick={saveModelPlan}><Save size={15} /> {saving ? "Kaydediliyor" : "Planı Kaydet"}</button></>}
      >
        <div className="pc2-form-grid two">
          <label>Hedef üretim adedi<input type="number" min="0" value={planDraft.expectedQty} onChange={(event) => setPlanDraft((current) => ({ ...current, expectedQty: event.target.value }))} /></label>
          <label>Sipariş no<input value={planDraft.orderNo} onChange={(event) => setPlanDraft((current) => ({ ...current, orderNo: event.target.value }))} /></label>
          <label>Zemin rengi<input value={planDraft.groundColor} onChange={(event) => setPlanDraft((current) => ({ ...current, groundColor: event.target.value }))} /></label>
        </div>
        <div className="pc2-notice"><CircleAlert size={16} /> Model adı, firma ve baskı bölgeleri Desen Havuzu'ndan; belge adetleri e-Belge'den gelir. Bağlı irsaliye/faturası olan modelde sipariş numarası kilitlidir.</div>
      </Drawer>

      <Drawer
        open={entryOpen}
        title={entry.id ? "Üretim Kaydını Düzenle" : "Üretim Girişi"}
        subtitle={dictionaries.models.find((row) => row.id === entry.modelId)?.modelName || detail?.modelName || "Seçili model"}
        onClose={() => setEntryOpen(false)}
        footer={<><button type="button" onClick={() => setEntryOpen(false)}>Vazgeç</button><button className="primary" type="button" onClick={saveEntry} disabled={saving}><Save size={15} /> {saving ? "Kaydediliyor" : entry.id ? "Değişikliği Kaydet" : "Üretimi Kaydet"}</button></>}
      >
        <div className="pc2-form-grid two">
          <label>Model<input value={entryModel?.modelName || entryModel?.name || ""} readOnly /></label>
          <label>Tarih<input type="date" value={entry.date} onChange={(event) => setEntry((current) => ({ ...current, date: event.target.value }))} /></label>
          <label>Baskı bölgesi{entryPrintRegions.length ? (<select value={entry.printRegion} onChange={(event) => setEntry((current) => ({ ...current, printRegion: event.target.value }))}>{entryPrintRegions.map((region) => <option key={region} value={region}>{region}</option>)}</select>) : (<input value={entry.printRegion} onChange={(event) => setEntry((current) => ({ ...current, printRegion: event.target.value }))} />)}</label>
          <label>Üretim adedi *<input type="number" min="0" value={entry.quantity} onChange={(event) => setEntry((current) => ({ ...current, quantity: event.target.value }))} autoFocus /></label>
          <label>Makine<select value={entry.machineId} onChange={(event) => changeEntryMachine(event.target.value)}><option value="">Makine seçin</option>{dictionaries.machines.map((machine) => <option key={machineId(machine)} value={machineId(machine)}>{machine.machineNo || machine.no} - {machineName(machine)}</option>)}</select></label>
          <label>Zemin<input value={entry.ground} onChange={(event) => setEntry((current) => ({ ...current, ground: event.target.value }))} placeholder="Zemin rengi" /></label>
          <label>Vardiya<select value={entry.shift} onChange={(event) => changeShift(event.target.value)}><option>Gündüz</option><option>Gece</option></select></label>
          <label>Makinacı<input value={entry.operatorName} onChange={(event) => setEntry((current) => ({ ...current, operatorName: event.target.value }))} placeholder="Bilinmiyorsa boş bırak, sonra tamamla" /></label>
          <label>Parti / irsaliye<input value={entry.batchNo} onChange={(event) => setEntry((current) => ({ ...current, batchNo: event.target.value }))} title="Bu fişin parti etiketi; asıl irsaliye belgesi değişmez" /></label>
          <label>Baskı sakatı<input type="number" min="0" value={entry.printDefectQty} onChange={(event) => setEntry((current) => ({ ...current, printDefectQty: event.target.value }))} /></label>
          <label>Kumaş sakatı<input type="number" min="0" value={entry.fabricDefectQty} onChange={(event) => setEntry((current) => ({ ...current, fabricDefectQty: event.target.value }))} /></label>
          <label>Test<input type="number" min="0" value={entry.testQty} onChange={(event) => setEntry((current) => ({ ...current, testQty: event.target.value }))} /></label>
          <label>Net sağlam<input value={qty(Math.max(0, asNumber(entry.quantity) - asNumber(entry.printDefectQty) - asNumber(entry.fabricDefectQty) - asNumber(entry.testQty)))} disabled /></label>
        </div>
        <label className="pc2-note">Not<textarea value={entry.note} onChange={(event) => setEntry((current) => ({ ...current, note: event.target.value }))} /></label>
        {!dictionaries.machines.length ? <div className="pc2-notice warning"><Settings2 size={16} /> Makine tanımı yok. Makine ve Vardiya Ayarları ekranından makine ekleyin.</div> : null}
      </Drawer>

      <Drawer
        open={Boolean(detail)}
        title={detail?.modelName || "Model"}
        subtitle={`${detail?.companyName || "Firma bekliyor"} · ${detail?.legacyApproved ? "Geçmiş üretim tamamlandı" : statusLabel(detail?.status)}`}
        onClose={() => setDetail(null)}
        wide
        footer={<><button type="button" onClick={() => {openModel360Card({modelId:detail.id,tab:"general",source:"imalat"});setDetail(null);}}>Model 360°</button><button type="button" onClick={() => setDetail(null)}>Kapat</button>{pool === "IMALATTA" && !detail?.legacyApproved ? <><button type="button" onClick={() => openModelPlan(detail)}><Pencil size={15} /> İmalat Planı</button><button className="primary" type="button" onClick={() => { focusQuick(detail); setDetail(null); }}><Layers3 size={15} /> Üretim Gir</button></> : null}</>}
      >
        {detail ? <ModelDetail detail={detail}
          onToggleDispatch={!detail.legacyApproved && ["IMALATTA","IRSALIYE","TAMAMLANAN"].includes(pool) && dictionaries.dispatchPolicySupported && !saving ? toggleDispatch : null}
          readOnly={pool !== "IMALATTA" || Boolean(detail.legacyApproved)} onEdit={(row) => openEntry(detail, row)} onDelete={removeEntry} /> : null}
      </Drawer>
    </div>
  );
}

function ModelThumbnail({ row, onOpen }) {
  const [failed, setFailed] = useState(false);
  const url = imageSrc(row.imageUrl);
  useEffect(() => setFailed(false), [url]);
  return <button className="pc2-thumb pc2-image-frame" type="button" onClick={onOpen} aria-label={`${row.modelName} model detayını aç`}>
    <ImageIcon size={22} />
    {url && !failed ? <img src={url} alt={row.modelName} loading="lazy" onError={() => setFailed(true)} /> : null}
  </button>;
}

function Metric({ label, value, helper, tone = "" }) {
  return <article className={`pc2-metric ${tone}`}><span>{label}</span><strong>{value}</strong><small>{helper}</small></article>;
}

function ModelDetail({ detail, onToggleDispatch, readOnly = false, onEdit, onDelete }) {
  return (
    <div className="pc2-detail">
      <div className="pc2-detail-reference"><strong>Model kartı: {detail.modelName}</strong><span>Model ID: <code>{detail.id}</code></span><span>Firma: {detail.companyName || "Firma tanımlanmamış"}</span></div>
      <section className="pc2-detail-top">
        <div className="pc2-detail-image pc2-image-frame"><ImageIcon size={44} />{imageSrc(detail.imageUrl) ? <img src={imageSrc(detail.imageUrl)} alt={detail.modelName} onError={(event) => { event.currentTarget.style.display = "none"; }} /> : null}</div>
        <div className="pc2-detail-metrics">
          <Metric label="Gelen" value={detail.dispatchCount ? qty(detail.dispatchQty) : "—"} helper={detail.dispatchExemptOnly ? "İrsaliye beklenmiyor" : `${detail.dispatchCount || 0} irsaliye`} />
          <Metric label="Brüt tamamlanan" value={qty(detail.completedGrossQty)} helper={`Operasyon ${qty(detail.grossOperationQty)}`} />
          <Metric label="Net sağlam" value={qty(detail.completedNetQty)} helper={`Sakat/Test ${qty(detail.defectQty)}`} tone="success" />
          <Metric label="Faturalanan" value={detail.verifiedBilledQty == null ? "—" : qty(detail.verifiedBilledQty)} helper={`İrsaliye bakiyesi: ${detail.dispatchBalanceQty == null ? "—" : qty(detail.dispatchBalanceQty)} · Net üst sınır: ${detail.netInvoiceCeilingQty == null ? "—" : qty(detail.netInvoiceCeilingQty)}`} />
        </div>
      </section>

      <section className="pc2-panel">
        <header><div><h3><Layers3 size={17} /> Baskı bölgeleri</h3><p>Her bölge ayrı takip edilir.</p></div></header>
        <div className="pc2-region-grid">{(detail.operationRows || []).map((row) => <article key={row.region}><strong>{row.region}</strong><b>{qty(row.producedQty)} adet</b><small>Net {qty(row.netQty)} · Kalan {qty(row.remainingQty)}</small><span className={`pc2-status ${statusTone(row.status)}`}>{statusLabel(row.status)}</span></article>)}</div>
      </section>

      <section className="pc2-panel">
        <header><div><h3><History size={17} /> Üretim geçmişi</h3><p>{onToggleDispatch ? "İrsaliye takibi her fiş için ayrı seçilir." : readOnly ? "Üretim fişleri salt okunur olarak görüntülenir." : "Kayıtlı üretim fişlerini düzenle veya sil."}</p></div></header>
        <div className="pc2-table-wrap"><table><thead><tr><th>Tarih</th><th>Bölge</th><th>Brüt</th><th>Net</th><th>Makine</th><th>Vardiya</th><th>Makinacı</th><th /></tr></thead><tbody>{(detail.productionEntries || []).length ? detail.productionEntries.map((row) => <tr key={row.id}><td>{dateText(row.date)}</td><td>{row.printArea}{row.dispatchExempt && <small>İrsaliye başka firmada</small>}</td><td>{qty(row.grossQty)}</td><td>{qty(row.netQty)}</td><td>{row.machineName || row.machineId || "-"}</td><td>{row.shift || "-"}</td><td>{row.operatorName || "-"}</td><td>
          {onToggleDispatch && row.updatedAt && <button type="button" onClick={() => onToggleDispatch(row)}>
            {row.dispatchExempt ? "Normal takibe dön" : "İrsaliye başka firmada"}
          </button>}
          {readOnly ? <span className="pc2-readonly">Kayıtlı</span> : <div className="pc2-row-actions"><button type="button" onClick={() => onEdit(row)}><Pencil size={14} /> Düzenle</button><button className="danger" type="button" onClick={() => onDelete(row)}><Trash2 size={14} /> Sil</button></div>}</td></tr>) : <tr><td colSpan={8}>Henüz üretim kaydı yok.</td></tr>}</tbody></table></div>
      </section>

      <section className="pc2-detail-split">
        <MiniList title="Gelen İrsaliyeler" icon={FileText} rows={detail.dispatches || []} empty={detail.dispatchExemptOnly ? "İrsaliye başka firmada" : "Eşleşen irsaliye yok"} render={(row) => `${row.documentNo || "Belge"} · ${qty(row.quantity)} adet`} />
        <MiniList title="Kesilen Faturalar" icon={FileCheck2} rows={detail.invoices || []} empty="Eşleşen fatura yok" render={(row) => `${row.documentNo || "Belge"} · ${qty(row.quantity)} adet`} />
      </section>
    </div>
  );
}

function MiniList({ title, icon: Icon, rows, empty, render }) {
  return <section className="pc2-panel"><header><div><h3><Icon size={17} /> {title}</h3></div></header>{rows.length ? <div className="pc2-mini-list">{rows.slice(0, 8).map((row, index) => <div key={row.id || row.lineId || index}><span>{dateText(row.date)}</span><strong>{render(row)}</strong></div>)}</div> : <div className="pc2-mini-empty">{empty}</div>}</section>;
}

function DesignPickerDrawer({ open, activeMainCompany, onClose, onChoose, saving }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError("");
    getDesignModels(activeMainCompany, { sort: "updated_desc" })
      .then((payload) => { if (active) setRows(Array.isArray(payload?.rows) ? payload.rows : []); })
      .catch((requestError) => { if (active) setError(requestError?.message || "Desen Havuzu açılamadı."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [activeMainCompany, open]);

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleUpperCase("tr-TR");
    if (!needle) return rows;
    return rows.filter((row) => `${row.modelName || ""} ${row.companyName || ""}`.toLocaleUpperCase("tr-TR").includes(needle));
  }, [query, rows]);

  return (
    <Drawer open={open} title="Desenlerden Model Al" subtitle="Desen Havuzundaki gerçek modeli seç; İmalat kartı otomatik açılsın." onClose={onClose} wide>
      <div className="pc2-design-search"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Model veya firma ara" autoFocus /><span>{visible.length} desen</span></div>
      {error ? <div className="pc2-notice"><CircleAlert size={16} /> {error}</div> : null}
      {loading ? <div className="pc2-loading">Desen Havuzu yükleniyor…</div> : null}
      {!loading && !visible.length ? <div className="pc2-empty"><ImageIcon size={28} /><strong>Desen bulunamadı.</strong></div> : null}
      <div className="pc2-design-grid">{visible.map((model) => (
        <article key={model.id}>
          <div className="pc2-design-image">{model.mainImage ? <img src={assetUrl(model.mainImage.thumbnailUrl || model.mainImage.previewUrl)} alt={model.modelName} /> : <ImageIcon size={34} />}</div>
          <div className="pc2-design-copy"><strong>{model.modelName}</strong><span>{model.companyName || "Firma bekliyor"}</span><small>{(model.operations || []).map((operation) => operation.printAreaName).filter(Boolean).join(" · ") || "Ön"}</small></div>
          <button className="primary" type="button" disabled={saving} onClick={() => onChoose(model)}><CheckCircle2 size={15} /> Seç ve Üretime Aç</button>
        </article>
      ))}</div>
    </Drawer>
  );
}
