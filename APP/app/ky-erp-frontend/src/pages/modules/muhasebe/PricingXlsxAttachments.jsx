import {useState,useRef} from "react";
import {apiGet} from "../../../utils/api";
import {displayPrice} from "./pricingWorkspaceCore.js";
import PricingXlsxCellLink from "./PricingXlsxCellLink.jsx";
const unwrap=r=>r?.data?.data??r?.data??r;
export default function PricingXlsxAttachments({tenant,account,message}){
 const [files,setFiles]=useState(null),[selected,setSelected]=useState(""),[preview,setPreview]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const guard=useRef(false),path="/mail/messages/"+encodeURIComponent(message)+"/attachments";
 async function run(inspect){
  if(guard.current)return;guard.current=true;setBusy(true);setError("");setPreview(null);
  try{
   if(inspect){
    const d=unwrap(await apiGet(path+"/"+encodeURIComponent(selected)+"/pricing-preview/microsoft",{mainCompanySlug:tenant,accountId:account},{forceFresh:true}));
    if(d?.messageId!==message||d.accountId!==account||d.attachmentId!==selected||d.authoritative!==false||!Array.isArray(d.tables))throw Error("Ek kaynağı doğrulanamadı.");
    setPreview(d);
   }else{
    const d=unwrap(await apiGet(path,{mainCompanySlug:tenant},{forceFresh:true}));if(!Array.isArray(d))throw Error("Ek listesi doğrulanamadı.");setFiles(d);setSelected("");
   }
  }catch(e){setError(e?.message||"Excel incelemesi başarısız.");}
  finally{guard.current=false;setBusy(false);}
 }
 return <section className="prw-panel"><h3>Excel fiyat tabloları</h3><p>Yalnız 2 MB'a kadar XLSX; formül, makro, dış bağlantı veya birleşik hücreli tablo otomatik fiyat üretmez. Okundu bilgisi değişmez.</p>
 <button type="button" disabled={busy} onClick={()=>void run(false)}>Mail eklerini getir</button>
 {files?<><label>Excel eki<select disabled={busy} value={selected} onChange={e=>{setSelected(e.target.value);setPreview(null);}}><option value="">Seçin</option>{files.filter(f=>/\.xlsx$/i.test(f.file_name)&&Number(f.size_bytes)>0&&Number(f.size_bytes)<=2*1024*1024&&!Number(f.is_inline)).map(f=><option key={f.id} value={f.id}>{f.file_name}</option>)}</select></label><button type="button" disabled={busy||!selected} onClick={()=>void run(true)}>Excel tablosunu incele</button></>:null}
 {busy?<p role="status">Ek okunuyor…</p>:null}{error?<p role="alert">{error}</p>:null}
 {preview?<><p>{preview.issues.join(" · ")}</p>{preview.tables.map(t=><div key={t.sheet}><h4>{t.sheet} · Başlık satırı {t.headerRow}</h4><div className="prw-scroll"><table><thead><tr><th>Satır</th><th>Model / PLM</th><th>Renk</th><th>Adet</th><th>Fiyat adayları</th><th>Kontrol</th><th>Kaynak</th></tr></thead><tbody>{t.rows.map(r=><tr key={r.sourceRow}><td>{t.headerRow+r.sourceRow}</td><td>{r.model} · {r.plm||"—"}</td><td>{r.variant||"—"}</td><td>{r.quantity??"—"}</td><td>{r.cells.map(c=><div key={c.column}>{c.operation} · Tur {c.round??"?"} · {c.amount?displayPrice(c.amount):c.raw||"Boş"}</div>)}</td><td>{r.issues.join(" · ")}</td><td><PricingXlsxCellLink key={preview.sourceDigest+":"+t.sheet+":"+r.sourceRow} tenant={tenant} account={account} message={message} attachment={preview.attachmentId} digest={preview.sourceDigest} sheet={t.sheet} row={r}/></td></tr>)}</tbody></table></div></div>)}{!preview.tables.length?<p>Okunabilir fiyat tablosu yok; elle inceleyin.</p>:null}<small>Salt okunur kaynak incelemesi; fiyat veya onay kaydı oluşturulmadı.</small></>:null}
 </section>;
}
