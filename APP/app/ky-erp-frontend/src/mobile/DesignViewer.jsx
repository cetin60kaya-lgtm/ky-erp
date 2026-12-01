import {useCallback,useEffect,useRef,useState} from "react";
import {personnelRequest,trustedPersonnelDevice,registerPersonnelDevice} from "../services/employeePortalApi";
import {getStaffSession,clearStaffSession} from "./personnelSession";
import MobileLogin from "./MobileLogin";
import "./design-viewer.css";

const labels={IMAGE:"Model görseli",PLACEMENT:"Yerleşim dosyaları",DESIGN:"Desen ve orijinal dosyalar"};
const groups=["IMAGE","PLACEMENT","DESIGN"];
const prefix=id=>"employee-portal/design-viewer/"+encodeURIComponent(id);
const isImage=file=>["JPG","JPEG","PNG","WEBP"].includes(file.extension);
function download(blobUrl,name){const a=document.createElement("a");a.href=blobUrl;a.download=name;a.click();}
export default function DesignViewer({modelId}){
  const [session,setSession]=useState(()=>getStaffSession());
  const [account,setAccount]=useState(null),[device,setDevice]=useState(null),[model,setModel]=useState(null);
  const [loading,setLoading]=useState(false),[message,setMessage]=useState(""),[opened,setOpened]=useState(null),[zoom,setZoom]=useState(100);
  const [busyFile,setBusyFile]=useState("");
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
    clearOpened();if(coverUrl.current)URL.revokeObjectURL(coverUrl.current);coverUrl.current=null;setCover(null);setLoading(true);setMessage("");setModel(null);
    try{
      const current=await personnelRequest("employee-portal/account",{signal:controller.signal});
      const local=await trustedPersonnelDevice(current);
      if(controller.signal.aborted)return;
      setAccount(current);setDevice(local);
      const approved=current.accountApproved&&local&&current.devices.some(d=>d.id===local.deviceId&&d.status==="APPROVED");
      if(!approved)return;
      const result=await personnelRequest(prefix(modelId),{device:local,signal:controller.signal});
      if(controller.signal.aborted)return;
      if(result?.modelId!==modelId||!Array.isArray(result.files))throw Error("Model kimliği doğrulanamadı.");
      setModel(result);
      const image=result.files.find(file=>file.group==="IMAGE"&&isImage(file));
      if(image){
        const blob=await personnelRequest(prefix(modelId)+"/files/"+encodeURIComponent(image.id),{device:local,responseType:"blob",signal:controller.signal});
        if(controller.signal.aborted)return;
        if(!blob.size)throw Error("Model görseli boş.");
        const url=URL.createObjectURL(blob);coverUrl.current=url;setCover({file:image,url});
      }
    }catch(error){if(!controller.signal.aborted)setMessage(error?.message||"Model bilgisi alınamadı.");}
    finally{if(!controller.signal.aborted)setLoading(false);}
  },[modelId,clearOpened]);
  useEffect(()=>{
    document.title="KY DESEN";
    if(session)void reload();
    return()=>{request.current?.abort();fileRequest.current?.abort();for(const url of urls.current)URL.revokeObjectURL(url);urls.current.clear();if(coverUrl.current)URL.revokeObjectURL(coverUrl.current);coverUrl.current=null;};
  },[session,reload]);
  async function register(){
    if(!account||loading)return;
    setLoading(true);setMessage("");
    try{
      const kind=/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)?"MOBILE":"WORKPLACE";
      await registerPersonnelDevice(account,kind,kind==="MOBILE"?"Desen telefonu":"Desen bilgisayarı");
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
      const url=URL.createObjectURL(blob);urls.current.add(url);
      setOpened({file,url});setZoom(100);
    }catch(error){if(!controller.signal.aborted)setMessage(error?.message||"Dosya açılamadı.");}
    finally{if(!controller.signal.aborted)setBusyFile("");}
  }
  if(!session)return <MobileLogin personnelOnly onLogin={()=>setSession(getStaffSession())}/>;
  const deviceStatus=account?.devices?.find(d=>d.id===device?.deviceId)?.status;
  return <main className="ky-design-viewer">
    <header><strong>KY DESEN</strong><button type="button" onClick={reload} disabled={loading}>Yenile</button></header>
    {message?<p className="kd-notice" role="alert">{message}</p>:null}
    {loading?<p role="status">Model yükleniyor…</p>:null}
    {!model&&account&&!loading?<section className="kd-card">
      {!account.accountApproved?<p>Personel hesabınız onay bekliyor.</p>:null}
      {deviceStatus==="PENDING"?<p>Telefonunuz onay bekliyor. Onaydan sonra Yenile'ye dokunun.</p>:null}
      {(!device||!deviceStatus||["REVOKED","DENIED"].includes(deviceStatus))?<button type="button" onClick={register}>Bu cihazı tanımla</button>:null}
    </section>:null}
    {!model&&!loading?<button type="button" className="kd-secondary" onClick={()=>{clearOpened();clearStaffSession();setAccount(null);setDevice(null);setSession(null);}}>Yeniden giriş yap</button>:null}
    {model?<><h1>{model.modelName}</h1><p className="kd-sub">{[model.companyName,model.modelCode].filter(Boolean).join(" · ")}</p>
      {cover?<button className="kd-cover" type="button" onClick={()=>{clearOpened();setOpened(cover);setZoom(100);}}><img src={cover.url} alt={model.modelName+" model kartı"}/><span>Görseli büyüt</span></button>:null}
      {groups.map(group=><section className="kd-card" key={group}>
        <h2>{labels[group]}</h2>
        {model.files.filter(f=>f.group===group).map(file=><button className="kd-file" type="button" key={file.id} disabled={!!busyFile} onClick={()=>openFile(file)}>
          <span>{group==="IMAGE"?"▧":file.extension==="PDF"?"PDF":file.extension}</span><span>{file.name}<small>{busyFile===file.id?"Açılıyor…":file.previewable?"Görüntüle / indir":"Dosyayı al"}</small></span><b>›</b>
        </button>)}
        {!model.files.some(f=>f.group===group)?<p className="kd-sub">Onaylı dosya henüz yok.</p>:null}
      </section>)}</>:null}
    {opened?<div className="kd-overlay" role="dialog" aria-modal="true" aria-label={opened.file.name} onKeyDown={e=>{if(e.key==="Escape")clearOpened();}}>
      <section className="kd-dialog">
        <div className="kd-toolbar"><strong>{opened.file.name}</strong><button type="button" onClick={clearOpened} autoFocus>Kapat</button></div>
        <div className="kd-toolbar">
          {isImage(opened.file)?<><button onClick={()=>setZoom(v=>Math.max(100,v-50))}>−</button><button onClick={()=>setZoom(v=>Math.min(500,v+50))}>+</button><button onClick={()=>setZoom(100)}>Sığdır</button></>:null}
          {opened.file.extension==="PDF"?<a href={opened.url} target="_blank" rel="noreferrer">PDF aç</a>:null}
          <button onClick={()=>download(opened.url,opened.file.name)}>İndir</button>
        </div>
        {isImage(opened.file)?<div className="kd-image-scroll"><img src={opened.url} alt={opened.file.name} style={{width:zoom+"%",maxWidth:"none"}}/></div>:
          opened.file.extension==="PDF"?<div className="kd-pdf"><p>PDF dosyanız hazır. Tam ekran açabilir veya indirebilirsiniz.</p><a href={opened.url} target="_blank" rel="noreferrer">PDF'yi görüntüle</a></div>:<p>Orijinal dosya hazır. İndir ile kaydedebilirsiniz.</p>}
      </section>
    </div>:null}
  </main>;
}
