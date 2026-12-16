import React,{useCallback,useEffect,useMemo,useRef,useState,Suspense} from "react";
import{createRoot}from"react-dom/client";
import{House,ShieldCheck,LayoutGrid,ChartNoAxesCombined,UserRound,Search,X,ChevronRight,Building2}from"lucide-react";
import{AuthProvider,useAuth}from"../context/AuthContext";
import{installPersistedAuthBootstrap}from"../context/authBootstrap";
import{installAndroidRuntimeBridge}from"../utils/installAndroidRuntimeBridge";
import{getModuleTabs}from"../app/moduleRegistry";
import{ErpIcon}from"../components/erp/IconMap";
import{useCanonicalModuleNavigation}from"../hooks/useCanonicalModuleNavigation";
import{getVisibleModuleTabs,getModuleGroups}from"../app/moduleRegistry";
import{ActiveCompanyProvider,useActiveCompany}from"../context/ActiveCompanyContext";
import LoginPage from"../pages/LoginPage";
import SecurityCenter from"./SecurityCenter";
import {PRO_REVISION} from "./revision";
import ProCompanyCenter from"./ProCompanyCenter";
import "../App.css";
import "../styles/canonical-workspace-ui.css";
import "../styles/module-action-popups.css";
import "../styles/canonical-dialog-resize.css";
import "./pro.css";
import "./pro-mobile-workspace.css";
import "./pro-adaptive.css";
import "./pro-phone-layout.css";

const PRO_PREFIX="/guvenlik/pro";
const OWNER_ROLES=new Set(["SUPER_ADMIN","ADMIN"]);
function decodeRoutePart(value){try{return decodeURIComponent(value||"")}catch{return ""}}
const LazyWorkspace=React.lazy(async()=>{
  await Promise.all([
    import("../app/pdksModuleRegistryPatch"),
    import("../app/applicationSettingsModulePatch"),
  ]);
  const [{default:AppV3},{installAuthenticatedAssetBridge},{installMuhasebeDocumentSanitizer},{installCanonicalDialogSizing}]=await Promise.all([
    import("../AppV3.jsx"),
    import("../utils/installAuthenticatedAssetBridge"),
    import("../utils/installMuhasebeDocumentSanitizer"),
    import("../utils/installCanonicalDialogSizing")
  ]);
  installAuthenticatedAssetBridge();
  installMuhasebeDocumentSanitizer();
  installCanonicalDialogSizing();
  return{default:function FullErpWorkspace({navigation}){return <AppV3 navigation={navigation}/>}};
});

