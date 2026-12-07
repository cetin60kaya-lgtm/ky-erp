import {useEffect,useState} from "react";
import {apiGet} from "../../../utils/api";
import {getEBelgeFilePreview} from "../../../services/eBelgeApi";
import {parseUblForVisualOutput} from "./visualUblOutput";
const clean=v=>String(v??"").trim();
const normalizeUuid=v=>clean(v).toLowerCase();
// Source only. Never transfer a past ETTN, QR, price, lines or customer details into the new draft.
export default function EBelgeDraftVisualSource({slug,draft}){
 const [state,setState]=useState({status:"loading"});
 const draftId=draft?.id,version=draft?.version,partyId=draft?.party_company_id,kind=draft?.kind;
 useEffect(()=>{
  let live=true,url="";
  const load=async()=>{
   setState({status:"loading"});
   try{
    const raw=await apiGet("/e-belge/operator-draft-visual-source",{mainCompanySlug:slug,draftId},{forceFresh:true});
    if(!live)return;
    const r=raw?.ok===true?raw.data:raw;
    if(clean(r?.mainCompanySlug).toLowerCase()!==clean(slug).toLowerCase()||r.draftId!==draftId||Number(r.version)!==Number(version)||r.partyId!==partyId||r.kind!==kind)throw Error("İşNet örnek belge kapsamı doğrulanamadı.");
    const s=r.source;
    if(!s){setState({status:"missing"});return}
    if(!s.xmlAssetId||!s.pdfAssetId||s.xmlAssetId===s.pdfAssetId||!s.documentNo||!s.ettn)throw Error("Özgün XML/PDF ilişkisi doğrulanamadı.");
    const [xml,pdf]=await Promise.all([getEBelgeFilePreview(s.xmlAssetId),getEBelgeFilePreview(s.pdfAssetId)]);
    if(!live)return;
    if(xml.size>20*1024*1024||pdf.size>30*1024*1024||await pdf.slice(0,5).text()!=="%PDF-")throw Error("Özgün dosya biçimi doğrulanamadı.");
    const parsed=parseUblForVisualOutput(await xml.text());
    if(!live)return;
    if(parsed.kind!==kind||parsed.number!==s.documentNo||normalizeUuid(parsed.uuid)!==normalizeUuid(s.ettn)||parsed.supplier.tax!==s.issuerTaxNo||parsed.customer.tax!==s.recipientTaxNo)throw Error("İşNet XML kimliği arşiv kaydıyla uyuşmuyor.");
    url=URL.createObjectURL(new Blob([pdf],{type:"application/pdf"}));
    setState({status:"ready",url,number:s.documentNo});
   }catch(e){if(live)setState({status:"error",message:e?.message||"İşNet özgün kaynak okunamadı."})}
  };
  if(slug&&draftId&&partyId&&kind)void load();
  return()=>{live=false;if(url)URL.revokeObjectURL(url)};
 },[slug,draftId,version,partyId,kind]);
 return <section aria-label="İşNet özgün şablon kaynağı" style={{border:"1px solid #c9d2df",borderRadius:8,padding:12,background:"#fff",color:"#24344a"}}>
  <strong>İşNet özgün şablon kaynağı</strong>
  {state.status==="loading"?<p role="status">Mevcut carinin özgün XML ve PDF arşivi okunuyor…</p>:state.status==="missing"?<p role="status">Bu cari ve belge senaryosuna ait doğrulanmış özgün XML/PDF çifti bulunamadı. Başka bir carinin belgesi kullanılmadı.</p>:state.status==="error"?<p role="alert">{state.message}</p>:state.status==="ready"?<><p>XML kimliği doğrulanan geçmiş kaynak: {state.number}. PDF, aynı ERP kaydının bağlı özgün dosyasıdır; PDF içeriğinin kimliği ayrıca görsel kontrol gerektirir. Bu yeni taslağın resmî çıktısı değildir.</p><details><summary>İşNet özgün PDF şablonunu karşılaştır</summary><iframe title="İşNet özgün arşiv PDF referansı" src={state.url} style={{width:"100%",height:"min(75vh,900px)",border:0}}/></details></>:null}
  <p>Yeni taslağın sağlayıcı şablonuyla birebir görsel üretimi henüz doğrulanmadı. Aşağıdaki çalışma taslağı özgün İşNet PDF'si değildir.</p>
 </section>
}
