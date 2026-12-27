import {apiGet,apiPost,apiPatch,getApiActiveMainCompanySlug} from "../../../utils/api";
import {canonicalCompanySlug} from "../../../utils/companyIdentity";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileCheck2,
  FileText,
  Link2,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Save,
  Search,
  Upload,
  X,
} from "lucide-react";
import {
  finalizeEBelge,
  getEBelgeCompanySuggestions,
  getEBelgeDashboard,
  getEBelgeDetail,
  getEBelgeFilePreview,
  getEBelgeVisualProfiles,
  getEBelgeAccountingPrintStatuses,
  getEBelgeIntegrations,
  getEBelgePool,
  openEBelgeBlob,
  reserveEBelgePreviewTab,
  reconcileAllEBelge,
  getEBelgeMatchingJob,
  closeEBelgeMatchingReview,
  reconcileEBelge,
  recoverEBelgeCompanyFromXml,
  recoverVerifiedEBelgeCompaniesBatch,
  resolveEBelgeIssue,
  updateEBelge,
  uploadEBelge,
} from "../../../services/eBelgeApi";
import EBelgeLineReview from "./EBelgeLineReview";
import EBelgeInvoiceModelLink from "./EBelgeInvoiceModelLink";
import EBelgeSourceLineRepair from "./EBelgeSourceLineRepair.jsx";
import EBelgeKozbeyCatalogReview from "./EBelgeKozbeyCatalogReview.jsx";
import EBelgeAccountingPrint, { isIncomingAccountingInvoice } from "./EBelgeAccountingPrint";
import EBelgeManualFallback from "./EBelgeManualFallback";
import {eBelgeFileKey,splitEBelgeUploadQueue} from "./eBelgeUploadQueue";
import {selectOriginalEBelgeFiles} from "./eBelgeOriginalFiles";
import {collectUnreadPlan,applyUnreadPlan} from "./eBelgeUnreadPlan.js";
import EBelgeRowPrintButton from "./EBelgeRowPrintButton.jsx";
import EBelgeDispatchApproval from "./EBelgeDispatchApproval.jsx";
import {approvalSnapshot,approvalTotals,runApprovalBatch} from "./eBelgeBulkApproval";
import {collectOperationPlan} from "./eBelgeOperationPlan";
import {reviewOptions,operationReviewOwners,isFinancialDocument,isDispatchDocument,reviewLabels,reviewOwnerLabel,archiveLabel} from "./eBelgeReviewOwnership.js";
import {parseUblForVisualOutput,renderUblOutput} from "./visualUblOutput";
import VisualProfileStudio from "./VisualProfileStudio";
import EBelgeAdapterManager from "./EBelgeAdapterManager";
import InvoiceDispatchControlWorkspace from "./InvoiceDispatchControlWorkspace";
import IncomingDispatchBillingWorkspace from "./IncomingDispatchBillingWorkspace";
import CompanyDocumentBrowserWorkspace from "./CompanyDocumentBrowserWorkspace.jsx";
import "./eBelgeCenter.css";
import EBelgeDraftWorkspace from "./EBelgeDraftWorkspace";
import EBelgeSmartWorkspace,{EBelgeCreateHub} from "./EBelgeSmartWorkspace";
import EBelgeReceiveWorkspace from "./EBelgeReceiveWorkspace";
import EBelgeRev3Overview from "./EBelgeRev3Overview";
import EBelgeFileInbox from "./EBelgeFileInbox";
import EBelgeCapabilityWorkspace from "./EBelgeCapabilityWorkspace";

const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const monthStart = () => `${today().slice(0, 8)}01`;
const FOUR_DOCUMENT_VIEWS = [
 ["incoming-invoices","gelen-faturalar","Gelen Faturalar"],
 ["incoming-dispatches","gelen-irsaliyeler","Gelen İrsaliyeler"],
 ["outgoing-dispatches","giden-irsaliyeler","Giden İrsaliyeler"],
 ["outgoing-invoices","giden-faturalar","Giden Faturalar"],
];
// Aynı canonical kayıt rotaları: liste ekranında ilgili belge türü ve kontrol filtrelerine hızlı erişim.
const DOCUMENT_NAV_FAMILIES = [
  { label: "Fatura görünümleri", tabs: [
    ["incoming-invoices", "gelen-faturalar", "Gelen"],
    ["unread-invoices", "okunmamis-faturalar", "Okunmamış"],
    ["outgoing-invoices", "giden-faturalar", "Giden"],
    ["outgoing-archive", "earchive-out", "e-Arşiv"],
  ] },
  { label: "İrsaliye görünümleri", tabs: [
    ["incoming-dispatches", "gelen-irsaliyeler", "Gelen"],
    ["unread-dispatches", "okunmamis-irsaliyeler", "Okunmamış"],
    ["outgoing-dispatches", "giden-irsaliyeler", "Giden"],
  ] },
  { label: "Belge kontrol görünümleri", tabs: [
    ["matching", "eslestirmeler", "Eşleştirme"],
    ["issues", "onay-sorunlar", "Kontrol ve Onay"],
    ["review-documents", "muhasebe-onayi", "Muhasebe Onayı"],
    ["missing-originals", "eksik-orijinaller", "Eksik XML / PDF"],
  ] },
];
const FOUR_DOCUMENT_FILTERS={
 "incoming-invoices":"INCOMING_INVOICE",
 "unread-invoices":"INCOMING_INVOICE",
 "unread-dispatches":"INCOMING_DISPATCH",
 "incoming-dispatches":"INCOMING_DISPATCH",
 "outgoing-dispatches":"OUTGOING_DISPATCH",
 "outgoing-invoices":"OUTGOING_EINVOICE",
 "outgoing-archive":"OUTGOING_ARCHIVE",
 "review-documents":"APPROVAL_WAIT",
 "missing-originals":"MISSING_ORIGINAL",
};
const OPERATION_FAMILIES = [
  ["ALL","Tüm Belgeler","total"],
  ["INCOMING_INVOICE","Gelen Faturalar","incomingInvoices"],
  ["OUTGOING_INVOICE","Giden Faturalar","outgoingInvoices"],
  ["INCOMING_DISPATCH","Gelen İrsaliyeler","incomingDispatches"],
  ["OUTGOING_DISPATCH","Giden İrsaliyeler","outgoingDispatches"],
];
const OPERATION_STATES = [
 ["ALL","Tüm Durumlar"],["REVIEW","İşlem Bekleyen"],["APPROVAL_WAIT","Onaya Hazır"],
 ["FINANCE_REVIEW","Kesin Kayıt İnceleme"],["MATCHING_WAIT","Eşleşme"],["ISSUE","Belge hataları"],
 ["MODEL_REVIEW","Model takibi"],["PHYSICAL_REVIEW","Ürün / LOT"],["ARCHIVE_REVIEW","Drive arşivi"],
 ["MISSING_ORIGINAL","Eksik Dosya"],["HISTORY","Muhasebeleşen"],
];
const operationCount=value=>value==null?"—":Number(value).toLocaleString("tr-TR");

const money = (value, currency = "TRY") =>
  new Intl.NumberFormat("tr-TR", {
    style: "currency",
    currency: currency || "TRY",
    maximumFractionDigits: 2,
  }).format(Number(value || 0));

const dateText = (value) => value ? new Date(value).toLocaleDateString("tr-TR") : "-";

const typeLabel = (value) => {
  const v = String(value || "").toUpperCase();
  if (v.includes("IRSALIYE")) return v.includes("GIDEN") ? "Giden İrsaliye" : "Gelen İrsaliye";
  if (v.includes("FATURA") || v.includes("ARSIV") || v.includes("IADE")) return v.includes("GIDEN") ? "Giden Fatura" : "Gelen Fatura";
  return value || "Belge";
};

const sourceLabel = (value) => ({
  XML_IMPORT: "XML",
  AI_SCAN: "PDF / Görsel",
  ISNET: "İşNet",
  ISNET_DIRECT: "İşNet",
  PARASUT: "Paraşüt",
  MANUAL: "Manuel",
  MANUAL_REVIEW: "Manuel Giriş",
}[String(value || "").toUpperCase()] || value || "-");

const issueLabel = code => ({
 MODEL_NOT_FOUND:"Model kartı eşleşmesi bekliyor",MODEL_MATCH_REVIEW:"Model kartı çelişkisi",
 DISPATCH_UNMATCHED:"Uygun irsaliye bulunamadı",DISPATCH_QUANTITY_MISMATCH:"Fatura ve irsaliye miktarları farklı",DISPATCH_REFERENCE_MISSING:"Faturada belirtilen irsaliye eksik",LOT_REQUIRED:"LOT bilgisi veya miktar kapsamı eksik",LOT_CONFLICT:"Fatura ve irsaliyede LOT farklı",RECONCILE_OUTCOME_REVIEW:"Eşleştirme sonucu incelenmeli",RECONCILE_DOCUMENT_REVIEW:"Belge yeniden kontrol edilmeli",PARTY_UNMATCHED:"Cari eşleşmesi bekliyor",PRODUCT_UNMATCHED:"Ürün eşleşmesi bekliyor",CANONICAL_ARCHIVE_PENDING:"Arşiv aktarımı bekliyor",RECONCILE_OUTCOME_UNCERTAIN:"Önceki işlem sonucu doğrulanamadı"
}[code]||"Belge kontrolü gerekli");
const statusLabel = (value) => ({
  INGESTED: "Yeni",
  REVIEW_REQUIRED: "Kontrol Bekliyor",
  READY_FOR_APPROVAL: "Onaya Hazır",
  APPROVED: "Onaylandı",
  FINALIZING: "İşleniyor",
  FINALIZE_RETRY: "Yeniden deneme / inceleme",
  POSTED: "Muhasebeleşti",
  REJECTED: "Reddedildi",
  ERROR: "Hata",
}[String(value || "").toUpperCase()] || value || "-");

const documentStatusLabel = row => row?.status==="POSTED"&&!isFinancialDocument(row?.document_type)?"Belge işlemi tamamlandı":statusLabel(row?.status);

const routingLabel = (line) => {
  const raw = line?.raw_metadata || {};
  const routing = String(raw.routingType || "EXPENSE").toUpperCase();
  const expense = raw.expenseCategoryName || (routing === "BOYAHANE" ? "Kimya / Boya" : routing === "STOCK" ? "Stok / Malzeme Alımı" : "Mal ve Hizmet Alımı");
  if (routing === "BOYAHANE") return `Boyahane${raw.lotRequired ? " · LOT" : ""} · Gider: ${expense}`;
  if (routing === "STOCK") return `Stok · Gider: ${expense}`;
  if (routing === "CONSUMABLE") return `Sarf · Gider: ${expense}`;
  return `Gider · ${expense}`;
};

const lotLabel = (line) => {
  const raw = line?.raw_metadata || {};
  const invoiceLot = raw.invoiceLotNo || "";
  const dispatchLot = raw.dispatchLotNo || "";
  if (invoiceLot && dispatchLot && invoiceLot !== dispatchLot) return `Fatura: ${invoiceLot} · İrsaliye: ${dispatchLot}`;
  if (invoiceLot) return `${invoiceLot} · Fatura`;
  if (dispatchLot) return `${dispatchLot} · İrsaliye`;
  return raw.lotNo || "-";
};

function Empty({ title, text }) {
  return <div className="eb-empty"><FileText size={30} /><strong>{title}</strong><span>{text}</span></div>;
}

function UploadPanel({ onUploaded,mainCompanySlug }) {
  const inputRef = useRef(null);
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [tone, setTone] = useState("success");
  const [uploadErrors, setUploadErrors] = useState([]);
  const [manualFileKey,setManualFileKey]=useState("");
  const [progress,setProgress]=useState("");

  const addFiles=(list)=>{
    if(busy)return;
    const selected=Array.from(list||[]);
    const next=selected.filter(file=>/\.(xml|pdf|jpe?g|png|webp|bmp|tiff?)$/i.test(file.name)&&file.size<=20*1024*1024);
    setFiles(old=>[...new Map([...old,...next].map(file=>[eBelgeFileKey(file),file])).values()]);
    setUploadErrors([]);
    if(next.length!==selected.length){setTone("warning");setMessage("Desteklenmeyen veya 20 MB dosya sınırını aşan dosyalar eklenmedi.")}
    else setMessage("");
  };
  const send=async()=>{
    if(!files.length||busy)return;
    setBusy(true);setMessage("");setTone("success");setUploadErrors([]);setManualFileKey("");
    const batches=splitEBelgeUploadQueue(files),acceptedItems=[],errors=[],failedFiles=[];
    let index=0;
    try{
      for(const batch of batches){
        setProgress(`Parti ${index+1}/${batches.length} · ${acceptedItems.length} belge alındı`);
        let result;
        try{result=await uploadEBelge(batch,{mainCompanySlug})}
        catch(err){
          // Transport failures have unknown outcomes; never auto-retry or drop affected files.
          setFiles([...failedFiles,...batches.slice(index).flat()]);
          setUploadErrors(errors);setTone("warning");
          setMessage(`${acceptedItems.length} belge kabul edildi. Parti ${index+1} sonucu belirsiz: ${err?.message||"Sunucu yanıtı alınamadı"}. Tekrar göndermeden önce Belge Havuzu'nu kontrol edin.`);
          if(acceptedItems.length)await onUploaded?.({items:acceptedItems,errors,total:files.length});
          return;
        }
        const accepted=Array.isArray(result?.items)?result.items:[],rejected=Array.isArray(result?.errors)?result.errors:[];
        if(accepted.length+rejected.length!==batch.length){
          setFiles([...failedFiles,...batches.slice(index).flat()]);setTone("warning");
          setMessage("Parti yanıtı eksik; aynı dosya otomatik yeniden gönderilmedi. Belge Havuzu'nu kontrol edin.");
          if(acceptedItems.length)await onUploaded?.({items:acceptedItems,errors,total:files.length});
          return;
        }
        acceptedItems.push(...accepted);errors.push(...rejected);
        const counts=new Map();
        rejected.forEach(row=>counts.set(String(row.fileName||""),(counts.get(String(row.fileName||""))||0)+1));
        for(const file of batch){
          const count=counts.get(file.name)||0;
          if(count>0){failedFiles.push(file);counts.set(file.name,count-1);}
        }
        index+=1;
      }
      setFiles(failedFiles);setUploadErrors(errors);
      if(inputRef.current)inputRef.current.value="";
      setTone(errors.length?"warning":"success");
      setMessage(errors.length?
        `${acceptedItems.length} belge havuza alındı, ${errors.length} dosya alınamadı. Yalnız hatalılar kuyrukta kaldı; PDF/görseli elle girebilirsiniz.`:
        `${acceptedItems.length} belge havuza alındı; güvenli partiler tamamlandı.`);
      await onUploaded?.({items:acceptedItems,errors,total:files.length});
    }finally{setProgress("");setBusy(false)}
  };
  const manualFile=files.find(file=>eBelgeFileKey(file)===manualFileKey);
  const onManualSaved=async(result,file)=>{
    setFiles(old=>old.filter(row=>eBelgeFileKey(row)!==eBelgeFileKey(file)));
    setManualFileKey("");
    setUploadErrors(old=>old.filter(row=>row.fileName!==file.name));
    setTone("success");
    setMessage(`${file.name} kontrol bekleyen manuel belge olarak alındı. Belge ve kalemlerin son kontrolü gerekiyor.`);
    await onUploaded?.(result);
  };

  return <section className="eb-upload-card">
    <div className="eb-section-title">
      <div>
        <strong>Belge Yükle</strong>
        <span>Dosyayı yükleyin; sistem seçili ana firmaya göre belge türünü ve gelen/giden yönünü belirlesin.</span>
      </div>
    </div>
    <div className="eb-overview-note">
      <CheckCircle2 size={18} />
      <div>
        <strong>Tek havuz, otomatik sınıflandırma</strong>
        <span>Fatura ve irsaliyeyi ayrı ayrı seçmeniz gerekmez. XML doğrudan okunur; PDF ve görseller analiz edilir. Net olmayan kayıt yalnızca kontrol bekleyen olarak bırakılır.</span>
      </div>
    </div>
    <button
      type="button"
      className="eb-drop"
      onClick={() => inputRef.current?.click()}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => { event.preventDefault(); addFiles(event.dataTransfer.files); }}
    >
      <Upload size={28} />
      <strong>Dosyaları sürükle veya seç</strong>
      <span>XML · PDF · JPG · PNG · WEBP · BMP · TIFF — sınırsız seçim kuyruğu · dosya başına 20 MB · güvenli partiler</span>
    </button>
    <input
      ref={inputRef}
      type="file"
      multiple
      accept=".xml,.pdf,.jpg,.jpeg,.png,.webp,.bmp,.tif,.tiff"
      hidden
      onChange={(event) => addFiles(event.target.files)}
    />
    {files.length>0&&<div className="eb-file-queue">
      <strong>{files.length} dosya sırada · {splitEBelgeUploadQueue(files).length} güvenli parti</strong>
      {files.slice(0,80).map(file=><div key={eBelgeFileKey(file)}>
        <FileText size={16}/><span>{file.name}</span>
        <small>{(file.size/1024/1024).toFixed(2)} MB</small>
        {!/\.xml$/i.test(file.name)&&<button type="button" disabled={busy} onClick={()=>setManualFileKey(eBelgeFileKey(file))}>Elle Gir</button>}
        <button type="button" disabled={busy} aria-label={`${file.name} kuyruktan kaldır`}
          onClick={()=>setFiles(old=>old.filter(row=>eBelgeFileKey(row)!==eBelgeFileKey(file)))}><X size={15}/></button>
      </div>)}
      {files.length>80&&<small>İlk 80 dosya gösteriliyor; kalan {files.length-80} dosya da işleme dahil.</small>}
    </div>}
    {manualFile&&<EBelgeManualFallback key={manualFileKey} mainCompanySlug={mainCompanySlug} file={manualFile} onSaved={onManualSaved} onCancel={()=>setManualFileKey("")}/>}
    {progress&&<p role="status" className="eb-inline-message">{progress}</p>}
    {uploadErrors.length > 0 ? <div className="eb-inline-message warning" role="alert">
      <strong>Alınamayan dosyalar</strong>
      <ul>{uploadErrors.map((item, index) => <li key={`${item.fileName}-${index}`}>
        {item.fileName}: {item.message || item.code || "Dosya kontrolü gerekli."}
      </li>)}</ul>
    </div> : null}
    <div className="eb-upload-footer">
      <span className={message ? `eb-inline-message ${tone}` : ""}>{message}</span>
      <button type="button" className="eb-primary" disabled={!files.length || busy} onClick={send}>
        {busy ? <LoaderCircle className="eb-spin" size={17} /> : <Upload size={17} />}
        {busy ? "Partiler işleniyor" : "Sırayı Havuza Al ve Eşleştir"}
      </button>
    </div>
  </section>;
}

