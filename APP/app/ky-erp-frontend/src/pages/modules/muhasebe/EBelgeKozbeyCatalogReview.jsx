import {useRef,useState} from "react";
import {apiPut,getApiActiveMainCompanySlug} from "../../../utils/api";

const labels={
 CREATE_AMB:"Yeni malzeme kartı", REUSE:"Mevcut kart", LINK_EXISTING:"Mevcut kart",
 REFERENCE_PENDING:"Mevcut kart uygunluk kontrolünde", REVIEW_EXISTING_LINE_PRODUCT:"Mevcut kalem bağı kontrol edilmeli",
 REVIEW_PACK:"Ambalaj teyidi gerekli", REVIEW_VARIANT:"Ürün varyantı teyidi gerekli",
};
function unpack(result){
 if(result?.ok!==true||!result.data||!Array.isArray(result.data.rows))throw Error("Özgün fatura ve irsaliye birlikte doğrulanamadı.");
 return result.data;
}
export default function EBelgeKozbeyCatalogReview({invoiceId,invoiceNo,tenant,onChanged}){
 const [number,setNumber]=useState(""),[preview,setPreview]=useState(null),[confirmed,setConfirmed]=useState(false),[receipt,setReceipt]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const flight=useRef(false), clean=number.trim().toUpperCase(), valid=clean===""||/^[A-Z0-9]{7,30}$/.test(clean);
 const path="/e-belge/kozbey-xml-catalog";
 const request=async(apply)=>{
  if(flight.current||!valid||apply&&(!confirmed||!preview?.fingerprint))return;
  flight.current=true;setBusy(true);setError("");
  if(!apply){setPreview(null);setConfirmed(false);}
  const check=()=>{if(tenant!==getApiActiveMainCompanySlug())throw Error("Aktif firma değişti. Belgeyi yeniden açın.");};
  try{
   check();
   const dispatchNumber=apply?preview.dispatchNo:clean;
   const result=unpack(await apiPut(path,{mainCompanySlug:tenant,invoiceId,...(dispatchNumber?{dispatchNumber}:{}),...(apply?{confirm:true,fingerprint:preview.fingerprint}:{})},{timeoutMs:90_000}));
   check();
   if(result.invoiceNo!==invoiceNo||!/^[A-Z0-9]{7,30}$/.test(result.dispatchNo||"")||(clean&&result.dispatchNo!==clean)||(apply&&result.dispatchNo!==preview.dispatchNo)||result.stockWrites!==false||result.financialPosting!==false)throw Error("Belge numarası doğrulanamadı.");
   if(apply){setReceipt(result);setPreview(null);setConfirmed(false);}
   else setPreview(result);
  }catch(e){setError(e?.message||"Kozbey ürün önizlemesi tamamlanamadı.");}
  finally{setBusy(false);flight.current=false;}
 };
 return <section className="eb-document-control-summary" aria-label="Kozbey ürün eşleştirme">
  <header><strong>Kozbey ürün kartları · LOT yok</strong></header>
  <p>Fatura ve bağlı irsaliyenin özgün XML’leri karşılaştırılır. Fatura muhasebeleşmez, stok veya LOT hareketi oluşmaz.</p>
  {!receipt&&<>
   <label>İrsaliye numarası (isteğe bağlı) <input value={number} maxLength={30} disabled={busy} onChange={e=>{setNumber(e.target.value);setPreview(null);setConfirmed(false);setError("");}} /></label>
   <button type="button" disabled={!valid||busy} onClick={()=>void request(false)}>{busy?"Kaynaklar doğrulanıyor…":clean?"Ürünleri önizle":"XML ile irsaliyeyi bul ve ürünleri önizle"}</button>
   {preview&&<>
    <p>{preview.invoiceNo} / {preview.dispatchNo} · {preview.rows.length} kalem</p>
    <ul>{preview.rows.map(row=><li key={row.code}>{row.code} · {row.name} · {labels[row.action]||"Ürün kanıtı kontrolü"}</li>)}</ul>
    <label><input type="checkbox" disabled={busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} /> Kart ve belge bağlantılarını onaylıyorum.</label>
    <button type="button" disabled={!confirmed||busy} onClick={()=>void request(true)}>Onayla ve ürünleri bağla</button>
   </>}
  </>}
  {error&&<p role="alert">{error}</p>}
  {receipt&&<p role="status">{receipt.wroteCatalog?"Katalog ve uygun açık belge kalemleri kaydedildi.":"Kontrol tamamlandı. Yeni kayıt veya değişiklik yapılmadı."} Muhasebe ve stok değişmedi. <button type="button" onClick={()=>void onChanged?.()}>Belgeyi yenile</button></p>}
 </section>;
}
