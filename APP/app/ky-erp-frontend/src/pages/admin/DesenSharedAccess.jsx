import {useCallback,useEffect,useRef,useState} from "react";
import {useAuth} from "../../context/AuthContext";
import {managerPersonnelRequest} from "../../services/employeePortalApi";
export default function DesenSharedAccess({companySlug}){
 const {user}=useAuth();
 const role=String(user?.role||"").toUpperCase().replace(/İ/g,"I");
 const scope=["ADMIN","SUPER_ADMIN"].includes(role)?companySlug||user?.mainCompanySlug:user?.mainCompanySlug;
 const allowed=Boolean(scope&&role&&!["PERSONNEL","DENETIM","AUDIT","AUDITOR"].includes(role));
 const dialog=useRef(null);
 const [showPassword,setShowPassword]=useState(false);
 const [open,setOpen]=useState(false),[data,setData]=useState(null),[password,setPassword]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const refresh=useCallback(async(signal)=>{
  if(!scope)return;
  try{const value=await managerPersonnelRequest("desen-shared",{companySlug:scope,signal});if(!signal?.aborted)setData(value);}
  catch(e){if(!signal?.aborted){setData(null);setMessage(e.message||"Firma erişimi doğrulanamadı.");}}
 },[scope]);
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();void refresh(controller.signal);
  const id=setInterval(()=>{if(!document.hidden)void refresh(controller.signal);},10000);
  return()=>{controller.abort();clearInterval(id);};
 },[open,refresh]);
 const minimum=data?.passwordMinLength||12;
 function generate(){
  const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const random=crypto.getRandomValues(new Uint8Array(Math.max(minimum,8)));
  setPassword(Array.from(random,n=>alphabet[n%alphabet.length]).join(""));setShowPassword(true);
 }
 function show(){setShowPassword(false);setData(null);setMessage("");setPassword("");setOpen(true);dialog.current?.showModal();}
 function close(){setOpen(false);setShowPassword(false);setPassword("");setData(null);}
 async function save(e){
  e.preventDefault();if(!data?.canSetPassword||busy||Array.from(password).length<minimum)return;
  setBusy(true);setMessage("");
  try{await managerPersonnelRequest("desen-shared",{method:"POST",body:{companySlug:scope,password}});setMessage("Ortak giriş kaydedildi. Telefonlar ayrı onaylanır.");setPassword("");setShowPassword(false);await refresh();}
  catch(e){setMessage(e.message);}finally{setBusy(false);}
 }
 async function decide(id,decision){
  if(busy)return;
  if(decision==="REVOKE"&&!window.confirm("Yalnız seçilen cihazın bağlantısı kaldırılsın mı?"))return;
  setBusy(true);setMessage("");
  try{await managerPersonnelRequest("desen-shared/devices/"+encodeURIComponent(id)+"/decision",{method:"POST",body:{companySlug:scope,decision}});setMessage(decision==="APPROVE"?"Cihaz onaylandı.":decision==="REVOKE"?"Bağlantı kaldırıldı.":"Talep reddedildi.");await refresh();}
  catch(e){setMessage(e.message);}finally{setBusy(false);}
 }
 if(!allowed)return null;
 return <><button type="button" onClick={show} style={{padding:"10px 16px",border:"1px solid #b9cbe0",borderRadius:8,background:"#fff",color:"#174FAE",fontWeight:700}}>KY DESEN · Telefon Onayları</button>
 <dialog ref={dialog} onClose={close} style={{width:"min(660px,calc(100% - 28px))",maxHeight:"85dvh",overflow:"auto",border:"1px solid #d7e1eb",borderRadius:16,padding:24,color:"#16243A",background:"#fff",margin:"auto"}}>
 <div style={{display:"flex",justifyContent:"space-between",gap:12,alignItems:"center"}}><h2 style={{margin:0}}>KY DESEN · Firma Girişi</h2><button type="button" onClick={()=>dialog.current?.close()}>Kapat</button></div>
 {message&&<p role="status">{message}</p>}
 {!data?<p>Firma bilgisi yükleniyor veya erişim doğrulanamadı.</p>:<>
 <p><strong>{data.companyName}</strong> · Kullanıcı adı: <strong>desen</strong> · {data.configured?(data.active?"Aktif":"Kapalı"):"Henüz tanımlanmadı"}</p>
 <p>Ortak şifre yalnız DESEN içindir. Her telefon ayrı onaylanır. Firma çalışanı kendi ERP oturumundan cihazları yönetebilir.</p>
 {data.canSetPassword?<form onSubmit={save} style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"end"}}><label style={{flex:1}}> {data.configured?"Yeni ortak şifre":"Ortak şifre belirle"}<input type={showPassword?"text":"password"} autoComplete="new-password" minLength={minimum} required value={password} onChange={e=>setPassword(e.target.value)} style={{display:"block",width:"100%",padding:10}}/><small>En az {minimum} karakter.</small></label><button type="button" disabled={busy} onClick={generate}>Şifre üret</button><button type="button" onClick={()=>setShowPassword(v=>!v)}>{showPassword?"Gizle":"Göster"}</button><button type="submit" disabled={busy||Array.from(password).length<minimum}>{data.configured?"Şifreyi değiştir":"Ortak hesabı oluştur"}</button></form>:<p>Şifreyi firma sahibi veya muhasebe yetkilisi belirler.</p>}
 <p><a href="/mobile/desen" target="_blank" rel="noopener noreferrer">KY DESEN uygulamasını aç</a></p>
 <h3>Bekleyen ve bağlı cihazlar</h3>
 {!data.devices?.length?<p>Cihaz kaydı yok.</p>:data.devices.map(d=><div key={d.id} style={{borderTop:"1px solid #e2e8f0",padding:"12px 0",display:"flex",flexWrap:"wrap",alignItems:"center",justifyContent:"space-between",gap:10}}><div><strong>{d.label}</strong><div>{d.kind==="MOBILE"?"Telefon":"Bilgisayar"} · {d.status==="PENDING"?"Onay bekliyor":"Onaylı"}</div></div><div style={{display:"flex",gap:8}}>{d.status==="PENDING"?<><button type="button" disabled={busy} onClick={()=>decide(d.id,"APPROVE")}>Onayla</button><button type="button" disabled={busy} onClick={()=>decide(d.id,"DENY")}>Reddet</button></>:<button type="button" disabled={busy} onClick={()=>decide(d.id,"REVOKE")}>Bağlantıyı kaldır</button>}</div></div>)}
 </>}
 </dialog></>;
}
