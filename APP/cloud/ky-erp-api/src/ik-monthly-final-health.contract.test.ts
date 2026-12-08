import assert from "node:assert/strict";
import { readIkContractFile as readFileSync } from "../../../app/ky-erp-frontend/src/pages/modules/ik/monthly/ikContractSource.mjs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const cloud = (name: string) => readFileSync(resolve(here, name), "utf8");
const frontend = (name: string) =>
  readFileSync(resolve(here, "../../../app/ky-erp-frontend/src", name), "utf8");

test("monthly IK exposes one canonical seven-tab workspace", () => {
  const registry = frontend("app/moduleRegistryBase.js");
  const app = frontend("AppV3.jsx");
  const finance = frontend("pages/modules/ik/monthly/IkFinancePage.jsx");

  for (const tab of [
    "İK Yönetim Merkezi",
    "Personel Kartları",
    "Ücret ve Yan Haklar",
    "Mesai ve Mali Hareketler",
    "İzin Yönetimi",
    "Bordro ve Ödeme Merkezi",
    "SGK, Evrak ve Dönem Kapanışı",
  ]) assert.ok(registry.includes(tab), `Eksik İK sekmesi: ${tab}`);

  assert.doesNotMatch(app, /IkPersonnelFinancePage/);
  assert.match(app, /IkFinancePage/);
  assert.match(finance, /openModule=\{openModule\}/);
});

test("monthly actions navigate to canonical workspace tabs instead of hidden duplicate screens", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");

  assert.match(page, /personel:\s*"personel-kartlari"/);
  assert.match(page, /ucret:\s*"ucret-odeme-plani"/);
  assert.match(page, /hareket:\s*"mesai-avans"/);
  assert.match(page, /izin:\s*"yillik-izin"/);
  assert.match(page, /bordro:\s*"bordro-odeme"/);
  assert.match(page, /evrak:\s*"sgk-evrak-kontrol"/);
  assert.match(page, /openModule\("ik", \{ tabKey: tabByTarget\[target\] \}\)/);
});