function DetailDrawer({ id, onClose, onChanged, mainCompanySlug, onOpenMailDrafts, onConvertDispatch, onConvertIncomingDispatch, autoOpenPdf = false }) {
  const [detail, setDetail] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [pdfPreview, setPdfPreview] = useState(null);
  const autoPreviewStarted = useRef(false);
  useEffect(() => () => {
    if (pdfPreview?.url) URL.revokeObjectURL(pdfPreview.url);
  }, [pdfPreview?.url]);

  const showPdfInPlace = useCallback(async (blob, fileName) => {
    if (!(blob instanceof Blob) || blob.size < 5 || await blob.slice(0, 5).text() !== "%PDF-")
      throw new Error("PDF imzası doğrulanamadı. Orijinal belgeyi kontrol edin.");
    const pdf = /^application\/pdf(?:;|$)/i.test(blob.type) ? blob : new Blob([blob], { type: "application/pdf" });
    setPdfPreview({ url: URL.createObjectURL(pdf), fileName: String(fileName || "Belge.pdf") });
  }, []);
  const [companyOpen, setCompanyOpen] = useState(false);
  const [finalConfirmOpen, setFinalConfirmOpen] = useState(false);
  const [finalAcknowledged, setFinalAcknowledged] = useState(false);
  const [finalPhysicalReceived, setFinalPhysicalReceived] = useState(false);
  const [manualSourceConfirmed,setManualSourceConfirmed] = useState(false);
  const finalInFlight = useRef(false);
  const [editForm, setEditForm] = useState({ documentNo: "", issueDate: "", dueDate: "", currency: "TRY", direction: "INCOMING", documentType: "FATURA", note: "" });
  const [companyQuery, setCompanyQuery] = useState("");
  const [companies, setCompanies] = useState([]);

  const load = useCallback(async () => {
    if (!id) return;
    setError("");
    try {
      const next = await getEBelgeDetail(id);
      setDetail(next);
      setEditForm({
        documentNo: next?.document_no || "",
        issueDate: String(next?.issue_date || "").slice(0, 10),
        dueDate: String(next?.due_date || "").slice(0, 10),
        currency: next?.currency || "TRY",
        direction: String(next?.direction || "INCOMING").toUpperCase(),
        documentType: /IRSALIYE|DISPATCH|DESPATCH/i.test(String(next?.document_type || "")) ? "IRSALIYE" : "FATURA",
        note: next?.note || "",
      });
    } catch (e) {
      setError(e?.message || "Belge detayı alınamadı.");
    }
  }, [id]);
  useEffect(() => { setFinalConfirmOpen(false); setFinalAcknowledged(false); setFinalPhysicalReceived(false); setManualSourceConfirmed(false); }, [id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!companyOpen || companyQuery.trim().length < 2) { setCompanies([]); return undefined; }
    const timer = window.setTimeout(() => {
      getEBelgeCompanySuggestions(companyQuery).then(setCompanies).catch(() => setCompanies([]));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [companyOpen, companyQuery]);

  const action = async (key, fn) => {
    setBusy(key); setError("");
    try { await fn(); await load(); await onChanged?.(); if (!key.startsWith("file-")) window.dispatchEvent(new CustomEvent("kyerp:accounting-refresh", { detail: { source: "e-belge", documentId: id, action: key } })); }
    catch (e) { setError(e?.message || "İşlem tamamlanamadı."); }
    finally { setBusy(""); }
  };
  const preview = async (file) => {
    const isPdf = /[.]pdf$/i.test(String(file.file_name || "")) || /pdf/i.test(String(file.mime_type || ""));
    const reservedWindow = isPdf ? null : reserveEBelgePreviewTab();
    setBusy(`file-${file.id}`); setError("");
    try {
      const blob = await getEBelgeFilePreview(file.id);
      if (isPdf) await showPdfInPlace(blob, file.file_name || "Orijinal.pdf");
      else openEBelgeBlob(blob, reservedWindow);
    } catch (e) {
      if (reservedWindow && !reservedWindow.closed) reservedWindow.close();
      setError(e?.message || "Orijinal belge açılamadı. PDF kaynağını kontrol edin.");
    } finally { setBusy(""); }
  };
  const downloadOriginal = async (file, kind) => {
    if (busy || !file?.id) return;
    setBusy("download-" + file.id); setError("");
    try {
      const blob = await getEBelgeFilePreview(file.id);
      if (kind === "pdf" && await blob.slice(0, 5).text() !== "%PDF-") throw new Error("Orijinal PDF imzası doğrulanamadı.");
      if (kind === "xml") {
        const xml = new DOMParser().parseFromString(await blob.text(), "application/xml");
        if (xml.querySelector("parsererror") || /^(html|parsererror)$/i.test(xml.documentElement?.localName || "")) throw new Error("Orijinal XML doğrulanamadı.");
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = String(file.file_name || ("Belge." + kind)).replace(/[\\/]/g, "_");
      document.body.appendChild(link);
      try { link.click(); } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 60000); }
    } catch (e) { setError(e?.message || "Orijinal dosya indirilemedi."); }
    finally { setBusy(""); }
  };
  const openSupplierAccountingPdf = async () => {
    setError("");
    try {
      const files = Array.isArray(detail?.files) ? detail.files : [];
      const {pdf:pdfFile,xml:xmlFile}=selectOriginalEBelgeFiles(files,detail);
      if (pdfFile) {
        await showPdfInPlace(await getEBelgeFilePreview(pdfFile.id), pdfFile.file_name);
        return;
      }
      if (!xmlFile) throw Error("Bu faturaya bağlı orijinal XML/PDF yok. Belge kaynağını kontrol edin.");
      const xml = await (await getEBelgeFilePreview(xmlFile.id)).text();
      const document = parseUblForVisualOutput(xml);
      if (document.kind !== "INVOICE" || String(detail.document_no) !== document.number)
        throw Error("Belge numarası veya türü orijinal XML ile uyuşmuyor.");
      const all = await getEBelgeVisualProfiles();
      const profile = (all?.items || []).find(p => p.issuerTaxNo === document.supplier?.tax && p.kind === "INVOICE" && p.approved === true);
      // Only a secondary CONTROL PDF is created when the provider's original PDF is missing.
      const output = await renderUblOutput(xml, profile?.layout || {}, "PDF");
      await showPdfInPlace(output.blob, `${detail.document_no}-KONTROL.pdf`);
    } catch (e) {
      setError(e?.message || "Muhasebe PDF'si açılamadı.");
    }
  };
  // The workflow's "Müşteri İrsaliyesini Aç" must display the original PDF
  // immediately in this same KY ERP screen, not navigate to another module tab.
  useEffect(() => {
    if (!autoOpenPdf || autoPreviewStarted.current || !detail?.files) return;
    autoPreviewStarted.current = true;
    const file = detail.files.find(item => /[.]pdf$/i.test(String(item.file_name || "")));
    if (!file) return; // XML stays accessible; no fake PDF fallback for an irsaliye.
    let cancelled = false;
    getEBelgeFilePreview(file.id).then(async blob => {
      if (!cancelled) await showPdfInPlace(blob, file.file_name);
    }).catch(error => {
      if (!cancelled) setError(error?.message || "İlişkili PDF açılamadı.");
    });
    return () => { cancelled = true; };
  }, [autoOpenPdf, detail, showPdfInPlace]);

  const saveDocument = async () => action("edit", async () => { await updateEBelge(id, editForm); setEditing(false); });
  const confirmFinancialPosting = async () => {
    if (finalInFlight.current || busy || !finalConfirmOpen || !finalAcknowledged || !detail || detail.status === "POSTED" || (!isFinancialDocument(detail.document_type)&&!isDispatchDocument(detail.document_type))) return;
    finalInFlight.current = true;
    setBusy("final");
    setError("");
    try {
      await finalizeEBelge(id, { confirmed: true, expectedUpdatedAt: detail.updated_at || detail.updatedAt || "", retryPhysical: detail.status === "FINALIZE_RETRY", confirmPhysicalReceipt: finalPhysicalReceived });
      setFinalConfirmOpen(false);
      setFinalAcknowledged(false);
      setFinalPhysicalReceived(false);
      if(isFinancialDocument(detail.document_type))window.dispatchEvent(new CustomEvent("kyerp:accounting-refresh", { detail: { source: "e-belge", documentId: id } }));
      await load();
      await onChanged?.();
    } catch (e) {
      setError(e?.message || "Belge muhasebeleştirmesi tamamlanamadı; kayıt durumunu kontrol edin.");
    } finally {
      finalInFlight.current = false;
      setBusy("");
    }
  };

  if (!id) return null;
  const openIssues = detail?.issues?.filter((item) => !item.is_resolved) || [];
  const financialDocument=isFinancialDocument(detail?.document_type),dispatchDocument=isDispatchDocument(detail?.document_type);
  const relationCount = detail?.relations?.length || 0;
  const { pdf:originalPdf, xml:originalXml, other:otherFiles }=selectOriginalEBelgeFiles(detail?.files,detail);
  const isProviderSource=/^ISNET/i.test(String(detail?.source_type||detail?.provider_type||""));

  const supplierPhysicalInvoice = detail?.direction === "INCOMING" && /FATURA|INVOICE|ARSIV/i.test(String(detail?.document_type || "")) &&
    (detail?.lines || []).some((line) => ["BOYAHANE", "STOCK", "CONSUMABLE"].includes(String(line?.raw_metadata?.routingType || "").toUpperCase()));

  return <div className="eb-drawer-backdrop eb-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="eb-drawer eb-document-modal" role="dialog" aria-modal="true" aria-label={detail?.document_no ? `Belge ${detail.document_no}` : "Belge detayı"}>
      <header className="eb-document-modal-head">
        <div><span>{detail ? typeLabel(detail.document_type) : "Belge"}</span><h2>{detail?.document_no || "Belge detayı"}</h2></div>
        <button type="button" onClick={onClose} aria-label="Kapat"><X /></button>
      </header>
      {error && <div className="eb-error"><AlertTriangle size={17} />{error}</div>}
      {!detail ? <div className="eb-loading"><LoaderCircle className="eb-spin" /> Belge yükleniyor</div> : <>
        <section className="eb-document-summary">
          <div className="wide"><span>Firma / Cari</span><strong>{detail.party_name || "Eşleşmedi"}</strong><small>{detail.party_tax_no || "VKN yok"}</small></div>
          <div><span>Tarih</span><strong>{dateText(detail.issue_date)}</strong><small>{sourceLabel(detail.source_type)}</small></div>
          <div><span>Toplam</span><strong>{money(detail.payable_total, detail.currency)}</strong><small>KDV {money(detail.tax_total, detail.currency)}</small></div>
          <div><span>Durum</span><strong>{documentStatusLabel(detail)}</strong><small>{detail.direction === "OUTGOING" ? "Giden" : "Gelen"}</small></div>
        </section>
        {financialDocument&&detail.postingEvidence&&<section className="eb-document-control-summary"><header><strong>Muhasebe kayıt kontrolü</strong></header><div className="eb-document-control-row"><strong>{({RECORDED:"Kayıt mevcut",REVIEW:"Mutabakat gerekli",PARTIAL_REVIEW:"Kısmi kayıt incelemesi",NO_CANONICAL_EFFECTS:"Kesin kayıt yok",NOT_POSTED:"Bekliyor",UNVERIFIED:"Doğrulanamadı"})[detail.postingEvidence.state]||"Kontrol gerekli"}</strong><span>{detail.postingEvidence.counts?`Defter: ${detail.postingEvidence.counts.ledger} · Cari: ${detail.postingEvidence.counts.movement} · KDV: ${detail.postingEvidence.counts.vat}`:"Mali kayıt bilgisi okunamadı."}</span></div></section>}
        {mainCompanySlug==="mecit-hakan"&&detail.direction==="INCOMING"&&detail.document_type==="GELEN_FATURA"&&detail.party_company_id==="3200790a-7f0f-491c-a50b-975f00830821"&&detail.party_tax_no==="5821145730"&&originalXml&&<EBelgeKozbeyCatalogReview key={mainCompanySlug+":"+id} invoiceId={id} invoiceNo={detail.document_no} tenant={mainCompanySlug} onChanged={load} />}
        {detail.mayRepairSourceLines&&originalPdf&&<EBelgeSourceLineRepair key={mainCompanySlug+":"+id} documentId={id} tenant={mainCompanySlug} pdf={originalPdf} onOpenPdf={preview} onChanged={load} />}
        {openIssues.length>0&&<section className="eb-document-control-summary" aria-label="Belge kontrol özeti"><header><strong>Belge kontrolleri · {openIssues.length}</strong><button type="button" disabled={Boolean(busy)||["FINALIZING","FINALIZE_RETRY","APPROVED","POSTED"].includes(detail.status)} onClick={()=>action("match",()=>reconcileEBelge(id))}>Yeniden Kontrol</button></header>{openIssues.map(issue=><div className="eb-document-control-row" key={issue.id}><strong title={issue.issue_code}>{reviewOwnerLabel(issue,financialDocument)}</strong><span><b>{issueLabel(issue.issue_code)}</b><small>{issue.production_followup?"Model bağlantısı ayrıca tamamlanmalı; tek başına mali onayı engellemez.":issue.message}</small></span></div>)}</section>}
        <section className="eb-original-archive" aria-label="Orijinal belge arşivi">
          <div className="eb-original-archive-head">
            <div><strong>Orijinal Belge Arşivi</strong>
              <span>{isProviderSource?"İşNet":sourceLabel(detail.source_type)} · Aynı belgeye bağlı XML ve PDF, değişmeden saklanır.</span>
            </div>
            <span className="eb-original-archive-count">{Number(Boolean(originalXml))+Number(Boolean(originalPdf))}/2 ana dosya</span>
          </div>
          <div className="eb-original-file-actions">
            {originalPdf?<button type="button" className="eb-original-file-primary" disabled={busy===`file-${originalPdf.id}`} onClick={()=>void preview(originalPdf)}>
              <FileText size={19}/><span><strong>Orijinal PDF</strong><small>Görüntüle / Yazdır</small></span><CheckCircle2 size={16}/>
            </button>:<div className="eb-original-file-missing"><FileText size={19}/><span><strong>Orijinal PDF eksik</strong><small>XML korunur, tekrar indirmede tamamlanabilir.</small></span></div>}
            {originalXml?<button type="button" className="eb-original-file-xml" disabled={busy===`file-${originalXml.id}`} onClick={()=>void preview(originalXml)}>
              <FileCheck2 size={19}/><span><strong>Orijinal XML</strong><small>UBL-TR · Aç / İndir</small></span><CheckCircle2 size={16}/>
            </button>:<div className="eb-original-file-missing"><FileCheck2 size={19}/><span><strong>Orijinal XML eksik</strong><small>Belge kaynağı kontrol edilmeli.</small></span></div>}
          </div>
          <div className="eb-document-toolbar" aria-label="Orijinal dosyaları indir">
            <button type="button" disabled={!originalPdf||Boolean(busy)} onClick={()=>void downloadOriginal(originalPdf,"pdf")}>PDF İndir</button>
            <button type="button" disabled={!originalXml||Boolean(busy)} onClick={()=>void downloadOriginal(originalXml,"xml")}>XML İndir</button>
          </div>
          {otherFiles.length>0&&<details className="eb-original-extra"><summary>Diğer ek dosyalar · {otherFiles.length}</summary>
            <div className="eb-original-extra-list">{otherFiles.map(file=><button key={file.id} type="button" onClick={()=>void preview(file)}>{file.file_name||"Ek dosya"}</button>)}</div>
          </details>}
          {!originalPdf&&originalXml&&<small className="eb-original-archive-note">Gerekirse XML’den yalnız kontrol amaçlı PDF önizlemesi üretilebilir. Bu çıktı orijinal İşNet PDF’si değildir; şablon zorunlu değildir.</small>}
        </section>
        <EBelgeAccountingPrint detail={detail} mainCompanySlug={mainCompanySlug}
          onPdf={()=>void openSupplierAccountingPdf()} onChanged={onChanged}/>
        <section className="eb-document-toolbar">
          {detail.direction==="INCOMING"&&["READ","UNREAD"].map(state=><button key={state} type="button" disabled={Boolean(busy)} onClick={()=>action("read-state",()=>apiPatch("/e-belge/documents/"+encodeURIComponent(id)+"/read-state",{mainCompanySlug,state}))}>{state==="READ"?"Okundu İşaretle":"Okunmadı İşaretle"}</button>)}
          {detail.direction==="OUTGOING"&&<button type="button" onClick={()=>onOpenMailDrafts?.(detail)}>
             Fatura / İrsaliye Mail Merkezi
           </button>}
          <button type="button" disabled={["FINALIZING","FINALIZE_RETRY","APPROVED","POSTED"].includes(detail.status)} onClick={() => setEditing(true)}><Pencil size={16} /> Belge Düzenle</button>
          {detail.direction==="OUTGOING"&&detail.document_type==="GIDEN_IRSALIYE"&&<button type="button" className="eb-primary" disabled={Boolean(busy)||!detail.party_company_id} onClick={()=>onConvertDispatch?.(detail)}>Faturaya Çevir</button>}
          {detail.direction==="INCOMING"&&detail.document_type==="GELEN_IRSALIYE"&&<button type="button" className="eb-primary" disabled={Boolean(busy)||!detail.party_company_id} onClick={()=>onConvertIncomingDispatch?.(detail)}>Giden İrsaliye Oluştur</button>}
          {!detail.party_company_id && <button type="button" onClick={() => setCompanyOpen(true)}>Cari Eşleştir</button>}
          {!detail.party_company_id && detail.xml_file_asset_id && !["FINALIZING","FINALIZE_RETRY","APPROVED","POSTED"].includes(detail.status) && <button type="button" disabled={Boolean(busy)} title="Asıl UBL-TR XML içindeki VKN, belge no, tarih ve yön doğrulanır; eşleşme kesin değilse kayıt değiştirilmez." onClick={() => action("xmlCompany", () => recoverEBelgeCompanyFromXml(id, detail.document_no === "RF02026000000749"))}>{busy === "xmlCompany" ? <LoaderCircle className="eb-spin" size={16} /> : <FileCheck2 size={16} />} {detail.document_no === "RF02026000000749" ? "Özgün XML/PDF ile REN carisini doğrula" : "XML’den Firma Oluştur / Eşleştir"}</button>}
          <button type="button" disabled={Boolean(busy) || ["FINALIZING","FINALIZE_RETRY","APPROVED","POSTED"].includes(detail.status)} onClick={() => action("match", () => reconcileEBelge(id))}>{busy === "match" ? <LoaderCircle className="eb-spin" size={16} /> : <Link2 size={16} />} Yeniden Kontrol</button>
          {(financialDocument||dispatchDocument)&&<button type="button" className="eb-primary" disabled={Boolean(busy) || ["FINALIZING","APPROVED","POSTED"].includes(detail.status)} onClick={() => { setFinalAcknowledged(false); setFinalConfirmOpen(true); }}>{busy === "final" ? <LoaderCircle className="eb-spin" size={16} /> : <FileCheck2 size={16} />} {detail.status === "FINALIZE_RETRY" ? "Kontrollü Yeniden Dene" : financialDocument?"Son Onay / Muhasebeleştir":"İrsaliye İşlemini Tamamla"}</button>}
        </section>
        <div className="eb-document-body">
          <section className="eb-document-lines-section">
            <div className="eb-section-title"><div><strong>Belge Kalemleri</strong><span>Ürün, LOT ve gider bilgilerini satır bazında yönetin.</span></div><span>{detail.lines?.length || 0} satır{detail.showInvoiceModels && detail.lines?.some(line=>Array.isArray(line.model_links)) ? " · "+detail.lines.filter(line=>Array.isArray(line.model_links)&&line.model_links.length===0).length+" model bağı eksik" : ""}</span></div>
            {detail.lines?.length ? <div className="eb-lines">
              <div className="eb-line head"><span>Ürün</span><span>Miktar</span><span>LOT</span><span>Yönlendirme</span><span>İşlem</span></div>
              {detail.lines.map((line) => <div className="eb-line" key={line.id}>
                <span><strong>{line.description || line.product_code || "Kalem"}</strong><small>{line.product_code || line.supplier_product_code || ""}</small></span>
                <span>{Number(line.quantity || 0).toLocaleString("tr-TR")} {line.unit_code || ""}{Number(line.raw_metadata?.calculatedKg || 0) > 0 && <small> · {Number(line.raw_metadata.calculatedKg).toLocaleString("tr-TR")} kg ambalaj karşılığı</small>}</span>
                <span>{lotLabel(line)}</span>
                <span><strong>{routingLabel(line)}</strong><small>{line.raw_metadata?.expenseCategoryName ? `Gider: ${line.raw_metadata.expenseCategoryName}` : ""}</small></span>
                <div className="eb-line-model-action">{detail.showInvoiceModels && <EBelgeInvoiceModelLink key={mainCompanySlug+":"+id+":"+line.id} documentId={id} line={line} mainCompanySlug={mainCompanySlug} onLinked={load} />}<EBelgeLineReview documentId={id} documentType={detail.document_type} line={line} onChanged={async () => { await load(); await onChanged?.(); window.dispatchEvent(new CustomEvent("kyerp:accounting-refresh", { detail: { source: "e-belge", documentId: id, action: "line" } })); }} hasCounterDocument={relationCount > 0} /></div>
              </div>)}
            </div> : <Empty title="Kalem bulunamadı" text="Belge kalemleri kontrol gerektiriyor." />}
          </section>

          <div className="eb-document-folds">
            <details className="eb-fold" open={detail.physicalStatus === "SCHEMA_APPROVAL_REQUIRED" || detail.status === "FINALIZE_RETRY"}>
              <summary><strong>Fiziksel Stok / LOT İşlem Durumu</strong><span>{detail.physicalOperations?.length || 0} kayıt</span></summary>
              <div className="eb-fold-body">
                {detail.physicalStatus === "SCHEMA_APPROVAL_REQUIRED" && <p role="alert">Fiziksel işlem şeması için üretim D1 onayı bekleniyor. Stok/LOT kaydı güvenli olarak kapalı.</p>}
                {(detail.physicalOperations || []).map((op) => <div key={op.id} className="eb-issues">
                  <span><strong>{op.operation_type === "COST_LINK" ? "Maliyet Bağı" : "Fiziksel Giriş"} · {{
                    PENDING:"Kuyrukta",PROCESSING:"İşleniyor",DONE:"Tamamlandı",
                    RETRY:"Tekrar denenecek",NEEDS_REVIEW:"İnceleme gerekiyor"
                  }[op.state] || op.state}</strong>
                    <small>Satır: {op.physical_line_id} · LOT: {op.lot_normalized || "LOT yok"} · Miktar: {Number(op.quantity||0).toLocaleString("tr-TR")} · Deneme: {op.attempts}</small>
                    {op.last_error_code && <small role="alert">Hata: {op.last_error_code} · Son deneme: {op.updated_at || "-"}</small>}
                    {op.next_attempt_at && op.state === "RETRY" && <small>Tekrar deneme: {new Date(op.next_attempt_at).toLocaleString("tr-TR")}</small>}
                  </span>
                </div>)}
                {!detail.physicalOperations?.length && detail.physicalStatus !== "SCHEMA_APPROVAL_REQUIRED" && <span className="eb-muted">Henüz fiziksel işlem kaydı yok.</span>}
              </div>
            </details>
            <details className="eb-fold" open={openIssues.length > 0}>
              <summary><strong>Kontroller</strong><span>{openIssues.length} açık</span></summary>
              <div className="eb-fold-body">{openIssues.length ? <div className="eb-issues">{openIssues.map((issue) => <div key={issue.id}><AlertTriangle size={17} /><span><strong title={issue.issue_code}>{issueLabel(issue.issue_code)}</strong><small>{issue.message}</small></span>{issue.issue_code==="MANUAL_SOURCE_REVIEW_REQUIRED"&&<>
                  <label className="eb-manual-ack"><input type="checkbox" checked={manualSourceConfirmed}
                    onChange={e=>setManualSourceConfirmed(e.target.checked)}/>
                    Orijinal belgeyi, kalemleri, KDV'yi ve toplamı tek tek kontrol ettim.
                  </label>
                  <button type="button" disabled={!manualSourceConfirmed||Boolean(busy)}
                    onClick={()=>action(`issue-${issue.id}`,()=>resolveEBelgeIssue(id,issue.id,true))}>
                    Manuel Kaynağı Doğrula
                  </button>
                </>}
                {!issue.production_followup && !["MODEL_NOT_FOUND","MODEL_MATCH_REVIEW"].includes(issue.issue_code) && !["ERROR","CRITICAL"].includes(issue.severity) && <button type="button" onClick={() => action(`issue-${issue.id}`, () => resolveEBelgeIssue(id, issue.id))}>Çözüldü</button>}</div>)}</div> : <div className="eb-good"><CheckCircle2 size={17} /> Açık sorun yok.</div>}</div>
            </details>
            <details className="eb-fold">
              <summary><strong>Fatura – İrsaliye Bağı</strong><span>{relationCount}</span></summary>
              <div className="eb-fold-body">{relationCount ? <div className="eb-relations">{detail.relations.map((row) => <div key={row.id}><Link2 size={16} /><span>{row.related_document_no || row.related_document_id}</span><small>{row.relation_type}</small></div>)}</div> : <span className="eb-muted">Henüz bağlı irsaliye/fatura yok.</span>}</div>
            </details>

          </div>
        </div>
      </>}
    </section>
    {pdfPreview && <div className="eb-inline-pdf-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPdfPreview(null); }}>
      <section className="eb-inline-pdf-panel" role="dialog" aria-modal="true" aria-label="Belge PDF önizleme">
        <header><div><strong>{pdfPreview.fileName}</strong><small>Orijinal belge, KY ERP ekranından ayrılmadan görüntülenir.</small></div>
          <button type="button" onClick={() => setPdfPreview(null)} aria-label="PDF önizlemeyi kapat"><X size={20}/></button></header>
        <iframe title={`PDF: ${pdfPreview.fileName}`} src={pdfPreview.url} />
        <footer><span>PDF görüntüleyicisinin yazdır ve indir araçlarını kullanabilirsiniz.</span>
          <button type="button" onClick={() => window.open(pdfPreview.url, "_blank", "noopener,noreferrer")}>Yeni Sekmede Aç</button>
          <button type="button" onClick={() => setPdfPreview(null)}>Kapat</button>
        </footer>
      </section>
    </div>}
    {finalConfirmOpen && detail && <div className="eb-submodal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setFinalConfirmOpen(false); }}>
      <section className="eb-submodal eb-final-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="eb-final-confirm-title">
        <header>
          <div><small>{financialDocument?"MUHASEBEYE KAYIT ÖNCESİ":"İRSALİYE İŞLEM ÖNCESİ"}</small><h3 id="eb-final-confirm-title">{financialDocument?"Son Onay / İşlem Özeti":"İrsaliye / Fiziksel İşlem Özeti"}</h3></div>
          <button type="button" disabled={Boolean(busy)} onClick={() => setFinalConfirmOpen(false)} aria-label="Kapat"><X size={18} /></button>
        </header>
        <div className="eb-final-confirm-body">
          <p>{financialDocument?"Bu işlem belgeyi muhasebeleştirir ve uygun stok/LOT hareketlerini oluşturabilir.":"Bu işlem irsaliyenin ERP işlemini tamamlar; uygun gelen irsaliyede fiziksel stok/LOT hareketi oluşturabilir. Fatura, cari veya KDV mali kaydı oluşturmaz; gelen irsaliye iç onayından ayrıdır."} Resmî e-Belge gönderimi değildir. Bilgileri kontrol edin.</p>
          <dl>
            <div><dt>Belge / Tür</dt><dd>{detail.document_no || "Belge No Yok"} · {typeLabel(detail.document_type)}</dd></div>
            <div><dt>Firma / Cari</dt><dd>{detail.party_name || "Eşleşmedi"}</dd></div>
            <div><dt>Yön</dt><dd>{detail.direction === "OUTGOING" ? "Giden" : "Gelen"}</dd></div>
            {financialDocument&&<div><dt>Tutar / KDV</dt><dd>{money(detail.payable_total, detail.currency)} · KDV {money(detail.tax_total, detail.currency)}</dd></div>}
            <div><dt>Kalem / Açık kontrol</dt><dd>{detail.lines?.length || 0} kalem · {openIssues.length} açık kontrol</dd></div>
          </dl>
          {supplierPhysicalInvoice && <label className="eb-final-acknowledge"><input type="checkbox" checked={finalPhysicalReceived} onChange={(event) => setFinalPhysicalReceived(event.target.checked)} disabled={Boolean(busy)} /> Ürünleri fiziksel olarak teslim aldım; bu alış faturasındaki ürün ve LOT bilgileriyle Boyahane/Stok girişi oluşturulsun. İrsaliye ayrıca gelirse aynı miktar ikinci kez eklenmesin.</label>}
          <label className="eb-final-acknowledge"><input type="checkbox" checked={finalAcknowledged} onChange={(event) => setFinalAcknowledged(event.target.checked)} disabled={Boolean(busy)} /> {financialDocument?"Belgenin cari, kalem, LOT ve tutar bilgilerini inceledim; muhasebeleştirmeyi açıkça onaylıyorum.":"İrsaliyenin cari, kalem, miktar ve LOT bilgilerini inceledim; bu ERP/fiziksel işlemi açıkça onaylıyorum."}</label>
          {error && <p role="alert" className="eb-final-error">{error}</p>}
        </div>
        <footer>
          <button type="button" disabled={Boolean(busy)} onClick={() => setFinalConfirmOpen(false)}>Vazgeç</button>
          <button type="button" className="eb-primary" disabled={Boolean(busy) || !finalAcknowledged} onClick={confirmFinancialPosting}>{busy === "final" ? "Kaydediliyor..." : detail.status === "FINALIZE_RETRY" ? "Onayla ve Yeniden Dene" : financialDocument?"Onayla ve Muhasebeleştir":"İrsaliye İşlemini Onayla"}</button>
        </footer>
      </section>
    </div>}
    {editing && <div className="eb-submodal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setEditing(false); }}>
      <section className="eb-submodal eb-doc-edit-modal">
        <header><div><small>BELGE İŞLEMİ</small><h3>Belge Bilgilerini Düzenle</h3></div><button type="button" onClick={() => setEditing(false)}><X size={18} /></button></header>
        <div className="eb-edit-grid">
          <label>Belge No<input value={editForm.documentNo} onChange={(e) => setEditForm((v) => ({ ...v, documentNo: e.target.value }))} /></label>
          <label>Belge Tarihi<input type="date" value={editForm.issueDate} onChange={(e) => setEditForm((v) => ({ ...v, issueDate: e.target.value }))} /></label>
          <label>Vade Tarihi<input type="date" value={editForm.dueDate} onChange={(e) => setEditForm((v) => ({ ...v, dueDate: e.target.value }))} /></label>
          <label>Para Birimi<input value={editForm.currency} maxLength={3} onChange={(e) => setEditForm((v) => ({ ...v, currency: e.target.value.toUpperCase() }))} /></label>
          <label>Yön<select value={editForm.direction} onChange={(e) => setEditForm((v) => ({ ...v, direction: e.target.value }))}><option value="INCOMING">Gelen</option><option value="OUTGOING">Giden</option></select></label>
          <label>Belge Türü<select value={editForm.documentType} onChange={(e) => setEditForm((v) => ({ ...v, documentType: e.target.value }))}><option value="FATURA">Fatura</option><option value="IRSALIYE">İrsaliye</option></select></label>
          <label className="eb-edit-note">Not<textarea value={editForm.note} onChange={(e) => setEditForm((v) => ({ ...v, note: e.target.value }))} rows={3} /></label>
        </div>
        <footer><button type="button" onClick={() => setEditing(false)}>Vazgeç</button><button type="button" className="eb-primary" disabled={Boolean(busy)} onClick={saveDocument}>{busy === "edit" ? <LoaderCircle className="eb-spin" size={16} /> : <Save size={16} />} Kaydet</button></footer>
      </section>
    </div>}

    {companyOpen && <div className="eb-submodal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setCompanyOpen(false); }}>
      <section className="eb-submodal eb-company-modal">
        <header><div><small>CARİ İŞLEMİ</small><h3>Cari Eşleştir</h3></div><button type="button" onClick={() => setCompanyOpen(false)}><X size={18} /></button></header>
        <div className="eb-company-match eb-company-match-modal"><input autoFocus value={companyQuery} onChange={(event) => setCompanyQuery(event.target.value)} placeholder="Firma adı veya VKN yazın" />
          {companies.length > 0 && <div>{companies.map((row) => <button key={row.id} type="button" onClick={async () => { await action("company", () => updateEBelge(id, { partyCompanyId: row.id })); setCompanyOpen(false); }}><span>{row.name}</span><small>{row.tax_no || "VKN yok"}</small></button>)}</div>}
        </div>
      </section>
    </div>}
  </div>;
}

function CompanyBrowserExistingOperations({folded,children,label="Mevcut belge listesi ve muhasebe işlemleri"}){return folded?<details className="cdb-legacy"><summary>{label}</summary>{children}</details>:<>{children}</>;}

export default function EBelgeCenterPage({ activeMainCompany, initialView = "overview", openModule, moduleActionContext }) {
  const allowedViews = ["overview", "incoming", "outgoing", ...Object.keys(FOUR_DOCUMENT_FILTERS), "pool", "matching", "issues", "workflow", "archive", "integrations", "visual-templates", "receive", "invoice-drafts", "dispatch-drafts", "archive-drafts", "file-inbox", "other-documents", "responses", "send-queue", "reports", "directory", "archive-cancel", "create-hub", "smart-center"];
  const view = allowedViews.includes(initialView) ? initialView : "overview";
  const operations=view==="pool";
  const poolViews = useMemo(() => ["incoming", "outgoing", ...Object.keys(FOUR_DOCUMENT_FILTERS), "pool", "matching", "issues", "archive"], []);
  const [pool, setPool] = useState({ items: [], stats: {}, total: 0 });
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState("DATE");
  const [sortDirection, setSortDirection] = useState("DESC");
  const poolRequestSeq = useRef(0);
  const refreshRequestSeq = useRef(0);
  const [dashboard, setDashboard] = useState({ summary: {}, recent: [], verified: false });
  const [integrations, setIntegrations] = useState({ mainCompanySlug:"", providers: [], archive: [], fileHub: [] });
  const integrationRequestSeq = useRef(0);
  const [integrationError,setIntegrationError]=useState("");
  const [lastUpload, setLastUpload] = useState(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("ALL");
  const [documentFamily,setDocumentFamily]=useState("ALL");
  const [reviewOwner,setReviewOwner]=useState("ALL");
  const [statusFilter,setStatusFilter] = useState("ALL");
  const [officialOnly,setOfficialOnly]=useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [matching, setMatching] = useState(false);
  const [companyBatchBusy, setCompanyBatchBusy] = useState(false);
  const companyBatchLock = useRef(false);
  const matchingLock = useRef(false);
  const [matchingConfirmOpen, setMatchingConfirmOpen] = useState(false);
  const [matchingApproved, setMatchingApproved] = useState(false);
  const [matchingReceipt,setMatchingReceipt]=useState(undefined);
  const [matchingReceiptError,setMatchingReceiptError]=useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [autoPdfDocumentId, setAutoPdfDocumentId] = useState("");
  const unreadLock=useRef(false),rowPrintLock=useRef(false),unreadScopeRef=useRef(""),rowActionScopeRef=useRef("");
  const [unreadRunning,setUnreadRunning]=useState(false);
  const [printStatuses,setPrintStatuses]=useState({});
  const [printStatusError,setPrintStatusError]=useState("");
  const [onlyPrintPending,setOnlyPrintPending]=useState(false);
  const [archiveType, setArchiveType] = useState("ALL");
  const [archiveSelectedIds, setArchiveSelectedIds] = useState([]);
  const [bulkIds,setBulkIds]=useState([]);
  const [bulkPlan,setBulkPlan]=useState(null);
  const [bulkConfirmed,setBulkConfirmed]=useState(false);
  const [bulkRunning,setBulkRunning]=useState(false);
  const [bulkResult,setBulkResult]=useState(null);
  const [bulkResultOpen,setBulkResultOpen]=useState(false);
  const [approvalView,setApprovalView]=useState("READY");
  const [resultFilter,setResultFilter]=useState("REVIEW");
  const [operationBusy,setOperationBusy]=useState(false);
  const [operationModal,setOperationModal]=useState("");
  const [draftRequest,setDraftRequest]=useState(null);
  const operationLock=useRef(false);
  const bulkLock=useRef(false);
  const bulkAlive=useRef(true);
  useEffect(()=>{bulkAlive.current=true;return()=>{bulkAlive.current=false}},[]);

  const [archiveQueue, setArchiveQueue] = useState({ items: [], index: 0 });
  const mainCompanySlug=canonicalCompanySlug(activeMainCompany);

  const scopedReview=view==="issues"?"DOCUMENT":view==="matching"?"MATCHING":operations?(operationReviewOwners[filter]||"ALL"):reviewOwner;
  const effectiveFilter=view==="review-documents"&&approvalView==="REVIEW"?"FINANCE_REVIEW":view==="review-documents"&&approvalView==="BLOCKED"?"FINANCE_PENDING":view==="review-documents"&&approvalView==="POSTED"?"FINANCE_HISTORY":FOUR_DOCUMENT_FILTERS[view]||(
   view==="matching"?"MATCHING_WAIT":view==="issues"?"ISSUE":view==="archive"?archiveType:view==="pool"?(operationReviewOwners[filter]?"ALL":filter==="HISTORY"?"FINANCE_HISTORY":filter):"ALL");
  const direction = view === "incoming" ? "INCOMING" : view === "outgoing" ? "OUTGOING" : undefined;
  const incomingPrintView=view==="incoming-invoices"||(operations&&documentFamily==="INCOMING_INVOICE");
  const params = useMemo(()=>({
    mainCompanySlug,filter:effectiveFilter,direction,q:query,from,to,status:statusFilter,page,pageSize:50,sortBy,sortDirection,reviewOwner:scopedReview,
    ...(operations?{documentFamily}:{}),
    ...(officialOnly?{officialOnly:true}:{}),
    ...(view==="archive"?{dateScope:"ARCHIVE"}:{}),
    ...(view.startsWith("unread-")?{readStatus:"UNREAD"}:{}),
    ...((incomingPrintView||(view==="archive"&&archiveType==="INCOMING_INVOICE"))&&onlyPrintPending?{printStatus:"PENDING"}:{})
  }),[mainCompanySlug,direction,effectiveFilter,from,onlyPrintPending,page,query,to,view,statusFilter,sortBy,sortDirection,archiveType,officialOnly,operations,documentFamily,incomingPrintView,scopedReview]);
  const poolQueryKey=JSON.stringify(params);
  const unreadScopeKey=JSON.stringify({...params,page:undefined});
  useEffect(()=>{unreadScopeRef.current=unreadScopeKey;rowActionScopeRef.current=poolQueryKey},[unreadScopeKey,poolQueryKey]);
  const markAllFilteredRead=async()=>{
    if(unreadLock.current||busy||!view.startsWith("unread-")||pool.loadedKey!==poolQueryKey)return;
    unreadLock.current=true;setUnreadRunning(true);setError("");setNotice("");
    const isCurrent=()=>bulkAlive.current&&getApiActiveMainCompanySlug()===mainCompanySlug&&unreadScopeRef.current===unreadScopeKey;
    try{
      const ids=await collectUnreadPlan({params,isCurrent,getPage:p=>getEBelgePool(p,{forceFresh:true})});
      if(!ids.length){setNotice("Bu filtrede okunmamış belge yok.");return;}
      if(!isCurrent()||!window.confirm("Seçili filtredeki "+ids.length+" belge, tüm sayfalar dahil, yalnız sizin hesabınızda okundu işaretlenecek. İrsaliye onayı ve muhasebe kaydı yapılmaz. Devam edilsin mi?"))return;
      const result=await applyUnreadPlan({ids,tenant:mainCompanySlug,isCurrent,write:id=>apiPatch("/e-belge/documents/"+encodeURIComponent(id)+"/read-state",{mainCompanySlug,state:"READ"})});
      if(isCurrent()){setNotice(result.confirmed+"/"+result.total+" belge okundu doğrulandı.");if(result.stopped)setError("İşlem durduruldu; son yanıt belirsiz olabilir. Yeniden işlemden önce listeyi okuyun.");await loadPool();await loadDashboard();}
    }catch(e){if(isCurrent())setError(e.message||"Okunmamış belge kapsamı doğrulanamadı.");}
    finally{unreadLock.current=false;if(bulkAlive.current)setUnreadRunning(false);}
  };
  const openEBelgeTab = useCallback((tabKey) => openModule?.("e-belge", { tabKey }), [openModule]);
  const sortPoolBy = (column) => {
    if (sortBy === column) setSortDirection((old) => old === "ASC" ? "DESC" : "ASC");
    else { setSortBy(column); setSortDirection(column === "DATE" ? "DESC" : "ASC"); }
    setPage(1);
  };
  const renderPoolSort = (label, column) => column ? <span>
    <button type="button" className="eb-sort-header" onClick={() => sortPoolBy(column)}
      aria-label={`${label} sütununu sırala`} aria-pressed={sortBy === column}>
      {label} <span aria-hidden="true">{sortBy === column ? (sortDirection === "ASC" ? "↑" : "↓") : "↕"}</span>
    </button>
  </span> : <span>{label}</span>;

  const loadPool = useCallback(async () => {
    const requestId = ++poolRequestSeq.current;
    let data;
    try{
      data = await getEBelgePool(params,{forceFresh:true});
      if(!Array.isArray(data?.items)||!Number.isSafeInteger(Number(data?.total)))throw Error("Belge listesi doğrulanamadı.");
      if(operations&&documentFamily!=="ALL"&&data.documentFamily!==documentFamily)throw Error("Belge türü sunucuda doğrulanamadı; liste gösterilmedi.");
      if((params.reviewOwner!=="ALL"||["FINANCE_HISTORY","FINANCE_PENDING","FINANCE_REVIEW","APPROVAL_WAIT"].includes(params.filter))&&(data.reviewOwner!==params.reviewOwner||data.filterKey!==params.filter||canonicalCompanySlug(data.mainCompanySlug)!==mainCompanySlug))throw Error("Belge kontrol kapsamı sunucuda doğrulanamadı; liste gösterilmedi.");
    }catch(e){if(requestId===poolRequestSeq.current)setPool(old=>({...old,items:[],total:0,loadedKey:""}));throw e}
    if (requestId !== poolRequestSeq.current) return;
    const maxPage = Math.max(1, Math.ceil(Number(data?.total || 0) / Math.max(1, Number(data?.pageSize || 50))));
    if (page > maxPage) {
      setPage(maxPage);
      return;
    }
    setPool({...data,loadedKey:poolQueryKey});
    if(incomingPrintView||view==="archive"){
      const ids=(data?.items||[])
        .filter(row=>incomingPrintView||isIncomingAccountingInvoice(row))
        .map(row=>row.id).filter(Boolean);
      if(ids.length){
        try{
          const response=await getEBelgeAccountingPrintStatuses(ids,mainCompanySlug);
          if(requestId===poolRequestSeq.current){
            setPrintStatuses(response?.statuses||{});
            setPrintStatusError("");
          }
        }catch(e){
          if(requestId===poolRequestSeq.current){
            setPrintStatuses({});
            setPrintStatusError(e?.message||"Muhasebe çıktı durumları okunamadı.");
          }
        }
      }else if(requestId===poolRequestSeq.current){setPrintStatuses({});setPrintStatusError("")}
    }
  }, [page, params, mainCompanySlug, view, poolQueryKey, operations, documentFamily, incomingPrintView]);

  const dashboardRequestSeq = useRef(0);
  const loadDashboard = useCallback(async () => {
    const seq = ++dashboardRequestSeq.current;
    try {
      const data = await getEBelgeDashboard({ mainCompanySlug, today: today(), monthStart: monthStart() });
      if (seq !== dashboardRequestSeq.current) return;
      if(!data?.summary || !Array.isArray(data.recent))throw new Error("Belge özeti doğrulanamadı.");
      if(data.mainCompanySlug && canonicalCompanySlug(data.mainCompanySlug)!==mainCompanySlug)throw new Error("Belge özeti firma kapsamı uyuşmuyor.");
      setDashboard({...data,verified:true});
    } catch(e) {
      if(seq!==dashboardRequestSeq.current)return;
      setDashboard({summary:{},recent:[],verified:false});
      throw e;
    }
  }, [mainCompanySlug]);

  const loadIntegrations = useCallback(async () => {
    const seq=++integrationRequestSeq.current;
    if(!mainCompanySlug)return;
    setIntegrationError("");
    try{
      const data = await getEBelgeIntegrations(mainCompanySlug);
      if(seq!==integrationRequestSeq.current)return;
      if(String(data?.mainCompanySlug||"")!==String(mainCompanySlug)||!Array.isArray(data.providers))throw new Error("Entegrasyon durumunun firma kapsamı doğrulanamadı.");
      setIntegrations({...data,mainCompanySlug});
      if(data.providers.some(p=>p.status==="CHECK_UNAVAILABLE"))setIntegrationError("İşNet oturum durumu geçici olarak doğrulanamadı. Entegrasyon seçimi bundan bağımsızdır.");
    }catch(e){if(seq===integrationRequestSeq.current){
      setIntegrations({mainCompanySlug:"",providers:[],archive:[],fileHub:[]});
      const id=e?.payload?.error?.details?.requestId||"";
      setIntegrationError("Entegrasyon durumu okunamadı; firma bağlantı listesi ayrı doğrulanıyor."+(id?" · İstek: "+id:""));
    }}
  }, [mainCompanySlug]);

  const refreshCurrent = useCallback(async () => {
    const refreshId=++refreshRequestSeq.current;
    if (!activeMainCompany?.slug && !activeMainCompany?.id) {
      setPool({ items: [], stats: {}, total: 0 });
      setDashboard({ summary: {}, recent: [], verified: false });
      setIntegrations({ providers: [], archive: [], fileHub: [] });
      setError("e-Belge için ana firma seçin.");
      return;
    }
    if (poolViews.includes(view)&&from && to && from > to) {
      setError("Bitiş tarihi başlangıç tarihinden önce olamaz.");
      return;
    }
    if (["workflow", "visual-templates", "receive", "invoice-drafts", "dispatch-drafts", "archive-drafts", "file-inbox", "other-documents", "responses", "send-queue", "reports", "directory", "archive-cancel", "create-hub", "smart-center"].includes(view)) {setError("");setBusy(false);return;}
    setBusy(true);
    setError("");
    try {
      if (view === "overview") await loadDashboard();
      else if (poolViews.includes(view)) await loadPool();
      else if (view === "integrations") await loadIntegrations();
    } catch (e) {
      if(refreshId!==refreshRequestSeq.current)return;
      const requestId=e?.payload?.error?.requestId||e?.payload?.error?.details?.requestId||"";
      const errorCode=e?.payload?.error?.code||e?.code||"";
      setError((e?.message || "e-Belge verileri yüklenemedi.")+(errorCode?" · "+errorCode:"")+(requestId?" · İstek: "+requestId:""));
    } finally {
      if(refreshId===refreshRequestSeq.current)setBusy(false);
    }
  }, [activeMainCompany?.slug, activeMainCompany?.id, from, to, loadDashboard, loadIntegrations, loadPool, poolViews, view]);

  useEffect(() => {
    setPage(1);
    setStatusFilter("ALL");
    setFrom("");setTo("");setOfficialOnly(false);
    setMatchingConfirmOpen(false);
    setMatchingApproved(false);
  }, [view, activeMainCompany?.slug, activeMainCompany?.id]);
  useEffect(() => {
    poolRequestSeq.current += 1;
    integrationRequestSeq.current += 1;
    setIntegrationError("");
    setPool({ items: [], stats: {}, total: 0 });
    setDashboard({ summary: {}, recent: [], verified: false });
    setIntegrations({ providers: [], archive: [], fileHub: [] });
    setSelectedId("");
    setArchiveQueue({items:[],index:0});setArchiveSelectedIds([]);setAutoPdfDocumentId("");
    setPrintStatuses({});setPrintStatusError("");setOnlyPrintPending(false);
    setLastUpload(null);
    setQuery("");
  }, [activeMainCompany?.slug, activeMainCompany?.id]);
  useEffect(() => { void refreshCurrent(); return () => { refreshRequestSeq.current += 1; poolRequestSeq.current += 1; dashboardRequestSeq.current += 1; integrationRequestSeq.current += 1; }; }, [refreshCurrent, activeMainCompany?.slug, activeMainCompany?.id]);
  useEffect(() => {
    if (moduleActionContext?.targetModule !== "e-belge" || !moduleActionContext?.documentId) return;
    setSelectedId(String(moduleActionContext.documentId));
  }, [moduleActionContext?.nonce, moduleActionContext?.documentId, moduleActionContext?.targetModule]);
  useEffect(() => {
    const params=new URLSearchParams(window.location.search);
    const id=params.get("documentId")||"";
    if(mainCompanySlug && params.get("firma")===mainCompanySlug && /^[a-f0-9-]{36}$/i.test(id))setSelectedId(id);
  },[mainCompanySlug,view]);

  useEffect(()=>{
    const targetByView={"incoming-invoices":"gelen-faturalar","unread-invoices":"okunmamis-faturalar","outgoing-invoices":"giden-faturalar","incoming-dispatches":"gelen-irsaliyeler","unread-dispatches":"okunmamis-irsaliyeler","outgoing-dispatches":"giden-irsaliyeler","outgoing-archive":"earchive-out","matching":"eslestirmeler","issues":"onay-sorunlar","review-documents":"muhasebe-onayi","missing-originals":"eksik-orijinaller"};
    if(moduleActionContext?.targetModule!=="e-belge"||moduleActionContext?.dashboardMetric!==true||targetByView[view]!==moduleActionContext.targetTab)return;
    setFrom(moduleActionContext.from||"");setTo(moduleActionContext.to||"");setOfficialOnly(true);setPage(1);setQuery("");setStatusFilter("ALL");setOnlyPrintPending(false);
  },[moduleActionContext?.nonce,view]); // eslint-disable-line react-hooks/exhaustive-deps

  // The click is the user's explicit approval. The backend still requires
  // authenticated tenant-scoped MUHASEBE create rights and validated UBL XML.
  const runVerifiedCompanyRecovery = async () => {
    if(companyBatchLock.current || busy || companyBatchBusy||!mainCompanySlug)return;
    companyBatchLock.current=true;setCompanyBatchBusy(true);setError("");setNotice("");
    let cursor=null,hasMore=true,processed=0,created=0,linked=0,review=0,routing=0,failed=0;
    try{
      for(let batch=0;batch<8 && hasMore;batch+=1){
        if(getApiActiveMainCompanySlug()!==mainCompanySlug)throw Error("Ana firma değişti; kalan partiler gönderilmedi.");
        const result=await recoverVerifiedEBelgeCompaniesBatch(cursor,mainCompanySlug);
        if(getApiActiveMainCompanySlug()!==mainCompanySlug)return;
        processed+=Number(result?.scanned||0);
        created+=Number(result?.created||0);
        linked+=Number(result?.linked||0);
        review+=Number(result?.reviewRequired||0);
        routing+=Number(result?.routingReview||0);
        failed+=Number(result?.errors||0);
        hasMore=Boolean(result?.hasMore && result?.nextCursor);
        cursor=result?.nextCursor||null;
        if(!Number(result?.scanned))break;
      }
      setNotice(`XML firma kontrolü: ${processed} belge tarandı; ${created} yeni cari kartı açıldı, ${linked} belge eşleşti. ${review} belge kimlik kontrolü, ${routing} ürün/LOT kontrolü bekliyor.${failed?` ${failed} kaynak okunamadı; belge havuzunda kaldı.`:""}${hasMore?" Kalan kayıtlar için işlemi tekrar çalıştırın.":""} Kesin muhasebe kaydı veya ödeme yapılmadı.`);
      if(view==="overview")await loadDashboard();else if(poolViews.includes(view))await loadPool();
      window.dispatchEvent(new CustomEvent("kyerp:accounting-refresh",{detail:{source:"e-belge",action:"xml-company-recovery"}}));
    }catch(e){
      setError(`XML cari eşleştirmesi kısmen tamamlanmış olabilir (${linked} belge). Mükerrer açmadan güncel listeyi kontrol edin: ${e?.message||"İşlem tamamlanamadı."}`);
    }finally{companyBatchLock.current=false;setCompanyBatchBusy(false)}
  };

  useEffect(()=>{
    if(!mainCompanySlug||(!matchingConfirmOpen&&!["pool","matching","issues"].includes(view)))return;
    let live=true;
    setMatchingReceipt(undefined);setMatchingReceiptError("");
    getEBelgeMatchingJob(mainCompanySlug).then(value=>{if(live)setMatchingReceipt(value)}).catch(()=>{if(live)setMatchingReceiptError("Önceki işlem makbuzu okunamadı. Yeni eşleştirme başlatılmayacak.")});
    return()=>{live=false};
  },[matchingConfirmOpen,mainCompanySlug,view]);
  const closeMatchingReview=async()=>{
    if(matching||matchingLock.current||matchingReceipt?.state!=="REVIEW_REQUIRED"||!matchingReceipt.mayCloseReview)return;
    if(!window.confirm("Belirsiz belgeyi ve kayıtlarını kontrol ettiğinizi onaylayın. Yalnız eski makbuz kapatılır; belge işlenmez, eşleştirme veya muhasebeleştirme yapılmaz."))return;
    matchingLock.current=true;setMatching(true);setMatchingReceiptError("");
    try{await closeEBelgeMatchingReview(mainCompanySlug,matchingReceipt);const receipt=await getEBelgeMatchingJob(mainCompanySlug);if(getApiActiveMainCompanySlug()===mainCompanySlug){setMatchingReceipt(receipt);setMatchingApproved(false)}}
    catch{if(getApiActiveMainCompanySlug()===mainCompanySlug)setMatchingReceiptError("İnceleme kapanışı doğrulanamadı. Önce güncel makbuzu okuyun.")}
    finally{matchingLock.current=false;setMatching(false)}
  };
  const prepareOperationPlan=async(excludedIds=[])=>{
    if(operationLock.current||bulkLock.current||getApiActiveMainCompanySlug()!==mainCompanySlug)return;
    operationLock.current=true;setOperationBusy(true);setError("");setNotice("");
    try{
      const items=await collectOperationPlan({tenant:mainCompanySlug,currentTenant:getApiActiveMainCompanySlug,isActive:()=>bulkAlive.current,excludedIds,getPage:params=>getEBelgePool(params,{forceFresh:true})});
      if(!items.length){setNotice("Kesin kayda hazır gider faturası bulunmadı. Yalnız kalan gerçek kontrolleri inceleyin.");return}
      setBulkConfirmed(false);setBulkPlan({tenant:mainCompanySlug,items,scope:"ALL_COMPANY"});
    }catch(e){setError(e?.message||"Onay listesi doğrulanamadı; mali kayıt yapılmadı.")}
    finally{operationLock.current=false;if(bulkAlive.current)setOperationBusy(false)}
  };
  const runMatching = async () => {
    if ((!matchingConfirmOpen && matchingReceipt?.state!=="RUNNING") || (!matchingApproved && matchingReceipt?.state!=="RUNNING") || matching || matchingLock.current || matchingReceipt===undefined || matchingReceiptError || ["REVIEW_REQUIRED","IN_PROGRESS"].includes(matchingReceipt?.state)) return;
    matchingLock.current = true;
    setMatching(true);
    setError("");
    setNotice("");
    try {
      const result = await reconcileAllEBelge(mainCompanySlug,{observedJob:matchingReceipt,onProgress:value=>{if(getApiActiveMainCompanySlug()===mainCompanySlug)setMatchingReceipt(value)}});
      if(getApiActiveMainCompanySlug()!==mainCompanySlug)return;
      const checked = Number(result?.completed || 0);
      const responses = Array.isArray(result?.results) ? result.results : [];
      const failed = responses.filter((row) => row?.status === "ERROR" || row?.ok === false || Boolean(row?.error)).length;
      if(!result)throw Error("Makbuz doğrulanamadı. Yeni işlem göndermeden önce durumu okuyun.");
      const refreshed=await getEBelgeMatchingJob(mainCompanySlug).catch(()=>result);
      if(getApiActiveMainCompanySlug()!==mainCompanySlug)return;
      setMatchingReceipt(refreshed);
      setNotice(`${checked}/${result.total} belge ele alındı. ${result.remaining} kayıt kaldı. ${failed ? `${failed} belge ayrı incelemede. ` : ""}${result.state==="COMPLETE"?"Sıra tamamlandı; hatalı belgeler muhasebeleştirilmedi.": "Mevcut makbuzdan devam edin."}`);
      setMatchingConfirmOpen(false);
      setMatchingApproved(false);
      await loadPool();
      window.dispatchEvent(new CustomEvent("kyerp:accounting-refresh", { detail: { source: "e-belge", action: "matching" } }));
      if(operations&&result.state==="COMPLETE"&&!result.transportUncertain&&refreshed?.jobId===result.jobId&&refreshed?.state==="COMPLETE"){
        await prepareOperationPlan(responses.filter(row=>row.status==="ERROR"||row.ok===false||row.error).map(row=>row.documentId));
      }
    } catch (e) {
      setMatchingConfirmOpen(false);
      setMatchingApproved(false);
      setError(e?.message || "Toplu eşleştirme sonucu belirsiz olabilir; tekrarlamadan önce kayıtları kontrol edin.");
    } finally {
      matchingLock.current = false;
      setMatching(false);
    }
  };

  const handleUploaded = async (result) => {
    setLastUpload(result || {});
    window.dispatchEvent(new CustomEvent("kyerp:accounting-refresh", { detail: { source: "e-belge", action: "upload" } }));
    try { await loadPool(); } catch { /* Yükleme başarılıysa liste yenileme ikincil kalır. */ }
  };

  const poolDataReady=pool.loadedKey===poolQueryKey;
  const rows = useMemo(() => {
    const allRows = poolDataReady?pool.items||[]:[];
    if (view === "incoming") return allRows.filter((row) => String(row.direction || "INCOMING").toUpperCase() !== "OUTGOING");
    if (view === "outgoing") return allRows.filter((row) => String(row.direction || "").toUpperCase() === "OUTGOING");
    return allRows;
  }, [pool.items, view,poolDataReady]);
  const companyName = activeMainCompany?.name || activeMainCompany?.title || activeMainCompany?.slug || "Ana firma seçilmedi";
  const providers = [...(integrations.mainCompanySlug===mainCompanySlug?(integrations.providers || []):[])].sort((a, b) => String(a.label || a.key || "").localeCompare(String(b.label || b.key || ""), "tr"));
  const viewMeta = {
    "create-hub": ["e-Belge Oluştur", "Tek editör · kaynak belge · firma ve sağlayıcı yeteneği."],
    "smart-center": ["Akıllı Taslaklar ve Öneriler", "Komuttan taslağa · kayıtlı bilgiler ve istisnalar."],
    receive: ["İşNet ve Dosya Aktarımı", "Entegrasyon kaynaklarından belge aktarın veya orijinal XML/PDF dosyalarını Belge Havuzu üzerinden yükleyin."],
    "invoice-drafts": ["Fatura Taslakları", "Tek veri girişi · kaydet · kontrol et. Resmî gönderim ayrı kabul gerektirir."],
    "dispatch-drafts": ["İrsaliye Taslakları", "Sevk kalemleri ve teslim bilgilerini hazırlayın."],
    overview: ["Genel Bakış (Özet)", "Günlük e-Belge işlemleri ve muhasebe kontrol merkezi."],
    "outgoing-archive":["Giden e-Arşiv","Mevcut kayıtlı e-Arşiv belgeleri · orijinal XML/PDF ve durum."],
    "review-documents":["Muhasebe Onayı Bekleyenler","Yalnız gelen ve giden faturalar. İrsaliye işlemleri ve resmî gönderim ayrıdır."],
    "missing-originals":["Eksik XML / PDF","Orijinal XML veya PDF ilişkisi bulunmayan kayıtlar."],
    "archive-drafts":["e-Arşiv Taslakları","Ortak fatura motorundaki e-Arşiv taslakları."],
    "file-inbox":["Dosya Kutusu","Firma dosya bağlantılarındaki girişler ve aktarım durumları."],
    "other-documents":["Diğer e-Belgeler","Firma sağlayıcı yetenekleri."],
    responses:["Belge Yanıtları","Resmî yanıt servisi kabulü."],
    "send-queue":["Gönderim Takibi","Resmî gönderim ve sonuç servislerinin kabul durumu."],
    reports:["Raporlar","Ortak belge kayıtları ve muhasebe raporları."],
    directory:["Cari / Ürün / Adres","KYERP kayıtları ve sağlayıcı eşleştirme."],
    "archive-cancel":["İptal ve İtirazlar","e-Arşiv resmî iptal ve itiraz servisi."],
    incoming: ["Gelen Belgeler", "Tedarikçi faturaları ve müşteri/tedarikçi irsaliyelerini tek canonical havuzdan yönetin."],
    "unread-invoices":["Okunmamış Faturalar","Kullanıcıya özel okunma durumu."],
    "unread-dispatches":["Okunmamış İrsaliyeler","Kullanıcıya özel okunma durumu."],
    "incoming-invoices":["Gelen Faturalar","Tedarikçi faturaları · gider kalemleri · muhasebe tek çıktı kontrolü."],
    "incoming-dispatches":["Gelen İrsaliyeler","Müşteriden gelen irsaliyeler ve model bağlantılarını takip edin."],
    "outgoing-dispatches":["Giden İrsaliyeler","Üretim ve model bazında giden irsaliyeleri izleyin."],
    "outgoing-invoices":["Giden Faturalar","Satış faturalarını, ilgili irsaliyeyi ve Outlook işlemlerini izleyin."],
    outgoing: ["Giden Belgeler", "Bizim faturalarımızı ve irsaliyelerimizi kaynak sağlayıcıdan bağımsız tek listede izleyin."],
    pool: ["Belge Havuzu", "XML, PDF ve görselleri yükleyin; belgeyi, firmayı, kalemleri ve dosyaları tek canonical kayıt üzerinden yönetin."],
    matching: ["Belge Eşleştirme", "Fatura–irsaliye, firma, ürün ve LOT eşleşmesi bekleyen kayıtları sonuçlandırın."],
    issues: ["Belge Kontrol ve Onay", "Yalnız açık belge hataları. Üretim, ürün/LOT, eşleştirme ve Drive ayrı takip edilir."],
    workflow: ["Sevk ve Faturalandırma", "Müşteri irsaliyesi → model → bizim irsaliye → fatura zincirini canonical belgeler üzerinden izleyin."],
    archive: ["Belge Arşivi ve Çıktılar", "Gelen/giden fatura ve irsaliyeleri seçin; orijinal PDF’leri sıra ile açın ve çıktı durumlarını izleyin."],
    integrations: ["Entegrasyon Yönetimi", "İşNet ve diğer sağlayıcı bağlantılarını e-Belge adaptörü olarak yönetin; ana belge gerçeği sağlayıcıdan bağımsız kalsın."],
    "visual-templates": ["Belge Şablonları", "Düzenleyen VKN/TCKN ve belge türüne göre XML + orijinal PDF örneğini tanıtın; şablonu düzenleyip sonraki XML'lere uygulayın."],
  }[view];
  const poolTitle = operations?(OPERATION_FAMILIES.find(([key])=>key===documentFamily)?.[1]||"Belgeler"):viewMeta[0];
  const poolHint = viewMeta[1];
  const showPool = poolViews.includes(view);
  const documentNavFamily = DOCUMENT_NAV_FAMILIES.find(family => family.tabs.some(([key]) => key === view));
  const pageCount = Math.max(1, Math.ceil(Number(poolDataReady?pool.total||0:0) / Math.max(1, Number(pool.pageSize || 50))));
  const pageSelected = rows.filter(row => archiveSelectedIds.includes(row.id));
  const bulkCandidates=operations?[...approvalSnapshot(rows),...approvalSnapshot(rows,true)]:approvalSnapshot(rows,approvalView==="REVIEW");
  const bulkSelected=bulkCandidates.filter(row=>bulkIds.includes(row.id));
  useEffect(()=>{setBulkIds([]);setBulkPlan(null);setBulkConfirmed(false);setBulkResult(null);setBulkResultOpen(false);setApprovalView("READY");setOperationModal("");setDraftRequest(null);setFilter("ALL");setDocumentFamily("ALL");setReviewOwner("ALL")},[mainCompanySlug,view]);
  useEffect(()=>{setBulkIds([])},[page,query,from,to,statusFilter,sortBy,sortDirection,approvalView,filter,documentFamily,onlyPrintPending,reviewOwner]);
  const runBulkApproval=async()=>{
    if(bulkLock.current||!bulkPlan||!bulkConfirmed||bulkPlan.tenant!==mainCompanySlug||getApiActiveMainCompanySlug()!==mainCompanySlug)return;
    bulkLock.current=true;setBulkRunning(true);setBulkResult({tenant:mainCompanySlug,total:bulkPlan.items.length,results:[]});
    try{
      const results=await runApprovalBatch(bulkPlan.items,{tenant:bulkPlan.tenant,currentTenant:getApiActiveMainCompanySlug,finalize:finalizeEBelge,read:getEBelgeDetail,isActive:()=>bulkAlive.current,onProgress:results=>{if(bulkAlive.current&&getApiActiveMainCompanySlug()===bulkPlan.tenant)setBulkResult({tenant:bulkPlan.tenant,total:bulkPlan.items.length,results})}});
      if(bulkAlive.current&&getApiActiveMainCompanySlug()===bulkPlan.tenant){
        setBulkResult({tenant:bulkPlan.tenant,total:bulkPlan.items.length,results});
        setBulkPlan(null);setBulkConfirmed(false);setBulkIds([]);setResultFilter(results.some(r=>r.state==="REVIEW")?"REVIEW":results.some(r=>r.state==="UNKNOWN")?"UNKNOWN":"POSTED");setBulkResultOpen(true);
        try{await loadPool()}catch{setError("Kayıt sonuçları alındı; liste yenilenemedi. Güncelle düğmesini kullanın.")}
        window.dispatchEvent(new CustomEvent("kyerp:accounting-refresh",{detail:{source:"e-belge",action:"bulk-finalize"}}));
      }
    }finally{bulkLock.current=false;if(bulkAlive.current)setBulkRunning(false)}
  };
  const beginArchiveQueue = () => {
    if (!pageSelected.length) return;
    const items = pageSelected.map(row => ({ id: row.id, documentNo: row.document_no }));
    setArchiveQueue({ items, index: 0 });
    setSelectedId(items[0].id);
    setAutoPdfDocumentId(items[0].id);
  };
  const closeArchiveDocument = () => {
    if (archiveQueue.items.length && archiveQueue.index < archiveQueue.items.length - 1) {
      const index = archiveQueue.index + 1;
      setArchiveQueue(current => ({ ...current, index }));
      const id = archiveQueue.items[index].id;
      setSelectedId(id); setAutoPdfDocumentId(id);
    } else {
      setArchiveQueue({ items: [], index: 0 });
      setSelectedId(""); setAutoPdfDocumentId("");
    }
  };
  useEffect(() => {
    setArchiveSelectedIds([]);
    setArchiveQueue({ items: [], index: 0 });
  }, [mainCompanySlug, view, archiveType, query, from, to, statusFilter, page, sortBy, sortDirection]);


  const operationDisabled=busy||matching||companyBatchBusy||bulkRunning||operationBusy||Boolean(bulkPlan)||matchingConfirmOpen||Boolean(operationModal);
  const chooseOperationFilter=key=>{setFilter(key);setStatusFilter("ALL");setPage(1);setBulkIds([])};
  const chooseDocumentFamily=key=>{setDocumentFamily(key);setOnlyPrintPending(false);setPrintStatuses({});setPrintStatusError("");setPage(1);setBulkIds([])};
  const openDraft=(kind)=>{setDraftRequest({nonce:crypto.randomUUID(),targetModule:"e-belge",targetTab:kind==="INVOICE"?"fatura-taslaklari":"irsaliye-taslaklari",createDraft:true});setOperationModal(kind)};
  return <section className={"eb-page"+(view==="overview"?" eb-overview-compact":"")+(operations?" eb-operation-center":"")+(["incoming-invoices","outgoing-invoices","incoming-dispatches","outgoing-dispatches"].includes(view)?" eb-company-browser-route":"")}>
    <div className="eb-company-context" aria-label={`Belge sahibi: ${companyName}`}><span>Belge sahibi</span><strong>{companyName}</strong></div>

    {view !== "integrations" && <div className="eb-hero">
      <div>
        <span className="eb-kicker">KYERP · e-Belge Yönetimi</span>
        <h2>{operations?"e-Belge İşlem Merkezi":viewMeta[0]}</h2>
        <p>{operations?"Kontrol, eşleştirme ve kesin muhasebe kaydı tek merkezde.":viewMeta[1]}</p>
      </div>
      <div className="eb-hero-actions">
        {operations?<><button type="button" className="eb-primary" disabled={operationDisabled} onClick={()=>{setMatchingApproved(false);setMatchingConfirmOpen(true)}}><FileCheck2 size={17}/> Kontrol Et ve Hazırla</button><button type="button" disabled={operationDisabled} onClick={()=>void prepareOperationPlan()} title="Bu ana firmanın tüm kayda uygun faturaları; liste filtrelerinden bağımsız">Tüm Hazırları Muhasebeleştir</button><EBelgeReceiveWorkspace key={"quick:"+mainCompanySlug} activeMainCompany={activeMainCompany} openModule={openModule} quick disabled={operationDisabled} onVerifiedReceipt={refreshCurrent}/><button type="button" disabled={operationDisabled} onClick={()=>setOperationModal("UPLOAD")}><Upload size={17}/> Dosya Yükle</button><details className="eb-operation-more"><summary>Diğer işlemler</summary><div><button type="button" disabled={operationDisabled} onClick={runVerifiedCompanyRecovery}>XML'den Carileri Eşleştir</button><button type="button" disabled={operationDisabled} onClick={()=>void refreshCurrent()}>Listeyi Yenile</button><button type="button" disabled={operationDisabled} onClick={()=>setOperationModal("RECEIVE")}>Belge Aktarım Ayarları</button><button type="button" disabled={operationDisabled} onClick={()=>setOperationModal("FILES")}>Dosya Kutusu</button><button type="button" disabled={operationDisabled} onClick={()=>openEBelgeTab("genel-bakis")}>Genel Bakış (Özet)</button><button type="button" disabled={operationDisabled} onClick={()=>openEBelgeTab("arsiv-cikti")}>Arşiv ve Çıktılar</button><button type="button" disabled={operationDisabled} onClick={()=>openEBelgeTab("gorsel-sablonlar")}>Belge Şablonları</button><button type="button" disabled={operationDisabled} onClick={()=>setOperationModal("ADVANCED")}>Ayrıntılı Ekranlar</button></div></details></>:<>
        {view==="overview"?<>
          <button type="button" className="eb-primary" onClick={()=>openEBelgeTab("belge-havuzu")}>İşlem Merkezi</button>
          <button type="button" onClick={()=>openEBelgeTab("olustur")}>e-Belge Oluştur</button>
          <button type="button" onClick={()=>void refreshCurrent()} disabled={busy}><RefreshCw size={17}/> ERP Özetini Yenile</button>
          <button type="button" onClick={()=>openEBelgeTab("belgeleri-al")}>İşNet ve Dosya Aktarımı</button>
          <button type="button" onClick={()=>openEBelgeTab("dosya-kutusu")}>Dosya Kutusu</button>
          <button type="button" onClick={()=>openEBelgeTab("ai-center")}>Akıllı Taslaklar ve Öneriler</button>
        </>:<>
          {view==="archive"&&<button type="button" onClick={()=>openModule?.("depolama",{tabKey:"depolama-atamalar"})}>Arşiv Bağlantısı</button>}
          {showPool&&<button type="button" onClick={()=>openEBelgeTab("belgeleri-al")}><RefreshCw size={17}/> İşNet ve Dosya Aktarımı</button>}
          {["outgoing-invoices","outgoing-dispatches"].includes(view)&&<button type="button" className="eb-primary" onClick={()=>openModule?.("e-belge",{tabKey:view==="outgoing-invoices"?"fatura-taslaklari":"irsaliye-taslaklari",actionContext:{createDraft:true}})}>{view==="outgoing-invoices"?"+ Yeni Fatura":"+ Yeni İrsaliye"}</button>}
          {!showPool&&["pool","issues"].includes(view)&&<button type="button" onClick={runVerifiedCompanyRecovery} disabled={companyBatchBusy||busy} title="Yalnız asıl XML ile doğrulanan carileri eşleştir; kesin muhasebeleştirme yapma">{companyBatchBusy?<LoaderCircle className="eb-spin" size={17}/>:<Link2 size={17}/>} XML'den Carileri Eşleştir</button>}
        </>}
        {showPool && <>
      <nav className="eb-four-document-nav" aria-label={documentNavFamily?.label || "Belge işlem ekranları"}>
        {(documentNavFamily?.tabs || FOUR_DOCUMENT_VIEWS).map(([key,tabKey,title])=><button type="button" key={key}
          className={view===key?"active":""} aria-current={view===key?"page":undefined}
          onClick={()=>openEBelgeTab(tabKey)}>{title}</button>)}
      </nav>
          {view!=="pool"&&<button type="button" onClick={()=>openEBelgeTab("belge-havuzu")}><Upload size={17}/> Belge Yükle</button>}
          <button type="button" onClick={loadPool} disabled={busy}><RefreshCw size={17} /> Güncelle</button>
          <button type="button" onClick={runVerifiedCompanyRecovery} disabled={companyBatchBusy||busy} title="Yalnız asıl XML ile VKN, belge kimliği ve tarih doğrulanan eksik carileri aç/eşleştir; kesin muhasebeleştirme yapma">
            {companyBatchBusy?<LoaderCircle size={17} className="eb-spin" />:<Link2 size={17} />} {companyBatchBusy?"Cari Eşleşiyor...":"XML'den Carileri Eşleştir"}
          </button>

          {(view === "matching" || view === "pool") && <button type="button" className="eb-primary" onClick={() => { setMatchingApproved(false); setMatchingConfirmOpen(true); }} disabled={matching || busy}>{matching ? <LoaderCircle className="eb-spin" size={17} /> : <Link2 size={17} />} Eşleşmeleri Kontrol Et</button>}
        </>}
        {view === "integrations" && <button type="button" onClick={loadIntegrations} disabled={busy}><RefreshCw size={17} /> Durumu Yenile</button>}
        </>}
      </div>
    </div>}

    {operations&&<nav className="eb-four-document-nav" aria-label="e-Belge günlük çalışma kısayolları"><button type="button" className="active" aria-current="page" onClick={()=>chooseDocumentFamily("ALL")}>İşlem Merkezi</button><button type="button" disabled={operationDisabled} onClick={()=>openEBelgeTab("genel-bakis")}>Genel Bakış (Özet)</button><button type="button" disabled={operationDisabled} onClick={()=>openDraft("INVOICE")}>Fatura Oluştur</button><button type="button" disabled={operationDisabled} onClick={()=>openDraft("DISPATCH")}>İrsaliye Oluştur</button><button type="button" disabled={operationDisabled} onClick={()=>openEBelgeTab("fatura-taslaklari")}>Fatura Taslakları</button><button type="button" disabled={operationDisabled} onClick={()=>openEBelgeTab("irsaliye-taslaklari")}>İrsaliye Taslakları</button><button type="button" disabled={operationDisabled} onClick={()=>openEBelgeTab("earchive-drafts")}>e-Arşiv Taslakları</button><button type="button" disabled={operationDisabled} onClick={()=>openEBelgeTab("belgeleri-al")}>İşNet ve Dosya Aktarımı</button><button type="button" disabled={operationDisabled} onClick={()=>openEBelgeTab("arsiv-cikti")}>Arşiv</button></nav>}
    {error && <div className="eb-error" role="alert"><AlertTriangle size={18} /><span>{error}</span><button type="button" disabled={busy} onClick={()=>void refreshCurrent()}>Tekrar Dene</button></div>}
    {view==="integrations"&&integrationError&&<div className="eb-overview-note" role="status"><AlertTriangle size={18}/><span>{integrationError}</span></div>}
    {notice && <div className="eb-overview-note"><CheckCircle2 size={18} /><div><strong>İşlem sonucu</strong><span>{notice}</span></div></div>}
    {!operations&&view==="matching"&&matchingReceipt&&<section className="eb-overview-note" aria-label="Eşleştirme işlem makbuzu"><div style={{width:"100%"}}>
      <strong>Eşleştirme · {matchingReceipt.completed}/{matchingReceipt.total} · Kalan {matchingReceipt.remaining} · Hatalı {matchingReceipt.failed??matchingReceipt.results?.filter(row=>row.status==="ERROR").length??0}</strong>
      <p>{matching?"Belgeler sırayla işleniyor.":matchingReceipt.state==="RUNNING"?"Kalan belgeler aynı makbuzdan devam edebilir.":matchingReceipt.state==="COMPLETE"?"İşlem sırası tamamlandı.":matchingReceipt.state==="IN_PROGRESS"?"Aktif belge işleniyor; sonucu yenileyin.":"Mevcut makbuzun durumunu kontrol edin."}</p>
      {matchingReceipt.state==="RUNNING"&&<button type="button" className="eb-primary" disabled={matching||Boolean(matchingReceiptError)} onClick={runMatching}>Kalan {matchingReceipt.remaining} Belgeyi İşle</button>}
      {matchingReceipt.results?.filter(row=>row.status==="ERROR").map(row=><div key={row.documentId} style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap",marginTop:8}}><span><strong>{matchingReceipt.documentLabels?.[row.documentId]||row.documentId}</strong> · {issueLabel(row.code)}</span><button type="button" onClick={()=>{setArchiveQueue({items:[],index:0});setAutoPdfDocumentId("");setSelectedId(row.documentId);}}>Belgeyi İncele</button></div>)}
    </div></section>}

    {view === "file-inbox" && <EBelgeFileInbox key={mainCompanySlug} activeMainCompany={activeMainCompany} openModule={openModule} onOpenDocument={id=>setSelectedId(String(id))}/>}
    {["other-documents","responses","send-queue","reports","directory","archive-cancel"].includes(view)&&<EBelgeCapabilityWorkspace key={mainCompanySlug+":"+view} activeMainCompany={activeMainCompany} view={view} openModule={openModule}/>}
    {view === "create-hub" && <EBelgeCreateHub openModule={openModule}/>}
    {view === "smart-center" && <EBelgeSmartWorkspace key={mainCompanySlug+":smart"} activeMainCompany={activeMainCompany} openModule={openModule}/>}
    {view === "overview" && <>
      <EBelgeSmartWorkspace compact key={mainCompanySlug+":quick"} activeMainCompany={activeMainCompany} openModule={openModule}/>
      {!dashboard.verified?<div className="eb-overview-note" role="status"><AlertTriangle size={18}/><span>{busy?"Belge özeti doğrulanıyor…":"Belge özeti okunamadı. Kayıt sayıları ve tutarlar doğrulanana kadar gösterilmiyor."}</span></div>:<>
      <EBelgeRev3Overview dashboard={dashboard} openModule={openModule}/>
      <section className="eb-pool eb-recent-pool eb-dashboard-recent">
        <div className="eb-section-title"><div><strong>Son İşlemler</strong><span>Son güncellenen 3 belge ve kontrol durumu</span></div><button type="button" onClick={() => openEBelgeTab("belge-havuzu")}>Belge Havuzunu Aç</button></div>
        {busy && !dashboard.recent?.length ? <div className="eb-loading"><LoaderCircle className="eb-spin" /> Özet yükleniyor</div> : dashboard.recent?.length ? <div className="eb-pool-table-scroll eb-dashboard-table-scroll"><div className="eb-table">
          <div className="eb-tr eb-th"><span>Belge</span><span>Firma / Cari</span><span>Tarih</span><span>Kaynak</span><span>Toplam</span><span>Durum</span></div>
          {dashboard.recent.slice(0,3).map((row) => <button type="button" className="eb-tr" key={row.id} onClick={() => setSelectedId(row.id)}><span data-label="Belge"><strong>{row.document_no || "Belge No Yok"}</strong><small>{typeLabel(row.document_type)}</small></span><span data-label="Cari"><strong>{row.party_name || "Cari eşleşmesi bekliyor"}</strong><small>{row.direction === "OUTGOING" ? "Giden" : "Gelen"}</small></span><span data-label="Tarih">{dateText(row.issue_date)}<small>Güncelleme: {dateText(row.updated_at||row.created_at)}</small></span><span data-label="Kaynak / Çıktı"><small>{sourceLabel(row.source_type)}</small></span><span data-label="Toplam"><strong>{isDispatchDocument(row.document_type)?"—":money(row.payable_total, row.currency)}</strong><small>{isDispatchDocument(row.document_type)?"Sevk belgesi":row.currency || "TRY"}</small></span><span data-label="Kontrol" className={`eb-chip ${Number(row.document_issue_count || 0) > 0 ? "review_required" : "ready"}`}>{Number(row.document_issue_count || 0) > 0 ? `${row.document_issue_count} belge kontrolü` : (isFinancialDocument(row.document_type)&&row.approval_ready?"Onaya Hazır":documentStatusLabel(row))}{reviewLabels(row).map(x=><small key={x.label}>{x.label} · {x.count}</small>)}</span></button>)}
        </div></div> : <Empty title="Henüz belge yok" text="Belge Havuzu'ndan ilk dosyaları yükleyin." />}
      </section>
      </>}
    </>}

    {operations&&lastUpload&&<div className="eb-upload-result"><CheckCircle2 size={20}/><div><strong>Yükleme sonucu</strong><span>{lastUpload.items?.length||0} belge alındı · {lastUpload.errors?.length||0} dosya incelemede</span></div></div>}
    {operations&&operationModal&&<div className="eb-submodal-backdrop"><section className="eb-submodal eb-operation-workspace" role="dialog" aria-modal="true" aria-labelledby="eb-operation-workspace-title"><header><h3 id="eb-operation-workspace-title">{{INVOICE:"Fatura Oluştur",DISPATCH:"İrsaliye Oluştur",RECEIVE:"İşNet ve Dosya Aktarımı",UPLOAD:"Dosya Yükle",FILES:"Dosya Kutusu",ADVANCED:"Ayrıntılı İşlemler"}[operationModal]}</h3>{!["INVOICE","DISPATCH"].includes(operationModal)&&<button type="button" onClick={()=>{if(window.confirm("İşlem penceresini kapatmak istiyor musunuz? Devam eden aktarımı kapatmayın.")){setOperationModal("");void refreshCurrent()}}}>Kapat</button>}</header><div className="eb-operation-workspace-body">
    {operationModal==="ADVANCED"&&<div className="eb-operation-extra-grid">{[["gelen-faturalar","Gelen Faturalar"],["giden-faturalar","Giden Faturalar"],["gelen-irsaliyeler","Gelen İrsaliyeler"],["giden-irsaliyeler","Giden İrsaliyeler"],["okunmamis-faturalar","Okunmamış Faturalar"],["okunmamis-irsaliyeler","Okunmamış İrsaliyeler"],["fatura-taslaklari","Fatura Taslakları"],["irsaliye-taslaklari","İrsaliye Taslakları"],["earchive-out","Giden e-Arşiv"],["earchive-drafts","e-Arşiv Taslakları"],["ai-center","Akıllı Taslaklar ve Öneriler"],["reports","Raporlar"],["directory","Cari / Ürün / Adres"],["other-docs","Diğer e-Belgeler"],["responses","Belge Yanıtları"],["send-queue","Gönderim Takibi"],["earchive-cancel","İptal ve İtirazlar"]].map(([key,label])=><button key={key} type="button" onClick={()=>{setOperationModal("");openEBelgeTab(key)}}>{label}</button>)}</div>}
    {operationModal==="UPLOAD"&&<UploadPanel key={mainCompanySlug} mainCompanySlug={mainCompanySlug} onUploaded={handleUploaded}/>}
    {operationModal==="RECEIVE"&&<EBelgeReceiveWorkspace key={mainCompanySlug} activeMainCompany={activeMainCompany} openModule={openModule}/>}
    {operationModal==="FILES"&&<EBelgeFileInbox key={mainCompanySlug} activeMainCompany={activeMainCompany} openModule={openModule} onOpenDocument={id=>{setOperationModal("");setSelectedId(String(id))}}/>}
    {["INVOICE","DISPATCH"].includes(operationModal)&&<EBelgeDraftWorkspace key={mainCompanySlug+operationModal} activeMainCompany={activeMainCompany} kind={operationModal} family={operationModal==="INVOICE"?"EINVOICE":"ALL"} actionContext={draftRequest} onWorkspaceClose={()=>{setOperationModal("");void refreshCurrent()}}/>}
    </div></section></div>}

    {['incoming-invoices','outgoing-invoices','incoming-dispatches','outgoing-dispatches'].includes(view)&&<CompanyDocumentBrowserWorkspace key={mainCompanySlug+':'+view} activeMainCompany={activeMainCompany} direction={view.startsWith('incoming')?'INCOMING':'OUTGOING'} family={view.endsWith('invoices')?'INVOICE':'DISPATCH'} onOpenDocument={id=>{setAutoPdfDocumentId('');setSelectedId(String(id));}}/>}
    <CompanyBrowserExistingOperations folded={view === "incoming-dispatches"} label="İrsaliye / fatura işlem takibi">
    {view === "incoming-dispatches" && <IncomingDispatchBillingWorkspace key={mainCompanySlug} onOpenReviewDrafts={()=>openModule?.("e-belge",{tabKey:"fatura-taslaklari",actionContext:{draftState:"REVIEW_REQUIRED"}})} onConvertIncomingDispatch={row=>openModule?.("e-belge",{tabKey:"irsaliye-taslaklari",actionContext:{createDraft:true,dispatchSource:{partyId:row.companyId,documentId:row.id}}})} onConvertOutgoingDispatch={(row,candidate)=>openModule?.("e-belge",{tabKey:"fatura-taslaklari",actionContext:{createDraft:true,fromDispatch:true,dispatchSource:{partyId:row.companyId,documentId:candidate.documentId}}})}
      activeMainCompany={activeMainCompany} actionContext={moduleActionContext}
      onOpenDocument={documentId => {setAutoPdfDocumentId(String(documentId));setSelectedId(String(documentId));}} />}
    </CompanyBrowserExistingOperations>

    {showPool && <CompanyBrowserExistingOperations folded={["incoming-invoices","outgoing-invoices","incoming-dispatches","outgoing-dispatches"].includes(view)}>
      {operations?<div className="eb-operation-families" role="group" aria-label="Belge türleri">{OPERATION_FAMILIES.map(([key,label,countKey])=><button type="button" key={key} className={documentFamily===key?"active":""} aria-pressed={documentFamily===key} disabled={operationDisabled} onClick={()=>chooseDocumentFamily(key)}><span>{label}</span><strong>{operationCount(pool.stats?.[countKey])}</strong></button>)}<div className="eb-operation-posted"><span>Mali kayıt işaretli faturalar</span><strong>{operationCount(pool.stats?.financialPosted)}</strong></div></div>:null}
      <section className="eb-pool">
        {operations&&<div className="eb-operation-tabs" role="group" aria-label="Belge durumu">{OPERATION_STATES.map(([key,label])=><button type="button" key={key} aria-pressed={filter===key} className={filter===key?"active":""} disabled={operationDisabled} onClick={()=>chooseOperationFilter(key)}>{label}</button>)}{bulkResult?.tenant===mainCompanySlug&&<button type="button" disabled={operationDisabled} onClick={()=>setBulkResultOpen(true)}>Sonuçlar · {bulkResult.results.length}/{bulkResult.total}</button>}</div>}
        <div className="eb-section-title"><div><strong>{poolTitle}</strong><span>{poolHint} · XML, PDF ve manuel belgeler aynı havuzda korunur.</span></div><span>{poolDataReady?`${Number(pool.total || 0)} kayıt · Sayfa ${page}/${pageCount}`:"Liste doğrulanıyor"}</span></div>
        <div className="eb-pool-toolbar">
          {view.startsWith("unread-")&&<button type="button" className="eb-primary" disabled={unreadRunning||busy||!poolDataReady||!pool.total} onClick={()=>void markAllFilteredRead()}>{unreadRunning?"Okunma durumu işleniyor…":"Tümünü Oku"}</button>}
          <div className="eb-search"><Search size={17} /><input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Belge no, firma veya VKN ara" /></div>
          {(incomingPrintView||(view==="archive"&&archiveType==="INCOMING_INVOICE"))&&<label className="eb-print-pending-filter">
            <input type="checkbox" checked={onlyPrintPending}
              onChange={e=>{setOnlyPrintPending(e.target.checked);setPage(1)}}/>
            Yalnız Çıktı Bekleyenler
          </label>}
          {!operations&&<label>Durum<select value={statusFilter} onChange={e=>{setStatusFilter(e.target.value);setPage(1);}}>
            <option value="ALL">Tüm Durumlar</option><option value="INGESTED">Yeni</option>
            <option value="REVIEW_REQUIRED">Kontrol Bekliyor</option><option value="READY_FOR_APPROVAL">Onaya Hazır</option>
            <option value="APPROVED">Onaylandı</option><option value="POSTED">İşlemi tamamlanan</option>
          </select></label>}
          {!operations&&["incoming-invoices","outgoing-invoices","incoming-dispatches","outgoing-dispatches","outgoing-archive","unread-invoices","unread-dispatches"].includes(view)&&<label>Takip alanı<select value={reviewOwner} onChange={e=>{setReviewOwner(e.target.value);setPage(1)}}>{reviewOptions.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>}
          {view === "archive" && <label>Belge türü<select value={archiveType} onChange={event=>{setArchiveType(event.target.value);setOnlyPrintPending(false);setPage(1);}}>
            <option value="ALL">Tüm gelen/giden belgeler</option><option value="INCOMING_INVOICE">Gelen Faturalar</option>
            <option value="OUTGOING_INVOICE">Giden Faturalar</option><option value="INCOMING_DISPATCH">Gelen İrsaliyeler</option>
            <option value="OUTGOING_DISPATCH">Giden İrsaliyeler</option>
          </select></label>}

          <label>Başlangıç<input type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} /></label>
          <label>Bitiş<input type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} /></label>
        </div>
        {["incoming-dispatches","unread-dispatches"].includes(view)&&pool.loadedKey===poolQueryKey&&<EBelgeDispatchApproval rows={rows} tenant={mainCompanySlug} scopeKey={poolQueryKey}
          isCurrent={()=>bulkAlive.current&&getApiActiveMainCompanySlug()===mainCompanySlug&&rowActionScopeRef.current===poolQueryKey}
          readStatus={async(ids,tenant)=>{const r=await apiGet("/e-belge/incoming-dispatches/approve",{mainCompanySlug:tenant,ids:ids.join(",")},{forceFresh:true});return r?.ok===true?r.data:r}}
          approve={async(items,tenant)=>{if(getApiActiveMainCompanySlug()!==tenant)throw Error("Firma değişti.");const r=await apiPost("/e-belge/incoming-dispatches/approve",{mainCompanySlug:tenant,confirmInternalApproval:true,items});return r?.ok===true?r.data:r}}
          onError={setError} onNotice={setNotice}/>}
        {(incomingPrintView||view==="archive")&&printStatusError&&<div className="eb-error" role="alert">{printStatusError}</div>}
        {view==="review-documents"&&<div className="eb-approval-tabs"><div role="group" aria-label="Muhasebe durumu">{[["READY","Onaya Hazır"],["BLOCKED","Fatura Kontrolü"],["REVIEW","Kesin Kayıt İnceleme"],["POSTED","Muhasebeleşen"]].map(([key,label])=><button key={key} type="button" aria-pressed={approvalView===key} className={approvalView===key?"active":""} disabled={bulkRunning} onClick={()=>{setApprovalView(key);setPage(1);setStatusFilter("ALL")}}>{label}</button>)}</div>{bulkResult?.tenant===mainCompanySlug&&<button type="button" onClick={()=>setBulkResultOpen(true)}>Son İşlem Sonuçları · {bulkResult.results.length}/{bulkResult.total}</button>}</div>}
        {(operations||view==="review-documents"&&["READY","REVIEW"].includes(approvalView))&&<div className="eb-bulk-approval-tools">
          <label><input type="checkbox" checked={bulkCandidates.length>0&&bulkCandidates.every(row=>bulkIds.includes(row.id))} disabled={!bulkCandidates.length||bulkRunning||busy||operationBusy||matching||companyBatchBusy} onChange={e=>setBulkIds(e.target.checked?bulkCandidates.map(row=>row.id):[])}/> {Number(pool.total)===bulkCandidates.length?"Tümünü Seç":"Bu Sayfadakileri Seç"}</label>
          <button type="button" className="eb-primary" disabled={!bulkSelected.length||bulkRunning||busy||operationBusy||matching||companyBatchBusy} onClick={()=>{setBulkConfirmed(false);setBulkPlan({tenant:mainCompanySlug,items:bulkSelected})}}>{operations||approvalView==="REVIEW"?`Seçilen ${bulkSelected.length} Faturayı Kontrol Et ve Kaydet`:`Seçilen ${bulkSelected.length} Faturayı Muhasebeleştir`}</button>
          <small>{operations||approvalView==="REVIEW"?"Mali etkisi oluşmamış, kaynağı doğrulanmış gider faturaları yeniden değerlendirilir. Diğerleri incelemede kalır.":"Yalnız seçili hazır faturalar. Fiziksel kabul ve resmî gönderim yapılmaz."}</small>
        </div>}
        {view==="archive"&&<div className="eb-archive-queue-tools" aria-label="Arşiv toplu çıktı sırası">
          <label><input type="checkbox" checked={rows.length>0&&rows.every(row=>archiveSelectedIds.includes(row.id))}
             onChange={event=>setArchiveSelectedIds(event.target.checked?rows.map(row=>row.id):[])} disabled={!rows.length}/> Bu sayfadaki belgeleri seç</label>
          <button type="button" className="eb-primary" disabled={!pageSelected.length||busy}
             onClick={beginArchiveQueue}>Seçili {pageSelected.length} belgeyi sıra ile aç / yazdır</button>
          {archiveQueue.items.length>0&&<span role="status">Çıktı sırası {archiveQueue.index+1}/{archiveQueue.items.length} · {archiveQueue.items[archiveQueue.index]?.documentNo||""}
            <button type="button" onClick={()=>{setArchiveQueue({items:[],index:0});setSelectedId("");setAutoPdfDocumentId("");}}>Sırayı Bitir</button>
          </span>}
          <small>Orijinal PDF’ler ayrı ayrı açılır; her belgenin yazdırılması Chrome’da onaylanır. Yazıcıdan çıktı alınmadan durum otomatik “Çıktı Alındı” olmaz.</small>
        </div>}
        {!poolDataReady&&error?<Empty title="Belge listesi doğrulanamadı" text="Güncelle ile yeniden okuyun; önceki listeye işlem uygulanmadı."/>:(!poolDataReady||busy&&!rows.length) ? <div className="eb-loading"><LoaderCircle className="eb-spin" /> Belgeler yükleniyor</div> : rows.length ? <div className="eb-pool-table-scroll"><div className="eb-table">
          <div className={`eb-tr eb-th ${(view==="archive"||(operations||view==="review-documents"&&["READY","REVIEW"].includes(approvalView)))?"eb-archive-heading":""}`}>
            {renderPoolSort("Belge", "DOCUMENT_NO")}
            {renderPoolSort("Firma / Cari", "PARTY")}
            {renderPoolSort("Tarih", "DATE")}
            {renderPoolSort(incomingPrintView?"Muhasebe Çıktısı":view==="archive"?"Kaynak / Çıktı":"Kaynak", incomingPrintView||view==="archive"?null:"SOURCE")}
            {renderPoolSort("Toplam", "TOTAL")}
            {renderPoolSort("Kontrol", "STATUS")}
          </div>
          {rows.map((row) => {
            const labels=reviewLabels(row);
            const hasIssue=Number(row.document_issue_count??row.issue_count??0)>0;
            const posted=String(row.status||"").toUpperCase()==="POSTED";
            const rowLabel=posted?documentStatusLabel(row):hasIssue?"Belge kontrolü":labels.some(x=>x.label!=="Drive arşivi")?"Takip bekliyor":isFinancialDocument(row.document_type)&&row.approval_ready?"Onaya Hazır":documentStatusLabel(row);
            const content = <button type="button" className="eb-tr" key={row.id} onClick={() => {setArchiveQueue({items:[],index:0});setAutoPdfDocumentId("");setSelectedId(row.id);}}><span data-label="Belge"><strong>{row.document_no || "Belge No Yok"}</strong><small>{typeLabel(row.document_type)}</small></span><span data-label="Cari"><strong>{row.party_name || "Cari eşleşmesi bekliyor"}</strong><small>{row.party_tax_no || ""}</small></span><span data-label="Tarih">{dateText(row.issue_date)}</span><span data-label="Kaynak / Çıktı">{incomingPrintView?
                 (printStatusError?<small>Durum okunamadı</small>:
                  printStatuses[row.id]?.status==="PRINTED"?
                   <strong className="eb-print-mark-yes">Çıktı Alındı</strong>:
                  printStatuses[row.id]?.status==="PENDING"?
                   <strong className="eb-print-mark-no">Çıktı Bekliyor</strong>:
                   <small>Durum yükleniyor</small>):
                 <><small>{sourceLabel(row.source_type)}</small><em>{view==="archive"&&isIncomingAccountingInvoice(row)
                  ? (printStatusError ? "Çıktı durumu okunamadı" : printStatuses[row.id]?.status==="PRINTED" ? "Çıktı alındı" : printStatuses[row.id]?.status==="PENDING" ? "Çıktı bekliyor" : "Durum yükleniyor")
                  : archiveLabel(row.archive_status)}</em></>}
                 </span><span data-label="Toplam"><strong>{isDispatchDocument(row.document_type)?"—":money(row.payable_total, row.currency)}</strong><small>{isDispatchDocument(row.document_type)?"Sevk belgesi":row.currency||"TRY"}</small></span><span data-label="Kontrol" className={`eb-chip ${hasIssue?"review_required":posted?"posted":"ready"}`}>{rowLabel}{labels.map(x=><small key={x.label}>{x.label} · {x.count}</small>)}{!labels.length&&Number(row.model_followup_count||0)>0&&<small>Model takibi</small>}</span></button>;
            const printAction=<EBelgeRowPrintButton row={row} tenant={mainCompanySlug} lock={rowPrintLock} disabled={busy||pool.loadedKey!==poolQueryKey}
              isCurrent={()=>bulkAlive.current&&getApiActiveMainCompanySlug()===mainCompanySlug&&rowActionScopeRef.current===poolQueryKey}
              readDetail={getEBelgeDetail} readFile={getEBelgeFilePreview} onNotice={setNotice} onError={setError}/>;
            if((operations||view==="review-documents"&&["READY","REVIEW"].includes(approvalView)))return <div className="eb-archive-select-row" key={row.id}><label aria-label={`${row.document_no||"Belge"} seç`}><input type="checkbox" disabled={bulkRunning||busy||matching||companyBatchBusy||operationBusy||!bulkCandidates.some(item=>item.id===row.id)} checked={bulkIds.includes(row.id)} onChange={e=>setBulkIds(old=>e.target.checked?[...new Set([...old,row.id])]:old.filter(id=>id!==row.id))}/></label>{content}{printAction}</div>;
            return view==="archive" ? <div className="eb-archive-select-row" key={row.id}>
              <label aria-label={`${row.document_no||"Belge"} seç`}>
                <input type="checkbox" checked={archiveSelectedIds.includes(row.id)}
                  onChange={event=>setArchiveSelectedIds(current=>event.target.checked?[...new Set([...current,row.id])]:current.filter(id=>id!==row.id))}/>
              </label>
              {content}{printAction}
            </div> : <div key={row.id} className="eb-row-with-print">{content}{printAction}</div>;
          })}
        </div></div> : <Empty title="Bu görünümde belge yok" text="Tarih aralığını değiştirin veya yeni belge yükleyin." />}
        {poolDataReady&&Number(pool.total || 0) > 0 ? <nav className="eb-pool-pagination" aria-label="e-Belge sayfaları">
          <span>{(page - 1) * (pool.pageSize || 50) + 1}–{Math.min(Number(pool.total || 0), page * (pool.pageSize || 50))} / {pool.total} kayıt</span>
          <div>
            <button type="button" aria-label="Önceki sayfa" disabled={busy || page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>Önceki</button>
            <button type="button" aria-label="Sonraki sayfa" disabled={busy || page >= pageCount} onClick={() => setPage((current) => current + 1)}>Sonraki</button>
          </div>
        </nav> : null}
      </section>
    </CompanyBrowserExistingOperations>}

    {view === "receive" && <EBelgeReceiveWorkspace key={mainCompanySlug} activeMainCompany={activeMainCompany} openModule={openModule} />}
    {["invoice-drafts", "dispatch-drafts", "archive-drafts"].includes(view) && <EBelgeDraftWorkspace key={mainCompanySlug+":"+view} activeMainCompany={activeMainCompany} kind={view==="dispatch-drafts"?"DISPATCH":"INVOICE"} family={view==="archive-drafts"?"ARCHIVE":view==="invoice-drafts"?"EINVOICE":"ALL"} actionContext={moduleActionContext} />}
    {view === "workflow" && <InvoiceDispatchControlWorkspace key={mainCompanySlug} activeMainCompany={activeMainCompany} openModule={openModule} onOpenDocument={(documentId) => { setAutoPdfDocumentId(String(documentId)); setSelectedId(String(documentId)); }} />}
    {view === "visual-templates" && <VisualProfileStudio key={activeMainCompany?.slug||activeMainCompany?.id||"no-company"} mainCompanySlug={mainCompanySlug} standalone />}

    {view === "integrations" && <>
      <EBelgeAdapterManager key={mainCompanySlug} activeMainCompany={activeMainCompany} openModule={openModule} providerStatuses={providers} onRefreshStatuses={loadIntegrations} />

    </>}

    {bulkPlan?.tenant===mainCompanySlug&&(operations||view==="review-documents")&&<div className="eb-submodal-backdrop"><section className="eb-submodal eb-bulk-confirm" role="dialog" aria-modal="true" aria-labelledby="eb-bulk-finance-title"><header><div><small>KESİN MUHASEBE KAYDI</small><h3 id="eb-bulk-finance-title">{bulkPlan.items.length} Faturayı Muhasebeleştir</h3></div><button type="button" disabled={bulkRunning} onClick={()=>setBulkPlan(null)} aria-label="Kapat"><X size={18}/></button></header><div className="eb-bulk-confirm-body">{bulkPlan.scope==="ALL_COMPANY"&&<p><strong>Firma geneli:</strong> Bu onay listesi belge türü, tarih ve ekrandaki arama filtrelerinden bağımsız hazırlanmıştır.</p>}<p>{bulkPlan.items.some(r=>r.recovery)?"Önceki mali ve fiziksel işlem kanıtları kontrol edilir. Yalnız sıfır etkili, güncel ve doğrulanmış faturalar kesin kayda geçer.":"Seçilen faturalar mevcut sürümleriyle sırayla muhasebeye kaydedilir. Değişen veya hatalı belge ayrı gösterilir."} Otomatik tekrar veya resmî gönderim yapılmaz.</p>{approvalTotals(bulkPlan.items).map(t=><p key={t.direction+t.currency}>{t.direction==="INCOMING"?"Alış":"Satış"} · {t.count} fatura · {money(t.amount,t.currency)} · KDV {money(t.tax,t.currency)}</p>)}<details><summary>Seçilen belgeler ({bulkPlan.items.length})</summary>{bulkPlan.items.map(r=><p key={r.id}>{r.documentNo} · {money(r.amount,r.currency)}</p>)}</details>{bulkRunning?<p role="status">{bulkResult?.results.length||0}/{bulkPlan.items.length} belge ele alındı. Bu ekranı kapatmayın.</p>:<label><input type="checkbox" checked={bulkConfirmed} onChange={e=>setBulkConfirmed(e.target.checked)}/> Seçili faturaların kesin mali kaydını onaylıyorum.</label>}</div><footer><button type="button" disabled={bulkRunning} onClick={()=>setBulkPlan(null)}>Vazgeç</button><button type="button" className="eb-primary" disabled={bulkRunning||!bulkConfirmed} onClick={runBulkApproval}>{bulkRunning?"Kaydediliyor…":"Onayla ve Muhasebeleştir"}</button></footer></section></div>}
    {bulkResultOpen&&bulkResult?.tenant===mainCompanySlug&&(operations||view==="review-documents")&&!bulkPlan&&<div className="eb-submodal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setBulkResultOpen(false)}}><section className="eb-submodal eb-finance-result-modal" role="dialog" aria-modal="true" aria-labelledby="eb-result-title"><header><div><small>MUHASEBE İŞLEM SONUCU</small><h3 id="eb-result-title">{bulkResult.results.length}/{bulkResult.total} Fatura Ele Alındı</h3></div><button type="button" aria-label="Kapat" onClick={()=>setBulkResultOpen(false)}><X size={18}/></button></header><div className="eb-finance-result-body"><div className="eb-finance-result-metrics">{[["POSTED","Kaydedildi"],["ALREADY_POSTED","Zaten kayıtlı"],["REVIEW","İnceleme"],["UNKNOWN","Doğrulanamadı"]].map(([key,label])=><button key={key} type="button" className={resultFilter===key?"active":""} aria-pressed={resultFilter===key} onClick={()=>setResultFilter(key)}><strong>{bulkResult.results.filter(r=>r.state===key).length}</strong><span>{label}</span></button>)}</div><div className="eb-finance-result-split"><div className="eb-finance-result-list">{bulkResult.results.filter(r=>r.state===resultFilter).map(r=><button key={r.id} type="button" onClick={()=>{setBulkResultOpen(false);setSelectedId(r.id);setAutoPdfDocumentId("")}}><strong>{r.documentNo}</strong><small>{money(r.amount,r.currency)}</small><span>{r.reason||"Belgeyi Aç"}</span></button>)}{!bulkResult.results.some(r=>r.state===resultFilter)&&<p>Bu grupta kayıt yok.</p>}</div><div className="eb-finance-result-totals"><strong>Kaydedilen toplamlar</strong>{approvalTotals(bulkResult.results.filter(r=>r.state==="POSTED")).map(t=><div key={t.direction+t.currency}><span>{t.direction==="INCOMING"?"Alış":"Satış"} · {t.count} fatura</span><b>{money(t.amount,t.currency)}</b><small>KDV {money(t.tax,t.currency)}</small></div>)}<small>{bulkResult.total-bulkResult.results.length} işlenmeyen belge</small></div></div></div><footer><button type="button" onClick={()=>{setBulkResultOpen(false);if(operations)chooseOperationFilter("FINANCE_REVIEW");else{setApprovalView("REVIEW");setPage(1);setStatusFilter("ALL")}}}>Kesin Kayıt İncelemeyi Aç</button><button type="button" className="eb-primary" onClick={()=>setBulkResultOpen(false)}>Kapat</button></footer></section></div>}
    {matchingConfirmOpen ? <div className="eb-submodal-backdrop" onMouseDown={(event) => { if (event.currentTarget === event.target && !matching) setMatchingConfirmOpen(false); }}>
      <section className="eb-submodal eb-bulk-confirm" role="dialog" aria-modal="true" aria-labelledby="eb-bulk-confirm-title">
        <header>
          <div><small>TOPLU BELGE KONTROLÜ</small><h3 id="eb-bulk-confirm-title">{operations?"Belgeleri Kontrol Et ve Hazırla":"Tüm Açık Belgeleri Eşleştir"}</h3></div>
          <button type="button" aria-label="Kapat" disabled={matching} onClick={() => setMatchingConfirmOpen(false)}><X size={18}/></button>
        </header>
        <div className="eb-bulk-confirm-body">
          <p>Bu işlem <strong>yalnız ekranda görünen belge sayfasını değil</strong>, seçili ana firmaya ait henüz muhasebeleşmemiş uygun faturaları yeniden kontrol eder ve belge/irsaliye eşleşmelerini güncelleyebilir.</p>
          <p>Her çalışma en fazla <strong>500 uygun belgeyi</strong> kapsar; sunucu her belgeyi ayrı makbuzla işler. Resmî gönderim, ödeme veya kesin muhasebe kaydı yapılmaz. {operations?"Tamamlanınca uygun faturaların tek toplu onay özeti açılır.":""}</p>
          {matchingReceiptError?<p role="alert">{matchingReceiptError}</p>:matchingReceipt===undefined?<p role="status">Mevcut makbuz okunuyor…</p>:matchingReceipt?<div role="status"><strong>Makbuz: {matchingReceipt.jobId}</strong><p>{matchingReceipt.state==="COMPLETE"?"Tamamlandı":matchingReceipt.state==="RUNNING"?"Sürdürülebilir":matchingReceipt.state==="IN_PROGRESS"?"Bir belge işleniyor":matchingReceipt.state==="CLOSED_REVIEW"?"İnceleme kapatıldı (işlenmeyen kayıtlar korunuyor)":"İnceleme gerekli"} · {matchingReceipt.completed}/{matchingReceipt.total} · Kalan: {matchingReceipt.remaining}</p>{matchingReceipt.lastProgressAt&&<small>Son ilerleme: {new Date(matchingReceipt.lastProgressAt).toLocaleString("tr-TR")}</small>}{matchingReceipt.error&&<p role="alert">{matchingReceipt.error} — Belge kontrolü gerekli; otomatik tekrar yok.</p>}{matchingReceipt.state==="REVIEW_REQUIRED"&&matchingReceipt.mayCloseReview&&<button type="button" disabled={matching} onClick={closeMatchingReview}>İnceleme sonrası yalnız makbuzu kapat</button>}{matchingReceipt.results?.filter(row=>row.status==="ERROR").map(row=><p key={row.documentId}>{matchingReceipt.documentLabels?.[row.documentId]||row.documentId}: {issueLabel(row.code)} <button type="button" disabled={matching} onClick={()=>{setMatchingConfirmOpen(false);setArchiveQueue({items:[],index:0});setAutoPdfDocumentId("");setSelectedId(row.documentId);}}>Belgeyi İncele</button></p>)}</div>:<p>Kalıcı makbuz bulunamadı. Eski sürümdeki belirsiz istekler otomatik tekrarlanmaz.</p>}
          <label><input type="checkbox" disabled={matching} checked={matchingApproved} onChange={(event) => setMatchingApproved(event.target.checked)} /> Açık belgelerin eşleştirmelerinin güncellenmesini onaylıyorum.</label>
        </div>
        <footer><button type="button" disabled={matching} onClick={() => setMatchingConfirmOpen(false)}>Vazgeç</button><button type="button" className="eb-primary" disabled={matching || (!matchingApproved&&matchingReceipt?.state!=="RUNNING") || matchingReceipt===undefined || Boolean(matchingReceiptError) || ["REVIEW_REQUIRED","IN_PROGRESS"].includes(matchingReceipt?.state)} onClick={runMatching}>{matching ? "Kontrol Ediliyor..." : matchingReceipt?.state==="RUNNING"?"Onayla ve Sürdür":["COMPLETE","CLOSED_REVIEW"].includes(matchingReceipt?.state)?"Onayla ve Yeni Kontrol":"Onayla ve Kontrol Et"}</button></footer>
      </section>
    </div> : null}
    <DetailDrawer key={mainCompanySlug+":"+(selectedId || "empty-document")} id={selectedId} autoOpenPdf={Boolean(selectedId && autoPdfDocumentId === selectedId)}
      mainCompanySlug={mainCompanySlug}
      onConvertIncomingDispatch={doc=>{closeArchiveDocument();openModule?.("e-belge",{tabKey:"irsaliye-taslaklari",actionContext:{createDraft:true,dispatchSource:{partyId:doc.party_company_id,documentId:doc.id}}})}}
      onConvertDispatch={doc=>{closeArchiveDocument();openModule?.("e-belge",{tabKey:"fatura-taslaklari",actionContext:{createDraft:true,fromDispatch:true,dispatchSource:{partyId:doc.party_company_id,documentId:doc.id}}})}}
      onOpenMailDrafts={(doc)=>{
        const no=String(doc.document_no||"").trim().toUpperCase();
        openModule?.("muhasebe",{
          tabKey:"fatura-mail-mutabakat",
          actionContext:{
            source:"e-belge",documentId:doc.id,
            document_no:no.startsWith("HKN")?no:"",
            delivery_no:no.startsWith("DDM")?no:"",
            party_name:doc.party_name||"",
            model_name:doc.model_name||"",
            model_id:doc.model_id||"",
          }
        });
      }}
      onClose={closeArchiveDocument}
      onChanged={showPool ? loadPool : loadDashboard} />
  </section>;
}
