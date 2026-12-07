import assert from "node:assert/strict";
import { splitPayment } from "../../../shared/ik-payroll-core.mjs";
import { readIkContractFile as readFileSync } from "../../../app/ky-erp-frontend/src/pages/modules/ik/monthly/ikContractSource.mjs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const frontend = (name: string) => readFileSync(resolve(here, "../../../app/ky-erp-frontend/src", name), "utf8");

test("IK payroll report and payment slips use the canonical print service contract", () => {
  const service = frontend("services/printService.js");
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");

  assert.match(service, /printHtmlDocument\(optionsOrHtml/);
  assert.match(service, /normalizePrintOptions/);
  assert.match(service, /buildPrintableDocument/);
  assert.match(service, /fullDocument/);
  assert.match(service, /win\.print\(\)/);

  assert.ok(page.includes(">Bordro PDF<"));
  assert.match(page, /10['’]lu Fiş/);
  assert.ok(page.includes(">Tek Kişi Fiş<"));
  assert.ok(page.includes("printHtmlDocument({ title: `İK Ödeme Listesi"));
  assert.ok(page.includes("printHtmlDocument({ title: `Toplu Personel Ödeme Fişleri"));
  assert.ok(page.includes("printHtmlDocument({ title: `Ödeme Fişi"));
  assert.doesNotMatch(page, /printHtmlDocument\(html,/);
});

test("IK bulk slip output keeps selected-person filtering and ten-up A4 pagination", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  assert.match(page, /selectedPayrollIds\.includes\(row\.employee\.id\)/);
  assert.match(page, /for \(let index = 0; index < rows\.length; index \+= 10\)/);
  assert.match(page, /@page\{size:A4 portrait/);
  assert.match(page, /grid-template-columns:1fr 1fr/);
  assert.match(page, /grid-template-rows:repeat\(5,1fr\)/);
  assert.match(page, /class="cut-slot"/);
});


test("IK finance movement keeps the selected employee and supports legal overtime multipliers", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  const cloud = readFileSync(resolve(here, "ik-relational-cloud.ts"), "utf8");

  assert.ok(page.includes("Hafta içi %50 (x1,5)"));
  assert.ok(page.includes("Hafta sonu %100 (x2)"));
  assert.ok(page.includes("overtimeMultiplier"));
  assert.match(page, /draft\.adjustmentType === "Toplu avans"\) payload\.employeeIds/);
  assert.match(page, /else payload\.employeeId = draft\.employeeId/);

  assert.match(cloud, /const isBulkAdvance =/);
  assert.match(cloud, /const singleEmployeeId = text\(body\.employeeId\)/);
  assert.match(cloud, /SINGLE_EMPLOYEE_ONLY/);
  assert.match(cloud, /overtimeAmountForEmployee/);
  assert.match(cloud, /calculateOvertimeAmount/);
  assert.match(cloud, /employee_id=\?,date=\?,adjustment_type=/);
  assert.match(cloud, /advancedEmployeeVisible/);
});

test("IK bulk slips are compact ten-up A4 cards with strong cash and total fields", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  assert.match(page, /<span>AVANS<\/span>/);
  assert.match(page, /<span>KESİNTİ<\/span>/);
  assert.ok(page.includes("ELDEN"));
  assert.ok(page.includes("TOPLAM TUTAR"));
  assert.ok(page.includes("Personel İmza"));
  assert.ok(page.includes("Ödeme Yapan"));
  assert.match(page, /<span>YOL<\/span>/);
  const slips = page.slice(page.indexOf("const slipCardHtml ="),page.indexOf("const slipCss ="));
  assert.doesNotMatch(slips, /slip\.(mainNet|mainGross|mainBank|mainCash|extra)\b/);
  assert.doesNotMatch(slips, /EK HARİÇ|EK DAHİL|EK \(KUPON\)/);
  assert.equal((slips.match(/<span>TOPLAM TUTAR<\/span>/g)||[]).length,2);
  assert.match(slips, /money\(slip\.gross\)/);
  assert.match(slips, /money\(slip\.bank\)/);
  assert.match(slips, /money\(slip\.cash\)/);
  assert.match(slips, /money\(slip\.extraCoupon\)/);
  assert.match(slips, /money\(slip\.wageTotal\)/);
  assert.match(slips, /money\(slip\.fullNet\)/);
  assert.match(slips, /class="compact-legal"[\s\S]*?<span>BANKA<\/span>[\s\S]*?<div class="cash"><span>ELDEN<\/span>/);
  assert.match(page, /\.compact-grid \.compact-legal\{grid-column:1\/-1\}/);
  assert.equal((slips.match(/<span>✂ EK<\/span>/g)||[]).length,2);
  assert.doesNotMatch(slips, /Toplama dahil|Toplam tutara dahil|slip\.(couponBank|couponCash)\b/);
  const preview = page.slice(page.indexOf('<div className="print-sheet"><h2>{modal === "fis"'),page.indexOf('<ModalFooter onClose={() => setModal(null)} actions={modal === "fis"'));
  assert.match(preview, /<span>TOPLAM TUTAR<\/span><b>\{money\(slip\?\.fullNet\)\}/);
  assert.match(preview, /<span>✂ EK<\/span><b>\{money\(slip\?\.extraCoupon\)\}/);
  assert.doesNotMatch(preview, /Toplama dahil|Toplam tutara dahil/);
  assert.match(page, /payrollPresentation\(row\)\.reconciled/);
  assert.match(page, /index \+= 10/);
  assert.match(page, /grid-template-rows:repeat\(5,1fr\)/);
  assert.match(page, /\.compact-grid \.cash/);
  assert.match(page, /\.compact-grid \.total/);
});


test("IK refresh uses canonical personnel and latest-wins request guard", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  const cloud = readFileSync(resolve(here, "ik-relational-cloud.ts"), "utf8");

  assert.match(page, /loadRequestRef = useRef/);
  assert.match(page, /if \(activeRequest\.promise\) \{/);
  assert.match(page, /if \(!afterWrite && activeRequest\.key === requestKey\) return activeRequest\.promise/);
  assert.match(page, /loadRequestRef\.current\.seq !== requestId/);
  assert.match(page, /canonicalEmployeeIds/);
  assert.match(page, /currentIds\.has\(item\.employeeId\)/);

  assert.match(cloud, /const allEmployees = rawEmployeesWithCalc\.map/);
  assert.match(cloud, /rawEmployees: allEmployees/);
  assert.match(cloud, /IK_PERSON_CARD_CALC_SCOPE/);
  assert.match(cloud, /visibleEmployeeIds/);
  assert.match(cloud, /payroll: payroll\.filter/);
});

test("IK reference person stays informational while overtime uses the employee real salary", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  const cloud = readFileSync(resolve(here, "ik-relational-cloud.ts"), "utf8");

  assert.match(page, /baseEmployeeId \? rawEmployees\.find/);
  assert.match(page, /const employee = rawEmployees\.find/);
  assert.match(page, /const baseSalary = payrollCompensation\(employee, rawEmployees\)\.actualSalary/);
  assert.match(cloud, /async function currentRealSalary/);
  assert.match(cloud, /SELECT base_employee_id,extra_payment_amount FROM ik_person_card_settings/);
  assert.match(cloud, /const real = resolveReferencePay\(employee\.salary, reference\?\.salary/);
  assert.match(cloud, /return calculateOvertimeAmount\(salary, hours, multiplierValue, divisor\)/);
  assert.doesNotMatch(cloud, /new Map\(rawEmployees\.map/);
  assert.match(cloud, /text\(body\.note \?\? overtimeMetaFromNote\(current\.note\)\.note\)/);
  assert.match(cloud, /exit_date=excluded\.exit_date/);
});


test("payroll print HTML escapes employee-entered text and shows every payment component", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");

  assert.match(page, /function escapeHtml\(value\)/);
  assert.match(page, /replaceAll\("&", "&amp;"\)/);
  assert.match(page, /escapeHtml\(row\.employee\.fullName\)/);
  assert.match(page, /escapeHtml\(row\.employee\.code \|\| "-"\)/);
  assert.match(page, /escapeHtml\(row\.employee\.department \|\| "Bölüm yok"\)/);

  for (const label of ["Maaş", "Yol", "EK", "Mesai", "Avans", "Kesinti", "İcra/Haciz", "BANKA", "ELDEN", "TOPLAM TUTAR"]) {
    assert.ok(page.includes(label), `Eksik fiş/rapor alanı: ${label}`);
  }
});

test("payroll print checks bank, cash and earnings without faking a balanced net", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  const cloud = readFileSync(resolve(here, "ik-relational-cloud.ts"), "utf8");

  assert.match(page, /import \{ payrollPresentation \}/);
  assert.match(page, /function paymentSplitByType\(paymentType, netValue, bankValue = 0, bankDeductionsValue = 0\)/);
  assert.match(page, /return coreSplitPayment\(paymentType, netValue, bankValue, bankDeductionsValue\)/);
  assert.deepEqual(splitPayment("Banka + Elden",1000,800,100),{bank:700,cash:300,mode:"BANKA_ELDEN"});
  assert.deepEqual(splitPayment("Banka + Elden",1000,2000,0),{bank:1000,cash:0,mode:"BANKA_ELDEN"});
  assert.match(page, /const slipPayment = \(row\) => payrollPresentation\(row\)/);
  assert.match(page, /const autoBalanceFinalPayment = \(\) =>/);
  assert.match(page, /const modalPayment = paymentSplitByType\(modalDraft\.paymentType, preBaseTotals\.net, modalDraft\.bankAmount, movementBankDeductions\)/);
  assert.match(page, /const sourcePayment = paymentSplitByType\(modalDraft\.paymentType, sourcePlanEarnings, modalDraft\.bankAmount\)/);
  assert.doesNotMatch(page, /Banka \+ elden net odeme ile eslesmiyor\. Devam edilsin mi/);
  assert.match(cloud, /PAYMENT_TOTAL_MISMATCH/);
  assert.match(cloud, /PAYMENT_SOURCE_MISMATCH/);
  assert.match(cloud, /function paymentSplitByTypeAndSource/);
  assert.match(cloud, /return coreSplitPayment\(paymentTypeValue, netValue, bankPlanValue, bankDeductionsValue\)/);
  assert.match(cloud, /calculatePayrollAmounts/);
});

