import {useEffect,useRef,useState} from "react";
const valid=row=>row?.direction==="INCOMING"&&/^(GELEN_IRSALIYE|INCOMING_DISPATCH|INCOMING_DESPATCH)$/.test(String(row.document_type||"").toUpperCase());
export default function EBelgeDispatchApproval({rows,tenant,scopeKey,isCurrent,readStatus,approve,onError,onNotice}){
 const [snapshot,setSnapshot]=useState(null),[selected,setSelected]=useState([]),[busy,setBusy]=useState(false),[receipt,setReceipt]=useState(null);
 const alive=useRef(true),lock=useRef(false),sequence=useRef(0);
 const ids=rows.filter(valid).map(r=>r.id);
 const identity=JSON.stringify([tenant,scopeKey,ids]);
 const read=async(seq,key,list)=>{
  if(!list.length){if(alive.current&&seq===sequence.current)setSnapshot({key,canApprove:false,statuses:{}});return;}
  const result=await readStatus(list,tenant);
  if(result?.mainCompanySlug!==tenant||!result.statuses||typeof result.canApprove!=="boolean"||list.some(id=>!result.statuses[id]))throw Error("İrsaliye iç onay kapsamı doğrulanamadı.");
  if(alive.current&&seq===sequence.current&&isCurrent())setSnapshot({key,canApprove:result.canApprove,statuses:result.statuses});
 };
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;}},[]);
 useEffect(()=>{
  const seq=++sequence.current;setSnapshot(null);setSelected([]);setReceipt(null);
  void read(seq,identity,ids).catch(e=>{if(alive.current&&seq===sequence.current&&isCurrent())onError?.(e.message);});
  // The exact serialized tenant, view and IDs are the request identity.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[identity]);
 const current=snapshot?.key===identity?snapshot:null;
 const pending=ids.filter(id=>current?.statuses[id]?.state==="PENDING");
 const apply=async()=>{
  if(lock.current||!current?.canApprove||!isCurrent()||!selected.length||selected.length>20)return;
  const items=selected.map(id=>({id,version:current.statuses[id]?.version}));
  if(items.some(x=>!pending.includes(x.id)||!x.version))return;
  if(!window.confirm(items.length+" gelen irsaliye yalnız ERP iç onayı alacak. Okunma, stok, muhasebe ve İşNet/GİB yanıtı değişmeyecek. Devam edilsin mi?"))return;
  const seq=sequence.current;lock.current=true;setBusy(true);onError?.("");
  try{
   const result=await approve(items,tenant);
   if(!alive.current||seq!==sequence.current||!isCurrent())return;
   if(result?.mainCompanySlug!==tenant||result.internalOnly!==true||!Array.isArray(result.results)||result.results.length!==items.length||result.results.some((r,i)=>r.id!==items[i].id||!["APPROVED_INTERNAL","NOT_FOUND","REVIEW_REQUIRED","UNCERTAIN"].includes(r.state)))throw Error("İç onay makbuzu doğrulanamadı; otomatik tekrar yapılmadı.");
   setReceipt(result.results);setSelected([]);
   const confirmed=result.results.filter(r=>r.state==="APPROVED_INTERNAL").length;
   onNotice?.(confirmed+"/"+items.length+" ERP iç onayı doğrulandı. Resmî yanıt gönderilmedi.");
   if(confirmed!==items.length)onError?.("Bazı irsaliyeler incelemede veya belirsiz. Yeniden işlemden önce durumunu okuyun.");
   await read(seq,identity,ids);
  }catch(e){if(alive.current&&seq===sequence.current&&isCurrent()){setSnapshot(null);onError?.(e.message||"İç onay sonucu belirsiz; yeniden okuyun.");}}
  finally{lock.current=false;if(alive.current)setBusy(false);}
 };
 if(!ids.length)return null;
 return <section className="eb-dispatch-internal-approval" aria-label="İrsaliye ERP iç onayı">
  <strong>İrsaliye ERP iç onayı</strong><small>Okundu işaretinden, mal kabulünden, muhasebeden ve resmî yanıttan bağımsızdır. Bu sayfadan en fazla 20 belge seçin.</small>
  {!current?<span role="status">İç onay durumu doğrulanıyor / kullanılamıyor.</span>:<><div className="eb-dispatch-approval-list">{rows.filter(valid).map(r=>{
   const status=current.statuses[r.id];
   return <label key={r.id}><input type="checkbox" disabled={busy||!current.canApprove||status.state!=="PENDING"||(!selected.includes(r.id)&&selected.length>=20)} checked={selected.includes(r.id)} onChange={e=>setSelected(old=>e.target.checked?[...new Set([...old,r.id])]:old.filter(id=>id!==r.id))}/><span>{r.document_no||r.id}</span><small>{{APPROVED_INTERNAL:"İç onaylı",PENDING:"Onay bekliyor",REVIEW_REQUIRED:"İnceleme gerekli",NOT_FOUND:"Kapsam dışı"}[status.state]||"Bilinmiyor"}</small></label>
  })}</div><button type="button" disabled={busy||!current.canApprove||!selected.length} onClick={()=>void apply()}>{busy?"İç onay işleniyor…":"Seçili irsaliyeleri iç onayla ("+selected.length+")"}</button>{!current.canApprove&&<small>İç onay yetkisi yok.</small>}</>}
  {receipt&&<div role="status">{receipt.map(r=><div key={r.id}>{rows.find(x=>x.id===r.id)?.document_no||r.id} · {{APPROVED_INTERNAL:"İç onay doğrulandı",NOT_FOUND:"Kapsam dışı",REVIEW_REQUIRED:"İnceleme gerekli",UNCERTAIN:"Sonuç belirsiz"}[r.state]}</div>)}</div>}
 </section>;
}
