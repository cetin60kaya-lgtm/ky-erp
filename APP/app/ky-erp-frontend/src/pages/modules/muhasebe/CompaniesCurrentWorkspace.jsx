import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  CircleAlert,
  CirclePlus,
  Landmark,
  Pencil,
  Trash2,
  ShieldAlert,
  RefreshCcw,
  Search,
  X,
} from "lucide-react";
import { apiDelete, apiGet, apiPatch, apiPost } from "../../../utils/api";
import { loadModuleData, moduleLoadMessage } from "../../../utils/resilientDataLoader";
import CompanyFibeSection from "./CompanyFibeSection";
import CompanyCardDocumentPreview from "./CompanyCardDocumentPreview.jsx";
import {isPreviewDispatch} from "./companyCardDocumentPreview.js";
import {canonicalCompanySlug} from "../../../utils/companyIdentity";
import CompanySupplierLotSection from "./CompanySupplierLotSection.jsx";
import KyRecordDialog from "../../../components/shared/KyRecordDialog";
import "./companiesCurrentWorkspace.css";
import { istanbulReportDay } from "./accountingReportSafety.js";

const unwrap = (payload) => payload?.data?.data ?? payload?.data ?? payload ?? {};
const listOf = (payload) => {
  const value = unwrap(payload);
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.items)) return value.items;
  if (Array.isArray(value?.rows)) return value.rows;
  return [];
};
const objectOf = (payload) => {
  const value = unwrap(payload);
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
};
const money = (value) =>
  Number(value || 0).toLocaleString("tr-TR", {
    style: "currency",
    currency: "TRY",
    maximumFractionDigits: 2,
  });
const dateText = (value) => {
  if (!value) return "-";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? String(value).slice(0, 10)
    : parsed.toLocaleDateString("tr-TR");
};
const normalize = (value) => String(value || "").trim().toLocaleUpperCase("tr-TR");
const validEmail = (value) => !String(value || "").trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value).trim());

function roleLabel(row) {
  const value = normalize(`${row.type || ""} ${row.companyType || ""}`);
  if (/BOTH|CUSTOMER.*SUPPLIER|SUPPLIER.*CUSTOMER|HER IKISI/.test(value)) return "Müşteri ve tedarikçi";
  if (/SUPPLIER|TEDARIK|SATICI|VENDOR/.test(value)) return "Tedarikçi";
  return "Müşteri";
}

function cariLabel(row) {
  if (row.supplierDebtTracking && row.customerReceivableTracking) return "Borç + alacak takipli";
  if (row.supplierDebtTracking) return "Tedarikçi borcu takipli";
  if (row.customerReceivableTracking) return "Müşteri alacağı takipli";
  return "Peşin / cari takip yok";
}

function recordLabel(row) {
  return normalize(row.defaultRecordType).includes("GAYRI") ? "Gayri resmî" : "Resmî";
}

function movementTypeLabel(value) {
  const key = normalize(value);
  if (/TAHSIL/.test(key)) return "Tahsilat";
  if (/ODEME/.test(key)) return "Ödeme";
  if (/FATURA/.test(key)) return "Fatura";
  if (/BORC/.test(key)) return "Borç";
  if (/ALACAK/.test(key)) return "Alacak";
  return value || "Cari işlem";
}

function emptyTransaction() {
  return {
    requestId: crypto.randomUUID(),
    date: istanbulReportDay(),
    transactionType: "DEBIT",
    amount: "",
    recordType: "RESMI",
    description: "",
  };
}

function emptyCompany() {
  return {
    companyName: "",
    companyType: "SUPPLIER",
    defaultRecordType: "RESMI",
    paymentMode: "CASH",
    supplierDebtTracking: false,
    customerReceivableTracking: false,
    vatTrackingEnabled: true,
    expenseCategory: "",
    taxNo: "",
    taxOffice: "",
    phone: "",
    email: "",
    address: "",
    note: "",
  };
}

function profileDraftOf(firm = {}) {
  const companyType = normalize(firm.companyType || firm.type) === "BOTH"
    ? "BOTH"
    : /CUSTOMER|MUSTERI|MÜŞTERİ/.test(normalize(firm.companyType || firm.type))
      ? "CUSTOMER"
      : normalize(firm.companyType || firm.type) === "SUPPLIER" ? "SUPPLIER" : "UNCLASSIFIED";
  const defaultRecordType = normalize(firm.defaultRecordType).includes("GAYRI") ? "GAYRI_RESMI" : "RESMI";
  return {
    companyType,
    paymentMode: normalize(firm.paymentMode) === "CREDIT" ? "CREDIT" : "CASH",
    supplierDebtTracking: Boolean(firm.supplierDebtTracking),
    customerReceivableTracking: Boolean(firm.customerReceivableTracking),
    vatTrackingEnabled: defaultRecordType === "RESMI" && firm.vatTrackingEnabled !== false,
    expenseCategory: firm.expenseCategory || "",
    defaultRecordType,
    phone: firm.phone || "",
    email: firm.email || "",
    address: firm.address || "",
    note: firm.note || "",
  };
}

function CompanyFormFields({ value, onChange }) {
  const change = (key, next) => onChange((current) => ({ ...current, [key]: next }));
  return (
    <>
      <div className="ccw-form-grid">
        <label>Firma adı<input value={value.companyName} onChange={(event) => change("companyName", event.target.value)} placeholder="Firma adı" /></label>
        <label>Firma türü
          <select value={value.companyType} onChange={(event) => onChange((current) => ({
            ...current,
            companyType: event.target.value,
            paymentMode: event.target.value === "CUSTOMER" ? "CASH" : current.paymentMode,
            supplierDebtTracking: event.target.value === "CUSTOMER" ? false : current.supplierDebtTracking,
            customerReceivableTracking: event.target.value === "SUPPLIER" ? false : current.customerReceivableTracking,
          }))}>
            <option value="CUSTOMER">Müşteri</option>
            <option value="SUPPLIER">Tedarikçi</option>
            <option value="BOTH">Müşteri ve tedarikçi</option>
          </select>
        </label>
        <label>Varsayılan kayıt
          <select value={value.defaultRecordType} onChange={(event) => onChange((current) => ({ ...current, defaultRecordType: event.target.value, vatTrackingEnabled: event.target.value === "RESMI" ? current.vatTrackingEnabled : false }))}>
            <option value="RESMI">Resmî</option>
            <option value="GAYRI_RESMI">Gayri resmî</option>
          </select>
        </label>
        <label>Alış / ödeme düzeni
          <select value={value.paymentMode} disabled={value.companyType === "CUSTOMER"} onChange={(event) => onChange((current) => ({ ...current, paymentMode: event.target.value, supplierDebtTracking: event.target.value === "CREDIT" ? current.supplierDebtTracking : false }))}>
            <option value="CASH">Peşin — cari borç yok</option>
            <option value="CREDIT">Vadeli / cari</option>
          </select>
        </label>
        <label>Vergi no<input value={value.taxNo} onChange={(event) => change("taxNo", event.target.value)} /></label>
        <label>Vergi dairesi<input value={value.taxOffice} onChange={(event) => change("taxOffice", event.target.value)} /></label>
        <label>Telefon<input value={value.phone} onChange={(event) => change("phone", event.target.value)} /></label>
        <label>E-posta<input type="email" value={value.email} onChange={(event) => change("email", event.target.value)} /></label>
        <label>Gider kategorisi<input value={value.expenseCategory} onChange={(event) => change("expenseCategory", event.target.value)} placeholder="Kimyasal, enerji, gıda..." /></label>
        <label>Adres<input value={value.address} onChange={(event) => change("address", event.target.value)} /></label>
        <label className="wide">Not<input value={value.note} onChange={(event) => change("note", event.target.value)} /></label>
      </div>
      <div className="ccw-check-row">
        {value.companyType !== "CUSTOMER" ? (
          <label><input type="checkbox" checked={value.supplierDebtTracking && value.paymentMode === "CREDIT"} disabled={value.paymentMode !== "CREDIT"} onChange={(event) => change("supplierDebtTracking", event.target.checked)} /> Tedarikçi borcunu caride takip et</label>
        ) : null}
        {value.companyType !== "SUPPLIER" ? (
          <label><input type="checkbox" checked={value.customerReceivableTracking} onChange={(event) => change("customerReceivableTracking", event.target.checked)} /> Müşteri alacağını caride takip et</label>
        ) : null}
        <label><input type="checkbox" checked={value.vatTrackingEnabled && value.defaultRecordType === "RESMI"} disabled={value.defaultRecordType !== "RESMI"} onChange={(event) => change("vatTrackingEnabled", event.target.checked)} /> Resmî belgede KDV takibi</label>
      </div>
    </>
  );
}

