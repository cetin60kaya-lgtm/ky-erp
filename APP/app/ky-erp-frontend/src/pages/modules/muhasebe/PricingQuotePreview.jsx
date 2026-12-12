import {useState,useRef} from "react";
import {apiGet} from "../../../utils/api";
import {displayPrice} from "./pricingWorkspaceCore.js";
import {quoteHeaders,quoteCells,quoteTsv} from "./pricingQuotePreviewCore.js";
const unwrap=r=>r?.data?.data??r?.data??r;
export default function PricingQuotePreview({tenant,jobs}){
 const [customer,setCustomer]=useState(""),[caseId,setCaseId]=useState(""),[drafts,setDrafts]=useState([]),[selected,setSelected]=useState([]),[preview,setPreview]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const guard=useRef(false),companies=[...new Map(jobs.map(j=>[j.customer_id,j.company_name||j.customer_id])).entries()];
 async function load(){
  if(guard.current||!caseId)return;
  guard.current=true;setBusy(true);setError("");setDrafts([]);
  try{const d=unwrap(await apiGet("/muhasebe/pricing/cases/"+encodeURIComponent(caseId)+"/history",{mainCompanySlug:tenant,limit:200},{forceFresh:true}));if(!Array.isArray(d))throw Error("Taslaklar doğrulanamadı.");setDrafts(d.filter(h=>h.kind==="DRAFT"&&h.amount_scaled));}
  catch(e){setError(e?.message||"Taslaklar okunamadı.");}finally{guard.current=false;setBusy(false);}
 }
 function add(h){
  if(selected.some(x=>x.caseId===caseId&&x.scope_key===h.scope_key)||selected.length>=30)return;
  setPreview(null);setNotice("");setSelected(old=>[...old,{...h,caseId,model:jobs.find(j=>j.id===caseId)?.model_name||caseId}]);
 }
 async function build(){
  if(guard.current||!selected.length)return;
  guard.current=true;setBusy(true);setError("");setPreview(null);setNotice("");
  try{const d=unwrap(await apiGet("/muhasebe/pricing/quote-preview",{mainCompanySlug:tenant,events:selected.map(h=>h.id).join(",")},{forceFresh:true}));if(d?.source!=="CUSTOMER_QUOTE_PREVIEW"||d.sent!==false||!Array.isArray(d.lines)||d.lines.length!==selected.length)throw Error("Teklif tablosu doğrulanamadı.");setPreview(d);}
  catch(e){setError(e?.message||"Teklif önizlemesi hazırlanamadı.");}finally{guard.current=false;setBusy(false);}
 }
 async function copy(){try{await navigator.clipboard.writeText(quoteTsv(preview.lines));setNotice("Tablo panoya kopyalandı; mail gönderilmedi.");}catch{setError("Pano erişimi yok; aşağıdaki tablodan metni seçip kopyalayın.");}}
 return <section className="prw-panel"><h3>Hızlı müşteri fiyat tablosu</h3><p>Seçilen taslak fiyatlardan sade tablo oluşturur. Bu geçici teklif görünümüdür, kesin onay veya gönderim değildir.</p>
 <div className="prw-actions"><label>Firma<select value={customer} disabled={busy} onChange={e=>{setCustomer(e.target.value);setCaseId("");setDrafts([]);setSelected([]);setPreview(null);setNotice("");}}><option value="">Seçin</option>{companies.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
 <label>Fiyat işi<select value={caseId} disabled={busy||!customer} onChange={e=>{setCaseId(e.target.value);setDrafts([]);}}><option value="">Seçin</option>{jobs.filter(j=>j.customer_id===customer).map(j=><option key={j.id} value={j.id}>{j.model_name} · {j.variant_key} · {j.work_key}</option>)}</select></label><button type="button" disabled={busy||!caseId} onClick={()=>void load()}>Taslakları getir</button></div>
 {drafts.length?<div className="prw-scroll"><table><thead><tr><th>Tur</th><th>Adet</th><th>Fiyat</th><th>İşlem</th></tr></thead><tbody>{drafts.map(h=><tr key={h.id}><td>{h.round_number}</td><td>{h.min_qty}–{h.max_qty}</td><td>{displayPrice(h.amount_scaled)} {h.currency}</td><td><button type="button" disabled={busy||selected.length>=30||selected.some(x=>x.caseId===caseId&&x.scope_key===h.scope_key)} onClick={()=>add(h)}>Tabloya ekle</button></td></tr>)}</tbody></table></div>:null}
 {selected.length?<div className="prw-scroll"><table><thead><tr><th>Model</th><th>Tur</th><th>Fiyat</th><th>İşlem</th></tr></thead><tbody>{selected.map(h=><tr key={h.id}><td>{h.model}</td><td>{h.round_number}</td><td>{displayPrice(h.amount_scaled)} {h.currency}</td><td><button type="button" disabled={busy} onClick={()=>{setSelected(old=>old.filter(x=>x.id!==h.id));setPreview(null);}}>Çıkar</button></td></tr>)}</tbody></table></div>:null}
 <button type="button" disabled={busy||!selected.length} onClick={()=>void build()}>Sade tabloyu hazırla</button>{error?<p role="alert">{error}</p>:null}{notice?<p role="status">{notice}</p>:null}
 {preview?<><h4>{preview.customerName}</h4><div className="prw-scroll"><table><thead><tr>{quoteHeaders.map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{preview.lines.map((line,i)=><tr key={i}>{quoteCells(line).map((v,j)=><td key={j}>{v}</td>)}</tr>)}</tbody></table></div><button type="button" onClick={()=>void copy()}>Tabloyu kopyala</button></>:null}</section>;
}