test("payment list PDF is a compact single-row list and prints one totals row only at the end", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  const start = page.indexOf("const printPayrollReport = async");
  const end = page.indexOf("const legalLabel =", start);
  const block = page.slice(start, end);

  assert.match(page, /const exportPayroll = async \(\) =>/);
  assert.match(page, /excelRows\.push\(\{/);
  assert.match(page, /personel: "TOPLAM"/);
  assert.match(block, /const rows = Array\.isArray\(explicitRows\) \? explicitRows : payrollRows\.filter/);
  assert.match(page, /await printPayrollReport\(groupRows\)/);
  assert.match(block, /<h1>İK Ödeme Listesi<\/h1>/);
  assert.match(block, /Personel \/ HKN/);
  for (const label of ["Maaş","Yol","EK","Mesai","Avans","Kesinti","İcra/Haciz","Banka","Elden","Net"]) {
    assert.ok(block.includes(`>${label}<`), `Eksik ödeme listesi kolonu: ${label}`);
  }
  assert.match(block, /<tr class="total-row">/);
  assert.match(block, /TOPLAM · \$\{rows\.length\} personel/);
  assert.doesNotMatch(block, /<tfoot>/);
  assert.doesNotMatch(block, /Hak Ediş<\/th>/);
  assert.doesNotMatch(block, /Durum<\/th>/);
  assert.match(block, /toplam yalnız listenin en sonunda bir kez gösterilir/);
  assert.ok(page.includes(">Bordro PDF<"));
  assert.ok(page.includes(">Excel<"));
  assert.doesNotMatch(page, /Tamamla \/ Excel/);
});


test("single slip can select, edit and reprint only one person while bulk page eleven starts a new page", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");

  assert.match(page, /const printSlip = async \(row = payrollRows\.find\(\(item\) => item\.employee\.id === selected\?\.id\)\)/);
  assert.match(page, /Fişi alınacak personel/);
  assert.match(page, /Yanlışsa Düzenle/);
  assert.match(page, /Sadece Bu Fişi Yazdır \/ PDF/);
  assert.match(page, /onClick=\{\(\) => printSlip\(row\)\}/);
  assert.match(page, /for \(let index = 0; index < rows\.length; index \+= 10\) pages\.push\(rows\.slice\(index, index \+ 10\)\)/);
  assert.match(page, /page-break-after:always/);
  assert.match(page, /\.page:last-child\{page-break-after:auto\}/);
});

