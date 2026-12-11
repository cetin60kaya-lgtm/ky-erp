import {useEffect,useState,useRef,useCallback} from "react";
import {apiGet} from "../../utils/api";
import "./MailLiveWorkspace.css";

const states={PENDING:"Bekliyor",CLAIMED:"Teslim hazırlanıyor",AWAITING_ACK:"Dot teyidi bekleniyor",ACKNOWLEDGED:"Dot kabul etti",REVIEW:"İnceleme gerekli"};
const dateText=value=>value&&!Number.isNaN(Date.parse(value))?new Date(value).toLocaleString("tr-TR"):"—";

export default function MailLiveWorkspace({activeTab,activeMainCompany,openModule}){
  const tenant=String(activeMainCompany?.slug||"");
  const [snapshot,setSnapshot]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const seq=useRef(0),tenantRef=useRef(tenant);tenantRef.current=tenant;
  const refresh=useCallback(async()=>{
    const request=++seq.current;
    setSnapshot(null);setError("");
    if(!tenant){setError("Aktif firma seçin.");return;}
    setBusy(true);
    try{
      const response=await apiGet("/mail/live/status",{mainCompanySlug:tenant,_ts:Date.now()});
      const data=response?.ok===true?response.data:response;
      if(request!==seq.current||tenantRef.current!==tenant)return;
      if(data?.tenant!==tenant||!Array.isArray(data?.accounts))throw new Error("Firma kapsamı doğrulanamadı.");
      setSnapshot(data);
    }catch{
      if(request===seq.current&&tenantRef.current===tenant)setError("Mail Live sağlık verisi alınamadı. Oturum ve bağlantıyı kontrol edin.");
    }finally{if(request===seq.current&&tenantRef.current===tenant)setBusy(false);}
  },[tenant]);
  const invalidate=useCallback(()=>{seq.current++;},[]);
  useEffect(()=>{void refresh();return invalidate;},[refresh,invalidate]);
  const verified=snapshot?.tenant===tenant?snapshot:null;
  const dot=activeTab==="mail-dot-isler";
  const accounts=verified?.accounts||[];
  return <section className="comm-page mail-live-workspace">
    <header className="comm-header"><div><small>KYERP / MAIL & DOSYALAR</small><h1>{dot?"Dot İş Takibi":"Mail Live"}</h1><p>{activeMainCompany?.name||tenant||"Firma seçilmedi"} · R02 · Olay ve teslim sağlık merkezi</p></div>
      <div className="comm-actions"><button type="button" className="secondary" onClick={refresh} disabled={busy}>Yenile</button><button type="button" className="secondary" onClick={()=>openModule?.("depolama",{tabKey:"depolama-mail"})}>Hesap Bağlantıları</button></div>
    </header>
    <div className="mail-live-summary" aria-live="polite">
      <article><span>Posta hesapları</span><strong>{verified?accounts.length:"—"}</strong><small>Yetkili firma kapsamı</small></article>
      <article><span>Olay motoru</span><strong>{verified?verified.providerEventsReady?"Hazır":verified.runtimeConfigured?"Canlı kabul bekliyor":"Kurulum bekliyor":"—"}</strong><small>Gmail / Microsoft</small></article>
      <article><span>Dot teslimi</span><strong>{verified?verified.dotBridgeReady?"Hazır":"Canlı kabul bekliyor":"—"}</strong><small>Alındı teyidi ayrı tutulur</small></article>
      <article><span>Kalıcı kuyruk</span><strong>{verified?verified.outboxReady?"Şema mevcut":"Kurulum bekliyor":"—"}</strong><small>D1 · Mail Live</small></article>
    </div>
    {busy&&<p role="status">Sağlık kayıtları yükleniyor…</p>}{error&&<p role="alert">{error}</p>}
    {verified&&(!verified.providerEventsReady||!verified.dotBridgeReady)&&<div className="mail-live-warning" role="status">Anlık sistem henüz canlı kabulden geçmedi. Mevcut posta senkronizasyonu korunuyor. Bu ekran posta göndermez, okundu durumunu değiştirmez veya yeni görev açmaz.</div>}
    {verified&&accounts.length===0&&<p>Bu firmada erişebildiğiniz Gmail veya Microsoft hesabı bulunamadı.</p>}
    {accounts.map(account=><article className="mail-live-account" key={account.id}>
      <div className="mail-live-account-title"><div><h2>{account.label}</h2><small>{account.provider==="GMAIL"?"Gmail / Google":"Microsoft / Outlook"}</small></div><span>{account.connected&&account.approved?"Hesap bağlı":"Hesap bağlantısı / onayı gerekli"}</span></div>
      <p>Dot bildirim politikası: {account.policyEnabled?"Tanımlı":"Tanımlı değil"}. Tanımlı politika canlı teslim kanıtı değildir.</p>
      {verified?.revision==="R02"&&<div className="mail-live-table"><table><tbody>
        <tr><th>Abonelik</th><td>{account.subscription?account.subscription.state==="ACTIVE"?"Kayıtlı":account.subscription.state==="REVIEW"?"İnceleme gerekli":"Kapalı":"Kurulum bekliyor"}</td></tr>
        <tr><th>Son geçerlilik</th><td>{dateText(account.subscription?.expiresAt)}</td></tr>
        <tr><th>Son olay işlemi</th><td>{dateText(account.subscription?.lastProcessedAt)}</td></tr>
        <tr><th>Bekleyen / inceleme olayları</th><td>{account.subscription?account.subscription.pendingWakes+" / "+account.subscription.reviewWakes:"—"}</td></tr>
        <tr><th>İşleme durumu</th><td>{account.subscription?.processingState==="READY"?"İşleyici kayıtlı":account.subscription?.processingState==="REVIEW"?"İnceleme gerekli":"—"}</td></tr>
      </tbody></table></div>}
      {account.delivery===null?<p>Kuyruk şeması henüz uygulanmadı.</p>:account.delivery.length===0?<p>Kayıtlı olay bulunmuyor.</p>:<div className="mail-live-table"><table><thead><tr><th>Durum</th><th>Adet</th><th>Son değişiklik</th></tr></thead><tbody>{account.delivery.map(item=><tr key={item.state}><td>{states[item.state]||"Bilinmeyen durum"}</td><td>{item.count}</td><td>{dateText(item.lastUpdate)}</td></tr>)}</tbody></table></div>}
    </article>)}
    <article className="mail-live-account"><h2>Dosyalar ve iş takibi</h2>{verified?.revision==="R02"&&<p>Depolama olayları: {verified.storageEventsReady?"Canlı kabul edildi":verified.storageRuntimeConfigured&&verified.storageSchemaReady?"Canlı kabul bekliyor":"Kurulum bekliyor"}.</p>}<p>Google Drive, OneDrive ve SharePoint dosyaları mevcut File Hub üzerinden yönetilir. Dot olay teslimi, desen veya muhasebe işinin tamamlandığı anlamına gelmez.</p><div className="comm-actions"><button type="button" className="secondary" onClick={()=>openModule?.("iletisim",{tabKey:"drive-dosyalar"})}>Dosya Merkezi</button><button type="button" className="secondary" onClick={()=>openModule?.("iletisim",{tabKey:dot?"mail-live":"mail-dot-isler"})}>{dot?"Mail Live":"Dot İş Takibi"}</button></div></article>
  </section>;
}
