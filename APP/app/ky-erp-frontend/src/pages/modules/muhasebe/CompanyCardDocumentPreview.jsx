import {useEffect,useRef,useState} from "react";
import {getApiActiveMainCompanySlug,apiGet} from "../../../utils/api";
import {getEBelgeDetail,getEBelgeFilePreview} from "../../../services/eBelgeApi";
import {verifyCompanyCardDocument,readCompanyCardOriginal,summarizeCompanyCardXml} from "./companyCardDocumentPreview.js";

export default function CompanyCardDocumentPreview({request,onClose,onOpenCenter}){
 const dialog=useRef(null),[state,setState]=useState({loading:true});
 useEffect(()=>{
   const element=dialog.current;
   if(element&&!element.open)element.showModal();
   return ()=>{if(element?.open)element.close();};
 },[]);
 useEffect(()=>{
   let active=true,objectUrl;
   const check=()=>{if(!active||!request.tenant||getApiActiveMainCompanySlug()!==request.tenant)throw Error("Ana firma veya belge seçimi değişti.");};
   const read=async()=>{
     try{
       check();
       const raw=await getEBelgeDetail(request.doc.id,request.tenant);
       check();
       let fresh;
       if(raw?.id===request.doc.id&&raw.main_company_slug===request.tenant&&!raw.party_company_id){
         // Existing canonical unique-tax fallback is revalidated only when needed.
         const result=await apiGet("/muhasebe/firmalar/"+encodeURIComponent(request.companyId)+"/belgeler",
           {mainCompanySlug:request.tenant,page:1,pageSize:100},{forceFresh:true});
         check();
         fresh=result?.ok===true?result.data:null;
       }
       const scoped=verifyCompanyCardDocument(raw,request,request.doc,fresh);
       const fetchOriginal=async id=>{check();const blob=await getEBelgeFilePreview(id);check();return blob;};
       let pdfError="",xmlError="";
       try{
         const pdf=await readCompanyCardOriginal(scoped,"PDF",fetchOriginal);
         check();
         objectUrl=URL.createObjectURL(pdf);
         setState({scoped,pdfUrl:objectUrl});
         return;
       }catch(e){check();pdfError=e?.message||"Orijinal PDF açılamadı.";}
       let xml;
       if(scoped.xml)try{
         const blob=await readCompanyCardOriginal(scoped,"XML",fetchOriginal);
         xml=await summarizeCompanyCardXml(blob,scoped);
         check();
       }catch(e){check();xmlError=e?.message||"Orijinal XML okunamadı.";}
       setState({scoped,pdfError,xmlError,xml});
     }catch(e){if(active)setState({error:e?.message||"Belge görüntülenemedi."});}
   };
   void read();
   return ()=>{active=false;if(objectUrl)URL.revokeObjectURL(objectUrl);};
 },[request]);
 const {scoped,pdfUrl,loading,error,pdfError,xmlError,xml}=state;
 return <dialog ref={dialog} className="ccw-doc-preview" aria-labelledby="ccw-doc-preview-title"
   onCancel={event=>{event.preventDefault();onClose();}}>
   <header><div><h2 id="ccw-doc-preview-title">{request.doc.document_no || "Belge önizleme"}</h2><small>{request.companyName} · {request.doc.issue_date || "Tarih yok"}</small></div>
     <button type="button" aria-label="Belge önizlemeyi kapat" onClick={onClose} autoFocus>Kapat</button></header>
   <div className="ccw-doc-preview-body">
     {loading&&<p role="status">Orijinal belge açılıyor…</p>}
     {error&&<p role="alert">{error}</p>}
     {scoped?.ettn&&<p className="ccw-doc-preview-ettn">ETTN: <code>{scoped.ettn}</code></p>}
     {pdfUrl&&<iframe className="ccw-doc-preview-frame" title="Orijinal belge PDF" src={pdfUrl}/>}
     {pdfError&&<p role="status">{pdfError}</p>}
     {xmlError&&<p role="alert">{xmlError}</p>}
     {scoped&&!pdfUrl&&!scoped.xml&&<p>Belgeye bağlı orijinal XML de yok.</p>}
     {xml&&<section aria-label="Orijinal XML bilgileri">
       <h3>Orijinal XML bilgileri</h3><p>{xml.id} · {xml.date || "Tarih yok"} · {xml.totalLines} kalem</p>
       {xml.lines.length>0&&<div className="ccw-table-wrap compact"><table><thead><tr><th>Kalem</th><th>Miktar</th><th>XML birimi</th></tr></thead><tbody>{xml.lines.map(row=><tr key={row.key}>
         <td>{row.description || "—"}</td><td>{row.quantity || "—"}</td><td>{row.unit || "—"}</td>
       </tr>)}</tbody></table></div>}
       {xml.totalLines>xml.lines.length&&<small>İlk {xml.lines.length} satır gösteriliyor.</small>}
     </section>}
   </div>
   <footer>{pdfUrl&&<a href={pdfUrl} download={scoped.pdf.fileName}>Orijinal PDF’yi indir</a>}
     {scoped&&onOpenCenter&&<button type="button" onClick={()=>onOpenCenter(request.doc)}>e-Belge Merkezi’nde aç</button>}</footer>
 </dialog>;
}
