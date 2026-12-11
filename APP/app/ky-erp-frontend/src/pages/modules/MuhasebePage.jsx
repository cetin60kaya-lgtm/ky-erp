import { useEffect, useMemo, useRef, useState } from "react";
import PricingWorkspace from "./muhasebe/PricingWorkspace";
import CompaniesCurrentWorkspace from "./muhasebe/CompaniesCurrentWorkspace";
import CustomerDocumentsWorkspace from "./muhasebe/CustomerDocumentsWorkspace";
import FinanceOperationsWorkspace from "./muhasebe/FinanceOperationsWorkspace";
import FinancialControlWorkspace from "./muhasebe/FinancialControlWorkspace";
import MailAccountingWorkspace from "./muhasebe/MailAccountingWorkspace";
import InvoiceMailReconciliationCenter from "./muhasebe/InvoiceMailReconciliationCenter";
import ManagementOverviewWorkspace from "./muhasebe/ManagementOverviewWorkspace";
import QuickCompanyCreateDialog from "./muhasebe/QuickCompanyCreateDialog";
import SupplierDocumentsWorkspace from "./muhasebe/SupplierDocumentsWorkspace";
import { useAccountingLiveSync } from "../../services/accountingLiveSync";
import { useAuth } from "../../context/AuthContext";
import "./muhasebe/muhasebeModule.css";
import "./muhasebe/supplierInventoryWorkspace.css";
import "./muhasebe/accountingWorkspaceCore.css";

export const MUHASEBE_TABS = [
  { key: "yonetim-ozeti", title: "Yönetim Özeti", description: "Nakit, cari, KDV, belge ve yaklaşan işlemleri tek ekranda izleyin." },
  { key: "firma-kartlari", title: "Firmalar & Cari", description: "Müşteri ve tedarikçi kartlarını, cari bakiyeyi ve firma muhasebe tanımlarını yönetin." },
  { key: "tedarikci-faturalar", title: "Tedarikçi / Alış Belgeleri", description: "Gelen irsaliye ve faturaları gider, KDV, stok, LOT ve cari sonucuyla yönetin." },
  { key: "musteri-belgeleri", title: "Müşteri / Satış Belgeleri", description: "Müşteri irsaliyesinden bizim irsaliye ve kesilen faturaya kadar satış zincirini izleyin." },
  { key: "fiyatlandirma", title: "Fiyatlandırma", description: "Mevcut model kartından fiyat işi, taslak fiyat geçmişi ve salt okunur mail kaynakları." },
  { key: "fatura-mail-mutabakat", title: "Fatura Mail & Mutabakat", description: "HKN/DDM PDF gönderimi, haftalık müşteri Excel listesi, ödemeye alınan ve eksik faturaların takibi." },
  { key: "finans-islemleri", title: "Finans İşlemleri", description: "Ödeme, tahsilat, çek, ödeme planı, banka, kasa ve defter hareketlerini yönetin." },
  { key: "mail-ekstre", title: "Ekstre & Mutabakat", description: "Cari ekstre, dönem mutabakatı, alıcı ve gönderim durumunu tek alanda yönetin." },
  { key: "mali-kontrol", title: "Mali Kontrol & Raporlar", description: "Gelir-gider, kâr-zarar, KDV ve muhasebe raporlarını tek finansal gerçekten inceleyin." },
];

function ControlledEmptyState({ requestedTab, goTab }) {
  return <section className="accounting-empty" role="status"><strong>Bu muhasebe görünümü bulunamadı.</strong><span>{requestedTab ? `“${requestedTab}” bağlantısı artık kullanılmıyor.` : "Geçerli bir ekran seçin."}</span><button type="button" className="accounting-primary" onClick={() => goTab("yonetim-ozeti")}>Yönetim özetine dön</button></section>;
}

function normalizeActionContext(value) {
  if (!value) return undefined;
  if (typeof value === "object") return value;
  const params = new URLSearchParams(String(value).replace(/^\?/, ""));
  return Object.fromEntries(params.entries());
}

