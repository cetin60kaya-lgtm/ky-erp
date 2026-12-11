import EBelgeIncomingSourceReview from "./EBelgeIncomingSourceReview.jsx";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, FileText, RefreshCw } from "lucide-react";
import { apiGet } from "../../../utils/api";
import {canonicalCompanySlug} from "../../../utils/companyIdentity";
import "./incomingDispatchBillingWorkspace.css";
import IsnetPartialWorkflow from "./IsnetPartialWorkflow";
import {canPrepareDispatch,invoicePreparationCandidates,batchInvoiceCandidates} from "./eBelgeWorkQueue.js";
import EBelgeBatchDraft from "./EBelgeBatchDraft.jsx";

const fmt = n => Number(n).toLocaleString("tr-TR",{maximumFractionDigits:3});
const unwrap = value => value?.data?.data ?? value?.data ?? value ?? {};
const day = value => {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? String(value) : parsed.toLocaleDateString("tr-TR");
};
const roleName = role => ({
  CUSTOMER: "Müşteri irsaliyesi",
  SUPPLIER: "Tedarikçi irsaliyesi",
  BOTH: "Müşteri ve tedarikçi · kontrol",
  UNCLASSIFIED: "Cari türü belirlenmemiş",
}[role] || "Cari türü kontrolü");