test("bordro Excel exports the same core amounts shown on screen", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");

  for (const field of [
    "maas: row.salary",
    "yol: row.road",
    "ek: row.extra",
    "mesai: row.overtime",
    "avans: row.advance",
    "kesinti: row.deduction",
    "icraHaciz: row.garnishment",
    "toplamOdeme: row.net",
    "banka: row.bank",
    "elden: row.cash",
  ]) {
    assert.ok(page.includes(field), `Eksik Excel bordro alanı: ${field}`);
  }
});


test("ordinary refresh serializes active reads; confirmed write refresh supersedes the obsolete snapshot", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");

  assert.match(page, /const load = useCallback\(async \(\{ force = false, silent = false, afterWrite = false \} = \{\}\) =>/);
  assert.match(page, /if \(!afterWrite && activeRequest\.key === requestKey\) return activeRequest\.promise/);
  assert.match(page, /const requestId = activeRequest\.seq \+ 1/);
  assert.match(page, /load\(\{ force: true, silent: true, afterWrite: true \}\)/);
  assert.match(page, /loadRequestRef\.current\.seq !== requestId \|\| currentDataScopeRef\.current !== requestKey/);
  assert.match(page, /const go = \(target\) => \{[\s\S]*load\(\{ force: true \}\)/);
});


test("same-scope reads coalesce; a new period invalidates obsolete responses without waiting", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  assert.match(page, /if \(activeRequest\.promise\) \{/);
  assert.match(page, /if \(!afterWrite && activeRequest\.key === requestKey\) return activeRequest\.promise/);
  assert.match(page, /const requestId = activeRequest\.seq \+ 1/);
  assert.match(page, /currentDataScopeRef\.current !== requestKey/);
  assert.match(page, /loadRequestRef\.current\.seq !== requestId/);
});


test("retired personnel and monthly SGK are independent and PDKS mismatch is internal", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  const cloud = readFileSync(resolve(here, "ik-relational-cloud.ts"), "utf8");

  assert.match(page, /Personel Statüsü/);
  assert.match(page, /value="RETIRED">Emekli/);
  assert.match(page, /SGK Gün \(Kayıt\)/);
  assert.match(page, /PDKS Kartlı Gün \(Kontrol\)/);
  assert.match(page, /PDKS kartlı gün yalnız kontrol verisidir/);
  assert.match(page, /personnelStatus: modalDraft\.personnelStatus/);
  assert.match(page, /sgkDays: modalDraft\.sgkFollow === "SGKLI"/);

  assert.match(cloud, /ik_person_hr_profiles/);
  assert.match(cloud, /ik_person_monthly_compliance/);
  assert.match(cloud, /COUNT\(DISTINCT work_date\) AS card_days/);
  assert.match(cloud, /sgkPdksMatch/);
});