export default function MuhasebePage({ activeTab, activeMainCompany, openModule, moduleActionContext }) {
  const normalizedTab = activeTab || "yonetim-ozeti";
  const current = useMemo(() => MUHASEBE_TABS.find((tab) => tab.key === normalizedTab), [normalizedTab]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickCompanyOpen, setQuickCompanyOpen] = useState(false);
  const quickWrapRef = useRef(null);
  const reloadAll = () => setRefreshKey((value) => value + 1);
  const live = useAccountingLiveSync(activeMainCompany);
  const {user} = useAuth();
  const restrictedUser = !["SUPER_ADMIN","ADMIN","COMPANY_ADMIN"].includes(String(user?.role || "").toUpperCase());
  const liveLabel = { live: "Canlı", connecting: "Bağlanıyor…", offline: "Çevrimdışı", auth_error: restrictedUser ? "Kısıtlı erişim" : "Yetki hatası", api_error: "API hatası" }[live.status] || "Bağlantı durumu";
  const companyName = activeMainCompany?.name || activeMainCompany?.title || activeMainCompany?.slug || "Firma seçilmedi";

  useEffect(() => {
    const refreshFromCanonicalDocument = () => setRefreshKey((value) => value + 1);
    window.addEventListener("kyerp:accounting-refresh", refreshFromCanonicalDocument);
    window.addEventListener("kyerp:production-refresh", refreshFromCanonicalDocument);
    return () => { window.removeEventListener("kyerp:accounting-refresh", refreshFromCanonicalDocument); window.removeEventListener("kyerp:production-refresh", refreshFromCanonicalDocument); };
  }, []);

  useEffect(() => {
    setQuickOpen(false);
  }, [normalizedTab]);

  useEffect(() => {
    if (!quickOpen) return undefined;
    const closeOutside = (event) => {
      if (!quickWrapRef.current?.contains(event.target)) setQuickOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setQuickOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [quickOpen]);

  const goTab = (tabKey, actionContext) => {
    openModule?.("muhasebe", { tabKey, actionContext: normalizeActionContext(actionContext) });
  };

  const goFinance = (actionContext) => {
    setQuickOpen(false);
    goTab("finans-islemleri", actionContext);
  };

  const openEBelgeUpload = () => {
    setQuickOpen(false);
    openModule?.("e-belge", { tabKey: "belge-havuzu" });
  };

  const openEBelgeOverview = () => {
    setQuickOpen(false);
    openModule?.("e-belge", { tabKey: "genel-bakis" });
  };

  const openQuickCompany = () => {
    setQuickOpen(false);
    setQuickCompanyOpen(true);
  };

  const pageProps = { activeMainCompany, refreshKey, reloadAll, goTab, openModule, moduleActionContext };
  let content = null;
  if (!current) content = <ControlledEmptyState requestedTab={activeTab} goTab={goTab} />;
  else if (current.key === "yonetim-ozeti") content = <ManagementOverviewWorkspace {...pageProps} />;
  else if (current.key === "firma-kartlari") content = <CompaniesCurrentWorkspace {...pageProps} />;
  else if (current.key === "tedarikci-faturalar") content = <SupplierDocumentsWorkspace activeMainCompany={activeMainCompany} refreshKey={refreshKey} openModule={openModule} />;
  else if (current.key === "musteri-belgeleri") content = <CustomerDocumentsWorkspace activeMainCompany={activeMainCompany} refreshKey={refreshKey} openModule={openModule} moduleActionContext={moduleActionContext} />;
  else if (current.key === "fiyatlandirma") content = <PricingWorkspace {...pageProps} />;
  else if (current.key === "fatura-mail-mutabakat") content = <InvoiceMailReconciliationCenter activeMainCompany={activeMainCompany} refreshKey={refreshKey} moduleActionContext={moduleActionContext} openModule={openModule} />;
  else if (current.key === "finans-islemleri") content = <FinanceOperationsWorkspace {...pageProps} />;
  else if (current.key === "mail-ekstre") content = <MailAccountingWorkspace {...pageProps} />;
  else if (current.key === "mali-kontrol") content = <FinancialControlWorkspace {...pageProps} />;

  return (
    <main className="muhasebe-module-page">
      {current ? (
        <header className="accounting-page-header compact">
          <div><span className="accounting-eyebrow">Muhasebe · {companyName}</span><h1>{current.title}</h1><p>{current.description}</p></div>
          <div className="accounting-header-actions">
            <span className={`accounting-live-state ${live.status || "connecting"}`} title={live.error || undefined}>{liveLabel}</span>
            <button type="button" className="accounting-refresh" onClick={openEBelgeOverview}>e‑Belge Merkezi</button>
            {!restrictedUser && <div className="accounting-quick-wrap" ref={quickWrapRef}>
              <button type="button" className="accounting-primary" aria-expanded={quickOpen} onClick={() => setQuickOpen((value) => !value)}>+ Hızlı İşlem</button>
              {quickOpen ? (
                <div className="accounting-quick-menu" role="menu">
                  <button type="button" onClick={openQuickCompany}>Yeni Cari / Firma</button>
                  <button type="button" onClick={openEBelgeUpload}>Alış Belgesi</button>
                  <button type="button" onClick={() => { setQuickOpen(false); goTab("musteri-belgeleri"); }}>Satış Belgesi</button>
                  <button type="button" onClick={() => goFinance({ financeView: "daily", quick: "transaction" })}>Ödeme / Tahsilat</button>
                  <button type="button" onClick={() => goFinance({ financeView: "daily", quick: "cek" })}>Çek / Senet</button>
                  <button type="button" onClick={() => goFinance({ financeView: "planner" })}>Ödeme Planı</button>
                  <button type="button" onClick={() => goFinance({ financeView: "ledger" })}>Banka / Kasa / Defter</button>
                </div>
              ) : null}
            </div>}
            <button type="button" className="accounting-refresh" onClick={reloadAll}>Güncelle</button>
          </div>
        </header>
      ) : null}
      <div className="muhasebe-workbench" key={activeMainCompany?.slug || activeMainCompany?.id || "no-company"}>{content}</div>
      <QuickCompanyCreateDialog open={quickCompanyOpen} onClose={() => setQuickCompanyOpen(false)} onCreated={reloadAll} activeMainCompany={activeMainCompany} />
    </main>
  );
}
