import DesenPlacementRegionEditor from "./DesenPlacementRegionEditor";
import {placementPreset} from "./desenPlacementSketch.js";
import {useEffect,useState} from "react";
import {apiFetch,apiGet,apiPost} from "../../utils/api";
import {companyParams} from "../../services/desenWorkflowApi";
const areaLabels={FRONT:"Ön / ön orta",BACK:"Arka",NECK:"Ense",NECK_LABEL:"Ense etiketi",ARM:"Kol",LEFT_SLEEVE:"Sol kol",RIGHT_SLEEVE:"Sağ kol",LEFT_LEG:"Sol paça",RIGHT_LEG:"Sağ paça",POCKET:"Cep",COLLAR:"Yaka",FRONT_HEM:"Ön etek ucu",BACK_HEM:"Arka etek ucu",HOOD:"Kapüşon",SIDE_PANEL:"Yan parça",STRIP:"Şerit",OTHER:"Diğer"};
const horizontal={CENTER:"Ortala",FROM_CENTER_LEFT:"Ortadan sola",FROM_CENTER_RIGHT:"Ortadan sağa",FROM_LEFT_SEAM:"Sol yan dikişten",FROM_RIGHT_SEAM:"Sağ yan dikişten",CUSTOM:"Diğer referans"};
const vertical={FRONT_NECK:"Ön yakadan",BACK_NECK:"Arka yakadan / ense",SHOULDER:"Omuzdan",HEM:"Etek ucundan",WAIST:"Belden",LEG_HEM:"Paçadan",SLEEVE_OPENING:"Kol ağzından",POCKET:"Cepten",CUSTOM:"Diğer referans"};
const empty=(area)=>({size:"",part:"Ana desen",area,width:"",height:"",horizontal:"",vertical:"",horizontalOffset:"",verticalOffset:"",garmentWidth:"",garmentHeight:"",seamIncluded:null,seamAllowance:"",shrinkWidth:"",shrinkHeight:"",seamReference:"",note:"",evidence:""});
export default function DesenPlacementPlan({activeMainCompany,model,operation,file,rows,onChange,confirmed,onConfirmed,selectedPlacementId="",onSelectPlacement,preferredPosition}){
 const [sources,setSources]=useState([]),[selected,setSelected]=useState(selectedPlacementId),[busy,setBusy]=useState(false),[page,setPage]=useState(1),[notice,setNotice]=useState(""),[vision,setVision]=useState(true),[suggestions,setSuggestions]=useState(null);
 const slug=activeMainCompany?.slug||activeMainCompany?.id||"";
 useEffect(()=>{let active=true;apiGet("/model-files/"+encodeURIComponent(model.id),{mainCompanySlug:slug},{forceFresh:true}).then(r=>{if(!active)return;const d=r?.data||r;const list=Array.isArray(d)?d:d?.items||[];const candidates=[...(model.files||[])].filter(x=>/\.pdf$/i.test(x.fileName||"")&&[x.role,x.category,x.relationType,x.relation_type,x.fileRole].some(v=>["PLACEMENT","PLACEMENT_PDF","PLACEMENT_IMAGE","PLACEMENT_FILE"].includes(v))&&(!x.operationId||x.operationId===operation.id)&&(!x.fileHubAssetId||list.some(y=>y.id===x.fileHubAssetId)));setSources([...new Map(candidates.map(x=>[x.id,x])).values()]);}).catch(()=>{if(active)setNotice("Bağlı PDF listesi okunamadı. Yeni PDF seçebilir veya elle girebilirsiniz.");});return()=>{active=false;};},[model,operation.id,slug]);
 const newRow=()=>({...empty(operation.printAreaCode),...placementPreset(operation.printAreaCode,preferredPosition)});
 const patch=(i,k,v)=>onChange(rows.map((r,n)=>n===i?{...r,[k]:v,...(k==="horizontal"&&v==="CENTER"?{horizontalOffset:0}:{})}:r));
 async function analyze(){
  if(busy)return;setBusy(true);setSuggestions(null);setNotice("");
  let doc;
  try{
   let blob=file;
   if(selected&&!file){const source=sources.find(s=>s.id===selected);if(!source)throw Error("Bağlı PDF bulunamadı.");const local=(model.files||[]).find(s=>s.id===selected&&s.storageKey&&!s.fileHubAssetId);const path=local?"/desen/workflow/files/"+encodeURIComponent(selected)+"/preview":"/model-files/"+encodeURIComponent(model.id)+"/file/"+encodeURIComponent(selected);blob=await apiFetch(path,{params:{mainCompanySlug:slug},responseType:"blob",timeoutMs:90000});}
   if(!blob||blob.size>12*1024*1024)throw Error("En fazla 12 MB yerleşim PDF seçin.");
   const raw=await blob.arrayBuffer();if(new TextDecoder().decode(raw.slice(0,5))!=="%PDF-")throw Error("Seçilen dosya PDF değil.");
   const pdf=await import("pdfjs-dist");const worker=await import("pdfjs-dist/build/pdf.worker.min.mjs?url");pdf.GlobalWorkerOptions.workerSrc=worker.default;
   doc=await pdf.getDocument({data:new Uint8Array(raw),isEvalSupported:false,enableXfa:false}).promise;
   if(!Number.isInteger(Number(page))||Number(page)<1||Number(page)>doc.numPages)throw Error("PDF sayfa sayısı: "+doc.numPages);
   const pg=await doc.getPage(Number(page));const content=await pg.getTextContent();const sourceText=content.items.map(x=>(x.str||"")+(x.hasEOL?"\n":" ")).join("");
   let jpegBase64="";
   if(vision){const v=pg.getViewport({scale:1}),scale=Math.min(3,2200/Math.max(v.width,v.height)),viewport=pg.getViewport({scale});const canvas=document.createElement("canvas");canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);await pg.render({canvas,canvasContext:canvas.getContext("2d"),viewport}).promise;jpegBase64=canvas.toDataURL("image/jpeg",0.85).split(",")[1];}
   const response=await apiPost("/desen/bridge/placement-analyze",companyParams(activeMainCompany,{modelId:model.id,page:Number(page),sourceText,jpegBase64}));if(!response?.ok)throw Error("Yerleşim API yanıtı doğrulanamadı.");
   const d=response.data;const candidates=d.rows?.length?d.rows:d.nativeRows.flatMap(r=>(r.allGarmentSizes?["TÜM BEDENLER"]:r.garmentSizes.length?r.garmentSizes:[""]).map(size=>({...empty(operation.printAreaCode),size,part:r.artworkPart,width:r.widthCm,height:r.heightCm,evidence:"PDF metin önerisi · sayfa "+page})));
   setSuggestions({...d,candidates:candidates.map(r=>({...empty(operation.printAreaCode),...r,area:r.area||operation.printAreaCode}))});
   setNotice("PDF "+page+"/"+doc.numPages+" okundu. Önerileri gerçek sayfadan kontrol edin; otomatik onay yok.");
  }catch(e){setNotice(e?.message||"PDF okunamadı.");}finally{if(doc)await doc.destroy().catch(()=>{});setBusy(false);}
 }
 const input=(r,i,k,placeholder,type="text")=><input aria-label={placeholder} type={type} step={type==="number"?"0.01":undefined} value={r[k]??""} placeholder={placeholder} onChange={e=>patch(i,k,e.target.value)} />;
 return <section className="dsg-card" style={{marginTop:12}}>
  <header className="dsg-card-head"><div><h2>Yerleşim Bölgeleri · Beden / yaş</h2><p>Ölçü ve konum ayrı kaydedilir. PDF yüklemek şart değildir. Sol/sağ giyen kişinin yönüdür.</p></div></header>
  <div className="dsg-form-grid four">
   <label>Bağlı yerleşim PDF<select value={selected} onChange={e=>{setSelected(e.target.value);onSelectPlacement?.(e.target.value);}}><option value="">Yukarıdan seçilen PDF</option>{sources.map(s=><option key={s.id} value={s.id}>{s.fileName}</option>)}</select></label>
   <label>PDF sayfası<input type="number" min="1" max="100" value={page} onChange={e=>setPage(e.target.value)}/></label>
   <label><input type="checkbox" checked={vision} onChange={e=>setVision(e.target.checked)}/> Uygulamanın görsel okuma API’si (firma AI kotası)</label>
   <button type="button" className="dsg-btn" disabled={busy||!selected&&!file} onClick={analyze}>{busy?"PDF okunuyor…":"PDF’den teknik öneri çıkar"}</button>
  </div>
  {notice&&<p role="status">{notice}</p>}
  {suggestions&&<div><p>{suggestions.candidates.length} öneri satırı · {suggestions.source}</p>{suggestions.uncertain?.map((x,i)=><small key={i} style={{display:"block"}}>{x}</small>)}<button type="button" className="dsg-btn" disabled={!suggestions.candidates.some(r=>r.area===operation.printAreaCode)} onClick={()=>{onChange([...rows,...suggestions.candidates.filter(r=>r.area===operation.printAreaCode)]);setSuggestions(null);}}>Bu baskı bölgesinin önerilerini ekle</button></div>}
  <p>Ölçüler cm. Tüm bedenler aynıysa beden alanına TÜM BEDENLER yazın. Beden başına farklı mesafe varsa ayrı satır ekleyin. Bilinmeyen ölçüyü boş bırakın.</p>
  {rows.map((r,i)=><fieldset key={i} className="dsg-card" style={{margin:"8px 0",padding:12}}><legend>{i+1}. beden / parça</legend><DesenPlacementRegionEditor row={r} onChange={value=>onChange(rows.map((item,n)=>n===i?value:item))}/><div className="dsg-form-grid four">
   <label>Beden / yaş{input(r,i,"size","XS / 3-6 ay / TÜM BEDENLER")}</label><label>Parça{input(r,i,"part","Ana desen")}</label>
   <label>Baskı bölgesi<select value={r.area||""} onChange={e=>patch(i,"area",e.target.value)}><option value="">Seçin</option>{Object.entries(areaLabels).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
   <label>Baskı eni{input(r,i,"width","En cm","number")}</label><label>Baskı boyu{input(r,i,"height","Boy cm","number")}</label>
   <label>En referansı<select value={r.horizontal||""} onChange={e=>patch(i,"horizontal",e.target.value)}><option value="">Seçin</option>{Object.entries(horizontal).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
   <label>En mesafesi{input(r,i,"horizontalOffset","cm","number")}</label>
   <label>Boy referansı<select value={r.vertical||""} onChange={e=>patch(i,"vertical",e.target.value)}><option value="">Seçin</option>{Object.entries(vertical).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
   <label>Boy mesafesi{input(r,i,"verticalOffset","cm","number")}</label>
   <label>Kalıp eni{input(r,i,"garmentWidth","Varsa cm","number")}</label><label>Kalıp boyu{input(r,i,"garmentHeight","Varsa cm","number")}</label>
   <label>Dikiş payı<select value={r.seamIncluded==null?"":String(r.seamIncluded)} onChange={e=>patch(i,"seamIncluded",e.target.value===""?null:e.target.value==="true")}><option value="">Bilinmiyor</option><option value="true">Mesafeye dahil</option><option value="false">Dahil değil</option></select></label>
   <label>Dikiş payı cm{input(r,i,"seamAllowance","Varsa cm","number")}</label><label>Çekme en{input(r,i,"shrinkWidth","Varsa cm","number")}</label><label>Çekme boy{input(r,i,"shrinkHeight","Varsa cm","number")}</label>
   <label>Özel referans{input(r,i,"seamReference","Referans açıklaması")}</label><label>Not{input(r,i,"note","Not")}</label><label>Kaynak kanıtı{input(r,i,"evidence","PDF sayfası veya manuel ölçü")}</label>
   <button type="button" className="dsg-btn" onClick={()=>onChange(rows.filter((_,n)=>n!==i))}>Satırı kaldır</button>
   </div>{r.heightMode==="WAIST_TO_HEM"&&<p>Belden paçaya: gerçek boy ölçüsü girilmeden onaylanmaz.</p>}</fieldset>)}
  <button type="button" className="dsg-btn" onClick={()=>onChange([...rows,newRow()])}>+ Beden / parça ekle</button> <button type="button" className="dsg-btn" disabled={!rows.length} onClick={()=>onChange([...rows,{...rows[rows.length-1],size:""}])}>Son ölçüyü kopyala / yeni beden</button>
  <label style={{display:"block",marginTop:12}}><input type="checkbox" checked={confirmed} disabled={!rows.length} onChange={e=>onConfirmed(e.target.checked)}/> Gerçek ölçüleri, bedenleri, baskı bölgesini ve mesafeleri kontrol ettim; dosya olmadan da manuel teknik onay verebilirim.</label>
 </section>;
}