test("personnel master and PDKS populations remain intentionally separate", () => {
  const personnel = cloud("ik-personnel-control.ts");
  const pdks = frontend("services/pdksApi.js");

  assert.match(personnel, /if \(auth\.audit && !\(await auditVisibleForPeriod/);
  assert.doesNotMatch(personnel, /if \(!auth\.audit.*sgk/i);
  assert.match(pdks, /=== "VAR"/);
  assert.doesNotMatch(pdks, /!== "YOK"/);
});

test("monthly filters are real controls and filter personnel and finance movement rows", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");

  assert.match(page, /employeeStatusFilter/);
  assert.match(page, /sgkFilter/);
  assert.match(page, /movementTypeFilter/);
  assert.match(page, /movementEffectFilter/);
  assert.match(page, /const filteredMovements = useMemo/);
  assert.match(page, /filteredMovements\.map/);
  assert.match(page, /SGK'lı/);
  assert.match(page, /SGK'sız/);
  assert.match(page, /Bordroya Yansır/);
  assert.match(page, /Sadece Kayıt/);
});

test("permanent cards, monthly overrides and paid historical snapshots retain separate write rules", () => {
  const relational = cloud("ik-relational-cloud.ts");
  const personnel = cloud("ik-personnel-control.ts");
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");

  assert.match(relational, /advancedEmployeeVisible/);
  assert.match(relational, /applyHistoricalEmployeeValues/);
  assert.match(relational, /PAYMENT_TOTAL_MISMATCH/);
  assert.match(personnel, /effectiveExitDate/);
  assert.match(personnel, /EXIT_BEFORE_HIRE/);
  assert.match(page, /updatePersonnelCard/);
  assert.match(page, /paidLocked: Boolean\(saved\.frozen\)/);
  assert.match(page, /sourceChangedSinceSave/);
  assert.match(relational, /PAYROLL_PAID_LOCKED/);
  assert.match(relational, /const monthlyOverride = Boolean/);
  assert.match(relational, /const frozen = Boolean/);
  assert.match(relational, /if \(updatePersonnelCard\) statements\.push/);
});

test("monthly live sync is owned by the single canonical personnel and finance workspace", () => {
  const financePage = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  assert.match(financePage, /BroadcastChannel/);
  assert.match(financePage, /IK_LIVE_SYNC_INTERVAL_MS = 1500/);
  assert.match(financePage, /getIkAdvancedSyncState/);
});

test("payroll outputs and month lock controls stay separate", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  for (const label of [
    "Bordro PDF",
    "Excel",
    "Ay Sonu Kontrol",
    "Ayı Kilitle",
    "Kilidi Aç",
  ]) assert.ok(page.includes(label), `Eksik çıktı/kapanış kontrolü: ${label}`);
  assert.match(page, /10['’]lu Fiş/);
  assert.match(page, />Tek Kişi Fiş</);
  assert.doesNotMatch(page, /Bordroyu Tamamla \/ PDF/);
  assert.doesNotMatch(page, /Tamamla \/ Excel/);

  assert.match(page, /printHtmlDocument/);
  assert.match(page, /exportRowsToExcelFile/);
  assert.match(page, /runIkAdvancedCloseCheck/);
});

test("PDKS card-import compatibility stays outside the monthly HR screens", () => {
  const api = frontend("services/ik/monthlyApi.js");
  const monthly = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  const pdks = frontend("pages/modules/PdksPageV2.jsx");
  assert.match(api, /\/ik\/advanced\/card\/preview/);
  assert.match(api, /\/ik\/advanced\/card\/confirm/);
  assert.doesNotMatch(monthly, /previewIkAdvancedCard|confirmIkAdvancedCard/);
  assert.match(pdks, /previewIkAdvancedCard/);
  assert.match(pdks, /confirmIkAdvancedCard/);
});


test("month-only payroll does not write the permanent card, while the explicit action does", () => {
  const api = cloud("ik-relational-cloud.ts");
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  assert.match(api, /const updatePersonnelCard = body\.updatePersonnelCard === true/);
  assert.match(api, /if \(updatePersonnelCard\) statements\.push\([\s\S]*?UPDATE hr_monthly_employees/);
  assert.match(api, /if \(updatePersonnelCard\) statements\.push\([\s\S]*?INSERT INTO ik_person_card_settings/);
  assert.match(api, /if \(updatePersonnelCard\) for \(const \[field, before, after\] of financialChanges\)/);
  assert.match(api, /const permanentEarnings =/);
  assert.match(api, /const permanentBankPlan =/);
  assert.match(api, /personnelEffectiveDate/);
  assert.match(page, /onClick=\{\(\) => saveFinalPayrollControl\(false\)\}/);
  assert.match(page, /onClick=\{\(\) => saveFinalPayrollControl\(true\)\}/);
  assert.match(page, /Personel Kartını Güncelle/);
  assert.match(page, /Yalnız Bu Ayı Kaydet/);
});

test("current monthly movement source recalculates period override, but paid and closed months stay historical", () => {
  const api = cloud("ik-relational-cloud.ts");
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  assert.match(api, /const monthPlanByEmployee = new Map/);
  assert.match(api, /const currentNet = calculatePayrollAmounts/);
  assert.match(api, /const currentFinal =/);
  assert.match(api, /const frozen = Boolean\(hasSavedFinal && \(closedPeriod \|\| savedStatus === "PAID"\)\)/);
  assert.match(api, /const final = frozen \? savedFinal! : currentFinal/);
  assert.match(api, /savedStatus === "CALCULATED" && latestMonthPlan/);
  assert.match(api, /PAYROLL_VERSION_CONFLICT/);
  assert.match(page, /expectedPayrollVersion: modalDraft\.payrollVersion/);
  assert.match(page, /sourceChangedSinceSave: Boolean\(saved\.sourceChangedSinceSave\)/);
});

test("monthly employee selection persists, while editing dialogs start at the top without changing canonical data", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  const css = frontend("pages/modules/ik/monthly/ik.monthly.pro.css");
  assert.match(page, /ikSelectedPersonKey/);
  assert.match(page, /readIkSelectedPerson\(companyId, period\)/);
  assert.match(page, /main\.scrollTop = 0/);
  assert.match(page, /scrollKey=""/);
  assert.doesNotMatch(page, /ik\.person-scroll\.v1/);
  assert.match(css, /\.ik-dialog-jump,\.modal-bg \.prepayroll-dialog \.person-modal-nav\{position:static/);
  assert.match(page, /size="wide personnel-card-dialog"/);
  assert.match(css, /\.modal-bg \.modal\.personnel-card-dialog/);
  assert.match(css, /\.ik-permanent-card-action/);
});

test("every authorized company account reads one canonical personnel and monthly payroll implementation", () => {
  const app = frontend("AppV3.jsx");
  const route = frontend("pages/modules/ik/monthly/IkFinancePage.jsx");
  const monthly = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  const api = cloud("ik-relational-cloud.ts");

  assert.match(app, /return <IkFinancePage activeTab=\{activeTab\}/);
  assert.match(route, /import IkAdvancedMonthly from "\.\/IkAdvancedMonthly"/);
  assert.match(route, /activeMainCompany=\{activeMainCompany\}/);
  assert.match(monthly, /getIkAdvancedMonth\(params\(\{ mainCompanyId: companyId, year, month \}\)\)/);
  assert.match(monthly, /getIkAdvancedPeriodState\(params\(\{ mainCompanyId: companyId, year, month \}\)\)/);
  assert.match(monthly, /getIkAdvancedPayroll\(params\(\{ mainCompanyId: companyId, year, month \}\)\)/);
  assert.doesNotMatch(monthly, /readPreparedPeriods|ikPreparedStorageKey|preparedForView/);
  assert.match(monthly, /const includePayroll = authoritativePrepared/);
  assert.match(monthly, /const payrollRows = useMemo\(\(\) => payrollReady \?/);
  assert.match(monthly, /const balanced = payrollReady &&/);
  assert.match(monthly, /currentDataScopeRef\.current !== requestKey/);
  assert.match(monthly, /canonicalCompanySlug\(result\.mainCompanyId\)/);
  assert.match(monthly, /canonicalCompanySlug\(payroll\.mainCompanyId\)/);
  assert.match(api, /mainCompanyId: companyId, year, month, policy:/);
  assert.match(api, /mainCompanyId: companyId,\s*year,\s*month,\s*employees: employeesWithSgk/);
});

test("when another user changes HR data, a modal never silently overwrites a pending draft", () => {
  const monthly = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  assert.match(monthly, /const refreshed = await load\(\{ force: true, silent: true \}\)/);
  assert.match(monthly, /if \(cancelled \|\| operationRef.current \|\| busy \|\| modal\) \{[\s\S]*?setNotice\(previous => previous \|\| "Başka oturumda İK verileri güncellendi[\s\S]*?return;[\s\S]*?const refreshed = await load/);
  assert.doesNotMatch(monthly, /if \(busy \|\| modal\) return/);
  assert.match(monthly, /expectedVersion: modalDraft\.version/);
  assert.match(monthly, /expectedPayrollVersion: modalDraft\.payrollVersion/);
});

test("permanent fixed EK wins over stale open-month override while paid and closed remain frozen", () => {
  const api = cloud("ik-relational-cloud.ts");
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  assert.match(api, /const sourceChangedAt = \[/);
  assert.match(api, /text\(employee\.cardUpdatedAt\)/);
  assert.match(api, /text\(reference\?\.updatedAt\)/);
  assert.match(api, /relatedChanges\.filter\(change => hrDateOnly\(change\.effective_date\) <= periodEnd\)/);
  assert.match(api, /const newerPermanentSource = Boolean\(row && savedControlAt && effectiveChangeAt > savedControlAt\)/);
  assert.match(api, /const monthlyOverride = Boolean\(row && !newerPermanentSource &&/);
  assert.match(api, /const currentExtra = resolveMonthlyExtra\(extra, row\?\.premiumAmount, monthlyOverride/);
  assert.match(api, /latestMonthPlan\?\.allowMonthlyZeroExtra === true/);
  assert.match(api, /const frozen = Boolean\(hasSavedFinal && \(closedPeriod \|\| savedStatus === "PAID"\)\)/);
  assert.match(api, /const final = frozen \? savedFinal! : currentFinal/);
  assert.match(api, /"extraPaymentAmount",\s*"baseEmployeeId"/);
  assert.match(api, /REFERENCE_EXTRA_TOTAL_MISMATCH/);
  assert.match(api, /PAYROLL_PAID_LOCKED/);
  assert.match(page, /Sabit EK Ödeme \(her ay\)/);
  assert.match(page, /EK ile Düzle/);
});

test("bulk payroll save blocks paid/locked rows and protects permanent EK from silent zero", () => {
  const api = cloud("ik-relational-cloud.ts");
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  assert.match(api, /function validatePayrollBatchTransition\(/);
  assert.match(api, /PAYROLL_PAID_LOCKED/);
  assert.match(api, /PAYROLL_SOURCE_CHANGED/);
  assert.match(api, /PAYROLL_SNAPSHOT_STALE/);
  assert.match(api, /PAYROLL_TOTAL_MISMATCH/);
  assert.match(api, /const projectionResponse = await advancedPayroll\(c, year, month, companyId\)/);
  assert.match(api, /MONTHLY_EXTRA_ZERO_CONFIRM_REQUIRED/);
  // Full-month saving is deliberately serial: each person is reviewed
  // before a server-atomic final control, never a partially committed loop.
  assert.match(page, /const startMonthlyPayrollSetup = \(\) =>/);
  assert.match(page, /const reviewable = payrollRows\.filter\(\(row\) => !row\.paidLocked\)/);
  assert.match(page, /expectedPayrollVersion: modalDraft\.payrollVersion/);
  assert.match(page, /allowMonthlyZeroExtra,/);
  assert.match(page, /payrollPresentation\(row\)\.reconciled/);
});

test("month cannot lock while any required check fails, and no bulk partial-save path remains", () => {
  const relational = cloud("ik-relational-cloud.ts");
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  const start = relational.indexOf("async function advancedMonthClose");
  const end = relational.indexOf("async function auditLogs", start);
  const close = relational.slice(start >= 0 ? start : relational.indexOf("const checks = [", relational.indexOf("function advancedMonthClose")), end);
  assert.match(close, /const blocking = checks\.filter\(\(item\) => !item\.ok\)/);
  assert.match(close, /if \(blocking\.length\) \{\s*return error\(c, 409, "IK_MONTH_CLOSE_BLOCKED"/);
  assert.ok(close.indexOf("if (blocking.length)") < close.indexOf('if (body.lock === true)') + close.slice(close.indexOf('if (body.lock === true)')).indexOf("await c.env.DB.batch(["));
  assert.doesNotMatch(page, /const savePayroll = async/);
  assert.doesNotMatch(page, /onClick=\{savePayroll\}/);
  assert.match(page, /Bu Ayın Maaşlarını Hazırla/);
  assert.match(page, /Kaydet ve Sonraki Personel/);
});
