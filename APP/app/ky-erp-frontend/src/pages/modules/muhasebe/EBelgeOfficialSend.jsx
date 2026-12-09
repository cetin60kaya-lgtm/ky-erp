import {useEffect,useRef,useState} from "react";
import {apiGet,apiPost} from "../../../utils/api";
const address=()=>({street:"",buildingNumber:"",district:"",city:"",postalCode:""});
const party=()=>({address:address(),firstName:"",familyName:"",confirmedAddress:false});
const labels={street:"Cadde / sokak",buildingNumber:"Bina no",district:"İlçe",city:"İl",postalCode:"Posta kodu"};
const names={PREPARATION_REQUIRED:"Belge hazırlığı gerekli",QUEUED:"DESEN doğrulaması sırada",VALIDATING:"GİB ve İşNet doğrulaması yapılıyor",READY_FOR_APPROVAL:"Doğrulandı · son onay gerekli",SOURCE_VALIDATED_REVIEW_REQUIRED:"Kaynaklı belge doğrulandı · gönderim kapalı",READY:"Gönderim kuyruğunda",DISPATCHED:"İşNet yanıtı bekleniyor",PROVIDER_ACCEPTED:"İşNet ilk kabulü alındı · GİB nihai durum ve arşiv bekliyor",UNKNOWN_REVIEW_REQUIRED:"Sonuç belirsiz · yeniden göndermeyin",REVIEW_REQUIRED:"Doğrulama incelemesi gerekli",QUEUE_REVIEW_REQUIRED:"Kuyruk incelemesi gerekli",EXPIRED_REVIEW_REQUIRED:"Hazırlık süresi doldu · inceleme gerekli"};
const explain={LIVE_SOURCE_RECONCILIATION_REQUIRED:"Kaynak irsaliyenin resmî miktar mutabakatı henüz tamamlanmadı.",LIVE_CHECKED_DRAFT_REQUIRED:"Önce kayıtlı taslağı kontrol edin ve İşNet sağlayıcısını seçin.",LIVE_VALIDATOR_REVIEW_REQUIRED:"GİB şema/şematron doğrulaması başarısız. Belge alanlarını kontrol edin.",LIVE_EVIDENCE_TAG_SELECTION:"Alıcının birden çok etiketi var. Doğrulanmış alıcı etiketini girin.",LIVE_OFFICE_VALIDATOR_NOT_READY:"Yetkili İşNet doğrulama ajanı çevrimiçi değil.",LIVE_EVIDENCE_PERMISSION:"İşNet belge yetkisi doğrulanmadı.",LIVE_EVIDENCE_DEALER_REVIEW:"Bayi numarası sözleşmesi ayrıca doğrulanmalı."};
const pending=new Set(["QUEUED","VALIDATING","READY","DISPATCHED"]);
function AddressFields({value,onChange}){
 return <div className="ebo-dispatch-settings-fields">{Object.keys(labels).map(k=><label key={k}>{labels[k]}<input value={value[k]} onChange={e=>onChange({...value,[k]:e.target.value})} maxLength={k==="postalCode"?5:250} inputMode={k==="postalCode"?"numeric":undefined}/></label>)}</div>;
}
function PartyFields({title,record,value,onChange}){
 return <section className="ebo-dispatch-settings"><h4>{title}</h4><p><strong>{record.name}</strong> · {record.taxNo}</p><small>Kayıtlı adres: {record.address||"Eksik"}</small><AddressFields value={value.address} onChange={v=>onChange({...value,address:v,confirmedAddress:false})}/>
 {record.taxNo.length===11&&<div className="ebo-dispatch-settings-fields"><label>Adı<input value={value.firstName} onChange={e=>onChange({...value,firstName:e.target.value})}/></label><label>Soyadı<input value={value.familyName} onChange={e=>onChange({...value,familyName:e.target.value})}/></label></div>}
 <label><input type="checkbox" checked={value.confirmedAddress} onChange={e=>onChange({...value,confirmedAddress:e.target.checked})}/> Resmî belge adresi kayıtla uyumlu.</label></section>;
}
function unwrap(v,slug){const d=v?.ok===true?v.data:v;if(v?.ok===false)throw Error(v.error?.message||"İşlem doğrulanamadı.");if(String(d?.mainCompanySlug||"").toLowerCase()!==String(slug).toLowerCase())throw Error("Firma kapsamı doğrulanamadı.");return d}
export default function EBelgeOfficialSend({slug,draft}){
 const path="/e-belge/operator-drafts/"+encodeURIComponent(draft.id)+"/official";
 const [view,setView]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[sender,setSender]=useState(party),[receiver,setReceiver]=useState(party),[shipment,setShipment]=useState(()=>({value:"",driverFirstName:"",driverLastName:"",driverNationalityId:"",deliveryAddress:address(),confirmedDeliveryAddress:false})),[preferredTag,setPreferredTag]=useState(""),[confirm,setConfirm]=useState(false);
 const [sourceProof,setSourceProof]=useState(null),[sourceBusy,setSourceBusy]=useState(false),[sourceError,setSourceError]=useState("");
 const sourceLinked=Boolean(draft.payload?.lines?.some(l=>l.sourceDocumentId||l.sourceLineId));
 const active=useRef(false),seq=useRef(0),lock=useRef(false);
 async function refresh(){
  const id=++seq.current;try{const d=unwrap(await apiGet(path,{mainCompanySlug:slug},{forceFresh:true}),slug);if(active.current&&id===seq.current){setView(d);setError("");}}catch(e){if(active.current&&id===seq.current)setError(e.message||"Resmî durum okunamadı.")}
 }
 useEffect(()=>{active.current=true;void refresh();return()=>{active.current=false;seq.current++}},[slug,draft.id,draft.version]); // eslint-disable-line react-hooks/exhaustive-deps
 useEffect(()=>{if(!pending.has(view?.status)&&!(view?.status==="PROVIDER_ACCEPTED"&&!["COMPLETE","REVIEW_REQUIRED"].includes(view?.send?.readback?.state)))return;const timer=setInterval(()=>{if(!lock.current)void refresh()},3000);return()=>clearInterval(timer)},[view?.status,view?.send?.readback?.state,slug,draft.id]); // eslint-disable-line react-hooks/exhaustive-deps
 async function action(name,body){
  if(lock.current)return;lock.current=true;setBusy(true);setError("");setConfirm(false);
  try{unwrap(await apiPost(path+"/"+name,{mainCompanySlug:slug,version:draft.version,...body}),slug);await refresh()}catch(e){if(active.current)setError(e.message||"İşlem doğrulanamadı. Tekrar göndermeden önce durumu yenileyin.")}finally{lock.current=false;if(active.current)setBusy(false)}
 }
 async function verifySource(){
  if(lock.current)return;lock.current=true;setSourceBusy(true);setSourceProof(null);setSourceError("");
  try{const d=unwrap(await apiGet(path+"/source-proof",{mainCompanySlug:slug},{forceFresh:true}),slug);
    if(d.draftId!==draft.id||d.version!==draft.version||d.status!=="SOURCE_PROOF_READY"||!Array.isArray(d.sources)||!d.sources.length||d.sendAllowed!==false)throw Error("Kaynak/taslak sürümü doğrulanamadı.");
    if(active.current)setSourceProof(d);
  }catch(e){if(active.current)setSourceError(e.message||"Kaynak mutabakatı doğrulanamadı.");}
  finally{lock.current=false;if(active.current)setSourceBusy(false)}
 }
 const isDispatch=draft.kind==="DISPATCH";
 return <div className="ebo-dispatch-settings" aria-busy={busy}><p>İşNet üretim servisi · Belgeye özel doğrulama ve onay. İlk sağlayıcı kabulü, GİB nihai kabulü değildir.</p>{error&&<p className="ebo-error" role="alert">{error}</p>}
 <div className="ebo-heading"><strong>{names[view?.status]||view?.status||"Durum okunuyor…"}</strong><button type="button" disabled={busy} onClick={()=>void refresh()}>Durumu Yenile</button></div>
 {view?.error&&<p role="alert">{explain[view.error]||view.error}</p>}
 {sourceLinked&&<section className="ebo-dispatch-settings"><h4>Kaynak irsaliye mutabakatı</h4><p>Özgün XML, cari, satır kimliği, miktar ve mevcut rezervasyon kontrol edilir. Bu kontrol resmî gönderim onayı değildir.</p><button type="button" disabled={busy||sourceBusy} onClick={()=>void verifySource()}>{sourceBusy?"Kontrol ediliyor…":"Özgün Kaynağı Doğrula"}</button>
 {sourceError&&<p className="ebo-error" role="alert">{sourceError}</p>}
 {sourceProof&&<><p role="status">Kaynak kimliği ve tahsis doğrulandı. Belge hazırlama sırasında özgün kaynak yeniden okunacaktır.</p>{sourceProof.sources.map(src=><div key={src.sourceDocumentId}><strong>{src.documentNo}</strong> · {src.issueDate}<p>{src.allocations.map(l=><span key={l.sourceLineId}>Satır {l.sourceUblLineId}: {Number(l.quantity).toLocaleString("tr-TR",{maximumFractionDigits:3})} {l.unit} · </span>)}</p></div>)}</>}
 </section>}

 {view?.canPrepare&&view.parties&&<fieldset disabled={busy} className="ebo-form"><legend>Eksik resmî alanları doğrula</legend>
 <PartyFields title="Düzenleyen firma" record={view.parties.sender} value={sender} onChange={setSender}/><PartyFields title="Alıcı cari" record={view.parties.receiver} value={receiver} onChange={setReceiver}/>
 {isDispatch&&<section className="ebo-dispatch-settings"><h4>Sevk bilgileri</h4><p>{draft.payload.deliveryAddress}</p><label>Mal değeri (TRY)<input value={shipment.value} onChange={e=>setShipment(v=>({...v,value:e.target.value}))} inputMode="decimal"/></label>{draft.payload.transportMode!=="CARRIER"&&<div className="ebo-dispatch-settings-fields"><label>Sürücü adı<input value={shipment.driverFirstName} onChange={e=>setShipment(v=>({...v,driverFirstName:e.target.value}))}/></label><label>Sürücü soyadı<input value={shipment.driverLastName} onChange={e=>setShipment(v=>({...v,driverLastName:e.target.value}))}/></label><label>Sürücü TCKN<input inputMode="numeric" maxLength={11} value={shipment.driverNationalityId} onChange={e=>setShipment(v=>({...v,driverNationalityId:e.target.value}))}/></label></div>}
 <button type="button" onClick={()=>setShipment(v=>({...v,deliveryAddress:{...receiver.address},confirmedDeliveryAddress:false}))}>Alıcı adresini kullan</button><AddressFields value={shipment.deliveryAddress} onChange={a=>setShipment(v=>({...v,deliveryAddress:a,confirmedDeliveryAddress:false}))}/><label><input type="checkbox" checked={shipment.confirmedDeliveryAddress} onChange={e=>setShipment(v=>({...v,confirmedDeliveryAddress:e.target.checked}))}/> Fiilî teslim adresini doğruladım.</label></section>}
 <label>Alıcı etiketi (tek kayıt varsa otomatik)<input value={preferredTag} onChange={e=>setPreferredTag(e.target.value)} placeholder="urn:mail:…" maxLength={500}/></label>
 <button type="button" className="ebo-primary-action" disabled={!sender.confirmedAddress||!receiver.confirmedAddress||(isDispatch&&!shipment.confirmedDeliveryAddress)||busy} onClick={()=>void action("prepare",{confirmPreparation:true,sender,receiver,shipment,preferredTag})}>Resmî Belgeyi Hazırla ve Doğrula</button></fieldset>}
 {view?.status==="SOURCE_VALIDATED_REVIEW_REQUIRED"&&view.sourceValidated&&<section className="ebo-dispatch-settings"><h4>Kaynaklı belge doğrulandı</h4><p>GİB şema/şematron ve İşNet ön kontrolü tamamlandı. Kaynaklı resmî gönderim henüz açılmadı.</p><details><summary>Doğrulanan kaynaklı UBL XML</summary><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxHeight:240,overflow:"auto"}}>{view.xml}</pre></details></section>}
 {view?.canApprove&&view.sourceValidated&&<p role="status">Kaynak irsaliye doğrulandı. Gönderim onayında ve ofis gönderim izninde özgün kaynak yeniden kontrol edilecektir.</p>}
 {view?.canApprove&&view.version===draft.version&&<section className="ebo-dispatch-settings"><h4>Son gönderim onayı</h4><p>{view.parties.sender.name} → {view.parties.receiver.name} · {draft.payload.issueDate}</p><p>İşNet seri: {view.series} · Alıcı etiketi: {view.receiverTag}</p>{draft.kind==="INVOICE"&&<p><strong>Toplam: {draft.payload.total} {draft.payload.currency}</strong></p>}
 <details><summary>Doğrulanan özgün imzasız UBL XML içeriği</summary><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxHeight:240,overflow:"auto"}}>{view.xml}</pre></details>
 <label><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/> Bu belgenin bilgilerini ve doğrulanmış XML içeriğini kontrol ettim. İşNet üretim ortamına resmî olarak gönderilmesini onaylıyorum.</label><button type="button" className="ebo-primary-action" disabled={!confirm||busy} onClick={()=>void action("send",{explicit:true,confirmLegalSend:true,preparationId:view.preparationId,contentSha256:view.contentSha256})}>Onayla ve Resmî Gönder</button></section>}
 {view?.send&&<section><p>Sağlayıcı belge no: {view.send.documentNo||"Bekliyor"}</p><p>Sağlayıcı ETTN: {view.send.providerEttn||"Bekliyor"}</p><p>GİB: {view.send.finalStatusVerified?"Sağlayıcı 1300 bildirdi; özgün XML onaylı içerikle eşleşti":view.send.readback?.providerDetailStatus||"Sağlayıcı durum sorgusu bekliyor"}</p><p>Özgün XML: {view.send.readback?.xmlVerified?"İçerik eşleşti":"Bekliyor"} · ERP belge havuzu: {view.send.readback?.canonicalIntake?"Bağlandı":"Bekliyor"} · Ticari durum: {view.send.readback?.providerStatus||"Bekliyor"}{sourceLinked&&<> · Kaynak belge ilişkisi: {view.send.readback?.sourceRelationVerified?"Doğrulandı":"Bekliyor / inceleme"}</>}</p><p>PDF: {view.send.readback?.pdfState==="VERIFIED"&&view.send.readback?.qrVerified?"QR ve içerik eşleşti":view.send.readback?.pdfState==="AVAILABLE_UNVERIFIED"?"Sağlayıcıda var · QR kontrolü bekliyor":view.send.readback?.pdfState==="MISSING"?"Sağlayıcıda henüz yok":"Doğrulanmadı"} · File Hub: {view.send.readback?.canonicalPdf?"Bağlandı":"Bekliyor"} · Drive özgün çift: {view.send.readback?.driveArchiveVerified?"SHA-256 doğrulandı":"Bekliyor"}</p>{view.send.readback?.code&&<p role="status">{view.send.readback.code} · Gönderimi tekrarlamayın.</p>}</section>}
 </div>;
}
