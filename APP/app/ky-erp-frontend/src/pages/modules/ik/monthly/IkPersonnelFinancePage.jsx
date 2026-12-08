// Compatibility entry only: the old independent personnel screen is retired.
// All legacy callers now use the same canonical person/compensation workspace.
import IkFinancePage from "./IkFinancePage";
export default function IkPersonnelFinancePage({ focus = "personel", activeTab, ...props }) {
  return <IkFinancePage {...props} activeTab={activeTab || (focus === "ucret" ? "ucret-odeme-plani" : "personel-kartlari")} />;
}
