import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useActiveCompany } from "./context/ActiveCompanyContext";
import { useAuth } from "./context/AuthContext";
import LoginPage from "./pages/LoginPage";
import HomeDashboard from "./pages/HomeDashboard";
import "./styles/secure-launch.css";
import MuhasebePage from "./pages/modules/MuhasebePage";
import { isDynamicImportError, lazyWithRetry, openFreshFrontendVersion, tryRecoverStaleChunk } from "./utils/lazyWithRetry";
import { MODULES, findModule, findTab, getInitialRoute, getModuleTabs } from "./app/moduleRegistry";
import { useWorkspaceTabs } from "./hooks/useWorkspaceTabs";
import { roleModules } from "./app/roleModuleNavigation";
import { useDisplayPreferences } from "./hooks/useDisplayPreferences";
import { getSystemSentinelAccess } from "./services/systemSentinelApi";
import AppShellV3 from "./layouts/AppShellV3";
import CanonicalTaskNavigator from "./components/erp/CanonicalTaskNavigator";
import Model360Host from "./components/shared/Model360Host";

const AdminPage = lazyWithRetry(() => import("./pages/modules/AdminPage"), "admin-v3");
const IkAuditPersonnelPage = lazyWithRetry(() => import("./pages/modules/ik/audit/IkAuditPersonnelPage"), "ik-audit-personnel-v1");
const IkFinancePage = lazyWithRetry(() => import("./pages/modules/ik/monthly/IkFinancePage"), "ik-finance-v1");
const DailyHrWorkspace = lazyWithRetry(() => import("./pages/modules/ik/DailyHrWorkspace"), "daily-hr-workspace-v1");
const PdksPage = lazyWithRetry(() => import("./pages/modules/PdksPage"), "pdks-v1");
const UretimPage = lazyWithRetry(() => import("./pages/modules/UretimPage"), "uretim-v3");
const BoyahanePage = lazyWithRetry(() => import("./pages/modules/BoyahanePage"), "boyahane-v3");
const DesenPage = lazyWithRetry(() => import("./pages/modules/DesenPage"), "desen-v3");
const EBelgeCenterPage = lazyWithRetry(() => import("./pages/modules/muhasebe/EBelgeCenterPage"), "e-belge-center-v1");
const AiAssistantPage = lazyWithRetry(() => import("./pages/modules/AiAssistantPage"), "asistan-v3");
const CommunicationHubPage = lazyWithRetry(() => import("./pages/modules/CommunicationHubPage"), "communication-hub-v1");
const ComplianceCenterPage = lazyWithRetry(() => import("./pages/modules/compliance/ComplianceCenterPage"), "compliance-center-v1");
const SystemSentinelPage = lazyWithRetry(() => import("./pages/modules/SystemSentinelPage"), "system-sentinel-v1");

const MODULE_LOADERS = {
  muhasebe: () => Promise.resolve({ default: MuhasebePage }),
  admin: () => import("./pages/modules/AdminPage"),
  depolama: () => import("./pages/modules/AdminPage"),
  ik: () => Promise.all([
    import("./pages/modules/ik/monthly/IkFinancePage"),
    import("./pages/modules/ik/audit/IkAuditPersonnelPage"),
  ]),
  "gunluk-operasyon": () => import("./pages/modules/ik/DailyHrWorkspace"),
  pdks: () => import("./pages/modules/PdksPage"),
  desen: () => import("./pages/modules/DesenPage"),
  uretim: () => import("./pages/modules/UretimPage"),
  boyahane: () => import("./pages/modules/BoyahanePage"),
  "e-belge": () => import("./pages/modules/muhasebe/EBelgeCenterPage"),
  iletisim: () => import("./pages/modules/CommunicationHubPage"),
  asistan: () => import("./pages/modules/AiAssistantPage"),
  compliance: () => import("./pages/modules/compliance/ComplianceCenterPage"),
  "sistem-merkezi": () => import("./pages/modules/SystemSentinelPage"),
};

const IK_AUDIT_TABS = [["personel-kartlari", "Personel Kartları", "users"]];
const PDKS_AUDIT_TABS = [
  ["ana-ekran", "Ana Ekran", "dashboard"],
  ["giris-cikislar", "Giriş / Çıkışlar", "takvim"],
  ["puantaj", "Puantaj", "takvim"],
  ["puantaj-sonuclari", "Puantaj Sonuçları", "raporlar"],
  ["calisma-tarihi", "Çalışma Tarihi", "takvim"],
  ["raporlar", "Raporlar", "raporlar"],
  ["denetim-yillik-temp", "Yıllık TEMP / Denetim", "file-check"],
];

