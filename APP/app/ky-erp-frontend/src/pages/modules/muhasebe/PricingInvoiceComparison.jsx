import {useState,useRef} from "react";
import {apiGet} from "../../../utils/api";
import {displayPrice} from "./pricingWorkspaceCore.js";
import {compareInvoicePricePreview,displaySignedPrice} from "./pricingInvoiceComparisonCore.js";
const unwrap=r=>r?.data?.data??r?.data??r;
export default function PricingInvoiceComparison({tenant,job,references}){
 const [data,setData]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[refKey,setRefKey]=useState(""),[lineKey,setLineKey]=useState(""),[confirmed,setConfirmed]=useState(false);
 const guard=useRef(false);
 const eligible=references.filter(r=>r.reference&&!r.issues?.length);
 const ref=eligible.find(r=>JSON.stringify(r.scope)===refKey);
 const lines=data?.invoicePricing??[];
 const line=lines.find(r=>JSON.stringify([r.documentId,r.lineId])===lineKey);
 const comparison=ref&&line?compareInvoicePricePreview(job,ref,line,confirmed):null;
 async function load(){
  if(guard.current)return;
  guard.current=true;setBusy(true);setError("");setData(null);setLineKey("");setConfirmed(false);
  try{const d=unwrap(await apiGet("/model-360/"+encodeURIComponent(job.model_id)+"/document-lines",{mainCompanySlug:tenant,includePricing:1},{forceFresh:true}));if(!Array.isArray(d?.invoicePricing))throw Error("Fatura kalemleri doğrulanamadı.");setData(d);}
  catch(e){setError(e?.message||"Fatura kaynağı okunamadı.");}
  finally{guard.current=false;setBusy(false);}
 }
 return <section className="prw-panel">
  <h3>Fatura fiyat farkı — kontrol önizlemesi</h3><p>Mevcut modelin ERP belge kalemleriyle teyitli fiyatı karşılaştırır. Kalemin aynı sipariş ve teknik kapsamda olduğunu kullanıcı ayrıca kontrol eder. Bu işlem kalıcı mutabakat veya fiyat farkı faturası oluşturmaz.</p>
  <button type="button" disabled={busy||!eligible.length} onClick={()=>void load()}>{busy?"Okunuyor…":"Fatura kalemlerini getir"}</button>
  {!eligible.length?<p>Teyitli fiyat referansı bulunmuyor.</p>:null}{error?<p role="alert">{error}</p>:null}
  {data?<div className="prw-form">
  <label>Fiyat referansı<select value={refKey} disabled={busy} onChange={e=>{setRefKey(e.target.value);setConfirmed(false);}}><option value="">Seçin</option>{eligible.map(r=><option key={JSON.stringify(r.scope)} value={JSON.stringify(r.scope)}>{r.scope.specification} · {r.scope.minQty} {r.scope.unit} · {displayPrice(r.reference.amount)} {r.scope.currency}</option>)}</select></label>
  <label>Fatura kalemi<select value={lineKey} disabled={busy} onChange={e=>{setLineKey(e.target.value);setConfirmed(false);}}><option value="">Seçin</option>{lines.map(r=><option key={JSON.stringify([r.documentId,r.lineId])} value={JSON.stringify([r.documentId,r.lineId])}>{r.documentNo} · {r.issueDate||"Tarih?"} · {r.quantity??"?"} · {displayPrice(r.unitPriceScaled)} {r.currency||""}</option>)}</select></label>
  {ref&&line?<label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {job.work_key} siparişi, {job.variant_key} varyantı, {ref.scope.specification} kapsamı ve faturadaki aynı işi kontrol ettim.</label>:null}
  </div>:null}
  {comparison?.ok?<div className="prw-scroll"><table><thead><tr><th>Referans</th><th>Faturalanan</th><th>Adet</th><th>Birim farkı</th><th>Toplam fark</th></tr></thead><tbody><tr><td>{displayPrice(ref.reference.amount)}</td><td>{displayPrice(line.unitPriceScaled)}</td><td>{comparison.quantity}</td><td>{displaySignedPrice(comparison.unitDelta)} {comparison.currency}</td><td>{displaySignedPrice(comparison.totalDelta)} {comparison.currency}</td></tr></tbody></table><p>Faturalanan − teyitli fiyat; yalnız seçilen kalem miktarı, KDV hariç. Manuel kontrol sonucu.</p></div>:comparison?<p role="status">{comparison.reason}</p>:null}
 </section>;
}