function goModule(module,tab){
  const url=`${PRO_PREFIX}/${encodeURIComponent(module)}/${encodeURIComponent(tab)}`;
  if(location.pathname!==url)history.pushState({},"",url);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

function ModuleChooser({scope,onClose,allowed}){
 const ref=useRef(null);
 const [search,setSearch]=useState("");
 const [expanded,setExpanded]=useState(()=>new Set(scope?[scope]:[]));
 const opened=scope!==null;
 const activePath=location.pathname;
 useEffect(()=>{
   const dialog=ref.current;
   if(!dialog)return;
   if(opened&&!dialog.open){dialog.showModal();dialog.scrollTop=0;}
   if(!opened&&dialog.open)dialog.close();
 },[opened]);
 const groups=useMemo(()=>allowed.filter(module=>!scope||module.key===scope).map(module=>({
   module,sections:getModuleGroups(module).map(group=>({
     label:group.label,tabs:(group.tabs||[]).filter(tab=>Array.isArray(tab)&&tab[0]),
   })).filter(group=>group.tabs.length),
 })).filter(row=>row.sections.length),[allowed,scope]);
 const query=search.trim().toLocaleLowerCase("tr-TR");
 const filtered=groups.map(row=>({...row,sections:row.sections.map(group=>({...group,tabs:group.tabs.filter(tab=>
   !query||[row.module.label,group.label,tab[1]].join(" ").toLocaleLowerCase("tr-TR").includes(query)
 )})).filter(group=>group.tabs.length)})).filter(row=>row.sections.length);
 const total=groups.reduce((n,row)=>n+row.sections.reduce((count,group)=>count+group.tabs.length,0),0);
 const currentModule=scope?groups[0]?.module:null;
 return <dialog ref={ref} className="ky-pro-dialog" aria-label={currentModule?currentModule.label+" işlemleri":"Tüm KYERP modülleri"}
   onClose={onClose} onClick={event=>{if(event.target===event.currentTarget)onClose()}}>
  <div className="ky-pro-sheet-header"><div><span>KYERP PRO · İŞLEMLER</span><h2>{currentModule?currentModule.label:"Modüller ve Sekmeler"}</h2><p>{total} yetkili işlem</p></div>
   <button type="button" className="ky-pro-icon-button" onClick={onClose} aria-label="Kapat"><X size={21}/></button></div>
  <label className="ky-pro-search"><Search size={19}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Modül veya işlem ara..." aria-label="Modül veya işlem ara"/></label>
  <div className="ky-pro-module-list">
   {filtered.map(({module,sections})=>{
     const show=Boolean(scope||query||expanded.has(module.key));
     return <section key={module.key} className="ky-pro-module">
       {!scope?<button type="button" className="ky-pro-module-toggle" aria-expanded={show} onClick={()=>setExpanded(old=>{const next=new Set(old);if(next.has(module.key))next.delete(module.key);else next.add(module.key);return next;})}>
        <span className="ky-pro-module-toggle-icon"><ErpIcon name={module.icon||"dashboard"} size={19}/></span><strong>{module.label}</strong><small>{sections.reduce((n,g)=>n+g.tabs.length,0)}</small><ChevronRight size={17}/>
       </button>:null}
       {show?sections.map((group,index)=><section key={group.label+"-"+index} className="ky-pro-menu-section">
         {group.label?<h3>{group.label}</h3>:null}
         <div className="ky-pro-module-tabs">{group.tabs.map(tab=>{
           const active=activePath===PRO_PREFIX+"/"+encodeURIComponent(module.key)+"/"+encodeURIComponent(tab[0]);
           return <button key={tab[0]} type="button" aria-current={active?"page":undefined} onClick={()=>{goModule(module.key,tab[0]);onClose()}}><span>{tab[1]}</span><ChevronRight size={16}/></button>
         })}</div>
       </section>):null}
     </section>;
   })}
   {!filtered.length?<p className="ky-pro-no-results">Bu aramaya uygun yetkili işlem bulunamadı.</p>:null}
  </div>
 </dialog>;
}

function ProHome({onSecurity,onCompanies,allowed}){
 const {user}=useAuth();
 const {companies,activeCompany,activeCompanySlug,setActiveCompanySlug}=useActiveCompany();
 const [search,setSearch]=useState("");
 const owner=OWNER_ROLES.has(String(user?.role||"").toUpperCase());
 const preferredKeys=["muhasebe","e-belge","gunluk-operasyon","ik","uretim","desen","boyahane","pdks"];
 const quickModules=preferredKeys.map(key=>allowed.find(m=>m.key===key)).filter(Boolean);
 // A single list: preferred authorized modules first, remaining authorized modules once.
 const ordered=[...quickModules,...allowed.filter(m=>!preferredKeys.includes(m.key))];
 const visible=ordered.filter(m=>String(m.label||"").toLocaleLowerCase("tr-TR").includes(search.toLocaleLowerCase("tr-TR")));
 const fullCount=allowed.reduce((sum,m)=>sum+getVisibleModuleTabs(m).length,0);
 return <main className="ky-pro-home" aria-label="KY ERP PRO ana sayfa">
   <section className="ky-pro-home-hero">
    <div className="ky-pro-home-top"><span>KYERP PRO · {PRO_REVISION}</span><ShieldCheck size={21}/></div>
    <h1>Çalışma Merkezi</h1>
    <p>{owner?"Bütün firmaların yetkili yönetim ve operasyon ekranları.":"Hesabınıza tanımlı ERP modülleri ve günlük işlemler."}</p>
    <div className="ky-pro-home-stats"><strong>{allowed.length} modül</strong><span>·</span><strong>{fullCount} işlem</strong><span>·</span><span>PC · Tablet · Telefon</span></div>
   </section>
   <section className="ky-pro-active-company" aria-label="Aktif firma seçimi">
     <label htmlFor="ky-pro-company-select">Aktif Firma</label>
     {companies.length>1?<select id="ky-pro-company-select" value={activeCompanySlug} onChange={e=>setActiveCompanySlug(e.target.value)}>
       {companies.map(company=><option key={company.slug} value={company.slug}>{company.name}</option>)}
     </select>:<strong>{activeCompany?.name||"Yetkili firma yükleniyor"}</strong>}
     <small>{companies.length>1?"Seçim ERP modülleriyle ortak; yalnız yetkili firmalar listelenir.":"Bu hesabın yetkili firma kapsamı."}</small>
   </section>
   <div className="ky-pro-home-tools">
    <button type="button" onClick={onSecurity}><ShieldCheck size={22}/><span><b>Güvenlik Onayları</b><small>Giriş, cihaz, oturum ve kod</small></span><ChevronRight size={17}/></button>
    {owner?<button type="button" onClick={onCompanies}><Building2 size={22}/><span><b>Firmalarım</b><small>Firma sahibi, kullanıcı ve yetkiler</small></span><ChevronRight size={17}/></button>:null}
   </div>
   <div className="ky-pro-home-title"><div><span>TÜM ERİŞİLEBİLİR MODÜLLER</span><h2>Çalışma Alanları</h2></div><LayoutGrid size={20}/></div>
   <label className="ky-pro-search ky-pro-home-search"><Search size={18}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Modül ara..." aria-label="Modüllerde ara"/></label>
   <div className="ky-pro-home-modules">{visible.map((m,index)=>{
     const tabs=getVisibleModuleTabs(m),first=getVisibleModuleTabs(m)[0];return <button key={m.key} type="button" style={{"--pro-card-shade":index%5}} onClick={()=>first&&goModule(m.key,first[0])}>
       <span className="ky-pro-home-module-icon"><ErpIcon name={m.icon||"dashboard"} size={22}/></span><span><b>{m.label}</b><small>{tabs.length} gerçek ERP işlemi</small></span><ChevronRight size={18}/>
     </button>;
   })}</div>
   {!visible.length?<p className="ky-pro-no-results">Aramanıza uygun modül bulunamadı.</p>:null}
   <footer className="ky-pro-home-note">Tüm işlemler sunucudaki mevcut kullanıcı ve firma yetkileriyle açılır. Kullanıcı yetkisi olmayan işlem gösterilmez.</footer>
 </main>;
}


function ProWorkspaceToolbar({allowed,onOpenModuleMenu}){
 const [currentPath,setCurrentPath]=useState(location.pathname);
 useEffect(()=>{
   const sync=()=>setCurrentPath(location.pathname);
   window.addEventListener("popstate",sync);
   window.addEventListener("kyerp:route-change",sync);
   return()=>{window.removeEventListener("popstate",sync);window.removeEventListener("kyerp:route-change",sync)};
 },[]);
 const relativePath=currentPath.startsWith(PRO_PREFIX+"/")?currentPath.slice(PRO_PREFIX.length+1):"";
 const [rawModule,rawTab]=relativePath.split("/");
 const moduleKey=decodeRoutePart(rawModule);
 const tabKey=decodeRoutePart(rawTab);
 const module=allowed.find(item=>item.key===moduleKey);
 const tabs=module?getModuleTabs(module).filter(tab=>Array.isArray(tab)&&tab[0]&&getVisibleModuleTabs(module).some(visible=>visible[0]===tab[0])):[];
 const currentTab=tabs.find(tab=>tab[0]===tabKey)||tabs[0];
 if(!module||!currentTab)return null;
 return <nav className="ky-pro-module-context" data-module={module.key} aria-label="Mobil modül sekmeleri">
   <div><small>ÇALIŞMA ALANI</small><strong>{module.label}</strong></div>
   <button type="button" className="ky-pro-module-select ky-pro-current-tab" aria-haspopup="dialog" onClick={()=>onOpenModuleMenu(module.key)}><span>{currentTab[1]}</span><ChevronRight size={18}/></button>
 </nav>;
}

function ProDock({onSecurity,securityActive,securityPending,onCompanies,companiesActive,onHomeSelected,allowed,homeActive,menuOpen,onOpenMenu}){
 const {user}=useAuth();
 const [currentPath,setCurrentPath]=useState(location.pathname);
 const owner=OWNER_ROLES.has(String(user?.role||"").toUpperCase());
 useEffect(()=>{
   const sync=()=>setCurrentPath(location.pathname);
   window.addEventListener("popstate",sync);
   window.addEventListener("kyerp:route-change",sync);
   return()=>{window.removeEventListener("popstate",sync);window.removeEventListener("kyerp:route-change",sync)};
 },[]);
 const onHome=useCallback(()=>{
   onHomeSelected?.();
   if(location.pathname!==PRO_PREFIX+"/")history.pushState({},"",PRO_PREFIX+"/");
   window.dispatchEvent(new PopStateEvent("popstate"));
 },[onHomeSelected]);
 const module=allowed.find(m=>m.key==="muhasebe")||allowed.find(m=>m.key!=="ana-sayfa");
 const analysisTab=module&&getVisibleModuleTabs(module).find(tab=>/ozet|analiz|rapor|dashboard/i.test(tab[0]));
 const onAnalysis=()=>{if(module&&analysisTab)goModule(module.key,analysisTab[0]);};
 const security=onSecurity;
 const isAnalytic=Boolean(module&&analysisTab&&!homeActive&&!securityActive&&!companiesActive&&currentPath===PRO_PREFIX+"/"+encodeURIComponent(module.key)+"/"+encodeURIComponent(analysisTab[0]));
 const modulesActive=menuOpen||(!homeActive&&!securityActive&&!companiesActive&&!isAnalytic);
 return <>
   <header className="ky-pro-header"><div className="ky-pro-brand"><span className="ky-pro-mark">KY</span><div><strong>KY ERP <em>PRO</em></strong><small>{owner?"Sistem Sahibi · Tam Yönetim":String(user?.role||"").toUpperCase()==="COMPANY_ADMIN"?"Firma Sahibi · Kendi Firması":"Yetkili ERP Kullanıcısı"} · {PRO_REVISION}</small></div></div>
    <button type="button" className="ky-pro-header-action" onClick={security}><ShieldCheck size={18}/>Güvenlik</button></header>
   <nav className="ky-pro-dock" aria-label="KY ERP PRO ana gezinmesi">
     <button type="button" className={homeActive?"is-active":""} aria-current={homeActive?"page":undefined} onClick={onHome}><House size={23}/><span>Ana Sayfa</span></button>
     <button type="button" className={securityActive?"is-active":""} aria-current={securityActive?"page":undefined} onClick={security}><ShieldCheck size={23}/><span>Güvenlik</span>{securityPending?<i className="ky-pro-security-wake" aria-label="Yeni güvenlik bildirimi">Yeni</i>:null}</button>
     <button type="button" className={`ky-pro-dock-main${modulesActive?" is-active":""}`} onClick={onOpenMenu} aria-haspopup="dialog" aria-expanded={menuOpen}><LayoutGrid size={24}/><span>Modüller</span></button>
     <button type="button" className={isAnalytic?"is-active":""} aria-current={isAnalytic?"page":undefined} onClick={onAnalysis} disabled={!analysisTab}><ChartNoAxesCombined size={23}/><span>Analiz</span></button>
     {owner?<button type="button" className={companiesActive?"is-active":""} aria-current={companiesActive?"page":undefined} onClick={onCompanies}><Building2 size={23}/><span>Firmalar</span></button>
       :<button type="button" onClick={onOpenMenu}><UserRound size={23}/><span>Menü</span></button>}
   </nav>
   <div className="ky-pro-sr-only" role="status" aria-live="polite">İşlemler mevcut KY ERP rol ve firma yetkileriyle korunur.</div>
 </>;
}
function ProApplication(){return <ActiveCompanyProvider><ProApplicationContent/></ActiveCompanyProvider>}
function ProApplicationContent(){
 const {user,isAuthenticated,loading}=useAuth();
 const navigation=useCanonicalModuleNavigation();
 const allowed=navigation.visibleModules;
 const [home,setHome]=useState(()=>location.pathname===PRO_PREFIX||location.pathname===PRO_PREFIX+"/");
 const [securityOpen,setSecurityOpen]=useState(()=>new URLSearchParams(location.search).get("security")==="1");
 const [companyOpen,setCompanyOpen]=useState(false);
 const [menuScope,setMenuScope]=useState(null);
 const [securityWakePending,setSecurityWakePending]=useState(false);
 const owner=OWNER_ROLES.has(String(user?.role||"").toUpperCase());
 const openSecurity=useCallback(()=>{setSecurityWakePending(false);setCompanyOpen(false);setSecurityOpen(true)},[]);
 const openCompanies=useCallback(()=>{setSecurityOpen(false);setCompanyOpen(true)},[]);
 const openCompanyModule=useCallback((module,tab)=>{goModule(module,tab);setCompanyOpen(false);setSecurityOpen(false)},[]);
 const [loginRequested,setLoginRequested]=useState(()=>new URLSearchParams(location.search).get("workspace")==="1");
 const [loginEverOpened,setLoginEverOpened]=useState(loginRequested);
 const wasAuthenticated=useRef(isAuthenticated);
 useEffect(()=>{
   if(isAuthenticated&&!wasAuthenticated.current){
     // A just-approved phone login must enter ERP immediately, not reopen approvals.
     setSecurityOpen(false);setLoginRequested(false);
   }
   wasAuthenticated.current=isAuthenticated;
 },[isAuthenticated]);
 useEffect(()=>{if(loginRequested)setLoginEverOpened(true)},[loginRequested]);
 const [workspaceMounted,setWorkspaceMounted]=useState(!home);
 useEffect(()=>{if(!home)setWorkspaceMounted(true)},[home]);
 useEffect(()=>{const update=()=>{setHome(location.pathname===PRO_PREFIX||location.pathname===PRO_PREFIX+"/");setSecurityOpen(false);setCompanyOpen(false)};window.addEventListener("popstate",update);return()=>window.removeEventListener("popstate",update)},[]);
 useEffect(()=>{
   const onPush=(event)=>{if(event.data?.type==="KYERP_SECURITY_PUSH_WAKE")setSecurityWakePending(true);if(event.data?.type==="KYERP_SECURITY_OPEN_APPROVAL"){setLoginRequested(false);openSecurity()}};
   navigator.serviceWorker?.addEventListener?.("message",onPush);
   const params=new URLSearchParams(location.search);
   if(params.has("security")||params.has("workspace")){params.delete("security");params.delete("workspace");const search=params.toString();history.replaceState(history.state,"",location.pathname+(search?"?"+search:"")+location.hash)}
   return()=>navigator.serviceWorker?.removeEventListener?.("message",onPush);
 },[openSecurity]);
 if(loading)return <div className="ky-pro-loading"><span className="ky-pro-loading-icon">KY</span><strong>KY ERP PRO</strong><p>Güvenli oturum ve yetkiler kontrol ediliyor...</p></div>;
 if(!isAuthenticated)return <div className="ky-pro-app ky-pro-device-mode">
   <header className="ky-pro-header"><div className="ky-pro-brand"><span className="ky-pro-mark">KY</span><div><strong>KY ERP <em>PRO</em></strong><small>PC · Tablet · Telefon · {PRO_REVISION}</small></div></div>
    <button className="ky-pro-header-action" type="button" onClick={()=>setLoginRequested(v=>!v)}>{loginRequested?"Onaylara Dön":"ERP Girişi"}</button></header>
   <div className="ky-pro-content" hidden={loginRequested}><SecurityCenter/></div>
   {loginEverOpened?<div className="ky-pro-content ky-pro-login" hidden={!loginRequested}>
      <LoginPage onClose={()=>setLoginRequested(false)}/>
    </div>:null}
   <nav className="ky-pro-dock" aria-label="KY ERP PRO güvenli giriş gezinmesi">
    <button type="button" className={!loginRequested?"is-active":""} onClick={()=>setLoginRequested(false)}><ShieldCheck size={24}/><span>Onaylar</span></button>
    <button type="button" className={loginRequested?"is-active":""} onClick={()=>setLoginRequested(true)}><House size={24}/><span>ERP'ye Giriş</span></button>
   </nav>
  </div>;
 return <div className="ky-pro-app" data-role={String(user?.role||"")}>
  <div className="ky-pro-content" hidden={!securityOpen}>{securityOpen?<SecurityCenter/>:null}</div>
  <div className="ky-pro-content" hidden={!companyOpen}>{companyOpen&&owner?<ProCompanyCenter onOpenModule={openCompanyModule} onClose={()=>setCompanyOpen(false)}/>:null}</div>
  <div className="ky-pro-content" hidden={securityOpen||companyOpen||!home}><ProHome allowed={allowed} onSecurity={openSecurity} onCompanies={openCompanies}/></div>
  {workspaceMounted?<div className="ky-pro-workspace-toolbar" hidden={securityOpen||companyOpen||home}><ProWorkspaceToolbar allowed={allowed} onOpenModuleMenu={setMenuScope}/></div>:null}
  {workspaceMounted?<div className="ky-pro-workspace-content" hidden={securityOpen||companyOpen||home}><Suspense fallback={<div className="ky-pro-loading"><strong>ERP modülleri yükleniyor...</strong></div>}><LazyWorkspace navigation={navigation}/></Suspense></div>:null}
  <ProDock allowed={allowed} menuOpen={menuScope!==null} onOpenMenu={()=>setMenuScope("")} homeActive={home&&!securityOpen&&!companyOpen} onSecurity={openSecurity} securityActive={securityOpen} securityPending={securityWakePending} onCompanies={openCompanies} companiesActive={companyOpen} onHomeSelected={()=>{setSecurityOpen(false);setCompanyOpen(false)}}/>
  {menuScope!==null?<ModuleChooser key={menuScope||"all"} scope={menuScope} allowed={allowed} onClose={()=>setMenuScope(null)}/>:null}
 </div>;
}
installAndroidRuntimeBridge();
installPersistedAuthBootstrap();
createRoot(document.getElementById("root")).render(<React.StrictMode><AuthProvider><ProApplication/></AuthProvider></React.StrictMode>);
