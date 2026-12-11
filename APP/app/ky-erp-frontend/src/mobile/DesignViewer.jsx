import {useCallback,useEffect,useRef,useState} from "react";
import {personnelRequest,trustedPersonnelDevice,registerPersonnelDevice} from "../services/employeePortalApi";
import {getStaffSession,clearStaffSession} from "./personnelSession";
import MobileLogin from "./MobileLogin";
import {designQrPath,designDeviceApproved,designRoleAllowed,createDesignImageGate,designDeviceKind} from "./designEntry.js";
import "./design-viewer.css";

const labels={IMAGE:"Model görseli",ARCHIVE_IMAGE:"Onaylı arşiv görselleri",SOURCE:"Model klasörü / orijinal dosyalar",OUTGOING:"Giden desen önizlemeleri",PLACEMENT:"Yerleşim dosyaları"};
const detailTabs=[["general","Genel"],["placement","Yerleşim"],["outgoing","Giden kalıplar"]];
const detailGroups={general:["IMAGE","ARCHIVE_IMAGE","SOURCE"],placement:["PLACEMENT"],outgoing:["OUTGOING"]};
const areaNames={MODEL:"Model",FRONT:"Ön",BACK:"Arka",NECK:"Yaka",NECK_LABEL:"Ense etiketi",ARM:"Kol",LEFT_SLEEVE:"Sol kol",RIGHT_SLEEVE:"Sağ kol",LEFT_LEG:"Sol paça",RIGHT_LEG:"Sağ paça",POCKET:"Cep",COLLAR:"Yaka parçası",OTHER:"Diğer"};
const fileGroup=file=>file.group==="DESIGN"?(file.role==="OUTGOING_DESIGN"||file.role==="RIP_PDF"?"OUTGOING":"SOURCE"):file.group;
const prefix=id=>"employee-portal/design-viewer/"+encodeURIComponent(id);
const servedExtension=file=>file.servedExtension||file.extension;
const isImage=file=>["JPG","JPEG","PNG","WEBP"].includes(servedExtension(file));
const isPsd=file=>["PSD","PSB"].includes(file.extension);
const fileReady=file=>isPsd(file)?file.previewAvailable===true&&file.servedExtension==="PNG"&&file.previewBytes>0&&file.previewBytes<=12_000_000:file.previewable&&file.sizeBytes>0&&file.sizeBytes<=50_000_000;
function download(blobUrl,name){const a=document.createElement("a");a.href=blobUrl;a.download=name;a.click();}