function preloadModule(moduleKey) {
  MODULE_LOADERS[moduleKey]?.().catch(() => {});
}

function resolveLabel(moduleKey, tabKey) {
  if (moduleKey === "ik" && tabKey === "personel-kartlari") return "Personel Kartları";
  const module = findModule(moduleKey);
  return findTab(module, tabKey)?.[1] || module?.label || "Ekran";
}

function normalizeRoute(route, visibleModules) {
  const permittedModule = visibleModules.find((item) => item.key === route.moduleKey) || visibleModules[0];
  if (!permittedModule) return null;
  const permittedTab = findTab(permittedModule, route.tabKey) || getModuleTabs(permittedModule)[0];
  return { moduleKey: permittedModule.key, tabKey: permittedTab?.[0] || "" };
}

const PRO_MOBILE_PREFIX="/guvenlik/pro";
function pathForCanonicalModule(pathname){
  if(pathname===PRO_MOBILE_PREFIX)return "/";
  if(pathname.startsWith(PRO_MOBILE_PREFIX+"/"))return pathname.slice(PRO_MOBILE_PREFIX.length)||"/";
  return pathname;
}
function updateBrowserPath(route, replace = false) {
  const prefix=window.location.pathname===PRO_MOBILE_PREFIX||window.location.pathname.startsWith(PRO_MOBILE_PREFIX+"/")?PRO_MOBILE_PREFIX:"";
  const nextPath = `${prefix}/${route.moduleKey}/${route.tabKey}`;
  if (window.location.pathname === nextPath) return;
  // Model QR survives login and initial workspace route normalization.
  const qr = new URLSearchParams();
  for (const value of new URLSearchParams(window.location.search).getAll("modelId")) qr.append("modelId", value);
  window.history[replace ? "replaceState" : "pushState"]({}, "", nextPath + (qr.size ? "?" + qr.toString() : ""));
  // pushState/replaceState do not emit popstate: keep the PRO mobile tab selector in sync.
  if (prefix) window.dispatchEvent(new CustomEvent("kyerp:route-change", { detail: route }));
}

function LoadingCard({ title = "Ekran yükleniyor" }) {
  return <div className="content-card module-loading-card"><h3>{title}</h3><p>Lütfen bekleyin...</p></div>;
}

function SecureLaunchScreen() {
  return (
    <main className="ky-secure-launch" aria-live="polite">
      <section className="ky-secure-launch-card">
        <div className="ky-secure-launch-logo">KY</div>
        <span className="ky-secure-launch-kicker">KY ERP SECURE LAUNCH</span>
        <h1>Güvenli çalışma alanı hazırlanıyor</h1>
        <p>Oturum, güvenlik politikası ve çalışma alanı kontrolleri tamamlanıyor.</p>
        <div className="ky-secure-launch-checks">
          <div><span>1</span><b>Oturum kontrolü</b><em>Kontrol</em></div>
          <div><span>2</span><b>Güvenlik politikası</b><em>Kontrol</em></div>
          <div><span>3</span><b>Çalışma alanı</b><em>Hazırlanıyor</em></div>
        </div>
        <div className="ky-secure-launch-scan" aria-hidden="true" />
      </section>
    </main>
  );
}

class ModuleErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, recoveryKey: 0 };
  }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) {
    console.error("KY ERP V3 module render error", error, info);
    tryRecoverStaleChunk(error);
  }
  render() {
    if (!this.state.error) return <React.Fragment key={this.state.recoveryKey}>{this.props.children}</React.Fragment>;
    const errorCode = String(this.state.error?.code || "").trim();
    const chunkError = isDynamicImportError(this.state.error);
    return (
      <div className="content-card module-error-card">
        <h3>Ekran şu anda açılamıyor</h3>
        <p>{chunkError ? "Uygulama sürümü değiştiği için bir dosya yüklenemedi. Güncel sürüme geçebilirsiniz." : "Ekran işleminde beklenmeyen bir hata oluştu. Tekrar Dene işe yaramazsa ekranı yenileyin."}</p>
        {errorCode ? <small>Hata kodu: {errorCode}</small> : null}
        <button type="button" className="primary-btn" onClick={() => openFreshFrontendVersion()}>{chunkError ? "Güncel Sürümü Yükle" : "Ekranı Yenile"}</button>
        <button type="button" onClick={() => this.setState((current) => ({ error: null, recoveryKey: current.recoveryKey + 1 }))}>Ekranı Tekrar Dene</button>
      </div>
    );
  }
}

