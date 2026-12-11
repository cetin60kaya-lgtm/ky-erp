import {useState,useRef,useEffect} from "react";
import {apiGet} from "../../../utils/api";
export default function EBelgeApprovedPriceReview({slug,partyId,currency,line,disabled}){
 const [result,setResult]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const mounted=useRef(true);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 const run=async()=>{
  if(busy||disabled)return;setBusy(true);setResult(null);setError("");
  try{
   const r=await apiGet("/muhasebe/pricing/source-line-reference",{mainCompanySlug:slug,documentId:line.sourceDocumentId,lineId:line.sourceLineId,partyId,currency,quantity:String(line.quantity),unit:line.unit});
   const d=r?.ok===true?r.data:r;
   if(!d||d.documentId!==line.sourceDocumentId||d.lineId!==line.sourceLineId||d.partyId!==partyId||d.currency!==currency||d.transferAllowed!==false||d.sendAllowed!==false||!Array.isArray(d.candidates))throw Error("Kaynak fiyat yanıtı doğrulanamadı.");
   if(mounted.current)setResult(d);
  }catch{if(mounted.current)setError("Onaylı fiyat kaynağı okunamadı. Mevcut taslak değişmedi.");}
  finally{if(mounted.current)setBusy(false);}
 };
 return <details className="ebo-source-panel"><summary>Onaylı fiyat incele</summary><button type="button" disabled={busy||disabled||!partyId} onClick={()=>void run()}>{busy?"Okunuyor…":"Onaylı fiyatları sorgula"}</button>{error&&<small role="alert">{error}</small>}{result&&<div role="status"><small>{({CANONICAL_MODEL_LINK_REQUIRED:"Kesin kaynak model bağlantısı gerekli.",SOURCE_XML_OR_QUANTITY_REVIEW:"XML veya kaynak miktarı kontrolü gerekli.",DRAFT_QUANTITY_OR_UNIT_REVIEW:"Taslak miktarı veya birimi kaynakla eşleşmiyor.",COMMERCIAL_SCOPE_CONFIRMATION_REQUIRED:"İş, varyant ve operasyon bağlantısı doğrulanmalı. Fiyat aktarımı kapalı.",NO_REVIEWED_PRICE:"Uygun onaylı fiyat bulunamadı."})[result.reason]||"Fiyat kapsamı inceleme gerekli."}</small>{result.candidates.map((x,i)=><small key={i}>{x.price} {currency} · {x.scope?.variant} / {x.scope?.technique} / {x.scope?.specification} · {x.scope?.minQty} adet · KDV hariç</small>)}</div>}</details>;
}