export default function IncomingDispatchBillingWorkspace({ activeMainCompany, onOpenDocument, actionContext, onConvertIncomingDispatch, onConvertOutgoingDispatch, onOpenReviewDrafts, onOpenExistingDispatchDraft }) {
  const [data, setData] = useState({ loading: true, error: "", rows: [], summary: {}, truncated: false });
  const [filter, setFilter] = useState("CUSTOMER_ACTIVE");
  const [search, setSearch] = useState("");
  const [period,setPeriod]=useState({from:"",to:""});
  const [partial, setPartial] = useState(null),[batch,setBatch]=useState(null);
  const slug = canonicalCompanySlug(activeMainCompany);
  const refresh = useCallback(async () => {
    if (!slug) {
      setData({ loading: false, error: "Ana firma seçimi zorunludur.", rows: [], summary: {}, truncated: false });
      return;
    }
    setData(old => ({ ...old, loading: true, error: "" }));
    try {
      const result = unwrap(await apiGet("/muhasebe/incoming-dispatches/billing", {
        mainCompanySlug: slug, _ts: Date.now(),
      }));
      if (canonicalCompanySlug(result.mainCompanySlug)!==slug||!Array.isArray(result.rows)) throw Error("Gelen irsaliye firma kapsamı doğrulanamadı.");
      setData({ loading: false, error: "", rows: result.rows,
        summary: result.summary || {}, truncated: result.truncated === true });
    } catch (error) {
      setData({loading:false,rows:[],summary:{},truncated:false,error:error?.message||"Gelen irsaliye bağlantıları alınamadı."});
    }
  }, [slug]);
  useEffect(() => { setPartial(null); setBatch(null); void refresh(); }, [refresh]);

  useEffect(()=>{if(actionContext?.targetModule!=="e-belge"||actionContext.targetTab!=="gelen-irsaliyeler")return;if(["CUSTOMER_MISSING","CUSTOMER_DISPATCH_MISSING","ROLE_REVIEW","XML_PENDING","CUSTOMER_TO_INVOICE","CUSTOMER_READY_DISPATCH","CUSTOMER_READY_INVOICE","CUSTOMER_REVIEW"].includes(actionContext.billingFilter)){setFilter(actionContext.billingFilter);setSearch("");setPeriod({from:actionContext.from||"",to:actionContext.to||""});setPartial(null)}},[actionContext?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  const dated=useMemo(()=>data.rows.filter(row=>{const d=String(row.issueDate||"").slice(0,10);return (!period.from||d>=period.from)&&(!period.to||d<=period.to)}),[data.rows,period]);
  const shown = useMemo(() => dated.filter(row => {
    const matches = filter === "ALL" ||
      (filter === "CUSTOMER_ACTIVE" && row.companyType === "CUSTOMER" && row.workLifecycle?.state !== "BILLED") ||
      (filter === "CUSTOMER_READY_DISPATCH" && canPrepareDispatch(row)) ||
      (filter === "CUSTOMER_READY_INVOICE" && invoicePreparationCandidates(row).length>0) ||
      (filter === "CUSTOMER_TO_INVOICE" && row.companyType === "CUSTOMER" && row.workLifecycle?.awaitingInvoice === true) ||
      (filter === "CUSTOMER_BILLED" && row.companyType === "CUSTOMER" && row.workLifecycle?.state === "BILLED") ||
      (filter === "CUSTOMER_DISPATCH_MISSING" && row.companyType === "CUSTOMER" && row.dispatchLinkStatus === "DISPATCH_LINK_MISSING") ||
      (filter === "CUSTOMER_MISSING" && row.companyType === "CUSTOMER" && row.status === "INVOICE_LINK_MISSING") ||
      (filter === "CUSTOMER_LINKED" && row.companyType === "CUSTOMER" && row.status === "INVOICE_LINKED") ||
      (filter === "CUSTOMER_REVIEW" && row.companyType === "CUSTOMER" && (!row.workLifecycle || row.workLifecycle.review)) ||
      (filter === "SUPPLIER" && row.companyType === "SUPPLIER") ||
      (filter === "XML_PENDING" && row.xmlPending===true) ||
      (filter === "ROLE_REVIEW" && row.status === "ROLE_REVIEW");
    return matches && (row.dispatchNo + " " + row.companyName + " " + (row.invoiceNumbers || []).join(" "))
      .toLocaleLowerCase("tr-TR").includes(search.toLocaleLowerCase("tr-TR").trim());
  }), [dated, filter, search]);

  const batchCandidates=useMemo(()=>batchInvoiceCandidates(shown),[shown]);
  const count=predicate=>data.loading||data.error||data.truncated?null:dated.filter(predicate).length;
  const filters = [
    ["CUSTOMER_READY_DISPATCH", "Sevk taslağı adayı", count(canPrepareDispatch)],
    ["CUSTOMER_READY_INVOICE", "Fatura taslağı adayı", count(x=>invoicePreparationCandidates(x).length>0)],
    ["CUSTOMER_ACTIVE", "Açık İşler · Aktif", count(x=>x.companyType==="CUSTOMER"&&x.workLifecycle?.state!=="BILLED")],
    ["CUSTOMER_TO_INVOICE", "Faturalandırılacak", count(x=>x.companyType==="CUSTOMER"&&x.workLifecycle?.awaitingInvoice===true)],
    ["CUSTOMER_BILLED", "Faturalandırılmış · Pasif", count(x=>x.companyType==="CUSTOMER"&&x.workLifecycle?.state==="BILLED")],
    ["CUSTOMER_REVIEW", "Mutabakat Gereken", count(x=>x.companyType==="CUSTOMER"&&(!x.workLifecycle||x.workLifecycle.review))],
    ["SUPPLIER", "Tedarikçi İrsaliyeleri", count(x=>x.companyType==="SUPPLIER")],
    ["XML_PENDING", "Resmî XML Bekleyen", count(x=>x.xmlPending===true)],
    ["ROLE_REVIEW", "Cari Türü Kontrolü", count(x=>x.status==="ROLE_REVIEW")],
    ["ALL", "Tümü", count(()=>true)],
  ];

  return <section className="idb-root" aria-label="Gelen irsaliye müşteri tedarikçi fatura bağlantısı">
    <header className="idb-header">
      <div><h3>Müşteri İrsaliye ve Faturalandırma Takibi</h3>
        <p>Müşteri işlerinde kapanış kalem bazında tam faturalandırmaya bağlıdır. Tedarikçi takibi ayrıdır.</p>
      </div>
      <div><button type="button" disabled={data.loading||Boolean(data.error)||data.truncated||!batchCandidates.length} onClick={()=>setBatch(batchCandidates)}>Toplu Fatura Taslağı Hazırla</button> <button type="button" onClick={() => void refresh()} disabled={data.loading}><RefreshCw size={15}/> Yenile</button></div>
    </header>
    <div className="idb-filters" role="group" aria-label="Gelen irsaliye ayrımı">
      {filters.map(([key, label, count]) => <button type="button" key={key}
        aria-pressed={filter === key} className={filter === key ? "active" : ""}
        onClick={() => setFilter(key)}>{label} <b>{count??"—"}</b></button>)}
    </div>
    {(period.from||period.to)&&<div>Kaynak belge dönemi: {period.from||"—"} – {period.to||"—"} <button type="button" onClick={()=>setPeriod({from:"",to:""})}>Tüm Dönem</button></div>}
    <label className="idb-search">Belge no / firma ara
      <input value={search} onChange={event => setSearch(event.target.value)}
        placeholder="Örneğin Taha, irsaliye numarası" />
    </label>
    {data.error && <div className="idb-error" role="alert"><AlertTriangle size={16}/> {data.error}</div>}
    {data.truncated && <div className="idb-warning">Son 2.000 gelen irsaliye kontrol edildi. Daha eski kayıtlar bu sayımda bulunmayabilir.</div>}
    {batch&&<EBelgeBatchDraft key={slug} slug={slug} candidates={batch} onOpenReviewDrafts={onOpenReviewDrafts} onClose={()=>{setBatch(null);void refresh()}}/>}
    {partial && <IsnetPartialWorkflow key={slug+":"+partial.id} row={partial} slug={slug} onClose={()=>setPartial(null)}/>}
    {data.loading ? <p className="idb-loading">Fatura bağları kontrol ediliyor…</p> :
      <div className="idb-scroll"><table>
        <thead><tr><th>İrsaliye / Tarih</th><th>Firma</th><th>İrsaliye Türü</th>
          <th>Giden Sevk Bağı</th><th>Fatura Bağı</th><th>Miktar ve İş Durumu</th><th>İşlem</th></tr></thead>
        <tbody>
          {shown.map(row => <tr key={row.id}>
            <td><strong>{row.dispatchNo || "No bekliyor"}</strong><small>{day(row.issueDate)}</small>{row.xmlPending&&<small>Resmî XML bekleniyor</small>}</td>
            <td>{row.companyName || "Cari eşleşmesi bekliyor"}</td>
            <td>{roleName(row.companyType)}{row.roleSource==="VERIFIED_SALES_HISTORY"&&<small> · Satış faturası geçmişi</small>}{row.roleSource==="VERIFIED_PURCHASE_HISTORY"&&<small> · Alış faturası geçmişi</small>}{row.roleSource==="ROLE_CONFLICT_REVIEW"&&<small> · Cari kontrolü</small>}{row.documentRoleReview&&<small>{({CUSTOMER_WORK_EVIDENCE:"Belge bazında müşteri işi kanıtı",SUPPLIER_PURCHASE_EVIDENCE:"Belge bazında tedarikçi alımı kanıtı",REVIEW_REQUIRED:"Belge rolü doğrulanamadı"})[row.documentRoleReview.state]||"Belge rolü incelemede"} · İşlem yetkisi kapalı{row.documentRoleReview.evidenceIds?.length?" · "+row.documentRoleReview.evidenceIds.length+" doğrulanmış bağlantı":""}</small>}</td>
            <td>{row.companyType!=="CUSTOMER"?"—":row.dispatchLinkStatus==="DISPATCH_LINKED"?<span className="idb-linked">{row.outgoingDispatchNumbers?.join(", ")||"Sevk bağı mevcut"}</span>:<span className="idb-pending">Sevk bağı bulunamadı</span>}</td>
            <td>{row.status === "ROLE_REVIEW" ?
              <span className="idb-note"><AlertTriangle size={14}/> Cari türünü doğrula</span> :
              row.status === "INVOICE_LINKED" ?
              <span className="idb-linked"><CheckCircle2 size={14}/> {row.invoiceNumbers?.join(", ") || "Fatura bağı mevcut"}</span> :
              <span className="idb-pending">Fatura bağlantısı bulunamadı · kontrol bekliyor</span>}</td>
            <td>{row.companyType==="CUSTOMER"?<><strong className={row.workLifecycle?.state==="BILLED"?"idb-linked":"idb-pending"}>{{BILLED:"Faturalandırılmış · Pasif",PARTIAL:"Kısmi faturalandırılmış",AWAITING_INVOICE:"Faturalandırılacak",OPEN:"Açık · sevk bekliyor",REVIEW_REQUIRED:"Aktif · mutabakat gerekli"}[row.workLifecycle?.state]||"Aktif · mutabakat gerekli"}</strong>{row.workLifecycle?.units?.map(u=><small key={u.unit}>{u.unit} · Gelen {fmt(u.incoming)} · Sevk {fmt(u.shipped)} · Faturalanan {fmt(u.billed)} · {row.workLifecycle.review?"Bakiye teyit bekliyor":"Kalan "+fmt(u.remaining)}{!row.workLifecycle.review&&u.awaitingInvoice>0?" · Fatura bekleyen "+fmt(u.awaitingInvoice):""}</small>)}</>:"—"}</td>
            <td><button type="button" onClick={() => onOpenDocument?.(row.id)}>
              <FileText size={14}/> İrsaliyeyi Aç
            </button><EBelgeIncomingSourceReview key={slug+":"+row.id+":"+row.companyId} slug={slug} row={row} onOpenDraft={onOpenExistingDispatchDraft} onPrepare={onConvertIncomingDispatch}/>{row.companyType==="CUSTOMER"&&row.companyCardRole==="CUSTOMER"&&<><button type="button" disabled={!onConvertIncomingDispatch||!canPrepareDispatch(row)} onClick={()=>onConvertIncomingDispatch?.(row)}>Giden İrsaliye Oluştur</button>{Array.isArray(row.invoiceCandidates)&&row.invoiceCandidates.some(c=>c.reservationState==="RESERVED")&&<span>Aktif fatura taslağı mevcut · Fatura Taslakları ekranında açın.</span>}{Array.isArray(row.invoiceCandidates)&&row.invoiceCandidates.some(c=>c.reservationState==="REVIEW_REQUIRED")&&<span>Fatura taslak rezervasyonu doğrulanamadı.</span>}{invoicePreparationCandidates(row).map(candidate=><button key={candidate.documentId} type="button" disabled={!onConvertOutgoingDispatch} onClick={()=>onConvertOutgoingDispatch?.(row,candidate)}>Faturaya Çevir · {candidate.documentNo||"Doğrulanmış sevk"}</button>)}<button type="button" onClick={()=>setPartial(row)}>Sevk / fatura bakiye incele</button></>}{row.companyType==="CUSTOMER"&&row.companyCardRole!=="CUSTOMER"&&<span>İşlem öncesi cari doğrulaması gerekli</span>}</td>
          </tr>)}
        </tbody>
      </table>{!shown.length && <p className="idb-empty">{data.error?"Liste doğrulanamadı. Yeniden sorgulayın.":data.truncated?"Taranan bölümde kayıt yok; tüm geçmiş doğrulanmadı.":"Bu filtrede kayıt yok."}</p>}</div>}
    <p className="idb-caveat"><strong>Fatura kesimi:</strong> Bu kontrol sadece mevcut belgeleri okur.
      Sevk veya fatura bağı bulunmaması, sağlayıcıda belgenin hiç düzenlenmediğini kanıtlamaz. Pasif yalnız tüm kalemleri doğrulanmış fatura ile karşılanan müşteri işidir. Belirsiz ilişkiler aktif kalır. Açık İşler, Faturalandırılacak kayıtları da içerir; bu ikinci filtre sevk edilip faturası bekleyen doğrulanmış miktarı gösterir. Miktarlar birim bazında ayrıdır.
      Yeni fatura oluşturma/gönderme, yetkili İşNet fatura düzenleme akışı ayrıca doğrulanmadan otomatik başlatılmaz.</p>
  </section>;
}
