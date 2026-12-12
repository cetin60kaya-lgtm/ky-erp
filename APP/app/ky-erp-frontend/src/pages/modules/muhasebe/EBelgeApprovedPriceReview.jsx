import {useState,useRef,useEffect} from "react";
import {apiGet,apiPost} from "../../../utils/api";
export default function EBelgeApprovedPriceReview({slug,partyId,currency,line,issueDate,scenario,disabled,onApplyPrice}){
 const [result,setResult]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[selected,setSelected]=useState(""),[note,setNote]=useState(""),[confirmed,setConfirmed]=useState(false);
 const mounted=useRef(true),inFlight=useRef(false);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 const input={mainCompanySlug:slug,documentId:line.sourceDocumentId,lineId:line.sourceLineId,partyId,currency,quantity:String(line.quantity),unit:line.unit};
 const read=async()=>{
  const r=await apiGet("/muhasebe/pricing/source-line-reference",input,{forceFresh:true});
  const d=r?.ok===true?r.data:r;
  if(!d||d.documentId!==line.sourceDocumentId||d.lineId!==line.sourceLineId||d.partyId!==partyId||d.currency!==currency||d.transferAllowed!==false||d.sendAllowed!==false||!Array.isArray(d.candidates))throw Error("Kaynak fiyat yanıtı doğrulanamadı.");
  return d;
 };
 const run=async()=>{
  if(inFlight.current||disabled)return;inFlight.current=true;setBusy(true);setResult(null);setError("");setSelected("");setConfirmed(false);
  try{const d=await read();if(mounted.current)setResult(d);}
  catch{if(mounted.current)setError("Onaylı fiyat kaynağı okunamadı. Mevcut taslak değişmedi.");}
  finally{inFlight.current=false;if(mounted.current)setBusy(false);}
 };
 const approve=async()=>{
  if(inFlight.current||disabled||!result?.canApprove||!selected||!confirmed||note.trim().length<10||!result.candidates.some(x=>x.token===selected&&!x.scopeConfirmed))return;
  if(!window.confirm("İrsaliye kalemini seçili müşteri işi ve teknik fiyat kapsamıyla karşılaştırdığınızı onaylıyor musunuz? Bu işlem sadece kapsam inceleme kaydıdır; fiyat/KDV veya fatura kaydı değişmez."))return;
  inFlight.current=true;setBusy(true);setError("");
  try{
   const r=await apiPost("/muhasebe/pricing/source-line-reference/approve",{...input,token:selected,sourceNote:note.trim(),confirmed:true});
   const d=r?.ok===true?r.data:r;if(d?.token!==selected||d.status!=="SCOPE_RECORDED"||d.transferAllowed!==false||d.sendAllowed!==false)throw Error();
   const fresh=await read();if(!fresh.candidates.some(x=>x.token===selected&&x.scopeConfirmed))throw Error();
   if(mounted.current){setResult(fresh);setSelected("");setNote("");setConfirmed(false);}
  }catch{if(mounted.current){setResult(null);setError("Kapsam sonucu doğrulanamadı. Tekrar kaydetmeden önce fiyatları yeniden sorgulayın.");}}
  finally{inFlight.current=false;if(mounted.current)setBusy(false);}
 };
 const transfer=async x=>{
  if(inFlight.current||disabled||!result?.canRequestTransfer||!x.scopeConfirmed||!onApplyPrice||line.freeKind||Number(line.discountRate||0)!==0)return;
  if(!window.confirm("Onaylı birim fiyat "+x.price+" "+currency+" taslağa aktarılacak. KDV, adet ve kaynak değişmeyecek. Taslak ayrıca kaydedilmelidir. Onaylıyor musunuz?"))return;
  inFlight.current=true;setBusy(true);setError("");
  try{
   const r=await apiPost("/muhasebe/pricing/source-line-reference/transfer",{...input,token:x.token,issueDate,scenario,confirmed:true}),d=r?.ok===true?r.data:r;
   if(!mounted.current)return;
   if(d?.mainCompanySlug!==slug||d.documentId!==line.sourceDocumentId||d.lineId!==line.sourceLineId||d.partyId!==partyId||d.currency!==currency||Number(d.quantity)!==Number(line.quantity)||d.unit!==line.unit||d.issueDate!==issueDate||d.scenario!==scenario||d.token!==x.token||d.saveRequired!==true||d.sendAllowed!==false||d.pricePatch?.price!==x.price||d.pricePatch?.approvedPriceToken!==x.token)throw Error();
   onApplyPrice(d);
  }catch{if(mounted.current){setResult(null);setError("Fiyat aktarımı doğrulanamadı. Güncel fiyatı yeniden sorgulayın.");}}
  finally{inFlight.current=false;if(mounted.current)setBusy(false);}
 };
 return <details className="ebo-source-panel"><summary>Onaylı fiyat incele</summary><button type="button" disabled={busy||disabled||!partyId} onClick={()=>void run()}>{busy?"Okunuyor…":"Onaylı fiyatları sorgula"}</button>{error&&<small role="alert">{error}</small>}{result&&<div role="status"><small>{({CANONICAL_MODEL_LINK_REQUIRED:"Kesin kaynak model bağlantısı gerekli.",SOURCE_XML_OR_QUANTITY_REVIEW:"XML veya kaynak miktarı kontrolü gerekli.",DRAFT_QUANTITY_OR_UNIT_REVIEW:"Taslak miktarı veya birimi kaynakla eşleşmiyor.",COMMERCIAL_SCOPE_CONFIRMATION_REQUIRED:"İş, varyant ve operasyon bağlantısı doğrulanmalı.",MANUAL_SCOPE_CONFIRMED:"Yetkili kapsam incelemesi kayıtlı. Yalnız açık onayla birim fiyat aktarılabilir; KDV değişmez.",NO_REVIEWED_PRICE:"Uygun onaylı fiyat bulunamadı."})[result.reason]||"Fiyat kapsamı inceleme gerekli."}</small>{result.candidates.map(x=><div key={x.token}><small>{x.scopeConfirmed?"Kapsam teyitli · ":""}{x.price} {currency} · İş {x.workKey} · {x.scope?.variant} / {x.scope?.technique} / {x.scope?.specification} · {x.scope?.season} / {x.scope?.productionYear} · {x.scope?.minQty} adet · KDV hariç</small>{result.canRequestTransfer&&x.scopeConfirmed&&onApplyPrice&&<button type="button" disabled={busy||disabled||Boolean(line.freeKind)||Number(line.discountRate||0)!==0} onClick={()=>void transfer(x)}>Onaylı fiyatı taslağa aktar</button>}{result.canApprove&&!x.scopeConfirmed&&<button type="button" disabled={busy||disabled} aria-pressed={selected===x.token} onClick={()=>{setSelected(x.token);setConfirmed(false)}}>Kapsamı seç</button>}</div>)}{!result.scopeReviewReady&&<small>Kapsam onay şeması hazır değil; sadece inceleme yapılabilir.</small>}{selected&&result.canApprove&&<div><label>Karşılaştırılan sipariş / model ve kanıt açıklaması<textarea value={note} maxLength={1000} disabled={busy||disabled} onChange={e=>setNote(e.target.value)}/></label><label><input type="checkbox" checked={confirmed} disabled={busy||disabled} onChange={e=>setConfirmed(e.target.checked)}/> Kaynak kalem ve seçili iş kapsamını bizzat karşılaştırdım.</label><button type="button" disabled={busy||disabled||!confirmed||note.trim().length<10} onClick={()=>void approve()}>Kapsam incelemesini onayla</button></div>}</div>}</details>;
}
