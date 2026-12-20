import { useEffect, useRef, useState } from "react";
import { getEBelgeDetail, getEBelgeFilePreview } from "../../services/eBelgeApi";
import { apiGet, apiPut, getApiActiveMainCompanySlug } from "../../utils/api";

import EBelgeInvoiceModelLink from "../modules/muhasebe/EBelgeInvoiceModelLink";
import { selectOriginalEBelgeFiles } from "../modules/muhasebe/eBelgeOriginalFiles";
import { defaultModelLinkDates, validModelLinkDates, modelLinkRowKey, nextModelLinkRow, model360PreviewUrl } from "./productionModelLinkQueue";
import "./productionModelLinkQueue.css";

const path = "/e-belge/production-model-links";
function dataOf(response) {
  if (!response || response.ok !== true || !response.data) throw Error(response?.error?.message || "Eşleştirme sonucu doğrulanamadı.");
  return response.data;
}
function currentTenant(tenant) {
  if (!tenant || getApiActiveMainCompanySlug() !== tenant) throw Error("Ana firma değişti. Listeyi yeniden açın.");
}

function OriginalDocument({ tenant, row }) {
  const [preview, setPreview] = useState({ loading: true });
  useEffect(() => {
    let canceled = false, url;
    const load = async () => {
      try {
        currentTenant(tenant);
        const detail = await getEBelgeDetail(row.documentId, tenant);
        if (canceled) return;
        currentTenant(tenant);
        const { pdf, xml } = selectOriginalEBelgeFiles(detail.files, detail);
        if (pdf) {
          try {
            const blob = await getEBelgeFilePreview(pdf.id);
            if (await blob.slice(0, 5).text() !== "%PDF-") throw Error("Dosyanın PDF imzası doğrulanamadı.");
            if (canceled) return;
            currentTenant(tenant);
            url = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }));
            setPreview({ url });
            return;
          } catch (error) {
            if (canceled) return;
            currentTenant(tenant);
            setPreview({ message: "Orijinal PDF açılamadı: " + error.message, xml, detail });
          }
        } else {
          setPreview({ message: "Bu belgeye bağlı orijinal PDF bulunamadı.", xml, detail });
        }
      } catch (error) {
        if (!canceled) setPreview({ message: error.message || "Belge alınamadı." });
      }
    };
    void load();
    return () => { canceled = true; if (url) URL.revokeObjectURL(url); };
  }, [tenant, row.documentId]);
  return <section className="pml-preview" aria-label="Belge önizleme">
    <strong>Orijinal belge · {row.documentNo || "Numara yok"}</strong>
    {preview.loading && <p role="status">Belge yükleniyor…</p>}
    {preview.url && <><a href={preview.url} target="_blank" rel="noreferrer">PDF’yi ayrı aç</a><iframe title={"Orijinal PDF " + (row.documentNo || "")} src={preview.url} /></>}
    {preview.message && <p role="status">{preview.message}</p>}
    {preview.xml && <p>Orijinal XML kaydı var. Seçili kalemin XML’den alınan açıklaması: <strong>{row.description || "Açıklama yok"}</strong></p>}
    {!preview.url && preview.detail && !preview.xml && <p>Bu belgede asıl XML de bulunamadı.</p>}
  </section>;
}

