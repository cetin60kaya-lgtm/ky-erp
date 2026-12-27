import "../modules/cleanWorkflow.css";
import "./boyahaneWorkflow.css";
import "./inventoryCenter.css";
import "./boyahaneCommandCenter.css";
import "./boyahaneForms.css";
import "./boyahaneFinal.css";
import "./boyahaneCompactV2.css";
import "./boyahaneCompactV2Patch.css";
import "./boyahaneRefineV3.css";
import "./boyahaneFormulaV4.css";
import "./boyahaneColorIdentity.css";
import BoyahaneDashboardCompactPage from "./workflow/BoyahaneDashboardCompactPage";
import BoyahaneWorkPageV5 from "./workflow/BoyahaneWorkPageV5";
import BoyahaneProductionIntelligencePage from "./workflow/BoyahaneProductionIntelligencePage";
import EBelgeOwnedReviewQueue from "../modules/muhasebe/EBelgeOwnedReviewQueue.jsx";
import {isDispatchDocument} from "../modules/muhasebe/eBelgeReviewOwnership.js";
import "../modules/muhasebe/eBelgeOperator.css";
import BoyahaneInventoryHubV3 from "./workflow/BoyahaneInventoryHubV3";
import BoyahaneReportsAndLogsPage from "./workflow/BoyahaneReportsAndLogsPage";
import KayitliRenklerWorkspace from "./workflow/KayitliRenklerWorkspace";

function normalizeTab(value) {
  const aliases = {
    "boyahane-yonetim-ozeti": "is-akisi",
    "renk-recete-is-akisi": "is-akisi",
    "renk-gramaj": "uretim-gecmisi",
    "boya-giderleri": "raporlar",
    "boyahane-raporlari": "raporlar",
    "hammadde-lot": "urun-lotlar",
    "onayli-envanter": "urun-lotlar",
    "renk-havuzu": "kayitli-renkler",
  };
  return aliases[value] || value || "is-akisi";
}

export default function BoyahanePage({
  activeTab,
  activeMainCompany,
  openModule,
  moduleActionContext,
}) {
  const tab = normalizeTab(activeTab);
  const tenantKey=String(activeMainCompany?.slug||activeMainCompany?.id||"");

  const page = tab === "receteler" ? (
    <BoyahaneWorkPageV5
      mode="sample"
      activeMainCompany={activeMainCompany}
      moduleActionContext={moduleActionContext}
    />
  ) : tab === "uretim-gecmisi" ? (
    <BoyahaneProductionIntelligencePage
      activeMainCompany={activeMainCompany}
      openModule={openModule}
      moduleActionContext={moduleActionContext}
    />
  ) : tab === "kayitli-renkler" ? (
    <KayitliRenklerWorkspace
      activeMainCompany={activeMainCompany}
      openModule={openModule}
      moduleActionContext={moduleActionContext}
    />
  ) : tab === "urun-lotlar" ? (
    <><EBelgeOwnedReviewQueue key={tenantKey} activeMainCompany={activeMainCompany} owner="PHYSICAL" physicalRouting="BOYAHANE" title="Boyahane belge · ürün / ambalaj / LOT kontrolleri" openDocument={row=>openModule?.("e-belge",{tabKey:isDispatchDocument(row.document_type)?"gelen-irsaliyeler":"gelen-faturalar",actionContext:{documentId:row.id}})}/><BoyahaneInventoryHubV3 activeMainCompany={activeMainCompany} /></>
  ) : tab === "raporlar" ? (
    <BoyahaneReportsAndLogsPage activeMainCompany={activeMainCompany} />
  ) : (
    <BoyahaneDashboardCompactPage
      activeMainCompany={activeMainCompany}
      openModule={openModule}
    />
  );

  return (
    <div className="clean-workflow-page bh-page">
      <section className="cw-screen bh-module-shell" key={tenantKey+":"+tab}>{page}</section>
    </div>
  );
}
