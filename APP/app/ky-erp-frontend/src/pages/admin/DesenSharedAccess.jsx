import {useCallback,useEffect,useId,useRef,useState} from "react";
import {ArrowRight,Smartphone,Monitor,Search,X,Check,Clock,RefreshCw,Link2,KeyRound,Eye,EyeOff,ExternalLink} from "lucide-react";
import {useAuth} from "../../context/AuthContext";
import {managerPersonnelRequest} from "../../services/employeePortalApi";
import {DEVICE_FILTERS,deviceStatus,deviceLabelParts,filteredDevices,deviceCounts} from "./desenDeviceList";
import "../../styles/ky-desen-device-management.css";

const statusLabel=Object.fromEntries(DEVICE_FILTERS);
const stamp=value=>{if(!value)return "—";const dt=new Date(value);return Number.isNaN(dt.valueOf())?"—":dt.toLocaleString("tr-TR",{dateStyle:"short",timeStyle:"short",timeZone:"Europe/Istanbul"});};
export default function DesenSharedAccess({companySlug}){
 const {user}=useAuth();
 const role=String(user?.role||"").toUpperCase().replace(/İ/g,"I");
 const scope=["ADMIN","SUPER_ADMIN"].includes(role)?companySlug||user?.mainCompanySlug:user?.mainCompanySlug;
 const allowed=Boolean(scope&&role&&!["PERSONNEL","DENETIM","AUDIT","AUDITOR"].includes(role));
 const dialog=useRef(null),request=useRef(null),epoch=useRef(0),actionLock=useRef(false);
 const titleId=useId();
 const [open,setOpen]=useState(false),[data,setData]=useState(null),[password,setPassword]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState(null);
 const [showPassword,setShowPassword]=useState(false),[settings,setSettings]=useState(false),[filter,setFilter]=useState("ALL"),[search,setSearch]=useState(""),[loading,setLoading]=useState(false),[confirmDevice,setConfirmDevice]=useState(null);
 const refresh=useCallback(async(signal)=>{
  if(!scope||signal?.aborted)return;
  request.current?.abort();
  const controller=new AbortController();request.current=controller;
  const abort=()=>controller.abort();signal?.addEventListener("abort",abort,{once:true});
  const current=epoch.current;
  try{
   const value=await managerPersonnelRequest("desen-shared",{companySlug:scope,signal:controller.signal});
   if(!controller.signal.aborted&&current===epoch.current){setData(value);setLoading(false);setMessage(previous=>previous?.connection?null:previous);}
  }catch(e){if(!controller.signal.aborted&&current===epoch.current){setData(null);setLoading(false);setMessage({error:true,connection:true,text:e.message||"Firma erişimi doğrulanamadı."});}}
  finally{signal?.removeEventListener("abort",abort);if(request.current===controller)request.current=null;}
 },[scope]);
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();void refresh(controller.signal);
  const id=setInterval(()=>{if(!document.hidden&&!actionLock.current&&!request.current)void refresh(controller.signal);},15000);
  return()=>{controller.abort();request.current?.abort();clearInterval(id);};
 },[open,refresh]);
 const minimum=data?.passwordMinLength||12;
 const devices=Array.isArray(data?.devices)?data.devices:[];
 const counts=deviceCounts(devices),rows=filteredDevices(devices,filter,search);
 function generate(){
  const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const random=crypto.getRandomValues(new Uint8Array(Math.max(minimum,8)));
  setPassword(Array.from(random,n=>alphabet[n%alphabet.length]).join(""));setShowPassword(true);
 }
 function show(){epoch.current++;setData(null);setLoading(true);setMessage(null);setPassword("");setShowPassword(false);setSettings(false);setFilter("ALL");setSearch("");setConfirmDevice(null);setOpen(true);dialog.current?.showModal();}
 function close(){epoch.current++;request.current?.abort();setOpen(false);setPassword("");setShowPassword(false);setData(null);setConfirmDevice(null);}
 async function save(e){
  e.preventDefault();if(!data?.canSetPassword||actionLock.current||Array.from(password).length<minimum)return;
  const current=epoch.current;actionLock.current=true;request.current?.abort();setBusy(true);setMessage(null);
  try{await managerPersonnelRequest("desen-shared",{method:"POST",body:{companySlug:scope,password}});if(current!==epoch.current)return;setMessage({text:"Ortak giriş kaydedildi. Telefonlar ayrı onaylanır."});setPassword("");setShowPassword(false);setSettings(false);await refresh();}
  catch(e){if(current===epoch.current)setMessage({error:true,text:e.message});}finally{actionLock.current=false;setBusy(false);}
 }
 async function decide(id,decision){
  if(actionLock.current||!data)return;
  const current=epoch.current;actionLock.current=true;request.current?.abort();setBusy(true);setMessage(null);setConfirmDevice(null);
  try{const result=await managerPersonnelRequest("desen-shared/devices/"+encodeURIComponent(id)+"/decision",{method:"POST",body:{companySlug:scope,decision}});if(current!==epoch.current)return;
   const expected={APPROVE:"APPROVED",DENY:"DENIED",REVOKE:"REVOKED"}[decision];if(result?.status!==expected)throw Error("Cihaz kararı doğrulanamadı.");
   setMessage({text:decision==="APPROVE"?"Cihaz onaylandı.":decision==="REVOKE"?"Bağlantı kaldırıldı.":"Talep reddedildi."});await refresh();
  }catch(e){if(current===epoch.current){await refresh();setMessage({error:true,text:e.message});}}finally{actionLock.current=false;setBusy(false);}
 }
 if(!allowed)return null;
 return <>
 <button type="button" className="kdd-entry" onClick={show} aria-haspopup="dialog">
  <span className="kdd-icon"><Smartphone size={21}/></span><span className="kdd-entry-text"><strong>KY DESEN</strong><b>Telefon Onayları</b><small>Telefon erişimlerini yönetin</small></span><ArrowRight size={17}/>
 </button>
 <dialog ref={dialog} className="kdd-dialog" aria-labelledby={titleId} onClose={close}>
  <header className="kdd-head"><span className="kdd-icon"><Smartphone size={23}/></span><div><h2 id={titleId}>KY DESEN Telefon Onayları</h2><p>Telefonları görüntüleyin, onaylayın veya bağlantıyı yönetin.</p></div><button className="kdd-icon-button" type="button" aria-label="Kapat" onClick={()=>dialog.current?.close()}><X size={20}/></button></header>
  <div className="kdd-body">
   {message&&<p className={message.error?"kdd-message kdd-error":"kdd-message"} role="status">{message.text}</p>}
   {!data?<div className="kdd-empty"><Smartphone size={30}/><p>{loading?"Firma ve cihazlar yükleniyor…":"Firma bilgisi alınamadı."}</p>{!loading&&<button type="button" className="kdd-button" onClick={()=>{setLoading(true);void refresh();}}>Tekrar dene</button>}</div>:<>
    <div className="kdd-company"><div><strong>{data.companyName}</strong><small>Kullanıcı: <b>desen</b> · {data.configured?(data.active?"Ortak hesap aktif":"Ortak hesap kapalı"):"Ortak hesap tanımlanmadı"}</small></div><div className="kdd-actions">{data.canSetPassword&&<button className="kdd-button" type="button" onClick={()=>{setSettings(v=>!v);setPassword("");setShowPassword(false);}}><KeyRound size={15}/>{data.configured?"Şifre ayarları":"Ortak şifre belirle"}</button>}<a className="kdd-button" href="/mobile/desen" target="_blank" rel="noopener noreferrer"><ExternalLink size={14}/>Uygulamayı aç</a></div></div>
    {data.canSetPassword&&(settings||!data.configured)&&<form className="kdd-password" onSubmit={save}><label>{data.configured?"Yeni ortak şifre":"Ortak şifre"}<input type={showPassword?"text":"password"} autoComplete="new-password" minLength={minimum} required value={password} onChange={e=>setPassword(e.target.value)} placeholder={"En az "+minimum+" karakter"}/></label><button className="kdd-button" type="button" disabled={busy} onClick={generate}>Şifre üret</button><button className="kdd-button" type="button" aria-label={showPassword?"Şifreyi gizle":"Şifreyi göster"} onClick={()=>setShowPassword(v=>!v)}>{showPassword?<EyeOff size={17}/>:<Eye size={17}/>}</button><button className="kdd-button kdd-primary" type="submit" disabled={busy||Array.from(password).length<minimum}>{data.configured?"Kaydet":"Ortak hesabı oluştur"}</button><small>Her telefon ayrı onaylanır. Şifre değiştirmek mevcut oturumları kapatır.</small></form>}
    <div className="kdd-tools"><label className="kdd-search"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Telefon veya personel ara" aria-label="Telefon veya personel ara"/></label><div className="kdd-filters" aria-label="Cihaz durumu">{DEVICE_FILTERS.map(([id,label])=><button key={id} type="button" className={filter===id?"kdd-filter selected":"kdd-filter"} aria-pressed={filter===id} onClick={()=>{setFilter(id);setConfirmDevice(null);}}>{label}<span>{counts[id]}</span></button>)}</div><button type="button" className="kdd-icon-button" aria-label="Listeyi yenile" disabled={busy} onClick={()=>void refresh()}><RefreshCw size={17}/></button></div>
    <div className="kdd-table-wrap"><table className="kdd-table"><thead><tr><th>Personel / Çalışan</th><th>Telefon / Cihaz adı</th><th>Cihaz türü</th><th>Durum</th><th>Son erişim</th><th>İşlemler</th></tr></thead><tbody>
    {rows.map(d=>{const {person,device,kind}=deviceLabelParts(d),status=deviceStatus(d);return <tr key={d.id}><td><div className="kdd-person"><span className="kdd-avatar">{person.split(/\s+/).slice(0,2).map(x=>x[0]).join("").toLocaleUpperCase("tr-TR")}</span><strong>{person}</strong></div></td><td>{device}</td><td><span className="kdd-kind">{kind==="Telefon"?<Smartphone size={15}/>:<Monitor size={15}/>} {kind}</span></td><td><span className={"kdd-status "+status.toLowerCase()}>{status==="APPROVED"?<Check size={14}/>:status==="PENDING"?<Clock size={14}/>:<X size={14}/>} {statusLabel[status]||status}</span></td><td className="kdd-time">{stamp(d.last_seen_at)}</td><td><div className="kdd-actions">{status==="PENDING"?<><button className="kdd-button kdd-primary" type="button" disabled={busy||!data.active} onClick={()=>decide(d.id,"APPROVE")}><Check size={15}/>Onayla</button><button className="kdd-button kdd-danger" type="button" disabled={busy} onClick={()=>setConfirmDevice({id:d.id,label:d.label,decision:"DENY"})}>Reddet</button></>:status==="APPROVED"?<button className="kdd-button" type="button" disabled={busy} onClick={()=>setConfirmDevice({id:d.id,label:d.label,decision:"REVOKE"})}><Link2 size={15}/>Bağlantıyı kaldır</button>:<span className="kdd-time">İşlem kapalı</span>}</div></td></tr>;})}
    {!rows.length&&<tr><td colSpan={6}><div className="kdd-empty"><Smartphone size={28}/><strong>{devices.length?"Aramaya uygun cihaz yok.":"Henüz cihaz kaydı yok."}</strong><small>{devices.length?"Arama veya durum filtresini değiştirin.":"Ortak hesapla ilk girişte cihaz talebi burada görünür."}</small></div></td></tr>}
    </tbody></table></div>
    {confirmDevice&&<section className="kdd-confirm" role="alert"><div><strong>{confirmDevice.label}</strong><p>{confirmDevice.decision==="REVOKE"?"Yalnız bu cihazın bağlantısı kaldırılsın mı?":"Bu cihaz talebi reddedilsin mi?"}</p></div><button className="kdd-button" type="button" onClick={()=>setConfirmDevice(null)}>Vazgeç</button><button className="kdd-button kdd-danger" type="button" disabled={busy} onClick={()=>decide(confirmDevice.id,confirmDevice.decision)}>Onayla</button></section>}
   </>}
  </div>
  <footer className="kdd-footer"><div>{data?<><strong>Toplam: {counts.ALL} cihaz</strong><span>Onaylı: {counts.APPROVED}</span><span>Bekleyen: {counts.PENDING}</span><span>Reddedilen / kaldırılan: {counts.DENIED+counts.REVOKED}</span></>:<span>Firma cihaz yönetimi</span>}</div><button className="kdd-button" type="button" onClick={()=>dialog.current?.close()}>Kapat</button></footer>
 </dialog></>;
}