export default function ProductionModelLinkQueue({ tenant, onChanged }) {
  const dialog = useRef(null), flight = useRef(false);
  const [dates, setDates] = useState(defaultModelLinkDates);
  const [snapshot, setSnapshot] = useState(null), [pane, setPane] = useState("queue"), [active, setActive] = useState(null);
  const [busy, setBusy] = useState(false), [savingLine, setSavingLine] = useState(false), [notice, setNotice] = useState(""), [error, setError] = useState("");
  const loadSnapshot = async (scope) => {
    currentTenant(tenant);
    const report = dataOf(await apiGet(path, { mainCompanySlug: tenant, ...scope }, { forceFresh:true, timeoutMs:60_000 }));
    currentTenant(tenant);
    if (!Array.isArray(report.ready) || !Array.isArray(report.review)) throw Error("Kalem listesi doğrulanamadı.");
    setSnapshot(report);
  };
  const run = async (fn) => {
    if (flight.current) return;
    flight.current = true; setBusy(true); setError(""); setNotice("");
    try { await fn(); }
    catch (cause) { setError(cause?.message || "İşlem tamamlanamadı."); }
    finally { flight.current = false; setBusy(false); }
  };
  const refresh = (scope) => run(async () => {
    setActive(null); setSnapshot(null);
    if (!validModelLinkDates(scope)) throw Error("Geçerli bir tarih aralığı seçin (en çok 93 gün).");
    await loadSnapshot(scope);
  });
  const open = () => { dialog.current?.showModal(); void refresh(dates); };
  const close = () => { if (!flight.current && !savingLine) dialog.current?.close(); };
  const updateDates = (key, value) => { setDates({ ...dates,[key]:value }); setSnapshot(null); setActive(null); setNotice(""); setError(""); };
  const apply = () => run(async () => {
    if (!snapshot?.canApply || !snapshot?.token || !snapshot.ready.length || !validModelLinkDates(dates)) return;
    setSnapshot(null); setActive(null);
    currentTenant(tenant);
    const result = dataOf(await apiPut(path, { mainCompanySlug:tenant, ...dates, token:snapshot.token, confirm:true }));
    currentTenant(tenant);
    if (!Number.isInteger(result.linked) || result.linked < 0 || result.linked > snapshot.ready.length) throw Error("Toplu bağlama sonucu doğrulanamadı. Listeyi yeniden getirip kontrol edin.");
    setNotice(result.linked + " kesin kalem modeline bağlandı.");
    void onChanged?.();
    await loadSnapshot(dates);
  });

  const ready = snapshot?.ready || [], review = snapshot?.review || [], linked = snapshot?.linked || [];
  const rows = [...ready,...review];
  const proceed = (proof) => {
    const next = nextModelLinkRow(rows, active);
    if (!proof) { setActive(next); return; }
    const done = active;
    if (done) {
      const key = modelLinkRowKey(done);
      setSnapshot(prev => prev && ({
        ...prev,
        token:null,
        ready:prev.ready.filter(row=>modelLinkRowKey(row)!==key),
        review:prev.review.filter(row=>modelLinkRowKey(row)!==key),
        alreadyLinked:(prev.alreadyLinked || 0)+1,
        linked:[{...done,modelIds:[proof.modelId],modelName:proof.modelName},...(prev.linked || []).filter(row=>modelLinkRowKey(row)!==key)],
      }));
      setNotice(done.documentNo + " · " + proof.modelName + " bağlantısı doğrulandı. Toplu bağlamak için listeyi yenileyin.");
    }
    setActive(next);
    void onChanged?.();
  };
  const renderRows = (list, exact = false) => <ul className="pml-list">{list.map(row=><li key={modelLinkRowKey(row)}>
    <div><strong>{row.documentNo || "Belge"}</strong><small>{row.companyName}</small><span>{row.description || "Açıklama yok"}</span></div>
    {exact ? <span><strong>{row.modelName}</strong><small>{row.basisLabel || (row.basis === "PRODUCT_CODE" ? "Ürün kodu aynı" : "Kesin indeks eşleşmesi")}</small></span> :
      <span>{row.suggestions?.length ? <><strong>{row.suggestions[0].modelName}</strong><small>Tahmini öneri · kullanıcı onayı gerekli</small></> : "Model seçimi gerekli"}</span>}
    {row.lineId && <button type="button" disabled={busy} onClick={()=>setActive(row)}>İncele</button>}
  </li>)}</ul>;

  return <>
    <button type="button" className="pc2-link-action" onClick={open}>Belge–Model Eşleştirme</button>
    <dialog ref={dialog} className="pml-dialog" aria-labelledby="pml-title" onCancel={e=>{if(flight.current || savingLine)e.preventDefault();}} onClose={()=>setActive(null)}>
      <header className="pml-header"><div><h2 id="pml-title">Belge–Model Eşleştirme</h2><small>Fatura veya irsaliyeyi değiştirmeden kalemi Desen 360 kartına bağlayın.</small></div><button type="button" onClick={close} disabled={busy || savingLine}>Kapat</button></header>
      <form className="pml-bar" onSubmit={e=>{e.preventDefault();void refresh(dates);}}>
        <label>Başlangıç <input type="date" required value={dates.from} max={dates.to} onChange={e=>updateDates("from",e.target.value)} disabled={busy || Boolean(active)} /></label>
        <label>Bitiş <input type="date" required value={dates.to} min={dates.from} onChange={e=>updateDates("to",e.target.value)} disabled={busy || Boolean(active)} /></label>
        <button type="submit" disabled={busy || Boolean(active)}>Listeyi getir</button>
      </form>
      {notice && <p className="pml-feedback" role="status">{notice}</p>}
      {error && <p className="pml-feedback pml-error" role="alert">{error}</p>}
      {busy && <p role="status">İşleniyor…</p>}
      {active ? <div className="pml-work">
        <OriginalDocument key={active.documentId} tenant={tenant} row={active}/>
        <section className="pml-actions" aria-label="Model seçimi">
          <p><strong>{active.companyName}</strong><br />{active.description || "Açıklama yok"}</p>
          <div className="pml-bar"><button type="button" onClick={()=>setActive(null)} disabled={savingLine}>Listeye dön</button>
            <button type="button" onClick={()=>proceed()} disabled={savingLine || !nextModelLinkRow(rows,active)}>Sonraki</button></div>
          <EBelgeInvoiceModelLink key={modelLinkRowKey(active)} documentId={active.documentId}
            line={{ id:active.lineId, description:active.description }} mainCompanySlug={tenant}
            onLinked={proceed} onSaving={setSavingLine} productionQueue suggestions={active.suggestions || (active.modelId ? [{ modelId:active.modelId }] : [])} />
        </section>
      </div> : snapshot && <>
        <div className="pml-bar" aria-label="Eşleştirme görünümü">
          <button type="button" aria-pressed={pane==="queue"} onClick={()=>setPane("queue")}>İş listesi ({ready.length + review.length + (snapshot.remainingExact || 0)})</button>
          <button type="button" aria-pressed={pane==="linked"} onClick={()=>setPane("linked")}>Eşleşenler ({snapshot.alreadyLinked || 0})</button>
        </div>
        {pane==="linked" ? <section aria-label="Eşleşenler">
          {!linked.length ? <p>Seçilen dönemde gösterilecek bağlı kalem yok.</p> : <ul className="pml-list">{linked.map(row=><li key={modelLinkRowKey(row)}><div><strong>{row.documentNo}</strong><small>{row.companyName}</small><span>{row.description}</span></div><span>{row.modelName || "Model bağlantısı kayıtlı"}</span>
            {row.modelIds?.length===1&&<a href={model360PreviewUrl(row.modelIds[0])} target="_blank" rel="noreferrer">Desen 360</a>}</li>)}</ul>}
          {(snapshot.alreadyLinked || 0)>linked.length && <small>İlk {linked.length} bağlantı gösteriliyor; sayaç tüm dönemi kapsar.</small>}
        </section> : <>
          {ready.length>0 && <section aria-label="Kesin indeks eşleşmeleri"><div className="pml-bar"><h3>Kesin eşleşmeler ({ready.length})</h3>
            {snapshot.canApply && <button type="button" className="pml-primary" disabled={busy || !snapshot.token} onClick={apply}>{ready.length} kesin kalemi toplu bağla</button>}
          </div>{snapshot.remainingExact>0&&<p>Sonraki partilerde {snapshot.remainingExact} kesin kalem daha var.</p>}{renderRows(ready,true)}</section>}
          <section aria-label="Elle eşleştirme"><h3>İncelenecek kalemler ({review.length})</h3>{review.length>0 ? renderRows(review) : <p>Bu listede elle model seçimi bekleyen kalem yok.</p>}</section>
          {snapshot.reviewTruncated && <p>Liste sınırına ulaşıldı. Diğer kalemler için daha dar bir tarih aralığı seçin.</p>}
        </>}
      </>}
    </dialog>
  </>;
}
