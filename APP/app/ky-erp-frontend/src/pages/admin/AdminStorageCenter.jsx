import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch, apiGet, apiPost, downloadFile, clearApiGetCache } from "../../utils/api";
import { STORAGE_MODULES, STORAGE_PURPOSES, STORAGE_PURPOSES_BY_MODULE, storageModuleLabel, storagePurposeLabel, isSensitiveStoragePurpose } from "./StorageDocumentCatalog";
import "./AdminManagement.css";
import "./AdminStorageCenter.css";
import "./StorageCloudHub.css";
import "./StorageOperationsPolish.css";
import AdminMailConnectionsV2 from "./AdminMailConnectionsV2";
import { ARCHIVE_SECTIONS, archiveAssignmentStatus, archiveLayoutForSection } from "./CompanyArchiveLayout";
import IntegrationFlowSteps from "../modules/common/IntegrationFlowSteps";
import { archiveBindingReadiness } from "./archiveBindingReadiness.js";
import ManagementWorkspaceHeader from "./ManagementWorkspaceHeader";
import { storageIndexState, mergeStorageIndexStatus } from "./storageIndexPresentation.js";
import { matchesStorageText, archivePlanRows } from "./fileHubWorkspace.js";
import FolderTemplateWorkspace from "./FolderTemplateWorkspace.jsx";

const ROUTE_TO_TAB={"depolama-genel":"overview","depolama-kaynaklar":"connections","depolama-mail":"mail","depolama-atamalar":"bindings","depolama-klasor-duzeni":"archive","depolama-dosyalar":"files","depolama-senkronizasyon":"sync","depolama-yedekleme":"logs"};
const TABS=[["overview","Dosya Merkezi"],["connections","Dosya Servisleri"],["bindings","Bölüm Atamaları"],["archive","Klasör Planı"],["files","Dosya İndeksi"],["sync","Senkronizasyon"],["logs","Yedek ve Geçmiş"],["mail","E-posta Hesapları"]];
const MODULES=STORAGE_MODULES;
const PURPOSES=STORAGE_PURPOSES;
const PURPOSES_BY_MODULE=STORAGE_PURPOSES_BY_MODULE;
const moduleLabel=storageModuleLabel;
const purposeLabel=storagePurposeLabel;
const providerLabel=v=>({GOOGLE_DRIVE:"Google Drive",ONEDRIVE:"Microsoft OneDrive",DROPBOX:"Dropbox (alternatif)",SHAREPOINT:"Microsoft SharePoint",LOCAL_FOLDER:"Yerel Klasör",NAS:"NAS / Ağ Klasörü"})[v]||v||"-";
const statusLabel=v=>({CONNECTED:"Bağlı",DISCONNECTED:"Bağlantı Kesildi",ERROR:"Hata",UNKNOWN:"Bekliyor",AVAILABLE:"Mevcut",MISSING:"Kaynakta Yok",ONLINE:"Çevrimiçi",OFFLINE:"Çevrimdışı"})[v]||v||"-";
const formatDate=v=>v?new Date(v).toLocaleString("tr-TR"):"-";
const formatBytes=v=>{const n=Number(v||0);if(n<1024)return`${n} B`;if(n<1048576)return`${(n/1024).toFixed(1)} KB`;if(n<1073741824)return`${(n/1048576).toFixed(1)} MB`;return`${(n/1073741824).toFixed(2)} GB`};
const isCloud=p=>["GOOGLE_DRIVE","ONEDRIVE","SHAREPOINT","DROPBOX"].includes(p);
const eventDetails=value=>{
 const details=typeof value==="string"?(()=>{try{return JSON.parse(value)}catch{return {message:value}}})():value;
 if(!details||typeof details!=="object"||Array.isArray(details))return "Ek açıklama yok";
 const keys=["provider","providerType","moduleCode","purposeCode","rootPath","files","folders","reason","status","message"];
 const summary=keys.filter(key=>details[key]!==undefined&&details[key]!==null).map(key=>key+": "+String(details[key]).slice(0,120));
 return summary.join(" · ")||"İşlem kaydedildi";
};
const eventLabel=v=>({DISCOVERED:"Yeni dosya bulundu",UPDATED:"Dosya güncellendi",SEEN:"Dosya doğrulandı",MISSING:"Dosya kaynakta yok",CONNECTION_CREATED:"Servis eklendi",CONNECTION_UPDATED:"Servis güncellendi",BINDING_SAVED:"Klasör ataması kaydedildi",AGENT_CREDENTIAL_ROTATED:"Agent anahtarı yenilendi"})[v]||v||"Sistem olayı";