export default function CompaniesCurrentWorkspace({ activeMainCompany, refreshKey = 0, reloadAll, goTab, openModule }) {
  const [firms, setFirms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("ALL");
  const [balanceFilter, setBalanceFilter] = useState("ALL");
  const [recordFilter, setRecordFilter] = useState("ALL");
  const [balanceSort, setBalanceSort] = useState("NAME");
  const [activityFilter, setActivityFilter] = useState("ALL");
  const [selected, setSelected] = useState(null);
  const [movementFilter, setMovementFilter] = useState("ALL");
  const [movements, setMovements] = useState([]);
  const [companyDocuments, setCompanyDocuments] = useState([]);
  const [documentPreview, setDocumentPreview] = useState(null);
  const previewTrigger = useRef(null);
  const previewTenant = canonicalCompanySlug(activeMainCompany);
  const [companyDocumentsError, setCompanyDocumentsError] = useState("");
  const [companyDocumentsTotal, setCompanyDocumentsTotal] = useState(0);
  const [detailLoading, setDetailLoading] = useState(false);
  const [transactionOpen, setTransactionOpen] = useState(false);
  const [transaction, setTransaction] = useState(emptyTransaction);
  const [editOpen, setEditOpen] = useState(false);
  const [profileDraft, setProfileDraft] = useState(profileDraftOf());
  const [aliases, setAliases] = useState([]);
  const [aliasInput, setAliasInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [companyFormOpen, setCompanyFormOpen] = useState(false);
  const [companyForm, setCompanyForm] = useState(emptyCompany);
  const [companySaving, setCompanySaving] = useState(false);
  const [statusSaving, setStatusSaving] = useState(false);
  const [balanceAudit, setBalanceAudit] = useState({ open: false, loading: false, rows: [], totals: null, error: "" });
  const [unmatchedInvoices, setUnmatchedInvoices] = useState(null);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState("");
  const [mergePreview, setMergePreview] = useState(null);
  const [mergePhrase, setMergePhrase] = useState("");
  const [mergeBusy, setMergeBusy] = useState(false);
  const [mergeError, setMergeError] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePreview, setDeletePreview] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteConfirmName, setDeleteConfirmName] = useState("");
  const [deleteConfirmId, setDeleteConfirmId] = useState("");
  const [deletePhrase, setDeletePhrase] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const detailRequest = useRef(0);
  const listRequest = useRef(0);
  const transactionPending = useRef(false);

  useEffect(() => () => {
    detailRequest.current += 1;
    listRequest.current += 1;
  }, []);

  const params = useMemo(
    () => ({
      mainCompanySlug: activeMainCompany?.slug,
      mainCompanyId: activeMainCompany?.id,
    }),
    [activeMainCompany?.id, activeMainCompany?.slug],
  );

  const loadFirms = useCallback(async () => {
    const request = ++listRequest.current;
    setLoading(true);
    setError("");
    try {
      const result = await loadModuleData({
        scope: `muhasebe:${params.mainCompanySlug || params.mainCompanyId || "main"}:firmalar:${query}`,
        sources: {
          firms: {
            critical: true,
            load: () => apiGet("/muhasebe/firmalar", { ...params, search: query, limit: 10000, _ts: Date.now() }),
          },
          profiles: {
            fallback: [],
            load: () => apiGet("/muhasebe/firma-profilleri", { ...params, _ts: Date.now() }),
          },
        },
      });
      if (request !== listRequest.current) return [];
      const profiles = new Map(listOf(result.data.profiles).map((item) => [String(item.id), item]));
      const rows = result.states.firms.status === "error"
        ? []
        : listOf(result.data.firms).map((firm) => ({ ...firm, ...(profiles.get(String(firm.id)) || {}) }));
      setFirms(rows);
      const invoiceMeta = result.data.firms?.invoiceSummary ||
        result.data.firms?.data?.invoiceSummary ||
        result.data.firms?.data?.data?.invoiceSummary;
      setUnmatchedInvoices(invoiceMeta?.available ? invoiceMeta.unmatched : null);
      setError(moduleLoadMessage(
        result,
        "Firma ve cari ana listesi alınamadı; ekrandaki son başarılı veri korunuyor.",
        "Firma profilleri geçici olarak yenilenemedi; firma ve cari listesi kullanılabilir.",
      ));
      return rows;
    } catch (requestError) {
      if (request !== listRequest.current) return [];
      setFirms([]);
      setUnmatchedInvoices(null);
      setError(requestError?.message || "Firma ve cari listesi alınamadı.");
      return [];
    } finally {
      if (request === listRequest.current) setLoading(false);
    }
  }, [params, query]);

  useEffect(() => {
    const timer = window.setTimeout(loadFirms, 160);
    return () => window.clearTimeout(timer);
  }, [loadFirms, refreshKey]);

  const visibleFirms = useMemo(() => {
    const rows = firms.filter((firm) => {
      const firmRole = roleLabel(firm);
      if (activityFilter === "ACTIVE" && firm.isActive === false) return false;
      if (activityFilter === "PASSIVE" && firm.isActive !== false) return false;
      const balance = Number(firm.currentBalance || 0);
      const record = normalize(firm.defaultRecordType);
      if (role === "CUSTOMER" && !/Müşteri/.test(firmRole)) return false;
      if (role === "SUPPLIER" && !/tedarikçi/i.test(firmRole)) return false;
      if (role === "CHEMICAL" && !firm.isChemicalSupplier) return false;
      if (balanceFilter === "RECEIVABLE" && balance <= 0) return false;
      if (balanceFilter === "PAYABLE" && balance >= 0) return false;
      if (balanceFilter === "NONZERO" && balance === 0) return false;
      if (balanceFilter === "ZERO" && balance !== 0) return false;
      if (recordFilter === "OFFICIAL" && record.includes("GAYRI")) return false;
      if (recordFilter === "UNOFFICIAL" && !record.includes("GAYRI")) return false;
      return true;
    });
    return [...rows].sort((a, b) => {
      const av = Number(a.currentBalance || 0);
      const bv = Number(b.currentBalance || 0);
      if (balanceSort === "BALANCE_DESC") return bv - av;
      if (balanceSort === "BALANCE_ASC") return av - bv;
      if (balanceSort === "LAST_MOVEMENT_DESC" || balanceSort === "LAST_MOVEMENT_ASC") {
        const at = Math.max(Date.parse(a.lastMovementAt || "") || 0, Date.parse(a.lastDocumentAt || "") || 0);
        const bt = Math.max(Date.parse(b.lastMovementAt || "") || 0, Date.parse(b.lastDocumentAt || "") || 0);
        if (at !== bt) return balanceSort === "LAST_MOVEMENT_ASC" ? at - bt : bt - at;
      }
      const nameOrder = String(a.firmaAdi || a.companyName || a.name || "").localeCompare(String(b.firmaAdi || b.companyName || b.name || ""), "tr");
      return balanceSort === "NAME_DESC" ? -nameOrder : nameOrder;
    });
  }, [activityFilter, balanceFilter, balanceSort, firms, recordFilter, role]);

  const totals = useMemo(() => {
    const receivable = visibleFirms.filter((firm) => Number(firm.currentBalance || 0) > 0).reduce((sum, firm) => sum + Number(firm.currentBalance || 0), 0);
    const payable = visibleFirms.filter((firm) => Number(firm.currentBalance || 0) < 0).reduce((sum, firm) => sum + Math.abs(Number(firm.currentBalance || 0)), 0);
    const incomingInvoices = visibleFirms.reduce((sum, firm) => sum + Number(firm.invoiceTotals?.incomingInvoiceTotal || 0), 0);
    const outgoingInvoices = visibleFirms.reduce((sum, firm) => sum + Number(firm.invoiceTotals?.outgoingInvoiceTotal || 0), 0);
    const unpostedInvoices = visibleFirms.reduce((sum, firm) => sum + Number(firm.invoiceTotals?.unpostedInvoiceCount || 0), 0);
    const foreignCurrencyInvoices = visibleFirms.reduce((sum, firm) => sum + Number(firm.invoiceTotals?.foreignCurrencyInvoiceCount || 0), 0);
    return { receivable, payable, balance: receivable - payable,
      incomingInvoices, outgoingInvoices, unpostedInvoices, foreignCurrencyInvoices };
  }, [visibleFirms]);

  const inspectBalances = useCallback(async () => {
    setBalanceAudit((current) => ({ ...current, open: true, loading: true, error: "" }));
    try {
      const response = await apiGet("/muhasebe/cari-bakiye-denetimi", { ...params, _ts: Date.now() });
      const data = objectOf(response);
      setBalanceAudit({
        open: true, loading: false,
        rows: Array.isArray(data.rows) ? data.rows : [],
        totals: data.totals || null,
        error: "",
      });
    } catch (requestError) {
      setBalanceAudit((current) => ({
        ...current, open: true, loading: false,
        error: requestError?.message || "Cari bakiye denetimi yüklenemedi.",
      }));
    }
  }, [params]);

  const loadMovements = useCallback(async (firm) => {
    if (!firm?.id) return;
    const request = ++detailRequest.current;
    setSelected(firm);
    setMovementFilter("ALL");
    setDetailLoading(true);
    setMovements([]);
    setCompanyDocuments([]);
    setCompanyDocumentsTotal(0);
    setCompanyDocumentsError("");
    setAliases([]);
    setNotice("");
    setTransactionOpen(false);
    try {
      const result = await loadModuleData({
        scope: `muhasebe:${params.mainCompanySlug || params.mainCompanyId || "main"}:firma:${firm.id}`,
        sources: {
          movements: {
            critical: true,
            load: () => apiGet("/muhasebe/cari-hareketler", { ...params, companyId: firm.id, limit: 500, _ts: Date.now() }),
          },
          profile: {
            fallback: {},
            load: () => apiGet(`/muhasebe/firma-profilleri/${firm.id}`, { ...params, _ts: Date.now() }),
          },
          documents: {
            fallback: { items: [], total: 0 },
            load: () => apiGet(`/muhasebe/firmalar/${encodeURIComponent(firm.id)}/belgeler`, { ...params, page: 1, pageSize: 100, _ts: Date.now() }),
          },
        },
      });
      if (request !== detailRequest.current) return;
      const profile = objectOf(result.data.profile);
      const merged = { ...firm, ...profile };
      setSelected(merged);
      setProfileDraft(profileDraftOf(merged));
      setAliases(Array.isArray(profile.aliases) ? profile.aliases : []);
      if (result.states.movements.status !== "error") setMovements(listOf(result.data.movements));
      const docs = objectOf(result.data.documents);
      if (result.states.documents?.status === "error") setCompanyDocumentsError("Fatura ve irsaliye bağlantıları okunamadı. Cari hareketler ayrı tutuluyor.");
      else { setCompanyDocuments(Array.isArray(docs.items) ? docs.items : []); setCompanyDocumentsTotal(Number(docs.total || 0)); }
      setNotice(moduleLoadMessage(
        result,
        "Cari hareketler alınamadı; varsa son başarılı detay korunuyor.",
        "Firma profilinin bazı yardımcı bilgileri yenilenemedi; cari hareketler kullanılabilir.",
      ));
    } catch (requestError) {
      if (request !== detailRequest.current) return;
      setProfileDraft(profileDraftOf(firm));
      setNotice(requestError?.message || "Firma detayları alınamadı.");
    } finally {
      if (request === detailRequest.current) setDetailLoading(false);
    }
  }, [params]);

  useEffect(() => {
    if (!visibleFirms.length || detailLoading) return;
    const stillVisible = selected && visibleFirms.some((firm) => String(firm.id) === String(selected.id));
    if (!stillVisible) loadMovements(visibleFirms[0]);
  }, [detailLoading, loadMovements, selected, visibleFirms]);

  const changeActiveStatus = async () => {
    if (!selected?.id || statusSaving) return;
    const isActive = selected.isActive !== false;
    const companyName = selected.firmaAdi || selected.companyName || selected.name || selected.id;
    if (!window.confirm(companyName + " firmasını " + (isActive ? "PASİF" : "AKTİF") + " duruma geçirmek istiyor musunuz? Mevcut mali kayıtlar silinmeyecek.")) return;
    setStatusSaving(true);
    setNotice("");
    try {
      const payload = objectOf(await apiPatch("/muhasebe/firmalar/" + encodeURIComponent(selected.id) + "/status", { ...params, isActive: !isActive }));
      const updated = { ...selected, ...payload, isActive: !isActive };
      setSelected(updated);
      setFirms((rows) => rows.map((row) => row.id === selected.id ? { ...row, isActive: !isActive } : row));
      setNotice("Firma " + (!isActive ? "aktif" : "pasif") + " duruma alındı. Cari ve fatura geçmişi korunuyor.");
      await loadFirms();
      reloadAll?.();
    } catch (cause) {
      setNotice(cause?.message || "Firma durumu değiştirilemedi.");
    } finally { setStatusSaving(false); }
  };


  const inspectMerge = async () => {
    if (!selected?.id || !mergeTargetId || mergeBusy || mergeTargetId === String(selected.id)) return;
    setMergePreview(null);
    setMergeError("");
    setMergePhrase("");
    setMergeBusy(true);
    try {
      const report = objectOf(await apiGet("/muhasebe/firmalar/" + encodeURIComponent(selected.id) + "/merge-preview", {
        ...params, targetId: mergeTargetId, _ts: Date.now(),
      }));
      setMergePreview(report);
    } catch (cause) {
      setMergeError(cause?.message || "Birleştirme etki raporu alınamadı; işlem kapalı.");
    } finally { setMergeBusy(false); }
  };

  const applyMerge = async () => {
    if (!selected?.id || !mergePreview?.canMerge || mergeBusy || mergePhrase !== "BIRLESTIR") return;
    const sourceId = String(selected.id);
    const targetId = String(mergePreview.target.companyId);
    if (!window.confirm("YÖNETİCİ SON ONAYI: " + mergePreview.source.companyName +
      " (" + sourceId + ") boş firma kartı, " + mergePreview.target.companyName +
      " (" + targetId + ") ID'sine birleştirilecek. Korunan mali kayıtlar değişmeyecek. Devam edilsin mi?")) return;
    setMergeBusy(true); setMergeError("");
    try {
      await apiPost("/muhasebe/firmalar/" + encodeURIComponent(sourceId) + "/merge", {
        ...params, targetId, confirmSourceId: sourceId, confirmTargetId: targetId,
        expectedSourceUpdatedAt: mergePreview.source.updatedAt,
        expectedTargetUpdatedAt: mergePreview.target.updatedAt,
        confirmPhrase: "BIRLESTIR",
      });
      setMergeOpen(false); setMergePreview(null); setMergePhrase(""); setMergeTargetId("");
      setSelected(null); setMovements([]);
      const latest = await loadFirms();
      const target = latest.find((row) => String(row.id) === targetId);
      if (target) setSelected(target);
      setNotice("Boş mükerrer firma kartı, seçilen ana firma ID'sine güvenli birleştirildi. Mali kayıtlar korunuyor.");
      window.dispatchEvent(new Event("kyerp:accounting-refresh"));
      reloadAll?.();
    } catch (cause) {
      setMergeError(cause?.message || "Birleştirme işlemi reddedildi. Firma kayıtları korunuyor.");
    } finally { setMergeBusy(false); }
  };

  const inspectHardDelete = async () => {
    if (!selected?.id || deleteBusy) return;
    setDeleteOpen(true);
    setDeletePreview(null);
    setDeleteConfirmName("");
    setDeleteConfirmId("");
    setDeletePhrase("");
    setDeleteError("");
    setDeleteBusy(true);
    try {
      const payload = objectOf(await apiGet("/muhasebe/firmalar/" + encodeURIComponent(selected.id) + "/hard-delete-preview", { ...params, _ts: Date.now() }));
      setDeletePreview(payload);
    } catch (cause) {
      setDeleteError(cause?.message || "Silme etki analizi yapılamadı. Yönetici yetkisini kontrol edin.");
    } finally { setDeleteBusy(false); }
  };

  const hardDelete = async () => {
    if (!selected?.id || deleteBusy || !deletePreview?.canHardDelete) return;
    const name = selected.firmaAdi || selected.companyName || selected.name || "";
    if (deleteConfirmName !== name || deleteConfirmId !== String(selected.id) || deletePhrase !== "KALICI SIL") {
      setDeleteError("Firma adı, tam ID ve KALICI SIL ifadesi eksiksiz yazılmalıdır.");
      return;
    }
    if (!window.confirm("SON YÖNETİCİ ONAYI: Bağlantısız " + name + " firma kartı ve alias kayıtları KALICI olarak silinecek. Bu işlem geri alınamaz. Devam edilsin mi?")) return;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await apiPost("/muhasebe/firmalar/" + encodeURIComponent(selected.id) + "/hard-delete", {
        ...params,
        confirmCompanyId: String(selected.id),
        confirmName: name,
        confirmPhrase: "KALICI SIL",
        expectedUpdatedAt: deletePreview.updatedAt,
      });
      setDeleteOpen(false);
      setDeletePreview(null);
      setSelected(null);
      setMovements([]);
      setNotice("");
      await loadFirms();
      reloadAll?.();
    } catch (cause) {
      setDeleteError(cause?.message || "Kalıcı silme engellendi. Kayıtların bağlantılarını tekrar kontrol edin.");
    } finally { setDeleteBusy(false); }
  };

  const createCompany = async () => {
    if (!companyForm.companyName.trim()) return setError("Firma adı zorunludur.");
    if (!validEmail(companyForm.email)) return setError("Geçerli bir firma e-posta adresi girin.");
    setCompanySaving(true);
    setError("");
    try {
      const createdPayload = await apiPost("/muhasebe/firmalar", {
        ...params,
        ...companyForm,
        supplierDebtTracking: companyForm.companyType !== "CUSTOMER" && companyForm.paymentMode === "CREDIT" && companyForm.supplierDebtTracking,
        customerReceivableTracking: companyForm.companyType !== "SUPPLIER" && companyForm.customerReceivableTracking,
        vatTrackingEnabled: companyForm.defaultRecordType === "RESMI" && companyForm.vatTrackingEnabled,
      });
      const created = objectOf(createdPayload);
      setCompanyForm(emptyCompany());
      setCompanyFormOpen(false);
      const rows = await loadFirms();
      const next = rows.find((row) => String(row.id) === String(created?.id));
      if (next) await loadMovements(next);
      reloadAll?.();
    } catch (requestError) {
      setError(requestError?.message || "Firma kartı oluşturulamadı.");
    } finally {
      setCompanySaving(false);
    }
  };

  const saveProfile = async () => {
    if (!selected?.id || profileSaving) return;
    if (selected.canEdit !== true || !selected.updatedAt) return setNotice("Firma düzenleme yetkisi veya güncel sürüm doğrulanamadı.");
    if (!["CUSTOMER","SUPPLIER","BOTH"].includes(profileDraft.companyType)) return setNotice("Firma rolü açıkça seçilmelidir.");
    if (!validEmail(profileDraft.email)) return setNotice("Geçerli bir firma e-posta adresi girin.");
    setProfileSaving(true);
    setNotice("");
    try {
      const payload = await apiPatch(`/muhasebe/firma-profilleri/${selected.id}`, {
        ...params,
        ...profileDraft,
        expectedUpdatedAt: selected.updatedAt,
        supplierDebtTracking: profileDraft.companyType !== "CUSTOMER" && profileDraft.paymentMode === "CREDIT" && profileDraft.supplierDebtTracking,
        customerReceivableTracking: profileDraft.companyType !== "SUPPLIER" && profileDraft.customerReceivableTracking,
        vatTrackingEnabled: profileDraft.defaultRecordType === "RESMI" && profileDraft.vatTrackingEnabled,
      });
      const profile = objectOf(payload);
      setSelected((current) => ({ ...current, ...profile }));
      setProfileDraft(profileDraftOf(profile));
      window.dispatchEvent(new CustomEvent("kyerp:accounting-refresh", {detail:{source:"firma-profili"}}));
      setNotice("Firma kartı, iletişim ve muhasebe tanımı kaydedildi.");
      await loadFirms();
      reloadAll?.();
    } catch (requestError) {
      setNotice(requestError?.message || "Firma tanımı kaydedilemedi.");
    } finally {
      setProfileSaving(false);
    }
  };

  const addAlias = async () => {
    const rawName = aliasInput.trim();
    if (!selected?.id || !rawName) return;
    setProfileSaving(true);
    setNotice("");
    try {
      const payload = await apiPost(`/muhasebe/firma-profilleri/${selected.id}/aliases`, { ...params, rawName });
      const data = objectOf(payload);
      setAliases(Array.isArray(data.aliases) ? data.aliases : []);
      setAliasInput("");
      setNotice(data.matchedDocuments ? `${data.matchedDocuments} bekleyen belge bu alias ile firmaya eşleştirildi.` : "Firma aliası kaydedildi.");
      await loadFirms();
    } catch (requestError) {
      setNotice(requestError?.message || "Firma aliası kaydedilemedi.");
    } finally {
      setProfileSaving(false);
    }
  };

  const removeAlias = async (aliasId) => {
    if (!selected?.id || !aliasId) return;
    setProfileSaving(true);
    try {
      const payload = await apiDelete(`/muhasebe/firma-profilleri/${selected.id}/aliases/${aliasId}`, params);
      setAliases(listOf(payload));
      setNotice("Alias kaldırıldı.");
      await loadFirms();
    } catch (requestError) {
      setNotice(requestError?.message || "Alias kaldırılamadı.");
    } finally {
      setProfileSaving(false);
    }
  };

  const saveTransaction = async () => {
    if (transactionPending.current) return;
    if (!selected?.id || Number(transaction.amount || 0) <= 0) return setNotice("Sıfırdan büyük işlem tutarı zorunludur.");
    if (!selected.supplierDebtTracking && !selected.customerReceivableTracking) return setNotice("Bu firma peşin/cari takipsiz tanımlı. Cari hareket oluşturulmaz.");
    transactionPending.current = true;
    setSaving(true);
    setNotice("");
    try {
      await apiPost("/muhasebe/cari-hareketler", {
        ...params,
        companyId: selected.id,
        requestId: transaction.requestId,
        date: transaction.date,
        transactionType: transaction.transactionType,
        amount: Number(transaction.amount || 0),
        recordType: transaction.recordType,
        description: transaction.description,
      });
      setTransaction(emptyTransaction());
      setTransactionOpen(false);
      setNotice("Cari işlem kaydedildi ve firma bakiyesi güncellendi.");
      await Promise.all([loadFirms(), loadMovements(selected)]);
      reloadAll?.();
    } catch (requestError) {
      setNotice(requestError?.message || "Cari işlem kaydedilemedi.");
    } finally {
      transactionPending.current = false;
      setSaving(false);
    }
  };

  const openFinance = (companyId = "") => {
    const queryString = new URLSearchParams({ financeView: "daily", ...(companyId ? { companyId } : {}) }).toString();
    goTab?.("finans-islemleri", queryString);
  };

  const openReminders = () => {
    const queryString = new URLSearchParams({ financeView: "obligations", companyId: String(selected?.id || ""), companyName: String(selected?.firmaAdi || selected?.companyName || selected?.name || "") }).toString();
    goTab?.("finans-islemleri", queryString);
  };

  const canUseCari = Boolean(selected?.supplierDebtTracking || selected?.customerReceivableTracking);
  const filteredMovements = useMemo(() => {
    if (movementFilter === "ALL") return movements;
    return movements.filter((movement) => normalize(movement.movement_type || movement.type) === movementFilter);
  }, [movementFilter, movements]);

  return (
    <section className="ccw-root">
      <header className="ccw-toolbar">
        <label className="ccw-search"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Firma adı veya vergi no ara" /></label>
        <select value={activityFilter} onChange={(event) => setActivityFilter(event.target.value)} aria-label="Firma durumu"><option value="ALL">Aktif + Pasif</option><option value="ACTIVE">Aktif firmalar</option><option value="PASSIVE">Pasif firmalar</option></select>
        <select value={role} onChange={(event) => setRole(event.target.value)} aria-label="Firma türü"><option value="ALL">Tüm firmalar</option><option value="CUSTOMER">Müşteriler</option><option value="SUPPLIER">Tedarikçiler</option><option value="CHEMICAL">Boya / kimyasal</option></select>
        <select value={balanceFilter} onChange={(event) => setBalanceFilter(event.target.value)} aria-label="Bakiye"><option value="ALL">Tüm bakiyeler</option><option value="RECEIVABLE">Alacak bakiyesi</option><option value="PAYABLE">Borç bakiyesi</option><option value="NONZERO">Bakiyesi olanlar</option><option value="ZERO">Sıfır bakiye</option></select>
        <select value={recordFilter} onChange={(event) => setRecordFilter(event.target.value)} aria-label="Kayıt türü"><option value="ALL">Resmî + Gayri resmî</option><option value="OFFICIAL">Yalnız resmî</option><option value="UNOFFICIAL">Yalnız gayri resmî</option></select>
        <select value={balanceSort} onChange={(event) => setBalanceSort(event.target.value)} aria-label="Sıralama"><option value="NAME">Firma: A → Z</option><option value="NAME_DESC">Firma: Z → A</option><option value="BALANCE_DESC">Bakiye: yüksekten düşüğe</option><option value="BALANCE_ASC">Bakiye: düşükten yükseğe</option><option value="LAST_MOVEMENT_DESC">Son işlem: yeniden eskiye</option><option value="LAST_MOVEMENT_ASC">Son işlem: eskiden yeniye</option></select>
        <button type="button" className="primary" onClick={() => setCompanyFormOpen(true)}><CirclePlus size={16} /> Yeni Firma</button>
        <button type="button" onClick={() => openFinance()}><Landmark size={16} /> Finans</button>
        <button type="button" onClick={() => balanceAudit.open ? setBalanceAudit((current) => ({ ...current, open: false })) : void inspectBalances()} disabled={balanceAudit.loading}><Search size={16} /> {balanceAudit.open ? "Bakiye Denetimini Kapat" : "Bakiye Kaynağını İncele"}</button>
        <button type="button" onClick={loadFirms}><RefreshCcw size={16} /> Yenile</button>
      </header>

      <section className="ccw-summary" aria-label="Cari özet">
        <div><span>Firma</span><strong>{visibleFirms.length}</strong></div>
        <div><span>Cari alacak (işlenmiş)</span><strong>{money(totals.receivable)}</strong></div>
        <div><span>Cari borç (işlenmiş)</span><strong>{money(totals.payable)}</strong></div>
        <div className={totals.balance >= 0 ? "success" : "negative"}><span>Net cari bakiye</span><strong>{money(totals.balance)}</strong></div>
        <div><span>Gelen fatura toplamı (brüt, TL)</span><strong>{money(totals.incomingInvoices)}</strong></div>
        <div><span>Giden fatura toplamı (brüt, TL)</span><strong>{money(totals.outgoingInvoices)}</strong></div>
        <div><span>Henüz muhasebeleşmeyen fatura</span><strong>{totals.unpostedInvoices} belge</strong></div>
      </section>

      {unmatchedInvoices && Number(unmatchedInvoices.incomingInvoiceCount || 0) + Number(unmatchedInvoices.outgoingInvoiceCount || 0) > 0 ? (
        <div className="ccw-notice" role="status">
          <CircleAlert size={16} /> Firma kimliği tekil doğrulanamayan {Number(unmatchedInvoices.incomingInvoiceCount || 0) + Number(unmatchedInvoices.outgoingInvoiceCount || 0)} fatura bu firma toplamlarına dağıtılmadı.
          Eşleştirmeler bölümünde kontrol edilmeli.
        </div>
      ) : null}
      <p className="ccw-invoice-note">Fatura tutarları bilgi amaçlıdır; cari borç/alacak değildir. Yalnız firma kimliği veya tekil vergi numarasıyla eşleşen faturalar gösterilir. {totals.foreignCurrencyInvoices ? `${totals.foreignCurrencyInvoices} yabancı para faturası TL toplamına eklenmedi.` : ""} {firms.some((firm) => firm.invoiceSummaryAvailable === false) ? "Fatura özeti alınamadı; sıfır tutarlar gerçek fatura yokluğu anlamına gelmez." : ""}</p>

      {balanceAudit.open ? <section className="ccw-audit-result" aria-label="Salt okunur cari bakiye denetimi">
        {balanceAudit.loading ? <p>Gerçek cari bakiyeler karşılaştırılıyor…</p> : null}
        {balanceAudit.error ? <div className="ccw-error" role="alert">{balanceAudit.error}</div> : null}
        {!balanceAudit.loading && !balanceAudit.error ? <>
          <p><strong>{balanceAudit.totals?.companyCount ?? balanceAudit.rows.length} firma</strong> · {balanceAudit.totals?.discrepancyCount ?? 0} bakiye farkı · {balanceAudit.totals?.movementEncodingDiscrepancyCount ?? 0} hareket kodlama farkı. Kayıtlar değiştirilmedi.</p>
          <div className="ccw-table-wrap">
            <table className="ccw-audit-table">
              <thead><tr><th>Firma</th><th>Açılış</th><th>Hareket neti</th><th>Hareket sayısı</th><th>Kaydedilen</th><th>Hesaplanan</th><th>Fark</th><th>Durum</th></tr></thead>
              <tbody>{[...balanceAudit.rows].sort((a, b) => Math.abs(Number(b.storedBalance || 0)) - Math.abs(Number(a.storedBalance || 0))).map((row) => (
                <tr key={row.companyId}>
                  <td>{row.companyName}</td><td>{money(row.openingBalance)}</td><td>{money(row.movementNet)}</td>
                  <td>{row.movementCount}</td><td><strong>{money(row.storedBalance)}</strong></td>
                  <td>{money(row.expectedBalance)}</td><td>{money(row.discrepancy)}</td>
                  <td>{row.hasDiscrepancy ? "Fark var — kontrol" : row.movementEncodingDiscrepancy ? "Hareket türü kontrol" : "Uyumlu"}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <small>Açılış + net hareket toplamı gösterilir. Bekleyen faturalar bu hesapta otomatik cari hareket sayılmaz. Şüpheli farkları kaynağını görmeden sıfırlamayın.</small>
        </> : null}
      </section> : null}

      {error ? <div className="ccw-error"><CircleAlert size={18} /> {error}</div> : null}

      <div className="ccw-master-detail">
        <section className="ccw-table-card" aria-label="Firma listesi">
          <div className="ccw-card-title"><Building2 size={17} /><strong>Firma / Cari</strong><span>{visibleFirms.length} kayıt</span></div>
          {loading ? <div className="ccw-empty">Firmalar yükleniyor…</div> : visibleFirms.length ? (
            <div className="ccw-table-wrap">
              <table>
                <thead><tr>
                  <th><button type="button" className="ccw-sort-button" aria-label="Firmaları ada göre sırala"  onClick={() => setBalanceSort((value) => value === "NAME" ? "NAME_DESC" : "NAME")}>Firma {balanceSort === "NAME" ? "↑" : balanceSort === "NAME_DESC" ? "↓" : "↕"}</button></th>
                  <th><button type="button" className="ccw-sort-button" aria-label="Cari bakiyeyi artan veya azalan sırala" onClick={() => setBalanceSort((v) => v === "BALANCE_DESC" ? "BALANCE_ASC" : "BALANCE_DESC")}>Cari Bakiye {balanceSort === "BALANCE_ASC" ? "↑" : balanceSort === "BALANCE_DESC" ? "↓" : "↕"}</button></th>
                  <th><button type="button" className="ccw-sort-button" aria-label="Son işlem tarihine göre artan veya azalan sırala" onClick={() => setBalanceSort((v) => v === "LAST_MOVEMENT_DESC" ? "LAST_MOVEMENT_ASC" : "LAST_MOVEMENT_DESC")}>Son İşlem {balanceSort === "LAST_MOVEMENT_ASC" ? "↑" : balanceSort === "LAST_MOVEMENT_DESC" ? "↓" : "↕"}</button></th>
                </tr></thead>
                <tbody>{visibleFirms.map((firm) => (
                  <tr key={firm.id} className={String(selected?.id) === String(firm.id) ? "selected" : ""} onClick={() => { if (!saving) loadMovements(firm); }} onKeyDown={(event) => { if (!saving && ["Enter", " "].includes(event.key)) { event.preventDefault(); loadMovements(firm); } }} tabIndex={0} aria-selected={String(selected?.id) === String(firm.id)}>
                    <td><strong>{firm.firmaAdi || firm.companyName || firm.name || "-"}</strong><small>{firm.isActive === false ? "PASİF · " : "AKTİF · "}{roleLabel(firm)} · {recordLabel(firm)}{firm.isChemicalSupplier ? " · Boya/kimyasal" : ""}</small></td>
                    <td><strong className={Number(firm.currentBalance || 0) >= 0 ? "positive" : "negative"}>{money(firm.currentBalance)}</strong>
                       <small>Cari · {firm.invoiceSummaryAvailable === false ? "Fatura özeti yüklenemedi" : `Gelen fatura: ${money(firm.invoiceTotals?.incomingInvoiceTotal)} · Giden fatura: ${money(firm.invoiceTotals?.outgoingInvoiceTotal)}`}</small></td>
                    <td>{firm.lastMovementAt || firm.lastDocumentAt ? dateText((Date.parse(firm.lastMovementAt||"")||0) > (Date.parse(firm.lastDocumentAt||"")||0) ? firm.lastMovementAt : firm.lastDocumentAt) : "-"}
                      <small>{Number(firm.movementCount || 0) ? `${Number(firm.movementCount)} cari hareket` : "Cari hareket yok"} · {firm.lastDocumentAt ? "Fatura var" : "Fatura yok"}</small></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <div className="ccw-empty"><strong>Henüz firma kartı yok.</strong><span>Yeni Firma ile müşteri veya tedarikçi kartını oluşturun.</span></div>}
        </section>

        <section className="ccw-detail-panel" aria-label="Seçili firma cari hesabı">
          {!selected ? <div className="ccw-empty"><Building2 size={28} /><strong>Firma seçin</strong><span>Cari özet ve hareketler burada açılır.</span></div> : (
            <>
              <header>
                <div><h2>{selected.firmaAdi || selected.companyName || selected.name}</h2><p>{selected.isActive === false ? "PASİF" : "AKTİF"} · {roleLabel(selected)} · {recordLabel(selected)} · {cariLabel(selected)} · {selected.taxNo || "Vergi no yok"}</p><p className="ccw-company-id">Firma ID: <code>{selected.id}</code></p></div>
                <div className="ccw-actions">
                  {canUseCari ? <button type="button" className="primary" onClick={() => setTransactionOpen((value) => !value)}><CirclePlus size={16} /> Cari Hareket</button> : null}
                  <button type="button" onClick={() => openFinance(selected.id)}><Landmark size={16} /> Finans</button>
                  <button type="button" onClick={openReminders}><CircleAlert size={16} /> Ödeme Hatırlat</button>
                  <button type="button" onClick={() => setEditOpen(true)}><Pencil size={16} /> Düzenle</button>
                   <button type="button" disabled={statusSaving} onClick={changeActiveStatus}>{selected.isActive === false ? "Aktifleştir" : "Pasifleştir"}</button>
                   <button type="button" onClick={() => { setMergeOpen(true); setMergeTargetId(""); setMergePreview(null); setMergePhrase(""); setMergeError(""); }}>Birleştir</button>
                   <button type="button" className="ccw-danger-button" onClick={inspectHardDelete} disabled={deleteBusy}><Trash2 size={16} /> Hard Sil</button>
                </div>
              </header>
              <div className="ccw-detail-body">
                {notice ? <div className="ccw-notice" role="status">{notice}</div> : null}
                {!detailLoading && movements.length > 0 && Number.isFinite(Number(movements[0]?.balance_after)) &&
                  Math.abs(Number(movements[0].balance_after) - Number(selected.currentBalance || 0)) >= 0.01 ? (
                  <div className="ccw-error" role="status">
                    <CircleAlert size={17} /> Son hareketin kayıtlı bakiyesi {money(movements[0].balance_after)},
                    firma kartının güncel bakiyesi {money(selected.currentBalance)}.
                    Açılış veya sonradan yapılan düzeltme farkı açıklayabilir. 
                    Kaydı değiştirmeden önce yukarıdaki “Bakiye Kaynağını İncele” kontrolünü açın.
                  </div>
                ) : null}
                <div className="ccw-detail-summary">
                  <div><span>Güncel bakiye</span><strong>{money(selected.currentBalance)}</strong><small>{Number(selected.currentBalance || 0) < 0 ? "Firmaya borcumuz" : Number(selected.currentBalance || 0) > 0 ? "Firmadan alacağımız" : "Hesap dengede"}</small></div>
                  <div><span>Takip düzeni</span><strong>{cariLabel(selected)}</strong><small>{recordLabel(selected)}</small></div>
                  <div><span>Son hareket</span><strong>{dateText(selected.lastMovementAt)}</strong><small>{movements.length} hareket</small></div>
                </div>

                <section className="ccw-invoice-detail" aria-label="Seçili firmanın bağlı fatura toplamları">
                  <div><span>Gelen faturalar · brüt TL</span><strong>{selected.invoiceSummaryAvailable === false ? "Alınamadı" : money(selected.invoiceTotals?.incomingInvoiceTotal)}</strong><small>{selected.invoiceTotals?.incomingInvoiceCount || 0} belge</small></div>
                  <div><span>Giden faturalar · brüt TL</span><strong>{selected.invoiceSummaryAvailable === false ? "Alınamadı" : money(selected.invoiceTotals?.outgoingInvoiceTotal)}</strong><small>{selected.invoiceTotals?.outgoingInvoiceCount || 0} belge</small></div>
                  <div><span>Henüz muhasebeleşmemiş</span><strong>{selected.invoiceSummaryAvailable === false ? "Alınamadı" : `${selected.invoiceTotals?.unpostedInvoiceCount || 0} belge`}</strong><small>Onay ve cari hareket kontrolü gerekir</small></div>
                  <p>Faturalar firma ID'si veya tekil tam vergi numarası üzerinden eşleşir. Bu bilgi cari bakiye değildir; ödeme ve borç hareketi oluşturulmadı.</p>
                </section>

                {transactionOpen && canUseCari ? (
                  <section className="ccw-transaction">
                    <header><div><h3>Yeni cari hareket</h3><p>Tek kayıt oluşturulur; aynı işlem tekrar gönderilirse requestId ile çoğalmaz.</p></div><button type="button" className="icon" onClick={() => setTransactionOpen(false)} aria-label="Kapat"><X size={16} /></button></header>
                    <div className="ccw-form-grid transaction">
                      <label>Tarih<input type="date" value={transaction.date} onChange={(event) => setTransaction((current) => ({ ...current, date: event.target.value }))} /></label>
                      <label>İşlem<select value={transaction.transactionType} onChange={(event) => setTransaction((current) => ({ ...current, transactionType: event.target.value }))}><option value="DEBIT">Borç ekle</option><option value="CREDIT">Alacak ekle</option><option value="PAYMENT">Ödeme</option><option value="COLLECTION">Tahsilat</option></select></label>
                      <label>Tutar<input type="number" min="0" step="0.01" value={transaction.amount} onChange={(event) => setTransaction((current) => ({ ...current, amount: event.target.value }))} /></label>
                      <label>Kayıt türü<select value={transaction.recordType} onChange={(event) => setTransaction((current) => ({ ...current, recordType: event.target.value }))}><option value="RESMI">Resmî</option><option value="GAYRI_RESMI">Gayri resmî</option></select></label>
                      <label className="wide">Açıklama<input value={transaction.description} onChange={(event) => setTransaction((current) => ({ ...current, description: event.target.value }))} /></label>
                    </div>
                    <footer><button type="button" className="primary" disabled={saving} onClick={saveTransaction}>{saving ? "Kaydediliyor…" : "Hareketi Kaydet"}</button></footer>
                  </section>
                ) : null}

                <section className="ccw-section">
                  <header><div><h3>Cari hareketler</h3><span>{filteredMovements.length} / {movements.length} kayıt</span></div><select className="ccw-movement-filter" value={movementFilter} onChange={(event) => setMovementFilter(event.target.value)}><option value="ALL">Tüm hareketler</option><option value="ODEME">Ödemeler</option><option value="TAHSILAT">Tahsilatlar</option><option value="BORC">Borç</option><option value="ALACAK">Alacak</option></select></header>
                  {!canUseCari ? <div className="ccw-mini-empty">Bu firma peşin/cari takipsiz. Gider ve KDV kayıtları raporlardan izlenir; cari borç oluşmaz.</div> : detailLoading ? <div className="ccw-empty">Hareketler yükleniyor…</div> : filteredMovements.length ? (
                    <div className="ccw-table-wrap compact"><table><thead><tr><th>Tarih</th><th>İşlem</th><th>Belge No</th><th>Açıklama</th><th>Borç</th><th>Alacak</th><th>Bakiye</th><th>Kayıt</th></tr></thead><tbody>{filteredMovements.map((movement) => <tr key={movement.id}><td>{dateText(movement.movement_date || movement.date)}</td><td>{movementTypeLabel(movement.movement_type || movement.type)}</td><td>{movement.document_no || "-"}</td><td>{movement.description || "-"}</td><td>{money(movement.debit)}</td><td>{money(movement.credit)}</td><td><strong>{money(movement.balance_after)}</strong></td><td>{normalize(movement.record_type).includes("GAYRI") ? "Gayri resmî" : "Resmî"}</td></tr>)}</tbody></table></div>
                  ) : <div className="ccw-mini-empty">Bu firma için cari hareket bulunamadı. Belgeler aşağıda ayrıca listelenir.</div>}
                </section>
                <section className="ccw-section" aria-label="Firma faturaları ve irsaliyeleri">
                  <header><div><h3>Faturalar &amp; İrsaliyeler</h3><span>Canonical e-Belge arşivi · {companyDocuments.length} / {companyDocumentsTotal} kayıt</span></div></header>
                  <div className="ccw-mini-empty">Buradaki belgeler cari hareket değildir. Yalnız onaylanarak muhasebeleşen belgeler gerçek cari hesabı etkileyebilir.</div>
                  {companyDocumentsError ? <div className="ccw-error" role="alert">{companyDocumentsError}</div> : detailLoading ? <div className="ccw-mini-empty">Faturalar ve irsaliyeler yükleniyor…</div> : companyDocuments.length ? (
                    <div className="ccw-table-wrap compact"><table>
                      <thead><tr><th>Tarih</th><th>Belge</th><th>Yön</th><th>Tür</th><th>Tutar</th><th>Durum</th><th>İşlem</th></tr></thead>
                      <tbody>{companyDocuments.map((doc) => {
                        const dispatch = isPreviewDispatch(doc.document_type);
                        const outgoing = String(doc.direction).toUpperCase() === "OUTGOING";
                        return <tr key={doc.id}>
                          <td>{dateText(doc.issue_date || doc.created_at)}</td>
                          <td><strong>{doc.document_no || "-"}</strong></td>
                          <td>{outgoing ? "Giden" : "Gelen"}</td>
                          <td>{dispatch ? "İrsaliye" : "Fatura"}</td>
                          <td>{doc.currency && !["TRY","TL"].includes(String(doc.currency).toUpperCase()) ? `${Number(doc.payable_total || 0).toLocaleString("tr-TR")} ${doc.currency}` : money(doc.payable_total)}</td>
                          <td>{doc.posted_at || String(doc.status || "").toUpperCase() === "POSTED" ? "Muhasebeleşti" : "Kontrol / onay bekliyor"}</td>
                          <td><button type="button" onClick={(event) => {
                            previewTrigger.current = event.currentTarget;
                            setDocumentPreview({tenant:previewTenant,companyId:String(selected.id),companyTaxNo:selected.taxNo||selected.tax_no,
                              companyName:selected.firmaAdi||selected.companyName||selected.name,doc});
                          }}>Belgeyi Göster</button></td>
                        </tr>;
                      })}</tbody>
                    </table></div>
                  ) : <div className="ccw-mini-empty">Bu firmaya doğrulanmış kimlikle bağlı fatura veya irsaliye bulunamadı.</div>}
                  {companyDocumentsTotal > companyDocuments.length ? <small>Son 100 belge görüntüleniyor. Tüm geçmiş için e-Belge Merkezi'ni açın.</small> : null}
                </section>
              </div>
            </>
          )}
        </section>
      </div>

      {documentPreview&&documentPreview.tenant===previewTenant&&documentPreview.companyId===String(selected?.id)&&!detailLoading?
        <CompanyCardDocumentPreview key={documentPreview.doc.id} request={documentPreview}
          onClose={()=>{
            setDocumentPreview(null);
            requestAnimationFrame(()=>{if(previewTrigger.current?.isConnected)previewTrigger.current.focus({preventScroll:true});});
          }}
          onOpenCenter={openModule?doc=>{
            const dispatch=isPreviewDispatch(doc.document_type),outgoing=doc.direction==="OUTGOING";
            const tabKey=dispatch?(outgoing?"giden-irsaliyeler":"gelen-irsaliyeler"):(outgoing?"giden-faturalar":"gelen-faturalar");
            setDocumentPreview(null);
            openModule("e-belge",{tabKey,actionContext:{documentId:doc.id}});
          }:undefined}/>
        :null}

      {companyFormOpen ? (
        <KyRecordDialog
          title="Yeni Firma / Cari"
          subtitle="Firma kartı, belge sağlayıcısı, irsaliye ve fatura ile aynı kayıt kimliğini kullanır."
          onClose={() => !companySaving && setCompanyFormOpen(false)}
          busy={companySaving}
          footer={<>
            <button type="button" onClick={() => setCompanyFormOpen(false)} disabled={companySaving}>Vazgeç</button>
            <button type="button" className="primary" disabled={companySaving} onClick={createCompany}>{companySaving ? "Kaydediliyor…" : "Firma Kartını Oluştur"}</button>
          </>}
        >
          <div className="ccw-modal-body">
            <CompanyFormFields value={companyForm} onChange={setCompanyForm} />
            <div className="ccw-rule-note">Peşin tedarikçide cari borç oluşmaz. Resmî belgede KDV takibi açıksa KDV kaydı belge onayıyla oluşur.</div>
          </div>
        </KyRecordDialog>
      ) : null}

      {mergeOpen && selected ? (
        <div className="ccw-modal-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !mergeBusy) setMergeOpen(false); }}>
          <section className="ccw-modal ccw-delete-dialog" role="dialog" aria-modal="true" aria-label="Firma kimliği birleştirme"
            onMouseDown={(event) => event.stopPropagation()}>
            <header>
              <div><h2>Firma Birleştir · Ön Kontrol</h2>
                <p>Korunacak firma ID'sini sen seç. Yalnız bağlantısız ve sıfır bakiyeli kaynak birleştirilebilir.</p></div>
              <button type="button" className="icon" disabled={mergeBusy} onClick={() => setMergeOpen(false)} aria-label="Kapat"><X size={18}/></button>
            </header>
            <div className="ccw-modal-body">
              <div className="ccw-delete-summary"><span>Birleştirilecek kaynak: <strong>{selected.firmaAdi || selected.name}</strong></span>
                <span>Kaynak ID: <code>{selected.id}</code></span></div>
              <label className="ccw-merge-target">Korunacak ana firma ID *
                <select value={mergeTargetId} onChange={(event) => {
                  setMergeTargetId(event.target.value); setMergePreview(null); setMergePhrase(""); setMergeError("");
                }}>
                  <option value="">Korunacak firmayı seç</option>
                  {firms.filter((row) => String(row.id) !== String(selected.id) && row.isActive !== false)
                    .map((row) => <option key={row.id} value={row.id}>{row.firmaAdi || row.name} · {row.id}</option>)}
                </select>
              </label>
              <p className="ccw-merge-hint">Bu seçim, kaynak firmanın ID'sini kapatıp yalnız mevcut takma adlarını hedefe bağlamak içindir. Faturalar, hareketler, modeller ve bakiyeler kendiliğinden taşınmaz.</p>
              <button type="button" onClick={inspectMerge} disabled={!mergeTargetId || mergeBusy}>
                {mergeBusy && !mergePreview ? "Kontrol ediliyor..." : "Bağlantıları Kontrol Et"}
              </button>
              {mergeError ? <div className="ccw-error" role="alert"><ShieldAlert size={17}/>{mergeError}</div> : null}
              {mergePreview ? <>
                <div className="ccw-delete-summary">
                  <span>Kaynak bakiye <strong>{money(mergePreview.source.currentBalance)}</strong></span>
                  <span>Kaynak bağlı kayıt <strong>{mergePreview.source.blockedTotal}</strong></span>
                  <span>Korunacak firma <strong>{mergePreview.target.companyName}</strong></span>
                  <span>Korunan bakiye <strong>{money(mergePreview.target.currentBalance)}</strong></span>
                </div>
                {mergePreview.source.blockedRelations?.length ? <div className="ccw-delete-blockers">
                  <strong>Kaynağa bağlı kayıtlar</strong>
                  {mergePreview.source.blockedRelations.map((row) => <p key={row.table}>{row.table}: {row.count}</p>)}
                </div> : null}
                <p className={mergePreview.canMerge ? "ccw-merge-hint" : "ccw-delete-warning"}>{mergePreview.message}</p>
                {mergePreview.canMerge && <label className="ccw-merge-target">
                  Yönetici onayı için BIRLESTIR yaz
                  <input value={mergePhrase} onChange={(event) => setMergePhrase(event.target.value)} placeholder="BIRLESTIR" />
                </label>}
              </> : null}
            </div>
            <footer><button type="button" disabled={mergeBusy} onClick={() => setMergeOpen(false)}>Vazgeç</button>
              <button type="button" className="primary" onClick={applyMerge}
                disabled={mergeBusy || !mergePreview?.canMerge || mergePhrase !== "BIRLESTIR"}>
                {mergeBusy ? "Birleştiriliyor..." : "Yönetici Onayıyla Birleştir"}
              </button>
            </footer>
          </section>
        </div>
      ) : null}

      {deleteOpen && selected ? (
        <div className="ccw-modal-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !deleteBusy) setDeleteOpen(false); }}>
          <section className="ccw-modal ccw-delete-dialog" role="dialog" aria-modal="true" aria-label="Yönetici onaylı kalıcı firma silme"
            onMouseDown={(event) => event.stopPropagation()}>
            <header><div><h2>Firma Silme · Yönetici Onayı</h2><p>Önce bağlı kayıtlar denetlenir. Finansal bağlantısı olan firma hard silinemez.</p></div>
              <button type="button" className="icon" disabled={deleteBusy} onClick={() => setDeleteOpen(false)} aria-label="Kapat"><X size={18}/></button></header>
            <div className="ccw-modal-body">
              <p><strong>{selected.firmaAdi || selected.companyName || selected.name}</strong></p>
              <p>Firma ID: <code>{selected.id}</code></p>
              {deleteBusy && !deletePreview ? <p>Bağlı kayıtların etki raporu hazırlanıyor…</p> : null}
              {deleteError ? <div className="ccw-error" role="alert"><ShieldAlert size={17}/>{deleteError}</div> : null}
              {deletePreview ? (<>
                <div className="ccw-delete-summary">
                  <span>Cari bakiye: <strong>{money(deletePreview.currentBalance)}</strong></span>
                  <span>Açılış bakiyesi: <strong>{money(deletePreview.openingBalance)}</strong></span>
                  <span>Bağlı kayıt: <strong>{deletePreview.blockedTotal}</strong></span>
                  <span>Alias (firma takma adı): <strong>{deletePreview.aliasCount}</strong></span>
                </div>
                {deletePreview.blockedRelations?.length ? <div className="ccw-delete-blockers"><strong>Bağlı kayıtlar</strong>
                  {deletePreview.blockedRelations.map((item) => <p key={item.table}>{item.table}: {item.count} kayıt</p>)}
                </div> : null}
                {!deletePreview.canHardDelete ? <p className="ccw-delete-warning"><ShieldAlert size={17}/>
                  Firma hâlen kayıtlarla bağlantılı. Kalıcı silme kapalıdır. Yanlış açılan firma kartını pasife alın;
                  mevcut model/cari/belge bağlantıları ayrı, denetimli ID birleştirmesiyle taşınmalıdır.</p>
                  : <div className="ccw-delete-confirm">
                    <p>Yalnız bağlantısız firma kartı ve alias kayıtları silinebilir. Yöneticinin tam doğrulaması gerekir.</p>
                    <label>Firma adını aynen yaz<input value={deleteConfirmName} onChange={(event) => setDeleteConfirmName(event.target.value)} placeholder={deletePreview.companyName}/></label>
                    <label>Silinecek firma ID’sini aynen yaz<input value={deleteConfirmId} onChange={(event) => setDeleteConfirmId(event.target.value)} placeholder={deletePreview.companyId}/></label>
                    <label>Onay ifadesi: KALICI SIL<input value={deletePhrase} onChange={(event) => setDeletePhrase(event.target.value)} placeholder="KALICI SIL"/></label>
                  </div>}
              </>) : null}
            </div>
            <footer>
              <button type="button" onClick={() => setDeleteOpen(false)} disabled={deleteBusy}>Vazgeç</button>
              <button type="button" className="ccw-danger-button" onClick={hardDelete}
                disabled={deleteBusy || !deletePreview?.canHardDelete ||
                  deleteConfirmName !== deletePreview?.companyName ||
                  deleteConfirmId !== deletePreview?.companyId || deletePhrase !== "KALICI SIL"}>
                <Trash2 size={16}/> {deleteBusy ? "İşleniyor…" : "Yönetici Onayıyla Kalıcı Sil"}
              </button>
            </footer>
          </section>
        </div>
      ) : null}

      {editOpen && selected ? (
        <div className="ccw-side-layer" role="presentation" onMouseDown={() => setEditOpen(false)}>
          <aside className="ccw-side-panel" role="dialog" aria-modal="true" aria-label="Firma düzenle" onMouseDown={(event) => event.stopPropagation()}>
            <header><div><h2>Firma Düzenle</h2><p>{selected.firmaAdi || selected.companyName || selected.name}</p></div><button type="button" className="icon" onClick={() => setEditOpen(false)} aria-label="Kapat"><X size={19} /></button></header>
            <div className="ccw-side-body">
              <section className="ccw-section">
                <header><div><h3>Firma Kartı ve Muhasebe Tanımı</h3><span>İletişim · cari · KDV · gider</span></div><button type="button" className="primary" disabled={profileSaving || selected?.canEdit !== true || !selected?.updatedAt || profileDraft.companyType === "UNCLASSIFIED"} onClick={saveProfile}>Kaydet</button></header>
                <div className="ccw-form-grid">
                  <label>Firma türü<select value={profileDraft.companyType} onChange={(event) => setProfileDraft((current) => ({ ...current, companyType: event.target.value }))}><option value="UNCLASSIFIED" disabled>Sınıflandırılacak</option><option value="CUSTOMER">Müşteri</option><option value="SUPPLIER">Tedarikçi</option><option value="BOTH">Müşteri ve tedarikçi</option></select></label>
                  <label>Alış / ödeme düzeni<select value={profileDraft.paymentMode} disabled={profileDraft.companyType === "CUSTOMER"} onChange={(event) => setProfileDraft((current) => ({ ...current, paymentMode: event.target.value, supplierDebtTracking: event.target.value === "CREDIT" ? current.supplierDebtTracking : false }))}><option value="CASH">Peşin — cari borç yok</option><option value="CREDIT">Vadeli / cari</option></select></label>
                  <label>Varsayılan kayıt<select value={profileDraft.defaultRecordType} onChange={(event) => setProfileDraft((current) => ({ ...current, defaultRecordType: event.target.value, vatTrackingEnabled: event.target.value === "RESMI" ? current.vatTrackingEnabled : false }))}><option value="RESMI">Resmî</option><option value="GAYRI_RESMI">Gayri resmî</option></select></label>
                  <label>Gider kategorisi<input value={profileDraft.expenseCategory} onChange={(event) => setProfileDraft((current) => ({ ...current, expenseCategory: event.target.value }))} /></label>
                  <label>Telefon<input value={profileDraft.phone} onChange={(event) => setProfileDraft((current) => ({ ...current, phone: event.target.value }))} /></label>
                  <label>E-posta<input type="email" value={profileDraft.email} onChange={(event) => setProfileDraft((current) => ({ ...current, email: event.target.value }))} /></label>
                  <label>Adres<input value={profileDraft.address} onChange={(event) => setProfileDraft((current) => ({ ...current, address: event.target.value }))} /></label>
                  <label>Not<input value={profileDraft.note} onChange={(event) => setProfileDraft((current) => ({ ...current, note: event.target.value }))} /></label>
                </div>
                <div className="ccw-check-row">
                  {profileDraft.companyType !== "CUSTOMER" ? <label><input type="checkbox" checked={profileDraft.supplierDebtTracking && profileDraft.paymentMode === "CREDIT"} disabled={profileDraft.paymentMode !== "CREDIT"} onChange={(event) => setProfileDraft((current) => ({ ...current, supplierDebtTracking: event.target.checked }))} /> Tedarikçi borcunu caride takip et</label> : null}
                  {profileDraft.companyType !== "SUPPLIER" ? <label><input type="checkbox" checked={profileDraft.customerReceivableTracking} onChange={(event) => setProfileDraft((current) => ({ ...current, customerReceivableTracking: event.target.checked }))} /> Müşteri alacağını caride takip et</label> : null}
                  <label><input type="checkbox" checked={profileDraft.vatTrackingEnabled && profileDraft.defaultRecordType === "RESMI"} disabled={profileDraft.defaultRecordType !== "RESMI"} onChange={(event) => setProfileDraft((current) => ({ ...current, vatTrackingEnabled: event.target.checked }))} /> Resmî belgede KDV takibi</label>
                </div>
                <div className="ccw-rule-note">{profileDraft.companyType !== "CUSTOMER" && profileDraft.paymentMode === "CASH" ? "Peşin alış: gider/KDV izlenir, firmaya cari borç yazılmaz." : profileDraft.companyType !== "CUSTOMER" ? "Cari tedarikçi: onaylanan fatura firma borcuna eklenir." : "Müşteri alacağı yalnız kesilen fatura ve tahsilat zincirinden izlenir."}</div>
              </section>

              {["SUPPLIER", "BOTH"].includes(String(selected.companyType || selected.company_type || "").toUpperCase()) && <CompanySupplierLotSection key={(activeMainCompany?.slug || activeMainCompany?.id)+":"+selected.id} activeMainCompany={activeMainCompany} company={selected} />}

              <CompanyFibeSection activeMainCompany={activeMainCompany} company={selected} onChanged={async () => { await loadFirms(); await loadMovements(selected); }} />

              <section className="ccw-section">
                <header><div><h3>Firma Alias / Eşleşme</h3><span>{aliases.length} kayıt</span></div></header>
                <div className="ccw-alias-entry"><input value={aliasInput} onChange={(event) => setAliasInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addAlias(); } }} placeholder="Belgede geçen alternatif firma adı" /><button type="button" className="primary" disabled={profileSaving || !aliasInput.trim()} onClick={addAlias}>Alias Ekle</button></div>
                {aliases.length ? <div className="ccw-alias-list">{aliases.map((alias) => <span key={alias.id}>{alias.raw_name || alias.rawName}<button type="button" onClick={() => removeAlias(alias.id)} aria-label="Alias kaldır">×</button></span>)}</div> : <div className="ccw-mini-empty">Henüz alias yok.</div>}
              </section>
            </div>
          </aside>
        </div>
      ) : null}
    </section>
  );
}
