import {openModel360Card} from "../../components/shared/model360Bridge";
const placementLabel={READY:"Hazır",WAITING:"Teknik iş bekliyor",REVIEW:"Teknik kanıt eksik",REVISION_PENDING:"Revize bekliyor",ARCHIVE_CLOSED:"—"};
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, FileImage, LoaderCircle, Palette, RefreshCw, Search } from "lucide-react";
import { downloadDesignReport, getDesignCompanies, getDesignReports } from "../../services/desenWorkflowApi";
import { loadModuleData, moduleLoadMessage } from "../../utils/resilientDataLoader";
import { DesenImage, EmptyState, formatDate, MODEL_STATUSES, Pager, PRINT_AREAS, StatusBadge } from "./DesenWorkflowShared";

export default function DesenRaporlari({ activeMainCompany }) {
  const [report, setReport] = useState({ rows: [], summary: {} });
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [reportVerified,setReportVerified]=useState(false);
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState({ q: "", companyId: "", status: "", printAreaCode: "", placementStatus: "", dyehouseStatus: "", dateField: "createdAt", dateFrom: "", dateTo: "", sort: "created_desc", issue:"" });
  const load = useCallback(async () => {
    if (!activeMainCompany?.slug && !activeMainCompany?.id) return;
    setLoading(true);setReportVerified(false);
    try {
      const tenant = activeMainCompany?.slug || activeMainCompany?.id;
      const result = await loadModuleData({
        scope: `desen:${tenant}:rapor:${JSON.stringify(filters)}`,
        sources: {
          report: { critical: true, load: () => getDesignReports(activeMainCompany, filters) },
          companies: { fallback: [], load: () => getDesignCompanies(activeMainCompany) },
        },
      });
      if (result.states.report.status !== "error") setReport(result.data.report || { rows: [], summary: {} });
      setReportVerified(result.states.report.status==="success");
      if (result.states.companies.status !== "error") setCompanies(result.data.companies || []);
      setMessage(moduleLoadMessage(result, "Desen raporu alınamadı; son başarılı rapor korunuyor.", "Firma filtresi yenilenemedi; rapor verileri kullanılabilir."));
    } catch (error) { setMessage(error?.message || "Desen raporları yüklenemedi."); }
    finally { setLoading(false); }
  }, [activeMainCompany, filters]);
  useEffect(() => { const timer = window.setTimeout(load, 220); return () => window.clearTimeout(timer); }, [activeMainCompany?.slug, filters.q, filters.companyId, filters.status, filters.printAreaCode, filters.placementStatus, filters.dyehouseStatus, filters.dateField, filters.dateFrom, filters.dateTo, filters.sort, filters.issue, load]);
  useEffect(() => { setPage(0); }, [filters.q, filters.companyId, filters.status, filters.printAreaCode, filters.placementStatus, filters.dyehouseStatus, filters.dateField, filters.dateFrom, filters.dateTo, filters.sort, filters.issue]);
  const pageCount = Math.ceil(report.rows.length / 100);
  const visibleRows = report.rows.slice(page * 100, page * 100 + 100);
  const cards = [
    ["Toplam Model", report.summary.totalModels ?? report.summary.modelCount, FileImage, "blue"], ["Firma bağlantısı eksik", report.summary.missingCompany, AlertTriangle, "orange"],
    ["Ana görsel kaydı yok", report.summary.noImage, FileImage, "orange"], ["Görsel analizi bekleyen", report.summary.aiPending, RefreshCw, "blue"], ["Görsel inceleme gerekli",report.summary.aiReview,AlertTriangle,"orange"],
    ["Aktif kanal planı eksik", report.summary.noChannels, Palette, "yellow"], ["Teknik kanıt eksik", report.summary.technicalReview, AlertTriangle, "orange"],
    ["Teknik iş bekliyor", report.summary.placementWaiting, AlertTriangle, "orange"], ["Yerleşim hazır", report.summary.placementReady, CheckCircle2, "teal"], ["2026 arşiv · işlem kapalı", report.summary.placementArchiveClosed, CheckCircle2, "blue"],
    ["Revize bekliyor", report.summary.revisionPending, AlertTriangle, "orange"], ["Boyahaneye hazır", report.summary.dyehouseReady, CheckCircle2, "teal"], ["Üretim hazırlığı tamam", report.summary.productionReady, CheckCircle2, "green"],
  ];
  const issues=["","MISSING_COMPANY","NO_IMAGE","AI_PENDING","AI_REVIEW","NO_CHANNELS","TECH_REVIEW","TECH_WAITING","PLACEMENT_READY","ARCHIVE","REVISION","DYE_READY","PRODUCTION_READY"];
  return <>
    <section className="dsg-summary-grid reports">{cards.map(([label,value,Icon,tone],i)=>i===9?null:<article className={tone} key={label}><button type="button" className="dsg-summary-action" disabled={!reportVerified||loading} aria-pressed={filters.issue===issues[i]} onClick={()=>setFilters(old=>({...old,issue:old.issue===issues[i]?"":issues[i]}))}><Icon size={21}/><div><span>{label}</span><strong>{reportVerified?(value??"—"):"—"}</strong></div></button></article>)}</section>{filters.issue&&<button type="button" className="dsg-btn" onClick={()=>setFilters(old=>({...old,issue:""}))}>Kontrol filtresini kaldır</button>}
    <section className="dsg-toolbar-card"><div className="dsg-filter-grid reports"><label className="dsg-search"><Search size={16} /><input value={filters.q} onChange={(event) => setFilters((current) => ({ ...current, q: event.target.value }))} placeholder="Model ara" /></label><select value={filters.companyId} onChange={(event) => setFilters((current) => ({ ...current, companyId: event.target.value }))}><option value="">Tüm firmalar</option>{companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}</select><select value={filters.printAreaCode} onChange={(event) => setFilters((current) => ({ ...current, printAreaCode: event.target.value }))}><option value="">Tüm baskı bölgeleri</option>{PRINT_AREAS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select><select value={filters.placementStatus} onChange={(event) => setFilters((current) => ({ ...current, placementStatus: event.target.value }))}><option value="">Tüm yerleşimler</option><option value="REVIEW">Teknik kanıt eksik</option><option value="WAITING">Teknik iş bekliyor</option><option value="READY">Hazır</option><option value="REVISION_PENDING">Revize bekliyor</option></select><select value={filters.dyehouseStatus} onChange={(event) => setFilters((current) => ({ ...current, dyehouseStatus: event.target.value }))}><option value="">Tüm Boyahane durumları</option><option value="WAITING">Bekliyor</option><option value="READY">Hazır</option><option value="REVISION_PENDING">Revize</option></select><select value={filters.status} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value }))}><option value="">Tüm model durumları</option>{MODEL_STATUSES.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select><select value={filters.dateField} onChange={(event) => setFilters((current) => ({ ...current, dateField: event.target.value }))}><option value="createdAt">Tarih: ERP'ye Eklenme</option><option value="sourceModifiedAt">Tarih: Dosya Tarihi</option><option value="updatedAt">Tarih: Son Güncelleme</option></select><input className="dsg-date-input" type="date" aria-label="Rapor başlangıç tarihi" value={filters.dateFrom} onChange={(event) => setFilters((current) => ({ ...current, dateFrom: event.target.value }))} /><input className="dsg-date-input" type="date" aria-label="Rapor bitiş tarihi" value={filters.dateTo} onChange={(event) => setFilters((current) => ({ ...current, dateTo: event.target.value }))} /><select value={filters.sort} onChange={(event) => setFilters((current) => ({ ...current, sort: event.target.value }))}><option value="created_desc">Yeni Eklenenler</option><option value="source_desc">Yeni Dosya Tarihi</option><option value="updated_desc">Son Güncellenenler</option><option value="name_asc">Model A-Z</option></select><button className="dsg-btn" onClick={load}><RefreshCw size={16} /> Yenile</button><button className="dsg-btn primary" disabled={!reportVerified||loading} onClick={() => downloadDesignReport(activeMainCompany, filters).catch((error) => setMessage(error?.message || "Excel indirilemedi."))}><Download size={16} /> Aynı Filtrelerle CSV (Excel)</button></div></section>
    {message && <div className="dsg-page-message">{message}</div>}
    <section className="dsg-card"><header className="dsg-card-head"><div><h2>Desen Kontrol Raporu</h2><p>Filtre kapsamındaki gerçek kayıtlar ve teknik kanıtlar. Üretim hazırlığı tamam, aktif üretim anlamına gelmez. Bir model birden fazla kontrol başlığında yer alabilir.</p></div><span>{report.rows.length} kayıt</span></header>{loading ? <div className="dsg-loading"><LoaderCircle className="spin" /> Rapor hazırlanıyor…</div> : !report.rows.length ? <EmptyState title="Rapor sonucu yok" text="Filtreleri değiştirerek tekrar deneyin." /> : <><div className="dsg-table-wrap"><table className="dsg-table report-table"><thead><tr><th>Görsel</th><th>Model</th><th>Firma</th><th>Baskı Bölgeleri</th><th>Kanal</th><th>Kalıp</th><th>Benzersiz Boya</th><th>Kayıtlı Renk</th><th>Eksik Renk</th><th>Yerleşim Dosyası</th><th>Teknik Durum</th><th>Boyahane</th><th>Durum</th><th>ERP Eklenme</th><th>Dosya Tarihi</th><th>Son İşlem</th></tr></thead><tbody>{visibleRows.map((model) => <tr key={model.id} onClick={() => openModel360Card({modelId:model.id,tab:"design",source:"desen"})}><td><span className="dsg-table-thumb">{model.mainImage ? <DesenImage src={model.mainImage.thumbnailUrl || model.mainImage.previewUrl} alt="" /> : <FileImage />}</span></td><td><strong>{model.modelName}</strong></td><td>{model.companyName}</td><td>{model.operations.map((operation) => operation.printAreaName).join(", ")}</td><td>{model.totals.activeChannelCount}</td><td>{model.totals.totalMoldCount}</td><td>{model.totals.uniqueColorCount}</td><td>{model.totals.registeredColorCount}</td><td>{model.totals.unresolvedColorCount}</td><td>{Array.isArray(model.files)?(model.files.some(f=>["PLACEMENT","PLACEMENT_PDF","PLACEMENT_IMAGE","PLACEMENT_FILE"].includes(f.role))?"Var":"Yok"):"—"}</td><td>{placementLabel[model.technicalEvidence?.placement]||"—"}</td><td>{model.technicalEvidence?.dyehouseReady?"Hazır":model.technicalEvidence?.hasChannels?"Kontrol gerekli":"—"}</td><td>{model.technicalEvidence?.placement==="ARCHIVE_CLOSED"?"Arşiv":<StatusBadge value={model.status}/>}</td><td>{formatDate(model.createdAt)}</td><td>{formatDate(model.sourceModifiedAt)}</td><td>{formatDate(model.updatedAt)}</td></tr>)}</tbody></table></div><Pager index={page} count={pageCount} onPrevious={() => setPage((value) => Math.max(0, value - 1))} onNext={() => setPage((value) => Math.min(pageCount - 1, value + 1))} /></>}</section>
  </>;
}