test("SGK status no longer forces bank payment or legacy fixed bank amount", () => {
  const cloud = readFileSync(resolve(here, "ik-relational-cloud.ts"), "utf8");

  assert.doesNotMatch(cloud, /enteredBank \|\| 28075\.5/);
  assert.doesNotMatch(cloud, /sgk === "YOK" \|\| cashOnly/);
  assert.match(cloud, /const plan = calculatePermanentPaymentPlan\(salary, road, body\.extraPaymentAmount, Boolean\(text\(body\.baseEmployeeId\)\), requestedPayment, enteredBank\)/);
  assert.match(cloud, /const split = paymentSplitByTypeAndSource\(paymentType, total, bankPlan\)/);
  assert.match(cloud, /return coreSplitPayment\(paymentTypeValue, netValue, bankPlanValue, bankDeductionsValue\)/);
  assert.deepEqual(splitPayment("Elden",49780,28075),{bank:0,cash:49780,mode:"ELDEN"});
  assert.deepEqual(splitPayment("Banka",49780,28075),{bank:49780,cash:0,mode:"BANKA"});
});


test("IK payroll period persists and new periods require explicit preparation", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");

  assert.match(page, /kyerp\.ik\.selected-period\.v2/);
  assert.doesNotMatch(page, /kyerp\.ik\.prepared-periods\.v2/);
  assert.match(page, /function previousPeriod\(\)/);
  assert.match(page, /const initial = readStoredIkPeriod\(companyId\)/);
  assert.match(page, /const periodPrepared = preparedPeriods\.includes\(period\)/);
  assert.match(page, /Bilgileri Hazırla/);
  assert.match(page, /preparePeriod/);
  assert.match(page, /getIkAdvancedPeriodState/);
  assert.match(page, /prepareIkAdvancedPeriod/);
  assert.match(page, /const authoritativePrepared = !periodStateFailed/);
  assert.match(page, /const includePayroll = authoritativePrepared/);
  assert.match(page, /payrollReady \? employees\.map/);
});

