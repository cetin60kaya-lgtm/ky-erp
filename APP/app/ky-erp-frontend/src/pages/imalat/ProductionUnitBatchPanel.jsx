import { useRef, useState } from "react";
import { apiPut } from "../../utils/api";
import { parseProductionUnitManifest, productionUnitFingerprint } from "./productionUnitManifest.js";

const base = "/production-center/production-unit-evidence";
export default function ProductionUnitBatchPanel({ activeMainCompany }) {
  const slug = activeMainCompany?.slug || activeMainCompany?.mainCompanySlug || "";
  const [file, setFile] = useState(null);
  const [progress, setProgress] = useState("");
  const [preview, setPreview] = useState(null);
  const [checked, setChecked] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  function reset(next) { setFile(next);setPreview(null);setChecked(false);setMessage(""); }
  async function prepare() {
    if (!file || !slug || working.current) return;
    working.current = true;setBusy(true);setMessage("");setPreview(null);setChecked(false);
    try {
      if (file.size > 131072) throw new Error("CSV dosyası 128 KB sınırını aşıyor.");
      const groups = parseProductionUnitManifest(new TextDecoder("utf-8", {fatal:true}).decode(await file.arrayBuffer()));
      const items = [], tokens = [];
      for (let i = 0; i < groups.length; i++) {
        setProgress(`Özgün belgeler doğrulanıyor: ${i+1}/${groups.length}`);
        const res = await apiPut(base + "/prepare", {mainCompanySlug:slug, ...groups[i]}, {timeoutMs:30000});
        const data = res?.data;
        if (!res?.ok || !data?.token || data.rows?.length !== groups[i].lines.length) throw new Error(groups[i].documentNo + ": kaynak önizlemesi tamamlanmadı.");
        tokens.push(data.token); items.push(...data.rows);
      }
      setPreview({tokens, rows:items, fingerprint:await productionUnitFingerprint(tokens)});
    } catch (error) { setMessage(error?.message || "Önizleme tamamlanmadı. Hiçbir birim kanıtı onaylanmadı."); }
    finally { working.current = false;setBusy(false);setProgress(""); }
  }
  async function confirm() {
    if (!checked || !preview || working.current) return;
    working.current = true;setBusy(true);setMessage("");
    try {
      const res = await apiPut(base + "/confirm", {mainCompanySlug:slug,tokens:preview.tokens,fingerprint:preview.fingerprint,confirm:true}, {timeoutMs:30000});
      if (!res?.ok || res.data?.lines !== preview.rows.length || !res.data?.unchangedOriginals) throw new Error("Toplu sonuç teyit edilemedi.");
      setMessage(`${res.data.documents} belge / ${res.data.lines} satır doğrulandı. Özgün belge ve kayıtlar değişmedi.`);
      setPreview(null);setChecked(false);
      window.dispatchEvent(new Event("kyerp:production-refresh"));
    } catch (error) { setMessage(error?.message || "Onay teyit edilemedi. Sonucu görmek için yeniden önizleyin.");setPreview(null);setChecked(false); }
    finally { working.current = false;setBusy(false); }
  }
  if (!slug) return null;
  return (
    <details className="iw-card">
      <summary>Üretim birimi kanıtı · Toplu Adet onayı</summary>
      <p>Yalnız resmi PDF’de Adet görünen ve XML’de NIU kalan, modeli bağlı satırlar. Orijinal XML, muhasebe ve stok değişmez.</p>
      <label>Doğrulanmış kanıt CSV <input aria-label="Doğrulanmış kanıt CSV" type="file" accept=".csv,text/csv" disabled={busy} onChange={e=>reset(e.target.files?.[0] || null)} /></label>
      <button className="iw-btn" type="button" disabled={!file || busy} onClick={prepare}>Toplu önizle</button>
      {progress && <p role="status">{progress}</p>}
      {message && <p role="status">{message}</p>}
      {preview && <section>
        <p><strong>{preview.tokens.length} belge · {preview.rows.length} satır</strong> <small title={preview.fingerprint}>Önizleme izi: {preview.fingerprint.slice(0,12)}</small></p>
        <div style={{overflow:"auto", maxHeight:"20rem"}}>
          <table aria-label="Doğrulanan üretim birimleri">
            <thead><tr><th>Belge</th><th>Satır</th><th>Kalem</th><th>PDF Adet</th><th>Kaynak</th></tr></thead>
            <tbody>{preview.rows.map(row=><tr key={row.ettn+":"+row.lineNo}>
              <td title={row.ettn}>{row.documentNo}</td><td>{row.lineNo}</td><td>{row.description}</td>
              <td>{row.qty.toLocaleString("tr-TR")} Adet{row.alreadyVerified ? " (doğrulanmış)" : ""}</td>
              <td title={`PDF: ${row.pdfSha} | XML: ${row.xmlSha}`}>PDF {row.pdfSha.slice(0,8)} · XML NIU</td>
            </tr>)}</tbody>
          </table>
        </div>
        <label><input type="checkbox" checked={checked} disabled={busy} onChange={e=>setChecked(e.target.checked)} /> Bu önizlemedeki miktar ve Adet bilgilerini özgün PDF’ler ve kanıt listesiyle karşılaştırdım.</label>{" "}
        <button className="iw-btn" type="button" disabled={!checked || busy} onClick={confirm}>Tüm üretim birimlerini onayla</button>
      </section>}
    </details>
  );
}