const oauthConsoleLink=provider=>provider==="GOOGLE_DRIVE"?"https://console.cloud.google.com/auth/clients":provider==="ONEDRIVE"||provider==="SHAREPOINT"?"https://entra.microsoft.com/":provider==="DROPBOX"?"https://www.dropbox.com/developers/apps":"";
function OAuthRedirectHelp({provider,info}){
 if(!isCloud(provider))return null;
 const redirectUri=info?.redirectUri||"";
 const consoleUrl=oauthConsoleLink(provider);
 return <details className="storage-oauth-help">
  <summary>OAuth giriş sorunu / dönüş adresini kontrol et</summary>
  <p><strong>Uygulama anahtarlarının bulunması, Google veya Microsoft konsolundaki izinli dönüş adresinin doğrulandığı anlamına gelmez.</strong> Hata 400 <code>redirect_uri_mismatch</code> için ilgili OAuth istemcisinde aşağıdaki adres birebir kayıtlı olmalı.</p>
  <div className="storage-oauth-address"><code>{redirectUri||"Sunucu OAuth adresi alınamadı; yenileyin."}</code><button type="button" disabled={!redirectUri} className="storage-secondary" onClick={()=>navigator.clipboard?.writeText(redirectUri)}>Adresi Kopyala</button></div>
  <p>{provider==="GOOGLE_DRIVE"?"Google Cloud → Google Auth Platform → İstemciler → ilgili Web uygulaması → Yetkilendirilmiş yönlendirme URI'leri.":provider==="ONEDRIVE"||provider==="SHAREPOINT"?"Microsoft Entra → Uygulama kayıtları → ilgili uygulama → Kimlik doğrulama → Web yönlendirme URI'leri.":"Dropbox Developers → App Console → ilgili uygulama → Redirect URIs."}</p>
  {consoleUrl?<a href={consoleUrl} target="_blank" rel="noreferrer">Sağlayıcı yapılandırma konsolunu aç</a>:null}
  {!info?.configured?<p className="storage-oauth-warning">Bu sağlayıcının sunucu tarafı OAuth kimliği/anahtarı henüz hazır değil. Secret değerleri sohbete veya GitHub'a yazılmamalı.</p>:null}
  <small>Bu kontrol bilgilendirmedir; sağlayıcı konsolundaki URI kaydını veya gerçek hesap girişini otomatik yapmaz.</small>
 </details>;
}

function FolderBrowser({slug,accountId,driveId="",initialRootId="root",initialRootName="Ana Klasör",onSelect,selectLabel="Bu Klasörü Seç",createConnectionId="",suggestedPath=""}){
 const[stack,setStack]=useState([{id:initialRootId||"root",name:initialRootName||"Ana Klasör",path:""}]),[folders,setFolders]=useState([]),[loading,setLoading]=useState(false),[error,setError]=useState("");
 const current=stack[stack.length-1],path=stack.slice(1).map(x=>x.name).join("/");
 const folderRequest=useRef(0),[verifiedFolder,setVerifiedFolder]=useState(""),[newFolder,setNewFolder]=useState(""),[creating,setCreating]=useState(false),[createMessage,setCreateMessage]=useState(""),[folderSearch,setFolderSearch]=useState("");
 const createInFlight=useRef(false);
 const load=useCallback(async()=>{if(!accountId)return;const seq=++folderRequest.current;setLoading(true);setError("");setVerifiedFolder("");try{const r=await apiGet("/file-hub/cloud/folders",{mainCompanySlug:slug,accountId,parentId:current.id,driveId:driveId||undefined},{forceFresh:true});if(seq!==folderRequest.current)return;if(!Array.isArray(r?.data))throw Error("Klasör listesi doğrulanamadı.");setFolders(r.data);setVerifiedFolder(current.id)}catch(e){if(seq===folderRequest.current){setError(e?.message||"Klasörler alınamadı.");setFolders([])}}finally{if(seq===folderRequest.current)setLoading(false)}},[accountId,current.id,driveId,slug]);
 useEffect(()=>{load();setNewFolder("");setCreateMessage("");setFolderSearch("");return()=>{folderRequest.current+=1}},[load]);
 async function createFolder(){const name=newFolder.trim();if(!name||!createConnectionId||createInFlight.current||verifiedFolder!==current.id)return;createInFlight.current=true;setCreating(true);setCreateMessage("");try{const r=await apiPost("/file-hub/cloud/connections/"+encodeURIComponent(createConnectionId)+"/folders",{mainCompanySlug:slug,parentId:current.id,name});if(!r?.data?.id)throw Error("Klasör doğrulanmadı.");setNewFolder("");setCreateMessage(r.data.reused?"Mevcut klasör bulundu. Listeden seçin.":"Klasör oluşturuldu ve doğrulandı. Listeden seçin.");}catch(e){setCreateMessage((e?.message||"Sonuç doğrulanamadı.")+" Liste yenilendi; aynı adı yeniden oluşturmadan kontrol edin.")}finally{await load();createInFlight.current=false;setCreating(false)}}
 const visibleFolders=folders.filter(f=>matchesStorageText(folderSearch,f.name));
 const suggestedParts=suggestedPath?suggestedPath.split("/"):[],currentParts=path?path.split("/"):[];
 const nextSuggested=currentParts.every((part,i)=>part===suggestedParts[i])?suggestedParts[currentParts.length]:"";
 return <div className="storage-folder-browser"><div className="storage-folder-toolbar"><button className="storage-secondary" type="button" disabled={creating||stack.length===1} onClick={()=>setStack(x=>x.slice(0,-1))}>← Geri</button><div className="storage-breadcrumb">{stack.map(x=>x.name).join(" / ")}</div><button className="storage-primary" type="button" disabled={creating||loading||verifiedFolder!==current.id} onClick={()=>onSelect?.({id:current.id,name:current.name,path})}>{selectLabel}</button></div>{error?<div className="storage-notice bad">{error}</div>:null}{suggestedPath?<div className="storage-notice storage-hint"><strong>Şablon hedefi:</strong> {suggestedPath}{nextSuggested?<p>Sıradaki klasör: {nextSuggested}</p>:null}{nextSuggested&&createConnectionId?<button type="button" className="storage-secondary" disabled={creating||loading} onClick={()=>setNewFolder(nextSuggested)}>Adı Hazırla</button>:null}</div>:null}{createConnectionId?<div className="storage-field"><label>Yeni alt klasör adı<input value={newFolder} maxLength={120} disabled={creating||loading} onChange={e=>setNewFolder(e.target.value)} placeholder="Örn. Yangın Tatbikatları"/></label><button type="button" className="storage-secondary" disabled={creating||loading||!newFolder.trim()||verifiedFolder!==current.id} onClick={createFolder}>{creating?"Doğrulanıyor…":"+ Alt Klasör Oluştur"}</button>{createMessage?<p role="status">{createMessage}</p>:null}<small>Klasör oluşturma ve bölüm ataması ayrı işlemlerdir.</small></div>:null}<div className="storage-folder-search"><label>Bu klasörde ara<input value={folderSearch} onChange={e=>setFolderSearch(e.target.value)} placeholder="Alt klasör adı"/></label><small>{loading||error?"":`${visibleFolders.length} / ${folders.length} klasör`}</small><button className="storage-secondary" type="button" disabled={creating||loading} onClick={load}>Yenile</button></div><div className="storage-folder-list">{loading?<div className="storage-empty-v2">Klasörler yükleniyor...</div>:error?<div className="storage-empty-v2">Klasör listesi doğrulanamadı. Geri dönüp tekrar deneyin.</div>:visibleFolders.length?visibleFolders.map(f=><button type="button" className="storage-folder-row" key={f.id} disabled={creating} onClick={()=>setStack(rows=>[...rows,{id:f.id,name:f.name,path:path?`${path}/${f.name}`:f.name}])}><span>📁 <strong>{f.name}</strong></span><small>Aç →</small></button>):<div className="storage-empty-v2"><strong>{folderSearch?"Aramaya uygun klasör yok":"Alt klasör yok"}</strong><p>{folderSearch?"Aramayı temizleyin veya başka bir klasöre gidin.":"Bu klasörü doğrudan seçebilirsiniz."}</p></div>}</div></div>;
}

function ServiceWizard({slug,providers,accounts,onClose,onSaved,onRemoveAccount,initialAccountId="",initialProvider=""}){
 const[provider,setProvider]=useState(initialProvider),[accountId,setAccountId]=useState(initialAccountId),[step,setStep]=useState(initialAccountId?(initialProvider==="SHAREPOINT"?"sharepoint":"folder"):initialProvider?"account":"provider"),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const[local,setLocal]=useState({name:"",path:"",isPrimary:false}),[root,setRoot]=useState(null),[name,setName]=useState(""),[isPrimary,setIsPrimary]=useState(false),[siteQuery,setSiteQuery]=useState(""),[sites,setSites]=useState([]),[site,setSite]=useState(null),[drives,setDrives]=useState([]),[drive,setDrive]=useState(null);
 const selectedProvider=providers.find(x=>x.providerType===provider),providerAccounts=accounts.filter(x=>x.provider_type===provider),selectedAccount=accounts.find(x=>x.id===accountId);
 useEffect(()=>{if(initialAccountId&&initialProvider){setProvider(initialProvider);setAccountId(initialAccountId);setStep(initialProvider==="SHAREPOINT"?"sharepoint":"folder")}},[initialAccountId,initialProvider]);
 async function authorize(){setBusy(true);setError("");try{const r=await apiPost("/file-hub/cloud/authorize",{mainCompanySlug:slug,providerType:provider,returnPath:"/depolama/depolama-kaynaklar"});if(!r?.data?.authorizeUrl)throw new Error("Sağlayıcı giriş adresi alınamadı.");window.location.assign(r.data.authorizeUrl)}catch(e){setError(e?.message||"Hesap bağlantısı başlatılamadı.");setBusy(false)}}
 async function searchSites(){if(siteQuery.trim().length<2)return;setBusy(true);setError("");try{const r=await apiGet("/file-hub/cloud/sharepoint/sites",{mainCompanySlug:slug,accountId,q:siteQuery});setSites(r?.data||[])}catch(e){setError(e?.message||"SharePoint siteleri alınamadı.")}finally{setBusy(false)}}
 async function chooseSite(row){setSite(row);setBusy(true);setError("");try{const r=await apiGet("/file-hub/cloud/sharepoint/drives",{mainCompanySlug:slug,accountId,siteId:row.id});setDrives(r?.data||[])}catch(e){setError(e?.message||"Belge kitaplıkları alınamadı.")}finally{setBusy(false)}}
 async function saveCloud(){if(!root)return;setBusy(true);setError("");try{const saved=await apiPost("/file-hub/cloud/connections",{mainCompanySlug:slug,accountId,rootFolderId:root.id,rootFolderName:root.name,driveId:drive?.id||"",name:name.trim()||`${providerLabel(provider)} · ${root.name}`,isPrimary});await onSaved?.();if(saved?.data?.reused){setError("Bu firma klasörü zaten bağlı; var olan tek ortak File Hub indeksini kullanın. İkinci tarama başlatılmadı.");return;}onClose()}catch(e){setError(e?.message||"Bulut servisi kaydedilemedi.")}finally{setBusy(false)}}
 async function saveLocal(){if(!local.name.trim()||!local.path.trim())return setError("Servis adı ve Windows / ağ klasörü zorunludur.");setBusy(true);setError("");try{await apiPost("/file-hub/connections",{mainCompanySlug:slug,providerType:provider,name:local.name.trim(),localRootPath:local.path.trim(),syncMode:"AGENT",isActive:true,isPrimary:local.isPrimary,connectionStatus:"UNKNOWN"});await onSaved?.();onClose()}catch(e){setError(e?.message||"Yerel servis kaydedilemedi.")}finally{setBusy(false)}}
 return <div className="storage-drawer-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><aside className="storage-drawer"><header><div><small>DOSYA SERVİSİ</small><h3>{provider?providerLabel(provider):"Servis Ekle"}</h3></div><button type="button" onClick={onClose}>×</button></header><div className="storage-drawer-body">
 {(!provider||isCloud(provider))?<IntegrationFlowSteps kind="STORAGE" stage={step==="provider"?1:step==="account"?2:3}/>:null}
 {error?<div className="storage-notice bad" role="alert">{error}</div>:null}
 {step==="provider"?<><div><strong>Depolama türünü seç</strong><p>Bulut servisleri hesabınıza doğrudan bağlanır. Yerel/NAS bağlantılarında KY File Agent kullanılır.</p></div><div className="storage-provider-list">{providers.map(item=><button type="button" className="storage-provider-card" key={item.providerType} onClick={()=>{setProvider(item.providerType);setStep(isCloud(item.providerType)?"account":"local")}}><strong>{item.label}</strong><span>{item.mode==="CLOUD_API"?"Doğrudan API · klasör ağacı · bulut senkron":"Yerel Agent · Windows / ağ klasörü"}</span><em>{item.configured?"Kullanılabilir":"OAuth yapılandırması gerekli"}</em></button>)}</div></>:null}
 {step==="account"?<><div><strong>{providerLabel(provider)} hesabı</strong><p>Mevcut hesabı yeniden kullanabilir veya farklı bir hesap bağlayabilirsiniz. Diğer Google Drive / OneDrive servisi etkilenmez.</p></div>{providerAccounts.map(a=><div className="storage-account-row" key={a.id}><div><strong>{a.display_name||a.account_email}</strong><small>{a.account_email}</small></div><button className="storage-secondary" type="button" onClick={()=>{setAccountId(a.id);setStep(provider==="SHAREPOINT"?"sharepoint":"folder")}}>Bu Hesabı Kullan</button><button className="storage-secondary" type="button" disabled={busy} onClick={()=>onRemoveAccount?.(a)}>Hesabı Kaldır</button></div>)}<button type="button" className="storage-primary" disabled={busy||!selectedProvider?.configured} onClick={authorize}>{busy?"Bağlantı açılıyor...":"+ Hesabı Bağla"}</button>{!selectedProvider?.configured?<div className="storage-notice bad">Bu sağlayıcının OAuth Client ID / Secret ayarı production ortamında henüz tanımlı değil.</div>:null}<OAuthRedirectHelp provider={provider} info={selectedProvider}/></>:null}
 {step==="sharepoint"?<><div><strong>SharePoint sitesi ve belge kitaplığı</strong><p>Siteyi bulun, sonra kullanılacak belge kitaplığını seçin.</p></div><div className="storage-field"><label>Site ara</label><div style={{display:"flex",gap:8}}><input value={siteQuery} onChange={e=>setSiteQuery(e.target.value)} placeholder="Örn. Hakan Emprime"/><button className="storage-secondary" type="button" onClick={searchSites}>Ara</button></div></div><div className="storage-site-results">{sites.map(row=><button type="button" key={row.id} onClick={()=>chooseSite(row)}><strong>{row.displayName||row.name}</strong><small>{row.webUrl}</small></button>)}</div>{site?<div className="storage-field"><label>Belge kitaplığı</label><select value={drive?.id||""} onChange={e=>setDrive(drives.find(x=>x.id===e.target.value)||null)}><option value="">Seçin</option>{drives.map(row=><option value={row.id} key={row.id}>{row.name}</option>)}</select></div>:null}{drive?<button className="storage-primary" type="button" onClick={()=>setStep("folder")}>Klasörleri Aç</button>:null}</>:null}
 {step==="folder"&&accountId?<><div><strong>Ana klasörü seç</strong><p>{selectedAccount?.account_email} hesabındaki klasörler doğrudan sağlayıcıdan geliyor.</p></div><FolderBrowser slug={slug} accountId={accountId} driveId={drive?.id||""} onSelect={v=>{setRoot(v);setName(x=>x||`${providerLabel(provider)} · ${v.name}`)}}/>{root?<><div className="storage-notice ok">Seçilen kök: <strong>{root.name}</strong>{root.path?` / ${root.path}`:""}</div><div className="storage-form-grid"><label>Servis adı<input value={name} onChange={e=>setName(e.target.value)}/></label><label>Varsayılan servis<select value={isPrimary?"yes":"no"} onChange={e=>setIsPrimary(e.target.value==="yes")}><option value="no">Hayır</option><option value="yes">Evet</option></select></label></div><button type="button" className="storage-primary" disabled={busy} onClick={saveCloud}>{busy?"Kaydediliyor...":"Dosya Servisini Kaydet"}</button></>:null}</>:null}
 {step==="local"?<><div><strong>{providerLabel(provider)} ekle</strong><p>Bu servis KY File Agent üzerinden izlenir ve bulut servisleriyle birlikte çalışabilir.</p></div><div className="storage-form-grid"><label>Servis adı<input value={local.name} onChange={e=>setLocal(x=>({...x,name:e.target.value}))} placeholder={provider==="NAS"?"Fabrika NAS":"Ofis Yerel Dosyalar"}/></label><label>Windows / Ağ yolu<input value={local.path} onChange={e=>setLocal(x=>({...x,path:e.target.value}))} placeholder={provider==="NAS"?"\\\\SUNUCU\\KYERP":"D:\\KYERP"}/></label><label>Varsayılan<select value={local.isPrimary?"yes":"no"} onChange={e=>setLocal(x=>({...x,isPrimary:e.target.value==="yes"}))}><option value="no">Hayır</option><option value="yes">Evet</option></select></label></div><button type="button" className="storage-primary" disabled={busy} onClick={saveLocal}>{busy?"Kaydediliyor...":"Yerel Dosya Servisini Ekle"}</button></>:null}
 </div></aside></div>;
}
function LocalPath({onSelect}){const[path,setPath]=useState("");return <><div className="storage-field"><label>Servis köküne göre alt klasör</label><input value={path} onChange={e=>setPath(e.target.value)} placeholder="Örn. DESEN/Modeller"/></div><button className="storage-primary" type="button" onClick={()=>onSelect({id:"",name:path||"Kök",path})}>Bu Klasörü Seç</button></>}
function BindingFolderPicker({slug,connection,accounts,onClose,onSelect,selectLabel="Bu Klasörü Seç",suggestedPath=""}){const meta=connection?.metadata||{},account=accounts.find(a=>a.provider_type===connection.provider_type&&(meta.oauthAccountId?a.id===meta.oauthAccountId:Boolean(meta.accountEmail)&&a.account_email?.toLowerCase()===meta.accountEmail.toLowerCase()));if(!isCloud(connection?.provider_type))return <div className="storage-drawer-backdrop"><aside className="storage-drawer"><header><h3>Yerel Klasör Yolu</h3><button onClick={onClose}>×</button></header><div className="storage-drawer-body"><p>Yerel/NAS servisinde klasör yolu servis köküne göre göreli yazılır.</p><LocalPath onSelect={onSelect}/></div></aside></div>;return <div className="storage-drawer-backdrop"><aside className="storage-drawer"><header><h3>{connection.name} · Klasör Seç</h3><button onClick={onClose}>×</button></header><div className="storage-drawer-body">{account?<FolderBrowser slug={slug} accountId={account.id} driveId={meta.driveId||""} initialRootId={connection.remote_root_id||"root"} initialRootName={connection.remote_root_name||"Ana Klasör"} createConnectionId={["GOOGLE_DRIVE","ONEDRIVE","SHAREPOINT"].includes(connection.provider_type)?connection.id:""} selectLabel={selectLabel} suggestedPath={suggestedPath} onSelect={onSelect}/>:<div className="storage-notice bad">Bu servisin bağlı bulut hesabı bulunamadı. Servisi yeniden bağlayın.</div>}</div></aside></div>}
function ServiceCard({row,loading,onSync,onDisconnect,scanSession,onStop}){
 const meta=row.metadata||{},cloud=row.sync_mode==="CLOUD_API",connected=row.connection_status==="CONNECTED",sync=meta.cloudSyncProgress||{};
 const session=scanSession?.id===row.id?scanSession:null;
 const stepPhase={PAGE_FETCH:"Sağlayıcı klasör sayfası okunuyor",PAGE_CHECKPOINT:"Devam konumu kaydediliyor",FILE_INDEX:"Dosya kimliği ve konumu indeksleniyor",MODEL_RELATION:"Model ilişkisi kontrol ediliyor",MODEL_RECOVERY:"Önceki model ilişkileri tamamlanıyor",FINAL_CHECKPOINT:"İndeks sonucu kaydediliyor",PREFLIGHT:"Bağlantı ve yetki kontrolü"}[sync.phase];
 const indexState=storageIndexState(row,session);
 const central=["GOOGLE_DRIVE","ONEDRIVE","SHAREPOINT"].includes(row.provider_type);
 return <article className="storage-service storage-service-pro">
   <div className="storage-service-head"><div><strong>{row.name}</strong><small>{cloud?`${providerLabel(row.provider_type)} · Bulut API`:"Yerel senkron klasörü · File Agent"}{meta.accountEmail?` · ${meta.accountEmail}`:""}</small></div><span className={`storage-status ${connected?"ok":row.connection_status==="ERROR"?"bad":""}`}>{statusLabel(row.connection_status)}</span></div>
   <div className="storage-service-path">{cloud?"☁":"▣"} {cloud?row.remote_root_name||"Ana Klasör":row.local_root_path||"Yol tanımsız"}</div>
   <div className="storage-service-meta"><span>Son tamamlanan tarama: <strong>{formatDate(row.last_sync_at)}</strong></span>{row.isPrimary?<span className="storage-pill">Varsayılan servis</span>:null}{meta.lastLinkedModels!==undefined?<span>İlişkili model: <strong>{meta.lastLinkedModels}</strong></span>:null}</div>
    {cloud&&central?<section className="storage-scan-panel" aria-label="İndeks Operasyonu">
      <div className="storage-scan-heading"><div><strong>İndeks Operasyonu</strong><small>{providerLabel(row.provider_type)} · {row.remote_root_name||row.name} · Ortak dosya indeksi</small></div><span className={`ky-index-badge ky-index-${indexState.tone}`}>{indexState.label}</span></div>
      <div className="storage-scan-metrics">{[["İşlenen dosya",sync.files,"İndekse alınan toplam dosya"],["Bulunan klasör",sync.folders,"Tespit edilen toplam klasör"],["Bitirilen sayfa",sync.pages,"Sağlayıcıdan okunan sayfa grubu"],["Bekleyen konum",sync.pendingFolders??meta.cloudSyncCursor?.queue?.length,"Henüz işlenecek klasör kuyruğu"]].map(([label,value,detail])=><div key={label}><small>{label}</small><strong>{Number.isFinite(value)?value.toLocaleString("tr-TR"):"—"}</strong><small>{detail}</small></div>)}</div>
      <h4 className="ky-scan-subtitle">Şu an yapılan işlem</h4>
      <div className="ky-scan-current" role="status"><div><small>Güncel durum</small><strong>{indexState.text}</strong></div><div><small>Son kaydedilen aşama</small><span>{stepPhase||"Henüz bildirilmedi"}</span></div><div><small>Son adımın klasörü (kayıtlı)</small><span>{sync.stepFolderPath??"Henüz bildirilmedi"}</span></div><div><small>Sıradaki klasör (kayıtlı)</small><span>{sync.nextFolderPath??(sync.state==="COMPLETED"?"Kuyruk tamamlandı":"Henüz bildirilmedi")}</span></div></div>
      {Number(sync.pageSize)>0?<div className="storage-scan-page"><div><span>Mevcut sağlayıcı sayfası</span><strong>{sync.pageOffset??0} / {sync.pageSize}</strong></div><progress max={sync.pageSize} value={Math.min(sync.pageSize,Math.max(0,Number(sync.pageOffset)||0))}/><small>Bu oran yalnız geçerli sayfaya aittir; toplam dosya sayısı bilinmiyor.</small></div>:null}
      <h4 className="ky-scan-subtitle">Son adım özeti</h4><dl className="storage-scan-details"><div><dt>Son ilerleme</dt><dd>{formatDate(sync.updatedAt)}</dd></div><div><dt>Son kaydedilen adım</dt><dd>{sync.stepFiles==null?"—":`${sync.stepFiles} dosya / ${sync.stepFolders??0} klasör`}</dd></div><div><dt>Adım süresi</dt><dd>{sync.stepDurationMs==null?"—":`${(sync.stepDurationMs/1000).toFixed(1)} sn`}</dd></div><div><dt>Sonraki adım kapasitesi</dt><dd>{sync.chunkLimit==null?"—":`${sync.chunkLimit} kayıt`}</dd></div></dl>
      <h4 className="ky-scan-subtitle">Tarama modu</h4><div className="ky-index-modes"><div><strong>Otomatik tarama</strong><small>Worker 5 dakikada bir uygun kayıtlı kuyruğu işler. Yeni seçilen bulut kökü otomatik sıraya alınır.</small></div><div><strong>Hızlı devam</strong><small>Açık ekranda ilk indeks için geçici, ardışık kontrollü adımlar.</small></div></div>
      {!session&&meta.cloudSyncCursor?<div className="ky-scan-auto" role="status">Devam konumu kayıtlı · ekran kapalı olsa da otomatik görev kaldığı yerden devam eder.</div>:!session&&meta.cloudIndexAutoStart&&!sync.completedAt?<div className="ky-scan-auto" role="status">İlk indeks otomatik sırada · Hızlı Devam ile öne alınabilir.</div>:null}
      {scanSession?.id===row.id?<div className="storage-scan-session" role="status">{scanSession.steps} tamamlanan istek · {scanSession.files} dosya · {scanSession.folders} klasör · {scanSession.state}<button type="button" onClick={onStop}>Hızlı Tarama Oturumunu Durdur</button></div>:null}
      {(meta.cloudFolderReviewSummary?.observedAt||meta.cloudFolderReview?.observedAt)?<div className="storage-notice storage-hint" role="status"><strong>Klasör değişiklik sinyali</strong><p>Son gözlem: {formatDate(meta.cloudFolderReviewSummary?.observedAt||meta.cloudFolderReview?.observedAt)}. Bölüm Atamaları ekranında kayıtlı klasörleri inceleyin. Bu sinyal otomatik atama değişikliği değildir.</p></div>:null}
      {meta.cloudDeltaCheckedAt?<small>Son değişiklik kontrolü: {formatDate(meta.cloudDeltaCheckedAt)} · Yeni/değişen: {Number(meta.cloudDeltaChanges||0)} · Erişimi kalkmış: {Number(meta.cloudDeltaUnavailable||0)}</small>:null}
      <p className="storage-muted ky-index-foot">Ortak D1 indeksi kullanılıyor. İlk indeksleme sırasında kontrollü adımlar uygulanır. Otomatik kontrol 5 dakikada bir, ekran durumu görünürken dakikada bir yenilenir.</p><details className="ky-management-details"><summary>Teknik Ayrıntılar</summary><dl className="storage-scan-details ky-index-technical"><div><dt>Sağlayıcı</dt><dd>{providerLabel(row.provider_type)}</dd></div><div><dt>Tarama tipi</dt><dd>{meta.cloudSyncCursor?"Kaldığı yerden devam":sync.state==="COMPLETED"?"Ortak indeks": "İlk indeks"}</dd></div><div><dt>Bağlantı türü</dt><dd>Bulut API</dd></div><div><dt>Senkron modeli</dt><dd>Ortak firma indeksi</dd></div><div><dt>Hata koruması</dt><dd>Kontrollü D1 yük penceresi</dd></div><div><dt>Devam konumu</dt><dd>{meta.cloudSyncCursor?"Kayıtlı":sync.state==="COMPLETED"?"Tamamlandı":"Henüz bildirilmedi"}</dd></div></dl><p>Toplam kaynak dosya adedi bilinmediği için genel yüzde gösterilmez. Klasör ve aşama bilgileri son kayıt noktasına aittir. Orijinaller taşınmaz; muhasebeleştirme yapılmaz.</p></details>
    </section>:null}
   {row.last_error?<div className="storage-notice bad" role="alert">{/overload|too many resources|CPU time limit|D1_RESOURCE_LIMIT/i.test(row.last_error)?`Veritabanı kaynak sınırı aşıldı. Mevcut indeks ve devam konumu korunuyor.${String(row.last_error).match(/\[(PREFLIGHT|PAGE_FETCH|PAGE_CHECKPOINT|FILE_INDEX|MODEL_RELATION|MODEL_RECOVERY|FINAL_CHECKPOINT)\]/)?.[1]? " Aşama: "+String(row.last_error).match(/\[(PREFLIGHT|PAGE_FETCH|PAGE_CHECKPOINT|FILE_INDEX|MODEL_RELATION|MODEL_RECOVERY|FINAL_CHECKPOINT)\]/)[1]:""}`:"Dosya servisi işlemi başarısız. Senkronizasyon sağlığı doğrulanmalı."}</div>:null}
   <div className="storage-service-actions">{cloud?<><button disabled={loading||!row.isActive} type="button" onClick={()=>{if(sync.state==="COMPLETED"&&!meta.cloudNeedsFullRescan&&!window.confirm("Tüm Drive klasörlerini yeniden taramak büyük bir işlemdir. Normalde KY ERP yalnız değişiklikleri kontrol eder ve bütün bilgisayarlar ortak indeksi kullanır. Tam taramayı yine de başlatmak istiyor musunuz?"))return;onSync(row)}}>{["GOOGLE_DRIVE","ONEDRIVE","SHAREPOINT"].includes(row.provider_type)?(meta.cloudSyncCursor?"Hızlı Devam Et":meta.cloudSyncProgress?.state==="COMPLETED"?"↻ Tam Yeniden Tara":"↻ Taramayı Başlat"):"↻ Şimdi Senkronize Et"}</button><details className="ky-management-details ky-management-danger"><summary>Bağlantı işlemleri</summary><button disabled={loading} type="button" onClick={()=>onDisconnect(row)}>Bağlantıyı Kes</button></details></>:<span className="storage-muted">Agent bağlantısı · yerel cihazdan izlenir</span>}</div>
 </article>;
}

export default function AdminStorageCenter({activeMainCompany,activeTab,showToolbar=true,openModule}){
 const[preview,setPreview]=useState(null),[previewLoading,setPreviewLoading]=useState(false),[tab,setTab]=useState(ROUTE_TO_TAB[activeTab]||"overview"),[overview,setOverview]=useState({}),[insights,setInsights]=useState([]),[connections,setConnections]=useState([]),[bindings,setBindings]=useState([]),[files,setFiles]=useState([]),[providers,setProviders]=useState([]),[accounts,setAccounts]=useState([]),[mailAccounts,setMailAccounts]=useState([]),[credential,setCredential]=useState(null),[newSecret,setNewSecret]=useState(null),[wizard,setWizard]=useState(null),[folderPicker,setFolderPicker]=useState(null),[binding,setBinding]=useState({moduleCode:"DESEN",purposeCode:"MODEL_IMAGE",storageConnectionId:"",rootPath:"",readEnabled:true,writeEnabled:true,syncEnabled:true,folderSelected:false}),[search,setSearch]=useState(""),[searchDraft,setSearchDraft]=useState(""),[fileOffset,setFileOffset]=useState(0),[fileTotal,setFileTotal]=useState(null),[statusFilter,setStatusFilter]=useState(""),[loading,setLoading]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState("");
 const slug=String(activeMainCompany?.slug||"").trim(),companyName=activeMainCompany?.name||activeMainCompany?.title||slug||"Aktif firma seçilmedi",tenantParams=useMemo(()=>({mainCompanySlug:slug}),[slug]);
  const activeSlugRef=useRef(slug),refreshSeq=useRef(0);
 const [verifiedScope,setVerifiedScope]=useState("");
 const [sectionHealth,setSectionHealth]=useState({});
 const [serviceWarning,setServiceWarning]=useState("");
 const [planSearch,setPlanSearch]=useState(""),[planSection,setPlanSection]=useState(""),[planState,setPlanState]=useState(""),[bindingSearch,setBindingSearch]=useState(""),[browseId,setBrowseId]=useState(""),[browseFolder,setBrowseFolder]=useState(null),[fileService,setFileService]=useState(""),[fileRelation,setFileRelation]=useState(""),[fileExtension,setFileExtension]=useState(""),[folderReview,setFolderReview]=useState(null),[reviewOffset,setReviewOffset]=useState(0);
 const [scanSession,setScanSession]=useState(null),scanRun=useRef(null);
 const stopScan=()=>{if(scanRun.current)scanRun.current.stop=true;setScanSession(x=>x?{...x,state:"Durduruluyor"}:x)};
 useEffect(()=>()=>{if(scanRun.current)scanRun.current.stop=true},[slug,tab]);
  activeSlugRef.current=slug;
 useEffect(()=>{const mapped=ROUTE_TO_TAB[activeTab];if(mapped)setTab(mapped)},[activeTab]);
 const refresh=useCallback(async()=>{
  if(!slug){setError("Depolama yönetimi için aktif firma seçilmelidir.");return}
  const seq=++refreshSeq.current;setLoading(true);setError("");setServiceWarning("");
  const current=()=>activeSlugRef.current===slug&&seq===refreshSeq.current;
  const fresh={forceFresh:true};
  try{
    const core=await Promise.allSettled([apiGet("/file-hub/connections",tenantParams,fresh),apiGet("/file-hub/bindings",tenantParams,fresh)]);
    if(!current())return;
    const c=core[0].status==="fulfilled"?core[0].value:null,b=core[1].status==="fulfilled"?core[1].value:null;
    if(!Array.isArray(c?.data)||!Array.isArray(b?.data)){setVerifiedScope("");throw Error("Firma dosya bağlantıları doğrulanamadı. Mevcut ayarları değiştirmeden Yenile ile tekrar okuyun.")}
    setConnections(c.data);setBindings(b.data);setVerifiedScope(slug);
    // Only request data needed on the visible workspace, avoiding repeated 9-way bursts.
    const wantOverview=["overview","logs","sync"].includes(tab),wantAccounts=["connections","bindings","archive"].includes(tab),wantMail=tab==="overview",wantAgent=tab==="sync";
    let health={...(wantOverview?{overview:false}:{}),...(wantAccounts?{providers:false,accounts:false}:{}),...(wantMail?{mail:false}:{}),...(wantAgent?{agent:false}:{}),...(tab==="files"?{files:false}:{}),...(tab==="overview"?{diagnostics:false}:{})};let failed=false;
    const load=async(fn,apply)=>{try{const r=await fn();if(current())apply(r)}catch{failed=true}};
    if(wantOverview)await load(()=>apiGet("/file-hub/overview",tenantParams),o=>{setOverview(o?.data||{});health.overview=!!o?.data});
    if(!current())return;
    if(wantAccounts){await load(()=>apiGet("/file-hub/cloud/providers",tenantParams),p=>{setProviders(p?.data||[]);health.providers=Array.isArray(p?.data)});if(!current())return;await load(()=>apiGet("/file-hub/cloud/accounts",tenantParams),r=>{setAccounts(r?.data||[]);health.accounts=Array.isArray(r?.data)})}
    if(!current())return;
    if(wantMail)await load(()=>apiGet("/mail/accounts",tenantParams),r=>{setMailAccounts(r?.data||[]);health.mail=Array.isArray(r?.data)});
    if(!current())return;
    if(wantAgent)await load(()=>apiGet("/file-hub/agent-credential",tenantParams),r=>{setCredential(r?.data||null);health.agent=!!r?.data});
    if(!current())return;
    if(tab==="files")await load(()=>apiGet("/file-hub/files",{...tenantParams,q:search||undefined,status:statusFilter||undefined,connectionId:fileService||undefined,relation:fileRelation||undefined,extension:fileExtension||undefined,take:100,offset:fileOffset}),f=>{setFiles(f?.data||[]);setFileTotal(f?.page?.total??null);health.files=Array.isArray(f?.data)});
    if(!current())return;
    if(tab==="overview")await load(()=>apiGet("/file-hub/diagnostics",tenantParams),r=>{setInsights(r?.data||[]);health.diagnostics=Array.isArray(r?.data)});
    if(current()){setSectionHealth(old=>({...old,...health}));if(failed)setServiceWarning("Ana bağlantılar ve atamalar doğrulandı. Bazı yardımcı servis bilgileri okunamadı.")}
  }catch(e){if(current())setError(e?.message||"Depolama Merkezi yüklenemedi.")}
  finally{if(current())setLoading(false)}
 },[search,statusFilter,fileService,fileRelation,fileExtension,fileOffset,tenantParams,slug,tab]);
 useEffect(()=>{refresh();return()=>{refreshSeq.current+=1}},[refresh]);
 const archiveHealth=archiveBindingReadiness(verifiedScope===slug&&!!slug,bindings,connections);
 const navigateTab=key=>{if(!showToolbar&&openModule){const route=Object.keys(ROUTE_TO_TAB).find(k=>ROUTE_TO_TAB[k]===key);if(route){openModule("depolama",{tabKey:route});return;}}setTab(key);};
 const watchKey=connections.filter(row=>["GOOGLE_DRIVE","ONEDRIVE","SHAREPOINT"].includes(row.provider_type)&&row.sync_mode==="CLOUD_API"&&row.isActive).map(row=>row.id).join("|");
 useEffect(()=>{
   if(!slug||!watchKey||!["overview","connections","sync"].includes(tab))return;
   let alive=true,inFlight=false;
   const poll=async()=>{
     if(!alive||inFlight||document.visibilityState==="hidden"||scanRun.current)return;
     inFlight=true;
     try{
       const statuses=await Promise.all(watchKey.split("|").map(async id=>{try{const r=await apiGet(`/file-hub/cloud/connections/${id}/status`,{mainCompanySlug:slug},{forceFresh:true});return [id,r?.data?.id===id?r.data:null]}catch{return [id,null]}}));
       if(!alive||scanRun.current)return;
       const current=new Map(statuses);
       setConnections(old=>old.map(row=>current.has(row.id)?mergeStorageIndexStatus(row,current.get(row.id)):row));
     }finally{inFlight=false}
   };
   const timer=window.setInterval(poll,60000);
   const onVisible=()=>{if(document.visibilityState!=="hidden")void poll()};
   document.addEventListener("visibilitychange",onVisible);
   void poll();
   return ()=>{alive=false;window.clearInterval(timer);document.removeEventListener("visibilitychange",onVisible)};
 },[slug,tab,watchKey]);
 useEffect(()=>{setBinding(x=>{if(connections.some(row=>row.isActive&&row.id===x.storageConnectionId))return x;const next=connections.find(row=>row.isActive&&row.isPrimary)||connections.filter(row=>row.isActive).length===1&&connections.find(row=>row.isActive);return {...x,storageConnectionId:next?.id||"",rootPath:"",selectedFolderId:"",folderSelected:false}})},[connections,slug]);
 useEffect(()=>{setVerifiedScope("");setSectionHealth({});setPreview(null);setPreviewLoading(false);setMessage("");setError("");setServiceWarning("");setWizard(null);setFolderPicker(null);setBrowseFolder(null);setBrowseId("");setPlanSearch("");setPlanSection("");setPlanState("");setBindingSearch("");setFileService("");setFileRelation("");setFileExtension("");setSearch("");setSearchDraft("");setStatusFilter("");setFileOffset(0);setFolderReview(null);setReviewOffset(0);setConnections([]);setAccounts([]);setBindings([]);setFiles([]);setFileTotal(null);setOverview({});setInsights([]);setMailAccounts([]);setBinding({moduleCode:"DESEN",purposeCode:"MODEL_IMAGE",storageConnectionId:"",rootPath:"",readEnabled:true,writeEnabled:true,syncEnabled:true,folderSelected:false})},[slug]);
 useEffect(()=>{const p=new URLSearchParams(window.location.search),accountId=p.get("storageAccount"),provider=p.get("storageProvider"),oauthError=p.get("storageError");if(oauthError){
   const hints={
     OAUTH_TOKEN_INVALID_CLIENT:"Google OAuth istemci kimliği ve gizli anahtarı birbiriyle uyuşmuyor. Google Cloud'daki KY ERP - Google Drive istemcisiyle Cloudflare iki Secret kaydını karşılaştırın. Değerleri sohbete göndermeyin.",
     OAUTH_TOKEN_INVALID_GRANT:"Google yetki kodu geçersiz, süresi dolmuş veya OAuth dönüş adresi uyuşmuyor. Yeni Google Drive bağlantısını baştan başlatın; sürerse Google Cloud'daki callback adresini kontrol edin.",
     OAUTH_TOKEN_REDIRECT_MISMATCH:"Google Cloud'daki yetkilendirilmiş yönlendirme URI'si KY ERP API dönüş adresiyle eşleşmiyor.",
     OAUTH_TOKEN_UNAUTHORIZED_CLIENT:"Google OAuth istemcisi bu yetkilendirme yöntemine izin vermiyor; Google Cloud Web uygulaması yapılandırmasını kontrol edin.",
     OAUTH_TOKEN_INVALID_REQUEST:"OAuth token isteği sağlayıcı tarafından geçersiz bulundu; API yapılandırması incelenmeli.",
     OAUTH_TOKEN_NO_ACCESS:"OAuth sağlayıcısından geçerli erişim tokenı alınamadı.",
   };
   setError(`Bulut hesap bağlantısı tamamlanamadı: ${oauthError}${hints[oauthError] ? " — "+hints[oauthError] : ""}`);
 }if(accountId&&provider){setMessage("Hesap bağlandı. Şimdi ana klasörü seçin.");setWizard({accountId,provider})}if(accountId||oauthError)window.history.replaceState({},"",window.location.pathname)},[]);
 const relevantPurposeCodes=PURPOSES_BY_MODULE[binding.moduleCode]||PURPOSES;
 const purposeCodes=relevantPurposeCodes.includes(binding.purposeCode)?relevantPurposeCodes:[...relevantPurposeCodes,binding.purposeCode];
 function changeModule(moduleCode){const purposeCode=(PURPOSES_BY_MODULE[moduleCode]||PURPOSES)[0];const existing=bindings.find(x=>x.module_code===moduleCode&&x.purpose_code===purposeCode);if(existing){selectBinding(existing);return}setBinding(x=>({...x,moduleCode,purposeCode,rootPath:"",selectedFolderId:"",expectedUpdatedAt:"",folderSelected:false,readEnabled:true,writeEnabled:!isSensitiveStoragePurpose(purposeCode),syncEnabled:!isSensitiveStoragePurpose(purposeCode)}));setMessage("");}
 function changePurpose(purposeCode){const existing=bindings.find(x=>x.module_code===binding.moduleCode&&x.purpose_code===purposeCode);setBinding(x=>({...x,purposeCode,storageConnectionId:existing?.storage_connection_id||x.storageConnectionId,rootPath:existing?.root_path||"",selectedFolderId:"",expectedUpdatedAt:existing?.updated_at||"",folderSelected:Boolean(existing),readEnabled:existing?.readEnabled??true,writeEnabled:existing?.writeEnabled??!isSensitiveStoragePurpose(purposeCode),syncEnabled:existing?.syncEnabled??!isSensitiveStoragePurpose(purposeCode)}));}
 function selectBinding(row){setBinding({moduleCode:row.module_code,purposeCode:row.purpose_code,storageConnectionId:row.storage_connection_id,rootPath:row.root_path||"",expectedUpdatedAt:row.updated_at||"",folderSelected:true,readEnabled:row.readEnabled===true,writeEnabled:row.writeEnabled===true,syncEnabled:row.syncEnabled===true});setMessage("Mevcut klasör ataması düzenleme için yüklendi. Kaydetmeden önce hedefi ve yetkileri kontrol edin.");setError("");}
 const activeConnections=connections.filter(row=>row.isActive!==false),cloudConnections=activeConnections.filter(row=>row.sync_mode==="CLOUD_API"),localConnections=activeConnections.filter(row=>row.sync_mode!=="CLOUD_API"),dualProviders=[{type:"GOOGLE_DRIVE",name:"Google Drive"},{type:"ONEDRIVE",name:"Microsoft OneDrive"},{type:"SHAREPOINT",name:"Microsoft SharePoint"},{type:"DROPBOX",name:"Dropbox"}].map(item=>({ ...item, configured:providers.find(p=>p.providerType===item.type)?.configured===true, connections:cloudConnections.filter(c=>c.provider_type===item.type), accounts:accounts.filter(a=>a.provider_type===item.type) })),onlineAgents=(overview.agents||[]).filter(row=>row.last_seen_at&&Date.now()-new Date(row.last_seen_at).getTime()<5*60*1000);const setupSteps=[{label:"Servis Ekle",done:activeConnections.length>0},{label:"Bölüm Ataması",done:bindings.length>0},{label:"Dosya İndeksi",done:Number(overview.fileCount||0)>0},{label:"Senkron Sağlığı",done:cloudConnections.some(row=>row.connection_status==="CONNECTED")||onlineAgents.length>0}];
 async function removeAccount(row){
   const attached=connections.filter(c=>c.isActive&&c.provider_type===row.provider_type&&c.metadata?.accountEmail===row.account_email);
   if(attached.length){setError("Bu firmanın hesabına bağlı aktif dosya servisi bulunuyor. Önce Bağlantıyı Kes ile pasifleştirin; belge kayıtları korunacaktır.");return}
   if(!window.confirm(`${companyName} firmasındaki ${row.account_email||row.display_name} hesabı ERP'den kaldırılacak. Google / OneDrive içindeki gerçek dosyalar silinmez. Onaylıyor musunuz?`))return;
   setLoading(true);setError("");setMessage("");
   try{await apiFetch(`/file-hub/cloud/accounts/${encodeURIComponent(row.id)}`,{method:"DELETE",params:{mainCompanySlug:slug}});setWizard(null);setMessage("Bulut hesabı sadece bu ana firmadan kaldırıldı. Dosya indeksi korundu.");await refresh()}
   catch(e){setError(e?.message||"Hesap kaldırılamadı.")}
   finally{setLoading(false)}
 }
 async function syncConnection(row){
  if(scanRun.current||activeSlugRef.current!==slug||verifiedScope!==slug)return;
  setLoading(true);setError("");setMessage("");
  const run={stop:false};scanRun.current=run;
  const valid=()=>scanRun.current===run&&activeSlugRef.current===slug;
  const delay=ms=>new Promise(resolve=>window.setTimeout(resolve,ms));
  const central=["GOOGLE_DRIVE","ONEDRIVE","SHAREPOINT"].includes(row.provider_type);
  let steps=0,files=0,folders=0,done=false,totalFiles=null,resumeOnly=!!row.metadata?.cloudSyncCursor;
  const allowFullRescan=row.metadata?.cloudSyncProgress?.state==="COMPLETED"&&!row.metadata?.cloudNeedsFullRescan;
  const update=state=>{if(valid())setScanSession({id:row.id,steps,files,folders,state})};
  try{
   update("İlk adım başlatılıyor");
   // One request at a time, with a D1 resource-window cooldown. Never retry an uncertain write.
   while(!run.stop&&valid()&&document.visibilityState!=="hidden"){
    update("Tarama adımı çalışıyor");
    const r=await apiPost(`/file-hub/cloud/connections/${row.id}/sync`,{mainCompanySlug:slug,resumeOnly,allowFullRescan:allowFullRescan&&!resumeOnly}),d=r?.data||{};
    if(!valid()||run.stop)break;
    if(Number.isFinite(d.totalFiles))totalFiles=d.totalFiles;
    if(d.busy){update("Ortak tarama kilidi bekleniyor");}
    else{steps++;files+=Number(d.files||0);folders+=Number(d.folders||0);}
    if(central){
      const status=await apiGet(`/file-hub/cloud/connections/${row.id}/status`,{mainCompanySlug:slug},{forceFresh:true});const v=status?.data;
      if(!valid()||run.stop)break;
      if(v?.id!==row.id||!v?.sync)throw Error("Canlı adım sonucu doğrulanamadı.");
      setConnections(old=>old.map(x=>x.id!==row.id?x:mergeStorageIndexStatus(x,v)));
      if(v.connectionStatus==="ERROR")throw Error("Tarama hatası kaydedildi. Devam konumu korunuyor.");
      if(v.sync.state==="COMPLETED"&&!v.sync.inProgress){done=true;break;}
    }
    if(!central||d.completed===true||(!d.inProgress&&!d.busy)){done=d.completed===true;break;}
    resumeOnly=true;update("D1 yük penceresi bekleniyor (10 sn)");await delay(10000);
   }
   if(valid())setMessage(`${row.name}: bu oturumda ${files} dosya / ${folders} klasör.${totalFiles==null?"":` Toplam indeks: ${totalFiles.toLocaleString("tr-TR")} dosya.`} ${done?"Tam tarama doğrulandı.":"Devam konumu korundu. Sunucu, kalan ilk indeks kuyruğunu otomatik sürdürecek."}`);
  }catch(e){if(valid())setError(e?.message||"Tarama adımı doğrulanamadı; tekrar başlatılmadı.")}
  finally{if(scanRun.current===run){scanRun.current=null;if(activeSlugRef.current===slug){setScanSession(null);setLoading(false);await refresh()}}}
 }
 async function disconnect(row){if(!window.confirm(`${row.name} bağlantısı pasif yapılsın mı? Dosya indeks kayıtları silinmez.`))return;setLoading(true);try{await apiFetch(`/file-hub/cloud/connections/${row.id}`,{method:"DELETE",body:{mainCompanySlug:slug}});setMessage("Servis bağlantısı pasif yapıldı.");await refresh()}catch(e){setError(e?.message||"Bağlantı kesilemedi.")}finally{setLoading(false)}}
 function closePreview(){setPreview(current=>{if(current?.url)URL.revokeObjectURL(current.url);return null});}
 useEffect(()=>()=>{if(preview?.url)URL.revokeObjectURL(preview.url)},[preview]);
 async function openPreview(row){
   const mime=String(row.mime_type||"").toLowerCase(),name=String(row.file_name||"dosya");
   const allowed=/^(application\/pdf|image\/(png|jpeg|webp|gif)|text\/plain|text\/xml|application\/xml)(;|$)/.test(mime)||
      /\.(pdf|png|jpe?g|webp|gif|txt|xml)$/i.test(name);
   if(!allowed){setError("Bu dosya türü tarayıcı önizlemesini desteklemiyor. İndir seçeneğini kullanın.");return;}
   setPreviewLoading(true);setError("");
   try{
     let blob;
     try{blob=await apiFetch(`/file-hub/files/${encodeURIComponent(row.id)}/preview`,{params:{mainCompanySlug:slug},responseType:"blob"});}
     catch(error){if(row.source_type!=="CLOUD_API"||/\.(pdf|xml)$/i.test(name)||/application\/(pdf|xml)/.test(mime)||![404,422].includes(Number(error?.status)))throw error;
       blob=await apiFetch(`/file-hub/cloud/files/${encodeURIComponent(row.id)}/download`,{params:{mainCompanySlug:slug},responseType:"blob"});}
     if(activeSlugRef.current!==slug)return;
     const url=URL.createObjectURL(blob);
     const previewType=/^(image\/(png|jpeg|webp|gif))/.test(mime)||/\.(png|jpe?g|webp|gif)$/i.test(name)?"image":mime==="application/pdf"||/\.pdf$/i.test(name)?"pdf":"text";
     setPreview(current=>{if(current?.url)URL.revokeObjectURL(current.url);return {url,type:previewType,name};});
   }catch(error){setError(error?.message||"Dosyanın önizlemesi henüz hazır değil. Bağlantı/senkron durumunu kontrol edin.");}
   finally{if(activeSlugRef.current===slug)setPreviewLoading(false);}
 }
 async function downloadIndexedFile(row){
   setError("");try{const path=row.source_type==="CLOUD_API"?`/file-hub/cloud/files/${encodeURIComponent(row.id)}/download`:`/file-hub/files/${encodeURIComponent(row.id)}/preview`;await downloadFile(path,{mainCompanySlug:slug},row.file_name||"dosya");}
   catch(error){setError(error?.message||"Dosya indirilemedi; sağlayıcı veya önizleme henüz hazır olmayabilir.");}
 }
 function chooseIsnetArchive(){
    if(verifiedScope!==slug)return setError("Önce firma bağlantılarını doğrulayın.");
    const matches=bindings.filter(row=>["E_BELGE","EBELGE"].includes(row.module_code)&&row.purpose_code==="E_DOCUMENT");
    if(matches.length>1)return setError("Birden fazla e-Belge ataması var; önce mevcut atamaları kontrol edin.");
    const saved=matches[0];
    if(saved){selectBinding(saved);navigateTab("bindings");return;}
    const google=cloudConnections.filter(row=>row.provider_type==="GOOGLE_DRIVE");
    const preferred=google.find(row=>row.isPrimary)||(google.length===1?google[0]:null);
    if(!preferred){
      navigateTab("connections");
      setMessage("Bu firmanın ana dosya servisi seçilmemiş. Önce firmanın mevcut Google Drive hesabını ve TEK ana klasörünü kaydedip varsayılan servis yapın. Daha sonra İşNet'in o kök altındaki e-Belge klasörünü seçin; başka firmanın hesabı kullanılmaz.");
      return;
    }
    setBinding({
      moduleCode:"E_BELGE",purposeCode:"E_DOCUMENT",
      storageConnectionId:preferred.id,rootPath:"",
      folderSelected:false,readEnabled:true,writeEnabled:false,syncEnabled:true,
    });
    navigateTab("bindings");setError("");
    setMessage("Yeni atama taslağı hazır. Mevcut klasörü seçin; canlı İşNet arşiv aktarımı için yazma iznini yalnız bilinçli olarak açın. Dosyalar taşınmaz.");
  }

 function openArchiveBinding(template) {
   const existing=bindings.find(row=>row.module_code===template.moduleCode && row.purpose_code===template.purposeCode);
   const selected=existing
     ? activeConnections.find(row=>row.id===existing.storage_connection_id)
     : cloudConnections.find(row=>row.isPrimary) || (cloudConnections.length===1?cloudConnections[0]:null);
   if(!selected){
     navigateTab("connections");
     setMessage("Önce bu firmanın Google Drive/OneDrive ana klasörünü bir kez bağlayın. Masaüstü kurulumu zorunlu değildir.");
     return;
   }
   setBinding({
     moduleCode:template.moduleCode,purposeCode:template.purposeCode,storageConnectionId:selected.id,
     rootPath:existing ? (existing.root_path||"") : template.rootPath,expectedUpdatedAt:existing?.updated_at||"",folderSelected:Boolean(existing),
     readEnabled:existing?.readEnabled??true,writeEnabled:existing?.writeEnabled??false,
     syncEnabled:existing?.syncEnabled??false,
   });
   navigateTab("bindings");setError("");
   setMessage(existing
     ? "Bu firmanın mevcut modül/klasör eşleşmesi açıldı. Var olan yolu ve yetkileri kontrol edin."
     : "Önerilen yol: "+template.rootPath+". Klasör Seç ile sağlayıcıdaki GERÇEK hedefi onaylayın; firma farklı isim kullanabilir.");
 }
 async function saveBinding(){
  setMessage("");setError("");
  if(!slug||verifiedScope!==slug)return setError("Önce firma bağlantılarını doğrulayın.");
  if(!binding.storageConnectionId||!binding.folderSelected)return setError("Depolama servisini ve hedef klasörü seçin.");
  const draft={...binding,mainCompanySlug:slug,expectedUpdatedAt:binding.expectedUpdatedAt||""};
  setLoading(true);let writeError=null;
  try{
    try{await apiFetch("/file-hub/bindings",{method:"PUT",body:draft})}catch(e){writeError=e}
    // A network failure can follow a committed write; do not retry it blindly.
    clearApiGetCache();
    const reread=await apiGet("/file-hub/bindings",tenantParams,{forceFresh:true});
    if(activeSlugRef.current!==slug)return;
    if(!Array.isArray(reread?.data))throw Error("Atama sonucu okunamadı.");
    setBindings(reread.data);
    const stored=reread.data.find(x=>x.module_code===draft.moduleCode&&x.purpose_code===draft.purposeCode);
    const same=stored&&stored.storage_connection_id===draft.storageConnectionId&&String(stored.root_path||"")===draft.rootPath&&stored.readEnabled===draft.readEnabled&&stored.writeEnabled===draft.writeEnabled&&stored.syncEnabled===draft.syncEnabled;
    if(!same){setError(writeError?.message||"İstenen değişiklik canlı kayıtta bulunamadı. Mevcut kaydı kontrol edin.");return;}
    setBinding(x=>x.moduleCode===draft.moduleCode&&x.purposeCode===draft.purposeCode?{...x,expectedUpdatedAt:stored.updated_at||"",selectedFolderId:""}:x);
    setMessage(writeError?"Mevcut canlı kayıt istenen izinlerle eşleşiyor. Yazma yanıtı belirsiz; tekrar kaydetmeniz gerekmiyor.":`${moduleLabel(draft.moduleCode)} / ${purposeLabel(draft.purposeCode)} — canlı kayıt doğrulandı.`);
  }catch(e){if(activeSlugRef.current===slug){setVerifiedScope("");setError("Son kayıt doğrulanamadı. Tekrar kaydetmeden önce Yenile ile kontrol edin. "+(e?.message||""))}}
  finally{if(activeSlugRef.current===slug)setLoading(false)}
 }
 async function readFolderReview(offset=0){
  if(!slug||verifiedScope!==slug)return;
  setLoading(true);setError("");setFolderReview(null);
  try{const r=await apiGet("/file-hub/cloud/folder-review",{...tenantParams,offset},{forceFresh:true});if(activeSlugRef.current!==slug)return;if(!Array.isArray(r?.data))throw Error("İnceleme listesi doğrulanamadı.");setFolderReview({rows:r.data,hasMore:r.page?.hasMore===true});setReviewOffset(offset)}
  catch(e){if(activeSlugRef.current===slug)setError(e?.message||"Klasör incelemesi okunamadı.")}
  finally{if(activeSlugRef.current===slug)setLoading(false)}
 }
 async function verifySavedFolder(){
  const saved=bindings.find(x=>x.module_code===binding.moduleCode&&x.purpose_code===binding.purposeCode);
  if(!saved||verifiedScope!==slug)return;
  setLoading(true);setMessage("");setError("");
  try{
    const result=await apiGet("/file-hub/cloud/bindings/"+encodeURIComponent(saved.id)+"/folder-status",tenantParams,{forceFresh:true});
    if(activeSlugRef.current!==slug)return;
    const d=result?.data;
    if(!d||d.updatedAt!==saved.updated_at)throw Error("Atama değişti; Yenile ile yeniden seçin.");
    const label=moduleLabel(saved.module_code)+" / "+purposeLabel(saved.purpose_code)+" — ";
    if(d.state==="VERIFIED")setMessage(label+"Kayıtlı bulut klasör kimliği ve yolu doğrulandı.");
    else if(d.state==="MOVED_OR_RENAMED")setError(label+"Klasörün güncel yolu: "+(d.currentPath||"Servis kökü")+". Klasör Seç ile yeni yolu doğrulayın. Atama değiştirilmedi.");
    else setError(label+({FOLDER_IDENTITY_NOT_VERIFIED:"Eski atamada doğrulanmış klasör kimliği yok. Klasörü yeniden seçip kaydedin.",SERVICE_INACTIVE:"Servis pasif.",PROVIDER_CHECK_UNSUPPORTED:"Bu sağlayıcı için canlı klasör kimliği denetimi henüz desteklenmiyor.",PROVIDER_UNVERIFIED:"Kaynak klasör doğrulanamadı; kayıp, erişim veya konum değişikliği kontrol edilmeli."}[d.state]||"Sonuç doğrulanamadı."));
  }catch(e){if(activeSlugRef.current===slug)setError(e?.message||"Klasör doğrulanamadı.")}
  finally{if(activeSlugRef.current===slug)setLoading(false)}
 }
 async function rotateCredential(){if(credential?.configured&&!window.confirm("File Agent anahtarı yenilenecek. Mevcut yerel/NAS ajanları eski anahtarla bağlanamaz. Yedek/yeniden yapılandırma hazırlığı olmadan devam etmeyin. Onaylıyor musunuz?"))return;setLoading(true);setNewSecret(null);try{const r=await apiPost("/file-hub/agent-credential/rotate",{mainCompanySlug:slug,label:"KY File Agent"});setNewSecret(r?.data||r);setMessage("Yerel/NAS Agent anahtarı yenilendi. Bu anahtar yalnız şimdi gösterilir.");await refresh()}catch(e){setError(e?.message||"Agent anahtarı yenilenemedi.")}finally{setLoading(false)}}
 async function copy(v){try{await navigator.clipboard.writeText(String(v||""));setMessage("Agent anahtarı panoya kopyalandı.")}catch{setError("Anahtar kopyalanamadı.")}}
 const planRows=archivePlanRows(ARCHIVE_SECTIONS,bindings,connections,{search:planSearch,section:planSection,state:planState},archiveLayoutForSection,archiveAssignmentStatus,purposeLabel,moduleLabel);
 const filteredBindings=bindings.filter(row=>matchesStorageText(bindingSearch,moduleLabel(row.module_code),purposeLabel(row.purpose_code),row.connection_name,row.root_path));
 const browseConnection=cloudConnections.find(row=>row.id===browseId);
 return <div className="admpro-page storage-page-v2"><ManagementWorkspaceHeader area="Bağlantılar" title={TABS.find(([key])=>key===tab)?.[1]||"Bağlantılar"} description={{overview:"Firma kaynakları ve arşiv sağlığı",connections:"Bağlı dosya kaynakları ve indeks işlemleri",bindings:"Bölüme göre dosya hedefi ve erişim izinleri",archive:"Ortak arşiv düzeni",files:"Ortak File Hub dosya kayıtları",sync:"Bulut tarama ve yerel cihaz sağlığı",mail:"Firma posta kutuları",logs:"Yedek ve işlem kayıtları"}[tab]} company={companyName} openModule={openModule}/><div className="storage-toolbar-v2">{showToolbar?<div className="storage-tabs-v2">{TABS.map(([k,l])=><button type="button" key={k} aria-pressed={tab===k} className={tab===k?"active":""} onClick={()=>navigateTab(k)}>{l}</button>)}</div>:null}<div style={{display:"flex",gap:8}}><button className="storage-secondary" type="button" disabled={loading} onClick={refresh}>Yenile</button>{tab!=="connections"&&tab!=="mail"?<button className="storage-primary" type="button" disabled={loading} onClick={()=>navigateTab("connections")}>Dosya Servisleri</button>:null}</div></div><div className="storage-context-line" role="status"><span>{verifiedScope===slug&&slug?"Firma bağlantıları doğrulandı":loading?"Firma bağlantıları okunuyor":"Bağlantılar doğrulanmadı"}</span><span>{loading?"İşlem sürüyor…":""}</span></div>{message?<div className="storage-notice ok" role="status">{message}</div>:null}{serviceWarning?<div className="storage-notice storage-hint" role="status">{serviceWarning}</div>:null}{error?<div className="storage-notice bad" role="alert">{error}</div>:null}
 {tab==="overview"?<><section className="storage-card-v2 storage-quick-panel" aria-label="Hızlı işlemler"><h3>Hızlı işlemler</h3><div className="storage-quick-grid">{[["connections","Servis ve hesap ekle","Google Drive, OneDrive ve diğer kaynaklar"],["archive","Klasör yönet","Klasör aç, ara ve yeni alt klasör oluştur"],["bindings","Bölüm ilişkilendir","Belge türü, hedef ve izinler"],["files","Dosya bul","İndeks ve ERP ilişkileri"],["sync","Senkronizasyon","Tarama ve kaynak sağlığı"],["logs","Geçmiş ve yedek","Son işlemler ve yedek kanıtı"]].map(([key,label,hint])=><button className="storage-quick-action" key={key} type="button" onClick={()=>navigateTab(key)}><strong>{label}</strong><small>{hint}</small></button>)}</div></section><div className="storage-stats-v2"><div className="storage-stat-v2"><span>Aktif Dosya Servisi</span><strong>{verifiedScope===slug?activeConnections.length:"—"}</strong><small>{verifiedScope===slug?`${cloudConnections.length} bulut · ${localConnections.length} yerel/NAS`:"Bağlantılar doğrulanıyor"}</small></div><div className="storage-stat-v2"><span>E-posta Hesabı</span><strong>{sectionHealth.mail?mailAccounts.length:"—"}</strong><small>{sectionHealth.mail?mailAccounts.filter(row=>String(row.status||"").toUpperCase()==="ACTIVE").length:"—"} aktif posta kutusu</small></div><div className="storage-stat-v2"><span>Dosya İndeksi</span><strong>{sectionHealth.overview?(overview.fileCount??"—"):"—"}</strong><small>Tek File Hub kimliği</small></div><div className="storage-stat-v2"><span>Bölüm Ataması</span><strong>{verifiedScope===slug&&slug?bindings.length:"—"}</strong><small>Bölüm / dosya hedefi</small></div></div><section className="storage-card-v2" aria-label="Firmanın tek ana klasör ve e-posta bağlantıları">
    <div className="storage-section-head"><div>
     <h3>{companyName} · Tek Ana Klasör</h3>
     <p>Yalnız bu firmanın kendi Google/OneDrive hesabı ve seçtiği ana klasör kullanılır. Alt klasörler seçili firmanın modüllerine bağlanır; başka firmaya otomatik aktarılmaz.</p>
    </div><button type="button" className="storage-primary" onClick={()=>{navigateTab("connections");if(!cloudConnections.length)setWizard({})}}>{cloudConnections.length?"Mevcut Dosya Servisleri":"Firmanın Ana Klasörünü Bağla"}</button></div>
    <div className="storage-stats-v2">
     <div className="storage-stat-v2"><span>Firma dosya servisi</span><strong>{verifiedScope===slug&&slug?cloudConnections.length:"—"}</strong><small>{cloudConnections.find(row=>row.isPrimary)?.remote_root_name||(cloudConnections.length===1?cloudConnections[0].remote_root_name:"Önce firmanın ana servisini seçin")}</small></div>
     <div className="storage-stat-v2"><span>Firma e-posta hesapları</span><strong>{sectionHealth.mail?mailAccounts.length:"—"}</strong><small>Gmail / Outlook firma içinde ayrı yetkilendirilir.</small><button type="button" className="storage-secondary" onClick={()=>navigateTab("mail")}>E-posta bağlantıları</button></div>
     <div className="storage-stat-v2"><span>Bölüm klasör atamaları</span><strong>{verifiedScope===slug&&slug?bindings.length:"—"}</strong><small>Her bölüm, bu firmanın tanımladığı klasörü okur.</small><button type="button" className="storage-secondary" onClick={()=>navigateTab("bindings")}>Bölüm klasörleri</button></div>
    </div>
    <p className="storage-muted">Yerel Google Drive Desktop seçilen klasörü kendi hizmetiyle buluta eşitler. KY ERP bulut Dosya Merkezi aynı firmanın yetkili Drive API bağlantısından indeksler; aynı senkron klasörünü ayrıca LOCAL_FOLDER kaynağıyla ikinci belge olarak indekslemeyin. E-posta OAuth izni Drive/OneDrive dosya erişim izninin yerine geçmez.</p>
    </section><section className="storage-card-v2" aria-label="İşNet arşivini KY ERP Muhasebeye bağla">
     <div className="storage-section-head"><div>
       <h3>e-Belge · Orijinal arşiv bağlantısı</h3>
       <p>İşNet canlı aktarımı mevcut Google Drive arşivine yazılır. Diğer File Hub servisleri mevcut dosya okumada kullanılabilir; canlı İşNet arşiv motoru için destek ayrıca doğrulanmalıdır.</p>
     </div><button className="storage-primary" type="button" disabled={loading} onClick={chooseIsnetArchive}>{bindings.some(x=>["E_BELGE","EBELGE"].includes(x.module_code)&&x.purpose_code==="E_DOCUMENT")?"İşNet Arşiv Atamasını Gör":"İşNet Arşivini Bağla"}</button></div>
     <div className="storage-readiness" role="status">{archiveHealth.checks.map(item=><div key={item.label}><strong>{item.label}</strong><span>{item.value}</span></div>)}</div><p className="storage-muted">{archiveHealth.message} Son aktarım uygunluğu sunucuda ayrıca kontrol edilir. Muhasebeleştirme ayrı onaydır.</p>
    </section><section className="storage-card-v2"><h3>Firma Bağlantı Haritası</h3><p><strong>{companyName}</strong> · Google Drive, OneDrive, SharePoint, yerel klasör ve NAS tek File Hub içinde çalışır. Kurumsal Outlook/Gmail posta kutuları ayrı E-posta Hesapları sekmesinden yönetilir. R2 yalnız web önizleme/cache katmanıdır.</p>{verifiedScope!==slug||!slug?<p role="status">Dosya bağlantıları doğrulanmadı.</p>:activeConnections.length?<div className="storage-service-grid">{activeConnections.map(row=><ServiceCard key={row.id} row={row} loading={loading} onSync={syncConnection} onDisconnect={disconnect} scanSession={scanSession} onStop={stopScan}/>)}</div>:<div className="storage-empty-v2"><strong>Henüz servis bağlı değil</strong><p>İlk servisi ekleyin. Bulut hesabında ana klasörü seçtiğiniz anda alt klasörler KY ERP içinde görünür.</p><button className="storage-primary" type="button" onClick={()=>setWizard({})}>+ İlk Dosya Servisini Ekle</button></div>}</section><section className="storage-card-v2"><h3>Sağlık ve Uyarılar</h3><div className="storage-stats-v2"><div className="storage-stat-v2"><span>Kaynakta Yok</span><strong>{sectionHealth.overview?(overview.missingCount??"—"):"—"}</strong><small>Provider tarafında bulunamayan dosya</small></div><div className="storage-stat-v2"><span>Eşleşmemiş</span><strong>{sectionHealth.overview?(overview.unmatchedCount??"—"):"—"}</strong><small>ERP ilişkisi bekleyen dosya</small></div></div><div className="storage-binding-list">{setupSteps.map(step=><div className="storage-binding-row" key={step.label}><div><strong>{step.label}</strong><small>{verifiedScope!==slug||!sectionHealth.overview?"Doğrulanmadı":step.done?"Hazır":"Kurulum bekliyor"}</small></div></div>)}</div></section><section className="storage-card-v2"><div className="storage-section-head"><div><h3>Akıllı Bağlantı Denetimi</h3><p>Gerçek D1 kayıtlarına göre eksik servis, senkron hatası, model klasörü ataması ve kayıp dosyaları işaretler. Öneriler onaysız veri taşımaz veya silmez.</p></div><button type="button" className="storage-secondary" disabled={loading} onClick={refresh}>Yenile</button></div><div className="storage-insight-grid">{insights.length?insights.map(row=><article key={row.code} className={`storage-insight storage-insight-${row.level}`}><div><strong>{row.title}</strong><p>{row.detail}</p></div><button type="button" className="storage-secondary" onClick={()=>navigateTab(row.actionTab)}>{row.actionTab==="connections"?"Servisi Bağla":row.actionTab==="bindings"?"Atamayı Aç":row.actionTab==="files"?"Dosyaları İncele":"Senkronizasyonu Aç"}</button></article>):<div className="storage-muted">Akıllı kontrol kayıtları yükleniyor veya bağlantı sağlığı henüz alınamadı.</div>}</div></section></>:null}
 {tab==="archive"?<section className="storage-card-v2" aria-label="Firma arşiv düzeni ve modül atamaları">
   <div className="storage-section-head"><div>
     <h3>{companyName} · Tek Ana Arşiv / Klasör Düzeni</h3>
     <p>Firmanın tek Google Drive/OneDrive/SharePoint ana klasörü kullanılır. Önerilen bölüm adları değiştirilebilir; esas bağlantı File Hub modül kimliğidir.</p>
   </div><button type="button" className="storage-primary" onClick={()=>{navigateTab("connections");setWizard({})}}>Ana Klasör Bağla</button></div>
   <p className="storage-muted">Boyahane, İK ve diğer web kullanıcıları için masaüstü kurulumuna gerek yok. Yerel Windows bileşeni İşNet indirmesi ve büyük PSD/AI işleri için isteğe bağlıdır. Klasör bağlama, fiziksel dosya taşımak veya mali kesinleştirme yapmak değildir.</p>
   <div className="storage-folder-management"><div><strong>Gerçek servis klasörleri</strong><p>Atama yapmadan klasörleri açın. Google Drive, OneDrive ve SharePoint'te izinli alt klasör oluşturabilirsiniz. Dropbox klasör oluşturma henüz bu ekranda desteklenmiyor.</p></div><div className="storage-action-row"><label>Servis<select value={browseId} onChange={e=>setBrowseId(e.target.value)}><option value="">Servis seçin</option>{cloudConnections.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label><button type="button" className="storage-primary" disabled={loading||verifiedScope!==slug||!browseConnection||!sectionHealth.accounts} onClick={()=>setBrowseFolder({...browseConnection,suggestedPath:""})}>Klasörleri Aç</button></div></div>
   {verifiedScope===slug&&slug?<FolderTemplateWorkspace key={slug} slug={slug} canBrowse={Boolean(browseConnection&&sectionHealth.accounts&&!loading)} onBrowse={path=>setBrowseFolder({...browseConnection,suggestedPath:path})}/>:null}
   <div className="storage-form-grid storage-search-controls"><label>Klasör planında ara<input value={planSearch} onChange={e=>setPlanSearch(e.target.value)} placeholder="Örn. yangın, reçete, fatura"/></label><label>Bölüm<select value={planSection} onChange={e=>setPlanSection(e.target.value)}><option value="">Tüm bölümler</option>{ARCHIVE_SECTIONS.map(row=><option key={row.key} value={row.key}>{row.label}</option>)}</select></label><label>Atama durumu<select value={planState} onChange={e=>setPlanState(e.target.value)}><option value="">Tüm durumlar</option><option value="CONNECTED">Atanmış</option><option value="NOT_CONNECTED">Atanmamış / servis pasif</option><option value="READ_DISABLED">Okuma kapalı</option></select></label><div className="storage-action-row"><button type="button" className="storage-secondary" onClick={()=>{setPlanSearch("");setPlanSection("");setPlanState("")}}>Filtreleri Temizle</button></div></div>
   <p className="storage-muted" role="status">{verifiedScope===slug&&slug?planRows.length+" bölüm gösteriliyor":"Atamalar henüz doğrulanmadı"}</p>
   <div className="storage-archive-grid">
     {planRows.map(({section,templates,count,total})=>{
       return <article className="storage-archive-card" key={section.key}>
         <header><div><strong>📁 {section.label}</strong><small>{section.path}/</small></div><span className="storage-count">{verifiedScope!==slug||!slug?"—":total?count+"/"+total:"—"}</span></header>
         <p>{section.hint}</p>
         {section.areas.length?<small className="storage-archive-areas">{section.areas.join(" · ")}</small>:null}
         {section.sensitive?<small className="storage-sensitive-warning">Bu bölümün dosyaları için rol ve sağlayıcı paylaşım yetkilerini ayrıca kontrol edin.</small>:null}
         {templates.length?<div className="storage-archive-links">{templates.map(template=>{
           const status=archiveAssignmentStatus(template,bindings,connections);
           return <button type="button" className="storage-secondary" key={template.moduleCode+"-"+template.purposeCode} disabled={loading||verifiedScope!==slug||!slug} onClick={()=>openArchiveBinding(template)}>
             <span>{purposeLabel(template.purposeCode)}</span>
             <small>{verifiedScope!==slug||!slug?"Atama doğrulanmadı":status.state==="CONNECTED"?"Atanan yol: "+(status.rootPath||"Servis ana kökü"):status.state==="READ_DISABLED"?"Okuma kapalı: "+(status.rootPath||"Servis ana kökü"):"Öneri: "+template.rootPath}</small>
           </button>;
         })}</div>:<p className="storage-muted">Mevcut klasör korunur; henüz File Hub ataması yoktur.</p>}
       </article>;
     })}
   </div>
   {!planRows.length?<p role="status" className="storage-muted">Bu filtrede bölüm veya atama bulunamadı.</p>:null}
   <p className="storage-muted">Tarihî KY-ISNET-BELGELER arşivi ve aktif Windows 8791 oturumu güvenli geçiş doğrulanana kadar mevcut hedefte kalır. Yeni e-Belgeler klasörünün varlığı 101 belgenin aktarıldığı anlamına gelmez.</p>
 </section>:null}
 {tab==="connections"?<section className="storage-card-v2">
  <div className="storage-section-head"><div><h3>Servisler ve Hesaplar</h3><p>İlk tarama dosya envanterini çıkarır; sonraki taramalar değişiklikleri izler.</p></div><button className="storage-primary" type="button" disabled={loading} onClick={()=>setWizard({})}>+ Başka Servis Ekle</button></div>
  <div className="storage-section-head"><div><h3>Bağlı dosya servisleri <span className="storage-count">{verifiedScope===slug&&slug?activeConnections.length:"—"}</span></h3><p>Bulut ve yerel servislerin gerçek çalışma durumu.</p></div></div>
  {verifiedScope!==slug||!slug?<p role="status">Dosya servisleri doğrulanmadı.</p>:activeConnections.length?<div className="storage-service-grid ky-management-service-grid">{activeConnections.map(row=><ServiceCard key={row.id} row={row} loading={loading} onSync={syncConnection} onDisconnect={disconnect} scanSession={scanSession} onStop={stopScan}/>)}</div>:<div className="storage-empty-v2"><strong>{companyName} için kayıtlı dosya servisi yok</strong><p>Önce Google Drive veya OneDrive hesabını bağlayın, sonra klasör seçin. Diğerini daha sonra da ekleyebilirsiniz.</p></div>}
<details open className="ky-management-details ky-provider-setup"><summary>Sağlayıcı kurulumu ve bulut hesapları</summary><h3>Onaylı hesaplar ve eklenebilir servisler</h3><div className="ky-management-setup-body">  <div className="storage-dual-providers">{dualProviders.map(item=><article className="storage-dual-provider" key={item.type}>
   <div className="storage-dual-provider-head"><strong>{item.name}</strong><span className={`storage-status ${item.connections.some(x=>x.connection_status==="CONNECTED")?"ok":""}`}>{verifiedScope!==slug||!sectionHealth.accounts||!sectionHealth.providers?"Durum doğrulanmadı":item.connections.length?`${item.connections.length} kayıtlı servis`:item.accounts.length?"Onaylı hesap · klasör bekliyor":item.configured?"Eklenebilir · hesap bekliyor":"OAuth kurulumu gerekli"}</span></div>
   <p>{item.connections.length?item.connections.map(x=>x.name).join(" · "):item.accounts.length?"Hesap yetkilendirilmiş; kullanılacak ana klasörü seçip servisi kaydedin.":"Henüz bu firmaya bağlı bulut API servisi yok."}</p>
   {item.connections.length?<small className="storage-muted">Mevcut servis kayıtlı. Senkronizasyon sağlığı yukarıdaki servis kartında izlenir.</small>:!item.configured?<small className="storage-muted">İsteğe bağlı sağlayıcı; bu firmada kurulum yapılmamış.</small>:<small className="storage-muted">Yeni hesap bağlantısı için OAuth ayarları mevcut.</small>}
   {!item.configured&&!item.connections.length?<OAuthRedirectHelp provider={item.type} info={providers.find(x=>x.providerType===item.type)}/>:null}
   <button type="button" className="storage-secondary" disabled={loading||verifiedScope!==slug||!sectionHealth.providers||!sectionHealth.accounts||!item.configured} onClick={()=>setWizard({provider:item.type})}>{item.connections.length?"Bir Klasör / Hesap Daha Ekle":item.accounts.length?"Ana Klasörü Seç / Servis Ekle":item.name+" Bağla"}</button>
  </article>)}</div>
   <section className="storage-card-v2" aria-label="Ana firma bulut hesapları"><h3>{companyName} — Bulut Hesapları</h3><p>Yalnız seçili ana firmaya bağlı Google Drive / OneDrive hesapları burada gösterilir. Hesabı kaldırmak fiziksel bulut dosyalarını silmez; etkin servisi önce pasifleştirmek gerekir.</p>{!sectionHealth.accounts?<p role="status">Hesap bilgileri doğrulanmadı.</p>:accounts.length?<div className="storage-binding-list">{accounts.map(a=><div className="storage-binding-row" key={a.id}><div><strong>{providerLabel(a.provider_type)} · {a.display_name||a.account_email}</strong><small>{a.account_email||"Hesap e-postası tanımlanmamış"}</small></div><button className="storage-secondary" type="button" disabled={loading} onClick={()=>removeAccount(a)}>Hesabı Kaldır</button></div>)}</div>:<div className="storage-muted">Bu firma için yetkilendirilmiş bulut hesabı yok.</div>}</section>
  {localConnections.length&&!cloudConnections.length?<div className="storage-notice storage-hint">Mevcut yerel/Agent servisi bulut API bağlantısı değildir. Google Drive ve OneDrive dosyalarını ERP'nin doğrudan taraması için hesapları burada ayrıca bağlayın.</div>:null}
  <div className="storage-notice storage-hint">Alternatif servisler: <strong>Dropbox</strong> (API altyapısı hazır; OAuth ayarları tanımlanana kadar kullanılamaz), <strong>SharePoint</strong>, <strong>Yerel Klasör</strong> ve <strong>NAS</strong>. + Başka Servis Ekle ile mevcut API bağlantısı üzerinden eklenir.</div>
</div></details>
 </section>:null}
 {tab==="mail"?<AdminMailConnectionsV2 activeMainCompany={activeMainCompany} embedded openModule={(module,options={})=>window.location.assign(`/${module}/${options.tabKey||"mail-gelen"}`)}/>:null}
 {tab==="bindings"?<div className="storage-binding-layout">
  <section className="storage-card-v2">
   <h3>Bölüm → Dosya Türü → Depolama</h3>
   <div className="storage-folder-management"><strong>Otomatik değişiklik gözlemleri</strong><p>Mevcut senkronizasyonun kaydettiği sinyalleri inceleyin. Sinyal, gerçek canlı doğrulama veya silme kararı değildir.</p><button type="button" className="storage-secondary" disabled={loading||verifiedScope!==slug} onClick={()=>readFolderReview(0)}>Değişen Klasörleri İncele</button>
    {folderReview?<><div className="storage-binding-list">{folderReview.rows.filter(row=>row.state!=="NO_NEW_SIGNAL").map(row=><button key={row.bindingId} type="button" className="storage-secondary storage-binding-choice" disabled={loading} onClick={()=>{const saved=bindings.find(b=>b.id===row.bindingId);if(saved)selectBinding(saved)}}><span><strong>{moduleLabel(row.moduleCode)} / {purposeLabel(row.purposeCode)}</strong><small>{row.rootPath||"Servis kökü"}</small><small>{{PATH_CHANGE_SIGNAL:"Yeni yol gözlendi",FOLDER_UNAVAILABLE_SIGNAL:"Erişim veya konum değişikliği sinyali",IDENTITY_NOT_RECORDED:"Eski kimlik kaydı yok",REVIEW_SUGGESTED:"Serviste klasör değişikliği; doğrulama önerilir"}[row.state]}{row.currentPath!==undefined?" · "+(row.currentPath||"Servis kökü"):""}</small></span></button>)}</div>{!folderReview.rows.some(row=>row.state!=="NO_NEW_SIGNAL")?<small>Bu sayfada kayıtlı yeni sinyal yok. Bu, canlı klasörlerin tamamının doğrulandığı anlamına gelmez.</small>:null}<div className="storage-action-row"><button type="button" className="storage-secondary" disabled={loading||reviewOffset===0} onClick={()=>readFolderReview(Math.max(0,reviewOffset-50))}>Önceki</button><button type="button" className="storage-secondary" disabled={loading||!folderReview.hasMore} onClick={()=>readFolderReview(reviewOffset+50)}>Sonraki</button></div></>:null}</div><p>Önce bölüm ve dosya türünü seçin. Mevcut atamayı değiştirmek için sağdaki kayda tıklayın.</p>
    <div className="storage-notice storage-hint">
     <strong>e-Belge orijinal arşivi:</strong> Gelen/giden e-Fatura, e-İrsaliye ve giden e-Arşiv tek seçili arşivde. Mevcut izinler korunur.
     Ana servis kökü doğrudan İşNet klasörü ise klasör seçiciden ana klasörü onaylayabilirsiniz.
     <div className="storage-action-row"><button className="storage-secondary" type="button" disabled={loading} onClick={chooseIsnetArchive}>e-Belge atamasını aç</button></div>
    </div>
   <div className="storage-form-grid">
    <label>Bölüm<select value={binding.moduleCode} onChange={e=>changeModule(e.target.value)}>{MODULES.map(x=><option key={x} value={x}>{moduleLabel(x)}</option>)}</select></label>
    <label>Dosya türü<select value={binding.purposeCode} onChange={e=>changePurpose(e.target.value)}>{purposeCodes.map(x=><option key={x} value={x}>{purposeLabel(x)}</option>)}</select></label>
    <label className="storage-full">Depolama servisi<select value={binding.storageConnectionId} onChange={e=>setBinding(x=>({...x,storageConnectionId:e.target.value,rootPath:"",selectedFolderId:"",folderSelected:false}))}>
     <option value="">Servis seçin</option>{activeConnections.map(row=><option key={row.id} value={row.id}>{row.name} · {providerLabel(row.provider_type)}</option>)}
    </select></label>
   </div>
   <div className="storage-service-path">Hedef klasör: <strong>{binding.folderSelected?(binding.rootPath||"Servis ana klasörü"):"Henüz seçilmedi"}</strong></div>
   {isSensitiveStoragePurpose(binding.purposeCode)?<p className="storage-sensitive-warning" role="note"><strong>Hassas belge:</strong> Kimlik, ücret, sağlık, çek/banka veya denetim kanıtı gibi özel evraklarda klasör seçimi erişim yetkisi vermez. Mevcut rol ve firma kuralları geçerlidir; yazma ve senkronizasyonu yalnız bilinçli açın.</p>:null}
   <fieldset className="storage-binding-permissions"><legend>Dosya işlemleri</legend>
    <label><input type="checkbox" checked={binding.readEnabled!==false} onChange={e=>setBinding(x=>({...x,readEnabled:e.target.checked}))}/> Okuma</label>
    <label><input type="checkbox" checked={binding.writeEnabled!==false} onChange={e=>setBinding(x=>({...x,writeEnabled:e.target.checked}))}/> Yazma</label>
    <label><input type="checkbox" checked={binding.syncEnabled!==false} onChange={e=>setBinding(x=>({...x,syncEnabled:e.target.checked}))}/> Senkronizasyon</label>
   </fieldset>
   <div className="storage-action-row"><button className="storage-secondary" type="button" disabled={!binding.storageConnectionId||loading} onClick={()=>setFolderPicker(connections.find(x=>x.id===binding.storageConnectionId)||null)}>📁 Klasör Seç</button>
    <button className="storage-secondary" type="button" disabled={loading||verifiedScope!==slug||!bindings.some(x=>x.module_code===binding.moduleCode&&x.purpose_code===binding.purposeCode)} onClick={verifySavedFolder}>Kayıtlı Klasörü Doğrula</button>
    <button className="storage-primary" type="button" disabled={verifiedScope!==slug||!binding.storageConnectionId||!binding.folderSelected||loading} onClick={saveBinding}>Atamayı Kaydet</button>
   </div>
   <p className="storage-muted">Atamayı kaydetmek fiziksel dosyaları taşımaz. Google Drive, OneDrive veya SharePoint alt klasörünü Klasör Seç içinden ayrı işlemle oluşturabilirsiniz. Aynı dosya, ilgili fatura/çek/personel kaydına File Hub ilişki kimliğiyle bağlanabilir; klasör ataması ile kayıt ilişkisi farklı işlemlerdir.</p>
   {!activeConnections.length?<p className="storage-muted">Atama için önce Dosya Servisleri bölümünden gerçek bir servis bağlanmalıdır.</p>:null}
  </section>
  <section className="storage-card-v2">
   <h3>Kayıtlı bölüm atamaları <span className="storage-count">{verifiedScope===slug&&slug?bindings.length:"—"}</span></h3>
   <p>Kaydı seçerek hedef klasörü veya işlem izinlerini değiştirebilirsiniz.</p><label className="storage-field">Atamalarda ara<input value={bindingSearch} onChange={e=>setBindingSearch(e.target.value)} placeholder="Bölüm, belge türü, servis veya yol"/></label>
   {verifiedScope!==slug||!slug?<p role="status">Bölüm atamaları doğrulanmadı.</p>:filteredBindings.length?<div className="storage-binding-list">{filteredBindings.map(row=><button type="button" className={`storage-binding-row storage-binding-choice ${binding.moduleCode===row.module_code&&binding.purposeCode===row.purpose_code?"selected":""}`} key={row.id} disabled={verifiedScope!==slug||loading} onClick={()=>selectBinding(row)}>
     <span><strong>{moduleLabel(row.module_code)}</strong><small>{purposeLabel(row.purpose_code)}</small></span>
     <span><strong>{row.connection_name}</strong><small>{providerLabel(row.provider_type)}</small></span>
     <span><strong>{row.root_path||"Servis ana klasörü"}</strong><small>{row.readEnabled===false?"Okuma kapalı":"Okuma açık"} · {row.writeEnabled===false?"Yazma kapalı":"Yazma açık"} · {row.syncEnabled===false?"Senkron kapalı":"Senkron açık"}</small></span>
    </button>)}</div>:<div className="storage-empty-v2"><strong>{bindingSearch?"Aramaya uygun atama yok":"Henüz klasör ataması yok"}</strong><p>{bindingSearch?"Aramayı değiştirin.":"Desen, İmalat, Boyahane, Muhasebe ve e-Belge bölümlerini gerçek servis klasörlerine bağlayın."}</p></div>}
  </section>
 </div>:null}
 {tab==="files"?<section className="storage-card-v2">
 <div className="storage-section-head"><div><h3>Dosya İndeksi</h3><p>Bağlı dosyaları, ERP ilişkilerini ve eksik kaynakları arayın. Kayıtların tamamı sayfalar hâlinde gösterilir.</p></div><span className="storage-count">{!sectionHealth.files?"Dosya listesi doğrulanmadı":fileTotal===null?"Toplam sorgulanıyor":`${fileTotal} sonuç`}</span></div>
 <form className="storage-form-grid storage-search-controls" onSubmit={e=>{e.preventDefault();setFileOffset(0);setSearch(searchDraft.trim())}}>
  <label>Dosya adı / model / yol<input value={searchDraft} onChange={e=>setSearchDraft(e.target.value)} placeholder="Dosya, model veya yol ara"/></label>
  <label>Durum<select value={statusFilter} onChange={e=>{setStatusFilter(e.target.value);setFileOffset(0)}}>
    <option value="">Tüm Durumlar</option><option value="AVAILABLE">Mevcut</option><option value="MISSING">Kaynakta Yok</option>
  </select></label>
  <label>Dosya servisi<select value={fileService} onChange={e=>{setFileService(e.target.value);setFileOffset(0)}}><option value="">Tüm servisler</option>{connections.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label><label>ERP ilişkisi<select value={fileRelation} onChange={e=>{setFileRelation(e.target.value);setFileOffset(0)}}><option value="">Tümü</option><option value="LINKED">İlişkili</option><option value="UNLINKED">İlişki bekleyen</option></select></label>
  <label>Dosya türü<select value={fileExtension} onChange={e=>{setFileExtension(e.target.value);setFileOffset(0)}}><option value="">Tüm dosya türleri</option>{["PDF","XML","JPG","JPEG","PNG","WEBP","PSD","PSB","AI","TIF","TIFF","XLSX","DOCX"].map(ext=><option key={ext} value={ext}>{ext}</option>)}</select></label><div className="storage-action-row storage-full"><button className="storage-primary" type="submit" disabled={loading}>Ara</button><button className="storage-secondary" type="button" disabled={loading} onClick={()=>{setSearch("");setSearchDraft("");setStatusFilter("");setFileService("");setFileRelation("");setFileExtension("");setFileOffset(0)}}>Filtreleri Temizle</button></div>
 </form>
 <p className="storage-muted">Tek dosya kimliği ve ilgili ERP kaydı bütün cihazlarda aynıdır. Önizleme izinli HTTPS üzerinden açılır; PDF, JPG, PNG ve metin/XML desteklenir. Tarayıcı önizlemesi hazır olmayan dosyada erişim yetkisi varsa bulut kaynağı okunur.</p>
 <div className="storage-mobile-files">{files.map(row=><article key={row.id} className="storage-mobile-file"><div><strong>{row.file_name}</strong><small>{providerLabel(row.provider_type)} · {statusLabel(row.status)}</small><small>{row.relative_path||"Yol belirtilmedi"}</small><small>{formatBytes(row.size_bytes)} · {formatDate(row.last_seen_at)}</small></div><div className="storage-index-actions"><button type="button" className="storage-secondary" disabled={previewLoading} onClick={()=>openPreview(row)}>Önizle</button><button type="button" className="storage-secondary" onClick={()=>downloadIndexedFile(row)}>İndir</button></div></article>)}</div>
 <div className="storage-table-scroll"><table className="storage-file-table">
  <thead><tr><th>Dosya</th><th>Sağlayıcı / Servis</th><th>Yol</th><th>ERP ilişkisi</th><th>Boyut</th><th>Durum</th><th>Son Görülme</th><th>İşlem</th></tr></thead>
  <tbody>{files.map(row=><tr key={row.id}><td><strong>{row.file_name}</strong></td><td>{providerLabel(row.provider_type)} · {row.connection_name||"-"}</td><td className="storage-path-cell">{row.relative_path||"-"}</td><td>{row.relation_count||0}</td><td>{formatBytes(row.size_bytes)}</td><td>{statusLabel(row.status)}</td><td>{formatDate(row.last_seen_at)}</td><td><div className="storage-index-actions"><button type="button" className="storage-secondary" disabled={previewLoading} onClick={()=>openPreview(row)}>Önizle</button><button type="button" className="storage-secondary" onClick={()=>downloadIndexedFile(row)}>İndir</button></div></td></tr>)}</tbody>
 </table>{!files.length?<div className="storage-empty-v2"><strong>Bu filtrede kayıt bulunamadı</strong><p>Önce Dosya Servisleri bağlantısını ve senkronizasyon sonucunu kontrol edin.</p></div>:null}</div>
 <div className="storage-pagination"><span>{fileTotal===null?`Bu sayfada ${files.length} kayıt`:`${fileTotal===0?0:fileOffset+1}–${Math.min(fileOffset+files.length,fileTotal)} / ${fileTotal}`}</span><div className="storage-action-row"><button type="button" className="storage-secondary" disabled={loading||fileOffset===0} onClick={()=>setFileOffset(x=>Math.max(0,x-100))}>Önceki</button><button type="button" className="storage-secondary" disabled={loading||files.length<100||(fileTotal!==null&&fileOffset+files.length>=fileTotal)} onClick={()=>setFileOffset(x=>x+100)}>Sonraki</button></div></div>
 </section>:null}
 {tab==="sync"?<div className="storage-sync-layout">
 <section className="storage-card-v2"><h3>Bulut senkronizasyonu</h3><p>Google Drive / OneDrive / SharePoint doğrudan sağlayıcı API'siyle taranır. Model sayıları yalnız D1'de gerçek ilişki olduğunda raporlanır.</p>
  {cloudConnections.length?<div className="storage-service-grid">{cloudConnections.map(row=><ServiceCard key={row.id} row={row} loading={loading} onSync={syncConnection} onDisconnect={disconnect} scanSession={scanSession} onStop={stopScan}/>)}</div>:<div className="storage-empty-v2"><strong>Bulut API servisi yok</strong><p>Yerel Google Drive klasörünün bağlı olması bulut API hesabının tanımlı olduğu anlamına gelmez. Dosya Servisleri'nden Google hesabı ve kök klasörü ayrıca bağlayın.</p><button type="button" className="storage-secondary" onClick={()=>navigateTab("connections")}>Dosya Servislerine Git</button></div>}
 </section>
 <section className="storage-card-v2"><h3>Yerel / NAS ajanları</h3><p>KY File Agent'a bağlı bilgisayarlar ve ağ klasörleri. KY Control Hub ile File Hub Agent farklı servislerdir.</p>
  <div className="storage-health">{(overview.agents||[]).map(row=><div className={`storage-health-row ${onlineAgents.some(a=>a.id===row.id)?"online":"warn"}`} key={row.id||row.device_name}><span className="lamp"/><div><strong>{row.device_name||"Agent"}</strong><small>Son yanıt: {formatDate(row.last_seen_at)}</small></div><span className="storage-status">{onlineAgents.some(a=>a.id===row.id)?"Çevrimiçi":"Son yanıt eski"}</span></div>)}</div>
  {!sectionHealth.overview?<p className="storage-muted">Yerel cihaz durumu doğrulanamadı.</p>:!overview.agents?.length?<p className="storage-muted">Firma için canlı File Hub Agent kaydı bulunamadı. Bulut API bağlantıları bundan bağımsızdır.</p>:null}
  {localConnections.length?<div className="storage-agent-box"><strong>File Agent kimliği</strong><p>{!sectionHealth.agent?"Anahtar durumu okunamadı.":credential?.configured?(credential.active?"Firma anahtarı yapılandırılmış.":"Firma anahtarı pasif."):"Firma için henüz anahtar bulunamadı."}</p><p>Son kullanım: {formatDate(credential?.lastUsedAt)}</p>
    <button type="button" className="storage-secondary" disabled={loading||!sectionHealth.agent} onClick={rotateCredential}>{credential?.configured?"Agent Anahtarını Yenile":"Agent Anahtarı Oluştur"}</button>
    {newSecret?.secret?<div className="storage-secret"><strong>Yeni anahtar — yalnız bu oturumda gösterilir</strong><code>{newSecret.secret}</code><button type="button" className="storage-secondary" onClick={()=>copy(newSecret.secret)}>Anahtarı Kopyala</button></div>:null}
  </div>:null}
 </section>
 </div>:null}
 {tab==="logs"?<div className="storage-sync-layout">
  <section className="storage-card-v2"><h3>Yedekleme durumu</h3><p>Canlı KY ERP iş verisinin kaynağı Cloudflare D1'dir. Bu ekran yeni yedek oluşturmaz veya dosya geçmişinden veri geri yüklemez.</p>
   <div className="storage-backup-source"><strong>D1 yedek ve yayın kayıtları</strong><span>İşletme veritabanının tam yedek kanıtı, Worker üretim yayınındaki GitHub Actions artifact ve canlı kontrol adımlarındadır.</span><a href="https://github.com/cetin60kaya-lgtm/ky-erp/actions/workflows/worker-production-release.yml" target="_blank" rel="noreferrer">Yedek ve yayın geçmişini aç</a></div>
   <div className="storage-backup-source"><strong>Kaynak dosyalar</strong><span>Google Drive / OneDrive / NAS üzerindeki asıl dosyalar File Hub'da yalnız indekslenir. Dosya servisinde ilişki silmek fiziksel yedek almak veya silmek anlamına gelmez.</span></div>
  </section>
  <section className="storage-card-v2"><div className="storage-section-head"><div><h3>Dosya servisi olay kayıtları</h3><p>En son 20 işlem. Ayrıntılarda token ve gizli anahtar gösterilmez.</p></div><button type="button" className="storage-secondary" disabled={loading} onClick={refresh}>Yenile</button></div>
   {(overview.recentEvents||[]).length?<div className="storage-event-list">{(overview.recentEvents||[]).map(row=><div className="storage-event" key={row.id}><div><strong>{eventLabel(row.event_type)}</strong><small>{eventDetails(row.details)}</small></div><time>{formatDate(row.created_at)}</time></div>)}</div>:<div className="storage-empty-v2"><strong>Henüz olay kaydı yok</strong><p>Dosya servisi ve senkron işlemleri gerçekleştiğinde kayıtlar burada görüntülenir.</p></div>}
  </section>
 </div>:null}
 {preview?<div className="storage-preview-backdrop" role="presentation" onClick={closePreview}><section className="storage-preview-panel" role="dialog" aria-modal="true" aria-label="Dosya önizlemesi" onClick={e=>e.stopPropagation()}><header><strong>{preview.name}</strong><button type="button" className="storage-secondary" onClick={closePreview}>Kapat</button></header>{preview.type==="image"?<img src={preview.url} alt={preview.name}/>:<iframe title={preview.name} src={preview.url} sandbox=""/>}</section></div>:null}
 {wizard?<ServiceWizard onRemoveAccount={removeAccount} slug={slug} providers={providers.length?providers:[{providerType:"GOOGLE_DRIVE",label:"Google Drive",configured:false,mode:"CLOUD_API"},{providerType:"ONEDRIVE",label:"Microsoft OneDrive",configured:false,mode:"CLOUD_API"},{providerType:"SHAREPOINT",label:"Microsoft SharePoint",configured:false,mode:"CLOUD_API"},{providerType:"LOCAL_FOLDER",label:"Yerel Klasör",configured:true,mode:"AGENT"},{providerType:"NAS",label:"NAS / Ağ Klasörü",configured:true,mode:"AGENT"}]} accounts={accounts} initialAccountId={wizard.accountId||""} initialProvider={wizard.provider||""} onClose={()=>setWizard(null)} onSaved={refresh}/>:null}
 {browseFolder&&verifiedScope===slug?<BindingFolderPicker key={slug+":"+browseFolder.id} slug={slug} connection={browseFolder} accounts={accounts} selectLabel="Klasör Görüldü / Kapat" suggestedPath={browseFolder.suggestedPath||""} onClose={()=>setBrowseFolder(null)} onSelect={()=>setBrowseFolder(null)}/>:null}
 {folderPicker?<BindingFolderPicker slug={slug} connection={folderPicker} accounts={accounts} onClose={()=>setFolderPicker(null)} onSelect={v=>{setBinding(x=>({...x,rootPath:v.path??"",selectedFolderId:v.id||"",folderSelected:true}));setFolderPicker(null)}}/>:null}</div>;
}