test("IK overview is finance-focused and leaves live attendance operations to PDKS", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");

  assert.doesNotMatch(page, /getPdksLiveDashboard/);
  assert.doesNotMatch(page, /Bugün kart basan/);
  assert.doesNotMatch(page, /Bugün gelmeyen/);
  assert.doesNotMatch(page, /Eksik basım/);
  assert.doesNotMatch(page, /Bugün yıllık izinde/);
  assert.match(page, /Kontrol ve yapılacak işler/);
  assert.match(page, /Hızlı Finans İşlemleri/);
  assert.match(page, /Giriş\/çıkış, puantaj, vardiya, terminal ve izin hareketleri PDKS bölümündedir/);
  assert.match(page, /Mesai Ekle/);
  assert.match(page, /Avans Ekle/);
  assert.match(page, /Kesinti Ekle/);
  assert.match(page, /Son Bordro Kontrolü/);
  assert.match(page, /Tek Kişi Fişi/);
});

test("payroll final control exposes every financial value and saves back to canonical sources", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  const api = frontend("services/ik/monthlyApi.js");
  const cloud = readFileSync(resolve(here, "ik-relational-cloud.ts"), "utf8");

  assert.match(page, /const modalTitle = finalMode \? "Son Bordro Kontrolü" : "Bordro Öncesi Giriş Kontrolü"/);
  for (const label of ["Maaş", "Yol", "EK Ödeme", "Mesai Toplamı", "Avans Toplamı", "Kesinti Toplamı", "İcra \/ Haciz", "Bankadan Ödenecek", "Elden Ödenecek"]) {
    assert.ok(page.includes(label), `Eksik son kontrol alanı: ${label}`);
  }
  assert.match(page, /saveFinalPayrollControl/);
  assert.match(page, /saveIkAdvancedFinalPayrollControl/);
  const finalStart = page.indexOf("const saveFinalPayrollControl = async");
  const finalEnd = page.indexOf("const openLeave =", finalStart);
  const finalBlock = page.slice(finalStart, finalEnd);
  assert.match(finalBlock, /const savedFinal = await saveIkAdvancedFinalPayrollControl/);
  assert.doesNotMatch(finalBlock, /saveIkAdvancedPersonCard/);
  assert.match(page, /Ana Plan Salt Okunur/);
  assert.doesNotMatch(page, /modal === "bordroDuzelt"/);
  assert.doesNotMatch(page, /savePayrollOverride/);
  assert.match(api, /\/ik\/advanced\/payroll\/final-control/);

  assert.match(cloud, /async function saveAdvancedPayrollFinalControl/);
  assert.doesNotMatch(cloud, /pushCorrection\(/);
  assert.match(cloud, /OVERTIME_SOURCE_REQUIRED/);
  assert.match(cloud, /syncOvertimeSource/);
  assert.match(cloud, /UPDATE hr_monthly_adjustments_v2 SET amount=\? WHERE id=\?/);
  assert.match(cloud, /const toCents =/);
  assert.match(cloud, /syncCanonicalSource/);
  assert.match(cloud, /UPDATE hr_monthly_adjustments_v2 SET amount=\?,payment_method=\?,payroll_effect=\?,adjustment_type=\? WHERE id=\?/);
  assert.match(cloud, /FINANCE_SOURCE_AMBIGUOUS/);
  assert.match(cloud, /DERIVED_DEDUCTION_LOCKED/);
  assert.match(cloud, /sourceCreatedIds/);
  assert.match(cloud, /sourceDeletedIds/);
  assert.match(cloud, /PAYMENT_TOTAL_MISMATCH/);
  assert.match(cloud, /PAYMENT_SOURCE_MISMATCH/);
  assert.match(cloud, /UPDATE hr_monthly_adjustments_v2 SET payment_method=\? WHERE id=\?/);
  assert.match(cloud, /UPDATE hr_monthly_adjustments_v2 SET adjustment_type=\? WHERE id=\?/);
  assert.match(cloud, /const bankDeductionsAfter = Math\.max/);
  assert.match(cloud, /"FINAL_CONTROL"/);
  assert.match(cloud, /Yalnız aylık bordro ve dönem hareketleri güncellendi/);
  assert.match(cloud, /Aylık bordro ve kalıcı personel kartı güncellendi/);
  assert.match(cloud, /await c\.env\.DB\.batch\(statements\)/);
  assert.match(cloud, /status=excluded\.status/);
  assert.match(cloud, /app\.post\("\/api\/ik\/advanced\/payroll\/final-control"/);
});


test("reference-linked EK comes from permanent person card and stays in each monthly payroll", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  const cloud = readFileSync(resolve(here, "ik-relational-cloud.ts"), "utf8");

  assert.match(page, /extraPaymentAmount: sourceExtra/);
  assert.match(page, /const compensation = payrollCompensation\(employee, rawEmployees\)/);
  assert.match(page, /const extra = compensation\.extra/);
  assert.match(cloud, /export function resolveReferencePay/);
  assert.match(cloud, /const extraPaymentAmount = baseEmployee/);
  assert.match(cloud, /const hasExplicitExtra = body\.extraPaymentAmount/);
  assert.match(cloud, /REFERENCE_EXTRA_TOTAL_MISMATCH/);
  assert.match(page, /Sabit EK Ödeme \(her ay\)/);
  assert.match(cloud, /const extra = split\.extra/);
  assert.match(cloud, /const realSalaryForMaster = referenceEmployee/);
  assert.match(cloud, /REFERENCE_BASE_MISMATCH/);
});


