import {useState,useRef} from "react";
import {apiGet,apiPost} from "../../../utils/api";
import {displayPrice} from "./pricingWorkspaceCore.js";
const unwrap=r=>r?.data?.data??r?.data??r;
export default function PricingWrittenDecision({tenant,account,message,table,row,column,caseId,digest}){
 const [data,setData]=useState(null),[outcome,setOutcome]=useState(""),[draft,setDraft]=useState(""),[our,setOur]=useState(""),[note,setNote]=useState(""),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const guard=useRef(false),path="/mail/messages/"+encodeURIComponent(message),params={mainCompanySlug:tenant,accountId:account,table,row,column,caseId};
 async function load(){
  if(guard.current)return;guard.current=true;setBusy(true);setError("");setData(null);setConfirmed(false);setOutcome("");setDraft("");setOur("");setNote("");setNotice("");
  try{const d=unwrap(await apiGet(path+"/pricing-decision-options",params,{forceFresh:true}));if(d?.caseId!==caseId||d.digest!==digest||d.authoritative!==false)throw Error("Kaynak değişti; yeniden eşleştirin.");setData(d);}
  catch(e){setError(e?.message||"Yazılı karar kapsamı okunamadı.");}finally{guard.current=false;setBusy(false);}
 }
 async function save(){
  if(guard.current||!data?.canApprove||!confirmed||!outcome||!our||note.trim().length<10||!data.unpriced&&!draft)return;
  guard.current=true;setBusy(true);setError("");setNotice("");
  try{const d=unwrap(await apiPost(path+"/pricing-decision/approve?mainCompanySlug="+encodeURIComponent(tenant),{...params,expectedDigest:digest,outcome,draftId:data.unpriced?null:draft,ourPersonId:our,sourceNote:note.trim(),confirmed:true}));if(!d?.id||d.caseId!==caseId||d.source!=="REVIEWED_WRITTEN_MAIL")throw Error("Karar kaydı doğrulanamadı.");setNotice(data.unpriced?"Fiyatsız atama kaydedildi. Fiyat değişmedi.":"Yazılı fiyat kararı kaydedildi.");setConfirmed(false);}
  catch(e){setError(e?.message||"Yazılı karar kaydedilemedi.");}finally{guard.current=false;setBusy(false);}
 }
 return <div><button type="button" disabled={busy} onClick={()=>void load()}>Yazılı kararı incele</button>
 {data?<div className="prw-form"><p>Gönderen: {data.sender.name} · {data.sender.department}. Maildeki yeni karar metnini ve aynı siparişi kontrol edin; önceki alıntı fiyatı karar sayılmaz.</p>
 <label>Karar<select disabled={busy} value={outcome} onChange={e=>{setOutcome(e.target.value);setConfirmed(false);}}><option value="">Seçin</option>{data.unpriced?<option value="ASSIGNED_UNPRICED">Fiyatsız yazılı atama</option>:<><option value="PRICE_APPROVED">Fiyat açıkça onaylandı</option><option value="PRICE_REJECTED">Fiyat açıkça reddedildi</option><option value="ASSIGNED">Fiyatlı yazılı atama</option></>}</select></label>
 {!data.unpriced?<label>Mevcut ticari kapsam<select disabled={busy} value={draft} onChange={e=>{setDraft(e.target.value);setConfirmed(false);}}><option value="">Seçin</option>{data.drafts.map(d=><option key={d.id} value={d.id}>{d.scope.specification} · {d.scope.season} · {d.scope.currency} · {d.scope.tax} · {displayPrice(d.amount)}</option>)}</select></label>:null}
 <label>Bizden muhatap<select disabled={busy} value={our} onChange={e=>{setOur(e.target.value);setConfirmed(false);}}><option value="">Seçin</option>{data.internal.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
 <label>Maildeki karar ve kapsam açıklaması<textarea rows={3} maxLength={4000} disabled={busy} value={note} onChange={e=>{setNote(e.target.value);setConfirmed(false);}}/></label>
 <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> Yeni yazılı kararın bu iş, satır, tutar ve kapsam için geçerli olduğunu kontrol ettim.</label>
 <button type="button" disabled={busy||!data.canApprove||!outcome||!our||!confirmed||note.trim().length<10||!data.unpriced&&!draft} onClick={()=>void save()}>Yazılı Kararı Onayla</button></div>:null}
 {error?<p role="alert">{error}</p>:null}{notice?<p role="status">{notice}</p>:null}</div>;
}
