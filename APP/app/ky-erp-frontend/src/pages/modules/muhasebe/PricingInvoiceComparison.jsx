import {useState,useRef} from "react";
import {apiGet,apiPost} from "../../../utils/api";
import {displayPrice} from "./pricingWorkspaceCore.js";
import {compareInvoicePricePreview,displaySignedPrice} from "./pricingInvoiceComparisonCore.js";
import PricingReconciliationSummary from "./PricingReconciliationSummary.jsx";
const unwrap=r=>r?.data?.data??r?.data??r;
export default function PricingInvoiceComparison({tenant,job,references}){
 const [data,setData]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[refKey,setRefKey]=useState(""),[lineKey,setLineKey]=useState(""),[confirmed,setConfirmed]=useState(false);
 const [history,setHistory]=useState(null),[note,setNote]=useState(""),[notice,setNotice]=useState("");
 const guard=useRef(false),reviewPath="/muhasebe/pricing/cases/"+encodeURIComponent(job.id)+"/invoice-reviews";
 const eligible=references.filter(r=>r.reference&&!r.issues?.length);
 const ref=eligible.find(r=>JSON.stringify(r.scope)===refKey);
 const lines=data?.invoicePricing??[];
 const line=lines.find(r=>JSON.stringify([r.documentId,r.lineId])===lineKey);
 const comparison=ref&&line?compareInvoicePricePreview(job,ref,line,confirmed):null;
 async function load(){
  if(guard.current)return;
  guard.current=true;setBusy(true);setError("");setData(null);setLineKey("");setConfirmed(false);setNote("");setNotice("");
  try{const d=unwrap(await apiGet("/model-360/"+encodeURIComponent(job.model_id)+"/document-lines",{mainCompanySlug:tenant,includePricing:1},{forceFresh:true}));if(!Array.isArray(d?.invoicePricing))throw Error("Fatura kalemleri doğrulanamadı.");setData(d);}
  catch(e){setError(e?.message||"Fatura kaynağı okunamadı.");}
  finally{guard.current=false;setBusy(false);}
 }
 async function historyLoad(){
  if(guard.current)return;
  guard.current=true;setBusy(true);setError("");
  try{const d=unwrap(await apiGet(reviewPath,{mainCompanySlug:tenant},{forceFresh:true}));if(d?.caseId!==job.id||d.source!=="HISTORICAL_MANUAL_REVIEW"||!Array.isArray(d.rows))throw Error("Kontrol geçmişi doğrulanamadı.");setHistory(d);}
  catch(e){setError(e?.message||"Kontrol geçmişi okunamadı.");}
  finally{guard.current=false;setBusy(false);}
 }
 async function saveReview(){
  if(guard.current||!comparison?.ok||!ref||!line||note.trim().length<10)return;
  guard.current=true;setBusy(true);setError("");setNotice("");
  try{
   const d=unwrap(await apiPost(reviewPath+"/approve?mainCompanySlug="+encodeURIComponent(tenant),{mainCompanySlug:tenant,documentId:line.documentId,lineId:line.lineId,referenceEvidenceId:ref.reference.evidenceId,expectedReference:ref.reference.amount,expectedActual:line.unitPriceScaled,expectedQuantity:line.quantity,sourceNote:note.trim()}));
   if(!d?.id||d.case_id!==job.id||d.source!=="HISTORICAL_MANUAL_REVIEW")throw Error("Kontrol kaydı doğrulanamadı.");
   setNotice("Fatura farkı kontrol kaydı saklandı.");setNote("");setConfirmed(false);
  }catch(e){setError(e?.message||"Kontrol kaydı saklanamadı.");}
  finally{guard.current=false;setBusy(false);}
 }
 return <section className="prw-panel">
  <h3>Fatura fiyat farkı — kontrol önizlemesi</h3><p>Mevcut modelin ERP belge kalemleriyle teyitli fiyatı karşılaştırır. Kalemin aynı sipariş ve teknik kapsamda olduğunu kullanıcı ayrıca kontrol eder. Yetkili kullanıcı hesaplamayı tarihli kontrol kaydı olarak saklayabilir. Bu kayıt kesin mutabakat, fatura veya muhasebe hareketi değildir.</p>
  <button type="button" disabled={busy||!eligible.length} onClick={()=>void load()}>{busy?"Okunuyor…":"Fatura kalemlerini getir"}</button>
  <button type="button" disabled={busy} onClick={()=>void historyLoad()}>Kontrol geçmişi</button>{notice?<p role="status">{notice}</p>:null}
  {history?<div className="prw-scroll"><p>Geçmiş kontrol anındaki tutarlar; güncel belge veya fiyat doğrulaması değildir.</p><table><thead><tr><th>Belge</th><th>Adet</th><th>Referans</th><th>Gerçek</th><th>Fark</th><th>Teyit tarihi</th></tr></thead><tbody>{history.rows.map(r=><tr key={r.id}><td>{r.document_id}</td><td>{r.quantity}</td><td>{displayPrice(r.reference_scaled)}</td><td>{displayPrice(r.actual_scaled)}</td><td>{displaySignedPrice(r.total_delta_scaled)} {r.currency}</td><td>{r.reviewed_at}</td></tr>)}</tbody></table>{history.truncated?<p>İlk 200 kayıt.</p>:null}</div>:null}
  {!eligible.length?<p>Teyitli fiyat referansı bulunmuyor.</p>:null}{error?<p role="alert">{error}</p>:null}
  {data?<div className="prw-form">
  <label>Fiyat referansı<select value={refKey} disabled={busy} onChange={e=>{setRefKey(e.target.value);setConfirmed(false);setNote("");}}><option value="">Seçin</option>{eligible.map(r=><option key={JSON.stringify(r.scope)} value={JSON.stringify(r.scope)}>{r.scope.specification} · {r.scope.minQty} {r.scope.unit} · {displayPrice(r.reference.amount)} {r.scope.currency}</option>)}</select></label>
  <label>Fatura kalemi<select value={lineKey} disabled={busy} onChange={e=>{setLineKey(e.target.value);setConfirmed(false);setNote("");}}><option value="">Seçin</option>{lines.map(r=><option key={JSON.stringify([r.documentId,r.lineId])} value={JSON.stringify([r.documentId,r.lineId])}>{r.documentNo} · {r.issueDate||"Tarih?"} · {r.quantity??"?"} · {displayPrice(r.unitPriceScaled)} {r.currency||""}</option>)}</select></label>
  {ref&&line?<label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {job.work_key} siparişi, {job.variant_key} varyantı, {ref.scope.specification} kapsamı ve faturadaki aynı işi kontrol ettim.</label>:null}
  </div>:null}
  {comparison?.ok?<div className="prw-scroll"><table><thead><tr><th>Referans</th><th>Faturalanan</th><th>Adet</th><th>Birim farkı</th><th>Toplam fark</th></tr></thead><tbody><tr><td>{displayPrice(ref.reference.amount)}</td><td>{displayPrice(line.unitPriceScaled)}</td><td>{comparison.quantity}</td><td>{displaySignedPrice(comparison.unitDelta)} {comparison.currency}</td><td>{displaySignedPrice(comparison.totalDelta)} {comparison.currency}</td></tr></tbody></table><p>Faturalanan − teyitli fiyat; yalnız seçilen kalem miktarı, KDV hariç. Manuel kontrol sonucu.</p><label>Kaynak ve sipariş/teknik kapsam teyit açıklaması<textarea rows={3} maxLength={4000} disabled={busy} value={note} onChange={e=>setNote(e.target.value)}/></label><button type="button" disabled={busy||note.trim().length<10} onClick={()=>void saveReview()}>Kontrol Kaydını Onayla</button></div>:comparison?<p role="status">{comparison.reason}</p>:null}
 <PricingReconciliationSummary key={job.id+":"+notice} tenant={tenant} caseId={job.id}/>
 </section>;
}
