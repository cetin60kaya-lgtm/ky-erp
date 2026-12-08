// 19-sekme onaylı HTML -> mevcut route -> gerçek JSX/API kaynak ilişkisinin regresyonu.
// Bu test bir yetkili browser E2E, canlı İşNet, D1 mutasyonu veya mali fiş testi değildir.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const registry = read("../../app/moduleRegistry.js");
const baseRegistry = read("../../app/moduleRegistryBase.js");
const accounting = read("./MuhasebePage.jsx");
const ebelge = read("./muhasebe/EBelgeCenterPage.jsx");

const specs = [
  { section: "Muhasebe", tab: "yonetim-ozeti", path: "./muhasebe/ManagementOverviewWorkspace.jsx", requires: ["/muhasebe/yonetim-ozeti", "ManagementOverviewWorkspace"], shell: accounting },
  { section: "Muhasebe", tab: "firma-kartlari", path: "./muhasebe/CompaniesCurrentWorkspace.jsx", requires: ["/muhasebe/firmalar", "firma-profilleri"], shell: accounting },
  { section: "Muhasebe", tab: "tedarikci-faturalar", path: "./muhasebe/SupplierDocumentsWorkspace.jsx", requires: ["getEBelgePool", "INCOMING_DISPATCH"], shell: accounting },
  { section: "Muhasebe", tab: "musteri-belgeleri", path: "./muhasebe/CustomerDocumentsWorkspace.jsx", requires: ["getEBelgePool", "OUTGOING_INVOICE"], shell: accounting },
  { section: "Muhasebe", tab: "finans-islemleri", path: "./muhasebe/FinanceOperationsWorkspace.jsx", requires: ["PaymentPlannerPanel"], shell: accounting },
  { section: "Muhasebe", tab: "mail-ekstre", path: "./muhasebe/MailAccountingWorkspace.jsx", requires: ["ReconciliationPanel"], shell: accounting },
  { section: "Muhasebe", tab: "mali-kontrol", path: "./muhasebe/FinancialControlWorkspace.jsx", requires: ["AccountingReportsListWorkspace", "ProfitLossWorkspace", "VatComparisonWorkspace"], shell: accounting },
  { section: "e-Belge", tab: "genel-bakis", path: "./muhasebe/EBelgeCenterPage.jsx", requires: ["getEBelgeDashboard"], shell: ebelge },
  { section: "e-Belge", tab: "gelen-faturalar", path: "./muhasebe/EBelgeCenterPage.jsx", requires: ['"INCOMING_INVOICE"', "getEBelgePool"], shell: ebelge },
  { section: "e-Belge", tab: "giden-faturalar", path: "./muhasebe/EBelgeCenterPage.jsx", requires: ['"OUTGOING_EINVOICE"', "getEBelgePool"], shell: ebelge },
  { section: "e-Belge", tab: "gelen-irsaliyeler", path: "./muhasebe/EBelgeCenterPage.jsx", requires: ['"INCOMING_DISPATCH"', "getEBelgePool"], shell: ebelge },
  { section: "e-Belge", tab: "giden-irsaliyeler", path: "./muhasebe/EBelgeCenterPage.jsx", requires: ['"OUTGOING_DISPATCH"', "getEBelgePool"], shell: ebelge },
  { section: "e-Belge", tab: "belge-havuzu", path: "./muhasebe/EBelgeCenterPage.jsx", requires: ["uploadEBelge", "getEBelgePool"], shell: ebelge },
  { section: "e-Belge", tab: "eslestirmeler", path: "./muhasebe/EBelgeCenterPage.jsx", requires: ["reconcileAllEBelge", "matchingApproved"], shell: ebelge },
  { section: "e-Belge", tab: "onay-sorunlar", path: "./muhasebe/EBelgeCenterPage.jsx", requires: ["finalizeEBelge", "resolveEBelgeIssue"], shell: ebelge },
  { section: "e-Belge", tab: "is-akislari", path: "./muhasebe/EBelgeCenterPage.jsx", requires: ["InvoiceDispatchControlWorkspace"], shell: ebelge },
  { section: "e-Belge", tab: "arsiv-cikti", path: "./muhasebe/EBelgeCenterPage.jsx", requires: ["getEBelgeFilePreview", "openEBelgeBlob"], shell: ebelge },
  { section: "e-Belge", tab: "entegrasyonlar", path: "./muhasebe/EBelgeCenterPage.jsx", requires: ["EBelgeAdapterManager", "getEBelgeIntegrations"], shell: ebelge },
  { section: "İmalat", tab: "uretim-merkezi", path: "../imalat/ProductionControlCenterPageV2.jsx", requires: ["getProductionCenter", "createProductionCenterEntry", "requestId"], shell: baseRegistry },
  { section: "İmalat", tab: "uretim-raporlari", path: "../imalat/ImalatKontrolRapor.jsx", requires: ["getProductionCenterReconciliation", "buildProductionCanonicalReport", "imalatReportTsv"], shell: baseRegistry },
  { section: "İmalat", tab: "uretim-ayarlari", path: "../imalat/ProductionSettingsPage.jsx", requires: ["getProductionCenterMachines", "saveProductionCenterMachine"], shell: baseRegistry },
];

test("7 Muhasebe, 11 e-Belge, 3 İmalat canonical ekran kabul sözleşmesi", () => {
  assert.equal(specs.length, 21);
  assert.equal(specs.filter(s => s.section === "Muhasebe").length, 7);
  assert.equal(specs.filter(s => s.section === "e-Belge").length, 11);
  assert.equal(specs.filter(s => s.section === "İmalat").length, 3);
  assert.equal(new Set(specs.map(s => s.section + "/" + s.tab)).size, 21);
});
for(const item of specs) {
  test(`Canonical 21 kaynak: ${item.section}/${item.tab}`, () => {
    const source = read(item.path);
    const reg = item.section === "İmalat" ? baseRegistry : registry;
    assert.ok(reg.includes('"' + item.tab + '"'), "Menüde route yok: " + item.tab);
    assert.ok(item.shell.includes('"' + (item.section === "e-Belge" ? ({
      "genel-bakis": "overview", "gelen-faturalar": "incoming-invoices", "giden-faturalar": "outgoing-invoices", "gelen-irsaliyeler": "incoming-dispatches", "giden-irsaliyeler": "outgoing-dispatches",
      "belge-havuzu": "pool", "eslestirmeler": "matching", "onay-sorunlar": "issues",
      "is-akislari": "workflow", "arsiv-cikti": "archive", "entegrasyonlar": "integrations",
    })[item.tab] : item.tab) + '"'), "Hedef sekme görünümüne bağlı değil");
    for(const marker of item.requires) assert.ok(source.includes(marker), item.tab + " API kaynağı eksik: " + marker);
    assert.doesNotMatch(source, /Yer tutucu veri|Örnek cari kayıtları|mockInvoices\s*=/);
  });
}


test("e-Belge entegrasyon rotası mevcut gerçek İşNet bileşenini açar", () => {
  const manager = read("./muhasebe/EBelgeAdapterManager.jsx");
  assert.match(manager, /active.key==="ISNET"\?<div[^>]+><EBelgeIntegrationsWorkspace/);
  assert.match(ebelge, /<EBelgeAdapterManager key=\{mainCompanySlug\}/);
});
