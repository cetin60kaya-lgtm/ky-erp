import {useEffect,useRef,useState} from "react";
import {apiGet} from "../../../utils/api";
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
    const raw=await apiGet("/e-belge/operator-draft-visual-source",{mainCompanySlug:slug,draftId:draft.id},{forceFresh:true});
    if(!live)return;
    const r=raw?.ok===true?raw.data:raw;
    if(clean(r?.mainCompanySlug).toLowerCase()!==clean(slug).toLowerCase()||r.draftId!==draft.id||Number(r.version)!==Number(draft.version)||r.partyId!==draft.party_company_id||r.kind!==draft.kind)throw Error("İşNet örnek belge kapsamı doğrulanamadı.");
    const s=r.source;
    if(!s){setState({status:"missing"});return}
    if(!s.xmlAssetId||!s.pdfAssetId||s.xmlAssetId===s.pdfAssetId||!s.documentNo||!s.ettn)throw Error("Özgün XML/PDF ilişkisi doğrulanamadı.");
    const xml=await getEBelgeFilePreview(s.xmlAssetId);
    if(!live)return;
    if(xml.size>20*1024*1024)throw Error("Özgün XML boyutu doğrulanamadı.");
    const html=await renderIsnetDraftVisual(await xml.text(),draft,s,r.sourceRefs||[]);
    if(live)setState({status:"ready",html,number:s.documentNo,sourceDate:s.issueDate});
   }catch(e){if(live)setState({status:"error",message:e?.message||"İşNet özgün kaynak okunamadı."})}
  };
  if(slug&&draft?.id&&draft?.party_company_id&&draft?.kind)void load();
  return()=>{live=false};
 },[slug,draft]);
 const print=()=>{setPrintError("");try{if(!frame.current?.contentWindow||!frameReady)throw Error("Önizleme henüz hazır değil.");frame.current.contentWindow.focus();frame.current.contentWindow.print()}catch(e){setPrintError(e.message||"PDF yazdırma açılamadı.")}};
 return <section aria-label="İşNet özgün taslak önizlemesi" style={{border:"1px solid #c9d2df",borderRadius:8,padding:12,background:"#fff",color:"#24344a"}}>
  <strong>İşNet özgün şablonu · Yeni taslak</strong>
  {state.status==="loading"?<p role="status">Özgün İşNet XML içindeki şablon, yeni kayıtlı taslak verileriyle oluşturuluyor…</p>:state.status==="missing"?<p role="alert">Bu ana firma, cari ve belge senaryosunun doğrulanmış özgün XML/PDF çifti bulunamadı. Basit PDF veya başka firmanın şablonu kullanılmadı.</p>:state.status==="error"?<p role="alert">{state.message}</p>:state.status==="ready"?<><p>Kaynak: {state.number} · {state.sourceDate}. Firma/cari bilgileri kaynak belgeden, kalemler ve tutarlar mevcut taslaktan alındı. Bilgilerin güncelliğini kontrol edin. Eski QR/ETTN kullanılmadı.</p><button type="button" disabled={!frameReady} onClick={print}>PDF Kaydet / Yazdır</button>{printError&&<p role="alert">{printError}</p>}<iframe ref={frame} onLoad={()=>setFrameReady(true)} title="Yeni taslak · özgün İşNet şablonu" sandbox="allow-same-origin allow-modals" srcDoc={state.html} style={{width:"100%",height:"min(82vh,1120px)",minHeight:480,border:"1px solid #e2e8f0",background:"#fff",marginTop:10}}/></>:null}
  <p>Bu taslak resmî belge değildir. Sağlayıcıya gönderilmedi, resmî belge numarası ve ETTN oluşturulmadı.</p>
 </section>
}
