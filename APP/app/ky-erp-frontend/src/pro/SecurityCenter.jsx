import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import {createSecurityRefreshQueue} from "./securityRefreshQueue.js";
import {Search,ChevronLeft,ChevronRight,Send,ShieldCheck,RefreshCw,LockKeyhole,KeyRound,MonitorSmartphone,Activity,History,NotebookPen,MessageCircle} from "lucide-react";
import {decideTrustedApproval,decideTrustedSecurityAction,getSignedSecurityResponse,getTrustedDevice,unlockTrustedDevice,closeTrustedSession} from "./securityDevice";

import {PRO_REVISION} from "./revision";

// Same mounted React tree as ERP. The section never redirects to /guvenlik/ or reloads AuthProvider.
export default function SecurityCenter(){
 const [section,setSection]=useState("approvals");
 const [pending,setPending]=useState([]),[critical,setCritical]=useState([]),[criticalError,setCriticalError]=useState(""),[control,setControl]=useState(null),[device,setDevice]=useState(null);
 const [status,setStatus]=useState(""),[busy,setBusy]=useState(false);
 const [pendingReady,setPendingReady]=useState(false),[controlError,setControlError]=useState("");
 const [matchById,setMatchById]=useState({}),[code,setCode]=useState(null);
 const [notes,setNotes]=useState([]),[noteText,setNoteText]=useState("");
 const [peers,setPeers]=useState([]),[selectedPeer,setSelectedPeer]=useState(null);
 const [messages,setMessages]=useState([]),[messageText,setMessageText]=useState("");
 const [peerSearch,setPeerSearch]=useState(""),[notesError,setNotesError]=useState(""),[peersError,setPeersError]=useState(""),[messagesError,setMessagesError]=useState(""),[messagesLoading,setMessagesLoading]=useState(false),[lastChecked,setLastChecked]=useState(null);
 const [companyFilter,setCompanyFilter]=useState(""),[logSearch,setLogSearch]=useState("");
 const [aiReview,setAiReview]=useState(null),[aiError,setAiError]=useState(""),[aiBusy,setAiBusy]=useState(false);
 const messageRequest=useRef(0),controlRequest=useRef(0),filterRef=useRef(""),busyRef=useRef(false);
 useEffect(()=>{busyRef.current=busy},[busy]);
 const loadControl=useCallback(async(slug)=>{
   const request=++controlRequest.current;
   const current=()=>request===controlRequest.current&&filterRef.current===slug;
   try{
     const data=await getSignedSecurityResponse("/auth/push/device/control-center"+(slug?"?companySlug="+encodeURIComponent(slug):""));
     if(slug&&data.companySlug!==slug)throw new Error("Seçili firma kapsamı doğrulanamadı.");
     if(current()){setControl(data);setControlError("")}
   }catch(error){if(current()){setControl(null);setControlError(error?.message||"Güvenlik kapsamı doğrulanamadı.")}}
 },[]);
 const refreshOnce=useCallback(async()=>{
   try{
     const stored=await getTrustedDevice();
     setDevice(stored);
     if(!stored?.deviceId||!stored?.signingPrivateKey){controlRequest.current++;messageRequest.current++;setSelectedPeer(null);setMessages([]);setNotes([]);setPeers([]);setPending([]);setCritical([]);setPendingReady(false);setControl(null);setStatus("Bu telefon henüz güvenilir cihaz olarak kayıtlı değil.");return}
     const [loginResult,criticalResult]=await Promise.allSettled([
       getSignedSecurityResponse("/auth/push/device/pending"),
       getSignedSecurityResponse("/auth/security-actions/device/pending")
     ]);
     if(loginResult.status==="rejected"){setPending([]);setCritical([]);setPendingReady(false);setControl(null);throw loginResult.reason;}
     setPendingReady(criticalResult.status==="fulfilled");
     setPending(Array.isArray(loginResult.value.items)?loginResult.value.items:[]);
     setCritical(criticalResult.status==="fulfilled"&&Array.isArray(criticalResult.value.items)?criticalResult.value.items:[]);
     setCriticalError(criticalResult.status==="rejected"?(criticalResult.reason?.message||"Kritik işlem kuyruğu kontrol edilemedi."):"");
     setLastChecked(new Date());
     // The signed approval queues are displayed before optional workspace reads.
     const slug=filterRef.current;
     await Promise.all([
       loadControl(slug),
       getSignedSecurityResponse("/auth/push/device/workspace/notes").then(data=>{setNotes(Array.isArray(data.items)?data.items:[]);setNotesError("")},()=>{setNotes([]);setNotesError("Notlar doğrulanamadı. Yeniden deneyin.")}),
       getSignedSecurityResponse("/auth/push/device/workspace/chat/users").then(data=>{setPeers(Array.isArray(data.items)?data.items:[]);setPeersError("")},()=>{setPeers([]);setPeersError("Kullanıcı listesi doğrulanamadı. Yeniden deneyin.")}),
     ]);
   }catch(error){controlRequest.current++;messageRequest.current++;setSelectedPeer(null);setMessages([]);setNotes([]);setPeers([]);setPending([]);setCritical([]);setPendingReady(false);setControl(null);setStatus(error?.message||"Güvenlik bilgisi alınamadı.")}
 },[loadControl]);
 const refreshQueue=useMemo(()=>createSecurityRefreshQueue(refreshOnce),[refreshOnce]);
 const refresh=useCallback(()=>refreshQueue.request(),[refreshQueue]);
 const chooseCompany=async(slug)=>{
   filterRef.current=slug;setCompanyFilter(slug);setControlError("");setAiReview(null);setAiError("");
   setControl(prev=>prev?{...prev,companySlug:slug,summary:null,review:null,sessions:null,devices:null,activity:null,audit:null}:null);
   await loadControl(slug);
 };
 useEffect(()=>{
   refresh();
   const timer=setInterval(()=>{if(document.visibilityState==="visible"&&!busyRef.current&&!refreshQueue.isRunning())refresh()},20000);
   const onFocus=()=>refresh();
   const onVisible=()=>{if(document.visibilityState==="visible")refresh()};
   const onPush=event=>{if(["KYERP_SECURITY_PUSH_WAKE","KYERP_SECURITY_PENDING_WAKE"].includes(event.data?.type))refresh();if(event.data?.type==="KYERP_SECURITY_OPEN_APPROVAL"){setSection("approvals");refresh()}};
   window.addEventListener("focus",onFocus);
   window.addEventListener("online",onFocus);
   document.addEventListener("visibilitychange",onVisible);
   navigator.serviceWorker?.addEventListener?.("message",onPush);
   return()=>{clearInterval(timer);window.removeEventListener("focus",onFocus);window.removeEventListener("online",onFocus);document.removeEventListener("visibilitychange",onVisible);navigator.serviceWorker?.removeEventListener?.("message",onPush)};
 },[refresh,refreshQueue]);
 useEffect(()=>{if(!code)return;const wait=setTimeout(()=>{if(Date.parse(code.expiresAt)<=Date.now())setCode(null)},Math.max(0,Date.parse(code.expiresAt)-Date.now()));return()=>clearTimeout(wait)},[code]);
 const decision=async(item,value)=>{
   if(busy)return;
   const match=String(matchById[item.id]||"");
   if(value==="APPROVE"&&/^\d{2}$/.test(String(item.matchNumber||""))&&match!==String(item.matchNumber)){setStatus("Eşleştirme numarası hatalı.");return}
   setBusy(true);setStatus("İmzalı karar gönderiliyor...");
   try{
     await decideTrustedApproval(item,value,value==="APPROVE"?match:"");
     setStatus(value==="APPROVE"?"Onay verildi.":"İstek reddedildi.");
     await refresh();
   }catch(error){setStatus(error?.message||"Onay işlemi başarısız.")}
   finally{setBusy(false)}
 };
 const criticalDecision=async(item,choice)=>{
   if(busy)return;
   setBusy(true);setStatus("Kritik işlem için PIN / parmak izi doğrulanıyor...");
   try{
     await decideTrustedSecurityAction(item,choice);
     await refresh();
     setStatus(choice==="APPROVED"?"Kritik güvenlik işlemi onaylandı. Sonucu ERP ekranında kontrol edin.":"Kritik güvenlik işlemi reddedildi.");
   }catch(error){setStatus(error?.message||"Kritik güvenlik kararı gönderilemedi.")}
   finally{setBusy(false)}
 };
 const newCode=async()=>{
   setBusy(true);setStatus("");
   try{await unlockTrustedDevice();const data=await getSignedSecurityResponse("/auth/push/device/login-code",{method:"POST",body:{}});setCode(data)}
   catch(error){setStatus(error?.message||"Giriş kodu üretilemedi.")}
   finally{setBusy(false)}
 };
 const closeSession=async row=>{
   setBusy(true);setStatus("Güvenli oturum kapatma doğrulanıyor...");
   try{await closeTrustedSession(row);await refresh();setStatus("Oturum kapatıldı.")}
   catch(e){setStatus(e?.message||"Oturum kapatılamadı.")}
   finally{setBusy(false)}
 };
 const saveNote=async event=>{
   event.preventDefault();if(!noteText.trim())return;
   setBusy(true);
   try{await getSignedSecurityResponse("/auth/push/device/workspace/notes",{method:"POST",body:{title:noteText.trim(),body:"",remindAt:""}});setNoteText("");await refresh()}
   catch(e){setStatus(e?.message||"Not kaydedilemedi.")}
   finally{setBusy(false)}
 };
 const removeNote=async id=>{
   if(!window.confirm("Bu not silinsin mi?"))return;
   setBusy(true);try{await getSignedSecurityResponse("/auth/push/device/workspace/notes/"+encodeURIComponent(id),{method:"DELETE"});await refresh()}
   catch(e){setStatus(e?.message||"Not silinemedi.")}finally{setBusy(false)}
 };
 const openMessages=async user=>{
   const request=++messageRequest.current;
   setSelectedPeer(user);setMessages([]);setMessagesError("");setMessagesLoading(true);
   try{const data=await getSignedSecurityResponse("/auth/push/device/workspace/chat/messages?with="+encodeURIComponent(user.id)+"&limit=100");if(request===messageRequest.current){if(data.peerId!==user.id)throw new Error("Konuşma kimliği doğrulanamadı.");setMessages(Array.isArray(data.items)?data.items:[]);setPeers(old=>old.map(peer=>peer.id===user.id?{...peer,unread:0}:peer))}}
   catch(e){if(request===messageRequest.current)setMessagesError(e?.message||"Mesajlar alınamadı.")}
   finally{if(request===messageRequest.current)setMessagesLoading(false)}
 };
 const sendMessage=async event=>{
   event.preventDefault();if(busy||messagesLoading||!selectedPeer||!messageText.trim())return;
   setBusy(true);try{await getSignedSecurityResponse("/auth/push/device/workspace/chat/messages",{method:"POST",body:{toUserId:selectedPeer.id,message:messageText.trim()}});setMessageText("");await openMessages(selectedPeer)}
   catch(e){setStatus(e?.message||"Mesaj gönderilemedi.")}finally{setBusy(false)}
 };
 const sections=[["approvals","Onaylar",ShieldCheck],["code","Giriş Kodu",KeyRound],["sessions","Oturumlar",MonitorSmartphone],["devices","Cihazlar",MonitorSmartphone],["activity","Hareketler",Activity],["logs","Loglar",History],["review","Denetim",ShieldCheck],["notes","Notlar",NotebookPen],["chat","Mesajlar",MessageCircle]];
 const analyzeReview=async()=>{
   const slug=control?.companySlug;if(!slug||aiBusy)return;
   setAiBusy(true);setAiReview(null);setAiError("");
   try{const result=await getSignedSecurityResponse("/auth/push/device/control-center/review/ai",{method:"POST",body:{companySlug:slug}});if(filterRef.current===companyFilter)setAiReview(result)}catch(error){if(filterRef.current===companyFilter)setAiError(error?.message||"AI değerlendirmesi alınamadı.")}finally{setAiBusy(false)}
 };
 const companyChooser=<label>Firma kapsamı{control?.ownerControlAuthorized?<select value={companyFilter} disabled={aiBusy} onChange={e=>chooseCompany(e.target.value)}><option value="">Tüm yetkili firmalar</option>{(control.companies||[]).map(row=><option key={row.slug} value={row.slug}>{row.name}</option>)}</select>:<strong>{control?.companies?.find(row=>row.slug===control.companySlug)?.name||control?.companySlug||"Yetki doğrulaması bekleniyor"}</strong>}</label>;
 const filteredPeers=peers.filter(user=>String(user.fullName||user.username||"").toLocaleLowerCase("tr-TR").includes(peerSearch.trim().toLocaleLowerCase("tr-TR")));
 const sourceRows=section==="sessions"?control?.sessions:section==="devices"?control?.devices:section==="activity"?control?.activity:control?.audit;
 const rows=section==="logs"&&Array.isArray(sourceRows)?sourceRows.filter(row=>[row.actorName,row.targetName,row.action,row.deviceLabel,row.mainCompanySlug].some(value=>String(value||"").toLocaleLowerCase("tr-TR").includes(logSearch.trim().toLocaleLowerCase("tr-TR")))):sourceRows;
 return <main className="ky-pro-security" aria-label="Tek uygulama güvenlik kontrol merkezi">
  <header className="ky-pro-security-hero"><span>KYERP PRO · {PRO_REVISION}</span><h1>Güvenlik & Onaylar</h1>
   <p>Girişler, cihazlar ve oturumlar tek merkezde.</p><small>{lastChecked?"Son veri sorgusu: "+lastChecked.toLocaleTimeString("tr-TR"):"Bağlantı kontrolü bekleniyor"}</small>
   <button type="button" onClick={refresh} disabled={busy}><RefreshCw size={16}/>Yenile</button></header>
  <div className="ky-pro-security-tabs" role="group" aria-label="Güvenlik bölümleri">
   {sections.map(([key,label,Icon])=><button key={key} type="button" className={section===key?"active":""} aria-pressed={section===key} onClick={()=>setSection(key)}><Icon size={17}/>{label}{key==="approvals"&&(pending.length+critical.length)?<b>{pending.length+critical.length}</b>:null}</button>)}
  </div>
  {status?<p className="ky-pro-security-message" role="status">{status}</p>:null}
  {!device?.deviceId?<section className="ky-pro-security-card"><h2>Cihaz bağlantısı gerekli</h2>
   <p>Eski cihaz kaydınız silinmedi. Bu telefonda bağlantı görünmüyorsa mevcut KY ERP güvenilir cihaz kurulumu kontrol edilmelidir.</p></section>:null}
  {section==="approvals"?<div className="ky-pro-security-list">
    {criticalError?<p className="ky-pro-security-message" role="alert">Kritik işlem kontrolü: {criticalError}. Normal giriş onayları kullanılabilir.</p>:null}
    {critical.map(item=><article className="ky-pro-security-card" key={"critical-"+item.id}>
      <span className="ky-pro-critical-label">KRİTİK GÜVENLİK ONAYI</span>
      <h2>{item.actionType==="OWNER_RECOVERY_QUESTIONS_UPDATE"?"Hesap kurtarma sorularını kaydet":(item.title||"Kritik güvenlik işlemi")}</h2>
      <p>Bu isteği ERP ekranında siz başlattıysanız PIN / parmak iziyle onaylayın. Aksi halde reddedin.</p>
      <div className="ky-pro-security-actions"><button type="button" disabled={busy} onClick={()=>criticalDecision(item,"APPROVED")}><LockKeyhole size={17}/>PIN ile Onayla</button>
      <button type="button" disabled={busy} onClick={()=>criticalDecision(item,"DENIED")}>Reddet</button></div>
    </article>)}
    {pendingReady&&!pending.length&&!critical.length?<div className="ky-pro-security-card"><ShieldCheck size={28}/><h2>Bekleyen giriş onayı yok</h2><p>Son başarılı kontrolde bekleyen istek bulunmadı.</p></div>:null}
    {!pendingReady&&!pending.length&&!critical.length?<p role="status">Onay kuyruğu henüz tam doğrulanmadı.</p>:null}
    {pending.map(item=><article className="ky-pro-security-card" key={item.id}>
      <h2>{item.title||"Giriş Onayı"}</h2><p>{item.body||"Güvenilir telefon onayı bekleniyor."}</p>
      {/^\d{2}$/.test(String(item.matchNumber||""))?<label>Ekrandaki iki haneli numara
       <input inputMode="numeric" autoComplete="off" maxLength={2} value={matchById[item.id]||""}
        onChange={e=>setMatchById(v=>({...v,[item.id]:e.target.value.replace(/\D/g,"").slice(0,2)}))}/>
      </label>:null}
      <div className="ky-pro-security-actions"><button type="button" disabled={busy} onClick={()=>decision(item,"APPROVE")}><LockKeyhole size={17}/>PIN ile Onayla</button>
       <button type="button" disabled={busy} onClick={()=>decision(item,"DENY")}>Reddet</button></div></article>)}
  </div>:null}
  {section==="code"?<section className="ky-pro-security-card"><h2>Tek kullanımlık giriş kodu</h2>
    <p>Parmak izi / PIN ile doğrulanmış 60 saniyelik kod.</p>
    <div className="ky-pro-generated-code">{code&&Date.parse(code.expiresAt)>Date.now()?String(code.code||"").replace(/(\d{3})(\d{3})/,"$1 $2"):"— — — — — —"}</div>
    <button type="button" disabled={busy||!device?.deviceId} onClick={newCode}><KeyRound size={17}/>Yeni Kod Üret</button></section>:null}
  {["sessions","devices","activity","logs"].includes(section)?<section className="ky-pro-security-card">
     <h2>{sections.find(row=>row[0]===section)?.[1]}</h2>
     {section==="logs"?<>{companyChooser}<label className="ky-pro-chat-search"><Search size={18}/><input type="search" value={logSearch} onChange={e=>setLogSearch(e.target.value)} placeholder="Kişi veya işlem ara" aria-label="Loglarda ara"/></label></>:null}
     {control?.summary?<div className="ky-pro-security-counters">
       <span><b>{control.summary.activeSessions??"—"}</b>Aktif oturum</span>
       <span><b>{control.summary.trustedDevices??"—"}</b>Güvenilir cihaz</span>
       <span><b>{control.summary.recentEvents??"—"}</b>Son olaylar</span></div>:null}
     {Array.isArray(rows)&&rows.length?rows.map((row,i)=><div className="ky-pro-security-row" key={row.id||i}>
       <strong>{section==="logs"?(row.action||"Güvenlik işlemi"):row.fullName||row.username||row.title||row.action||row.type||"Güvenlik İşlemi"}</strong>
       {section==="logs"?<small>{[row.actorName,row.targetName&&row.targetName!==row.actorName?"→ "+row.targetName:"",row.createdAt?new Date(row.createdAt).toLocaleString("tr-TR"):""].filter(Boolean).join(" · ")}</small>:null}
       <small>{row.deviceLabel||row.status||row.mainCompanySlug||row.description||"-"}</small>
       {section==="sessions"&&row.canClose===true?<button type="button" disabled={busy} onClick={()=>closeSession(row)}>Oturumu Kapat</button>:null}
     </div>):<p>{controlError||(Array.isArray(sourceRows)?"Bu kapsamda görüntülenebilen kayıt bulunmuyor.":"Güvenlik kayıtları doğrulanıyor.")}</p>}
   </section>:null}
  {section==="review"?<section className="ky-pro-security-card"><h2>Güvenlik Denetimi · Son 24 Saat</h2>{companyChooser}{control?.review?<><p>{control.scopeType==="SYSTEM"?"Tüm sistem":control.scopeType==="SELF"?"Kendi hesabım":"Firma kapsamı"}</p><strong>{control.review.findings.some(row=>row.severity==="REVIEW")?"İnceleme gerekli":"Kayıtlı eşik aşımı yok"}</strong><div className="ky-pro-review-grid">{[["total","Güvenlik olayları"],["failed","Başarısız giriş"],["denied","Reddedilen onay"],["suspicious","Şüpheli oturum"],["privileged","Yetki değişikliği"],["revoked","Erişim iptali"]].map(([key,label])=><div key={key}><b>{control.review.counts[key]??"—"}</b><span>{label}</span></div>)}</div>{control.review.findings.map(row=><p key={row.code}>{row.severity==="REVIEW"?"İncele":"Bilgi"}: {row.message}</p>)}<small>Yalnız kayıtlı güvenlik olayları incelenir. Bu kontrol güvenlik garantisi değildir.</small>{control.ownerControlAuthorized||control.companyApprover?<><button type="button" disabled={aiBusy||!control.companySlug} onClick={analyzeReview}>{aiBusy?"Değerlendiriliyor…":"Yapay Zekâ ile Değerlendir"}</button>{!control.companySlug?<small>AI görüşü için bir firma seçin.</small>:null}{aiError?<p role="alert">{aiError}</p>:null}{aiReview?<p>{aiReview.message}{aiReview.metered===false?" · Kullanım kaydı doğrulanamadı.":""}</p>:null}</>:null}</>:<p>{controlError||"Denetim sonucu doğrulanamadı veya denetim yetkiniz yok."}</p>}</section>:null}
  {section==="notes"?<section className="ky-pro-security-card">
    <h2>Kişisel Notlar</h2>
    <form onSubmit={saveNote} className="ky-pro-security-note-form"><input value={noteText} onChange={e=>setNoteText(e.target.value)} placeholder="Yeni not..." aria-label="Yeni not"/><button type="submit" disabled={busy}>Not Ekle</button></form>
    {notesError?<p role="alert">{notesError}</p>:notes.length?notes.map(note=><div className="ky-pro-security-row" key={note.id}><strong>{note.title||"Not"}</strong><small>{note.body||""}</small><button type="button" onClick={()=>removeNote(note.id)} disabled={busy}>Sil</button></div>):<p>Henüz kişisel not bulunmuyor.</p>}
   </section>:null}
   {section==="chat"?<section className="ky-pro-security-card">
    <h2>Mesajlar</h2>
    {!selectedPeer?<><label className="ky-pro-chat-search"><Search size={18}/><input type="search" value={peerSearch} onChange={e=>setPeerSearch(e.target.value)} placeholder="Kişi ara" aria-label="Kişi ara"/></label>
      {peersError?<p role="alert">{peersError}</p>:<p>Yetkili kullanıcılar · {filteredPeers.length} kişi</p>}
      <div className="ky-pro-chat-contacts">{filteredPeers.map(user=><button type="button" key={user.id} disabled={busy} onClick={()=>{setMessageText("");openMessages(user)}}><span className="ky-pro-chat-avatar" aria-hidden="true">{String(user.fullName||user.username||"?").slice(0,2).toLocaleUpperCase("tr-TR")}</span><span className="ky-pro-chat-person"><strong>{user.fullName||user.username}</strong><small>{user.lastMessage||"Yeni konuşma"}</small></span>{user.unread>0?<b className="ky-pro-chat-unread">{user.unread}</b>:<ChevronRight size={18}/>}</button>)}</div>
      {!filteredPeers.length&&!peersError?<p>Görüntülenecek kişi bulunmuyor.</p>:null}</>:
      <><div className="ky-pro-chat-heading"><button type="button" aria-label="Kişilere dön" disabled={busy} onClick={()=>{messageRequest.current++;setSelectedPeer(null);setMessages([]);setMessageText("")}}><ChevronLeft size={22}/></button><span className="ky-pro-chat-avatar">{String(selectedPeer.fullName||selectedPeer.username||"?").slice(0,2).toLocaleUpperCase("tr-TR")}</span><strong>{selectedPeer.fullName||selectedPeer.username}</strong><button type="button" aria-label="Konuşmayı yenile" disabled={busy||messagesLoading} onClick={()=>openMessages(selectedPeer)}><RefreshCw size={17}/></button></div>
      <div className="ky-pro-security-messages" aria-live="polite">{messagesLoading?<p>Konuşma yükleniyor…</p>:messagesError?<p role="alert">{messagesError}</p>:messages.length?messages.map((msg,index)=><div className={"ky-pro-security-row ky-pro-chat-bubble "+(msg.senderUserId===selectedPeer.id?"incoming":"outgoing")} key={msg.id||index}><span>{msg.message}</span><small>{new Date(msg.createdAt).toLocaleString("tr-TR")}</small></div>):<p>Henüz mesaj yok.</p>}</div>
      <form className="ky-pro-security-note-form" onSubmit={sendMessage}><input value={messageText} onChange={e=>setMessageText(e.target.value)} placeholder="Mesaj yaz..." aria-label="Mesaj yaz"/><button type="submit" disabled={busy||messagesLoading||!messageText.trim()}><Send size={16}/> Gönder</button></form></>}
   </section>:null}
 </main>;
}