test("IK canonical month survives auxiliary read failures and uses Istanbul business dates", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  assert.match(page, /Promise\.allSettled/);
  assert.match(page, /resultState\.status !== "fulfilled"/);
  assert.match(page, /auxiliaryFailed/);
  assert.match(page, /timeZone: "Europe\/Istanbul"/);
  assert.match(page, /istanbulDateKey\(\)/);
});

test("PDKS report people query follows the selected historical year and month", () => {
  const report = frontend("pages/pdks/PdksReportCenter.jsx");
  assert.match(report, /getPdksPeople\(\{mainCompanyId:activeMainCompany\?\.slug\|\|activeMainCompany\?\.id,year,month\}\)/);
});

test("IK validates monthly SGK before card writes and source corrections stay editable", () => {
  const cloud = readFileSync(resolve(here, "ik-relational-cloud.ts"), "utf8");
  const cardSaveStart = cloud.indexOf("async function savePersonCard");
  const cardSaveEnd = cloud.indexOf("async function updateMonthlyEmployeeFromCard", cardSaveStart);
  const cardSave = cloud.slice(cardSaveStart, cardSaveEnd);
  assert.ok(cardSave.indexOf("SGK_DAYS_INVALID") < cardSave.indexOf("INSERT INTO ik_person_card_settings"));
  assert.doesNotMatch(cloud, /FINAL_CONTROL_CORRECTION_IMMUTABLE/);
  assert.match(cloud, /FINANCE_UPDATE/);
  assert.match(cloud, /FINANCE_DELETE/);
  assert.match(cloud, /PERSONNEL_VERSION_CONFLICT/);
  assert.match(cloud, /HIRE_DATE_REQUIRED/);
  assert.match(cloud, /const activePassive = effectiveExitDate \? "Pasif" : "Aktif"/);
  assert.match(cloud, /hrTodayIstanbul\(\)/);
});

