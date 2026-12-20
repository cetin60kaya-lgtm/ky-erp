import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChartColumn,
  CircleAlert,
  CircleCheck,
  FileSpreadsheet,
  RotateCcw,
  Search,
} from "lucide-react";
import { getProductionCenterMachines, getProductionCenterReconciliation } from "../../services/productionCenterApi";
import { buildProductionCanonicalReport } from "./productionCanonicalReport";
import { Field, Status } from "./ImalatShared";
import { formatQty, toneForStatus } from "./imalatData";
import { loadModuleData, moduleLoadMessage } from "../../utils/resilientDataLoader";
import ProductionUnitBatchPanel from "./ProductionUnitBatchPanel.jsx";
import { imalatReportTsv } from "./imalatReportExport";
import "../modules/cleanWorkflow.css";
import "./imalatWorkflow.css";

const initialFilters = {
  baslangic: "",
  bitis: "",
  firma: "",
  model: "",
  partiNo: "",
  makine: "",
  makinaci: "",
  vardiya: "",
  baskiBolgesi: "",
  durum: "",
};

function exportRows(fileName, headers, rows) {
  const blob = new Blob([imalatReportTsv(headers, rows)], { type: "text/tab-separated-values;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export default function ImalatKontrolRapor({ activeMainCompany, initialView = "audit" }) {
  const [view, setView] = useState(initialView);
  const [filters, setFilters] = useState(initialFilters);
  const [audit, setAudit] = useState({ summary: {}, rows: [] });
  const [report, setReport] = useState({ summary: {}, machineRows: [], operatorRows: [], modelRows: [], rows: [] });
  const [loading, setLoading] = useState(true);
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [message, setMessage] = useState("");
  const [appliedFilters, setAppliedFilters] = useState(initialFilters);
  const requestSeq = useRef(0);

  const loadData = useCallback(async (nextFilters) => {
    if (nextFilters.baslangic && nextFilters.bitis && nextFilters.baslangic > nextFilters.bitis) {
      setMessage("Bitiş tarihi başlangıç tarihinden önce olamaz.");
      return;
    }
    const requestId = ++requestSeq.current;
    setLoading(true);
    try {
      const tenant = activeMainCompany?.slug || activeMainCompany?.id || "main";
      const result = await loadModuleData({
        scope: `imalat:${tenant}:rapor:${JSON.stringify(nextFilters)}`,
        sources: {
          models: { critical: true, load: () => getProductionCenterReconciliation(activeMainCompany) },
          machines: { fallback: [], load: () => getProductionCenterMachines(activeMainCompany) },
        },
      });
      if (requestId !== requestSeq.current) return;
      if (result.states.models.status !== "error") {
        const data = result.data.models || {};
        const computed = buildProductionCanonicalReport({
          rows: Array.isArray(data.rows) ? data.rows : [],
          machines: Array.isArray(result.data.machines) ? result.data.machines : [],
        }, nextFilters);
        setAudit(computed.audit);
        setReport(computed.report);
        setAppliedFilters({ ...nextFilters });
      }
      setMessage(moduleLoadMessage(result, "Kanonik İmalat rapor kaynağı okunamadı; son başarılı sonuç korunuyor.", "Makine tanımları geçici olarak okunamadı."));

    } catch (error) {
      if (requestId === requestSeq.current) setMessage(error?.message || "İmalat denetim ve rapor verileri okunamadı.");
    } finally {
      if (requestId === requestSeq.current) setLoading(false);
    }
  }, [activeMainCompany]);

  useEffect(() => {
    const timer = window.setTimeout(() => loadData(initialFilters), 0);
    return () => { window.clearTimeout(timer); requestSeq.current += 1; };
  }, [loadData]);

  useEffect(() => {
    const refresh = () => { void loadData(appliedFilters); };
    window.addEventListener("kyerp:production-refresh", refresh);
    window.addEventListener("kyerp:accounting-refresh", refresh);
    return () => {
      window.removeEventListener("kyerp:production-refresh", refresh);
      window.removeEventListener("kyerp:accounting-refresh", refresh);
    };
  }, [loadData, appliedFilters]);

  const metrics = useMemo(() => [
    ["Açık parti", audit.summary.acikParti || 0, ""],
    ["Kontrol gereken", audit.summary.kontrolGereken || 0, "red"],
    ["Eksik operasyon", report.summary.eksikOperasyon ?? audit.summary.eksikBolge ?? 0, "yellow"],
    ["Bugün basılan", report.summary.bugunBasilanAdet ?? audit.summary.bugunBasilanAdet ?? 0, "green"],
    ["Aktif makine", report.summary.aktifMakine || 0, ""],
    ["Tamamlanan model", report.summary.tamamlananModelAdedi || 0, "green"],
  ], [audit.summary, report.summary]);

  function updateFilter(key, value) {
    setFilters((current) => ({ ...current, [key]: value }));
  }

  function resetFilters() {
    setFilters(initialFilters);
    loadData(initialFilters);
  }

  const yearChoices = Array.from({ length: Math.max(4, new Date().getFullYear() - 2022) }, (_, index) => new Date().getFullYear() - index);
  const selectedFullYear = /^\d{4}-01-01$/.test(filters.baslangic) && filters.bitis === `${filters.baslangic.slice(0, 4)}-12-31`
    ? filters.baslangic.slice(0, 4) : "";
  const filtersDirty = JSON.stringify(filters) !== JSON.stringify(appliedFilters);
  const exportedRows = view === "audit" ? audit.rows : report.rows;
  function exportCurrentView() {
    if (loading || filtersDirty || !exportedRows.length) return;
    const date = new Date().toISOString().slice(0, 10);
    if (view === "audit") {
      exportRows(`imalat-denetim-${date}.tsv`, auditHeaders(), audit.rows);
      return;
    }
    exportRows(`uretim-raporu-${date}.tsv`, reportHeaders(), report.rows);
  }

  return (
    <div className="iw-page imalat-control-center">
      {view === "audit" && <ProductionUnitBatchPanel key={activeMainCompany?.slug || activeMainCompany?.id || "production-unit"} activeMainCompany={activeMainCompany} />}
      <section className="iw-card imalat-control-head">
        <div className="iw-card-head">
          <div>
            <h2><CircleCheck size={18} /> İmalat Denetim ve Rapor</h2>
            <small>Ortak filtrelerle üretim açıklarını denetleyin veya makine, vardiya ve model sonuçlarını inceleyin.</small>
          </div>
          <div className="imalat-control-actions">
            <label>
              <span>Görünüm</span>
              <select value={view} onChange={(event) => setView(event.target.value)}>
                <option value="audit">Operasyon denetimi</option>
                <option value="report">Üretim raporu ve analiz</option>
              </select>
            </label>
            <button className="iw-btn" type="button" disabled={loading || filtersDirty || !exportedRows.length} title="Excel ile açılabilir güvenli TSV dosyası" onClick={exportCurrentView}><FileSpreadsheet size={16} /> Excel (TSV)</button>
          </div>
        </div>

        <div className="iw-card-body">
          <div className="imalat-report-quick">
            <span><strong>{view === "audit" ? "Operasyon Denetimi" : "Üretim Analizi"}</strong><small>Önce filtreyi uygula, sonra tabloyu veya Excel çıktısını incele.</small></span>
            <button className="iw-btn" type="button" aria-expanded={filtersExpanded} onClick={() => setFiltersExpanded((value) => !value)}>{filtersExpanded ? "Filtreleri Kapat" : "Tarih / Model / Makine Filtrelerini Aç"}</button>
          </div>
          {filtersExpanded ? <div className="imalat-shared-filters">
            <Field label="Yıl"><select value={selectedFullYear} onChange={(event) => {
              const selected = event.target.value;
              setFilters((current) => ({
                ...current,
                baslangic: selected ? `${selected}-01-01` : "",
                bitis: selected ? `${selected}-12-31` : "",
              }));
            }}>
              <option value="">Tüm yıllar / özel tarih</option>
              {yearChoices.map((year) => <option key={year} value={String(year)}>{year}</option>)}
            </select></Field>
            <Field label="Başlangıç"><input type="date" value={filters.baslangic} onChange={(event) => updateFilter("baslangic", event.target.value)} /></Field>
            <Field label="Bitiş"><input type="date" value={filters.bitis} onChange={(event) => updateFilter("bitis", event.target.value)} /></Field>
            <Field label="Firma"><input value={filters.firma} onChange={(event) => updateFilter("firma", event.target.value)} placeholder="Firma ara" /></Field>
            <Field label="Model"><input value={filters.model} onChange={(event) => updateFilter("model", event.target.value)} placeholder="Model ara" /></Field>
            <Field label="Makine"><input value={filters.makine} onChange={(event) => updateFilter("makine", event.target.value)} placeholder="No veya ad" /></Field>
            <Field label="Makinacı"><input value={filters.makinaci} onChange={(event) => updateFilter("makinaci", event.target.value)} placeholder="Makinacı ara" /></Field>
            <Field label="Vardiya"><select value={filters.vardiya} onChange={(event) => updateFilter("vardiya", event.target.value)}><option value="">Tümü</option><option>Gündüz</option><option>Gece</option></select></Field>
            <Field label="Baskı bölgesi"><input value={filters.baskiBolgesi} onChange={(event) => updateFilter("baskiBolgesi", event.target.value)} /></Field>
            <Field label="Durum"><select value={filters.durum} onChange={(event) => updateFilter("durum", event.target.value)}><option value="">Tümü</option><option>Tamam</option><option>Eksik Operasyon</option><option>Bekliyor</option><option>İptal</option><option>Kontrol Gerekli</option><option>Geçmiş Tamamlandı</option></select></Field>
            <div className="imalat-filter-buttons">
              <button className="iw-btn primary" type="button" disabled={loading} onClick={() => loadData(filters)}><Search size={16} /> {loading ? "Yükleniyor" : "Uygula"}</button>
              <button className="iw-btn" type="button" onClick={resetFilters}><RotateCcw size={15} /> Temizle</button>
            </div>
          </div> : <p className="imalat-report-filter-note">{filtersDirty ? "Değiştirilen filtreler henüz uygulanmadı." : "Tüm dönemlerin üretimleri ve geçmiş tamamlanan işler görüntüleniyor. Geçmiş aktarım farkları yeni açık imalat borcu sayılmaz. Yıl, tarih, firma, model ve makine filtresi kullanabilirsiniz."}</p>}

          <div className="summary uretim-summary imalat-control-metrics">
            {metrics.map(([label, value, tone]) => <Stat key={label} label={label} value={formatQty(value)} tone={tone} />)}
          </div>
        </div>
      </section>

      {filtersDirty ? <div className="iw-notice"><CircleAlert size={16} /> Filtreler değişti. Raporu ve Excel çıktısını güncellemek için "Uygula" seçin.</div> : null}
      {message ? <div className="iw-notice red"><CircleAlert size={16} /> {message}</div> : null}

      {view === "audit" ? <AuditTable rows={audit.rows} loading={loading} /> : <ReportAnalysis report={report} loading={loading} />}
    </div>
  );
}

function AuditTable({ rows, loading }) {
  return (
    <section className="iw-card">
      <div className="iw-card-head"><div><h2><CircleAlert size={18} /> Operasyon Denetim Listesi</h2><small>Eksik veya kontrol gerektiren satırlar durum rengiyle öne çıkarılır.</small></div><span className="iw-badge b-blue">{rows.length} satır</span></div>
      <div className="iw-table-wrap imalat-control-table">
        <table>
          <thead><tr><th>Görsel</th><th>Model / Firma</th><th>Parti</th><th>Baskı Bölgesi</th><th>Planlanan</th><th>Basılan</th><th>Eksik</th><th>Makine</th><th>Vardiya</th><th>Makinacı</th><th>Zemin</th><th>Durum</th></tr></thead>
          <tbody>
            {rows.length ? rows.map((row) => (
              <tr key={row?.id || `${row?.model}-${row?.partiNo}-${row?.baskiBolgesi}`}>
                <td>{row?.modelImageUrl ? <img className="smart-thumb" src={row.modelImageUrl} alt={row?.model || "Model"} /> : "-"}</td>
                <td><strong>{row?.model || "-"}</strong><small className="imalat-cell-subtitle">{row?.firma || "Firma yok"}</small></td>
                <td>{row?.partiNo || "-"}</td><td>{row?.baskiBolgesi || "-"}</td><td>{formatQty(row?.planlanan)}</td><td>{formatQty(row?.basilan)}</td><td className={Number(row?.eksik || 0) > 0 ? "imalat-number-danger" : ""}>{formatQty(row?.eksik)}</td>
                <td>{[row?.makineNo, row?.makineAdi].filter(Boolean).join(" - ") || "-"}</td><td>{row?.vardiya || "-"}</td><td>{row?.makinaci || "-"}</td><td>{row?.zemin || "-"}</td><td><Status tone={toneForStatus(row?.durum)}>{row?.durum || "-"}</Status></td>
              </tr>
            )) : <tr><td colSpan={12}>{loading ? "Denetim verileri yükleniyor..." : "Filtreye uygun operasyon bulunamadı."}</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ReportAnalysis({ report, loading }) {
  return (
    <div className="imalat-report-analysis">
      <div className="split uretim-entry-bottom">
        <ReportTable title="Makine Bazlı Üretim" headers={["Makine", "Operasyon", "Tamamlanan", "Eksik"]} rows={report.machineRows} loading={loading} render={(row) => [[row?.makineNo, row?.makineAdi].filter(Boolean).join(" - ") || "-", formatQty(row?.operasyonAdedi), formatQty(row?.tamamlananModelAdedi), formatQty(row?.eksik)]} />
        <ReportTable title="Makinacı / Vardiya Performansı" headers={["Makinacı", "Vardiya", "Basılan Bölge", "Tamamlanan"]} rows={report.operatorRows} loading={loading} render={(row) => [row?.makinaci || "-", row?.vardiya || "-", formatQty(row?.basilanBolgeAdedi || row?.operasyonAdedi), formatQty(row?.tamamlananModelAdedi)]} />
      </div>
      <ReportTable title="Model / Baskı Bölgesi Analizi" headers={["Model", "Firma", "Baskı Bölgesi", "Operasyon", "Tamamlanan", "Eksik", "Durum"]} rows={report.modelRows} loading={loading} render={(row) => [row?.model || "-", row?.firma || "-", row?.baskiBolgesi || "-", formatQty(row?.operasyonAdedi), formatQty(row?.tamamlananModelAdedi), formatQty(row?.eksik), <Status key="status" tone={toneForStatus(row?.durum)}>{row?.durum || "-"}</Status>]} />
    </div>
  );
}

function ReportTable({ title, headers, rows, loading, render }) {
  return (
    <section className="iw-card">
      <div className="iw-card-head"><h2><ChartColumn size={17} /> {title}</h2><span className="iw-badge b-blue">{rows.length} kayıt</span></div>
      <div className="iw-table-wrap compact"><table><thead><tr>{headers.map((header) => <th key={header}>{header}</th>)}</tr></thead><tbody>{rows.length ? rows.map((row, rowIndex) => <tr key={row?.id || `${title}-${rowIndex}`}>{render(row).map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>) : <tr><td colSpan={headers.length}>{loading ? "Rapor hazırlanıyor..." : "Kayıt bulunamadı."}</td></tr>}</tbody></table></div>
    </section>
  );
}

function Stat({ label, value, tone = "" }) {
  return <div className={`stat ${tone}`}><span>{label}</span><b>{value}</b></div>;
}

function auditHeaders() {
  return [
    ["model", "Model"], ["firma", "Firma"], ["partiNo", "Parti"], ["baskiBolgesi", "Baskı Bölgesi"],
    ["planlanan", "Planlanan"], ["basilan", "Basılan"], ["eksik", "Eksik"], ["makineNo", "Makine No"],
    ["makineAdi", "Makine Adı"], ["vardiya", "Vardiya"], ["makinaci", "Makinacı"], ["zemin", "Zemin"], ["durum", "Durum"],
  ].map(([key, label]) => ({ key, label }));
}

function reportHeaders() {
  return [
    ["tarih", "Tarih"], ["firma", "Firma"], ["model", "Model"], ["partiNo", "Parti"], ["baskiBolgesi", "Baskı Bölgesi"],
    ["basilan", "Basılan"], ["makineNo", "Makine No"], ["makineAdi", "Makine Adı"], ["vardiya", "Vardiya"], ["makinaci", "Makinacı"], ["durum", "Durum"],
  ].map(([key, label]) => ({ key, label }));
}
