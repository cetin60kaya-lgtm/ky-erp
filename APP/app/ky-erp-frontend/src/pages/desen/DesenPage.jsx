import DesenSourceOverview from "./DesenSourceOverview";
import { useState } from "react";
import "../modules/cleanWorkflow.css";
import "./desenWorkflow.css";
import "./desenCloud.css";
import "./desenFullscreenFix.css";
import "./desenWorkspace.css";
import DesenFolderSettingsBar from "./DesenFolderSettingsBar";
import DesenInboxUploadButton from "./DesenInboxUploadButton";
import DesenModelMasasi from "./DesenModelMasasi";
import DesenModeller from "./DesenModeller";
import YerlesimKalipPage from "./YerlesimKalipPage";
import DesenRaporlari from "./DesenRaporlari";

const SCREEN_COPY = {
  "desen-klasor-ayarlari": {
    title: "Desen Depolama Ayarları",
    description:
      "Desen dosyalarının gerçek depolama hedefini KY ERP File Hub üzerinden kontrol edin. Google Drive, Microsoft, yerel klasör veya NAS bölüm bazında seçilebilir.",
  },
  "desen-modeller": {
    title: "Desen Havuzu",
    description:
      "Tüm modelleri, baskı bölgelerini, kanalları, renk gruplarını ve Boyahane bağlantısını tek merkezden yönetin.",
  },
  "desen-yerlesim-is-akisi": {
    title: "Yerleşim / Kalıp",
    description:
      "Baskı bölgesi bazlı yerleşim ve kalıp işlerini teknik kuyrukta tamamlayın.",
  },
  "desen-raporlari": {
    title: "Kontrol & Rapor",
    description:
      "Desen hazırlık sürecini gerçek kayıtlar ve filtreli CSV çıktısıyla izleyin.",
  },
  "gelen-desenler": {
    title: "Gelen Desenler",
    description:
      "Drive kaynak indeksini, kart açma adaylarını ve ayrıca manuel R2 yüklemelerini tek ekranda izleyin.",
  },
};

function resolveScreenKey(activeTab) {
  return activeTab && SCREEN_COPY[activeTab] ? activeTab : "gelen-desenler";
}

function renderScreen(screenKey, activeMainCompany, inboxRevision, openModule) {
  if (screenKey === "desen-klasor-ayarlari") return null;
  if (screenKey === "desen-modeller") {
    return <DesenModeller activeMainCompany={activeMainCompany} openModule={openModule} />;
  }
  if (screenKey === "desen-yerlesim-is-akisi") {
    return <YerlesimKalipPage activeMainCompany={activeMainCompany} />;
  }
  if (screenKey === "desen-raporlari") {
    return <DesenRaporlari activeMainCompany={activeMainCompany} />;
  }
  return (
    <DesenModelMasasi
      key={`${activeMainCompany?.slug || "company"}-${inboxRevision}`}
      activeMainCompany={activeMainCompany}
      openModule={openModule}
    />
  );
}

export default function DesenPage({ activeTab, activeMainCompany, openModule }) {
  const [inboxRevision, setInboxRevision] = useState(0);
  const screenKey = resolveScreenKey(activeTab);
  const screenCopy = SCREEN_COPY[screenKey];
  const isInbox = screenKey === "gelen-desenler";
  const tenantKey=String(activeMainCompany?.slug||activeMainCompany?.id||"");
  const showFolderSettings = screenKey === "desen-klasor-ayarlari";
  const page = renderScreen(screenKey, activeMainCompany, inboxRevision, openModule);

  return (
    <div className="clean-workflow-page dw-page">
      <section className="cw-screen" key={tenantKey+":"+screenKey}>
        <header className="cw-card dw-header">
          <div>
            <h1>{screenCopy.title}</h1>
            <p>{screenCopy.description}</p>
          </div>
          {isInbox ? (
            <DesenInboxUploadButton
              activeMainCompany={activeMainCompany}
              onUploaded={() => setInboxRevision((value) => value + 1)}
            />
          ) : null}
        </header>
        {showFolderSettings ? <DesenFolderSettingsBar activeMainCompany={activeMainCompany} /> : isInbox ? <details className="dw-storage-details"><summary>Dosya kaynakları ve depolama ayarları</summary><DesenFolderSettingsBar activeMainCompany={activeMainCompany}/></details> : null}
        {isInbox?<DesenSourceOverview activeMainCompany={activeMainCompany}/>:null}
        {page}
      </section>
    </div>
  );
}
