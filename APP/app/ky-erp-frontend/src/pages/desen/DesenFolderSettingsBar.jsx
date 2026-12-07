import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Cloud,
  FolderOpen,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { resolveFileHubStorage, saveFileHubBinding } from "../../components/files/fileHub";
import { apiGet, apiPost } from "../../utils/api";
import { analyzeDesenStorageTargets, canOfferPlacementBinding, canOfferOutgoingCloudBinding, verifiesDesenBinding } from "./desenStorageReadiness";

const TARGETS = [
  ["MODEL_IMAGE", "Model görseli"],
  ["MODEL_SOURCE", "PSD / AI / kaynak"],
  ["PLACEMENT", "Yerleşim / kalıp"],
  ["OUTGOING_DESIGN", "Giden desen / takım"],
];

const providerLabel = (value) => ({
  GOOGLE_DRIVE: "Google Drive",
  ONEDRIVE: "Microsoft OneDrive",
  SHAREPOINT: "Microsoft SharePoint",
  LOCAL_FOLDER: "Yerel Klasör",
  NAS: "NAS / Ağ Klasörü",
})[value] || value || "-";

function storageView(payload, purposeCode, label) {
  const row = payload?.data || payload || {};
  return {
    purposeCode,
    label,
    ok: Boolean(row.storage_connection_id),
    connectionId: row.storage_connection_id || "",
    provider: row.provider_type || "",
    connectionName: row.connection_name || "",
    rootPath: row.root_path || "",
    localRootPath: row.local_root_path || "",
    remoteRootName: row.remote_root_name || "",
    remoteRootId: row.remote_root_id || "",
    syncMode: row.sync_mode || "",
    connectionStatus: row.connection_status || "",
    lastSyncAt: row.last_sync_at || "",
    lastError: row.last_error || "",
    exact: Boolean(row.module_code && row.purpose_code),
    readEnabled: Number(row.read_enabled ?? 0) === 1,
    syncEnabled: Number(row.sync_enabled ?? 0) === 1,
  };
}

function formatSync(value) {
  if (!value) return "henüz senkron yok";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("tr-TR");
}

