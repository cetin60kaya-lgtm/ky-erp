import {useEffect,useRef,useState} from "react";
import {apiGet,apiFetch} from "../../../utils/api";
import {getEBelgeFilePreview} from "../../../services/eBelgeApi";
import {renderIsnetDraftVisual} from "./isnetDraftXslt";
const clean=v=>String(v??"").trim();
export default function EBelgeDraftVisualSource({slug,draft}){
 const [state,setState]=useState({status:"loading"}),[printError,setPrintError]=useState("");
 const frame=useRef(null),[frameReady,setFrameReady]=useState(false);
 useEffect(()=>{
  let live=true;
  const load=async()=>{
   setState({status:"loading"});
   try{
    const started=performance.now();
    const [raw]=await Promise.all([
     apiGet("/e-belge/operator-draft-visual-source",{mainCompanySlug:slug,draftId:draft.id},{forceFresh:true,timeoutMs:15000}),
     import("@tradik/xslt-processor")
    ]);
    if(!live)return;
    const r=raw?.ok===true?raw.data:raw;
    if(clean(r?.mainCompanySlug).toLowerCase()!==clean(slug).toLowerCase()||r.draftId!==draft.id||Number(r.version)!==Number(draft.version)||r.partyId!==draft.party_company_id||r.kind!==draft.kind)throw Error("İşNet örnek belge kapsamı doğrulanamadı.");
    const s=r.profile||r.source;
    if(!s){setState({status:"missing"});return}
    setState({status:"loading",message:"Onaylı belge kaynağı okunuyor…"});
    const sourceStarted=performance.now();
    let xml;
    if(r.profile){
     if(!r.recipient||!r.profile.approvedAt)throw Error("Onaylı şablon veya güncel cari kimliği eksik.");
     xml=await apiFetch("/e-belge/visual-profiles/isnet/"+draft.kind+"/xml?mainCompanySlug="+encodeURIComponent(slug)+"&revision="+encodeURIComponent(s.revision),{responseType:"blob",timeoutMs:60000});
    }else{
     if(!s.xmlAssetId||!s.pdfAssetId||s.xmlAssetId===s.pdfAssetId||!s.documentNo||!s.ettn)throw Error("Özgün XML/PDF ilişkisi doğrulanamadı.");
     xml=await getEBelgeFilePreview(s.xmlAssetId);
    }
    if(!live)return;
    if(xml.size>20*1024*1024)throw Error("Özgün XML boyutu doğrulanamadı.");
    const renderStarted=performance.now();
    setState({status:"loading",message:"A4 şablonu hazırlanıyor…"});
    const html=await renderIsnetDraftVisual(await xml.text(),draft,s,r.sourceRefs||[],r.profile?r.recipient:null);
    if(live)setState({status:"ready",html,number:s.documentNo,sourceDate:s.issueDate,pinned:Boolean(r.profile),revision:r.profile?.revision,timings:{metadata:sourceStarted-started,xml:renderStarted-sourceStarted,render:performance.now()-renderStarted,total:performance.now()-started}});
   }catch(e){if(live)setState({status:"error",message:e?.message||"İşNet özgün kaynak okunamadı."})}
  };
  if(slug&&draft?.id&&draft?.party_company_id&&draft?.kind)void load();
  return()=>{live=false};
 },[slug,draft]);
 const print=()=>{setPrintError("");try{if(!frame.current?.contentWindow||!frameReady)throw Error("Önizleme henüz hazır değil.");frame.current.contentWindow.focus();frame.current.contentWindow.print()}catch(e){setPrintError(e.message||"PDF yazdırma açılamadı.")}};
 return <section aria-label="İşNet özgün taslak önizlemesi" style={{border:"1px solid #c9d2df",borderRadius:8,padding:12,background:"#fff",color:"#24344a"}}>
  <strong>İşNet özgün şablonu · Yeni taslak</strong>
  {state.status==="loading"?<p role="status">{state.message||"Taslak ve firma şablonu doğrulanıyor…"}</p>:state.status==="missing"?<p role="alert">Bu ana firma için sabit şablon henüz onaylanmadı ve cari arşiv örneği bulunamadı. e-Belge → Firma Bazlı Belge Şablonları bölümünden kurun.</p>:state.status==="error"?<p role="alert">{state.message}</p>:state.status==="ready"?<><p>{state.pinned?"Onaylı firma şablonu · Sürüm "+state.revision+" · Cari bilgileri güncel ERP kartından.":"Arşiv örneği · Sabit firma şablonu henüz kurulmadı."} Kaynak: {state.number} · {state.sourceDate}. Bilgilerin güncelliğini kontrol edin. Eski QR/ETTN kullanılmadı.</p><small title={"Kimlik: "+Math.round(state.timings.metadata)+" ms · XML: "+Math.round(state.timings.xml)+" ms · A4: "+Math.round(state.timings.render)+" ms"}>Önizleme: {(state.timings.total/1000).toFixed(1)} sn</small><button type="button" disabled={!frameReady} onClick={print}>PDF Kaydet / Yazdır</button>{printError&&<p role="alert">{printError}</p>}<iframe ref={frame} onLoad={()=>setFrameReady(true)} title="Yeni taslak · özgün İşNet şablonu" sandbox="allow-same-origin allow-modals" srcDoc={state.html} style={{width:"100%",height:"min(82vh,1120px)",minHeight:480,border:"1px solid #e2e8f0",background:"#fff",marginTop:10}}/></>:null}
  <p>Bu taslak resmî belge değildir. Sağlayıcıya gönderilmedi, resmî belge numarası ve ETTN oluşturulmadı.</p>
 </section>
}
