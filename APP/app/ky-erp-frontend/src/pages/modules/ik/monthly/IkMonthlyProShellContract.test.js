import test from "node:test";
import assert from "node:assert/strict";
import { splitPayment } from "../../../../../../../shared/ik-payroll-core.mjs";
import { readIkContractFile as readFileSync } from "./ikContractSource.mjs";

const monthly = readFileSync(new URL("./IkAdvancedMonthly.jsx", import.meta.url), "utf8");
const app = readFileSync(new URL("../../../../AppV3.jsx", import.meta.url), "utf8");
const financePage = readFileSync(new URL("./IkFinancePage.jsx", import.meta.url), "utf8");
const shell = readFileSync(new URL("./IkMonthlyProShell.jsx", import.meta.url), "utf8");
const css = readFileSync(new URL("./ik.monthly.pro.css", import.meta.url), "utf8");

test("reference salary is printed in main payslip while detachable EK is paid once", () => {
  assert.match(monthly, /function payrollCompensation\(/);
  assert.match(monthly, /const compensation = payrollCompensation\(employee, rawEmployees\)/);
  assert.match(monthly, /const salary = compensation\.salary/);
  assert.match(monthly, /const extra = compensation\.extra/);
  assert.match(monthly, /const slip = slipPayment\(row\)/);
  const presentation = readFileSync(new URL("./ikPayrollPresentation.js", import.meta.url), "utf8");
  assert.match(monthly, /import \{ payrollPresentation \} from "\.\/ikPayrollPresentation"/);
  assert.match(presentation, /const mainNet = net - coupon/);
  assert.match(presentation, /const gross = salary \+ road \+ extra \+ overtime/);
  assert.match(monthly, /<span>TOPLAM TUTAR<\/span><b>\$\{money\(slip\.fullNet\)\}/);
  assert.match(monthly, /money\(slip\.fullNet\)/);
  assert.match(monthly, /money\(slip\.extraCoupon\)/);
  assert.doesNotMatch(monthly, /\["EK", money\(row\.extra\)\]/);
  assert.doesNotMatch(monthly, /Personel: \$\{escapeHtml\(row\.employee\.fullName\)\} · İmza/);
  assert.match(monthly, /Sabit EK Ödeme \(her ay\)/);
  assert.match(monthly, /Gerçek Maaş \(Referans \+ EK\)/);
  assert.match(monthly, /const sourceExtra = Math\.max\(round\(num\(modalDraft\.extraPaymentAmount\)\), 0\)/);
  assert.doesNotMatch(monthly, /readOnly=\{Boolean\(modalDraft\.baseEmployeeId\)\}/);
});

test("monthly HR uses the professional command shell without replacing payroll rules", () => {
  assert.match(monthly, /IkMonthlyProShell/);
  assert.match(monthly, /periodPrepared=\{periodPrepared\}/);
  assert.match(monthly, /balanced=\{periodPrepared && balanced\}/);
  assert.match(monthly, /payrollCount=\{scopeReady \? payrollRows\.length : 0\}/);
  assert.match(monthly, /scopeReady && page === "personel"/);
  assert.doesNotMatch(monthly, /paidCount=/);
  assert.match(monthly, /renderBordro\(\)/);
  assert.match(monthly, /renderEvrak\(\)/);
  assert.match(monthly, /payrollPresentation/);
});

test("professional shell exposes the seven canonical HR work areas", () => {
  const labels = [
    "İK Yönetim Merkezi",
    "Personel Kartları",
    "Ücret ve Yan Haklar",
    "Mesai ve Mali Hareketler",
    "İzin Yönetimi",
    "Bordro ve Ödeme Merkezi",
    "SGK, Evrak ve Dönem Kapanışı",
  ];
  labels.forEach((label) => assert.ok(shell.includes(label), label));
  assert.ok(shell.includes("Dönem Hazırlığı"));
  assert.ok(shell.includes("Kontrol"));
  assert.ok(shell.includes("Bordro Hazır"));
  assert.ok(shell.includes("Ay Kilidi"));
});

test("monthly HR professional UI stays responsive and keeps dense tables usable", () => {
  assert.match(css, /ik-pro-command/);
  assert.match(css, /ik-pro-overview-strip/);
  assert.match(css, /ik-pro-flow/);
  assert.match(css, /max-height: 560px/);
  assert.match(css, /@media \(max-width: 820px\)/);
  assert.match(css, /@media \(max-width: 560px\)/);
});


test("personnel cards use master detail UX and a real canonical create route", () => {
  assert.match(monthly, /openNewPerson/);
  assert.match(monthly, /createIkAdvancedPerson/);
  assert.match(monthly, /ik-pro-personnel-layout/);
  assert.match(monthly, /ik-pro-roster-item/);
  assert.match(monthly, /Detay Personel Tablosunu Aç/);
  assert.match(monthly, /fourth: "Durum", fifth: "SGK"/);
  assert.match(css, /ik-pro-personnel-layout/);
  assert.match(css, /ik-pro-profile-grid/);
  assert.match(css, /ik-pro-finance-snapshot/);
});

test("new personnel is blocked in a closed period and duplicate card is checked before save", () => {
  assert.match(monthly, /Kapalı dönemde yeni personel kartı açılamaz/);
  assert.match(monthly, /duplicateCard/);
  assert.match(monthly, /Bu kart numarası başka bir personele bağlı/);
});

test("personnel cards separate active HKN roster and explicit archive while payroll stays period scoped", () => {
  assert.match(monthly, /const rawMasterEmployees = safeList\(data\.masterEmployees\)/);
  assert.match(monthly, /const masterEmployees = useMemo\(\(\) => sortHknEmployees\(rawMasterEmployees\.filter\(isHknEmployee\)\)/);
  assert.match(monthly, /const employees = safeList\(data\.employees\)\.filter\(\(item\) => payrollVisibleEmployee\(item, period\)\)/);
  assert.match(monthly, /filteredMasterEmployees/);
  assert.match(monthly, /İK Personel Kadrosu/);
  assert.match(monthly, /Pasif Personel Arşivi/);
  assert.match(monthly, /activeMasterEmployees = useMemo/);
  assert.match(monthly, /employeeStatusFilter === "PASSIVE" && page === "personel"/);
  assert.match(monthly, /nextHknCode\(masterEmployees\)/);
  assert.match(monthly, /Personel Kodu/);
  assert.match(monthly, /HKN Değiştir/);
});

test("person card save keeps the modal open for serial personnel editing", () => {
  assert.match(monthly, /const successMessage = savedCard\?\.periodComplianceSkipped/);
  assert.match(monthly, /await refreshAfterWrite\(successMessage\)/);
  assert.doesNotMatch(monthly, /formMessage: successMessage/);
  assert.match(monthly, /version: savedCard\?\.version \|\| savedCard\?\.updatedAt \|\| old\.version/);
  assert.match(monthly, /await load\(\{ force: true, silent: true \}\)/);
  assert.doesNotMatch(monthly, /setSelectedId\(employeeId\);\s*setModal\(null\);\s*setNotice\(/);
});

test("payroll separates active and selected-month leavers while excluding earlier exits", () => {
  assert.match(monthly, /payrollEmploymentFilter/);
  assert.match(monthly, />Aktif \(/);
  assert.match(monthly, />İşten Ayrılan \(/);
  assert.match(monthly, /\["ACTIVE", "NEW_HIRE", "MISSING_HIRE_DATE", "MISSING_EXIT_DATE"\]/);
  assert.match(monthly, /\["EXIT_MONTH", "ENTERED_EXITED"\]/);
  assert.match(monthly, /Seçili aydan önce ayrılan personel bordroya alınmaz/);
});

test("entry control and final payroll control share the same editable source editor while month is open", () => {
  assert.match(monthly, /Bordro Öncesi Giriş Kontrolü/);
  assert.match(monthly, /Son Bordro Kontrolü/);
  assert.match(monthly, /controlMode === "FINAL"/);
  assert.match(monthly, /ENTRY_EDIT/);
  assert.match(monthly, /editableMode/);
  assert.match(monthly, /Düzenlenebilir/);
  assert.match(monthly, /savePrePayrollMovement/);
  assert.match(monthly, /saveFinalPayrollControl/);
  assert.match(monthly, /Kişinin O Ayki Hareketleri/);
  assert.match(monthly, /const sourceTotals = sourceRows.reduce/);
  assert.match(monthly, /const personMonthLogs = logs.filter/);
  assert.match(monthly, /const split = paymentSplitByType\(editor.paymentType/);
  assert.match(monthly, /Özet · Ücret \/ Bordro \/ Personel Logu/);
});

test("pre-payroll control keeps EK explicit and auto-balances payment channels", () => {
  assert.match(monthly, /function paymentSplitByType\(paymentType, netValue, bankValue = 0, bankDeductionsValue = 0\)/);
  assert.match(monthly, /return coreSplitPayment\(paymentType, netValue, bankValue, bankDeductionsValue\)/);
  assert.deepEqual(splitPayment("Elden",1000,800),{bank:0,cash:1000,mode:"ELDEN"});
  assert.deepEqual(splitPayment("Banka",1000,800),{bank:1000,cash:0,mode:"BANKA"});
  assert.deepEqual(splitPayment("Banka + Elden",1000,800,100),{bank:700,cash:300,mode:"BANKA_ELDEN"});
  assert.deepEqual(splitPayment("Banka + Elden",1000,2000,0),{bank:1000,cash:0,mode:"BANKA_ELDEN"});
  assert.match(monthly, /extraPaymentAmount: sourceExtra/);
  assert.match(monthly, /<Field label="EK Ödeme"/);
  assert.match(monthly, /Bordro Öncesi Giriş Kontrolü/);
  assert.match(monthly, /Giriş Kontrol/);
});

test("pre-payroll modal has one main scroll owner and no overlapping sticky footer", () => {
  assert.match(monthly, /size="wide prepayroll-dialog"/);
  assert.match(monthly, /alignPrePayrollDialog/);
  assert.match(css, /IK_PREPAYROLL_CONTROL_V3/);
  assert.match(css, /\.prepayroll-dialog \.payroll-final-main\{/);
  assert.match(css, /overflow-y:auto/);
  assert.match(css, /\.prepayroll-dialog \.payroll-person-rail-list\{/);
  assert.match(css, /\.prepayroll-dialog \.ik-section-tabs\{/);
  assert.match(css, /@media\(max-width:1180px\)\{[\s\S]*?\.prepayroll-dialog input,[\s\S]*?min-height:44px/);
  assert.match(css, /@media\(max-width:1180px\)\{[\s\S]*?\.ik-section-tabs button,[\s\S]*?min-height:44px/);
});

test("personnel edit modal switches person without closing", () => {
  assert.match(monthly, /const switchPersonInModal = \(employeeId\) =>/);
  assert.match(monthly, /Personel Seç/);
  assert.match(monthly, /← Önceki/);
  assert.match(monthly, /Sonraki →/);
  assert.match(monthly, /switchPersonInModal\(event\.target\.value\)/);
  assert.match(monthly, /person-modal-position/);
  assert.match(css, /\.person-modal-nav\{/);
});

test("personnel list keeps single-click selection and opens edit on double click", () => {
  assert.match(monthly, /title="Tek tık: seç · Çift tık: düzenle"/);
  assert.match(monthly, /onClick=\{\(\) => setSelectedId\(employee\.id\)\} onDoubleClick=\{\(\) => openPerson\(employee\)\}/);
});

test("personnel selection survives live refresh against the full master roster", () => {
  assert.match(monthly, /const masterSelectionIds = new Set/);
  assert.match(monthly, /safeList\(result\?\.masterEmployees\)\.map\(\(item\) => item\.id\)/);
  assert.match(monthly, /safeList\(result\?\.rawEmployees\)\.map\(\(item\) => item\.id\)/);
  assert.match(monthly, /setSelectedId\(\(old\) => \{/);
  assert.match(monthly, /masterSelectionIds\.has\(old\) \? old/);
  assert.match(monthly, /readIkSelectedPerson\(companyId, period\)/);
});

test("person card save stays usable when the selected historical month is locked", () => {
  assert.match(monthly, /skipPeriodCompliance: Boolean\(data\.close\?\.isLocked\)/);
  assert.match(monthly, /periodComplianceSkipped/);
  assert.match(monthly, /person-save-message/);
  assert.match(monthly, /dönemi kapalı olduğu için dönemsel SGK alanlarına dokunulmadı/);
  assert.match(monthly, /disabled=\{Boolean\(data\.close\?\.isLocked\) \|\| modalDraft\.sgkDaySource==="RESMI_BORDRO"\}/);
});

test("monthly write dialogs surface validation and accept canonical SGK day values", () => {
  assert.match(monthly, /const hasSgkDays = modalDraft\.sgkDays !== ""/);
  assert.match(monthly, /SGK gün sayısı 0-30 arasında olmalıdır/);
  assert.match(monthly, /hasSgkDays \? Math\.round\(num\(modalDraft\.sgkDays\)\) : null/);
  assert.match(monthly, /modal && notice \? createPortal/);
  assert.match(css, /\.ik-modal-notice\{/);
});

test("monthly mutation buttons are guarded against duplicate submit while busy", () => {
  assert.match(monthly, /disabled=\{busy\} onClick=\{saveFinance\}/);
  assert.match(monthly, /disabled=\{busy\} onClick=\{saveLeave\}/);
  assert.match(monthly, /disabled=\{busy \|\| !balanced\} onClick=\{printPayrollReport\}/);
  assert.match(monthly, /disabled=\{busy \|\| !balanced\} onClick=\{exportPayroll\}/);
  assert.match(monthly, /disabled=\{busy \|\| data\.close\?\.isLocked\} onClick=\{refreshPayroll\}/);
});

test("live sync is quiet, slower and does not show loading loops for background refresh", () => {
  assert.match(monthly, /const IK_LIVE_SYNC_INTERVAL_MS = 15000/);
  assert.match(monthly, /ikSyncDecision\(liveVersionRef.current, companyId, version\)/);
  assert.doesNotMatch(monthly, /updatedAtMs|lastSuccessfulLoadStartedAtRef/);
  assert.match(monthly, /cancelled \|\| currentDataScopeRef.current !== scope/);
  assert.match(monthly, /silent = false/);
  assert.match(monthly, /load\(\{ force: true, silent: true \}\)/);
  assert.doesNotMatch(monthly, /readPreparedPeriods|ikPreparedStorageKey/);
  assert.doesNotMatch(monthly, /başka bilgisayarda değişiklik var/);
});

test("person card separates SGK source, suggestion and PDKS control days", () => {
  assert.match(monthly, /SGK Gün \(Kayıt\)/);
  assert.match(monthly, /Önerilen SGK Gün/);
  assert.match(monthly, /PDKS Kartlı Gün \(Kontrol\)/);
  assert.match(monthly, /SGK Gün Kaynağı/);
  assert.match(monthly, /Öneriyi Kullan/);
  assert.match(monthly, /RESMI_BORDRO/);
  assert.match(monthly, /SISTEM_ONERISI/);
  assert.match(css, /\.inline-action-field/);
});

test("final payroll save uses one backend mutation and keeps the modal open", () => {
  const start = monthly.indexOf("const saveFinalPayrollControl = async");
  const end = monthly.indexOf("const openLeave =", start);
  const block = monthly.slice(start, end);
  assert.match(block, /const savedFinal = await saveIkAdvancedFinalPayrollControl/);
  assert.doesNotMatch(block, /saveIkAdvancedPersonCard/);
  assert.match(block, /const refreshed = await refreshAfterWrite\(\)/);
  assert.doesNotMatch(block, /setNotice\("Bordro kontrolü kaydedildi/);
  assert.match(block, /updatePersonnelCard/);
  assert.doesNotMatch(block, /setModal\(null\)/);
});

test("payroll person actions open final mode on the same canonical source editor", () => {
  assert.match(monthly, /Son Kontrol \/ Düzenle/);
  assert.match(monthly, /Kaynak Hareketleri \/ Log/);
  assert.match(monthly, /Çift tık: gerçek kaynakları düzenle/);
  assert.match(monthly, /openPayPlan\(row\.employee, "FINAL", row\)/);
  assert.doesNotMatch(monthly, /Bordrodan Düzelt/);
});


test("payroll and document controls filter the rows they display", () => {
  assert.match(monthly, /payrollPaymentFilter/);
  assert.match(monthly, /payrollStatusFilter/);
  assert.match(monthly, /const filteredPayrollRows = useMemo/);
  assert.match(monthly, /filteredPayrollRows\.map/);
  assert.match(monthly, /documentFilter/);
  assert.match(monthly, /visibleDocumentEmployeeIds/);
  assert.match(monthly, /filteredDocuments\.map/);
});


test("selected-month employment state ignores today's passive flag and explains the selected period", () => {
  assert.match(monthly, /function employmentStateAtPeriod/);
  assert.match(monthly, /periodEmploymentState/);
  assert.match(monthly, /\$\{periodName\} · Aktif/);
  assert.match(monthly, /\$\{periodName\} · İşe Başlamamış/);
  assert.match(monthly, /\$\{periodName\} · Çıkış Ayı/);
  assert.match(monthly, /\["ACTIVE", "NEW_HIRE", "EXIT_MONTH", "ENTERED_EXITED", "MISSING_HIRE_DATE", "MISSING_EXIT_DATE"\]/);
  assert.match(monthly, /Giriş Tarihi Eksik/);
});

test("IK uses one canonical monthly workspace for personnel salary movements leave and payroll", () => {
  assert.doesNotMatch(app, /IkPersonnelFinancePage/);
  assert.match(app, /IkFinancePage/);
  assert.match(financePage, /"personel-kartlari": "personel"/);
  assert.match(monthly, /renderPersonel\(\)/);
  assert.match(monthly, /renderUcret\(\)/);
});

test("canonical personnel workspace supports selected bulk salary and road changes with history", () => {
  assert.match(monthly, /saveIkAdvancedBulkCompensation/);
  assert.match(monthly, /Toplu Ücret \/ Yol Düzenleme/);
  assert.match(monthly, /SALARY_PERCENT/);
  assert.match(monthly, /ROAD_SET/);
  assert.match(monthly, /ROAD_PERCENT/);
  assert.match(monthly, /Geçerlilik Tarihi/);
});

test("annual leave keeps proof-grade day-by-day snapshots and printable ledger", () => {
  assert.match(monthly, /Gün Gün İzin Dökümü/);
  assert.match(monthly, /leavePreview\.dayDetails/);
  assert.match(monthly, /Gün Dökümünü Yazdır \/ PDF/);
  assert.match(monthly, /policySnapshot/);
  assert.match(monthly, /effectType/);
});

test("monthly control report is a single adaptive financial sheet with only bottom totals", () => {
  assert.match(monthly, /const printMonthlyControlReport = async \(\) =>/);
  assert.match(monthly, /Aylık İK Kontrol Çıktısı/);
  assert.match(monthly, /yalnız kontrol amaçlıdır; ödeme\/final işlemi yapmaz/);
  assert.match(monthly, /const printScale = Math\.min\(1, 19 \/ Math\.max\(19, rowCount\)\)/);
  assert.match(monthly, /sheetWidth = 100 \/ printScale/);
  assert.match(monthly, /zoom:\$\{printScale\.toFixed\(3\)\}/);
  assert.match(monthly, /GENEL TOPLAM/);
  assert.match(monthly, /Top\. Kesinti/);
  assert.match(monthly, /salary: sum\.salary \+ num\(row\.salary\)/);
  assert.match(monthly, /road: sum\.road \+ num\(row\.road\)/);
  assert.match(monthly, /overtime: sum\.overtime \+ num\(row\.overtime\)/);
  assert.match(monthly, /totalDeduction: sum\.totalDeduction \+ num\(row\.advance\) \+ num\(row\.deduction\) \+ num\(row\.garnishment\)/);
  assert.doesNotMatch(monthly, /1\. Hak Ediş Kontrolü/);
  assert.doesNotMatch(monthly, /2\. Kesinti ve Ödeme Kontrolü/);
  assert.doesNotMatch(monthly, /page-break-before:always/);
  assert.doesNotMatch(monthly, /class="stats"/);
  assert.doesNotMatch(monthly, /class="checks"/);
  assert.doesNotMatch(monthly, /printMonthlyControlReport[\s\S]{0,1200}finalizePayrollForOutput/);
});

test("payroll screen shows salary road overtime and sticky grand totals", () => {
  assert.match(monthly, /summaryBox\("Maaş", money\(summary\.salary\)\)/);
  assert.match(monthly, /summaryBox\("Yol", money\(summary\.road\)\)/);
  assert.match(monthly, /summaryBox\("Mesai", money\(summary\.overtime\)\)/);
  assert.match(monthly, /payroll-screen-total/);
  assert.match(css, /\.payroll-screen-total/);
});

test("official payroll outputs are read-only and month lock is the only edit lock", () => {
  assert.match(monthly, /const validatePayrollOutput/);
  assert.doesNotMatch(monthly, /Bordroyu Tamamla \/ PDF/);
  assert.doesNotMatch(monthly, /Tamamla \/ Excel/);
  assert.match(monthly, />Bordro PDF</);
  assert.ok(monthly.includes('"Ayı Kilitle"'));
  assert.ok(monthly.includes('"Kilidi Aç"'));
  assert.match(monthly, /runClose\(data\.close\?\.isLocked \? "UNLOCK" : "LOCK"\)/);
  assert.match(css, /IK_BORDRO_MONTH_LOCK_2026_10_07/);
});


test("all IK dialogs use the shared overflow-safe modal standard", () => {
  assert.match(css, /\/\* IK modal standard - all dialogs \*\//);
  assert.match(css, /\.modal-bg \.mb\{[\s\S]*overflow-y:auto;[\s\S]*overflow-x:hidden;/);
  assert.match(css, /\.modal-bg \.mf\{[\s\S]*margin:auto 0 0;/);
  assert.match(css, /\.modal-bg \.tw,[\s\S]*overflow:auto;/);
});

test("personnel card supports clear exit/reactivation plus simplified admin maintenance", () => {
  assert.match(monthly, /İşten Çıkış Bugün/);
  assert.match(monthly, /Aktife Geri Al/);
  assert.match(monthly, /adminMaintainIkAdvancedPerson/);
  assert.match(monthly, /canAdminMaintainPersonnel/);
  assert.match(monthly, /HKN Değiştir/);
  assert.match(monthly, />Birleştir<\/button>/);
  assert.match(monthly, />Sil<\/button>/);
  assert.match(monthly, /adminActionMessage/);
  assert.doesNotMatch(monthly, /adminCodeConfirm|adminDeleteConfirm|adminMergeConfirm/);
});


test("monthly payroll and movement list use only the selected period movements", () => {
  assert.match(monthly, /const periodMovements = useMemo/);
  assert.match(monthly, /String\(item\.date \|\| ""\)\.startsWith\(period\)/);
  assert.match(monthly, /return periodMovements\.filter/);
  assert.match(monthly, /const own = periodMovements\.filter/);
  assert.match(monthly, /\[periodMovements, payrollLines, rawEmployees\]/);
});


test("movement rows keep only edit and delete actions", () => {
  assert.doesNotMatch(monthly, /Hareket detayı açıldı/);
  assert.match(monthly, /onClick=\{\(\) => openFinance\(displayType, item\)\}>Düzenle<\/button>/);
  assert.match(monthly, /onClick=\{\(\) => deleteFinance\(item\)\}>Sil<\/button>/);
});

test("IK monthly payroll uses the same responsive dialog for manager and accounting sessions", () => {
  assert.match(monthly, /size="wide prepayroll-dialog"/);
  assert.match(css, /\.modal-bg \.modal\.prepayroll-dialog\{[\s\S]*?width:96vw/);
  assert.match(css, /\.modal-bg \.prepayroll-dialog \.payroll-final-layout\{[\s\S]*?grid-template-columns:clamp\(220px,17vw,310px\)/);
  assert.match(css, /container:ik-payroll-main \/ inline-size/);
  assert.match(css, /@container ik-payroll-main \(max-width:1080px\)/);
  assert.match(css, /@container ik-payroll-main \(max-width:760px\)/);
  assert.match(css, /@container ik-payroll-main \(max-width:480px\)/);
  assert.match(css, /\.modal-bg \.prepayroll-dialog \.form label\{[\s\S]*?font-size:clamp\(12px/);
  assert.match(monthly, /ilgili aya kaydedilir; kalıcı personel kartı ayrıca güncellenir/);
  assert.match(monthly, /Maaş\/Yol\/EK ve banka\/elden düzeltmesi yalnız seçilen aya aittir/);
});

test("IK personnel card uses one accessible layout across narrow and wide screens", () => {
  assert.match(monthly, /size="wide personnel-card-dialog"/);
  assert.match(css, /\.modal-bg \.modal\.personnel-card-dialog \{/);
  assert.match(css, /\.personnel-card-dialog \.modal-section-grid/);
  assert.match(css, /\.personnel-card-dialog \.form/);
  assert.match(css, /@media \(max-width: 900px\)/);
  assert.match(css, /@media \(max-width: 560px\)/);
});

test("fixed EK remains a permanent monthly personnel setting and can normalize a target payout", () => {
  assert.match(monthly, /Sabit EK Ödeme \(her ay\)/);
  assert.match(monthly, /Hedef Sabit Hakediş \(Maaş \+ Yol \+ EK\)/);
  assert.match(monthly, /EK ile Düzle/);
  assert.match(monthly, /allowMonthlyZeroExtra/);
  assert.match(monthly, /Bu personelin kalıcı EK ödemesi vardır/);
  assert.match(monthly, /const planExtra = num\(modalDraft\.extraPaymentAmount\)/);
  assert.match(monthly, /const sourceExtra = Math\.max\(round\(num\(modalDraft\.extraPaymentAmount\)\), 0\)/);
  assert.match(monthly, /const compensation = payrollCompensation\(employee, allEmployees\)/);
  assert.match(monthly, /draftPerson\(employee, rawMasterEmployees\)/);
  assert.match(monthly, /const refreshed = await refreshAfterWrite\(\)/);
});


test("personnel payment plan updates immediately and preserves one calculated remainder", () => {
  assert.match(monthly, /function personCardPaymentPlan\(/);
  assert.match(monthly, /const cardPlan = personCardPaymentPlan\(modalDraft\)/);
  assert.match(monthly, /const plan=personCardPaymentPlan\(next\)/);
  assert.match(monthly, /bankAmount:plan.bank,cashAmount:plan.cash/);
  assert.match(monthly, /readOnly=\{cardPlan.mode !== "BANKA_ELDEN"\}/);
  assert.match(monthly, /value=\{cardPlan.cash\} readOnly/);
  assert.match(monthly, /await printPayrollReport\(groupRows\)/);
  assert.match(monthly, /await validatePayrollOutput\(groupRows\)/);
});

 test("workspace navigation is only on home and payment provenance is visible", () => {
  assert.ok(shell.includes('page === "ozet" && <nav'));
  assert.ok(shell.includes('page === "ozet" && <div className="ik-pro-overview-strip"'));
  assert.ok(monthly.includes('paymentSource === "MONTH_OVERRIDE"'));
  assert.match(css,/ik-explain-money/);
});

 test("unconfirmed legacy payment channel cannot be treated as ready or printed", () => {
  assert.match(monthly,/!payrollRows\.some\(row => row\.saved\?\.paymentReviewRequired\)/);
  assert.match(monthly,/targetRows\.some\(row => row\.saved\?\.paymentReviewRequired\)/);
  assert.match(monthly,/paymentChannelConfirmed,/);
  assert.match(monthly,/Dönemsel Personel Ödeme Planını Kullan/);
});

 test("employee explanation uses the canonical payroll row in card and single-person dialog", () => {
  assert.match(monthly,/function EmployeePaymentExplanation\(/);
  assert.match(monthly,/const slip = payrollPresentation\(row\)/);
  assert.match(monthly,/modal === "personelMaasAciklama"/);
  assert.match(monthly,/Personele Göster/);
  assert.match(monthly,/const detailRows = historical \? \[\]/);
  assert.match(css,/ik-explain-money/);
});

 test("live acceptance separates verified roster paint from the pending payroll gate and renders every roster row", () => {
  assert.ok(monthly.indexOf("setLoadedScope(requestKey);") < monthly.indexOf("await periodResults"));
  assert.match(monthly,/const payrollReady = periodPrepared && !periodLoading/);
  assert.match(monthly,/Firma verisi yüklenemedi/);
  assert.match(monthly,/Geçmiş dönem ve güncel kart farklı/);
  assert.match(css,/\.ik-pro-roster-scroll,\.ik-monthly-pro \.ik-leave-roster-list\{max-height:none;height:auto;overflow:visible/);
  assert.match(css,/\.ik-dashboard-main\{display:grid/);
  assert.match(monthly,/aria-label="İzin personeli değiştir"/);
});

 test("two HR editing dialogs reserve a separate footer and avoid truncating names and payment totals", () => {
  assert.match(monthly,/footer = null/);
  assert.match(monthly,/ik-dialog-fixed-footer/);
  assert.match(monthly,/ik-dialog-jump/);
  assert.match(monthly,/ik-final-payment-hero/);
  assert.match(monthly,/ik-final-footer/);
  assert.match(monthly,/ik-permanent-card-disclosure/);
  assert.match(css,/\.ik-final-payment-hero b\{[^}]*white-space:nowrap/);
  assert.match(css,/\.payroll-person-rail-list button b\{white-space:normal;overflow:visible;text-overflow:clip/);
  assert.match(css,/\.ik-dialog-fixed-footer\{flex:0 0 auto/);
});

test("single card channel and nonsticky modal navigation", () => {
 assert.match(monthly,/Ödeme Tipi · Personel Kartı/);
 assert.match(monthly,/!updatePersonnelCard && !paymentChannelConfirmed/);
 assert.match(css,/\.ik-dialog-jump,\.modal-bg \.prepayroll-dialog \.person-modal-nav\{position:static/);
});

 test("mixed payment keeps invalid raw bank input and blocks save before normalization", () => {
   assert.match(monthly,/next\.cash = manual\.valid \? manual\.cash : ""/);
   assert.ok(monthly.indexOf("const selectedMaster = masterEmployees.find") < monthly.indexOf("const bankBasis = num(editor.bank)"));
   assert.match(monthly,/if \(!manual\.valid\) return setModalDraft/);
 });

test("person and final payroll successful writes use only one short auto-dismissed acknowledgement", () => {
  const person = monthly.slice(monthly.indexOf("const savePerson = async"), monthly.indexOf("const overtimeAmountFor ="));
  const payroll = monthly.slice(monthly.indexOf("const saveFinalPayrollControl = async"), monthly.indexOf("const openLeave ="));
  assert.match(person, /savedCard\?\.saved !== true/);
  assert.match(person, /formMessage: "",\s*changeNote: "",/);
  assert.match(person, /setNotice\(""\);\s*await refreshAfterWrite\(successMessage\)/);
  assert.match(payroll, /formMessage: "",\s*\}\)\);\s*setNotice\(""\);\s*const refreshed = await refreshAfterWrite\(\)/);
  assert.match(monthly, /saveFeedback\?\.phase !== "saved" \|\| saveFeedback\.message !== "Kaydedildi ✓"/);
  assert.match(monthly, /2200/);
  assert.match(monthly, /\["refresh-error","write-uncertain"\]/);
  assert.match(css, /\.ik-operation-feedback\.compact-success/);
});

test("person card uses separate tab panels with shared draft and navigation-only scroll reset", () => {
 assert.match(monthly,/aria-selected=\{personCardTab===id\}/);
 for (const id of ["ik-card-pay","ik-card-identity","ik-card-sgk","ik-card-admin"]) {
   assert.ok(monthly.includes('hidden={personCardTab !== "'+id+'"}'));
 }
 assert.match(monthly,/resetKey=\{\x60\$\{modalDraft.id/);
 assert.match(monthly,/if \(resetKey && bodyRef.current\) bodyRef.current.scrollTop = 0/);
 assert.match(css,/\[role="tabpanel"\]\[hidden\]/);
 assert.match(monthly,/cancelled \|\| operationRef.current \|\| busy \|\| modal/);
 assert.match(monthly,/sgkRosterTone/);
 assert.match(css,/\.ik-sgk-missing/);
});

 test("IK section picker retains all canonical routes and keyboard-accessible modal", () => {
  assert.match(shell, /className="ik-section-picker"/);
  assert.match(shell, /SECTION_ICONS/);
  assert.match(monthly, /onKeyDown=\{onDialogKey\}/);
  assert.match(monthly, /event\.key === "Escape"/);
  assert.match(monthly, /className="card ik-pro-log-panel"/);
  assert.match(monthly, /mergeServerPayrollTotal\(calcRow\(final\), saved\.final\)/);
  assert.match(monthly, /const needsReview = needsPayrollReview\(row\)/);
});
