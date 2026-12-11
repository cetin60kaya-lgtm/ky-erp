import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { getCommunicationFileBlob, listCommunicationFiles } from "../../services/mailApi";
import {
  FILE_TABS, fileName, filePreviewType, fileProvider, fileScope, fileSize, fileViewTitle,
  recentFileIds, recordRecentFile, visibleCommunicationFiles,
} from "./communicationFiles.js";
import "./CommunicationFilesWorkspace.css";

function memoryKey(company, user) {
  return "kyerp.mail.files.recent:" + encodeURIComponent(company || "none") + ":" + encodeURIComponent(user || "anonymous");
}
function dateText(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("tr-TR");
}
function isAvailable(file) {
  return String(file?.status || "AVAILABLE").toUpperCase() === "AVAILABLE";
}

export default function CommunicationFilesWorkspace({
  activeTab = "drive-dosyalar", activeMainCompany, picker = false,
  selectedIds = [], onSelect, onClose, onComposeWithFile,
}) {
  const { user } = useAuth();
  const tenant = String(activeMainCompany?.slug || "");
  const storageKey = memoryKey(tenant, user?.id);
  const [files, setFiles] = useState([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [recentIds, setRecentIds] = useState(() => typeof window === "undefined" ? [] : recentFileIds(window.localStorage, storageKey));
  const [preview, setPreview] = useState(null);
  const scope = picker ? "all" : fileScope(activeTab);
  const provider = picker ? "" : fileProvider(activeTab);
  const viewKey = `${scope}:${provider}`;
  const requestSeq=useRef(0), currentTenant=useRef(tenant),currentView=useRef(viewKey);
  currentTenant.current=tenant;currentView.current=viewKey;
  const [verifiedTenant,setVerifiedTenant]=useState("");
  const [verifiedView,setVerifiedView]=useState("");

  useEffect(() => {
    setRecentIds(typeof window === "undefined" ? [] : recentFileIds(window.localStorage, storageKey));
    setQuery("");
  }, [storageKey]);

  const refresh = useCallback(async (term = "") => {
    const seq=++requestSeq.current;
    if(!tenant){setFiles([]);setVerifiedTenant("");setNotice("Aktif firma seçin.");return;}
    setBusy(true);setNotice("");setVerifiedTenant("");
    try {
      const rows = await listCommunicationFiles({ mainCompanySlug:tenant, q: term.trim() || undefined, scope, provider:provider||undefined, take: 200 });
      if(seq!==requestSeq.current||currentTenant.current!==tenant)return;
      if(!Array.isArray(rows))throw Error("Dosya listesi doğrulanamadı.");
      setFiles(rows);setVerifiedTenant(tenant);setVerifiedView(viewKey);
    } catch (error) {
      if(seq!==requestSeq.current||currentTenant.current!==tenant)return;
      setNotice("Hata: " + (error?.message || "Dosya listesi alınamadı."));setFiles([]);
    } finally { if(seq===requestSeq.current&&currentTenant.current===tenant)setBusy(false); }
  }, [scope,tenant,provider,viewKey]);

  useEffect(() => {
    setPreview(null);
    void refresh();
    return () => {requestSeq.current+=1;};
  }, [refresh]);

  useEffect(() => () => { if (preview?.url) URL.revokeObjectURL(preview.url); }, [preview?.url]);

  const rows = useMemo(() => visibleCommunicationFiles(verifiedTenant===tenant&&verifiedView===viewKey?files:[], activeTab, recentIds), [files, activeTab, recentIds,verifiedTenant,tenant,verifiedView,viewKey]);
  const selectedSet = useMemo(() => new Set(selectedIds.map(String)), [selectedIds]);

  function remember(file) {
    if (typeof window !== "undefined") setRecentIds(recordRecentFile(window.localStorage, storageKey, file.id));
  }

  async function openFile(file, downloadOnly = false) {
    if((verifiedTenant!==tenant||verifiedView!==viewKey))return;
    if (!isAvailable(file)) return setNotice("Hata: Bu dosya kaynakta bulunamıyor.");
    setBusy(true);
    try {
      const blob = await getCommunicationFileBlob(file.id,tenant);
      if(currentTenant.current!==tenant||currentView.current!==viewKey)return;
      remember(file);
      const kind = filePreviewType(file);
      const url = URL.createObjectURL(blob);
      if (!downloadOnly && kind !== "download") {
        setPreview({ name: fileName(file), url, kind });
      } else {
        const link = document.createElement("a");
        link.href = url;
        link.download = fileName(file);
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (error) {
      setNotice("Hata: " + (error?.message || "Dosya okunamadı. Kaynak bağlantısını kontrol edin."));
    } finally { setBusy(false); }
  }

  if (!picker && !FILE_TABS.has(activeTab)) return null;

  return (
    <section className="commf-workspace" aria-label={picker ? "Mail eki seçici" : fileViewTitle(activeTab)}>
      <header className="commf-head">
        <div>
          <small>{picker ? "YENİ MAİL / FILE HUB" : "KY ERP / DOSYA ÇALIŞMA ALANI"}</small>
          <h2>{picker ? "Mail Eki Seç" : fileViewTitle(activeTab)}</h2>
          <p>{picker
            ? "Mevcut dosyalardan seçin. Dosyalar Drive'dan taşınmaz ve ikinci bir arşiv oluşturulmaz."
            : activeTab === "drive-son-kullanilanlar" ? "Bu tarayıcıda açılan dosyalar. Kayıtlar cihaz bazlıdır." : activeTab === "drive-firma-dosyalari" ? "ERP'de firma veya iş kaydıyla ilişkili dosyalar." : "Erişim yetkinizin bulunduğu Google Drive, OneDrive ve diğer File Hub dosyaları."}</p>
        </div>
        <div className="commf-head-actions">
          <button type="button" className="secondary" disabled={busy} onClick={() => refresh(query)}>Yenile</button>
          {picker ? <button type="button" className="secondary" onClick={onClose}>Seçimi Bitir ({selectedIds.length})</button> : null}
        </div>
      </header>
      <div className="commf-search">
        <label htmlFor="commf-file-query">Dosya veya model adı</label>
        <input id="commf-file-query" type="search" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); refresh(query); } }} placeholder="PSD, PDF, model, klasör..." />
        <button type="button" disabled={busy} onClick={() => refresh(query)}>Ara</button>
        {query ? <button type="button" className="secondary" onClick={() => { setQuery(""); refresh(""); }}>Temizle</button> : null}
      </div>
      {notice ? <p className="commf-notice" role="alert">{notice}</p> : null}
      <div className="commf-summary">{busy ? "Dosyalar yükleniyor..." : (verifiedTenant!==tenant||verifiedView!==viewKey)?"Dosya listesi doğrulanamadı":rows.length + " dosya gösteriliyor · en fazla 200 sonuç"} · Kaynak: KY File Hub · Dosyalar fiziksel kaynaklarında kalır</div>
      <div className="commf-list">
        {rows.map((file) => {
          const id = String(file.id);
          const available = isAvailable(file);
          const selected = selectedSet.has(id);
          const canSelect = available && Number(file.size_bytes || 0) <= 25 * 1024 * 1024;
          return <article key={id} className={"commf-row" + (selected ? " selected" : "")}>
            <span className="commf-icon" aria-hidden="true">{filePreviewType(file) === "image" ? "▧" : filePreviewType(file) === "pdf" ? "▤" : "▣"}</span>
            <div className="commf-identity">
              <strong title={fileName(file)}>{fileName(file)}</strong>
              <span title={file.relative_path || ""}>{file.relative_path || "Klasör kaydı bulunmuyor"}</span>
              <small>{file.provider_type || file.connection_name || "File Hub"} · {fileSize(file.size_bytes)} · {dateText(file.updated_at)}</small>
            </div>
            <span className={"commf-status" + (available ? " ok" : "")}>{available ? "Mevcut" : "Kaynakta yok"}</span>
            <div className="commf-row-actions">
              {picker
                ? <button type="button" className={selected ? "secondary" : ""} disabled={!canSelect} onClick={() => onSelect?.(file)} title={!canSelect ? "Mail eki için erişilebilir ve 25 MB veya daha küçük dosya gerekir" : ""}>{selected ? "Çıkar" : "Ekle"}</button>
                : <>
                  <button type="button" className="secondary" disabled={!available || busy} onClick={() => openFile(file)}>Aç</button>
                  <button type="button" className="secondary" disabled={!available || busy} onClick={() => openFile(file, true)}>İndir</button>
                  {onComposeWithFile ? <button type="button" disabled={!canSelect} onClick={() => onComposeWithFile(file)}>Maile Ekle</button> : null}
                </>}
            </div>
          </article>;
        })}
        {!busy && verifiedTenant===tenant && verifiedView===viewKey && rows.length === 0 ? <div className="commf-empty">{activeTab === "drive-son-kullanilanlar" ? "Bu cihazda henüz açılmış bir dosya bulunmuyor veya kayıt listede değil." : "Bu filtreye uygun erişilebilir dosya bulunamadı."}</div> : null}
      </div>
      <footer className="commf-footer">Bağlantı kurma, OAuth, klasör atama ve Agent ayarları burada yapılmaz. Bunlar Bağlantılar & Depolama bölümünün görevleridir.</footer>
      {preview && verifiedTenant===tenant && verifiedView===viewKey ? <div className="commf-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreview(null); }}>
        <section className="commf-preview" role="dialog" aria-modal="true" aria-label={preview.name}>
          <header><strong>{preview.name}</strong><button type="button" className="secondary" onClick={() => setPreview(null)}>Kapat</button></header>
          {preview.kind === "image" ? <img src={preview.url} alt={preview.name}/> : preview.kind === "pdf" ? <iframe title={preview.name} src={preview.url} referrerPolicy="no-referrer"/> : <iframe title={preview.name} src={preview.url} sandbox="" referrerPolicy="no-referrer"/>}
        </section>
      </div> : null}
    </section>
  );
}
