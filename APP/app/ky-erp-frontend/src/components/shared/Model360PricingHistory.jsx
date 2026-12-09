import {useEffect,useState} from "react";
import {apiGet} from "../../utils/api";
import {displayPrice} from "../../pages/modules/muhasebe/pricingWorkspaceCore.js";
const unwrap=r=>r?.data?.data??r?.data??r;
export default function Model360PricingHistory({tenant,modelId,reload}){
  const [data,setData]=useState(null),[error,setError]=useState(""),[loading,setLoading]=useState(true),[documents,setDocuments]=useState(null),[documentError,setDocumentError]=useState("");
  useEffect(()=>{
    let disposed=false;
    async function load(){
      setLoading(true);setError("");setDocumentError("");setData(null);setDocuments(null);
      const [p,d]=await Promise.allSettled([
        apiGet("/muhasebe/pricing/models/"+encodeURIComponent(modelId)+"/history",{mainCompanySlug:tenant},{forceFresh:true}),
        apiGet("/model-360/"+encodeURIComponent(modelId)+"/document-lines",{mainCompanySlug:tenant,includePricing:1},{forceFresh:true})
      ]);
      if(disposed)return;
      if(p.status==="fulfilled"){const v=unwrap(p.value);if(v?.modelId===String(modelId)&&Array.isArray(v.rows))setData(v);else setError("Model fiyat geçmişi doğrulanamadı.");}else setError(p.reason?.message||"Fiyat geçmişi okunamadı.");
      if(d.status==="fulfilled"){const v=unwrap(d.value);if(Array.isArray(v?.items))setDocuments(v);else setDocumentError("Belge kalemleri doğrulanamadı.");}else setDocumentError(d.reason?.message||"Belge kalemleri okunamadı.");
      setLoading(false);
    }
    if(tenant&&modelId)void load();else{setLoading(false);setError("Firma ve model kimliği gerekli.");}
    return()=>{disposed=true;};
  },[tenant,modelId,reload]);
  return <section>
    <h3>Fiyat Geçmişi</h3><p className="m360-info-note">Aynı kalıcı model kimliğine bağlı fiyat olayları. Taslak ve sözlü beyan kesin müşteri onayı, atama veya faturalanan fiyat değildir.</p>
    {loading?<p role="status">Fiyat ve belge kaynakları okunuyor…</p>:null}{error?<p className="m360-error" role="alert">{error}</p>:null}
    {data?<><div className="m360-doc-list">{data.rows.map(r=><div className="m360-doc-row" key={r.id}><span><b>{displayPrice(r.amount_scaled)} {r.currency}</b><small>Tur {r.round_number} · {r.variant_key} · {r.operation_key} · {r.work_key}</small></span><span>{r.min_qty===r.max_qty?r.min_qty:r.min_qty+"–"+r.max_qty} · {r.unit} · KDV {r.tax==="INCLUDED"?"dahil":"hariç"}</span><small>{r.kind==="DRAFT"?"Taslak":"Görüşme beyanı / yetki incelemesi"} · {r.occurred_at}</small></div>)}</div>{!data.rows.length?<p className="m360-empty">Bu modele bağlı fiyat kaydı yok.</p>:null}{data.truncated?<p role="status">İlk 200 olay gösteriliyor. Tam liste Muhasebe fiyatlandırma ekranındadır.</p>:null}</>:null}
    <h4>Faturalanan fiyatlar — belge kalemi kaynağı</h4><p className="m360-info-note">ERP’de kayıtlı birim fiyat, iskonto ve vergi ayrı gösterilir. XML bağlantısı ve kaynak denetimi ayrı statüdür. Aynı sipariş/varyant/teknik ve onaylı fiyat kesinleşmeden fiyat farkı hesaplanmaz.</p>
    {documentError?<p role="alert" className="m360-error">{documentError}</p>:null}
    {documents?.invoicePricing?.length?<div className="m360-doc-list">{documents.invoicePricing.map(r=><div className="m360-doc-row" key={"price:"+r.documentId+":"+r.lineId}><span><b>{r.documentNo||"Belge"}</b><small>{r.issueDate||"Tarih belirsiz"} · {r.quantity??"—"} {r.unit}</small></span><span>{r.unitPriceScaled===null?"Fiyat inceleme":displayPrice(r.unitPriceScaled)+" "+r.currency}<small>İskonto: {r.discountScaled===null?"—":displayPrice(r.discountScaled)} · Vergi: {r.taxScaled===null?"—":displayPrice(r.taxScaled)}</small></span><small>{r.issues.length?r.issues.join(" · "):"ERP kalemi"} · Onaylı fiyat karşılaştırması bekliyor</small></div>)}</div>:null}
    {documents?<><p>{documents.verifiedLineCount||0} doğrulanmış kalem · {documents.reviewLineCount||0} inceleme · {documents.status}</p><div className="m360-doc-list">{documents.items.filter(x=>x.kind==="INVOICED").map(r=><div className="m360-doc-row" key={r.documentId+":"+r.lineId}><span><b>{r.documentNo||"Belge"}</b><small>{r.lineId||"Kalem belirsiz"} · {r.status}</small></span><span>{r.quantity??"Belirsiz"} {r.unit}</span></div>)}</div>{!documents.items.some(x=>x.kind==="INVOICED")?<p className="m360-empty">Bağlı fatura kalemi bulunamadı.</p>:null}</>:null}
  </section>;
}