export default function DesenFolderSettingsBar({ activeMainCompany }) {
  const key=String(activeMainCompany?.slug || activeMainCompany?.mainCompanySlug || "").trim();
  return <CompanyDesenFolderSettingsBar key={key} companyKey={key}/>;
}
function CompanyDesenFolderSettingsBar({ companyKey }) {
  const [targets, setTargets] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [imageSyncStatus, setImageSyncStatus] = useState(null);
  const [syncingImages, setSyncingImages] = useState(false);
  const [bindingPlacement, setBindingPlacement] = useState(false);
  const [bindingOutgoing, setBindingOutgoing] = useState(false);
  const generation=useRef(0),alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[]);

  const load = useCallback(async () => {
    if (!companyKey) { setTargets([]); setImageSyncStatus(null); setMessage(""); return; }
    const seq=++generation.current;
    const current=()=>alive.current&&seq===generation.current;
    setBusy(true);
    setMessage("");
    const settled = await Promise.allSettled(
      TARGETS.map(([purposeCode]) => resolveFileHubStorage("DESEN", purposeCode, companyKey)),
    );
    const next = settled.map((result, index) => {
      const [purposeCode, label] = TARGETS[index];
      return result.status === "fulfilled"
        ? storageView(result.value, purposeCode, label)
        : { purposeCode, label, ok: false, error: result.reason?.message || "Depolama hedefi bulunamadı." };
    });
    if(!current())return [];
    setTargets(next);

    const imageTarget = next.find((row) => row.purposeCode === "MODEL_IMAGE");
    if (imageTarget?.ok && imageTarget.exact && imageTarget.readEnabled && imageTarget.syncEnabled && imageTarget.provider === "GOOGLE_DRIVE" && imageTarget.syncMode === "CLOUD_API" && imageTarget.connectionStatus === "CONNECTED" && imageTarget.remoteRootId && imageTarget.connectionId) {
      try {
        const state = await apiGet(`/file-hub/cloud/connections/${encodeURIComponent(imageTarget.connectionId)}/status`, {mainCompanySlug:companyKey}, { forceFresh: true });
        if(!current())return [];
        if(state?.data?.id!==imageTarget.connectionId)throw Error("Kaynak durumu doğrulanamadı.");
        setImageSyncStatus(state.data);
      } catch (error) {
        if(!current())return [];
        setImageSyncStatus({ error: error?.message || "Dosya senkron durumu okunamadı." });
      }
    } else setImageSyncStatus(null);

    if(!current())return [];
    const missing = next.filter((row) => !row.ok || !row.exact || row.readEnabled === false || row.syncEnabled === false);
    const readiness = analyzeDesenStorageTargets(next);
    if (missing.length) {
      setMessage("DESEN için özel senkron ataması eksik veya kapalı: " + missing.map((row) => row.label).join(", ") + ". Genel firma depolaması bir DESEN klasör ataması yerine geçmez.");
    } else if (readiness.cloudPending.length) {
      setMessage("Doğrudan bulut kaynağı hazır değil: " + readiness.cloudPending.map((row) => row.label).join(", ") + ". Mevcut bağlantının OAuth/uzak klasör ayarını kontrol edin.");
    } else if (readiness.agentPending.length) {
      setMessage("Drive bulut kaynakları ayrı çalışıyor. Agent bağlantısı henüz doğrulanmadı: " + readiness.agentPending.map((row) => row.label).join(", ") + ". Yeni hesap veya anahtar açmadan mevcut KY Control bağlantısını kontrol edin.");
    }
    setBusy(false);
    return next;
  }, [companyKey]);

  useEffect(() => { load(); }, [load]);

  const syncModelImages = async () => {
    const target = targets.find((row) => row.purposeCode === "MODEL_IMAGE");
    if (!target?.connectionId || !target.exact || !target.readEnabled || !target.syncEnabled || target.connectionStatus!=="CONNECTED" || !target.remoteRootId || target.provider !== "GOOGLE_DRIVE" || target.syncMode !== "CLOUD_API" || busy || syncingImages) return;
    setSyncingImages(true);
    setMessage("");
    try {
      const result = await apiPost(`/file-hub/cloud/connections/${encodeURIComponent(target.connectionId)}/sync`, {mainCompanySlug:companyKey,allowFullRescan:false});
      await load();
      if(!alive.current)return;
      const progress = result?.data || {};
      setMessage(progress.busy || progress.inProgress ? "Ortak File Hub kuyruğu kayıtlı; otomatik tarama devam eder." : progress.completed === true ? "Ortak indeks tamamlandı; model görseli ilişkileri ayrı otomatik işlemde doğrulanır." : "Ortak indeks adımı döndü. Bağlantılar bölümünde güncel durumu kontrol edin.");
    } catch (error) {
      const forbidden = Number(error?.status) === 403;
      setMessage(forbidden ? "Bu işlem için Firma Sahibi / Yönetici dosya senkronizasyon yetkisi gerekiyor." : error?.message || "Görsel senkronizasyonu tamamlanamadı.");
    } finally {
      setSyncingImages(false);
    }
  };

  const bindPlacement = async () => {
    const source = targets.find((row) => row.purposeCode === "MODEL_SOURCE");
    if (!canOfferPlacementBinding(targets) || busy || bindingPlacement) return;
    // Genel klasör yoluna sessiz yazma: yetkili kullanıcı bir kez onaylar.
    if (!window.confirm("Seçili firmanın mevcut Google Drive hesabında 'yerleşim dosyaları' klasörünü DESEN / Yerleşim-Kalıp kaynağı olarak bağlamak istiyor musunuz? Dosyalar taşınmaz, yalnız okuma ve senkron açılır.")) return;
    setBindingPlacement(true);
    setMessage("");
    try {
      await saveFileHubBinding({
        mainCompanySlug:companyKey, moduleCode: "DESEN", purposeCode: "PLACEMENT",
        storageConnectionId: source.connectionId,
        rootPath: "yerleşim dosyaları",
        readEnabled: true, writeEnabled: false, syncEnabled: true, isDefault: false,
      });
      const rows=await load();
      if(!alive.current)return;
      if(!verifiesDesenBinding(rows?.find(row=>row.purposeCode==="PLACEMENT"),source.connectionId,"yerleşim dosyaları"))throw Error("Atama geri okunarak doğrulanamadı.");
      setMessage("Yerleşim klasörü ataması kaydedildi. File Hub'ın sonraki otomatik taramasında PDF/AI dosyaları indekslenir; model ilişkileri kaynak adına göre ayrıca doğrulanır.");
    } catch (error) {
      setMessage(Number(error?.status) === 403
        ? "Yerleşim atamasını yalnız ana firma sahibi / yetkili yönetici değiştirebilir."
        : error?.message || "Yerleşim klasörü bağlanamadı.");
    } finally {
      setBindingPlacement(false);
    }
  };

  const bindOutgoingCloud = async () => {
    const source = targets.find((row) => row.purposeCode === "MODEL_SOURCE");
    const outgoing = targets.find((row) => row.purposeCode === "OUTGOING_DESIGN");
    if (!canOfferOutgoingCloudBinding(targets) || busy || bindingOutgoing) return;
    if (!window.confirm("Giden desenlerin mevcut '" + (outgoing.rootPath || "giden desenler") + "' AGENT ataması doğrulanamıyor. Bu kaynağı bağlı Google Drive üzerinden, 'giden desenler' klasörüne salt okunur olarak geçirmek istiyor musunuz? Dosyalar taşınmaz veya silinmez. PSD önizlemesi ayrıca doğrulanır.")) return;
    setBindingOutgoing(true);
    setMessage("");
    try {
      await saveFileHubBinding({
        mainCompanySlug:companyKey, moduleCode: "DESEN", purposeCode: "OUTGOING_DESIGN",
        storageConnectionId: source.connectionId,
        rootPath: "giden desenler",
        readEnabled: true, writeEnabled: false, syncEnabled: true, isDefault: false,
      });
      const rows=await load();
      if(!alive.current)return;
      if(!verifiesDesenBinding(rows?.find(row=>row.purposeCode==="OUTGOING_DESIGN"),source.connectionId,"giden desenler"))throw Error("Atama geri okunarak doğrulanamadı.");
      setMessage("Giden desen Drive kaynağı kaydedildi. File Hub indeksleme ve çoklu PSD-model ilişkileri ayrıca kontrol edilmelidir; henüz senkron tamamlandı sayılmaz.");
    } catch (error) {
      setMessage(Number(error?.status) === 403
        ? "Giden desen atamasını yalnız ana firma sahibi / yetkili yönetici değiştirebilir."
        : error?.message || "Giden desen kaynağı değiştirilemedi.");
    } finally {
      setBindingOutgoing(false);
    }
  };

  const readiness = useMemo(() => analyzeDesenStorageTargets(targets), [targets]);
  const connected = readiness.connected;
  const primaryProvider = connected[0]?.provider || "";
  const directReady = readiness.directReady;
  const agentOnly = readiness.agentRows.length > 0;
  const cloudPending = readiness.cloudPending.length > 0;
  const agentPending = readiness.agentPending;
  const offerPlacementBinding = canOfferPlacementBinding(targets);
  const offerOutgoingCloudBinding = canOfferOutgoingCloudBinding(targets);
  const imageTarget = targets.find((row) => row.purposeCode === "MODEL_IMAGE");
  const imageCloudReady = imageTarget?.ok && imageTarget.exact && imageTarget.readEnabled && imageTarget.syncEnabled && imageTarget.connectionStatus === "CONNECTED" && imageTarget.provider === "GOOGLE_DRIVE" && imageTarget.syncMode === "CLOUD_API" && imageTarget.remoteRootId && imageTarget.connectionId;
  const imageProgress = imageSyncStatus?.modelImageSync || null;

  return (
    <section className="dsg-toolbar-card dsg-storage-status" aria-label="Desen dosya bağlantıları">
      <div className="dsg-storage-overview">
        <div className="dsg-storage-title">
          {busy ? <LoaderCircle className="spin" size={17} /> : connected.length ? <ShieldCheck size={17} /> : <TriangleAlert size={17} />}
          <div>
            <strong>Dosya bağlantıları · {connected.length}/{TARGETS.length}</strong>
            <small>{connected.length
              ? `${providerLabel(primaryProvider)} · ${directReady ? "Bulut bağlantısı hazır" : "Dosya hedefi tanımlı"}`
              : "Desen için dosya kaynağı tanımlanmalı"}</small>
          </div>
        </div>
        <div className="dsg-storage-actions">
          {cloudPending ? <span className="dsg-storage-alert"><TriangleAlert size={14} /> Bulut ayarı eksik</span> : null}
          {agentPending.length ? <span className="dsg-storage-alert"><TriangleAlert size={14} /> Agent doğrulanmadı: {agentPending.map((row) => row.label).join(", ")}</span>
            : agentOnly ? <span className="dsg-storage-hint">Agent bağlantısı tanımlı</span> : null}
          {offerPlacementBinding ? <button className="dsg-btn" type="button" disabled={busy || bindingPlacement} onClick={bindPlacement}>
            <FolderOpen size={15} /> {bindingPlacement ? "Yerleşim bağlanıyor…" : "Yerleşim klasörünü bağla"}
          </button> : null}
          {offerOutgoingCloudBinding ? <button className="dsg-btn" type="button" disabled={busy || bindingOutgoing} onClick={bindOutgoingCloud}>
            <FolderOpen size={15} /> {bindingOutgoing ? "Giden desen bağlanıyor…" : "Giden desenleri Drive'a bağla"}
          </button> : null}
          {imageCloudReady ? <button className="dsg-btn primary" type="button" disabled={busy || syncingImages} onClick={syncModelImages}>
            {syncingImages ? <LoaderCircle className="spin" size={15} /> : <RefreshCw size={15} />}
            {syncingImages ? "Eşleştiriliyor…" : "Ortak İndeksi İlerle"}
          </button> : null}
          <button className="dsg-btn" type="button" disabled={busy || syncingImages} onClick={load}>
            <RefreshCw size={15} /> Yenile
          </button>
        </div>
      </div>
      {message ? <div className="dsg-page-message" role="status">{message}</div> : null}
      {imageCloudReady ? <div className="dsg-storage-note" role="status">
        <Cloud size={14} />
        <span>Drive görsel taraması: {imageProgress?.error ? "Hata — " + imageProgress.error : imageProgress?.completedAt ? "Tamamlandı" : imageProgress?.nextPageToken ? "Devam ediyor" : imageSyncStatus?.error ? "Durum okunamadı" : "Kontrol bekliyor"}
          {" · "}{imageProgress?.scannedTotal ?? "—"} dosya incelendi, {imageProgress?.linkedTotal ?? "—"} model bağı güncellendi
          {imageProgress?.lastRunAt ? " · Son tur: " + formatSync(imageProgress.lastRunAt) : ""}
          {imageSyncStatus?.sync?.pendingFolders ? " · Tam File Hub kuyruğu: " + imageSyncStatus.sync.pendingFolders + " klasör" : ""}
        </span>
      </div> : null}
      <details className="dsg-storage-details">
        <summary>Kaynak ve senkronizasyon ayrıntıları</summary>
        <div className="dsg-storage-facts">
          {targets.map((row) => (
            <div key={row.purposeCode} className="dsg-storage-fact">
              {row.ok && row.exact && row.readEnabled !== false && row.syncEnabled !== false ? <CheckCircle2 size={16} /> : <TriangleAlert size={16} />}
              <div>
                <strong>{row.label}</strong>
                <span>{row.ok
                  ? `${row.connectionName || providerLabel(row.provider)} · ${row.rootPath || row.localRootPath || row.remoteRootName || "/"} · ${row.syncMode || "Mod bilinmiyor"} · ${row.connectionStatus || "Durum bilinmiyor"}${row.exact ? row.readEnabled === false ? " · Okuma kapalı" : row.syncEnabled === false ? " · Senkron kapalı" : "" : " · Özel DESEN ataması yok (firma varsayılanı)"}`
                  : "Atama yok"}</span>
                {row.ok ? <small>Son doğrulanmış tarama: {formatSync(row.lastSyncAt)}{row.lastError ? ` · Hata: ${row.lastError}` : ""}</small> : null}
              </div>
            </div>
          ))}
        </div>
        <p className="dsg-storage-note"><FolderOpen size={14} /> Orijinal PSD/AI/PDF, seçili bulut veya yerel sağlayıcıda kalır. R2 yalnız yükleme, önizleme ve önbellek içindir.</p>
      </details>
    </section>
  );
}