test("kıdem preview keeps the complete payroll settlement breakdown", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  const start = page.indexOf('modal === "fis" || modal === "kidemCikti"');
  const end = page.indexOf('if (modal === "topluOdeme")', start);
  const block = page.slice(start, end);
  for (const label of ["Maaş","Yol","EK","Mesai","Avans","Özel Kesinti","İcra / Haciz","Banka","Elden","Toplam"]) {
    assert.ok(block.includes(label), `Eksik kıdem alanı: ${label}`);
  }
  assert.match(block, /Ayrılış Ödeme Özeti|AYRILIŞ ÖDEME ÖZETİ/);
});


test("unified source editor supports serial personnel review without closing", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  const css = frontend("pages/modules/ik/monthly/ik.advanced.css");
  const cloud = readFileSync(resolve(here, "ik-relational-cloud.ts"), "utf8");

  assert.match(page, /switchPayPlanPerson/);
  assert.match(page, /Personel Seç/);
  assert.match(page, /← Önceki/);
  assert.match(page, /Sonraki →/);
  assert.match(page, /Yalnız Bu Ayı Kaydet/);
  assert.match(page, /Personel Kartını Güncelle/);
  assert.match(page, /Bordro Öncesi Giriş Kontrolü/);
  assert.match(page, /personMovements/);
  assert.match(page, /payroll-person-rail-list/);

  assert.match(css, /payroll-final-layout/);
  assert.match(css, /payroll-person-rail/);
  assert.match(css, /payroll-control-grid/);
  assert.match(cloud, /PAYMENT_TOTAL_MISMATCH/);
});


test("open month reflects its current dated movements but monthly-only overrides and paid history stay isolated", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  const cloud = readFileSync(resolve(here, "ik-relational-cloud.ts"), "utf8");

  assert.match(page, /sourceChangedSinceSave: Boolean\(saved\.sourceChangedSinceSave\)/);
  assert.match(page, /paidLocked: Boolean\(saved\.frozen\)/);
  assert.match(page, /monthOverride:/);
  assert.match(cloud, /const monthlyOverride = Boolean/);
  assert.match(cloud, /const final = frozen \? savedFinal! : currentFinal/);
  assert.match(cloud, /PAYROLL_PAID_LOCKED/);
});


test("one-cent finance edits update the canonical row instead of creating correction rows", () => {
  const cloud = readFileSync(resolve(here, "ik-relational-cloud.ts"), "utf8");
  const start = cloud.indexOf("async function saveAdvancedPayrollFinalControl");
  const end = cloud.indexOf("async function saveAdvancedPayrollLines", start);
  const block = cloud.slice(start, end);
  assert.match(block, /const toCents = \(value: unknown\) => Math\.round\(number\(value\) \* 100\)/);
  assert.match(block, /toCents\(target\) === toCents\(currentAmount\)/);
  assert.match(block, /UPDATE hr_monthly_adjustments_v2 SET amount=\?,payment_method=\?,payroll_effect=\?,adjustment_type=\? WHERE id=\?/);
  assert.doesNotMatch(block, /Math\.abs\(delta\) <= 0\.01/);
  assert.doesNotMatch(block, /Bordro kaynak kontrolü · önce/);
});


test("single overtime source is updated in place without correction rows", () => {
  const cloud = readFileSync(resolve(here, "ik-relational-cloud.ts"), "utf8");
  const start = cloud.indexOf("async function saveAdvancedPayrollFinalControl");
  const end = cloud.indexOf("async function saveAdvancedPayrollLines", start);
  const block = cloud.slice(start, end);
  assert.match(block, /ensureUnambiguous\("Mesai"/);
  assert.match(block, /syncOvertimeSource/);
  assert.match(block, /OVERTIME_SOURCE_REQUIRED/);
  assert.doesNotMatch(block, /rawHours/);
  assert.doesNotMatch(block, /hour_or_day=\?,amount=\?/);
  assert.match(block, /UPDATE hr_monthly_adjustments_v2 SET amount=\? WHERE id=\?/);
  assert.doesNotMatch(block, /pushCorrection\(/);
});