export default function AppV3() {
  const { user, loading: authLoading, isAuthenticated, hasModule, logout } = useAuth();
  const { companies, activeCompany, activeCompanySlug, setActiveCompanySlug } = useActiveCompany();
  const displayPreferences = useDisplayPreferences();
  const keepModuleMenuExpanded = displayPreferences.effectiveMode === "pc";
  const [moduleMenuOpen, setModuleMenuOpen] = useState(() => keepModuleMenuExpanded);
  const [moduleActionContext, setModuleActionContext] = useState({});
  const [sentinelAccess, setSentinelAccess] = useState(null);

  const isAuditAccount = useMemo(() => {
    const username = String(user?.username || "").trim().toLocaleLowerCase("tr-TR");
    const role = String(user?.role || "").trim().toUpperCase();
    return role === "DENETIM" || username === "denetim" || String(user?.hrScope || "").toUpperCase() === "AUDIT";
  }, [user]);

  const sentinelOwner = String(user?.role || "").trim().toUpperCase().replace(/İ/g, "I") === "SUPER_ADMIN";

  useEffect(() => {
    if (!isAuthenticated) { setSentinelAccess(null); return undefined; }
    let active = true;
    getSystemSentinelAccess()
      .then((data) => { if (active) setSentinelAccess(data || { hasAccess: false }); })
      .catch(() => { if (active) setSentinelAccess({ hasAccess: false }); });
    return () => { active = false; };
  }, [isAuthenticated, user?.id]);

  const visibleModules = useMemo(() => {
    let allowed = MODULES.filter((item) => item.key === "ana-sayfa" ? false : item.key === "sistem-merkezi"
      ? Boolean(sentinelOwner || sentinelAccess?.hasAccess)
      : hasModule(item.permissionKey));
    // Ana sayfa yalnız en az bir gerçek modül yetkisi olan kullanıcıya gösterilir.
    if (allowed.length) allowed = [MODULES.find((item) => item.key === "ana-sayfa"), ...allowed].filter(Boolean);
    allowed = roleModules(allowed, user?.role);
    if (!isAuditAccount) return allowed;
    allowed = allowed.filter((item) => !["admin", "asistan"].includes(item.key));
    return allowed.map((item) => {
      if (item.key === "ik") return { ...item, groups: [{ label: "Personel", tabs: IK_AUDIT_TABS }], tabs: undefined, hiddenTabs: [] };
      if (item.key === "pdks") return { ...item, groups: [{ label: "PDKS Denetim", tabs: PDKS_AUDIT_TABS }], tabs: undefined, hiddenTabs: [] };
      return item;
    });
  }, [hasModule, isAuditAccount, sentinelAccess?.hasAccess, sentinelOwner, user?.role]);

  const initialRoute = useMemo(() => {
    const requested = getInitialRoute(pathForCanonicalModule(window.location.pathname));
    return normalizeRoute(requested, visibleModules) || requested;
  }, [visibleModules]);

  const resolveWorkspaceLabel = useCallback((moduleKey,tabKey)=>{
    const module=visibleModules.find((item)=>item.key===moduleKey);
    return findTab(module,tabKey)?.[1] || resolveLabel(moduleKey,tabKey);
  },[visibleModules]);

  const {
    tabs: workspaceTabs,
    activeRoute,
    activeId,
    openTab: openWorkspaceTab,
    activateTab: activateWorkspaceRoute,
    closeTab: closeWorkspaceTab,
    closeAllTabs: closeAllWorkspaceTabs,
    replaceActiveRoute,
  } = useWorkspaceTabs(initialRoute, resolveWorkspaceLabel);

  const activeModule = visibleModules.find((item) => item.key === activeRoute.moduleKey) || visibleModules[0];
  const activeTab = findTab(activeModule, activeRoute.tabKey)?.[0] || getModuleTabs(activeModule)[0]?.[0] || "";

  const selectableCompanies = useMemo(() => {
    const activeRows = companies.filter((item) => item?.isActive !== false);
    return activeRows.length ? activeRows : companies;
  }, [companies]);

  const normalizedCompany = useMemo(() => {
    if (!companies.length) return activeCompany || null;
    const raw = String(activeCompanySlug || "").trim().toLocaleLowerCase("tr-TR");
    return companies.find((item) => [item?.id, item?.slug, item?.name].map((value) => String(value || "").toLocaleLowerCase("tr-TR")).includes(raw))
      || companies.find((item) => item?.isActive !== false)
      || companies[0]
      || null;
  }, [activeCompany, activeCompanySlug, companies]);

  useEffect(() => {
    if (!normalizedCompany?.slug || normalizedCompany.slug === activeCompanySlug) return;
    setActiveCompanySlug(normalizedCompany.slug);
  }, [activeCompanySlug, normalizedCompany, setActiveCompanySlug]);

  useEffect(() => {
    if (!isAuthenticated || !visibleModules.length) return;
    const normalized = normalizeRoute(activeRoute, visibleModules);
    if (!normalized) return;
    if (normalized.moduleKey !== activeRoute.moduleKey || normalized.tabKey !== activeRoute.tabKey) {
      replaceActiveRoute(normalized.moduleKey, normalized.tabKey);
      updateBrowserPath(normalized, true);
    }
  }, [activeRoute, isAuthenticated, replaceActiveRoute, visibleModules]);

  useEffect(() => {
    const onPopState = () => {
      const requested = getInitialRoute(pathForCanonicalModule(window.location.pathname));
      const normalized = normalizeRoute(requested, visibleModules);
      if (normalized) replaceActiveRoute(normalized.moduleKey, normalized.tabKey);
      setModuleMenuOpen(keepModuleMenuExpanded);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [keepModuleMenuExpanded, replaceActiveRoute, visibleModules]);

  useEffect(() => {
    setModuleMenuOpen(keepModuleMenuExpanded);
  }, [keepModuleMenuExpanded]);

  useEffect(() => {
    const onKeyDown = (event) => { if (event.key === "Escape") setModuleMenuOpen(false); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !activeRoute.moduleKey || !activeRoute.tabKey) return;
    updateBrowserPath(activeRoute, true);
  }, [activeRoute, isAuthenticated]);

  useEffect(() => {
    window.requestAnimationFrame(() => document.querySelector(".shell-v3-workspace")?.scrollTo({ top: 0, left: 0, behavior: "auto" }));
  }, [activeRoute]);

  const openTab = useCallback((moduleKey, tabKey, options = {}) => {
    const module = visibleModules.find((item) => item.key === moduleKey);
    if (!module) return;
    const nextTab = findTab(module, tabKey)?.[0] || getModuleTabs(module)[0]?.[0];
    if (!nextTab) return;
    preloadModule(moduleKey);
    if (options.actionContext) {
      setModuleActionContext({ ...options.actionContext, targetModule: moduleKey, targetTab: nextTab, nonce: String(Date.now()) });
    } else setModuleActionContext({});
    const next = openWorkspaceTab(moduleKey, nextTab);
    updateBrowserPath(next);
    setModuleMenuOpen(keepModuleMenuExpanded);
  }, [keepModuleMenuExpanded, openWorkspaceTab, visibleModules]);

  const toggleModuleMenu = useCallback((moduleKey) => {
    const module = visibleModules.find((item) => item.key === moduleKey);
    if (!module) return;
    preloadModule(moduleKey);
    if (activeModule?.key === moduleKey) {
      setModuleMenuOpen((current) => !current);
      return;
    }
    const nextTab = getModuleTabs(module)[0]?.[0];
    if (!nextTab) return;
    const next = openWorkspaceTab(moduleKey, nextTab);
    updateBrowserPath(next);
    setModuleMenuOpen(true);
  }, [activeModule?.key, openWorkspaceTab, visibleModules]);

  const activateWorkspaceTab = useCallback((item) => {
    activateWorkspaceRoute(item);
    updateBrowserPath(item);
    setModuleMenuOpen(keepModuleMenuExpanded);
  }, [activateWorkspaceRoute, keepModuleMenuExpanded]);

  function renderPage() {
    const sharedProps = {
      activeMainCompany: normalizedCompany,
      moduleActionContext,
      openModule: (moduleKey, options = {}) => openTab(moduleKey, options.tabKey, options),
    };
    if (activeModule?.key === "ana-sayfa") return <HomeDashboard modules={visibleModules} user={user} {...sharedProps} />;
    if (activeModule?.key === "muhasebe") return <MuhasebePage activeTab={activeTab} {...sharedProps} />;

    const eBelgeView = {
      "genel-bakis": "overview",
      "olustur": "create-hub",
      "ai-center": "smart-center",
      "gelen-belgeler": "incoming",
      "giden-belgeler": "outgoing",
      "gelen-faturalar": "incoming-invoices",
      "okunmamis-faturalar": "unread-invoices",
      "okunmamis-irsaliyeler": "unread-dispatches",
      "giden-faturalar": "outgoing-invoices",
      "earchive-out": "outgoing-archive",
      "muhasebe-onayi": "review-documents",
      "eksik-orijinaller": "missing-originals",
      "earchive-drafts": "archive-drafts",
      "earchive-cancel": "archive-cancel",
      "dosya-kutusu": "file-inbox",
      "other-docs": "other-documents",
      "responses": "responses",
      "send-queue": "send-queue",
      "reports": "reports",
      "directory": "directory",
      "gelen-irsaliyeler": "incoming-dispatches",
      "giden-irsaliyeler": "outgoing-dispatches",
      "belge-havuzu": "pool",
      "belgeleri-al": "receive",
      "fatura-taslaklari": "invoice-drafts",
      "irsaliye-taslaklari": "dispatch-drafts",
      "eslestirmeler": "matching",
      "onay-sorunlar": "issues",
      "is-akislari": "workflow",
      "arsiv-cikti": "archive",
      "gorsel-sablonlar": "visual-templates",
      "entegrasyonlar": "integrations",
    }[activeTab];
    if (activeModule?.key === "e-belge" && eBelgeView) return <EBelgeCenterPage key={normalizedCompany?.slug || normalizedCompany?.id || "no-company"} {...sharedProps} initialView={eBelgeView} />;

    if (activeModule?.key === "desen") return <DesenPage activeTab={activeTab} {...sharedProps} />;
    if (activeModule?.key === "boyahane") return <BoyahanePage activeTab={activeTab} {...sharedProps} />;
    if (activeModule?.key === "ik") {
      if (isAuditAccount) return <IkAuditPersonnelPage />;
      return <IkFinancePage activeTab={activeTab} {...sharedProps} />;
    }
    if (activeModule?.key === "gunluk-operasyon") return <DailyHrWorkspace activeTab={activeTab} {...sharedProps} />;
    if (activeModule?.key === "pdks") return <PdksPage activeTab={activeTab} isAuditAccount={isAuditAccount} {...sharedProps} />;
    if (activeModule?.key === "uretim") return <UretimPage activeTab={activeTab} {...sharedProps} />;
    if (activeModule?.key === "iletisim") return <CommunicationHubPage activeTab={activeTab} {...sharedProps} />;
    if (activeModule?.key === "asistan") return <AiAssistantPage {...sharedProps} />;
    if (activeModule?.key === "compliance") return <ComplianceCenterPage activeTab={activeTab} {...sharedProps} />;
    if (activeModule?.key === "sistem-merkezi") return <SystemSentinelPage {...sharedProps} />;
    if (["depolama", "admin"].includes(activeModule?.key)) return <AdminPage activeTab={activeTab} {...sharedProps} />;
    return <div className="content-card module-error-card"><h3>Ekran bulunamadı</h3><p>Bu modül için geçerli bir çalışma ekranı tanımlı değil.</p></div>;
  }

  if (authLoading) return <SecureLaunchScreen />;
  if (!isAuthenticated) return <LoginPage />;

  if (!visibleModules.length) {
    return <div className="content-card module-error-card" style={{ margin: 24 }}><h3>Modül yetkisi tanımlı değil</h3><p>Sistem yöneticisi kullanıcı yetkilerini güncellemelidir.</p></div>;
  }

  return (
    <AppShellV3
      modules={visibleModules}
      activeModule={activeModule}
      activeTab={activeTab}
      tabs={workspaceTabs}
      activeTabId={activeId}
      companies={selectableCompanies}
      activeCompanySlug={normalizedCompany?.slug || activeCompanySlug}
      user={user}
      displayPreferences={displayPreferences}
      mobileMenuOpen={moduleMenuOpen}
      onToggleModuleMenu={toggleModuleMenu}
      onOpenTab={(moduleKey, tabKey) => openTab(moduleKey, tabKey)}
      onActivateWorkspaceTab={activateWorkspaceTab}
      onCloseWorkspaceTab={closeWorkspaceTab}
      onCloseAllWorkspaceTabs={closeAllWorkspaceTabs}
      onCompanyChange={setActiveCompanySlug}
      onOpenMobileMenu={() => setModuleMenuOpen(true)}
      onCloseMobileMenu={() => setModuleMenuOpen(false)}
      onLogout={logout}
    >
      <CanonicalTaskNavigator
        module={activeModule}
        activeTab={activeTab}
        user={user}
        onSelect={(tabKey) => openTab(activeModule?.key, tabKey)}
      />
      <ModuleErrorBoundary>
        <Suspense fallback={<LoadingCard />}>{renderPage()}</Suspense>
      </ModuleErrorBoundary>
      <Model360Host activeMainCompany={normalizedCompany} openModule={(moduleKey,options={})=>openTab(moduleKey,options.tabKey,options)}/>
    </AppShellV3>
  );
}