const catalogPath="/mobile/desen";
const catalogImageGate=createDesignImageGate(designDeviceKind(navigator)==="MOBILE"?2:4);
const designTabs=[["home","Ana ekran","M3 10 12 3l9 7v11h-6v-7H9v7H3z"],["models","Modeller","M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z"],["qr","QR okut","M3 8V3h5 M16 3h5v5 M21 16v5h-5 M8 21H3v-5 M5 12h14"],["account","Hesabım","M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M4 21a8 8 0 0 1 16 0"]];
function DesignIcon({path}){return <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path}/></svg>;}
function DesignQr(){
  const [value,setValue]=useState(""),[error,setError]=useState(""),[scanning,setScanning]=useState(false);
  const video=useRef(null),scan=useRef(null);
  const canScan="BarcodeDetector" in window&&Boolean(navigator.mediaDevices?.getUserMedia);
  const stop=useCallback(()=>{const active=scan.current;scan.current=null;if(active){clearTimeout(active.timer);active.stream?.getTracks().forEach(t=>t.stop());}if(video.current)video.current.srcObject=null;},[]);
  useEffect(()=>()=>stop(),[stop]);
  function open(value){const path=designQrPath(value);if(!path){setError("Geçerli KYERP model QR bağlantısı gerekli.");return false;}stop();window.location.assign(path);return true;}
  async function start(){
    if(scan.current)return;
    setError("");
    if(!("BarcodeDetector" in window)||!navigator.mediaDevices?.getUserMedia){setError("Bu tarayıcıda uygulama içi QR tarama desteklenmiyor. Telefon kamerasını kullanın veya bağlantıyı yapıştırın.");return;}
    const active={stream:null,timer:null};scan.current=active;setScanning(true);
    try{
      const detector=new window.BarcodeDetector({formats:["qr_code"]});
      const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
      if(scan.current!==active){stream.getTracks().forEach(t=>t.stop());return;}
      active.stream=stream;video.current.srcObject=stream;await video.current.play();
      async function tick(){
        if(scan.current!==active)return;
        try{const codes=await detector.detect(video.current);if(scan.current!==active)return;if(codes.length){if(open(codes[0].rawValue))return;stop();setScanning(false);return;}}
        catch{if(scan.current===active){stop();setScanning(false);setError("QR tarama tamamlanamadı. Telefon kamerasını kullanın.");}return;}
        if(scan.current===active)active.timer=setTimeout(tick,250);
      }
      void tick();
    }catch{if(scan.current===active){stop();setScanning(false);setError("Kamera açılamadı. İzinleri kontrol edin veya bağlantıyı yapıştırın.");}}
  }
  return <section className="kd-card kd-qr"><h1>QR okut</h1><p className="kd-sub">Model 360 üzerindeki KYERP QR kodunu okutun. Telefonunuzun kendi kamerasını da kullanabilir veya resmi model bağlantısını aşağıya yapıştırabilirsiniz.</p><video ref={video} hidden={!scanning} muted playsInline/>{canScan?<button type="button" onClick={scanning?()=>{stop();setScanning(false);}:start}>{scanning?"Kamerayı kapat":"Kamerayı aç"}</button>:<p className="kd-notice">Bu cihazda uygulama içi QR tarama desteklenmiyor. Telefonun kendi Kamera uygulamasından QR kodunu okutun ve KYERP bağlantısını açın.</p>}<form onSubmit={e=>{e.preventDefault();open(value);}}><label className="kd-search-label">Model QR bağlantısı<input type="url" required value={value} onChange={e=>{setValue(e.target.value);setError("");}} placeholder="https://kyerp.net/mobile/desen/…"/></label><button type="submit">Modeli aç</button></form>{error?<p role="alert" className="kd-notice">{error}</p>:null}</section>;
}
function catalogDate(value){const d=new Date(value);return value&&Number.isFinite(d.getTime())?new Intl.DateTimeFormat("tr-TR",{dateStyle:"short",timeStyle:"short",timeZone:"Europe/Istanbul"}).format(d):"Bilinmiyor";}
function CatalogImage({item,device}){
  const target=useRef(null);
  const [url,setUrl]=useState(""),[failed,setFailed]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();let objectUrl="",started=false,observer;
    setUrl("");setFailed(false);
    if(item.thumbnail){setUrl(item.thumbnail);return ()=>controller.abort();}
    const load=async()=>{
      if(started||controller.signal.aborted)return;started=true;observer?.disconnect();
      try{
        const blob=await catalogImageGate(()=>personnelRequest(prefix(item.modelId)+"/thumbnail/"+encodeURIComponent(item.imageId),{device,responseType:"blob",signal:controller.signal}),controller.signal);
        if(controller.signal.aborted)return;
        if(!blob.size||!blob.type.startsWith("image/"))throw Error("Görsel doğrulanamadı.");
        objectUrl=URL.createObjectURL(blob);setUrl(objectUrl);
      }catch{if(!controller.signal.aborted)setFailed(true);}
    };
    if(typeof IntersectionObserver==="function"){
      observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))void load();});
      if(target.current)observer.observe(target.current);
    }else void load();
    return()=>{controller.abort();observer?.disconnect();if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[item.modelId,item.imageId,item.imageModifiedAt,item.thumbnail,device]);
  return <span ref={target} className="kd-catalog-image">{url?<img src={url} alt={item.modelName+" model görseli"}/>:<span>{failed?"Küçük görsel hazırlanıyor":"Görsel yükleniyor…"}</span>}</span>;
}
async function searchPhotoJpeg(file){
  if(!file?.type?.startsWith("image/")||file.size>30*1024*1024)throw Error("30 MB altında bir görsel seçin.");
  const url=URL.createObjectURL(file);
  try{
    const image=new Image();
    await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(Error("Fotoğraf açılamadı."));image.src=url;});
    if(!image.naturalWidth||!image.naturalHeight)throw Error("Fotoğraf boş.");
    const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
    if(!ctx)throw Error("Fotoğraf hazırlanamadı.");
    for(const side of [720,560,440,320]){
      const ratio=Math.min(1,side/Math.max(image.naturalWidth,image.naturalHeight));
      canvas.width=Math.max(1,Math.round(image.naturalWidth*ratio));canvas.height=Math.max(1,Math.round(image.naturalHeight*ratio));
      ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
      for(const quality of [.86,.72,.58]){
        const base64=canvas.toDataURL("image/jpeg",quality).split(",")[1]||"";
        if(base64&&base64.length<=88000)return base64;
      }
    }
    throw Error("Fotoğraf arama boyutuna indirilemedi.");
  }finally{URL.revokeObjectURL(url);}
}
function DesignCatalog({device,tab}){
  const initial=new URLSearchParams(window.location.search);
  const [q,setQ]=useState(()=>initial.get("q")||""),[companyId,setCompanyId]=useState(()=>initial.get("firma")||"");
  const [sort,setSort]=useState(()=>["model_recent","recent","name","name_desc","file_old","model_new","model_old"].includes(initial.get("sirala"))?initial.get("sirala"):"model_recent");
  const [filter,setFilter]=useState(()=>["placement","outgoing"].includes(initial.get("filtre"))?initial.get("filtre"):"");
  const [page,setPage]=useState(0),[data,setData]=useState(null),[companies,setCompanies]=useState([]),[view,setView]=useState("card");
  const [loading,setLoading]=useState(true),[error,setError]=useState(""),[retry,setRetry]=useState(0);
  const firmsLoaded=useRef(false);
  const [modelIndex,setModelIndex]=useState([]),[searchFocus,setSearchFocus]=useState(false);
  useEffect(()=>{const controller=new AbortController();personnelRequest("employee-portal/design-viewer/catalog",{method:"POST",body:{indexOnly:true},device,signal:controller.signal}).then(r=>{if(!controller.signal.aborted&&Array.isArray(r?.index))setModelIndex(r.index);}).catch(()=>{});return()=>controller.abort();},[device]);
  const fold=v=>String(v||"").toLocaleLowerCase("tr-TR").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/ı/g,"i");
  const term=fold(q.trim()),suggestions=term?modelIndex.filter(m=>(!companyId||m.companyId===companyId)&&(fold(m.modelName).includes(term)||fold(m.modelCode).includes(term))).sort((a,b)=>Number(!fold(a.modelName).startsWith(term))-Number(!fold(b.modelName).startsWith(term))||String(a.modelName).localeCompare(String(b.modelName),"tr")).slice(0,8):[];
  const [photoTerms,setPhotoTerms]=useState([]),[photoBusy,setPhotoBusy]=useState(false),[photoError,setPhotoError]=useState("");
  const photoRequest=useRef(null),camera=useRef(null),gallery=useRef(null);
  useEffect(()=>()=>photoRequest.current?.abort(),[device]);
  async function choosePhoto(event){
    const file=event.target.files?.[0];event.target.value="";if(!file)return;
    photoRequest.current?.abort();const controller=new AbortController();photoRequest.current=controller;
    setPhotoBusy(true);setPhotoError("");
    try{
      const jpegBase64=await searchPhotoJpeg(file);if(controller.signal.aborted)return;
      const result=await personnelRequest("employee-portal/design-viewer/photo-query",{method:"POST",body:{jpegBase64},device,signal:controller.signal});
      if(controller.signal.aborted)return;
      if(!Array.isArray(result?.terms)||!result.terms.length)throw Error("Fotoğraftan aranabilir özellik çıkarılamadı.");
      setPhotoTerms(result.terms);setQ("");setPage(0);
    }catch(e){if(!controller.signal.aborted)setPhotoError(e?.message||"Fotoğraf analizi tamamlanamadı.");}
    finally{if(!controller.signal.aborted)setPhotoBusy(false);}
  }
  function clearPhoto(){photoRequest.current?.abort();setPhotoTerms([]);setPhotoBusy(false);setPhotoError("");setPage(0);}
  useEffect(()=>{
    const controller=new AbortController();setLoading(true);setError("");
    const params=new URLSearchParams();if(tab==="models")params.set("view","models");if(q.trim())params.set("q",q.trim());if(companyId)params.set("firma",companyId);if(sort!=="model_recent")params.set("sirala",sort);if(filter)params.set("filtre",filter);
    window.history.replaceState(window.history.state,"",catalogPath+(params.size?"?"+params.toString():""));
    const timer=setTimeout(async()=>{
      try{
        const next=await personnelRequest("employee-portal/design-viewer/catalog",{method:"POST",body:{q,companyId,sort,filter,page,photoTerms,includeCompanies:!firmsLoaded.current},device,signal:controller.signal});
        if(controller.signal.aborted)return;
        if(!Array.isArray(next?.models)||(!firmsLoaded.current&&!Array.isArray(next?.companies)))throw Error("Liste doğrulanamadı.");
        setData(next);if(Array.isArray(next.companies)){setCompanies(next.companies);firmsLoaded.current=true;}
      }catch(e){if(!controller.signal.aborted){setError(e?.message||"Liste alınamadı.");}}
      finally{if(!controller.signal.aborted)setLoading(false);}
    },300);
    return()=>{clearTimeout(timer);controller.abort();};
  },[q,companyId,sort,filter,page,device,retry,photoTerms,tab]);
  return <section className="kd-catalog">
    <label className="kd-search-label">Model adı, kod, Pantone veya desen özelliği<input type="search" value={q} maxLength={160} placeholder="Model veya Pantone ara" onFocus={()=>setSearchFocus(true)} onBlur={()=>setTimeout(()=>setSearchFocus(false),150)} onChange={e=>{setQ(e.target.value);setPage(0);setSearchFocus(true);}}/></label>
    {searchFocus&&suggestions.length>0?<div className="kd-suggestions" aria-label="Model önerileri">{suggestions.map(m=><a key={m.modelId} href={catalogPath+"/"+encodeURIComponent(m.modelId)}><strong>{m.modelName}</strong><small>{m.companyName}</small></a>)}</div>:null}
    <div className="kd-search-actions">
      <a className="kd-primary" href={catalogPath+"?view=qr"}><DesignIcon path={designTabs[2][2]}/>QR okut</a><button type="button" disabled={photoBusy} onClick={()=>camera.current?.click()}>Fotoğrafla ara</button>
      <button type="button" disabled={photoBusy} onClick={()=>gallery.current?.click()}>Galeriden seç</button>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={choosePhoto}/>
      <input ref={gallery} type="file" accept="image/*" hidden onChange={choosePhoto}/>
    </div>
    {photoBusy?<p role="status">Fotoğrafın desen özellikleri analiz ediliyor…</p>:null}
    {photoError?<p role="alert" className="kd-notice">{photoError}</p>:null}
    {photoTerms.length>0?<div className="kd-card"><strong>Fotoğrafa benzer adaylar</strong><p className="kd-sub">AI tarafından okunan ortak özelliklere göre sıralanır; kesin eşleşme değildir.</p><button type="button" onClick={clearPhoto}>Fotoğraf aramasını temizle</button></div>:null}
    <div className="kd-section-heading"><h1>Modeller</h1><div className="kd-view-options"><button type="button" aria-pressed={view==="card"} onClick={()=>setView("card")}>Kart</button><button type="button" aria-pressed={view==="list"} onClick={()=>setView("list")}>Liste</button></div></div>
    <label className="kd-search-label">Müşteri firma<select value={companyId} onChange={e=>{setCompanyId(e.target.value);setPage(0);}}><option value="">Tüm firmalar</option>{companyId&&!companies.some(x=>x.id===companyId)?<option value={companyId}>Seçili firma</option>:null}{companies.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
    <div className="kd-filter-grid"><label className="kd-search-label">Filtre<select value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}><option value="">Tüm modeller</option><option value="placement">Yerleşimi olanlar</option><option value="outgoing">Giden kalıbı olanlar</option></select></label><label className="kd-search-label">Sırala<select value={sort} onChange={e=>{setSort(e.target.value);setPage(0);}}><option value="model_recent">Son güncellenen modeller</option><option value="recent">Son eklenen dosyalar</option><option value="file_old">İlk eklenen dosyalar</option><option value="model_new">Yeni görsel tarihi</option><option value="model_old">Eski görsel tarihi</option><option value="name">Model A–Z</option><option value="name_desc">Model Z–A</option></select></label></div>
    {loading?<p role="status">Modeller aranıyor…</p>:null}
    {error?<div role="alert" className="kd-notice">{error}<button type="button" onClick={()=>setRetry(x=>x+1)}>Tekrar dene</button></div>:null}
    {!loading&&data?.models.length===0?<p>Aramaya uygun model bulunamadı.</p>:null}
    <div className={"kd-catalog-results kd-view-"+view}>{data?.models.map(item=><a className="kd-catalog-card" key={item.modelId} href={catalogPath+"/"+encodeURIComponent(item.modelId)}>
      {item.imageId?<CatalogImage item={item} device={device}/>:<span className="kd-catalog-image"><span>Model görseli yok</span></span>}
      <span className="kd-catalog-info"><strong>{item.modelName}</strong><span>{item.companyName}</span>{item.modelCode?<span>{item.modelCode}</span>:null}<span className="kd-catalog-dates">{item.imageId?<><small>Görsel oluşturulma: {catalogDate(item.imageCreatedAt)}</small><small>Görsel güncelleme: {catalogDate(item.imageModifiedAt)}</small></>:null}<small>Drive dosya güncellemesi: {catalogDate(item.fileModifiedAt||item.imageModifiedAt)}</small>{!item.imageCreatedAt&&item.imageIndexedAt?<small>İlk indeks: {catalogDate(item.imageIndexedAt)}</small>:null}</span><small className="kd-model-counts">Yerleşim: {Number.isInteger(item.placementCount)?item.placementCount:"—"} · Kalıp: {Number.isInteger(item.outgoingCount)?item.outgoingCount:"—"}</small><b>Modeli aç ›</b></span>
    </a>)}</div>
    {data&&(page>0||data.hasMore)?<div className="kd-catalog-sort"><button disabled={page===0} onClick={()=>setPage(p=>Math.max(0,p-1))}>Önceki</button><span>Sayfa {page+1}</span><button disabled={!data.hasMore} onClick={()=>setPage(p=>p+1)}>Sonraki</button></div>:null}
  </section>;
}

export default function DesignViewer({modelId}){
  const [session,setSession]=useState(()=>getStaffSession());
  const requestedTab=new URLSearchParams(window.location.search).get("view");
  const tab=["models","qr","account"].includes(requestedTab)?requestedTab:"home";
  const [account,setAccount]=useState(null),[device,setDevice]=useState(null),[model,setModel]=useState(null);
  const [loading,setLoading]=useState(false),[message,setMessage]=useState(""),[opened,setOpened]=useState(null),[zoom,setZoom]=useState(100);
  const [busyFile,setBusyFile]=useState("");
  const [deviceLabel,setDeviceLabel]=useState("");
  const [accessBlocked,setAccessBlocked]=useState(true);
  const [detailTab,setDetailTab]=useState("general");
  const [cover,setCover]=useState(null);
  const coverUrl=useRef(null);
  const urls=useRef(new Set()),request=useRef(null),fileRequest=useRef(null);
  const clearOpened=useCallback(()=>{
    fileRequest.current?.abort();fileRequest.current=null;
    for(const url of urls.current)URL.revokeObjectURL(url);
    urls.current.clear();setOpened(null);setZoom(100);setBusyFile("");
  },[]);
  const reload=useCallback(async()=>{
    request.current?.abort();const controller=new AbortController();request.current=controller;
    setAccessBlocked(true);clearOpened();setAccount(null);setDevice(null);if(coverUrl.current)URL.revokeObjectURL(coverUrl.current);coverUrl.current=null;setCover(null);setLoading(true);setMessage("");setModel(null);
    try{
      const current=await personnelRequest("employee-portal/account",{signal:controller.signal});
      const local=await trustedPersonnelDevice(current);
      if(controller.signal.aborted)return;
      setAccount(current);setDevice(local);setAccessBlocked(false);
      const approved=designDeviceApproved(current,local);
      if(!approved||!modelId)return;
      const result=await personnelRequest(prefix(modelId),{device:local,signal:controller.signal});
      if(controller.signal.aborted)return;
      if(result?.modelId!==modelId||!Array.isArray(result.files))throw Error("Model kimliği doğrulanamadı.");
      setModel(result);
      const image=result.files.find(file=>file.group==="IMAGE"&&isImage(file));
      setLoading(false);
      if(image){try{
        const blob=await personnelRequest(prefix(modelId)+"/thumbnail/"+encodeURIComponent(image.id),{device:local,responseType:"blob",signal:controller.signal});
        if(controller.signal.aborted)return;
        if(!blob.size)throw Error("Model görseli boş.");
        const url=URL.createObjectURL(blob);coverUrl.current=url;setCover({file:image,url});
      }catch{/* Detail list must not wait for a cover. */}}
    }catch(error){if(!controller.signal.aborted){if(error?.status===401||error?.code==="PERSONNEL_ACCOUNT_REQUIRED"){clearStaffSession();setSession(null);}else setMessage(error?.message||"Model bilgisi alınamadı.");}}
    finally{if(!controller.signal.aborted)setLoading(false);}
  },[modelId,clearOpened]);
  useEffect(()=>{
    document.title="KY DESEN";
    if(session)void reload();
    const openedUrls=urls.current;
    return()=>{request.current?.abort();fileRequest.current?.abort();for(const url of openedUrls)URL.revokeObjectURL(url);openedUrls.clear();if(coverUrl.current)URL.revokeObjectURL(coverUrl.current);coverUrl.current=null;};
  },[session,reload]);
  async function register(){
    if(!account||loading||!designRoleAllowed(account.occupation))return;
    if(account.sharedDesen&&deviceLabel.trim().length<3){setMessage("Adınızı ve telefon adınızı yazın.");return;}
    setLoading(true);setMessage("");
    try{
      const kind=designDeviceKind(navigator);
      await registerPersonnelDevice(account,kind,deviceLabel.trim()||(kind==="MOBILE"?(/iPhone|iPad/i.test(navigator.userAgent)?"Apple telefonu/tableti":"Android telefonu"):"Desen bilgisayarı"));
      await reload();
    }catch(error){setMessage(error?.message||"Cihaz kaydedilemedi.");setLoading(false);}
  }
  async function openFile(file){
    clearOpened();const controller=new AbortController();fileRequest.current=controller;
    setBusyFile(file.id);setMessage("");
    try{
      const blob=await personnelRequest(prefix(modelId)+"/files/"+encodeURIComponent(file.id),{device,responseType:"blob",signal:controller.signal});
      if(controller.signal.aborted)return;
      if(!blob.size)throw Error("Dosya boş.");
      const expected=({PDF:"application/pdf",PNG:"image/png",JPG:"image/jpeg",JPEG:"image/jpeg",WEBP:"image/webp"})[servedExtension(file)];
      if(!expected||blob.type!==expected)throw Error("Dosya biçimi doğrulanamadı.");
      const url=URL.createObjectURL(blob);urls.current.add(url);
      setOpened({file,url});setZoom(100);
    }catch(error){if(!controller.signal.aborted){if([401,403].includes(error?.status)){setAccessBlocked(true);await reload();}else setMessage(error?.message||"Dosya açılamadı.");}}
    finally{if(!controller.signal.aborted)setBusyFile("");}
  }
  const deviceStatus=account?.devices?.find(d=>d.id===device?.deviceId)?.status;
  const authorized=designDeviceApproved(account,device);
  const approved=authorized&&!accessBlocked;
  // Account and device decisions remain independent; polling only reads the
  // existing server decision. Never manufacture a local approval.
  const waiting=Boolean(account&&(!account.accountApproved||deviceStatus==="PENDING"));
  useEffect(()=>{
    if(!session||!account||loading||(!waiting&&!authorized))return;
    const controller=new AbortController();
    let timer,checking=false;
    const schedule=()=>{if(!controller.signal.aborted)timer=setTimeout(check,authorized?60000:10000);};
    async function check(){
      if(controller.signal.aborted||checking)return;
      clearTimeout(timer);
      if(document.visibilityState==="hidden"){schedule();return;}
      checking=true;
      try{
        const fresh=await personnelRequest("employee-portal/account",{signal:controller.signal});
        if(controller.signal.aborted)return;
        const local=await trustedPersonnelDevice(fresh);
        if(controller.signal.aborted)return;
        if(fresh.userId!==account.userId||fresh.companySlug!==account.companySlug||local?.deviceId!==device?.deviceId||designDeviceApproved(fresh,local)!==authorized){
          await reload();return;
        }
        setAccessBlocked(false);
        setMessage(previous=>previous==="Bağlantı veya cihaz yetkisi doğrulanamadı. Tekrar kontrol ediliyor."?"":previous);
        const nextStatus=fresh.devices?.find(d=>d.id===local?.deviceId)?.status;
        if(fresh.accountApproved!==account.accountApproved||nextStatus!==deviceStatus||fresh.occupation!==account.occupation||fresh.mobileEnabled!==account.mobileEnabled||fresh.workplaceEnabled!==account.workplaceEnabled||fresh.employeeActive!==account.employeeActive){setAccount(fresh);setDevice(local);}
      }catch(error){
        if(!controller.signal.aborted){if([401,403].includes(error?.status)){setAccessBlocked(true);clearOpened();await reload();return;}if(!authorized)setMessage("Bağlantı geçici olarak kurulamadı. Tekrar deneniyor.");}
      }finally{checking=false;schedule();}
    }
    const focus=()=>{if(document.visibilityState!=="hidden"&&navigator.onLine)void check();};
    document.addEventListener("visibilitychange",focus);window.addEventListener("offline",focus);window.addEventListener("online",focus);schedule();
    return()=>{controller.abort();clearTimeout(timer);document.removeEventListener("visibilitychange",focus);window.removeEventListener("offline",focus);window.removeEventListener("online",focus);};
  },[session,account,device?.deviceId,deviceStatus,waiting,authorized,loading,reload,clearOpened]);
  if(!session)return <MobileLogin personnelOnly designMode onLogin={()=>setSession(getStaffSession())}/>;
  const kind=designDeviceKind(navigator);
  const eligible=designRoleAllowed(account?.occupation)&&(kind==="MOBILE"?account?.mobileEnabled:account?.workplaceEnabled);
  const showCatalog=!modelId&&approved&&!loading&&["home","models"].includes(tab);
  const logout=()=>{request.current?.abort();clearOpened();if(coverUrl.current)URL.revokeObjectURL(coverUrl.current);coverUrl.current=null;clearStaffSession();setCover(null);setModel(null);setAccount(null);setDevice(null);setSession(null);};
  return <main className="ky-design-viewer">
    <header className="kd-brand"><span className="kd-monogram" aria-hidden="true">KY</span><div><strong>KY DESEN</strong><small>Personel çalışma merkezi</small></div>{modelId?<a href={catalogPath+"?view=models"}>Modeller</a>:<a aria-label="Hesabım" href={catalogPath+"?view=account"}><DesignIcon path={designTabs[3][2]}/></a>}</header>
    {approved&&!modelId&&tab==="qr"?<DesignQr/>:null}
    {account&&!modelId&&tab==="account"&&!loading?<section className="kd-card"><h1>Hesabım</h1><p>Firma: {account.companyName||account.companySlug}</p><p>Görev: {account.occupation||"Belirtilmemiş"}</p><p>Hesap: {account.accountApproved?"Onaylı":"Onay bekliyor"}</p><p>Telefon adı: {account.devices?.find(d=>d.id===device?.deviceId)?.label||device?.label||"Tanımlanmadı"}</p><p>Cihaz: {deviceStatus==="APPROVED"?"Onaylı":deviceStatus==="PENDING"?"Onay bekliyor":"Onaylı değil"}</p><button type="button" onClick={reload}>Durumu yenile</button><button type="button" onClick={logout}>Çıkış yap</button></section>:null}
    {message?<div className="kd-notice" role="alert">{message}<button type="button" onClick={reload} disabled={loading}>Tekrar dene</button></div>:null}
    {loading||authorized&&accessBlocked?<p role="status">{authorized&&accessBlocked?"Cihaz erişimi yeniden doğrulanıyor…":modelId?"Model yükleniyor…":"Cihaz doğrulanıyor…"}</p>:null}
    {showCatalog?<DesignCatalog device={device} tab={tab}/>:null}
    {!model&&!authorized&&account&&!loading?<section className="kd-card">
      {!account.accountApproved?<p>Personel hesabınız firma yöneticisinin onayını bekliyor. Durum otomatik kontrol edilir.</p>:null}
      {deviceStatus==="PENDING"?<p>Telefonunuz firma yetkilisinin onayını bekliyor. Onaylandığında ekran otomatik açılır.</p>:null}{deviceStatus==="DENIED"?<p>Cihaz talebi reddedildi. Firma yetkilisine danışın.</p>:null}{deviceStatus==="REVOKED"?<p>Bu cihazın onayı kaldırıldı.</p>:null}
      <button type="button" onClick={reload} disabled={loading}>Durumu yenile</button>
      {account.employeeActive===false?<p>Aktif personel kaydı gerekli. Firma yöneticinize başvurun.</p>:null}
      {!eligible?<p>Bu görev veya cihaz türü için DESEN erişimi açık değil.</p>:null}
      {eligible&&account.employeeActive!==false&&account.accountApproved&&(!device||!deviceStatus||["REVOKED","DENIED"].includes(deviceStatus))?<><label className="kd-search-label">Adınız ve cihaz adınız<input maxLength={100} value={deviceLabel} onChange={e=>setDeviceLabel(e.target.value)} placeholder="Örn. Ad Soyad - Samsung"/></label><button type="button" onClick={register}>Cihaz onayı iste</button></>:null}
    </section>:null}
    {!authorized&&!loading?<button type="button" className="kd-secondary" onClick={logout}>Yeniden giriş yap</button>:null}
    {model&&approved?<><h1>{model.modelName}</h1><p className="kd-sub">{[model.companyName,model.modelCode].filter(Boolean).join(" · ")}</p>
      {!model.files.length?<p className="kd-notice">Model ERP'de kayıtlı. Görsel ve dosyalar güncel kaynak doğrulamasından sonra burada görünür.</p>:null}
      {cover?<button className="kd-cover" type="button" onClick={()=>openFile(cover.file)}><img src={cover.url} alt={model.modelName+" model kartı"}/><span>Görseli büyüt</span></button>:null}
      <div className="kd-detail-tabs" aria-label="Model dosyaları">{detailTabs.map(([id,label])=><button type="button" key={id} aria-pressed={detailTab===id} onClick={()=>setDetailTab(id)}>{label}{id!=="general"?" ("+model.files.filter(f=>fileGroup(f)===(id==="placement"?"PLACEMENT":"OUTGOING")).length+")":""}</button>)}</div>
      {detailGroups[detailTab].map(group=><section className="kd-card" key={group}>
        <h2>{labels[group]}</h2>
        {model.files.filter(f=>fileGroup(f)===group).map(file=><button className="kd-file" type="button" key={file.id} disabled={!!busyFile||!fileReady(file)} onClick={()=>openFile(file)}>
          <span>{group==="IMAGE"?"▧":file.extension==="PDF"?"PDF":file.extension}</span><span>{file.name}{file.variants?.length?file.variants.map((v,i)=><small key={i}>{[areaNames[v.printArea]||v.printArea,v.boy||"Boy belirtilmemiş",v.revision?"Sürüm: "+v.revision:""].filter(Boolean).join(" · ")}</small>):group==="OUTGOING"||group==="PLACEMENT"?<small>Boy / bölge doğrulanmadı</small>:null}<small>{busyFile===file.id?"Açılıyor…":isPsd(file)?fileReady(file)?"Tam tuval PNG · Görüntüle / indir":"Hazır PNG henüz bağlı değil":fileReady(file)?"Görüntüle / indir":"Güvenli önizleme gerekli"}</small>{file.modifiedAt?<small>Dosya güncelleme: {catalogDate(file.modifiedAt)}</small>:null}</span><b>›</b>
        </button>)}
        {!model.files.some(f=>fileGroup(f)===group)?<p className="kd-sub">Onaylı dosya henüz yok.</p>:null}
      </section>)}</>:null}
    {approved?<nav className="kd-bottom" aria-label="KY DESEN ana menü">{designTabs.map(([id,label,icon])=><a key={id} href={catalogPath+(id==="home"?"":"?view="+id)} aria-current={!modelId&&tab===id?"page":undefined}><DesignIcon path={icon}/><span>{label}</span></a>)}</nav>:null}
    {opened&&approved?<div className="kd-overlay" role="dialog" aria-modal="true" aria-label={opened.file.name} onKeyDown={e=>{if(e.key==="Escape")clearOpened();}}>
      <section className="kd-dialog">
        <div className="kd-toolbar"><strong>{opened.file.name}</strong><button type="button" onClick={clearOpened} autoFocus>Kapat</button></div>
        <div className="kd-toolbar">
          {isImage(opened.file)?<><button type="button" aria-label="Küçült" disabled={zoom<=100} onClick={()=>setZoom(v=>Math.max(100,v-50))}>−</button><span className="kd-zoom-value" aria-live="polite">{zoom}%</span><button type="button" aria-label="Büyüt" disabled={zoom>=500} onClick={()=>setZoom(v=>Math.min(500,v+50))}>+</button><button type="button" onClick={()=>setZoom(100)}>Sığdır</button></>:null}
          {opened.file.extension==="PDF"?<a href={opened.url} target="_blank" rel="noreferrer">PDF aç</a>:null}
          <button onClick={()=>download(opened.url,opened.file.displayFileName||opened.file.name)}>İndir</button>
        </div>
        {isImage(opened.file)?<div className="kd-image-scroll"><img src={opened.url} alt={opened.file.name} style={{width:zoom+"%",maxWidth:"none"}}/></div>:
          opened.file.extension==="PDF"?<div className="kd-pdf"><p>PDF dosyanız hazır. Tam ekran açabilir veya indirebilirsiniz.</p><a href={opened.url} target="_blank" rel="noreferrer">PDF'yi görüntüle</a></div>:<p>Görüntülenebilir dosya bulunamadı.</p>}
      </section>
    </div>:null}
  </main>;
}
