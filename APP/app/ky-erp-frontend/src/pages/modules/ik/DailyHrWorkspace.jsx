import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  FileSpreadsheet,
  LockKeyhole,
  Moon,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Search,
  Sun,
  Trash2,
  UserPlus,
  UserRound,
  Users,
  WalletCards,
  X,
  Zap,
} from "lucide-react";
import {
  applyDailyExcel,
  createDailyEmployee,
  deleteDailyEmployee,
  getDailyAttendance,
  getDailyAudit,
  getDailyEmployees,
  getDailyFocusedRecords,
  getDailyPaymentHistory,
  getDailyPaymentPool,
  getDailyPaymentAdjustments,
  addDailyPaymentAdjustment,
  voidDailyPaymentAdjustment,
  getDailyPeriodPaymentStatus,
  getDailyPeriodLock,
  getDailyActiveRange,
  getDailyRoster,
  getDailyRevisions,
  getDailySyncState,
  getDailyWeeklySummary,
  cancelDailyPayment,
  createDailyPayment,
  previewDailyExcel,
  saveDailyFocusedRecords,
  saveDailyActiveRange,
  saveDailyRoster,
  setDailyPeriodLock,
  updateDailyEmployee,
} from "../../../services/dailyOpsApi";
import { printHtmlDocument } from "../../../services/printService";
import QuickRosterPicker from "./QuickRosterPicker";
import DailyEmployeeWorkPaymentHistory from "./DailyEmployeeWorkPaymentHistory";
import { dailyPeriodScope, dailyRangeScope, dailyFocusedScope, assessDailyPeriodLocks, dailyWriteGate } from "../../../services/dailyOpsIntegrity";
import { persistDailyRosterMember } from "../../../services/dailyOpsPersonnelFlow";
import { dailyWorkDateInRange, reconcileDailyWeeklyReport, paginateDailyPrintRows } from "../../../services/dailyOpsReportIntegrity";
import { exportRowsToExcelFile } from "../../../utils/excelExport";
import "./daily-hr-workspace.css";
import "./daily-hr-workspace-final.css";
import "./daily-quick-entry-card-v2.css";

const VALID_VIEWS = new Set(["daily-dashboard", "daily-entry", "daily-cards", "daily-weekly", "daily-payments"]);
const RANGE_KEY = "kyerp.dailyOperations.range.v5";
// Tek tarih aralığı, bütün Günlük Operasyon alt ekranlarında ortak.
const PAYMENT_POOL_RANGE_KEY = RANGE_KEY;
const PAYMENT_HISTORY_RANGE_KEY = RANGE_KEY;
const LIVE_SYNC_INTERVAL_MS = 5000;
const DAILY_SYNC_CHANNEL = "kyerp.dailyOperations.live.v1";
const QUICK_ROW_HEIGHT_KEY = "kyerp.dailyOperations.quickRowHeight.v4";
const QUICK_CARD_WIDTH_KEY = "kyerp.dailyOperations.quickCardWidth.v5";
function readQuickRowHeight() {
  try {
    const value = Number(window.localStorage.getItem(QUICK_ROW_HEIGHT_KEY));
    return Number.isFinite(value) && value >= 30 && value <= 60 ? value : 38;
  } catch { return 38; }
}
function writeQuickRowHeight(value) {
  try { window.localStorage.setItem(QUICK_ROW_HEIGHT_KEY, String(value)); } catch { /* optional browser preference */ }
}
function readQuickCardWidth() {
  try {
    const value = Number(window.localStorage.getItem(QUICK_CARD_WIDTH_KEY));
    return Number.isFinite(value) && value >= 205 && value <= 320 ? value : 220;
  } catch { return 260; }
}
function writeQuickCardWidth(value) {
  try { window.localStorage.setItem(QUICK_CARD_WIDTH_KEY, String(value)); } catch { /* optional browser preference */ }
}
const EMPTY_PERSON = { id: "", name: "", personnelNo: "", role: "", broker: "Direkt", dayRate: 0, nightRate: 0, note: "", active: true };
const ROLE_ORDER = ["MAKİNACI", "SERİMCİ", "BOYACI", "VASIFSIZ"];

function pad(value) { return String(value).padStart(2, "0"); }
function localDateKey(date = new Date()) { return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`; }
function addDays(value, amount) {
  const [year, month, day] = String(value || "").split("-").map(Number);
  if (!year || !month || !day) return "";
  return localDateKey(new Date(year, month - 1, day + amount, 12));
}
function startOfWeek(value = localDateKey()) {
  const [year, month, day] = String(value || "").split("-").map(Number);
  const date = new Date(year, month - 1, day, 12);
  return addDays(value, 1 - (date.getDay() || 7));
}
function defaultRange() { const start = startOfWeek(); return { start, end: addDays(start, 6) }; }
function defaultPaymentRange() { const start = startOfWeek(); return { start, end: addDays(start, 6) }; }
function paymentPresetRange(mode, today = localDateKey()) {
  const start = startOfWeek(today);
  const [year, month] = today.split("-").map(Number);
  if (mode === "today") return { start: today, end: today };
  if (mode === "week") return { start, end: addDays(start, 6) };
  if (mode === "lastWeek") { const previous = addDays(start, -7); return { start: previous, end: addDays(previous, 6) }; }
  if (mode === "month") return { start: `${year}-${pad(month)}-01`, end: localDateKey(new Date(year, month, 0, 12)) };
  if (mode === "lastMonth") { const d = new Date(year, month - 2, 1, 12); return { start: localDateKey(d), end: localDateKey(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12)) }; }
  if (mode === "year") return { start: `${year}-01-01`, end: today };
  return defaultPaymentRange();
}
function rangeSpanDays(start, end) {
  if (!start || !end || end < start) return 0;
  const [sy, sm, sd] = String(start).split("-").map(Number);
  const [ey, em, ed] = String(end).split("-").map(Number);
  if (!sy || !sm || !sd || !ey || !em || !ed) return 0;
  const a = Date.UTC(sy, sm - 1, sd);
  const b = Date.UTC(ey, em - 1, ed);
  return Math.floor((b - a) / 86400000) + 1;
}
function rangeDays(start, end) {
  const days = [];
  if (!start || !end || end < start) return days;
  for (let cursor = start; cursor <= end && days.length < 31; cursor = addDays(cursor, 1)) days.push(cursor);
  return days;
}
function readRange() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RANGE_KEY) || "null");
    if (/^\d{4}-\d{2}-\d{2}$/.test(parsed?.start || "") && /^\d{4}-\d{2}-\d{2}$/.test(parsed?.end || "") && parsed.end >= parsed.start) return parsed;
  } catch { /* optional storage */ }
  return defaultRange();
}
function writeRange(range) { try { window.localStorage.setItem(RANGE_KEY, JSON.stringify(range)); } catch { /* optional storage */ } }
function readNamedRange(key, fallback = defaultPaymentRange) {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) || "null");
    if (/^\d{4}-\d{2}-\d{2}$/.test(parsed?.start || "") && /^\d{4}-\d{2}-\d{2}$/.test(parsed?.end || "") && parsed.end >= parsed.start) return parsed;
  } catch { /* optional storage */ }
  return fallback();
}
function writeNamedRange(key, range) { try { window.localStorage.setItem(key, JSON.stringify(range)); } catch { /* optional storage */ } }
function sameRange(a, b) { return Boolean(a?.start && b?.start && a.start === b.start && a.end === b.end); }
function number(value) { const parsed = Number(String(value ?? "").replace(",", ".")); return Number.isFinite(parsed) ? parsed : 0; }
function money(value) { return new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY", maximumFractionDigits: 2 }).format(number(value)); }
function dateText(value, short = false) {
  if (!value) return "-";
  const [year, month, day] = String(value).slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return String(value);
  return new Intl.DateTimeFormat("tr-TR", short ? { day: "2-digit", month: "short" } : { day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(year, month - 1, day, 12));
}
function longDateText(value) {
  if (!value) return "-";
  const [year, month, day] = String(value).slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return String(value);
  return new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "long", year: "numeric", weekday: "long" }).format(new Date(year, month - 1, day, 12));
}
function dateTimeText(value) {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat("tr-TR", { dateStyle: "short", timeStyle: "short" }).format(date);
}
function normalizeText(value) { return String(value || "").trim().toLocaleUpperCase("tr-TR").replace(/\s+/g, " "); }
function roleLabel(value) {
  const raw = String(value || "").trim().replace(/\s+/g, " ");
  const key = normalizeText(raw);
  if (["MAKİNACI", "MAKINACI", "MAKİNECİ", "MAKINECI"].includes(key)) return "Makinacı";
  if (["SERİMCİ", "SERIMCI", "SERİM", "SERIM"].includes(key)) return "Serimci";
  if (key === "USTA") return "Usta";
  if (key === "BOYACI") return "Boyacı";
  if (["VASIFSIZ", "VASIFSİZ"].includes(key)) return "Vasıfsız";
  return raw;
}
function employeeOf(row = {}) {
  return { ...EMPTY_PERSON, ...row, id: String(row.id || ""), name: row.fullName || row.name || "", personnelNo: row.personnelNo || row.personelNo || "", role: row.qualification || row.role || row.title || "", broker: row.broker || "Direkt", dayRate: number(row.dayWage ?? row.dayRate), nightRate: number(row.nightWage ?? row.nightRate), note: row.note || "", active: row.active !== false && !["PASSIVE", "PASIF", "PASİF"].includes(normalizeText(row.status)) };
}
function employeePayload(person, companyId) {
  return { mainCompanyId: companyId, fullName: String(person.name || "").trim(), personnelNo: String(person.personnelNo || "").trim(), qualification: roleLabel(person.role), broker: String(person.broker || "Direkt").trim() || "Direkt", dayWage: number(person.dayRate), nightWage: number(person.nightRate), wageEffectiveDate: person.wageEffectiveDate || startOfWeek(), confirmRetroactiveWage: person.confirmRetroactiveWage === true, note: String(person.note || "").trim(), status: person.active === false ? "PASSIVE" : "ACTIVE" };
}
function personWageAtDate(person, date) {
  const history = Array.isArray(person?.wageHistory) ? [...person.wageHistory].sort((a, b) => String(a.effectiveDate).localeCompare(String(b.effectiveDate)) || String(a.createdAt).localeCompare(String(b.createdAt)) || String(a.id).localeCompare(String(b.id))) : [];
  if (!history.length) return { day: number(person?.dayRate), night: number(person?.nightRate) };
  const applicable = history.filter((row) => row.effectiveDate <= date).at(-1);
  const reference = applicable || history[0];
  return applicable ? { day: number(reference.dayWage), night: number(reference.nightWage) } : { day: number(reference.beforeDayWage), night: number(reference.beforeNightWage) };
}
function confirmBackdatedWage(person, original) {
  const effective = person?.wageEffectiveDate || startOfWeek();
  const changed = number(person?.dayRate) !== number(original?.dayRate) || number(person?.nightRate) !== number(original?.nightRate);
  if (!changed || effective >= startOfWeek()) return { ...person };
  if (!window.confirm(`DİKKAT: ${dateText(effective)} tarihinden başlayan açık ücret kayıtları yeniden hesaplanabilir. Geçmiş ödeme fişleri korunur. Bu geriye dönük değişikliği onaylıyor musunuz?`)) return null;
  return { ...person, confirmRetroactiveWage: true };
}
function rowDate(row = {}) { return String(row.workDate || row.date || "").slice(0, 10); }
function rowEmployeeId(row = {}) { return String(row.employeeId || row.personId || row.personelId || row.dailyEmployeeId || ""); }
function rowDay(row = {}) { return Boolean(row.dayShift ?? row.day ?? row.gunduz); }
function rowNight(row = {}) { return Boolean(row.nightShift ?? row.night ?? row.gece); }
function rowPaid(row = {}) { return normalizeText(row.paymentStatus || row.paidStatus) === "PAID" || row.paid === true; }
function focusedIds(rows = []) { return new Set((Array.isArray(rows) ? rows : []).filter((row) => row?.selected || normalizeText(row.status) === "ACTIVE").map(rowEmployeeId).filter(Boolean)); }
function focusedCheckedIds(rows = []) { return new Set((Array.isArray(rows) ? rows : []).filter((row) => row?.checked === true || row?.checked === 1 || row?.checked === "1").map(rowEmployeeId).filter(Boolean)); }
function sameSet(a, b) { if (a.size !== b.size) return false; for (const value of a) if (!b.has(value)) return false; return true; }
function roleKey(role) { return normalizeText(role || "Vasıfsız") || "VASIFSIZ"; }
function roleSort(a, b) {
  const ak = roleKey(a[0]); const bk = roleKey(b[0]);
  const ai = ROLE_ORDER.indexOf(ak); const bi = ROLE_ORDER.indexOf(bk);
  if (ai !== -1 || bi !== -1) return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  return ak.localeCompare(bk, "tr");
}
function escapeHtml(value) { return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"); }
function printDailyPaymentSlips(range, rows = []) {
  const source = Array.isArray(rows) ? rows : [];
  const cardsPerPage = 10; // A4 portrait: 2 columns × 5 fixed rows.
  const grandTotal = source.reduce((sum, row) => sum + number(row.totalAmount ?? row.total), 0);
  const pages = [];
  for (let index = 0; index < source.length; index += cardsPerPage) {
    pages.push(source.slice(index, index + cardsPerPage));
  }

  const html = pages.map((pageRows, pageIndex) => {
    const isLastPage = pageIndex === pages.length - 1;
    const cards = pageRows.map((row, index) => {
      const items = Array.isArray(row.items) ? row.items : [];
      const dayCount = number(row.dayCount);
      const nightCount = number(row.nightCount);
      const dayItemTotal = items.filter((item) => String(item.shift || "").toLowerCase() === "day" && item.active !== false).reduce((sum, item) => sum + number(item.amount), 0);
      const nightItemTotal = items.filter((item) => String(item.shift || "").toLowerCase() === "night" && item.active !== false).reduce((sum, item) => sum + number(item.amount), 0);
      const dayTotal = row.dayTotal == null ? dayItemTotal : number(row.dayTotal);
      const nightTotal = row.nightTotal == null ? nightItemTotal : number(row.nightTotal);
      const dayRate = dayCount ? dayTotal / dayCount : number(row.dayRate ?? row.dayWage);
      const nightRate = nightCount ? nightTotal / nightCount : number(row.nightRate ?? row.nightWage);
      const rateLabel = (shiftName, fallback) => {
        const rates = [...new Set(items.filter((item) => String(item.shift).toLowerCase() === shiftName && item.active !== false).map((item) => number(item.amount)))].sort((a, b) => a - b);
        if (!rates.length) return money(fallback);
        // Historical wage changes: show the actual rate range, not a fabricated single rate.
        return rates.length === 1 ? money(rates[0]) : `${money(rates[0])} – ${money(rates.at(-1))}`;
      };
      const additions = number(row.additions);
      const deductions = number(row.deductions);
      const total = row.totalAmount == null && row.total == null
        ? dayTotal + nightTotal + additions - deductions
        : number(row.totalAmount ?? row.total);
      const cardNumber = pageIndex * cardsPerPage + index + 1;

      return `<article class="pay-card">
        <div class="pay-name"><b>${cardNumber}. ${escapeHtml(row.name || row.fullName || "-")}</b><span>${escapeHtml(row.qualification || row.role || "-")}</span></div>
        <div class="pay-lines">
          <div class="pay-column-head"><span>VARDİYA</span><span>ÜCRET</span><span>ADET</span><span>TOPLAM</span></div>
          <div class="pay-row"><span>GÜNDÜZ</span><b>${escapeHtml(rateLabel("day", dayRate))}</b><small>${dayCount}</small><strong>${escapeHtml(money(dayTotal))}</strong></div>
          <div class="pay-row"><span>GECE</span><b>${escapeHtml(rateLabel("night", nightRate))}</b><small>${nightCount}</small><strong>${escapeHtml(money(nightTotal))}</strong></div>
          <div class="pay-extra"><span>EK ÖDEME (+)</span><strong>${escapeHtml(money(additions))}</strong></div>
          <div class="pay-extra"><span>EK KESİNTİ (-)</span><strong>${escapeHtml(money(deductions))}</strong></div>
          <div class="pay-net"><span>NET HAKEDİŞ</span><strong>${escapeHtml(money(total))}</strong></div>
        </div>
      </article>`;
    }).join("");

    return `<section class="pay-page">
      <header class="pay-header">
        <div class="pay-heading"><strong>GÜNLÜK PERSONEL HAKEDİŞ FİŞLERİ</strong><small>HAKEDİŞ BELGESİ · ÖDEME YAPILDIĞI ANLAMINA GELMEZ</small></div>
        <span>${escapeHtml(dateText(range.start))} — ${escapeHtml(dateText(range.end))}</span>
        <em>Sayfa ${pageIndex + 1} / ${pages.length}</em>
      </header>
      <div class="pay-grid">${cards}</div>
      ${isLastPage ? `<footer class="page-grand"><span>GENEL TOPLAM · ${source.length} PERSONEL</span><strong>${escapeHtml(money(grandTotal))}</strong></footer>` : ""}
    </section>`;
  }).join("");

  return printHtmlDocument({
    title: "KY ERP Günlük Personel Hakediş Fişleri",
    html: `<main class="pay-print">${html || '<p>Kayıt yok.</p>'}</main>`,
    css: `@page{size:A4 portrait;margin:5mm}
*{box-sizing:border-box}
html,body{margin:0;padding:0;font-family:Arial,sans-serif;color:#000;background:#fff}
.pay-print{width:200mm;margin:0;padding:0}
.pay-page{width:200mm;height:286mm;display:flex;flex-direction:column;margin:0;padding:0;break-after:page;page-break-after:always;overflow:visible}
.pay-page:last-child{break-after:auto;page-break-after:auto}
.pay-header{height:13mm;min-height:13mm;display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:center;gap:3mm;padding:1mm 2.3mm;border:1px solid #000;margin:0 0 2mm}
.pay-heading{display:flex;flex-direction:column;min-width:0;gap:.7mm}
.pay-heading strong{font-size:10pt;line-height:1.05;white-space:nowrap}
.pay-heading small{font-size:6pt;font-weight:700;line-height:1;white-space:nowrap}
.pay-header>span,.pay-header>em{font-size:7pt;white-space:nowrap;font-style:normal}
.pay-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:repeat(5,45mm);gap:2.5mm 3mm;align-content:start;flex:none}
.pay-card{height:45mm;min-height:45mm;border:1px solid #000;display:flex;flex-direction:column;gap:1mm;padding:1.5mm 1.8mm;break-inside:avoid;page-break-inside:avoid;overflow:hidden}
.pay-name{height:6mm;min-height:6mm;display:flex;align-items:center;justify-content:space-between;gap:2mm;border-bottom:1px solid #000;padding-bottom:.7mm}
.pay-name b{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:8.5pt;font-weight:900;line-height:1.1}
.pay-name span{flex:none;font-size:6.7pt;white-space:nowrap}
.pay-lines{border:1px solid #000;display:flex;flex-direction:column;min-height:0;flex:1}
.pay-lines>div+div{border-top:1px solid #000}
.pay-column-head,.pay-row{display:grid;grid-template-columns:minmax(0,.72fr) minmax(0,1.15fr) 8mm minmax(0,1fr);align-items:center;gap:1mm;padding:0 1.4mm}
.pay-column-head{height:4.1mm;min-height:4.1mm;background:#f2f2f2;font-size:6pt;font-weight:900;text-align:center}
.pay-column-head span:first-child{text-align:left}
.pay-column-head span:last-child{text-align:right}
.pay-row{min-height:7mm;height:7mm}
.pay-row span{font-size:7.2pt;font-weight:900}
.pay-row b{font-size:7.8pt;font-weight:800;text-align:center;white-space:nowrap;letter-spacing:-.15px}
.pay-row small{font-size:8pt;font-weight:800;text-align:center}
.pay-row strong{font-size:9pt;text-align:right;white-space:nowrap;font-weight:900}
.pay-extra,.pay-net{display:flex;align-items:center;justify-content:space-between;gap:2mm;padding:.2mm 1.6mm}
.pay-extra{height:5.5mm;min-height:5.5mm}
.pay-extra span{font-size:7pt;font-weight:800}
.pay-extra strong{font-size:8pt;white-space:nowrap}
.pay-net{min-height:6.3mm;flex:1;background:#f3f3f3}
.pay-net span{font-size:7.7pt;font-weight:900}
.pay-net strong{font-size:10.5pt;font-weight:900;white-space:nowrap}
.page-grand{margin-top:auto;min-height:12mm;height:12mm;display:flex;align-items:center;justify-content:space-between;border:2px solid #000;padding:1.6mm 4mm;break-inside:avoid}
.page-grand span{font-size:10pt;font-weight:900}
.page-grand strong{font-size:16pt;font-weight:900;white-space:nowrap}
@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}.pay-page{break-inside:avoid;page-break-inside:avoid}.pay-card{break-inside:avoid;page-break-inside:avoid}}`,
  });
}
function wageRangeLabel(row, shift, dates) {
  const values = [...new Set(dates.map((date) => {
    const cell = row.days?.[date] || {};
    return cell[shift] ? number(cell[shift === "day" ? "dayRate" : "nightRate"]) : null;
  }).filter((value) => value !== null))].sort((a, b) => a - b);
  return !values.length ? "–" : values.length === 1 ? money(values[0]) : `${money(values[0])} – ${money(values.at(-1))}`;
}
function printWeeklyMatrix(title, range, days, rows = []) {
  const source = Array.isArray(rows) ? rows : [];
  if (Array.isArray(days) && days.length > 7) {
    window.alert("Haftalık PDF çıktısı en fazla 7 gün içindir. Önce 7 günlük tarih aralığı seçin. 8. gün ve sonrası sessizce atlanmaz.");
    return null;
  }
  const rangeBoundDays = Array.isArray(days)
    ? days.filter((date) => (!range?.start || date >= range.start) && (!range?.end || date <= range.end)).slice(0, 7)
    : [];
  const safeDays = rangeBoundDays.length ? rangeBoundDays : rangeDays(range?.start, range?.end).slice(0, 7);
  const printStart = range?.start || safeDays[0] || "";
  const printEnd = range?.end || safeDays[safeDays.length - 1] || printStart;
  const dayTotals = safeDays.map((date) => source.reduce((sum, row) => {
    const cell = row.days?.[date] || {};
    if (cell.day) sum.day += 1;
    if (cell.night) sum.night += 1;
    return sum;
  }, { day: 0, night: 0 }));
  const totals = source.reduce((sum, row) => ({
    people: sum.people + 1,
    day: sum.day + number(row.dayCount),
    night: sum.night + number(row.nightCount),
    base: sum.base + number(row.baseAmount),
    additions: sum.additions + number(row.additions),
    deductions: sum.deductions + number(row.deductions),
    amount: sum.amount + number(row.totalAmount ?? row.total),
  }), { people: 0, day: 0, night: 0, base: 0, additions: 0, deductions: 0, amount: 0 });

  // 189+ personel tek sayfaya sıkıştırılmaz; her A4 sayfası en fazla 26 satır içerir.
  const pages = paginateDailyPrintRows(source, 26);
  const headers = safeDays.map((date) => {
    const weekday = new Intl.DateTimeFormat("tr-TR", { weekday: "short" }).format(new Date(`${date}T12:00:00`)).replace(".", "").toLocaleUpperCase("tr-TR");
    return `<th class="date-col"><span>${escapeHtml(weekday)}</span><b>${escapeHtml(dateText(date, true))}</b><small>G / N</small></th>`;
  }).join("");

  const html = pages.map((pageRows, pageIndex) => {
    const body = pageRows.map((row, index) => {
      const dayCells = safeDays.map((date) => {
        const cell = row.days?.[date] || {};
        const dayOn = Boolean(cell.day);
        const nightOn = Boolean(cell.night);
        return `<td class="work-cell"><span class="${dayOn ? "on day" : "off"}"><b>G</b><i>${dayOn ? "✓" : "–"}</i></span><span class="${nightOn ? "on night" : "off"}"><b>N</b><i>${nightOn ? "✓" : "–"}</i></span></td>`;
      }).join("");
      const dayCount = number(row.dayCount);
      const nightCount = number(row.nightCount);
      const totalDays = dayCount + nightCount;
      const totalAmount = number(row.totalAmount ?? row.total);
      return `<tr><td class="no">${pageIndex * 26 + index + 1}</td><td class="person"><strong>${escapeHtml(row.name || row.fullName || "-")}</strong><small>G: ${escapeHtml(wageRangeLabel(row, "day", safeDays))} · N: ${escapeHtml(wageRangeLabel(row, "night", safeDays))}</small></td><td class="role">${escapeHtml(row.qualification || row.role || "-")}</td>${dayCells}<td class="count"><strong>${dayCount}</strong></td><td class="count"><strong>${nightCount}</strong></td><td class="total-days"><strong>${totalDays}</strong></td><td class="extra-money">+${escapeHtml(money(row.additions))}</td><td class="extra-money">−${escapeHtml(money(row.deductions))}</td><td class="total-money"><strong>${escapeHtml(money(totalAmount))}</strong></td></tr>`;
    }).join("");
    const generalDayCells = dayTotals.map((item) => `<td class="day-total general"><span>G ${item.day}</span><span>N ${item.night}</span></td>`).join("");
    const lastPage = pageIndex === pages.length - 1;
    return `<section class="week-page">
      <header><div><strong>${escapeHtml(title)}</strong><span>${escapeHtml(dateText(printStart))} — ${escapeHtml(dateText(printEnd))}</span></div><em>Sayfa ${pageIndex + 1} / ${pages.length}</em></header>
      <table>
        <thead><tr><th class="no">No</th><th class="person">Personel</th><th class="role">Vasıf</th>${headers}<th class="count">G</th><th class="count">N</th><th class="total-days">Toplam<br/>Gün</th><th class="extra-money">Ek (+)</th><th class="extra-money">Kesinti (-)</th><th class="total-money">Net Tutar</th></tr></thead>
        <tbody>${body}</tbody>
        <tfoot>
          
          ${lastPage ? `<tr class="grand-total"><td colspan="3"><strong>GENEL TOPLAM · ${totals.people} PERSONEL</strong></td>${generalDayCells}<td class="count"><strong>${totals.day}</strong></td><td class="count"><strong>${totals.night}</strong></td><td class="total-days"><strong>${totals.day + totals.night}</strong></td><td class="extra-money"><strong>+${escapeHtml(money(totals.additions))}</strong></td><td class="extra-money"><strong>−${escapeHtml(money(totals.deductions))}</strong></td><td class="total-money"><strong>${escapeHtml(money(totals.amount))}</strong></td></tr>` : ""}
        </tfoot>
      </table>
    </section>`;
  }).join("");

  return printHtmlDocument({
    title,
    html: `<main class="week-print">${html || '<p>Kayıt yok.</p>'}</main>`,
    css: `@page{size:A4 landscape;margin:3mm}*{box-sizing:border-box}html,body{margin:0;padding:0;font-family:Arial,sans-serif;color:#101828;background:#fff}.week-print{width:100%}.week-page{width:100%;height:auto;max-height:198mm;display:block;page-break-after:always;break-after:page;break-inside:avoid}.week-page:last-child{page-break-after:auto;break-after:auto}.week-page>header{min-height:5mm;border:1px solid #111827;display:flex;align-items:center;justify-content:space-between;padding:.4mm 1mm;margin-bottom:.3mm;background:#f8fafc}.week-page>header div{display:flex;align-items:baseline;gap:2mm}.week-page>header strong{font-size:9pt;letter-spacing:.01em}.week-page>header span,.week-page>header em{font-size:7.5pt;font-style:normal;white-space:nowrap}.week-page table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:7pt}.week-page th,.week-page td{border:1px solid #667085;padding:.14mm .5mm;line-height:1.05;vertical-align:middle}.week-page th{font-weight:900;text-align:center;height:6mm;background:#eef2f7}.week-page td{height:4mm}.week-page .no{width:6mm;text-align:center}.week-page .person{width:39mm;text-align:left}.week-page .person strong{display:block;font-size:7.2pt;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.week-page .person small{display:block;margin-top:0;font-size:6.2pt;color:#475467}.week-page .role{width:21mm;text-align:left;font-size:7pt;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.week-page .date-col{width:17mm}.week-page .date-col span,.week-page .date-col b,.week-page .date-col small{display:block}.week-page .date-col span{font-size:7pt}.week-page .date-col b{font-size:7.2pt;margin-top:.4mm}.week-page .date-col small{font-size:5.5pt;margin-top:.35mm;color:#667085}.work-cell{padding:.2mm!important;text-align:center}.work-cell>span{display:inline-flex;align-items:center;justify-content:center;gap:.45mm;width:50%;font-size:7.6pt;font-weight:900;white-space:nowrap}.work-cell>span+span{border-left:1px solid #98a2b3}.work-cell b{font-size:7pt}.work-cell i{font-style:normal;font-size:7.5pt;font-weight:900}.work-cell .day.on{color:#c2410c}.work-cell .night.on{color:#3730a3}.work-cell .off{color:#98a2b3}.week-page .count{width:10mm;text-align:center}.week-page .total-days{width:14mm;text-align:center}.week-page .extra-money{width:16mm;text-align:right;font-size:6.1pt;white-space:nowrap}.week-page .total-money{width:28mm;text-align:right}.week-page th.total-money{text-align:center}.week-page td.total-money strong{font-size:8.6pt;white-space:nowrap}.week-page tfoot td{height:4.5mm;font-weight:900;background:#f8fafc}.week-page tfoot .day-total{text-align:center;padding:.3mm!important}.week-page tfoot .day-total span{display:block;font-size:6.6pt;line-height:1.15}.week-page tfoot .page-total td{border-top:1.5px solid #111827}.week-page tfoot .grand-total td{border-top:2px solid #111827;border-bottom:2px solid #111827;background:#eaf2ff;font-size:8.4pt}.week-page tfoot .grand-total .total-money strong{font-size:10pt}.week-page tfoot .general span{font-weight:900}@media print{html,body,.week-print,.week-page{height:auto!important;overflow:visible!important}thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}`,
  });
}
function printWeeklySummary(range, days, rows = []) {
  if (!Array.isArray(rows) || rows.some((row) => !row.financialVerified)) {
    window.alert("Haftalık mali sonuçlar D1 üzerinden doğrulanmadan çıktı alınamaz.");
    return null;
  }
  return printWeeklyMatrix("KY ERP GÜNLÜK OPERASYON HAFTALIK ÖZET", range, days, rows);
}
function printPaidPaymentReceipt(row = {}) {
  const items = Array.isArray(row.items) ? row.items : [];
  const details = items.length ? items.map((item) => `<tr><td>${escapeHtml(dateText(item.workDate))}</td><td>${item.shift === "night" ? "Gece" : "Gündüz"}</td><td>${escapeHtml(money(item.amount))}</td></tr>`).join("") : `<tr><td colspan="3">Gündüz ${number(row.dayCount)} · Gece ${number(row.nightCount)}</td></tr>`;
  const extraDetails = (Array.isArray(row.adjustments) ? row.adjustments : []).map((item) => `<tr><td>Ek işlem</td><td>${item.kind === "ADD" ? "Ek ödeme" : "Kesinti"} · ${escapeHtml(item.reason)}</td><td>${item.kind === "ADD" ? "+" : "−"}${escapeHtml(money(item.amount))}</td></tr>`).join("");
  return printHtmlDocument({ title: `Ödeme Fişi ${row.paymentNo || ""}`, html: `<main class="paid-receipt"><header><h1>KY ERP PERSONEL ÖDEME FİŞİ</h1><b>${escapeHtml(row.paymentNo || "")}</b></header><section><div><span>Personel</span><strong>${escapeHtml(row.name || row.fullName || "-")}</strong></div><div><span>Hakediş Dönemi</span><strong>${escapeHtml(dateText(row.periodStart || row.startDate))} — ${escapeHtml(dateText(row.periodEnd || row.endDate))}</strong></div><div><span>Ödeme Tarihi</span><strong>${escapeHtml(dateText(row.paidDate || String(row.paidAt || "").slice(0,10)))}</strong></div><div><span>Ödeyen</span><strong>${escapeHtml(row.paidByLabel || "KY ERP Kullanıcısı")}</strong></div></section><table><thead><tr><th>Tarih</th><th>Vardiya</th><th>Tutar</th></tr></thead><tbody>${details}${extraDetails}</tbody></table><section><div><span>Çalışma Hakedişi</span><strong>${escapeHtml(money(row.baseAmount ?? number(row.totalAmount)-number(row.additions)+number(row.deductions)))}</strong></div><div><span>Ek Ödeme (+)</span><strong>${escapeHtml(money(row.additions))}</strong></div><div><span>Ek Kesinti (-)</span><strong>${escapeHtml(money(row.deductions))}</strong></div></section><footer><span>NET ÖDEME</span><strong>${escapeHtml(money(row.totalAmount))}</strong></footer></main>`, css: `@page{size:A4 portrait;margin:14mm}body{font-family:Arial,sans-serif;color:#111}.paid-receipt{max-width:180mm;margin:auto}.paid-receipt header{display:flex;justify-content:space-between;border-bottom:2px solid #111;padding-bottom:8px}.paid-receipt h1{font-size:16px;margin:0}.paid-receipt section{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:14px 0}.paid-receipt section div{border:1px solid #bbb;padding:8px}.paid-receipt span{display:block;font-size:11px}.paid-receipt strong{font-size:14px}.paid-receipt table{width:100%;border-collapse:collapse}.paid-receipt th,.paid-receipt td{border:1px solid #777;padding:6px;text-align:left}.paid-receipt footer{margin-top:14px;border:2px solid #111;padding:12px;display:flex;justify-content:space-between;align-items:center}.paid-receipt footer span{font-size:18px;font-weight:900}.paid-receipt footer strong{font-size:24px}` });
}

function actionLabel(row = {}) {
  const key = normalizeText(row.action || row.operation || row.eventType || row.type || row.changeType);
  if (key === "ROSTER_ADD") return "PERSONEL HAVUZA EKLENDİ";
  if (key === "ROSTER_REMOVE") return "PERSONEL HAVUZDAN ÇIKARILDI";
  if (key === "EMPLOYEE_CARD_CREATE") return "PERSONEL KARTI OLUŞTURULDU";
  if (key === "EMPLOYEE_CARD_UPDATE") return "PERSONEL KARTI GÜNCELLENDİ";
  if (key === "EMPLOYEE_WAGE_CHANGE") return "PERSONEL ÜCRETİ DEĞİŞTİRİLDİ";
  if (key.includes("PAID") || key.includes("ODE") || key.includes("ÖDE")) return "ÖDENDİ";
  if (key.includes("REMOVE") || key.includes("DELETE") || key.includes("SIL")) return "KAYIT KALDIRILDI";
  if (key.includes("CREATE") || key.includes("ADD")) return "KAYIT EKLENDİ";
  if (key.includes("UPDATE") || key.includes("SAVE")) return "KAYIT GÜNCELLENDİ";
  return key || "İŞLEM";
}
function Stat({ label, value, hint }) { return <div className="gop-stat"><span>{label}</span><strong>{value}</strong>{hint ? <small>{hint}</small> : null}</div>; }
function Empty({ children }) { return <div className="gop-empty">{children}</div>; }

export default function DailyHrWorkspace({ activeTab = "daily-entry", activeMainCompany }) {
  const view = VALID_VIEWS.has(activeTab) ? activeTab : "daily-entry";
  const companyId = String(activeMainCompany?.slug || activeMainCompany?.id || "").trim();
  const [employees, setEmployees] = useState([]);
  const [range, setRange] = useState(readRange);
  const [rangeDraft, setRangeDraft] = useState(readRange);
  const [selectedDate, setSelectedDate] = useState(() => localDateKey());
  const [shift, setShift] = useState("day");
  const [records, setRecords] = useState([]);
  const [attendance, setAttendance] = useState([]);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [checkedIds, setCheckedIds] = useState(() => new Set());
  const [notes, setNotes] = useState({});
  const [rosterIds, setRosterIds] = useState(() => new Set());
  const [rosterSaved, setRosterSaved] = useState(false);
  const [sharedRangeReady, setSharedRangeReady] = useState(false);
  const [sharedRangeConfigured, setSharedRangeConfigured] = useState(false);
  const [sharedRangeError, setSharedRangeError] = useState("");
  const [sharedRangeSaving, setSharedRangeSaving] = useState(false);
  const [addingPersonId, setAddingPersonId] = useState("");
  const [summaryRows, setSummaryRows] = useState([]);
  const [weeklyReadScope, setWeeklyReadScope] = useState("");
  const [weeklyLoadError, setWeeklyLoadError] = useState("");
  const [paymentRows, setPaymentRows] = useState([]);
  const [paymentReadScope, setPaymentReadScope] = useState("");
  const [periodStatusRows, setPeriodStatusRows] = useState([]);
  const [periodStatusError, setPeriodStatusError] = useState("");
  const [paymentPeriodRows, setPaymentPeriodRows] = useState([]);
  const [periodAdjustmentRows, setPeriodAdjustmentRows] = useState([]);
  const [adjustmentEditor, setAdjustmentEditor] = useState(null);
  const [adjustmentKind, setAdjustmentKind] = useState("ADD");
  const [adjustmentReason, setAdjustmentReason] = useState("");
  const [adjustmentAmount, setAdjustmentAmount] = useState("");
  const [paymentLoadError, setPaymentLoadError] = useState("");
  const [paymentHistoryRows, setPaymentHistoryRows] = useState([]);
  const [paymentPoolRange, setPaymentPoolRange] = useState(() => readNamedRange(PAYMENT_POOL_RANGE_KEY));
  const [paymentHistoryRange, setPaymentHistoryRange] = useState(() => readNamedRange(PAYMENT_HISTORY_RANGE_KEY));
  const [paymentSelectedIds, setPaymentSelectedIds] = useState(() => new Set());
  const [paymentTab, setPaymentTab] = useState("period");
  const [paymentHistoryStatus, setPaymentHistoryStatus] = useState("all");
  const [paymentHistoryGroup, setPaymentHistoryGroup] = useState("week");
  const [cardQuery, setCardQuery] = useState("");
  const [cardStatusFilter, setCardStatusFilter] = useState("active");
  const [cardRoleFilter, setCardRoleFilter] = useState("all");
  const [cardBrokerFilter, setCardBrokerFilter] = useState("all");
  const [cardSelectedIds, setCardSelectedIds] = useState(() => new Set());
  const [cardEditor, setCardEditor] = useState(null);
  const [bulkMode, setBulkMode] = useState("day-set");
  const [bulkValue, setBulkValue] = useState("");
  const [bulkEffectiveDate, setBulkEffectiveDate] = useState(() => startOfWeek());
  const [dashboardOpen, setDashboardOpen] = useState("");
  const [query] = useState("");
  const [poolAddQuery, setPoolAddQuery] = useState("");
  const [cardAddToRoster, setCardAddToRoster] = useState(false);
  const [cardDialog, setCardDialog] = useState(null);
  const [historyPersonId, setHistoryPersonId] = useState("");
  const [quick, setQuick] = useState(null);
  const [quickHistory, setQuickHistory] = useState([]);
  const [quickHistoryLoading, setQuickHistoryLoading] = useState(false);
  const [quickDayPickerOpen, setQuickDayPickerOpen] = useState(false);
  const [quickRowHeight, setQuickRowHeight] = useState(readQuickRowHeight);
  const [quickCardWidth, setQuickCardWidth] = useState(readQuickCardWidth);
  const [logOpen, setLogOpen] = useState(false);
  const [logTab, setLogTab] = useState("summary");
  const [logRows, setLogRows] = useState([]);
  const [logLoadedScope, setLogLoadedScope] = useState("");
  const [logLimitWarning, setLogLimitWarning] = useState("");
  const [inlineAuditRows, setInlineAuditRows] = useState([]);
  const [inlineAuditError, setInlineAuditError] = useState("");
  const [logRevisions, setLogRevisions] = useState([]);
  const [logAttendance, setLogAttendance] = useState([]);
  const [logRange, setLogRange] = useState(readRange);
  const [logQuery, setLogQuery] = useState("");
  const [logAction, setLogAction] = useState("");
  const [logShift, setLogShift] = useState("all");
  const [controlQuery, setControlQuery] = useState("");
  const [periodLocked, setPeriodLocked] = useState(true);
  const [periodLockKnown, setPeriodLockKnown] = useState(false);
  const [periodLockScope, setPeriodLockScope] = useState("");
  const [periodLockError, setPeriodLockError] = useState("");
  const [rangeLoadError, setRangeLoadError] = useState("");
  const [rangeReadScope, setRangeReadScope] = useState("");
  const [focusedReadScope, setFocusedReadScope] = useState("");
  const [rangeLockInfo, setRangeLockInfo] = useState(null);
  const [periodLockInfo, setPeriodLockInfo] = useState(null);
  const [excelPreview, setExcelPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [syncError, setSyncError] = useState("");
  const liveVersionRef = useRef("");
  const dailyRangeRef = useRef(range);
  const sharedVersionRef = useRef(0);
  const sharedCompanyRef = useRef(companyId);
  const sharedReadyRef = useRef(false);
  const sharedSavingRef = useRef(false);
  const livePollBusyRef = useRef(false);
  const rangeRequestRef = useRef(0);
  const focusedRequestRef = useRef(0);
  const weeklyRequestRef = useRef(0);
  const paymentRequestRef = useRef(0);
  const logRequestRef = useRef(0);
  const expectedPeriodScope = dailyPeriodScope(companyId, selectedDate, range.start, range.end);
  const expectedRangeScope = dailyRangeScope(companyId, range.start, range.end);
  const expectedFocusedScope = dailyFocusedScope(companyId, selectedDate, shift);
  const periodLockVerified = periodLockKnown && periodLockScope === expectedPeriodScope;
  const sharedGate = {
    lockKnown: periodLockKnown, lockScope: periodLockScope, requiredLockScope: expectedPeriodScope,
    dayLock: periodLockVerified && periodLocked,
    rangeScope: rangeReadScope, requiredRangeScope: expectedRangeScope,
    focusedScope: focusedReadScope, requiredFocusedScope: expectedFocusedScope,
    rangeLock: rangeLockInfo,
  };
  const dailyWriteBlocked = Boolean(dailyWriteGate(sharedGate)) || !sharedRangeReady || !sharedRangeConfigured || !!sharedRangeError;
  const rosterWriteBlocked = Boolean(dailyWriteGate({ ...sharedGate, roster: true })) || !sharedRangeReady || !sharedRangeConfigured || !!sharedRangeError;

  const days = useMemo(() => rangeDays(range.start, range.end), [range.end, range.start]);
  const roleOptions = useMemo(() => {
    const values = ["Makinacı", "Serimci", "Usta", "Boyacı", "Vasıfsız", ...employees.map((person) => person.role)];
    const unique = new Map();
    values.forEach((value) => { const label = roleLabel(value); const key = normalizeText(label); if (label && key && !unique.has(key)) unique.set(key, label); });
    return [...unique.values()];
  }, [employees]);
  const askNewRole = useCallback(() => {
    const raw = window.prompt("Yeni vasıf adını yazın:");
    if (!String(raw || "").trim()) return "";
    const label = roleLabel(raw);
    return roleOptions.find((item) => normalizeText(item) === normalizeText(label)) || label;
  }, [roleOptions]);
  // Sunucunun firma bazlı dönem kaydı tek otoritedir. Tarayıcı yerel ayarı
  // yalnız ilk çizim önbelleği; kayda/çıktıya yetki vermez.
  const applyVerifiedRange = useCallback((serverRange, source = "sync") => {
    if (!serverRange?.startDate || !serverRange?.endDate || !Number.isSafeInteger(Number(serverRange.version))) return;
    const next = { start: serverRange.startDate, end: serverRange.endDate };
    if (rangeSpanDays(next.start, next.end) > 31 || next.end < next.start) return;
    sharedVersionRef.current = Number(serverRange.version);
    sharedReadyRef.current = true;
    setSharedRangeConfigured(true);
    setSharedRangeReady(true); setSharedRangeError("");
    setRangeDraft(next);
    if (!sameRange(next, dailyRangeRef.current)) {
      rangeRequestRef.current += 1;
      setRosterIds(new Set()); setRosterSaved(false);
      setRangeReadScope(""); setWeeklyReadScope(""); setPaymentReadScope("");
      setPeriodLockKnown(false); setPeriodLockScope("");
      dailyRangeRef.current = next;
      setRange(next); setPaymentPoolRange(next); setPaymentHistoryRange(next);
      setLogRange(next);
      if (source === "remote") setNotice("Ortak dönem başka bilgisayarda değişti; yeni tarih aralığı D1'den yüklendi.");
    }
    writeRange(next);
  }, []);

  const refreshSharedRange = useCallback(async (initial = false) => {
    if (!companyId || sharedSavingRef.current) return;
    try {
      const data = await getDailyActiveRange({ mainCompanyId: companyId }, { forceFresh: true });
      if (sharedCompanyRef.current !== companyId || sharedSavingRef.current) return;
      if (data?.configured && Number.isSafeInteger(Number(data.version))) {
        if (Number(data.version) >= sharedVersionRef.current)
          applyVerifiedRange(data, initial ? "initial" : "remote");
      } else if (sharedVersionRef.current === 0) {
        sharedReadyRef.current = true;
        setSharedRangeReady(true); setSharedRangeConfigured(false);
        setSharedRangeError("");
      }
    } catch (error) {
      if (sharedCompanyRef.current !== companyId) return;
      sharedReadyRef.current = false;
      setSharedRangeReady(false);
      setSharedRangeError(error?.message || "Ortak dönem sunucudan doğrulanamadı.");
    }
  }, [applyVerifiedRange, companyId]);

  useEffect(() => {
    sharedCompanyRef.current = companyId;
    sharedVersionRef.current = 0;
    sharedReadyRef.current = false;
    setSharedRangeReady(false); setSharedRangeConfigured(false); setSharedRangeError("");
    void refreshSharedRange(true);
    // Farklı PC aynı tarayıcı kanalı üzerinden haberleşmez; D1 sürümü periyodik
    // ve sekme yeniden odaklandığında kontrol edilir. Veri değişikliği yoktur.
    const onFocus = () => { void refreshSharedRange(); };
    const interval = window.setInterval(() => { if (!document.hidden) void refreshSharedRange(); }, 30000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [companyId, refreshSharedRange]);

  const setSafeRange = useCallback(async (next) => {
    const resolved = typeof next === "function" ? next(dailyRangeRef.current) : next;
    if (!resolved?.start || !resolved?.end || resolved.end < resolved.start) return false;
    if (rangeSpanDays(resolved.start, resolved.end) > 31) {
      setError("Günlük Operasyon en fazla 31 günlük aralıkla çalışır."); return false;
    }
    if (!sharedReadyRef.current || sharedSavingRef.current || sharedCompanyRef.current !== companyId) {
      setError("Ortak tarih aralığı yükleniyor/kaydediliyor. Önce sunucu doğrulaması tamamlanmalı."); return false;
    }
    if (sharedVersionRef.current > 0 && sameRange(resolved, dailyRangeRef.current)) return true;
    if (quick && (!sameSet(quick.ids, quick.baseline) || !sameSet(quick.checked, quick.checkedBaseline || new Set()))) {
      setError("Hızlı Giriş'te kaydedilmemiş seçim var. Önce vardiyayı kaydedin."); return false;
    }
    sharedSavingRef.current = true;
    setSharedRangeSaving(true); setError("");
    let retryServerRead = false;
    try {
      const saved = await saveDailyActiveRange({
        mainCompanyId: companyId,
        startDate: resolved.start, endDate: resolved.end,
        expectedVersion: sharedVersionRef.current,
      });
      if (!saved?.configured || saved.startDate !== resolved.start || saved.endDate !== resolved.end)
        throw new Error("Ortak dönem D1'de doğrulanamadı.");
      applyVerifiedRange(saved, "local");
      try {
        const channel = new window.BroadcastChannel(DAILY_SYNC_CHANNEL);
        channel.postMessage({ type:"date-range", range:resolved, companyId, version:saved.version });
        channel.close();
      } catch { /* farklı bilgisayarlar D1 sürüm sorgusunu kullanır */ }
      setNotice(`Ortak dönem ${dateText(resolved.start)}–${dateText(resolved.end)} olarak firmaya kaydedildi.`);
      return true;
    } catch (error) {
      setError(error?.message || "Tarih aralığı kaydedilemedi. Önce ortak dönemi yenileyin.");
      retryServerRead = true;
      return false;
    } finally {
      sharedSavingRef.current = false; setSharedRangeSaving(false);
      if (retryServerRead) void refreshSharedRange();
    }
  }, [applyVerifiedRange, companyId, quick, refreshSharedRange]);
  const setSafePaymentRange = useCallback((_target, next) => {
    const resolved = typeof next === "function" ? next(dailyRangeRef.current) : next;
    void setSafeRange(resolved);
  }, [setSafeRange]);

  useEffect(() => {
    const onMessage = (event) => {
      const data = event.data;
      if (data?.type === "date-range" && data.companyId === companyId &&
        Number(data.version) > sharedVersionRef.current) void refreshSharedRange();
    };
    const channel = typeof window.BroadcastChannel === "function" ? new window.BroadcastChannel(DAILY_SYNC_CHANNEL) : null;
    channel?.addEventListener("message", onMessage);
    return () => { channel?.removeEventListener("message", onMessage); channel?.close(); };
  }, [companyId, refreshSharedRange]);

  useEffect(() => { if (selectedDate < range.start || selectedDate > range.end) setSelectedDate(range.start); }, [range.end, range.start, selectedDate]);

  const loadEmployees = useCallback(async () => {
    if (!companyId) return [];
    const rows = await getDailyEmployees({ mainCompanyId: companyId });
    const normalized = (Array.isArray(rows) ? rows : []).map(employeeOf).sort((a, b) => a.name.localeCompare(b.name, "tr"));
    setEmployees(normalized); return normalized;
  }, [companyId]);

  const loadRangeData = useCallback(async () => {
    if (!companyId) return;
    const requestId = ++rangeRequestRef.current;
    const targetPeriod = dailyPeriodScope(companyId, selectedDate, range.start, range.end);
    const targetRange = dailyRangeScope(companyId, range.start, range.end);
    // Attendance, roster and period lock are independent reads.
    // Errors must not be confused with a genuinely closed period.
    const [attendanceResult, rosterResult, lockResult] = await Promise.allSettled([
      getDailyAttendance({ mainCompanyId: companyId, startDate: range.start, endDate: range.end }),
      getDailyRoster({ mainCompanyId: companyId, startDate: range.start, endDate: range.end }),
      getDailyPeriodLock({ mainCompanyId: companyId, startDate: range.start, endDate: range.end }),
    ]);
    if (requestId !== rangeRequestRef.current) return;
    const errors = [];
    const attendanceRows = attendanceResult.status === "fulfilled" && Array.isArray(attendanceResult.value)
      ? attendanceResult.value : null;
    if (attendanceRows) setAttendance(attendanceRows);
    else errors.push(`Çalışma kayıtları: ${attendanceResult.status === "rejected" ? attendanceResult.reason?.message || "okunamadı" : "sunucu yanıtı geçersiz"}.`);

    const roster = rosterResult.status === "fulfilled" ? rosterResult.value : null;
    const savedIds = Array.isArray(roster?.employeeIds) ? roster.employeeIds.map(String)
      : Array.isArray(roster) ? roster.map(String) : null;
    if (savedIds) {
      const savedSet = new Set(savedIds);
      const recordedIds = new Set((attendanceRows || []).filter((row) => rowDay(row) || rowNight(row)).map(rowEmployeeId).filter(Boolean));
      setRosterIds(savedSet);
      setRosterSaved(Boolean(attendanceRows) && ![...recordedIds].some((id) => !savedSet.has(id)));
    } else {
      setRosterSaved(false);
      errors.push(`Personel havuzu: ${rosterResult.status === "rejected" ? rosterResult.reason?.message || "okunamadı" : "sunucu yanıtı geçersiz"}.`);
    }
    setRangeLoadError(errors.join(" "));
    setRangeReadScope(errors.length ? "" : targetRange);

    try {
      if (lockResult.status === "rejected") throw lockResult.reason;
      const { dayLock, rangeLock } = assessDailyPeriodLocks(lockResult.value, {
        date: selectedDate, start: range.start, end: range.end,
      });
      setPeriodLockInfo(dayLock);
      setRangeLockInfo(rangeLock);
      setPeriodLocked(Boolean(dayLock));
      setPeriodLockScope(targetPeriod);
      setPeriodLockKnown(true);
      setPeriodLockError("");
    } catch (lockError) {
      setPeriodLockKnown(false);
      setPeriodLockScope("");
      setPeriodLocked(true);
      setPeriodLockInfo(null);
      setRangeLockInfo(null);
      setPeriodLockError(`Dönem kilidi doğrulanamadı: ${lockError?.message || "sunucu hatası"}. Kaydetme güvenlik nedeniyle durduruldu.`);
    }
  }, [companyId, range.end, range.start, selectedDate]);

  useEffect(() => {
    if (!companyId) return;
    setLoading(true); setError("");
    loadEmployees().catch((e) => setError(e?.message || "Günlük personel listesi alınamadı.")).finally(() => setLoading(false));
  }, [companyId, loadEmployees]);
  useEffect(() => { if (companyId) void loadRangeData(); }, [companyId, loadRangeData]);

  const loadFocused = useCallback(async () => {
    if (!companyId || view !== "daily-entry" || !selectedDate) return;
    const requestId = ++focusedRequestRef.current;
    const targetScope = dailyFocusedScope(companyId, selectedDate, shift);
    setLoading(true); setError("");
    try {
      const focused = await getDailyFocusedRecords({ mainCompanyId: companyId, date: selectedDate, shift });
      if (requestId !== focusedRequestRef.current) return;
      if (!Array.isArray(focused)) throw new Error("Seçili güne ait kayıtların sunucu yanıtı geçersiz.");
      setRecords(focused);
      setSelectedIds(focusedIds(focused));
      setCheckedIds(focusedCheckedIds(focused));
      setNotes(Object.fromEntries(focused.map((row) => [rowEmployeeId(row), row.note || ""]).filter(([id]) => id)));
      setFocusedReadScope(targetScope);
    } catch (loadError) {
      if (requestId !== focusedRequestRef.current) return;
      setFocusedReadScope("");
      setError(loadError?.message || "Seçili gün kayıtları alınamadı.");
    } finally {
      if (requestId === focusedRequestRef.current) setLoading(false);
    }
  }, [companyId, selectedDate, shift, view]);
  useEffect(() => { void loadFocused(); }, [loadFocused]);

  const loadWeekly = useCallback(async () => {
    if (!companyId || !["daily-entry", "daily-weekly", "daily-dashboard"].includes(view)) return;
    const requestId = ++weeklyRequestRef.current;
    const requiredScope = dailyRangeScope(companyId, range.start, range.end);
    setLoading(true);
    setWeeklyLoadError("");
    try {
      const rows = await getDailyWeeklySummary({ mainCompanyId: companyId, startDate: range.start, endDate: range.end });
      if (requestId !== weeklyRequestRef.current) return;
      // Reject malformed D1 monetary data instead of silently treating extras as zero.
      reconcileDailyWeeklyReport([], rows);
      setSummaryRows(rows);
      setWeeklyReadScope(requiredScope);
    } catch (e) {
      if (requestId !== weeklyRequestRef.current) return;
      setWeeklyReadScope("");
      setSummaryRows([]);
      setWeeklyLoadError(e?.message || "Haftalık ek ödeme/kesinti ve net tutar doğrulanamadı.");
    } finally {
      if (requestId === weeklyRequestRef.current) setLoading(false);
    }
  }, [companyId, range.end, range.start, view]);
  useEffect(() => { void loadWeekly(); }, [loadWeekly]);

  const loadPayments = useCallback(async () => {
    if (!companyId || !["daily-payments", "daily-dashboard"].includes(view)) return;
    const requestId = ++paymentRequestRef.current;
    const sourceRange = view === "daily-dashboard" ? range : paymentPoolRange;
    const targetScope = dailyRangeScope(companyId, sourceRange.start, sourceRange.end);
    setLoading(true); setPaymentLoadError("");
    if (view === "daily-payments") setError("");
    try {
      const [poolResult, attendanceResult, statusResult, adjustmentsResult, financialResult] = await Promise.all([
        getDailyPaymentPool({ mainCompanyId: companyId, startDate: sourceRange.start, endDate: sourceRange.end }),
        getDailyAttendance({ mainCompanyId: companyId, startDate: sourceRange.start, endDate: sourceRange.end }, { forceFresh: true }),
        getDailyPeriodPaymentStatus({ mainCompanyId: companyId, startDate: sourceRange.start, endDate: sourceRange.end }).catch(() => null),
        getDailyPaymentAdjustments({ mainCompanyId: companyId, startDate: sourceRange.start, endDate: sourceRange.end }, { forceFresh: true }),
        getDailyWeeklySummary({ mainCompanyId: companyId, startDate: sourceRange.start, endDate: sourceRange.end }, { forceFresh: true }),
      ]);
      if (requestId !== paymentRequestRef.current) return;
      if (!Array.isArray(poolResult) || !Array.isArray(attendanceResult)
        || !Array.isArray(adjustmentsResult) || !Array.isArray(financialResult))
        throw new Error("Dönem verileri eksik veya geçersiz; ödeme çıktısı durduruldu.");
      const poolRows = poolResult;
      const attendanceRows = attendanceResult;
      const allAdjustmentRows = adjustmentsResult;

      const employeeLookup = new Map(employees.map((person) => [String(person.id), person]));
      const map = new Map();
      attendanceRows.forEach((row) => {
        const date = rowDate(row);
        if (!date || date < sourceRange.start || date > sourceRange.end) return;
        const employeeId = rowEmployeeId(row);
        if (!employeeId) return;
        const person = employeeLookup.get(String(employeeId)) || {};
        const current = map.get(employeeId) || {
          employeeId,
          name: person.name || row.name || row.fullName || "Personel",
          fullName: person.name || row.name || row.fullName || "Personel",
          personnelNo: person.personnelNo || row.personnelNo || "",
          qualification: person.role || row.qualification || row.role || "-",
          periodStart: sourceRange.start,
          periodEnd: sourceRange.end,
          dayCount: 0,
          dayTotal: 0,
          nightCount: 0,
          nightTotal: 0,
          totalDays: 0,
          totalAmount: 0,
          items: [],
        };
        if (rowDay(row)) {
          const amount = number(row.dayWage ?? row.dayRate ?? person.dayRate);
          current.dayCount += 1;
          current.dayTotal += amount;
          current.totalDays += 1;
          current.totalAmount += amount;
          current.items.push({ workDate: date, shift: "day", amount, active: true });
        }
        if (rowNight(row)) {
          const amount = number(row.nightWage ?? row.nightRate ?? person.nightRate);
          current.nightCount += 1;
          current.nightTotal += amount;
          current.totalDays += 1;
          current.totalAmount += amount;
          current.items.push({ workDate: date, shift: "night", amount, active: true });
        }
        map.set(employeeId, current);
      });
      const groupedExtras=new Map();
      for(const adjustment of allAdjustmentRows.filter((entry)=>entry.status==="ACTIVE")){
        const key=String(adjustment.employeeId), current=groupedExtras.get(key)||{additions:0,deductions:0,items:[]};
        if(adjustment.kind==="ADD") current.additions+=number(adjustment.amount);
        else if(adjustment.kind==="DEDUCT") current.deductions+=number(adjustment.amount);
        current.items.push(adjustment);groupedExtras.set(key,current);
      }
      // Hakediş kaynağı D1 haftalık mali özettir; tarayıcı ücret toplamı yalnız
      // çapraz kontrol ve fişin gün-gün kalemlerini göstermek için kullanılır.
      const verified = reconcileDailyWeeklyReport([...map.values()], financialResult);
      setPaymentPeriodRows(verified.map((row) => {
        const local = map.get(String(row.employeeId)) || {};
        const extra = groupedExtras.get(String(row.employeeId)) || { items: [] };
        return {
          ...local, ...row,
          periodStart: sourceRange.start, periodEnd: sourceRange.end,
          dayTotal: number(row.dayTotal), nightTotal: number(row.nightTotal),
          items: local.items || [], adjustments: extra.items,
        };
      }));
      setPeriodAdjustmentRows(allAdjustmentRows);
      setPaymentRows(poolRows);
      setPeriodStatusRows(Array.isArray(statusResult) ? statusResult : []);
      setPeriodStatusError(Array.isArray(statusResult) ? "" : "Ödeme durumu doğrulanamadı; tamamlandı kabul edilmeyecek.");
      setPaymentReadScope(targetScope);
    } catch (e) {
      if (requestId !== paymentRequestRef.current) return;
      const message = e?.message || "Dönem ödeme verileri alınamadı.";
      setPaymentReadScope("");
      setPaymentRows([]);
      setPaymentPeriodRows([]);
      setPeriodAdjustmentRows([]);
      setPeriodStatusRows([]);
      setPeriodStatusError(message);
      setPaymentLoadError(message);
      if (view === "daily-payments") setError(message);
    } finally { if (requestId === paymentRequestRef.current) setLoading(false); }
  }, [companyId, employees, paymentPoolRange, range, view]);
  useEffect(() => { void loadPayments(); }, [loadPayments]);

  const loadPaymentHistory = useCallback(async () => {
    if (!companyId || view !== "daily-payments") return;
    try {
      const rows = await getDailyPaymentHistory({ mainCompanyId: companyId, startDate: paymentHistoryRange.start, endDate: paymentHistoryRange.end, status: paymentHistoryStatus === "all" ? "" : paymentHistoryStatus.toUpperCase() });
      setPaymentHistoryRows(Array.isArray(rows) ? rows : []);
    } catch (e) { setError(e?.message || "Yapılan ödemeler alınamadı."); }
  }, [companyId, paymentHistoryRange.end, paymentHistoryRange.start, paymentHistoryStatus, view]);
  useEffect(() => { void loadPaymentHistory(); }, [loadPaymentHistory]);

  const employeeMap = useMemo(() => new Map(employees.map((person) => [person.id, person])), [employees]);
  const attendanceRosterIds = useMemo(() => new Set(attendance
    .filter((row) => {
      const date = rowDate(row);
      return date >= range.start && date <= range.end && (rowDay(row) || rowNight(row));
    })
    .map(rowEmployeeId)
    .filter(Boolean)), [attendance, range.end, range.start]);
  const effectiveRosterIds = useMemo(() => {
    const next = new Set([...rosterIds, ...attendanceRosterIds, ...selectedIds]);
    if (quick?.ids) quick.ids.forEach((id) => next.add(String(id)));
    return next;
  }, [attendanceRosterIds, quick, rosterIds, selectedIds]);
  const activeRosterPeople = useMemo(() => employees.filter((person) => person.active !== false && effectiveRosterIds.has(person.id)), [effectiveRosterIds, employees]);
  const availableRosterPeople = useMemo(() => employees.filter((person) => person.active !== false && !effectiveRosterIds.has(person.id)), [effectiveRosterIds, employees]);
  const poolPeople = useMemo(() => {
    const needle = poolAddQuery.trim().toLocaleLowerCase("tr-TR");
    return employees.filter((person) => person.active !== false).filter((person) => !needle || `${person.name} ${person.personnelNo} ${person.role} ${person.broker}`.toLocaleLowerCase("tr-TR").includes(needle));
  }, [employees, poolAddQuery]);
  const visibleEntryPeople = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("tr-TR");
    return employees
      .filter((person) => person.active !== false && (rosterIds.has(person.id) || selectedIds.has(person.id)))
      .filter((person) => !needle || `${person.name} ${person.personnelNo} ${person.role}`.toLocaleLowerCase("tr-TR").includes(needle));
  }, [employees, query, rosterIds, selectedIds]);
  const recordByEmployee = useMemo(() => new Map(records.map((row) => [rowEmployeeId(row), row])), [records]);
  useEffect(() => {
    setCheckedIds((current) => {
      const next = new Set([...current].filter((id) => selectedIds.has(id)));
      return sameSet(current, next) ? current : next;
    });
  }, [selectedIds]);
  const daySummaries = useMemo(() => days.map((date) => {
    const rows = attendance.filter((row) => rowDate(row) === date);
    let dayCount = 0; let nightCount = 0; let total = 0; const people = new Set();
    rows.forEach((row) => {
      const person = employeeMap.get(rowEmployeeId(row));
      if (rowDay(row)) { dayCount += 1; people.add(rowEmployeeId(row)); total += number(row.dayWage ?? row.dayRate ?? person?.dayRate); }
      if (rowNight(row)) { nightCount += 1; people.add(rowEmployeeId(row)); total += number(row.nightWage ?? row.nightRate ?? person?.nightRate); }
    });
    return { date, dayCount, nightCount, total, people: people.size };
  }), [attendance, days, employeeMap]);
  const daySummaryByDate = useMemo(() => new Map(daySummaries.map((item) => [item.date, item])), [daySummaries]);
  const selectedDaySummary = daySummaryByDate.get(selectedDate) || { dayCount: 0, nightCount: 0, total: 0, people: 0 };
  const rangeTotals = useMemo(() => daySummaries.reduce((sum, row) => ({ day: sum.day + row.dayCount, night: sum.night + row.nightCount, total: sum.total + row.total }), { day: 0, night: 0, total: 0 }), [daySummaries]);
  const groupedEntryPeople = useMemo(() => {
    const groups = new Map(); visibleEntryPeople.forEach((person) => { const key = person.role || "Vasıfsız"; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(person); }); return [...groups.entries()].sort(roleSort);
  }, [visibleEntryPeople]);
  const selectedRoleCounts = useMemo(() => groupedEntryPeople.map(([role, people]) => ({ role, count: people.filter((person) => selectedIds.has(person.id)).length })).filter((row) => row.count > 0), [groupedEntryPeople, selectedIds]);
  const weeklySummaryInScope = weeklyReadScope === expectedRangeScope;
  const weeklyReconciliation = useMemo(() => {
    const map = new Map();
    attendance.forEach((row) => {
      const date = rowDate(row);
      if (!date || date < range.start || date > range.end) return;
      const employeeId = rowEmployeeId(row);
      if (!employeeId) return;
      const person = employeeMap.get(employeeId) || {};
      const current = map.get(employeeId) || { employeeId, name: person.name || row.name || row.fullName || "Personel", personnelNo: person.personnelNo || row.personnelNo || "", role: person.role || row.qualification || row.role || "-", days: {}, dayCount: 0, nightCount: 0, dayTotal: 0, nightTotal: 0, totalAmount: 0 };
      const day = rowDay(row);
      const night = rowNight(row);
      current.days[date] = { day, night, dayChecked: Boolean(row.dayChecked), nightChecked: Boolean(row.nightChecked), dayRate: day ? number(row.dayWage ?? row.dayRate ?? person.dayRate) : null, nightRate: night ? number(row.nightWage ?? row.nightRate ?? person.nightRate) : null };
      if (day) { const amount = number(row.dayWage ?? row.dayRate ?? person.dayRate); current.dayCount += 1; current.dayTotal += amount; current.totalAmount += amount; }
      if (night) { const amount = number(row.nightWage ?? row.nightRate ?? person.nightRate); current.nightCount += 1; current.nightTotal += amount; current.totalAmount += amount; }
      map.set(employeeId, current);
    });
    const matrixRows = [...map.values()];
    if (!weeklySummaryInScope) {
      return { rows: matrixRows.map((row) => ({ ...row, baseAmount: row.totalAmount, additions: 0, deductions: 0, financialVerified: false })), error: "" };
    }
    try {
      return { rows: reconcileDailyWeeklyReport(matrixRows, summaryRows), error: "" };
    } catch (reconcileError) {
      // Yanlış ücret/fiş gösterip yazdırma yerine sadece ilgili mali görünümü durdur.
      return { rows: matrixRows.map((row) => ({ ...row, financialVerified: false })), error: reconcileError?.message || "D1 mali mutabakatı başarısız." };
    }
  }, [attendance, employeeMap, range.end, range.start, summaryRows, weeklySummaryInScope]);
  const weeklyControlRows = weeklyReconciliation.rows;
  const weeklyFinancialReady = sharedRangeReady && sharedRangeConfigured && weeklySummaryInScope
    && rangeReadScope === expectedRangeScope
    && !rangeLoadError
    && !weeklyReconciliation.error
    && weeklyControlRows.every((row) => row.financialVerified);
  // Geçmiş haftalarda da açık hakediş olabilir; tarih nedeniyle havuzu gizleme.
  const visiblePaymentRows = paymentRows;
  const selectedPaymentRows = useMemo(() => visiblePaymentRows.filter((row) => paymentSelectedIds.has(String(row.employeeId))), [visiblePaymentRows, paymentSelectedIds]);
  const selectedPaymentPeriodRows = useMemo(() => paymentPeriodRows.filter((row) => paymentSelectedIds.has(String(row.employeeId))), [paymentPeriodRows, paymentSelectedIds]);
  const cardRoles = useMemo(() => [...new Set(employees.map((person) => person.role || "Vasıfsız").filter(Boolean))].sort((a, b) => a.localeCompare(b, "tr")), [employees]);
  const cardBrokers = useMemo(() => [...new Set(employees.map((person) => person.broker || "Direkt").filter(Boolean))].sort((a, b) => a.localeCompare(b, "tr")), [employees]);
  const managedEmployees = useMemo(() => {
    const needle = cardQuery.trim().toLocaleLowerCase("tr-TR");
    return employees.filter((person) => {
      const matchesText = !needle || `${person.name} ${person.personnelNo} ${person.role} ${person.broker}`.toLocaleLowerCase("tr-TR").includes(needle);
      const matchesStatus = cardStatusFilter === "all" || (cardStatusFilter === "active" ? person.active !== false : person.active === false);
      const matchesRole = cardRoleFilter === "all" || (person.role || "Vasıfsız") === cardRoleFilter;
      const matchesBroker = cardBrokerFilter === "all" || (person.broker || "Direkt") === cardBrokerFilter;
      return matchesText && matchesStatus && matchesRole && matchesBroker;
    });
  }, [cardBrokerFilter, cardQuery, cardRoleFilter, cardStatusFilter, employees]);
  const selectedCardPeople = useMemo(() => employees.filter((person) => cardSelectedIds.has(person.id)), [cardSelectedIds, employees]);
  useEffect(() => {
    const valid = new Set(employees.map((person) => person.id));
    setCardSelectedIds((current) => {
      const next = new Set([...current].filter((id) => valid.has(id)));
      return sameSet(current, next) ? current : next;
    });
  }, [employees]);

  const paymentMetrics = useMemo(() => paymentPeriodRows.reduce((sum, row) => {
    sum.people += 1;
    sum.dayCount += number(row.dayCount);
    sum.dayTotal += number(row.dayTotal);
    sum.nightCount += number(row.nightCount);
    sum.nightTotal += number(row.nightTotal);
    sum.totalDays += number(row.totalDays);
    sum.totalAmount += number(row.totalAmount);
    return sum;
  }, { people: 0, dayCount: 0, dayTotal: 0, nightCount: 0, nightTotal: 0, totalDays: 0, totalAmount: 0 }), [paymentPeriodRows]);
  const openPaymentMetrics = useMemo(() => paymentRows.reduce((sum, row) => {
    sum.people += 1;
    sum.days += number(row.totalDays ?? (number(row.dayCount) + number(row.nightCount)));
    sum.amount += number(row.totalAmount);
    sum.controlPending += number(row.pendingCheckCount) > 0 ? 1 : 0;
    return sum;
  }, { people: 0, days: 0, amount: 0, controlPending: 0 }), [paymentRows]);
  const paymentPageOpenMetrics = useMemo(() => visiblePaymentRows.reduce((sum, row) => {
    sum.people += 1;
    sum.days += number(row.totalDays ?? (number(row.dayCount) + number(row.nightCount)));
    sum.amount += number(row.totalAmount);
    sum.controlPending += number(row.pendingCheckCount) > 0 ? 1 : 0;
    return sum;
  }, { people: 0, days: 0, amount: 0, controlPending: 0 }), [visiblePaymentRows]);
  const paymentStatusByEmployee = useMemo(() => new Map(periodStatusRows.map((row) => [String(row.employeeId), row])), [periodStatusRows]);
  const periodPaymentStatus = useMemo(() => periodStatusRows.reduce((sum, row) => {
    if (number(row.openCount) > 0) sum.waiting += 1;
    else sum.paid += 1;
    sum.waitingAmount += number(row.openAmount);
    sum.paidAmount += number(row.paidAmount);
    if (number(row.pendingCheckCount) > 0) sum.controlPending++;
    return sum;
  }, { paid: 0, paidAmount: 0, waiting: 0, waitingAmount: 0, controlPending: 0 }), [periodStatusRows]);
  const paymentHistoryMetrics = useMemo(() => paymentHistoryRows.reduce((sum, row) => {
    if (String(row.status).toUpperCase() !== "PAID") return sum;
    sum.amount += number(row.totalAmount); sum.count += 1; sum.days += number(row.totalDays); sum.people.add(String(row.employeeId)); return sum;
  }, { amount: 0, count: 0, days: 0, people: new Set() }), [paymentHistoryRows]);
  const paymentHistoryGroups = useMemo(() => {
    const groups = new Map();
    paymentHistoryRows.forEach((row) => {
      const date = row.paidDate || String(row.paidAt || "").slice(0, 10);
      const key = paymentHistoryGroup === "month" ? String(date).slice(0, 7) : paymentHistoryGroup === "week" ? startOfWeek(date) : date;
      if (!groups.has(key)) groups.set(key, []); groups.get(key).push(row);
    });
    return [...groups.entries()].sort((a, b) => String(b[0]).localeCompare(String(a[0])));
  }, [paymentHistoryGroup, paymentHistoryRows]);

  const weeklyTotals = useMemo(() => weeklyControlRows.reduce((sum, row) => ({
    people: sum.people + 1,
    day: sum.day + number(row.dayCount),
    night: sum.night + number(row.nightCount),
    base: sum.base + number(row.baseAmount),
    additions: sum.additions + number(row.additions),
    deductions: sum.deductions + number(row.deductions),
    total: sum.total + number(row.totalAmount ?? row.total),
  }), { people: 0, day: 0, night: 0, base: 0, additions: 0, deductions: 0, total: 0 }), [weeklyControlRows]);
  const weeklyPending = useMemo(() => attendance.reduce((sum, row) =>
    sum + (rowDay(row) && !row.dayChecked ? 1 : 0) + (rowNight(row) && !row.nightChecked ? 1 : 0), 0), [attendance]);
  const roleOverview = useMemo(() => {
    const ids = new Set(attendance.filter((row) => rowDay(row) || rowNight(row)).map(rowEmployeeId).filter(Boolean));
    const counts = new Map();
    employees.filter((person) => ids.has(person.id)).forEach((person) => {
      const key = person.role || "Vasıfsız";
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [attendance, employees]);
  const dashboardPaidAmount = periodStatusError ? null : number(periodPaymentStatus.paidAmount);
  const dashboardDays = daySummaries.length > 7 ? daySummaries.slice(-7) : daySummaries;
  const dashboardPeople = useMemo(() => new Set(attendance.filter((row) => rowDay(row) || rowNight(row)).map(rowEmployeeId).filter(Boolean)).size, [attendance]);
  const dashboardZeroWage = useMemo(() => employees.filter((person) => person.active !== false && person.dayRate <= 0).length, [employees]);
  const dashboardWarnings = useMemo(() => {
    const rows = [];
    if (weeklyPending) rows.push(`${weeklyPending} vardiya kontrol bekliyor.`);
    if (openPaymentMetrics.people) rows.push(`${openPaymentMetrics.people} personelin ödemesi bekliyor.`);
    if (paymentLoadError) rows.push("Ödeme verisi şu anda alınamadı; diğer günlük operasyon verileri etkilenmedi.");
    if (periodStatusError) rows.push(periodStatusError);
    if (dashboardZeroWage) rows.push(`${dashboardZeroWage} aktif personelin gündüz ücreti 0.`);
    if (periodLockVerified && periodLocked) rows.push("Seçili dönem kapalı; günlük kayıt değişikliği kilitli.");
    if (rangeLoadError) rows.push(rangeLoadError);
    if (!attendance.length) rows.push("Seçili tarih aralığında çalışma kaydı yok.");
    return rows;
  }, [attendance.length, dashboardZeroWage, paymentLoadError, periodStatusError, openPaymentMetrics.people, periodLocked, periodLockVerified, rangeLoadError, weeklyPending]);
  const recentOperations = useMemo(() => [...attendance].sort((a, b) => String(b.updatedAt || b.createdAt || rowDate(b)).localeCompare(String(a.updatedAt || a.createdAt || rowDate(a)))).slice(0, 8), [attendance]);
  useEffect(() => {
    const valid = new Set(paymentPeriodRows.map((row) => String(row.employeeId || row.id || row.personnelNo || row.name || row.fullName || "")));
    setPaymentSelectedIds((current) => {
      const next = new Set([...current].filter((id) => valid.has(id)));
      return sameSet(current, next) ? current : next;
    });
  }, [paymentPeriodRows]);

  const saveRoster = async () => {
    if (busy || rosterWriteBlocked) return; setBusy(true); setError(""); setNotice("");
    try {
      const requestedIds = [...effectiveRosterIds];
      const saved = await saveDailyRoster({ mainCompanyId: companyId, startDate: range.start, endDate: range.end, employeeIds: requestedIds, mode: "merge" });
      setRosterIds(new Set(Array.isArray(saved?.employeeIds) ? saved.employeeIds.map(String) : requestedIds));
      setRosterSaved(true);
      setNotice("Tarih aralığı personel listesi kaydedildi.");
    }
    catch (e) { setError(e?.message || "Personel listesi kaydedilemedi."); } finally { setBusy(false); }
  };
  // A new roster member is not visible as "saved" until D1 has acknowledged and a fresh read confirms it.
  const persistRosterAddition = async (employeeId) => persistDailyRosterMember({
    employeeId, mainCompanyId: companyId, startDate: range.start, endDate: range.end,
    localIds: [...effectiveRosterIds],
    addRoster: saveDailyRoster,
  });

  const addPersonToRoster = async (person) => {
    if (!person?.id || busy || rosterWriteBlocked || (rosterIds.has(person.id) && rosterSaved)) return false;
    setBusy(true); setAddingPersonId(person.id); setError(""); setNotice("");
    try {
      const verifiedIds = await persistRosterAddition(person.id);
      // Bu aralık için eski bir GET yanıtının yeni onaylı havuzu ezmesini engelle.
      rangeRequestRef.current += 1;
      setRosterIds(verifiedIds);
      setRosterSaved(true);
      setNotice(`${person.name} ${dateText(range.start)}–${dateText(range.end)} personel havuzuna kaydedildi ve D1 üzerinden doğrulandı.`);
      return true;
    } catch (e) {
      setError(e?.message || "Personel tarih aralığı havuzuna kaydedilemedi.");
      return false;
    } finally {
      setAddingPersonId("");
      setBusy(false);
    }
  };

  const setPersonSelectedForShift = async (person, nextSelected) => {
    if (!person?.id || busy || dailyWriteBlocked) return;
    const currentRecord = recordByEmployee.get(person.id) || {};
    setBusy(true); setError(""); setNotice("");
    try {
      await saveDailyFocusedRecords({
        mainCompanyId: companyId,
        date: selectedDate,
        shift,
        personnelEntries: [{
          personelId: person.id,
          status: nextSelected ? "ACTIVE" : "REMOVE",
          checked: nextSelected ? false : false,
          expectedUpdatedAt: currentRecord.updatedAt || currentRecord.attendanceUpdatedAt || "",
          expectedCheckedUpdatedAt: currentRecord.checkedUpdatedAt || "",
          expectedNoteUpdatedAt: currentRecord.noteUpdatedAt || "",
          note: nextSelected ? (notes[person.id] || "") : "",
        }],
      });
      await Promise.all([loadFocused(), loadRangeData(), loadInlineAudit()]);
      setNotice(
        nextSelected
          ? `${person.name} ${dateText(selectedDate)} ${shift === "day" ? "gündüz" : "gece"} vardiyasına kaydedildi.`
          : `${person.name} ${dateText(selectedDate)} ${shift === "day" ? "gündüz" : "gece"} kaydı kaldırıldı. Personel havuzda kaldı.`,
      );
    } catch (e) {
      setError(e?.message || "Gün/vardiya kaydı güncellenemedi. Ekranı yenileyip tekrar deneyin.");
    } finally {
      setBusy(false);
    }
  };

  const removePersonFromRoster = async (person) => {
    if (!person?.id || busy || rosterWriteBlocked || !rosterIds.has(person.id)) return;
    const workRows = attendance.filter((row) => {
      const date = rowDate(row);
      return rowEmployeeId(row) === person.id
        && date >= range.start
        && date <= range.end
        && (rowDay(row) || rowNight(row));
    });
    const workDates = new Set(workRows.map(rowDate).filter(Boolean));
    const shiftCount = workRows.reduce((sum, row) => sum + (rowDay(row) ? 1 : 0) + (rowNight(row) ? 1 : 0), 0);
    if (shiftCount > 0) {
      const confirmed = window.confirm(
        `${person.name} personelinin ${dateText(range.start)}–${dateText(range.end)} aralığında ${workDates.size} gün / ${shiftCount} vardiya çalışma kaydı var. Personeli havuzdan çıkarmak istediğinize emin misiniz? Mevcut gün/vardiya kayıtları silinmeyecektir.`,
      );
      if (!confirmed) return;
    }

    setBusy(true); setError(""); setNotice("");
    try {
      const serverRoster = await getDailyRoster({
        mainCompanyId: companyId,
        startDate: range.start,
        endDate: range.end,
      });
      const serverRosterIds = Array.isArray(serverRoster?.employeeIds)
        ? serverRoster.employeeIds.map(String)
        : Array.isArray(serverRoster)
          ? serverRoster.map(String)
          : [...rosterIds];
      const requestedRosterIds = serverRosterIds.filter((id) => id !== person.id);
      const savedRoster = await saveDailyRoster({
        mainCompanyId: companyId,
        startDate: range.start,
        endDate: range.end,
        employeeIds: requestedRosterIds,
        mode: "remove", removeEmployeeId: person.id,
      });
      const finalRosterIds = new Set(
        Array.isArray(savedRoster?.employeeIds)
          ? savedRoster.employeeIds.map(String)
          : requestedRosterIds,
      );
      setRosterIds(finalRosterIds);
      setRosterSaved(true);
      await loadRangeData();
      setNotice(
        shiftCount > 0
          ? `${person.name} personel havuzundan çıkarıldı. ${workDates.size} gün / ${shiftCount} vardiya geçmiş kaydı korundu.`
          : `${person.name} personel havuzundan çıkarıldı.`,
      );
    } catch (e) {
      setError(e?.message || "Personel havuzdan çıkarılamadı.");
    } finally {
      setBusy(false);
    }
  };

  const setPersonReviewed = async (person, nextChecked) => {
    if (!person?.id || busy || dailyWriteBlocked || !selectedIds.has(person.id)) return;
    const currentRecord = recordByEmployee.get(person.id) || {};
    setBusy(true); setError(""); setNotice("");
    try {
      await saveDailyFocusedRecords({
        mainCompanyId: companyId,
        date: selectedDate,
        shift,
        personnelEntries: [{
          personelId: person.id,
          status: "ACTIVE",
          checked: Boolean(nextChecked),
          expectedUpdatedAt: currentRecord.updatedAt || currentRecord.attendanceUpdatedAt || "",
          expectedCheckedUpdatedAt: currentRecord.checkedUpdatedAt || "",
          expectedNoteUpdatedAt: currentRecord.noteUpdatedAt || "",
          note: notes[person.id] || "",
        }],
      });
      await Promise.all([loadFocused(), loadRangeData(), loadInlineAudit()]);
      setNotice(`${person.name} kontrol durumu ${nextChecked ? "onaylandı" : "kaldırıldı"}.`);
    } catch (e) {
      setError(e?.message || "Kontrol durumu güncellenemedi. Ekranı yenileyip tekrar deneyin.");
    } finally {
      setBusy(false);
    }
  };

  // Yalnız Hızlı Giriş penceresinin Personel Ekle işlemi: tek ve silmeyen
  // D1 merge isteği, vardiya seçimi veya ücret hesabı değiştirilmez.
  const addManyFromQuickPool = async (requestedIds) => {
    if (busy || rosterWriteBlocked || !Array.isArray(requestedIds) || !requestedIds.length) return false;
    const available = new Set(availableRosterPeople.map((person) => String(person.id)));
    const ids = [...new Set(requestedIds.map(String))];
    if (ids.some((id) => !available.has(id))) {
      setError("Personel listesi başka cihazda değişmiş. Havuz listesini yenileyip yeniden seçin.");
      return false;
    }
    setBusy(true); setError(""); setNotice("");
    try {
      const saved = await saveDailyRoster({
        mainCompanyId: companyId, startDate: range.start, endDate: range.end,
        mode: "merge", employeeIds: [...new Set([...effectiveRosterIds, ...ids])],
      });
      const confirmed = Array.isArray(saved?.employeeIds) ? saved.employeeIds.map(String) : null;
      if (!confirmed || ids.some((id) => !confirmed.includes(id)))
        throw new Error("Havuz kaydı sunucuda doğrulanmadı. Seçimler korunuyor; tekrar kontrol edin.");
      rangeRequestRef.current += 1;
      setRosterIds(new Set(confirmed));
      setRosterSaved(true);
      setNotice(`${ids.length} personel dönem listesine tek işlemde eklendi ve D1 üzerinden doğrulandı. Vardiya kaydı değişmedi.`);
      return true;
    } catch (e) {
      setError(e?.message || "Seçilen personeller havuza eklenemedi.");
      return false;
    } finally { setBusy(false); }
  };

  const saveFocused = async () => {
    if (busy || dailyWriteBlocked) return; setBusy(true); setError(""); setNotice("");
    try {
      const missingSelectedPeople = [...selectedIds].filter((id) => !employeeMap.has(id));
      if (missingSelectedPeople.length) throw new Error("Personel listesi eksik yüklendi. Kayıt korunması için ekranı yenileyip tekrar deneyin.");
      if (!rosterSaved && rosterWriteBlocked) throw new Error("Dönem personel listesi doğrulanamadı veya aralıkta kapalı gün var.");
      if (!rosterSaved) { const savedRoster = await saveDailyRoster({ mainCompanyId: companyId, startDate: range.start, endDate: range.end, employeeIds: [...effectiveRosterIds], mode: "merge" }); setRosterIds(new Set(Array.isArray(savedRoster?.employeeIds) ? savedRoster.employeeIds.map(String) : effectiveRosterIds)); setRosterSaved(true); }
      // Delta write: başka cihazdaki değişmemiş satırları tekrar yazma.
      const changedPeople = activeRosterPeople.filter((person) => {
        const record = recordByEmployee.get(person.id) || {};
        return selectedIds.has(person.id) !== Boolean(record.selected) ||
          (selectedIds.has(person.id) && checkedIds.has(person.id)) !== Boolean(record.checked) ||
          String(notes[person.id] || "") !== String(record.note || "");
      });
      if (!changedPeople.length) { setNotice("Yeni kayıt gerektiren değişiklik bulunmadı."); return; }
      await saveDailyFocusedRecords({ mainCompanyId: companyId, date: selectedDate, shift, personnelEntries: changedPeople.map((person) => {
        const current = recordByEmployee.get(person.id) || {};
        return {
          personelId: person.id, status: selectedIds.has(person.id) ? "ACTIVE" : "REMOVE",
          checked: selectedIds.has(person.id) && checkedIds.has(person.id),
          expectedUpdatedAt: current.updatedAt || current.attendanceUpdatedAt || "",
          expectedCheckedUpdatedAt: current.checkedUpdatedAt || "",
          expectedNoteUpdatedAt: current.noteUpdatedAt || "",
          note: notes[person.id] || "",
        };
      }) });
      setNotice(`${dateText(selectedDate)} ${shift === "day" ? "gündüz" : "gece"} kayıtları kaydedildi.`); await Promise.all([loadFocused(), loadRangeData(), loadInlineAudit()]);
    } catch (e) { setError(e?.message || "Günlük giriş kaydedilemedi. Başka cihazda değişiklik olduysa Yenile'ye basın."); } finally { setBusy(false); }
  };
  const selectAll = () => { if (busy || dailyWriteBlocked) return; setSelectedIds(new Set(activeRosterPeople.filter((p) => shift === "day" || personWageAtDate(p, selectedDate).night > 0).map((p) => p.id))); };
  const clearAll = () => { if (busy || dailyWriteBlocked) return; setSelectedIds(new Set()); setCheckedIds(new Set()); };
  const thisWeek = async () => { const start = startOfWeek(); if (await setSafeRange({ start, end: addDays(start, 6) })) setSelectedDate(localDateKey()); };

  useEffect(() => {
    if (!companyId || !quick?.date) { setQuickHistory([]); setQuickHistoryLoading(false); return undefined; }
    let active = true;
    let request = 0;
    const startDate = addDays(quick.date, -14);
    const endDate = addDays(quick.date, -1);
    const refresh = (quiet = false) => {
      const current = ++request;
      if (!quiet) { setQuickHistoryLoading(true); setQuickHistory([]); }
      void getDailyAttendance({ mainCompanyId: companyId, startDate, endDate }, { forceFresh: true })
        .then((rows) => {
          if (active && current === request) setQuickHistory(Array.isArray(rows) ? rows : []);
        }).catch(() => {
          if (active && current === request) setQuickHistory([]);
        }).finally(() => {
          if (active && current === request) setQuickHistoryLoading(false);
        });
    };
    refresh();
    const onFocus = () => { if (active) refresh(true); };
    const timer = window.setInterval(() => { if (!document.hidden) refresh(true); }, 60000);
    window.addEventListener("focus", onFocus);
    const channel = typeof window.BroadcastChannel === "function"
      ? new window.BroadcastChannel("kyerp.dailyOperations.live.v1") : null;
    channel?.addEventListener("message", onFocus);
    return () => {
      active = false;
      window.clearInterval(timer); window.removeEventListener("focus", onFocus);
      channel?.removeEventListener("message", onFocus); channel?.close();
    };
  }, [companyId, quick?.date]);

  const loadQuickFocus = async (date, mode, preserveQuery = "") => {
    const rows = await getDailyFocusedRecords({ mainCompanyId: companyId, date, shift: mode });
    const ids = focusedIds(rows);
    const checked = focusedCheckedIds(rows);
    setQuick({ date, shift: mode, ids, baseline: new Set(ids), checked, checkedBaseline: new Set(checked), baselineRecords: Object.fromEntries((Array.isArray(rows) ? rows : []).map((row) => [rowEmployeeId(row), { updatedAt: row.updatedAt || "", checkedUpdatedAt: row.checkedUpdatedAt || "", noteUpdatedAt: row.noteUpdatedAt || "" }])), query: preserveQuery });
  };
  const openQuick = async (date = selectedDate, mode = shift) => {
    if (!date || busy) return;
    setBusy(true); setError("");
    try {
      setQuickDayPickerOpen(false);
      setSelectedDate(date);
      setShift(mode);
      await loadQuickFocus(date, mode);
    }
    catch (e) { setError(e?.message || "Hızlı giriş açılamadı."); }
    finally { setBusy(false); }
  };
  const changeQuickFocus = async (date, mode) => {
    if (!quick || busy || date < range.start || date > range.end) return;
    const hasPending = !sameSet(quick.ids, quick.baseline) || !sameSet(quick.checked, quick.checkedBaseline || new Set());
    if (hasPending) { setError("Kaydedilmemiş değişiklikler var. Gün veya vardiya değiştirmeden önce kaydedin."); return; }
    setBusy(true); setError("");
    try { await loadQuickFocus(date, mode, quick.query); setSelectedDate(date); setShift(mode); setQuickDayPickerOpen(false); }
    catch (e) { setError(e?.message || "Hızlı giriş günü yüklenemedi."); }
    finally { setBusy(false); }
  };
  const saveQuick = async (goNext = false) => {
    if (!quick || busy || dailyWriteBlocked || quick.date !== selectedDate || quick.shift !== shift) return;
    const snapshot = quick; setBusy(true); setError("");
    let savedAndVerified = false;
    try {
      const missingQuickPeople = [...snapshot.ids].filter((id) => !employeeMap.has(id));
      if (missingQuickPeople.length) throw new Error("Hızlı giriş personel listesi eksik yüklendi. Kayıtlar korunması için Yenile yapıp tekrar deneyin.");
      if (!rosterSaved && rosterWriteBlocked) throw new Error("Dönem personel listesi doğrulanamadı veya aralıkta kapalı gün var.");
      if (!rosterSaved) { const savedRoster = await saveDailyRoster({ mainCompanyId: companyId, startDate: range.start, endDate: range.end, employeeIds: [...effectiveRosterIds], mode: "merge" }); setRosterIds(new Set(Array.isArray(savedRoster?.employeeIds) ? savedRoster.employeeIds.map(String) : effectiveRosterIds)); setRosterSaved(true); }
      const rows = await getDailyFocusedRecords({ mainCompanyId: companyId, date: snapshot.date, shift: snapshot.shift });
      const currentMap = new Map((Array.isArray(rows) ? rows : []).map((row) => [rowEmployeeId(row), row]));
      const changedPeople = activeRosterPeople.filter((person) => {
        const id = person.id;
        return snapshot.ids.has(id) !== snapshot.baseline.has(id) ||
          (snapshot.ids.has(id) && snapshot.checked.has(id)) !==
          (snapshot.baseline.has(id) && snapshot.checkedBaseline.has(id));
      });
      if (changedPeople.length) {
        await saveDailyFocusedRecords({ mainCompanyId: companyId, date: snapshot.date, shift: snapshot.shift, personnelEntries: changedPeople.map((person) => ({ personelId: person.id, status: snapshot.ids.has(person.id) ? "ACTIVE" : "REMOVE", checked: snapshot.ids.has(person.id) && snapshot.checked.has(person.id), expectedUpdatedAt: snapshot.baselineRecords?.[person.id]?.updatedAt || "", expectedCheckedUpdatedAt: snapshot.baselineRecords?.[person.id]?.checkedUpdatedAt || "", expectedNoteUpdatedAt: currentMap.get(person.id)?.noteUpdatedAt || "", note: currentMap.get(person.id)?.note || "" })) });
        const verified = await getDailyFocusedRecords({ mainCompanyId: companyId, date: snapshot.date, shift: snapshot.shift });
        const confirmedIds = focusedIds(verified);
        const confirmedChecks = focusedCheckedIds(verified);
        const notSaved = changedPeople.some((person) => confirmedIds.has(person.id) !== snapshot.ids.has(person.id) ||
          confirmedChecks.has(person.id) !== (snapshot.ids.has(person.id) && snapshot.checked.has(person.id)));
        if (notSaved) throw new Error("Kontrol seçimleri sunucuda doğrulanamadı. Veriler tekrar okunmalı; ödeme kaydı oluşturulmadı.");
      }
      savedAndVerified = true;
      await Promise.all([loadFocused(), loadRangeData(), loadInlineAudit()]);
      const nextDate = addDays(snapshot.date, 1);
      if (goNext && nextDate && nextDate <= range.end) {
        await loadQuickFocus(nextDate, snapshot.shift, snapshot.query);
        // The modal and the authorization scope must always refer to the same day.
        setSelectedDate(nextDate);
        setShift(snapshot.shift);
      } else {
        await loadQuickFocus(snapshot.date, snapshot.shift, snapshot.query);
        setSelectedDate(snapshot.date);
        setShift(snapshot.shift);
      }
      setNotice(`${dateText(snapshot.date)} hızlı giriş sunucuda doğrulanarak kaydedildi.`);
    } catch (e) {
      setError(savedAndVerified
        ? `Günlük kayıt D1'de kaydedildi ancak sonraki ekran yüklenemedi: ${e?.message || "sunucu hatası"}.`
        : e?.message || "Hızlı giriş kaydedilemedi.");
    }
    finally { setBusy(false); }
  };

  const loadInlineAudit = useCallback(async () => {
    if (!companyId || view !== "daily-entry") return;
    try {
      const rows = await getDailyAudit({ mainCompanyId: companyId, startDate: range.start, endDate: range.end, limit: 80 }, { forceFresh: true });
      setInlineAuditRows(Array.isArray(rows) ? rows : []);
      setInlineAuditError("");
    } catch (e) { setInlineAuditError(e?.message || "İşlem geçmişi alınamadı."); }
  }, [companyId, range.end, range.start, view]);
  useEffect(() => { void loadInlineAudit(); }, [loadInlineAudit]);

  const loadLog = async (targetRange = logRange, shouldOpen = true) => {
    if (busy) return;
    const safe = targetRange?.start && targetRange?.end && targetRange.end >= targetRange.start ? targetRange : range;
    const requestId = ++logRequestRef.current;
    setLogRange(safe);
    setLogLoadedScope("");
    setLogLimitWarning("");
    setBusy(true); setError("");
    try {
      // Audit and revision queries must use the SAME date range. No unbounded
      // revision fallback, and no silent empty list on failed server reads.
      const [audits, revisions, workRows] = await Promise.all([
        getDailyAudit({ mainCompanyId: companyId, startDate: safe.start, endDate: safe.end, limit: 500 }),
        getDailyRevisions({ mainCompanyId: companyId, startDate: safe.start, endDate: safe.end, limit: 500 }),
        getDailyAttendance({ mainCompanyId: companyId, startDate: safe.start, endDate: safe.end }),
      ]);
      if (requestId !== logRequestRef.current) return;
      if (![audits, revisions, workRows].every(Array.isArray))
        throw new Error("Log ve revizyon sunucu yanıtı geçersiz.");
      setLogRows(audits.filter((row) => dailyWorkDateInRange(row, safe.start, safe.end))
        .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || ""))));
      setLogRevisions(revisions.filter((row) => dailyWorkDateInRange(row, safe.start, safe.end)));
      setLogAttendance(workRows.filter((row) => dailyWorkDateInRange(row, safe.start, safe.end)));
      setLogLoadedScope(dailyRangeScope(companyId, safe.start, safe.end));
      setLogLimitWarning(audits.length >= 500 || revisions.length >= 500
        ? "500 kayıt sınırına ulaşıldı; bütün kayıtları görmek için tarih aralığını daraltın."
        : "");
      if (shouldOpen) setLogOpen(true);
    } catch (e) {
      if (requestId !== logRequestRef.current) return;
      setLogLoadedScope("");
      setError(e?.message || "Log kayıtları alınamadı.");
    } finally {
      if (requestId === logRequestRef.current) setBusy(false);
    }
  };
  const searchLogRange = () => loadLog(logRange, true);
  const moveLogWeek = (offset) => {
    const next = { start: addDays(logRange.start, offset * 7), end: addDays(logRange.end, offset * 7) };
    setLogRange(next);
    void loadLog(next, true);
  };
  const togglePeriodLock = async () => {
    if (busy || !periodLockVerified) { setError("Dönem kilidi sunucudan henüz doğrulanmadı."); return; }
    const next = !periodLocked;
    const reason = window.prompt(next ? "Dönem kapatma gerekçesi (zorunlu):" : "Dönemi yeniden açma gerekçesi (zorunlu):");
    if (!reason?.trim()) return;
    const target = periodLocked && periodLockInfo
      ? { startDate: periodLockInfo.start_date, endDate: periodLockInfo.end_date }
      : { startDate: range.start, endDate: range.end };
    setBusy(true); setError("");
    try {
      await setDailyPeriodLock({ mainCompanyId: companyId, ...target, action: next ? "LOCK" : "UNLOCK", reason: reason.trim() });
      await loadRangeData();
      setNotice(next ? "Dönem kapatıldı; kilit D1 üzerinden doğrulandı." : "Dönem yeniden açıldı; kilit D1 üzerinden doğrulandı.");
    } catch (e) { setError(e?.message || "Dönem kilidi değiştirilemedi."); }
    finally { setBusy(false); }
  };

  const saveCard = async () => {
    if (busy || !cardDialog) return;
    if (!String(cardDialog.name || "").trim()) { setError("Ad soyad zorunludur."); return; }
    if (!String(cardDialog.role || "").trim()) { setError("Vasıf seçimi zorunludur."); return; }
    const requestedRoster = Boolean(cardAddToRoster && !cardDialog.id);
    if (requestedRoster && rosterWriteBlocked) {
      setError("Dönem personel listesi doğrulanamadı veya kapalı dönem var. Yeni personeli bu aralığa ekleyebilmek için önce dönem kontrolünü tamamlayın.");
      return;
    }
    setBusy(true); setError(""); setNotice("");
    let createdId = "";
    let employeeCommitted = false;
    try {
      const safeCard = cardDialog.id ? confirmBackdatedWage(cardDialog, employees.find((person) => person.id === cardDialog.id)) : cardDialog;
      if (!safeCard) return;
      const payload = employeePayload(safeCard, companyId);
      const saved = cardDialog.id
        ? await updateDailyEmployee(cardDialog.id, payload)
        : await createDailyEmployee(payload);
      createdId = cardDialog.id ? "" : String(saved?.id || saved?.employeeId || "").trim();
      employeeCommitted = true;
      // Never leave a confirmed-created card in the dialog: a retry must not duplicate it.
      setCardDialog(null);
      setCardAddToRoster(false);
      await loadEmployees();
      if (requestedRoster) {
        if (!createdId) throw new Error("Yeni personelin kimliği sunucudan dönmedi; dönem kaydı doğrulanamadı.");
        const verifiedIds = await persistRosterAddition(createdId);
        setRosterIds(verifiedIds);
        setRosterSaved(true);
        // The quick screen is a draft until the operator explicitly saves this shift.
        if (quick) {
          setQuick((current) => {
            if (!current) return current;
            return { ...current, ids: new Set([...current.ids, createdId]) };
          });
        }
        setNotice("Yeni personel kartı ve dönem havuzu D1 üzerinde kaydedildi. Gün/vardiya seçimi ayrıca yapılır.");
      } else {
        setNotice(cardDialog.id ? "Personel kartı güncellendi." : "Yeni günlük personel oluşturuldu.");
      }
    } catch (e) {
      setError(
        employeeCommitted && !cardDialog.id
          ? `Personel kartı oluşturuldu; ancak dönem listesine ekleme tamamlanamadı: ${e?.message || "sunucu hatası"}. Aynı kartı tekrar oluşturmayın; mevcut personeli listeden ekleyin.`
          : e?.message || "Personel kartı kaydedilemedi."
      );
    } finally { setBusy(false); }
  };
  const deactivateCard = async (person) => { if (busy || !person?.id) return; setBusy(true); try { await deleteDailyEmployee(person.id, { mainCompanyId: companyId }); await loadEmployees(); if (cardEditor?.id === person.id) setCardEditor(null); setNotice(`${person.name} pasife alındı.`); } catch (e) { setError(e?.message || "Personel pasife alınamadı."); } finally { setBusy(false); } };
  const saveCardEditor = async () => {
    if (busy || !cardEditor?.id) return;
    if (!String(cardEditor.name || "").trim()) { setError("Ad soyad zorunludur."); return; }
    if (!String(cardEditor.role || "").trim()) { setError("Vasıf seçimi zorunludur."); return; }
    setBusy(true); setError("");
    try {
      const safeCard = confirmBackdatedWage(cardEditor, employees.find((person) => person.id === cardEditor.id));
      if (!safeCard) return;
      await updateDailyEmployee(cardEditor.id, employeePayload(safeCard, companyId));
      const refreshed = await loadEmployees();
      const fresh = refreshed.find((person) => person.id === cardEditor.id);
      if (fresh) setCardEditor({ ...fresh });
      setNotice(`${cardEditor.name} güncellendi.`);
    } catch (e) { setError(e?.message || "Personel güncellenemedi."); }
    finally { setBusy(false); }
  };
  const applyBulkCards = async () => {
    if (busy || !selectedCardPeople.length || !String(bulkValue).trim()) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const wageUpdate = bulkMode !== "role-set";
      if (wageUpdate && !/^\d{4}-\d{2}-\d{2}$/.test(bulkEffectiveDate)) throw new Error("Ücretin geçerli olacağı tarihi seçin.");
      const retroactive = wageUpdate && bulkEffectiveDate < startOfWeek();
      if (!window.confirm(`${selectedCardPeople.length} personel toplu değiştirilecek.${wageUpdate ? ` Ücret geçerlilik tarihi: ${dateText(bulkEffectiveDate)}.` : ""}${retroactive ? " Geçmiş açık hakedişler etkilenebilir." : ""} Devam edilsin mi?`)) return;
      const percent = bulkMode === "percent" ? number(bulkValue) : 0;
      const updatedPeople = selectedCardPeople.map((person) => {
        const next = { ...person, wageEffectiveDate: bulkEffectiveDate, confirmRetroactiveWage: retroactive };
        if (bulkMode === "day-set") next.dayRate = number(bulkValue);
        if (bulkMode === "night-set") next.nightRate = number(bulkValue);
        if (bulkMode === "both-set") { next.dayRate = number(bulkValue); next.nightRate = number(bulkValue); }
        if (bulkMode === "role-set") next.role = String(bulkValue).trim();
        if (bulkMode === "percent") {
          next.dayRate = Math.max(0, Math.round(person.dayRate * (1 + percent / 100) * 100) / 100);
          next.nightRate = Math.max(0, Math.round(person.nightRate * (1 + percent / 100) * 100) / 100);
        }
        return next;
      });
      let completed=0;
      const failures=[];
      for (let index = 0; index < updatedPeople.length; index += 8) {
        const chunk = updatedPeople.slice(index, index + 8);
        const outcomes = await Promise.allSettled(chunk.map((person) => updateDailyEmployee(person.id, employeePayload(person, companyId))));
        outcomes.forEach((result, i) => {
          if (result.status === "fulfilled") completed += 1;
          else failures.push(chunk[i].name || chunk[i].personnelNo || "Personel");
        });
      }
      await loadEmployees();
      setNotice(`${completed} / ${updatedPeople.length} personel güncellendi.`);
      if (failures.length) setError(`${failures.length} personel güncellenemedi: ${failures.slice(0,8).join(", ")}. Başarılı kişiler yeniden kaydedilmedi; listeyi kontrol edip yalnız eksikleri seçin.`);
    } catch (e) { setError(e?.message || "Toplu personel güncellemesi tamamlanamadı."); }
    finally { setBusy(false); }
  };
  const adjustmentForEditor = adjustmentEditor
    ? periodAdjustmentRows.filter((item) => String(item.employeeId) === String(adjustmentEditor.employeeId))
    : [];
  const saveExtraAdjustment = async () => {
    if (!adjustmentEditor || busy) return;
    if (adjustmentEditor.periodStart !== paymentPoolRange.start || adjustmentEditor.periodEnd !== paymentPoolRange.end) {
      setError("Hakediş dönemi değişti. Düzenleme penceresini yeniden açın."); return;
    }
    const amount = Number(adjustmentAmount);
    const reason = adjustmentReason.trim();
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000 || Math.abs(amount * 100 - Math.round(amount * 100)) > 0.00001 || reason.length < 3) {
      setError("Pozitif tutar (iki ondalık) ve en az 3 karakter açıklama girin."); return;
    }
    if (paymentStatusByEmployee.get(String(adjustmentEditor.employeeId))?.status === "PAID") {
      setError("Ödenmiş dönem düzenlenemez. Önce açıklamalı ödeme iptali gerekir."); return;
    }
    setBusy(true); setError("");
    try {
      await addDailyPaymentAdjustment({ mainCompanyId: companyId, employeeId: adjustmentEditor.employeeId,
        startDate: adjustmentEditor.periodStart, endDate: adjustmentEditor.periodEnd,
        kind: adjustmentKind, amount, reason });
      setAdjustmentAmount(""); setAdjustmentReason("");
      await Promise.all([loadPayments(),loadPaymentHistory()]);
      setNotice("Ek ödeme/kesinti D1'e kaydedildi; işlem geçmişinde tutuluyor.");
    } catch(e) { setError(e?.message || "Ek işlem kaydedilemedi."); }
    finally { setBusy(false); }
  };
  const voidExtraAdjustment = async (item) => {
    if (busy || item.status !== "ACTIVE" || item.paymentId) return;
    const reason = window.prompt("İptal gerekçesi (geçmiş kayıt silinmeyecek):");
    if (!reason || reason.trim().length < 3) return;
    if (!window.confirm("Bu ek işlem gerekçeli iptal edilsin mi? Geçmişte görünmeye devam edecek.")) return;
    setBusy(true); setError("");
    try {
      await voidDailyPaymentAdjustment(item.id,{mainCompanyId: companyId, reason: reason.trim()});
      await Promise.all([loadPayments(),loadPaymentHistory()]);
      setNotice("Ek işlem iptal edildi; işlem geçmişi korundu.");
    } catch(e) { setError(e?.message || "İşlem iptal edilemedi."); }
    finally { setBusy(false); }
  };
  // Ödeme ve çıktıda yeniden D1 okuması: diğer PC'nin tarih seçimini
  // henüz periyodik poll görmediyse yanlış haftanın fişi üretilmez.
  const verifyPrintAndPaymentRange = useCallback(async (expected = range) => {
    if (!sharedRangeReady || !sharedRangeConfigured || sharedRangeError || sharedRangeSaving
      || !sameRange(expected, dailyRangeRef.current))
      throw new Error("Ortak firma dönemi doğrulanmadı. Önce tarih aralığını D1'den yükleyin.");
    const current = await getDailyActiveRange({ mainCompanyId: companyId }, { forceFresh: true });
    if (!current?.configured || current.version !== sharedVersionRef.current
      || current.startDate !== expected.start || current.endDate !== expected.end) {
      void refreshSharedRange();
      throw new Error("Dönem başka bilgisayarda değişmiş. Yanlış haftanın fişini veya ödemesini oluşturmamak için işlem durduruldu.");
    }
  }, [companyId, range, refreshSharedRange, sharedRangeConfigured, sharedRangeError, sharedRangeReady, sharedRangeSaving]);
  const printVerifiedWeeklySummary = async () => {
    if (!weeklyFinancialReady) return;
    try {
      await verifyPrintAndPaymentRange(range);
      printWeeklySummary(range, days, weeklyControlRows);
    } catch (error) { setError(error?.message || "Haftalık çıktı aralığı doğrulanmadı."); }
  };
  const payRow = async (row, printAfter = false) => {
    if (busy || number(row.pendingCheckCount) > 0) return;
    if (!window.confirm(`${row.name || row.fullName} için ${money(row.totalAmount)} fiilen ödendi mi? Onaylarsanız D1'de ÖDENDİ olarak kalıcı kayıt oluşturulur.`)) return;
    setBusy(true); setError("");
    try {
      await verifyPrintAndPaymentRange(paymentPoolRange);
      const payment = await createDailyPayment({ mainCompanyId: companyId, employeeId: row.employeeId, startDate: paymentPoolRange.start, endDate: paymentPoolRange.end, paymentDate: localDateKey() });
      setNotice(`${payment?.paymentNo || "Ödeme"} · ${row.name || row.fullName} tamamlandı.`);
      await Promise.all([loadPayments(), loadPaymentHistory(), loadRangeData()]);
      if (printAfter) printPaidPaymentReceipt(payment || { ...row, periodStart: paymentPoolRange.start, periodEnd: paymentPoolRange.end, paidDate: localDateKey(), status: "PAID" });
    } catch (e) { setError(e?.message || "Ödeme tamamlanamadı."); } finally { setBusy(false); }
  };
  const paySelectedRows = async () => {
    const rows = selectedPaymentRows.filter((row) => number(row.pendingCheckCount) === 0);
    if (busy || !rows.length) return;
    const total = rows.reduce((sum, row) => sum + number(row.totalAmount), 0);
    if (!window.confirm(`${rows.length} personel için toplam ${money(total)} tutarın fiilen ödendiğini onaylıyor musunuz? Bu işlem gerçek ödeme kayıtları oluşturacaktır.`)) return;
    setBusy(true); setError("");
    try {
      await verifyPrintAndPaymentRange(paymentPoolRange);
      let completed = 0;
      const failed = [];
      for (const row of rows) {
        try { await createDailyPayment({ mainCompanyId: companyId, employeeId: row.employeeId, startDate: paymentPoolRange.start, endDate: paymentPoolRange.end, paymentDate: localDateKey() }); completed += 1; }
        catch(e) { failed.push(`${row.name}: ${e?.message || "Kayıt yapılamadı"}`); }
      }
      setPaymentSelectedIds(new Set()); setNotice(`${completed} / ${rows.length} personelin ödeme kaydı oluşturuldu.`);
      if (failed.length) setError(`${failed.length} ödeme kaydedilemedi: ${failed.slice(0,4).join(" · ")}. Önce durumu yenileyin; başarılı ödemeleri tekrar yapmayın.`);
      await Promise.all([loadPayments(), loadPaymentHistory(), loadRangeData()]);
    } catch (e) { setError(e?.message || "Seçili ödemeler tamamlanamadı."); } finally { setBusy(false); }
  };
  const cancelPaymentRow = async (row) => {
    if (busy || String(row.status).toUpperCase() !== "PAID") return;
    const reason = window.prompt(`${row.paymentNo || "Ödeme"} iptal nedeni:`);
    if (!reason?.trim()) return;
    if (!window.confirm(`${row.paymentNo || "Ödeme"} iptal edilsin mi? Ödeme geçmişi silinmeyecek; hakediş tekrar ödeme havuzuna açılacak.`)) return;
    setBusy(true); setError("");
    try { await cancelDailyPayment(row.id || row.paymentId, { mainCompanyId: companyId, reason: reason.trim() }); setNotice(`${row.paymentNo} iptal edildi; hakediş yeniden havuza açıldı.`); await Promise.all([loadPaymentHistory(), loadPayments(), loadRangeData()]); }
    catch (e) { setError(e?.message || "Ödeme iptal edilemedi."); } finally { setBusy(false); }
  };
  // Hakediş çıktısı salt okunurdur: ödeme yalnız kullanıcı 'Tamamla' dediğinde kaydedilir.
  const printPeriodRows = useCallback(async (rowsToPrint = []) => {
    if (busy || !Array.isArray(rowsToPrint) || !rowsToPrint.length) return;
    if (paymentReadScope !== dailyRangeScope(companyId, paymentPoolRange.start, paymentPoolRange.end)
      || paymentLoadError || rowsToPrint.some((row) =>
        !row.financialVerified || row.periodStart !== paymentPoolRange.start || row.periodEnd !== paymentPoolRange.end)) {
      setError("Fişin tarih aralığı veya hakedişi D1 ile doğrulanmadı. Yenilemeden çıktı alınamaz.");
      return;
    }
    try {
      await verifyPrintAndPaymentRange(paymentPoolRange);
      printDailyPaymentSlips(paymentPoolRange, rowsToPrint);
    } catch (error) { setError(error?.message || "Ödeme fişi dönemi doğrulanamadı."); }
  }, [busy, companyId, paymentLoadError, paymentPoolRange, paymentReadScope, verifyPrintAndPaymentRange]);
  const printPaymentPeriodSlips = useCallback(({ selectedOnly = false } = {}) => {
    const slips = selectedOnly ? paymentPeriodRows.filter((row) => paymentSelectedIds.has(String(row.employeeId))) : paymentPeriodRows;
    printPeriodRows(slips);
  }, [paymentPeriodRows, paymentSelectedIds, printPeriodRows]);

  const activePaymentRange = paymentTab === "history" ? paymentHistoryRange : paymentPoolRange;
  const paymentPreset = (mode) => setSafePaymentRange(paymentTab === "history" ? "history" : "pool", paymentPresetRange(mode));
  const paymentPresetActive = (mode) => sameRange(activePaymentRange, paymentPresetRange(mode));
  const shiftPaymentRange = (weeks) => setSafePaymentRange(paymentTab === "history" ? "history" : "pool", { start: addDays(activePaymentRange.start, weeks * 7), end: addDays(activePaymentRange.end, weeks * 7) });
  const paymentRangeControls = <div className="gop-range-controls payment-range-controls"><button type="button" onClick={() => shiftPaymentRange(-1)}>‹ Önceki hafta</button><label>Başlangıç<input type="date" value={activePaymentRange.start} onChange={(e) => setSafePaymentRange(paymentTab === "history" ? "history" : "pool", { ...activePaymentRange, start: e.target.value })}/></label><label>Bitiş<input type="date" value={activePaymentRange.end} onChange={(e) => setSafePaymentRange(paymentTab === "history" ? "history" : "pool", { ...activePaymentRange, end: e.target.value })}/></label><button type="button" onClick={() => shiftPaymentRange(1)}>Sonraki hafta ›</button></div>;

  const exportExcel = async () => {
    if (!weeklyFinancialReady) {
      setError(weeklyLoadError || "Haftalık net hakediş sunucudan doğrulanmadı; Excel oluşturulmadı.");
      return;
    }
    try {
      await verifyPrintAndPaymentRange(range);
    } catch (error) { setError(error?.message || "Excel dönemi doğrulanamadı."); return; }
    setBusy(true);
    try {
      // Bulut API'sinde GET /gunluk-operasyon/excel yok; hazır personel matrisinden yerel Excel üret.
      const excelRows = weeklyControlRows.map((person, index) => {
        const row = { "No": index + 1, "Personel": person.name || person.fullName || "", "Personel No": person.personnelNo || "", "Vasıf": person.qualification || person.role || "" };
        days.forEach((date) => {
          const day = person.days?.[date] || {};
          row[`${dateText(date)} Gündüz`] = day.day ? 1 : "";
          row[`${dateText(date)} Gece`] = day.night ? 1 : "";
        });
        row["Gündüz Birim Ücret"] = wageRangeLabel(person, "day", days);
        row["Gece Birim Ücret"] = wageRangeLabel(person, "night", days);
        row["Gündüz Toplam"] = number(person.dayCount);
        row["Gece Toplam"] = number(person.nightCount);
        row["Toplam Gün"] = number(person.dayCount) + number(person.nightCount);
        row["Çalışma Tutarı"] = number(person.baseAmount);
        row["Ek Ödeme (+)"] = number(person.additions);
        row["Kesinti (-)"] = number(person.deductions);
        row["Net Toplam Tutar"] = number(person.totalAmount ?? person.total);
        row["Toplam Tutar"] = row["Net Toplam Tutar"];
        return row;
      });
      if (!excelRows.length) throw new Error("Seçilen tarihlerde aktarılacak personel kaydı yok.");
      const total = { "No": "", "Personel": "GENEL TOPLAM", "Personel No": "", "Vasıf": "" };
      days.forEach((date) => {
        total[`${dateText(date)} Gündüz`] = weeklyControlRows.filter((p) => p.days?.[date]?.day).length;
        total[`${dateText(date)} Gece`] = weeklyControlRows.filter((p) => p.days?.[date]?.night).length;
      });
      total["Gündüz Toplam"] = weeklyControlRows.reduce((sum, p) => sum + number(p.dayCount), 0);
      total["Gece Toplam"] = weeklyControlRows.reduce((sum, p) => sum + number(p.nightCount), 0);
      total["Toplam Gün"] = total["Gündüz Toplam"] + total["Gece Toplam"];
      total["Çalışma Tutarı"] = weeklyTotals.base;
      total["Ek Ödeme (+)"] = weeklyTotals.additions;
      total["Kesinti (-)"] = weeklyTotals.deductions;
      total["Net Toplam Tutar"] = weeklyTotals.total;
      total["Toplam Tutar"] = weeklyTotals.total;
      exportRowsToExcelFile(`KYERP_Gunluk_${range.start}_${range.end}.xls`, "Günlük Personel Özeti", [...excelRows, total]);
    } catch (e) { setError(e?.message || "Excel indirilemedi."); } finally { setBusy(false); }
  };
  const importExcel = () => {
    const input = document.createElement("input"); input.type = "file"; input.accept = ".xlsx,.xls";
    input.onchange = async (event) => { const file = event.target.files?.[0]; if (!file) return; setBusy(true); try { const preview = await previewDailyExcel(file, { mainCompanyId: companyId, startDate: range.start, endDate: range.end }); setExcelPreview(preview); setNotice(preview?.message || "Excel önizlemesi hazır. Yalnız onaylarsanız kayıt yapılacak."); } catch (e) { setError(e?.message || "Excel okunamadı."); } finally { setBusy(false); } };
    input.click();
  };
  const applyExcel = async () => { if (!excelPreview?.rows?.length || busy) return; setBusy(true); try { const result = await applyDailyExcel({ mainCompanyId: companyId, startDate: excelPreview.startDate || range.start, endDate: excelPreview.endDate || range.end, rows: excelPreview.rows || [] }); setExcelPreview(null); setNotice(`${result?.count || 0} Excel satırı uygulandı.`); await Promise.all([loadEmployees(), loadRangeData(), loadFocused()]); } catch (e) { setError(e?.message || "Excel uygulanamadı."); } finally { setBusy(false); } };

  useEffect(() => {
    liveVersionRef.current = "";
  }, [companyId]);

  useEffect(() => {
    if (!companyId) return undefined;
    let cancelled = false;

    const refreshQuick = async () => {
      if (!quick) return;
      const snapshot = quick;
      const rows = await getDailyFocusedRecords(
        { mainCompanyId: companyId, date: snapshot.date, shift: snapshot.shift },
        { forceFresh: true },
      );
      const ids = focusedIds(rows);
      const checked = focusedCheckedIds(rows);
      if (cancelled) return;
      setQuick((current) => {
        if (!current || current.date !== snapshot.date || current.shift !== snapshot.shift) return current;
        return { ...current, ids, baseline: new Set(ids), checked, checkedBaseline: new Set(checked), baselineRecords: Object.fromEntries((Array.isArray(rows) ? rows : []).map((row) => [rowEmployeeId(row), { updatedAt: row.updatedAt || "", checkedUpdatedAt: row.checkedUpdatedAt || "", noteUpdatedAt: row.noteUpdatedAt || "" }])) };
      });
    };

    const refreshVisibleView = async () => {
      if (view === "daily-entry") {
        await Promise.all([loadEmployees(), loadRangeData(), loadFocused(), refreshQuick(), loadInlineAudit()]);
      } else if (view === "daily-cards") {
        await loadEmployees();
      } else if (view === "daily-weekly") {
        await Promise.all([loadEmployees(), loadRangeData(), loadWeekly()]);
      } else if (view === "daily-payments") {
        await Promise.all([loadEmployees(), loadRangeData(), loadPayments(), loadPaymentHistory()]);
      } else if (view === "daily-dashboard") {
        await Promise.all([loadEmployees(), loadRangeData(), loadWeekly(), loadPayments()]);
      }
    };

    const poll = async () => {
      if (cancelled || livePollBusyRef.current) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      livePollBusyRef.current = true;
      try {
        const state = await getDailySyncState({ mainCompanyId: companyId }, { forceFresh: true, timeoutMs: 5000 });
        const version = String(state?.version || "");
        if (!version) { setSyncError("Sunucu senkron sürümü okunamadı."); return; }
        setSyncError("");
        if (!liveVersionRef.current) { liveVersionRef.current = version; return; }
        if (version === liveVersionRef.current) return;

        const serverSelected = focusedIds(records);
        const serverChecked = focusedCheckedIds(records);
        const noteDirty = view === "daily-entry" && activeRosterPeople.some((person) => String(notes[person.id] || "") !== String(recordByEmployee.get(person.id)?.note || ""));
        const mainDirty = view === "daily-entry" && (!rosterSaved || !sameSet(selectedIds, serverSelected) || !sameSet(checkedIds, serverChecked) || noteDirty);
        const quickHasDirty = quick ? !sameSet(quick.ids, quick.baseline) || !sameSet(quick.checked, quick.checkedBaseline || new Set()) : false;
        if (busy || mainDirty || quickHasDirty) {
          if (!cancelled) setNotice((current) => current || "Başka bilgisayarda yeni kayıt var. Yerel değişiklik kaydedilince otomatik eşitlenecek.");
          return;
        }

        await refreshVisibleView();
        if (!cancelled) {
          liveVersionRef.current = version;
          setNotice("Canlı senkron: sunucudaki yeni değişiklikler alındı.");
        }
      } catch {
        setSyncError("Diğer bilgisayarla senkron bağlantısı geçici olarak doğrulanamıyor. Kaydetmeden önce Yenile ile kontrol edin.");
      } finally {
        livePollBusyRef.current = false;
      }
    };

    const timer = window.setInterval(() => { void poll(); }, LIVE_SYNC_INTERVAL_MS);
    const onFocus = () => { void poll(); };
    const onVisibility = () => { if (document.visibilityState === "visible") void poll(); };
    const localChannel = typeof window.BroadcastChannel === "function" ? new window.BroadcastChannel(DAILY_SYNC_CHANNEL) : null;
    const onLocalMutation = () => { void poll(); };
    localChannel?.addEventListener?.("message", onLocalMutation);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    void poll();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      localChannel?.removeEventListener?.("message", onLocalMutation);
      localChannel?.close?.();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [activeRosterPeople, busy, checkedIds, companyId, loadEmployees, loadFocused, loadInlineAudit, loadPaymentHistory, loadPayments, loadRangeData, loadWeekly, notes, quick, recordByEmployee, records, rosterSaved, selectedIds, view]);

  if (!companyId) return <div className="content-card module-error-card"><h3>Günlük Operasyon için firma seçin</h3><p>Günlük personel ve ödeme kayıtları firma bazında tutulur.</p></div>;

  const shiftRange = (weeks) => setSafeRange({ start: addDays(range.start, weeks * 7), end: addDays(range.end, weeks * 7) });
  const rangeControls = <div className="gop-range-controls"><button type="button" onClick={() => shiftRange(-1)}>‹ Önceki hafta</button><label>Başlangıç<input type="date" value={range.start} onChange={(e) => setSafeRange({ ...range, start: e.target.value })} /></label><label>Bitiş<input type="date" value={range.end} onChange={(e) => setSafeRange({ ...range, end: e.target.value })} /></label><button type="button" onClick={() => shiftRange(1)}>Sonraki hafta ›</button></div>;
  const dashboardPreset = (mode) => {
    const today = localDateKey();
    const [year, month] = today.split("-").map(Number);
    const monthStart = `${year}-${pad(month)}-01`;
    const monthEnd = localDateKey(new Date(year, month, 0, 12));
    if (mode === "today" || mode === "live") return setSafeRange({ start: today, end: today });
    if (mode === "week") { const start = startOfWeek(today); return setSafeRange({ start, end: addDays(start, 6) }); }
    if (mode === "last") { const start = addDays(startOfWeek(today), -7); return setSafeRange({ start, end: addDays(start, 6) }); }
    if (mode === "month") return setSafeRange({ start: monthStart, end: monthEnd });
    if (mode === "lastMonth") {
      const previous = new Date(year, month - 2, 1, 12);
      return setSafeRange({ start: localDateKey(previous), end: localDateKey(new Date(previous.getFullYear(), previous.getMonth() + 1, 0, 12)) });
    }
  };
  const controlNeedle = normalizeText(controlQuery);
  const controlPerson = controlNeedle ? employees.find((person) => normalizeText(person.personnelNo) === controlNeedle || normalizeText(person.name) === controlNeedle) || employees.find((person) => `${normalizeText(person.personnelNo)} ${normalizeText(person.name)}`.includes(controlNeedle)) : null;
  const logRangeReady = logLoadedScope === dailyRangeScope(companyId, logRange.start, logRange.end);
  const personControlRows = controlPerson && logRangeReady ? logAttendance.filter((row) => rowEmployeeId(row) === controlPerson.id && dailyWorkDateInRange(row, logRange.start, logRange.end)).sort((a, b) => rowDate(a).localeCompare(rowDate(b))) : [];
  const controlTotals = personControlRows.reduce((sum, row) => ({ day: sum.day + (rowDay(row) ? 1 : 0), night: sum.night + (rowNight(row) ? 1 : 0), paid: sum.paid + (rowPaid(row) ? (rowDay(row) ? 1 : 0) + (rowNight(row) ? 1 : 0) : 0), total: sum.total + (rowDay(row) ? number(row.dayWage ?? controlPerson?.dayRate) : 0) + (rowNight(row) ? number(row.nightWage ?? controlPerson?.nightRate) : 0) }), { day: 0, night: 0, paid: 0, total: 0 });
  const revisionEvents = logRevisions.map((row) => ({ ...row, action: row.action || row.changeType || "REVISION", createdAt: row.createdAt || row.timestamp }));
  const rawLogRows = !logRangeReady ? [] : logRows.length || revisionEvents.length ? [...logRows, ...revisionEvents] : logAttendance.flatMap((row) => {
    const events = [];
    if (rowDay(row)) events.push({ ...row, action: "KAYIT", shift: "day", createdAt: row.updatedAt || row.createdAt });
    if (rowNight(row)) events.push({ ...row, action: "KAYIT", shift: "night", createdAt: row.updatedAt || row.createdAt });
    return events;
  });
  const visibleLogRows = rawLogRows.filter((row) => {
    if (!dailyWorkDateInRange(row, logRange.start, logRange.end)) return false;
    const person = employeeMap.get(rowEmployeeId(row));
    const personText = `${row.personName || row.employeeName || row.name || person?.name || ""} ${row.personnelNo || row.code || person?.personnelNo || ""}`.toLocaleLowerCase("tr-TR");
    const actionText = actionLabel(row).toLocaleLowerCase("tr-TR");
    const shiftName = String(row.shift || row.vardiya || "").toLowerCase();
    return (!logQuery || personText.includes(logQuery.toLocaleLowerCase("tr-TR"))) && (!logAction || actionText.includes(logAction.toLocaleLowerCase("tr-TR"))) && (logShift === "all" || shiftName.includes(logShift));
  }).sort((a, b) => String(b.createdAt || b.timestamp || rowDate(b)).localeCompare(String(a.createdAt || a.timestamp || rowDate(a))));
  const logAttendanceInScope = logRangeReady ? logAttendance.filter((row) => dailyWorkDateInRange(row, logRange.start, logRange.end)) : [];
  const logPeople = new Set(logAttendanceInScope.map(rowEmployeeId).filter(Boolean)).size;
  const logTotals = logAttendanceInScope.reduce((sum, row) => ({ day: sum.day + (rowDay(row) ? 1 : 0), night: sum.night + (rowNight(row) ? 1 : 0), total: sum.total + (rowDay(row) ? number(row.dayWage ?? employeeMap.get(rowEmployeeId(row))?.dayRate) : 0) + (rowNight(row) ? number(row.nightWage ?? employeeMap.get(rowEmployeeId(row))?.nightRate) : 0) }), { day: 0, night: 0, total: 0 });
  const recentDailyAudit = inlineAuditRows.filter((row) => dailyWorkDateInRange(row, range.start, range.end)).slice(0, 16);
  const quickDirty = quick ? !sameSet(quick.ids, quick.baseline) || !sameSet(quick.checked, quick.checkedBaseline || new Set()) : false;
  const closeQuickDialog = () => {
    if (quickDirty && !window.confirm("Kaydedilmemiş hızlı giriş değişiklikleri var. Kaydetmeden kapatılsın mı?")) return;
    setQuickDayPickerOpen(false);
    setQuick(null);
  };
  const checkedSelectedCount = [...checkedIds].filter((id) => selectedIds.has(id)).length;
  const quickPeople = quick ? activeRosterPeople.filter((person) => !quick.query || `${person.name} ${person.personnelNo} ${person.role}`.toLocaleLowerCase("tr-TR").includes(quick.query.toLocaleLowerCase("tr-TR"))) : [];
  const quickGroups = quick ? (() => { const groups = new Map(); quickPeople.forEach((person) => { const key = person.role || "Vasıfsız"; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(person); }); return [...groups.entries()].sort(roleSort); })() : [];
  const quickChecked = quick ? [...quick.checked].filter((id) => quick.ids.has(id)).length : 0;
  const quickPending = quick ? Math.max(quick.ids.size - quickChecked, 0) : 0;
  const quickActiveSummary = quick ? (daySummaryByDate.get(quick.date) || { dayCount: 0, nightCount: 0, people: 0, total: 0 }) : { dayCount: 0, nightCount: 0, people: 0, total: 0 };
  const currentWeekday = new Intl.DateTimeFormat("tr-TR", { weekday: "long" }).format(new Date(`${selectedDate}T12:00:00`));

  return (
    <section className="gop-workspace notranslate" translate="no">
      {view !== "daily-entry" ? <header className="gop-header"><div><span>GÜNLÜK OPERASYON</span><h1>{view === "daily-dashboard" ? "Yönetim Özeti" : view === "daily-cards" ? "Personel & Ücret Kartları" : view === "daily-weekly" ? "Dönem Kontrolü" : "Hakediş & Ödeme"}</h1><p>{view === "daily-dashboard" ? "Personel, vardiya, kontrol ve hakediş durumunu canlı olarak izleyin." : view === "daily-cards" ? "Personel kartlarını, vasıfları ve günlük ücretleri tek merkezden yönetin." : view === "daily-weekly" ? "Seçili dönemi gün gün doğrulayın, kontrol edin ve raporlayın." : "Hakediş, ödeme, fiş ve kalıcı ödeme geçmişini yönetin."}</p></div><button className="gop-refresh" type="button" disabled={loading || busy} onClick={() => view === "daily-dashboard" ? Promise.all([loadEmployees(), loadRangeData(), loadWeekly(), loadPayments()]) : view === "daily-weekly" ? loadWeekly() : view === "daily-payments" ? Promise.all([loadPayments(), loadPaymentHistory()]) : loadEmployees()}><RefreshCw size={16}/> Yenile</button></header> : null}
      {notice ? <div className="gop-notice" role="status">{notice}</div> : null}{error ? <div className="gop-error" role="alert">{error}</div> : null}{syncError ? <div className="gop-sync-warning" role="status"><RefreshCw size={14}/> {syncError}</div> : null}
      {!periodLockVerified && ["daily-dashboard","daily-entry","daily-weekly"].includes(view) ? <div className="gop-lock-uncertain" role="status"><LockKeyhole size={15}/> {periodLockError || "Dönem kilidi doğrulanıyor. Kontrol tamamlanana kadar değişiklik yapılamaz."}</div> : null}
      {rangeLoadError && ["daily-dashboard","daily-entry","daily-weekly"].includes(view) ? <div className="gop-error" role="alert">{rangeLoadError} Kayıtlar korunuyor; veri kaydedilmeden önce doğrulama gerekli.</div> : null}
      {!sharedRangeReady || sharedRangeError ? <div className="gop-lock-uncertain" role="status">Ortak dönem doğrulanıyor: ${sharedRangeError || "sunucu yanıtı bekleniyor"}. Doğrulanana kadar kaydetme ve çıktı kapalıdır.</div> : null}
      {sharedRangeReady && !sharedRangeConfigured && view === "daily-entry" ? <div className="gop-lock-uncertain" role="status">Firmanın ortak dönemi henüz sabitlenmedi. Başlangıç ve bitişi kontrol edip “Bu Dönemi Sabitle” tuşuna basın; diğer cihazlar aynı aralığı açacak.</div> : null}
      {periodLockVerified && !periodLocked && rangeLockInfo && view === "daily-entry" ? <div className="gop-lock-uncertain" role="status"><LockKeyhole size={15}/> Tarih aralığının başka gününde kapalı dönem var. Seçili açık günün kayıtları düzenlenebilir; dönem personel listesi değiştirilemez.</div> : null}

      {view === "daily-entry" ? <div className={`kyop-daily ${shift}`}>
        <div className="kyop-titlebar"><div><span>KY ERP / GÜNLÜK OPERASYON / GÜVENLİ GİRİŞ</span><h1>Günlük Personel Girişi</h1><p>Detaylı kontrolde tek gün aktiftir; hızlı giriş de tek gün ve tek vardiya üzerinden çalışır.</p></div><div className="kyop-mode"><button className={shift === "day" ? "active day" : ""} type="button" onClick={() => setShift("day")}><Sun size={17}/> GÜNDÜZ GİRİŞİ</button><button className={shift === "night" ? "active night" : ""} type="button" onClick={() => setShift("night")}><Moon size={17}/> GECE GİRİŞİ</button></div></div>
        <div className="kyop-actions">
          <div className="kyop-action-group kyop-date-actions" aria-label="Tarih ve hafta seçimi">
          <div className="kyop-manual-range" aria-label="Tarih aralığını elle seç">
            <label><span>Başlangıç</span><input type="date" value={rangeDraft.start} onChange={(e) => { const value = e.target.value; if (value) setRangeDraft(current => ({...current,start:value})); }} /></label>
            <i>→</i>
            <label><span>Bitiş</span><input type="date" value={rangeDraft.end} onChange={(e) => { const value = e.target.value; if (value) setRangeDraft(current => ({...current,end:value})); }} /></label>
          </div><button type="button" disabled={!sharedRangeReady || sharedRangeSaving || rangeDraft.end < rangeDraft.start ||
            (sharedRangeConfigured && sameRange(rangeDraft, range))}
            onClick={() => void setSafeRange(rangeDraft)}
            title="Başlangıç ve bitiş tarihlerini tek seferde D1'e kaydeder">
            {sharedRangeSaving ? "Kaydediliyor…" : sharedRangeConfigured ? "Dönemi Uygula" : "Bu Dönemi Sabitle"}
          </button><button type="button" onClick={() => shiftRange(-1)}>‹ Önceki Hafta</button><button type="button" onClick={() => shiftRange(1)}>Sonraki Hafta ›</button>
          <button type="button" disabled={!sharedRangeReady || sharedRangeSaving} onClick={() => void thisWeek()}><CalendarDays size={15}/> Bu Hafta</button>
          </div>
          <div className="kyop-action-group kyop-entry-actions" aria-label="Personel kayıt işlemleri">
          <button type="button" className="primary" onClick={() => void openQuick()}><Zap size={15}/> Hızlı Personel Girişi</button><button type="button" onClick={() => { setCardAddToRoster(true); setCardDialog({ ...EMPTY_PERSON }); }}><UserPlus size={15}/> Yeni Personel Ekle</button><button type="button" disabled={busy || dailyWriteBlocked} onClick={selectAll}><CheckCircle2 size={15}/> Tümünü Seç</button><button type="button" disabled={busy || dailyWriteBlocked} onClick={clearAll}>Seçimi Kaldır</button><button type="button" onClick={loadFocused}><RefreshCw size={15}/> Kayıtlı Seçimi Yükle</button><button type="button" className="primary" disabled={busy || dailyWriteBlocked} onClick={saveFocused}><Save size={15}/> Günlük Kaydet</button>
          </div>
          <details className="kyop-extra-tools"><summary><FileSpreadsheet size={15}/> Çıktı ve Excel</summary><div className="kyop-extra-tool-list"><button type="button" disabled={!weeklyFinancialReady} onClick={() => void printVerifiedWeeklySummary()}><Printer size={15}/> Haftalık Liste Yazdır</button><button type="button" disabled={!weeklyFinancialReady} onClick={exportExcel}><FileSpreadsheet size={15}/> Excel Aktar</button><button type="button" onClick={importExcel}><FileSpreadsheet size={15}/> Excel Yükle</button></div></details>
        </div>
        <div className={`kyop-banner ${shift === "night" ? "night" : ""}`}><strong>Güvenli giriş modu:</strong><span>Yalnız {longDateText(selectedDate)} — {shift === "day" ? "Gündüz" : "Gece"} aktif. Hızlı girişte de aynı anda yalnız bir gün düzenlenir.</span>{periodLockVerified && periodLocked ? <b><LockKeyhole size={14}/> DÖNEM KAPALI</b> : null}{!periodLockVerified ? <b><LockKeyhole size={14}/> KİLİT DOĞRULANAMADI</b> : null}</div>
        <div className="kyop-days" aria-label="Tarih aralığı">{daySummaries.map((item) => <button type="button" key={item.date} className={item.date === selectedDate ? "active" : ""} title={`${longDateText(item.date)} · Gündüz ${item.dayCount} · Gece ${item.nightCount} · ${item.people} kişi · çift tıkla hızlı giriş`} onClick={() => setSelectedDate(item.date)} onDoubleClick={() => void openQuick(item.date, shift)}><small>{new Intl.DateTimeFormat("tr-TR", { weekday: "long" }).format(new Date(`${item.date}T12:00:00`))}</small><strong>{dateText(item.date, true)}</strong><em className="kyop-day-counts"><span className="day">G {item.dayCount}</span><span className="night">N {item.nightCount}</span><span className="people">{item.people} kişi</span></em>{item.date === selectedDate ? <i>AKTİF</i> : null}</button>)}</div>
        <div className="kyop-grid">
          <aside className="kyop-panel kyop-pool"><div className="kyop-panel-head"><Users size={16}/> Dönem Personel Listesi <b>{rosterIds.size} / {employees.filter((person) => person.active !== false).length}</b></div><div className="kyop-pool-top"><label className="kyop-search"><Search size={14}/><input value={poolAddQuery} onChange={(e) => setPoolAddQuery(e.target.value)} placeholder="Personel ara"/></label><button type="button" onClick={() => { setCardAddToRoster(true); setCardDialog({ ...EMPTY_PERSON }); }}><Plus size={14}/> Personel</button></div><div className="kyop-pool-list">{poolPeople.length ? poolPeople.map((person) => { const inRoster = rosterIds.has(person.id); return <label key={person.id} className={inRoster ? "included" : ""}><input type="checkbox" checked={inRoster} disabled={busy || dailyWriteBlocked} title={inRoster ? "Havuzdan çıkarmak için orta tablodaki çöp butonunu kullanın." : "Tarih aralığı havuzuna ekle"} onChange={() => { if (!inRoster) void addPersonToRoster(person); }}/><span><strong>{person.personnelNo ? `${person.personnelNo} · ` : ""}{person.name}</strong><small>{person.role || "Vasıfsız"}</small><em>{addingPersonId === person.id ? "Havuza kaydediliyor…" : inRoster ? "Havuzda · Kayıtlı" : "Havuza ekle"}</em><em>G: {money(personWageAtDate(person, selectedDate).day)} · N: {money(personWageAtDate(person, selectedDate).night)}</em></span></label>; }) : <Empty>Personel bulunamadı.</Empty>}</div><button type="button" className="primary full" disabled={busy || rosterSaved || rosterWriteBlocked} onClick={saveRoster}><Save size={15}/> {rosterSaved ? (rosterIds.size ? `Dönem Listesi Kayıtlı (${rosterIds.size})` : "Bu Dönem Havuzu Boş") : `Dönem Listesini Kaydet (${rosterIds.size})`}</button></aside>

          <main className="kyop-panel kyop-entry"><div className="kyop-entry-head"><div><span>SEÇİLİ GÜNÜN PERSONEL GİRİŞİ</span><h2>{dateText(selectedDate)} · {shift === "day" ? "Gündüz" : "Gece"}</h2><p>Bu tablo yalnız {currentWeekday} günü için gösterilir. Üstte gün seçince liste ve toplamlar aynı güne yenilenir.</p></div><div className="kyop-head-actions"><button type="button" onClick={loadLog}>Log</button><button type="button" className={periodLockVerified && periodLocked ? "locked" : ""} disabled={busy || !periodLockVerified} onClick={togglePeriodLock}>{periodLockVerified && periodLocked ? "Dönemi Aç" : "Dönemi Kapat"}</button><b>{dateText(selectedDate, true)} · {shift === "day" ? "G" : "N"}</b></div></div>
            <div className="kyop-table-wrap"><table><thead><tr><th>Personel / Giriş / Durum</th><th>Vasıf</th><th>Aktif Gün</th><th>Gündüz Ücret</th><th>Gece Ücret</th><th>Not</th><th>İşlem</th></tr></thead><tbody>{groupedEntryPeople.length ? groupedEntryPeople.flatMap(([role, people]) => [<tr className="group" key={`g-${role}`}><td colSpan="7">{role} <b>{people.length} personel</b></td></tr>, ...people.map((person) => { const selected = selectedIds.has(person.id); const reviewed = checkedIds.has(person.id); const historicalWage = personWageAtDate(person, selectedDate); const blocked = shift === "night" && historicalWage.night <= 0; return <tr key={person.id} className={`${selected ? "selected" : ""} ${reviewed ? "checked" : ""}`}><td><div className="kyop-person-cell"><div><strong>{person.name}</strong><small>{person.personnelNo || "Kod yok"}</small><em>{!rosterIds.has(person.id) ? (reviewed ? "Dönem listesi dışı kayıt · ✓ Kontrol Edildi" : "Dönem listesi dışı kayıt · Bu Gün Seçildi") : reviewed ? "✓ Kontrol Edildi" : selected ? "Bu Gün Seçildi" : "Bu Gün Yok"}</em></div><span className={`kyop-row-shift ${shift}`}>{shift === "day" ? "GÜNDÜZ" : "GECE"}</span></div></td><td>{person.role || "-"}</td><td>{dateText(selectedDate, true)}</td><td>{money(historicalWage.day)}</td><td>{historicalWage.night > 0 ? money(historicalWage.night) : "-"}</td><td><input value={notes[person.id] || ""} disabled={dailyWriteBlocked || busy} onChange={(e) => setNotes((current) => ({ ...current, [person.id]: e.target.value }))} placeholder="Not"/></td><td><div className="kyop-row-actions"><button type="button" title={selected ? "Gün seçimini kaldır" : "Seçili güne/vardiyaya kaydet"} disabled={blocked || dailyWriteBlocked || busy} className={selected ? "selected" : ""} onClick={() => setPersonSelectedForShift(person, !selected)}><CheckCircle2 size={14}/> {selected ? "Seçildi" : "Seç"}</button><button type="button" title={reviewed ? "Kontrol onayını kaldır" : "Kontrol edildi"} disabled={!selected || blocked || dailyWriteBlocked || busy} className={reviewed ? "selected verified" : "verified"} onClick={() => setPersonReviewed(person, !reviewed)}>✓ {reviewed ? "Onaylandı" : "Kontrol"}</button><button type="button" title="Personel kartını düzenle" onClick={() => setCardDialog({ ...person })}><Pencil size={14}/></button><button type="button" title={rosterIds.has(person.id) ? "Personeli tarih aralığı havuzundan çıkar" : "Dönem listesi dışı kayıt"} disabled={!rosterIds.has(person.id) || rosterWriteBlocked || busy} onClick={() => removePersonFromRoster(person)}><Trash2 size={14}/></button></div></td></tr>; })]) : <tr><td colSpan="7"><div className="kyop-empty-selection"><Users size={28}/><strong>Bu gün için personel seçilmedi</strong><span>Soldaki listeden personel ekleyin veya hızlı giriş ile tek gün ve vardiya seçimi yapın.</span><button type="button" onClick={() => void openQuick(selectedDate, shift)}><Zap size={15}/> Hızlı Giriş Aç</button></div></td></tr>}</tbody></table></div>
          </main>

          <aside className="kyop-panel kyop-control"><div className="kyop-panel-head"><ClipboardList size={16}/> Günlük Kontrol</div><div className="kyop-control-body"><div className="kyop-active-day"><span>Aktif Gün</span><strong>{dateText(selectedDate)}</strong><small>{shift === "day" ? "Gündüz" : "Gece"}</small></div><div className="kyop-control-highlight"><span>Bu Gün Seçili / Seçilmedi</span><strong>{selectedIds.size} / {Math.max(visibleEntryPeople.length - selectedIds.size, 0)}</strong><small>{visibleEntryPeople.length} havuz/gün personeli</small></div><div className="kyop-control-highlight cyan"><span>Kontrol Edilen / Toplam</span><strong>{checkedSelectedCount} / {selectedIds.size}</strong><small>{Math.max(selectedIds.size - checkedSelectedCount, 0)} kayıt kontrol bekliyor</small></div><div className="kyop-control-highlight blue"><span>Günlük Toplam</span><strong>{money(selectedDaySummary.total)}</strong><small>G {money(employees.reduce((sum, p) => sum + (selectedIds.has(p.id) ? personWageAtDate(p, selectedDate).day : 0), 0))} · N {money(employees.reduce((sum, p) => sum + (selectedIds.has(p.id) ? personWageAtDate(p, selectedDate).night : 0), 0))}</small></div><div className="kyop-control-highlight violet"><span>Tarih Aralığı Toplamı</span><strong>{money(rangeTotals.total)}</strong><small>{dateText(range.start)} - {dateText(range.end)} · G {rangeTotals.day} · N {rangeTotals.night}</small></div><div className="kyop-role-counts"><div><span>Gündüz çalışan</span><b>{selectedDaySummary.dayCount}</b></div><div><span>Gece çalışan</span><b>{selectedDaySummary.nightCount}</b></div>{selectedRoleCounts.map((row) => <div key={row.role}><span>{row.role}</span><b>{row.count}</b></div>)}</div><div className={`kyop-control-alert ${selectedIds.size ? "ok" : "warn"}`}>{selectedIds.size ? `${shift === "day" ? "Gündüz" : "Gece"} seçili · ${selectedIds.size} personel seçildi.` : `${shift === "day" ? "Gündüz" : "Gece"} seçili · henüz personel seçilmedi.`}</div><button type="button" className="primary full" disabled={busy || dailyWriteBlocked} onClick={saveFocused}><Save size={15}/> Günü Kaydet</button></div></aside>
        </div>
      </div> : null}

      {view === "daily-dashboard" ? <div className="gop-dashboard">
        <div className="gop-dashboard-filter"><div className="gop-preset-buttons"><button type="button" onClick={() => dashboardPreset("live")}>● Canlı</button><button type="button" onClick={() => dashboardPreset("today")}>Bugün</button><button type="button" onClick={() => dashboardPreset("week")}>Bu Hafta</button><button type="button" onClick={() => dashboardPreset("last")}>Geçen Hafta</button><button type="button" onClick={() => dashboardPreset("month")}>Bu Ay</button><button type="button" onClick={() => dashboardPreset("lastMonth")}>Geçen Ay</button></div>{rangeControls}</div>
        <section className="gop-owner-strip" aria-label="Yönetici hızlı özeti">
          <div className="owner-total"><span>YÖNETİCİ ÖZETİ</span><small>{dateText(range.start)} — {dateText(range.end)}</small><strong>{weeklyFinancialReady ? money(weeklyTotals.total) : "Doğrulanıyor"}</strong><em>Net hakediş · D1</em></div>
          <div><span>ÖDENDİ</span><strong>{dashboardPaidAmount === null ? "Doğrulanamadı" : money(dashboardPaidAmount)}</strong><small>{periodStatusError ? "Ödeme kaydı kontrol bekliyor" : `${periodPaymentStatus.paid} personel`}</small></div>
          <div><span>BEKLEYEN</span><strong>{money(openPaymentMetrics.amount)}</strong><small>{openPaymentMetrics.people} personel</small></div>
          <div><span>KONTROL</span><strong>{weeklyPending}</strong><small>{weeklyPending ? "vardiya kontrol bekliyor" : "tamamlandı"}</small></div>
        </section>
        <div className="gop-dashboard-stats"><Stat label="Çalışan Personel" value={dashboardPeople} hint={`${dateText(range.start)} — ${dateText(range.end)}`}/><Stat label="Toplam Vardiya" value={rangeTotals.day + rangeTotals.night} hint={`G ${rangeTotals.day} · N ${rangeTotals.night}`}/><Stat label="Kontrol Bekleyen" value={weeklyPending} hint={weeklyPending ? "İnceleme gerekli" : "Kontroller tamam"}/><Stat label="Ödeme Bekleyen" value={openPaymentMetrics.people} hint={money(openPaymentMetrics.amount)}/><Stat label="Dönem Toplamı" value={weeklyFinancialReady ? money(weeklyTotals.total) : "Doğrulanıyor"} hint={`Ödenen ${dashboardPaidAmount === null ? "Doğrulanamadı" : money(dashboardPaidAmount)}`}/></div>
        <div className="gop-dashboard-grid">
          <section className="gop-dashboard-main"><div className="gop-section-title"><div><strong>Günlük Durum</strong><span>Seçili aralıktaki son 7 gün</span></div><span className="gop-live-chip">● Canlı senkron</span></div><div className="gop-dashboard-days">{dashboardDays.length ? dashboardDays.map((item) => <article key={item.date}><div><small>{new Intl.DateTimeFormat("tr-TR", { weekday: "short" }).format(new Date(`${item.date}T12:00:00`))}</small><strong>{dateText(item.date, true)}</strong></div><dl><div className="day"><dt>Gündüz</dt><dd>{item.dayCount}</dd></div><div className="night"><dt>Gece</dt><dd>{item.nightCount}</dd></div><div><dt>Personel</dt><dd>{item.people}</dd></div></dl><b>{money(item.total)}</b></article>) : <Empty>Bu aralıkta günlük kayıt yok.</Empty>}</div></section>
          <aside className="gop-dashboard-side"><div className="gop-section-title"><div><strong>Yönetici Bilgilendirme</strong><span>Öncelikli kontrol noktaları</span></div></div><div className="gop-alert-list">{dashboardWarnings.length ? dashboardWarnings.map((warning, index) => <div key={index} className="warn">{warning}</div>) : <div className="ok">Bu dönem için kritik uyarı yok.</div>}</div><div className="gop-dashboard-mini"><div><span>Aktif personel</span><b>{employees.filter((person) => person.active !== false).length}</b></div><div><span>Ödenen personel</span><b>{periodPaymentStatus.paid}</b></div><div><span>Bekleyen tutar</span><b>{money(openPaymentMetrics.amount)}</b></div></div></aside>
        </div>
        <div className="gop-dashboard-details">
          <details open={dashboardOpen === "roles"} onToggle={(e) => setDashboardOpen(e.currentTarget.open ? "roles" : "")}><summary>Vasıf Dağılımı <span>{roleOverview.length} grup</span></summary><div className="gop-role-overview">{roleOverview.length ? roleOverview.map(([role, count]) => <div key={role}><span>{role}</span><b>{count}</b></div>) : <Empty>Kayıt yok.</Empty>}</div></details>
          <details open={dashboardOpen === "payments"} onToggle={(e) => setDashboardOpen(e.currentTarget.open ? "payments" : "")}><summary>Maliyet & Ödeme <span>{weeklyFinancialReady ? money(weeklyTotals.total) : "Doğrulanıyor"}</span></summary><div className="gop-cost-overview"><div><span>Gündüz vardiya</span><b>{rangeTotals.day}</b></div><div><span>Gece vardiya</span><b>{rangeTotals.night}</b></div><div><span>Dönem net hakediş</span><b>{weeklyFinancialReady ? money(weeklyTotals.total) : "Doğrulanıyor"}</b></div><div><span>Ödeme bekleyen</span><b>{money(openPaymentMetrics.amount)}</b></div></div></details>
          <details open={dashboardOpen === "recent"} onToggle={(e) => setDashboardOpen(e.currentTarget.open ? "recent" : "")}><summary>Son Kayıtlar <span>{recentOperations.length}</span></summary><div className="gop-recent-list">{recentOperations.length ? recentOperations.map((row, index) => { const person = employeeMap.get(rowEmployeeId(row)); return <div key={`${rowEmployeeId(row)}-${rowDate(row)}-${index}`}><span><strong>{person?.name || row.name || row.fullName || "Personel"}</strong><small>{dateText(rowDate(row))}</small></span><b>{rowDay(row) ? "G" : ""}{rowDay(row) && rowNight(row) ? " + " : ""}{rowNight(row) ? "N" : ""}</b><em>{dateTimeText(row.updatedAt || row.createdAt)}</em></div>; }) : <Empty>Kayıt yok.</Empty>}</div></details>
        </div>
      </div> : null}

      {view === "daily-entry" ? <section className="gop-daily-audit" aria-label="Günlük operasyon işlem geçmişi">
        <div className="gop-daily-audit-title"><div><ClipboardList size={17}/><span><strong>İşlem Geçmişi</strong><small>{dateText(range.start)} — {dateText(range.end)} · Sunucu kayıtları · Diğer bilgisayarlarda da görünür</small></span></div><button type="button" onClick={() => void loadInlineAudit()} disabled={busy}><RefreshCw size={14}/> Güncelle</button></div>
        {inlineAuditError ? <p className="gop-daily-audit-error" role="alert">{inlineAuditError}</p> : null}
        <div className="gop-daily-audit-list">{recentDailyAudit.length ? recentDailyAudit.map((event,index) => <div key={event.id || index} className="gop-daily-audit-event"><span className="gop-audit-time">{dateTimeText(event.createdAt)}</span><b>{actionLabel(event)}{event.action === "ATTENDANCE_CHECK_UPDATE" ? (event.after?.checked ? " · ✓ Onaylandı" : " · Onay kaldırıldı") : ""}</b><span>{event.personName || employeeMap.get(String(event.employeeId))?.name || "Sistem"}</span><small>{dateText(event.workDate)} · {event.shift === "night" ? "Gece" : event.shift === "day" ? "Gündüz" : "Genel"} · {event.actorLabel || "KY ERP"}</small></div>) : <div className="gop-daily-audit-empty">Bu aralıkta kayıtlı işlem geçmişi yok.</div>}</div>
        <button type="button" className="gop-audit-more" onClick={() => { setLogRange(range); void loadLog(range, true); }}>Tüm Geçmiş ve Ayrıntılar</button>
      </section> : null}

      {view === "daily-cards" ? <div className="gop-card-manager">
        <section className="gop-card-pool"><div className="gop-card-manager-head"><div><strong>Personel Havuzu</strong><span>{managedEmployees.length} / {employees.length} kayıt</span></div><button type="button" className="primary" onClick={() => setCardDialog({ ...EMPTY_PERSON })}><Plus size={15}/> Yeni Personel</button></div><label className="gop-search standalone"><Search size={15}/><input value={cardQuery} onChange={(e) => setCardQuery(e.target.value)} placeholder="Ad, kod, vasıf veya aracı ara"/></label><div className="gop-card-filters"><select value={cardStatusFilter} onChange={(e) => setCardStatusFilter(e.target.value)}><option value="active">Aktif</option><option value="passive">Pasif</option><option value="all">Tümü</option></select><select value={cardRoleFilter} onChange={(e) => setCardRoleFilter(e.target.value)}><option value="all">Tüm vasıflar</option>{cardRoles.map((role) => <option key={role} value={role}>{role}</option>)}</select><select value={cardBrokerFilter} onChange={(e) => setCardBrokerFilter(e.target.value)}><option value="all">Tüm aracılar</option>{cardBrokers.map((broker) => <option key={broker} value={broker}>{broker}</option>)}</select></div><div className="gop-card-selectbar"><button type="button" onClick={() => setCardSelectedIds(new Set(managedEmployees.map((person) => person.id)))}>Görünenleri Seç</button><button type="button" onClick={() => setCardSelectedIds(new Set())}>Seçimi Kaldır</button><b>{cardSelectedIds.size} seçili</b></div><div className="gop-card-person-list">{managedEmployees.length ? managedEmployees.map((person) => { const picked = cardSelectedIds.has(person.id); const active = cardEditor?.id === person.id; return <div key={person.id} className={`${active ? "active" : ""} ${person.active === false ? "passive" : ""}`}><label><input type="checkbox" checked={picked} onChange={() => setCardSelectedIds((current) => { const next = new Set(current); if (next.has(person.id)) next.delete(person.id); else next.add(person.id); return next; })}/></label><button type="button" onClick={() => setCardEditor({ ...person })}><span><strong>{person.name}</strong><small>{person.personnelNo || "Kod yok"} · {person.role || "Vasıfsız"}</small></span><span><b>G {money(person.dayRate)}</b><b>N {money(person.nightRate)}</b></span></button></div>; }) : <Empty>Filtreye uygun personel yok.</Empty>}</div></section>
        <section className="gop-card-detail"><div className="gop-card-manager-head"><div><strong>{cardEditor ? "Personel Bilgileri" : "Personel Yönetimi"}</strong><span>{cardEditor ? `${cardEditor.personnelNo || "Kod yok"} · ${cardEditor.role || "Vasıfsız"}` : "Düzenlemek için soldan personel seçin"}</span></div></div>{cardEditor ? <><div className="gop-inline-person-form"><label>Ad Soyad<input value={cardEditor.name} onChange={(e) => setCardEditor({ ...cardEditor, name: e.target.value })}/></label><label>Personel No<input value={cardEditor.personnelNo} onChange={(e) => setCardEditor({ ...cardEditor, personnelNo: e.target.value })}/></label><div className="gop-role-field"><label>Vasıf<select value={cardEditor.role} onChange={(e) => setCardEditor({ ...cardEditor, role: e.target.value })}><option value="">Vasıf seçin</option>{roleOptions.map((role) => <option key={role} value={role}>{role}</option>)}</select></label><button type="button" onClick={() => { const role = askNewRole(); if (role) setCardEditor({ ...cardEditor, role }); }}><Plus size={13}/> Vasıf Ekle</button></div><label>Aracı<input value={cardEditor.broker} onChange={(e) => setCardEditor({ ...cardEditor, broker: e.target.value })}/></label><label>Gündüz Ücret<input type="number" min="0" value={cardEditor.dayRate} onChange={(e) => setCardEditor({ ...cardEditor, dayRate: number(e.target.value) })}/></label><label>Gece Ücret<input type="number" min="0" value={cardEditor.nightRate} onChange={(e) => setCardEditor({ ...cardEditor, nightRate: number(e.target.value) })}/></label><label>Yeni Ücret Geçerlilik Tarihi<input type="date" value={cardEditor.wageEffectiveDate || startOfWeek()} onChange={(e) => setCardEditor({ ...cardEditor, wageEffectiveDate: e.target.value })}/></label><div className="gop-wage-rule-hint">Önceki haftanın ücreti değişmez. Yeni tutar yalnız seçilen tarihten itibaren açık hakedişe yansır; ödenmiş fiş sabittir.</div><label className="wide">Not<textarea rows="3" value={cardEditor.note || ""} onChange={(e) => setCardEditor({ ...cardEditor, note: e.target.value })}/></label><label className="check"><input type="checkbox" checked={cardEditor.active !== false} onChange={(e) => setCardEditor({ ...cardEditor, active: e.target.checked })}/> Aktif personel</label><div className="gop-inline-person-actions"><button type="button" onClick={() => setCardEditor(null)}>Kapat</button>{cardEditor.active !== false ? <button type="button" onClick={() => deactivateCard(cardEditor)}><Trash2 size={14}/> Pasife Al</button> : null}<button type="button" className="primary" disabled={busy} onClick={saveCardEditor}><Save size={15}/> Kaydet</button></div></div><details className="gop-wage-history"><summary><span>Ücret Değişiklik Geçmişi</span><b>{Array.isArray(cardEditor.wageHistory) ? cardEditor.wageHistory.length : 0} kayıt</b></summary><div className="gop-wage-history-list">{Array.isArray(cardEditor.wageHistory) && cardEditor.wageHistory.length ? [...cardEditor.wageHistory].sort((a,b) => String(b.effectiveDate).localeCompare(String(a.effectiveDate)) || String(b.createdAt).localeCompare(String(a.createdAt))).map((change) => <div key={change.id || `${change.effectiveDate}-${change.createdAt}`} className="gop-wage-history-row"><div><strong>{dateText(change.effectiveDate)}</strong><small>İşlem: {dateTimeText(change.createdAt)}</small></div><div><span>Gündüz: {money(change.beforeDayWage)} → <b>{money(change.dayWage)}</b></span><span>Gece: {money(change.beforeNightWage)} → <b>{money(change.nightWage)}</b></span></div></div>) : <div className="gop-wage-history-empty">Henüz ücret değişikliği kaydı bulunmuyor.</div>}</div></details>
          <details key={cardEditor.id} className="gop-person-history-toggle"
            onToggle={(event) => setHistoryPersonId(event.currentTarget.open ? cardEditor.id : "")}>
            <summary>Çalışma / Ödeme Geçmişi · 6 Ay / Tüm Kayıtlar</summary>
            {historyPersonId === cardEditor.id ? <DailyEmployeeWorkPaymentHistory
              key={cardEditor.id} employeeId={cardEditor.id} companyId={companyId}
              today={localDateKey()} money={money}/> : null}
          </details></> : <div className="gop-card-empty-detail"><Users size={30}/><strong>Personel seçin</strong><span>Kart bilgileri sağ tarafta açılır; modal açmadan düzenleyebilirsiniz.</span></div>}
          <details className="gop-bulk-section"><summary>Toplu Düzenleme <small>Seçili personel için aç</small></summary><div className="gop-bulk-editor"><div><strong>Toplu Düzenleme</strong><span>Seçili {selectedCardPeople.length} personel</span></div><select value={bulkMode} onChange={(e) => setBulkMode(e.target.value)}><option value="day-set">Gündüz ücret ata</option><option value="night-set">Gece ücret ata</option><option value="both-set">Gündüz + Gece aynı tutar</option><option value="percent">Ücretlere % uygula</option><option value="role-set">Vasıf değiştir</option></select>{bulkMode === "role-set" ? <select value={bulkValue} onChange={(e) => setBulkValue(e.target.value)}><option value="">Vasıf seçin</option>{roleOptions.map((role) => <option key={role} value={role}>{role}</option>)}</select> : <input value={bulkValue} onChange={(e) => setBulkValue(e.target.value)} placeholder={bulkMode === "percent" ? "+10 veya -5" : "Tutar"}/>}<label className="gop-bulk-effective">Geçerlilik Tarihi<input type="date" value={bulkEffectiveDate} disabled={bulkMode === "role-set"} onChange={(e) => setBulkEffectiveDate(e.target.value)}/></label><button type="button" className="primary" disabled={busy || !selectedCardPeople.length || !String(bulkValue).trim()} onClick={applyBulkCards}>Seçililere Uygula</button></div></details>
        </section>
      </div> : null}

      {view === "daily-weekly" && !weeklyFinancialReady ? <div className="gop-error" role="status">{weeklyReconciliation.error || weeklyLoadError || "Haftalık ek ödeme/kesinti ve net tutarlar D1 üzerinden doğrulanıyor. Çıktı ve Excel bu sırada kapalı."}</div> : null}
      {view === "daily-weekly" ? <><div className="gop-toolbar-card">{rangeControls}<div className="gop-print-actions"><button type="button" disabled={!weeklyFinancialReady || !weeklyControlRows.length} onClick={() => void printVerifiedWeeklySummary()}><Printer size={16}/> Özet Yazdır</button><button type="button" disabled={!weeklyFinancialReady} onClick={exportExcel}><FileSpreadsheet size={16}/> Excel</button></div></div><div className="gop-week-stats"><Stat label="Çalışan" value={weeklyTotals.people}/><Stat label="Toplam Gün" value={weeklyTotals.day + weeklyTotals.night}/><Stat label="Gündüz" value={weeklyTotals.day}/><Stat label="Gece" value={weeklyTotals.night}/><Stat label="Kontrol Bekleyen" value={weeklyPending}/><Stat label="Çalışma Tutarı" value={weeklyFinancialReady ? money(weeklyTotals.base) : "Doğrulanıyor"}/><Stat label="Ek Ödeme (+)" value={weeklyFinancialReady ? money(weeklyTotals.additions) : "—"}/><Stat label="Kesinti (-)" value={weeklyFinancialReady ? money(weeklyTotals.deductions) : "—"}/><Stat label="Net Toplam" value={weeklyFinancialReady ? money(weeklyTotals.total) : "—"}/></div><div className="gop-card gop-week-card"><div className="gop-card-head"><div><h2>Dönem Kontrol Matrisi</h2><span>{dateText(range.start)} — {dateText(range.end)} · Gün gün çalışma ve hakediş kontrolü · ✓ Onaylandı · • Kontrol bekliyor · – Kayıt yok.</span></div></div><div className="gop-week-matrix"><table><thead><tr><th className="person">Personel</th><th className="role">Vasıf</th>{days.map((date) => <th key={date}><span>{new Intl.DateTimeFormat("tr-TR", { weekday: "short" }).format(new Date(`${date}T12:00:00`))}</span><b>{dateText(date, true)}</b></th>)}<th>Toplam Gün</th><th>Ek (+)</th><th>Kesinti (-)</th><th>Net Toplam</th></tr></thead><tbody>{weeklyControlRows.length ? weeklyControlRows.map((row) => <tr key={row.employeeId}><td className="person"><strong>{row.name}</strong><small>{row.personnelNo || ""}</small><small className="gop-week-rate">G: {wageRangeLabel(row, "day", days)} · N: {wageRangeLabel(row, "night", days)}</small></td><td className="role">{row.role || "-"}</td>{days.map((date) => { const cell = row.days?.[date] || {}; return <td key={date} className="shift-cell"><span className={cell.day ? (cell.dayChecked ? "on day is-reviewed" : "on day is-pending") : ""} title={cell.day ? (cell.dayChecked ? "Gündüz kontrol edildi" : "Gündüz kontrol bekliyor") : "Gündüz kayıt yok"}>G{cell.day ? (cell.dayChecked ? "✓" : "•") : "–"}</span><span className={cell.night ? (cell.nightChecked ? "on night is-reviewed" : "on night is-pending") : ""} title={cell.night ? (cell.nightChecked ? "Gece kontrol edildi" : "Gece kontrol bekliyor") : "Gece kayıt yok"}>N{cell.night ? (cell.nightChecked ? "✓" : "•") : "–"}</span></td>; })}<td className="total-day"><strong>{number(row.dayCount) + number(row.nightCount)}</strong></td><td className="money"><strong>+{weeklyFinancialReady ? money(row.additions) : "—"}</strong></td><td className="money"><strong>−{weeklyFinancialReady ? money(row.deductions) : "—"}</strong></td><td className="money"><strong>{weeklyFinancialReady ? money(row.totalAmount) : "—"}</strong></td></tr>) : <tr><td colSpan={days.length + 6}><Empty>Seçili dönemde çalışma veya ek işlem kaydı yok.</Empty></td></tr>}</tbody></table></div><details className="gop-week-detail"><summary>Vasıf Dağılımı <span>{roleOverview.length} grup</span></summary><div className="gop-role-overview">{roleOverview.map(([role, count]) => <div key={role}><span>{role}</span><b>{count}</b></div>)}</div></details></div></> : null}

      {view === "daily-payments" ? <div className="gop-payments-v2">
        <div className="gop-payment-tabs three">
          <button type="button" className={paymentTab === "period" ? "active" : ""} onClick={() => setPaymentTab("period")}><Printer size={16}/> Dönem / Çıktı <b>{paymentPeriodRows.length}</b></button>
          <button type="button" className={paymentTab === "pool" ? "active" : ""} onClick={() => setPaymentTab("pool")}><WalletCards size={16}/> Ödeme Bekleyen <b>{visiblePaymentRows.length}</b></button>
          <button type="button" className={paymentTab === "history" ? "active" : ""} onClick={() => { setPaymentHistoryRange(paymentPoolRange); writeNamedRange(PAYMENT_HISTORY_RANGE_KEY, paymentPoolRange); setPaymentTab("history"); }}><ClipboardList size={16}/> Yapılan Ödemeler <b>{paymentHistoryRows.filter((row) => String(row.status).toUpperCase() === "PAID").length}</b></button>
        </div>
        <div className="gop-toolbar-card payment-toolbar"><div className="gop-payment-filter-context"><strong>{paymentTab === "history" ? "Ödeme Tarihi Filtresi" : "Hakediş Filtresi"}</strong><span>{dateText(activePaymentRange.start)} — {dateText(activePaymentRange.end)}</span></div><div className="gop-preset-buttons"><button type="button" className={paymentPresetActive("today") ? "active" : ""} onClick={() => paymentPreset("today")}>Bugün</button><button type="button" className={paymentPresetActive("week") ? "active" : ""} onClick={() => paymentPreset("week")}>Bu Hafta</button><button type="button" className={paymentPresetActive("lastWeek") ? "active" : ""} onClick={() => paymentPreset("lastWeek")}>Geçen Hafta</button><button type="button" className={paymentPresetActive("month") ? "active" : ""} onClick={() => paymentPreset("month")}>Bu Ay</button><button type="button" className={paymentPresetActive("lastMonth") ? "active" : ""} onClick={() => paymentPreset("lastMonth")}>Geçen Ay</button><button type="button" className={paymentPresetActive("year") ? "active" : ""} onClick={() => paymentPreset("year")}>Bu Yıl</button></div>{paymentRangeControls}</div>

        {paymentTab === "period" ? <>
          {periodStatusError ? <div className="gop-wage-sync-alert" role="alert">{periodStatusError}</div> : null}<div className="gop-payment-stats period-stats"><Stat label="Personel" value={paymentMetrics.people} hint={`${paymentMetrics.totalDays} vardiya`}/><Stat label="Gündüz" value={paymentMetrics.dayCount} hint={money(paymentMetrics.dayTotal)}/><Stat label="Gece" value={paymentMetrics.nightCount} hint={money(paymentMetrics.nightTotal)}/><Stat label="Tamamlanan" value={periodPaymentStatus.paid} hint={money(periodPaymentStatus.paidAmount)}/><Stat label="Açık" value={periodPaymentStatus.waiting} hint={money(periodPaymentStatus.waitingAmount)}/><Stat label="GENEL TOPLAM" value={money(paymentMetrics.totalAmount)}/></div>
          <div className="gop-card"><div className="gop-card-head payment-head"><div><h2>Dönem Hakedişleri ve Çıktı</h2><span>Çıktı almak ödeme kaydı oluşturmaz. Ödemeler yalnız Ödeme Bekleyenler bölümünde açıkça Tamamla denildiğinde kaydedilir.</span></div><div className="gop-print-actions"><span className="print-payment-note">Çıktı = yalnız hakediş belgesi</span><button type="button" disabled={!selectedPaymentPeriodRows.length} onClick={() => printPaymentPeriodSlips({ selectedOnly: true })}><Printer size={15}/> Seçili Fişleri Yazdır</button><button type="button" disabled={!paymentPeriodRows.length} onClick={() => printPaymentPeriodSlips()}><Printer size={15}/> Tüm Fişleri Yazdır</button><button type="button" onClick={() => setPaymentSelectedIds(new Set(paymentPeriodRows.map((row) => String(row.employeeId))))}>Tümünü Seç</button><button type="button" disabled={!paymentSelectedIds.size} onClick={() => setPaymentSelectedIds(new Set())}>Seçimi Kaldır</button></div></div>
            <div className="gop-payment-ledger-table period-ledger"><table><thead><tr><th>Seç</th><th>Personel</th><th>Hakediş Dönemi</th><th>Gündüz Adet</th><th>Gündüz Toplam</th><th>Gece Adet</th><th>Gece Toplam</th><th>Ek (+/−)</th><th>Net Ödenecek</th><th>Durum</th><th>Fiş / Düzenle</th></tr></thead><tbody>{paymentPeriodRows.length ? paymentPeriodRows.map((row) => { const key=String(row.employeeId); const picked=paymentSelectedIds.has(key); const state=paymentStatusByEmployee.get(key); const controlPending=state ? number(state.pendingCheckCount)>0 : false; const paymentLabel=!state ? "DOĞRULANAMADI" : state.status === "PAID" ? "ÖDENDİ" : state.status === "PARTIAL" ? "KISMEN ÖDENDİ" : controlPending ? "KONTROL BEKLİYOR" : "AÇIK"; return <tr key={key}><td><input type="checkbox" checked={picked} onChange={() => setPaymentSelectedIds((current) => { const next=new Set(current); if(next.has(key)) next.delete(key); else next.add(key); return next; })}/></td><td><strong>{row.name || row.fullName}</strong><small>{row.personnelNo || ""} · {row.qualification || "-"}</small></td><td>{dateText(paymentPoolRange.start)} — {dateText(paymentPoolRange.end)}</td><td><b>{number(row.dayCount)}</b></td><td className="money">{money(row.dayTotal)}</td><td><b>{number(row.nightCount)}</b></td><td className="money">{money(row.nightTotal)}</td><td className="money"><small className="gop-adjust-plus">+{money(row.additions)}</small><small className="gop-adjust-minus">−{money(row.deductions)}</small></td><td className="money grand"><strong>{money(row.totalAmount)}</strong></td><td><span className={`payment-state ${state?.status === "PAID" ? "paid" : controlPending ? "control" : "waiting"}`}>{paymentLabel}</span></td><td><div className="ledger-actions"><button type="button" disabled={busy || controlPending} onClick={() => printPeriodRows([row])}><Printer size={14}/> Çıktı</button><button type="button" disabled={busy} onClick={() => { setAdjustmentEditor(row); setAdjustmentKind("ADD"); setAdjustmentReason(""); setAdjustmentAmount(""); setError(""); }}><Pencil size={14}/> Ek / Kesinti</button></div></td></tr>; }) : <tr><td colSpan="11"><Empty>Seçili tarih aralığında çalışma kaydı yok.</Empty></td></tr>}</tbody><tfoot><tr><td colSpan="3"><strong>GENEL TOPLAM</strong></td><td><strong>{paymentMetrics.dayCount}</strong></td><td className="money"><strong>{money(paymentMetrics.dayTotal)}</strong></td><td><strong>{paymentMetrics.nightCount}</strong></td><td className="money"><strong>{money(paymentMetrics.nightTotal)}</strong></td><td className="money"><strong>+{money(paymentPeriodRows.reduce((n,r)=>n+number(r.additions),0))} / −{money(paymentPeriodRows.reduce((n,r)=>n+number(r.deductions),0))}</strong></td><td className="money grand"><strong>{money(paymentMetrics.totalAmount)}</strong></td><td><strong>{periodPaymentStatus.paid} tamamlandı / {periodPaymentStatus.waiting} açık</strong></td><td></td></tr></tfoot></table></div>
          </div>
        </> : paymentTab === "pool" ? <>
          <div className="gop-payment-stats pool-stats"><Stat label="Ödeme Bekleyen" value={paymentPageOpenMetrics.people} hint={`${paymentPageOpenMetrics.days} vardiya`}/><Stat label="Bekleyen Tutar" value={money(paymentPageOpenMetrics.amount)}/><Stat label="Kontrol Bekleyen" value={paymentPageOpenMetrics.controlPending}/><Stat label="Hakediş Dönemi" value={`${dateText(paymentPoolRange.start)} — ${dateText(paymentPoolRange.end)}`}/></div>
          <div className="gop-card"><div className="gop-card-head payment-head"><div><h2>Ödeme Bekleyenler</h2><span>Bu alan yalnız ödenmemiş hakedişleri gösterir. Ödeme sonrası kayıt Dönem / Çıktı ve Yapılan Ödemeler tarafında kalır.</span></div><div className="gop-print-actions"><button type="button" onClick={() => setPaymentTab("period")}><Printer size={15}/> Dönem Çıktısına Git</button><button type="button" onClick={() => setPaymentSelectedIds(new Set(visiblePaymentRows.map((row) => String(row.employeeId))))}>Tümünü Seç</button><button type="button" className="primary" disabled={busy || !selectedPaymentRows.length || selectedPaymentRows.some((row) => number(row.pendingCheckCount) > 0)} onClick={paySelectedRows}><WalletCards size={15}/> Seçili Tamamla</button></div></div>
            <div className="gop-payment-ledger-table"><table><thead><tr><th>Seç</th><th>Personel</th><th>Dönem</th><th>Gündüz</th><th>Gece</th><th>Vardiya</th><th>Ödenecek</th><th>Kontrol</th><th>İşlem</th></tr></thead><tbody>{visiblePaymentRows.length ? visiblePaymentRows.map((row) => { const key=String(row.employeeId); const picked=paymentSelectedIds.has(key); const ready=number(row.pendingCheckCount)===0; return <tr key={key} className={!ready ? "needs-control" : ""}><td><input type="checkbox" checked={picked} onChange={() => setPaymentSelectedIds((current) => { const next=new Set(current); if(next.has(key)) next.delete(key); else next.add(key); return next; })}/></td><td><strong>{row.name || row.fullName}</strong><small>{row.personnelNo || ""} · {row.qualification || "-"}</small></td><td>{dateText(row.periodStart)} — {dateText(row.periodEnd)}</td><td>{number(row.dayCount)}</td><td>{number(row.nightCount)}</td><td><b>{number(row.totalDays)}</b></td><td className="money"><strong>{money(row.totalAmount)}</strong></td><td><span className={`gop-badge ${ready ? "ok" : "waiting"}`}>{ready ? "✓ Tam" : `${number(row.pendingCheckCount)} eksik`}</span></td><td><div className="ledger-actions"><button type="button" className="primary" disabled={busy || !ready} onClick={() => payRow(row,false)}><WalletCards size={14}/> Tamamla</button><button type="button" className="primary soft" disabled={busy || !ready} onClick={() => payRow(row,true)}><Printer size={14}/> Tamamla + Fiş</button></div></td></tr>; }) : <tr><td colSpan="9"><Empty>{"Bu dönemde bekleyen ödeme yok; ödeme geçmişi ve hakedişleri kontrol edin."}</Empty></td></tr>}</tbody></table></div>
          </div>
        </> : <>
          <div className="gop-payment-stats"><Stat label="Yapılan Ödeme" value={money(paymentHistoryMetrics.amount)}/><Stat label="Ödeme Adedi" value={paymentHistoryMetrics.count}/><Stat label="Personel" value={paymentHistoryMetrics.people.size}/><Stat label="Toplam Gün/Vardiya" value={paymentHistoryMetrics.days}/></div>
          <div className="gop-card"><div className="gop-card-head payment-head"><div><h2>Yapılan Ödemeler</h2><span>Kalıcı ödeme defteri · tarih aralığı, haftalık/aylık gruplama, fiş tekrar yazdırma ve iptal kaydı birlikte tutulur.</span></div><div className="gop-print-actions"><button type="button" onClick={() => setPaymentTab("period")}><Printer size={14}/> Dönem / Çıktı</button></div><div className="gop-payment-filter"><button type="button" className={paymentHistoryStatus === "all" ? "active" : ""} onClick={() => setPaymentHistoryStatus("all")}>Tümü</button><button type="button" className={paymentHistoryStatus === "paid" ? "active" : ""} onClick={() => setPaymentHistoryStatus("paid")}>Tamamlanan</button><button type="button" className={paymentHistoryStatus === "cancelled" ? "active" : ""} onClick={() => setPaymentHistoryStatus("cancelled")}>İptal</button><select value={paymentHistoryGroup} onChange={(e) => setPaymentHistoryGroup(e.target.value)}><option value="day">Günlük</option><option value="week">Haftalık</option><option value="month">Aylık</option></select></div></div>
            <div className="gop-payment-history-records">{paymentHistoryGroups.length ? paymentHistoryGroups.map(([group, rows]) => {
              const paidRows = rows.filter((row) => String(row.status).toUpperCase() === "PAID");
              const groupAmount = paidRows.reduce((sum, row) => sum + number(row.totalAmount), 0);
              return <section className="gop-payment-history-group" key={group}>
                <header className="gop-payment-history-group-head"><div><strong>{paymentHistoryGroup === "month" ? group : paymentHistoryGroup === "week" ? `${dateText(group)} haftası` : dateText(group)}</strong><span>{rows.length} ödeme kaydı · {paidRows.length} tamamlanan</span></div><b>{money(groupAmount)}</b></header>
                <div className="gop-payment-record-grid">{rows.map((row) => {
                  const cancelled = String(row.status).toUpperCase() === "CANCELLED";
                  const items = Array.isArray(row.items) ? row.items : [];
                  return <article className={`gop-payment-record ${cancelled ? "cancelled" : "paid"}`} key={row.id}>
                    <div className="gop-payment-record-top"><div><span className={`gop-badge ${cancelled ? "waiting" : "ok"}`}>{cancelled ? "İPTAL" : "TAMAMLANDI"}</span><strong>{row.paymentNo || "Ödeme kaydı"}</strong><small>{dateTimeText(row.paidAt || row.paidDate)}</small></div><div className="gop-payment-record-amount"><span>Tutar</span><strong>{money(row.totalAmount)}</strong></div></div>
                    <div className="gop-payment-record-person"><div><strong>{row.name || row.fullName || "Personel"}</strong><small>{row.personnelNo || "Kod yok"} · {row.qualification || "Vasıf yok"}</small></div><span>{cancelled ? "İptal edilmiş ödeme" : "Tamamlanmış ödeme"}</span></div>
                    <div className="gop-payment-record-meta"><div><span>Hakediş Dönemi</span><strong>{dateText(row.periodStart)} — {dateText(row.periodEnd)}</strong></div><div><span>Vardiya</span><strong>G {number(row.dayCount)} · N {number(row.nightCount)} · Toplam {number(row.totalDays)}</strong></div><div><span>Ödeme Tarihi</span><strong>{dateText(row.paidDate || String(row.paidAt || "").slice(0,10))}</strong></div><div><span>İşlemi Yapan</span><strong>{row.paidByLabel || "KY ERP Kullanıcısı"}</strong></div></div>
                    {cancelled ? <div className="gop-payment-cancel-note"><strong>Ödeme İptal Edildi</strong><span>{row.cancelReason || "İptal açıklaması girilmedi."}</span><small>{row.cancelledByLabel || "-"} · {dateTimeText(row.cancelledAt)}</small></div> : null}
                    <details className="gop-payment-record-details"><summary>İşlem Detayı <span>{items.length || number(row.totalDays)} vardiya</span></summary><div className="gop-payment-item-list">{items.length ? items.map((item, index) => <div key={item.id || `${item.workDate}-${item.shift}-${index}`}><span><strong>{dateText(item.workDate)}</strong><small>{item.shift === "night" ? "Gece vardiyası" : "Gündüz vardiyası"}</small></span><b>{money(item.amount)}</b></div>) : <Empty>Vardiya detay kaydı bulunamadı.</Empty>}{Array.isArray(row.adjustments) ? row.adjustments.map((extra,index)=><div key={extra.id || `extra-${index}`}><span><strong>{extra.kind === "ADD" ? "Ek Ödeme (+)" : "Ek Kesinti (−)"}</strong><small>{extra.reason}</small></span><b>{extra.kind === "ADD" ? "+" : "−"}{money(extra.amount)}</b></div>) : null}<div className="gop-adjustment-item-net"><span><strong>NET ÖDEME</strong><small>Çalışma + ek ödemeler − kesintiler</small></span><b>{money(row.totalAmount)}</b></div></div></details>
                    <footer className="gop-payment-record-actions"><button type="button" onClick={() => printPaidPaymentReceipt(row)}><Printer size={14}/> Ödeme Fişi</button>{!cancelled ? <button type="button" disabled={busy} onClick={() => cancelPaymentRow(row)}><Trash2 size={14}/> Ödemeyi İptal Et</button> : <span>Geçmiş kayıt korunuyor</span>}</footer>
                  </article>;
                })}</div>
              </section>;
            }) : <Empty>Seçili ödeme tarihi aralığında kayıt yok.</Empty>}</div>
          </div>
        </>}
      </div> : null}



      {adjustmentEditor ? <div className="gop-dialog-backdrop" role="dialog" aria-modal="true" aria-label="Personel ek ödeme ve kesinti">
        <section className="gop-dialog gop-adjustment-dialog">
          <header><div><span>HAKEDİŞ & ÖDEME · EK İŞLEM / GEÇMİŞ</span><h2>{adjustmentEditor.name} · Ek Ödeme / Kesinti</h2>
            <p>{dateText(adjustmentEditor.periodStart)} — {dateText(adjustmentEditor.periodEnd)} · Kayıtlar bütün bilgisayarlarda ortaktır</p></div>
            <button type="button" disabled={busy} onClick={()=>setAdjustmentEditor(null)}><X size={19}/></button></header>
          <div className="gop-adjustment-content">
            <div className="gop-adjustment-stats">
              <div><span>Çalışma Hakedişi</span><strong>{money(adjustmentEditor.baseAmount)}</strong></div>
              <div><span>Ek Ödeme</span><strong className="gop-adjust-plus">{money(adjustmentForEditor.filter((a)=>a.status==="ACTIVE" && a.kind==="ADD").reduce((n,a)=>n+number(a.amount),0))}</strong></div>
              <div><span>Ek Kesinti</span><strong className="gop-adjust-minus">{money(adjustmentForEditor.filter((a)=>a.status==="ACTIVE" && a.kind==="DEDUCT").reduce((n,a)=>n+number(a.amount),0))}</strong></div>
              <div><span>Net Ödenecek</span><strong>{money(number(adjustmentEditor.baseAmount)+adjustmentForEditor.filter((a)=>a.status==="ACTIVE").reduce((n,a)=>n+(a.kind==="ADD"?1:-1)*number(a.amount),0))}</strong></div>
            </div>
            <div className="gop-adjustment-inputs">
              <label>İşlem Türü<select disabled={busy} value={adjustmentKind} onChange={(e)=>setAdjustmentKind(e.target.value)}><option value="ADD">+ Ek Ödeme / Prim</option><option value="DEDUCT">− Kesinti / Avans</option></select></label>
              <label>Tutar (TL)<input type="number" min="0.01" max="1000000" step="0.01" placeholder="0,00" disabled={busy} value={adjustmentAmount} onChange={(e)=>setAdjustmentAmount(e.target.value)}/></label>
              <label className="wide">Açıklama (zorunlu)<input maxLength={300} placeholder="Örn. ek işçilik, prim, avans veya kesinti nedeni" disabled={busy} value={adjustmentReason} onChange={(e)=>setAdjustmentReason(e.target.value)}/></label>
              <button type="button" className="primary" disabled={busy || periodStatusError || paymentStatusByEmployee.get(String(adjustmentEditor.employeeId))?.status === "PAID"} onClick={saveExtraAdjustment}><Save size={15}/> Ek İşlemi Kaydet</button>
            </div>
            <div className="gop-adjustment-log"><div className="gop-adjustment-log-title"><strong>İşlem Geçmişi / LOG</strong><span>{adjustmentForEditor.length} kayıt · Silinmez, iptal izi korunur</span></div>
              {adjustmentForEditor.length ? adjustmentForEditor.map((item)=><div key={item.id} className={`gop-adjustment-event ${item.status==="VOID"?"is-void":""}`}>
                <div><b>{item.kind==="ADD"?"Ek Ödeme":"Kesinti"} · {money(item.amount)}</b><span>{item.reason}</span><small>{dateTimeText(item.createdAt)} · {item.actorLabel}</small></div>
                <div><strong>{item.status==="VOID"?"İPTAL":item.paymentId?"ÖDEMEYE BAĞLI":"AKTİF"}</strong>
                {item.status==="VOID" ? <small>İptal: {item.voidReason} · {item.voidedByLabel} · {dateTimeText(item.voidedAt)}</small> : null}
                {item.status==="ACTIVE" && !item.paymentId ? <button type="button" disabled={busy} onClick={()=>void voidExtraAdjustment(item)}>Gerekçeli İptal</button>:null}</div>
              </div>) : <p className="gop-adjustment-empty">Bu dönem için henüz ek ödeme veya kesinti kaydı yok.</p>}</div>
          </div>
          <footer><span>Günlük girişler ve kart ücretleri değiştirilmez.</span><button type="button" onClick={()=>setAdjustmentEditor(null)} disabled={busy}>Kapat</button></footer>
        </section></div> : null}
      {quick ? <div className="gop-dialog-backdrop" role="dialog" aria-modal="true"><section data-ky-dialog-key="gunluk-operasyon.hizli-personel-girisi" className={`gop-dialog gop-quick-dialog shift-${quick.shift}`} style={{ "--quick-row-h": `${quickRowHeight}px`, "--quick-card-w": `${quickCardWidth}px` }}><header><div><span>HIZLI PERSONEL GİRİŞİ · KOMPAKT KONTROL KARTLARI V3</span><div className="quick-title-line"><h2>{longDateText(quick.date)} · {quick.shift === "day" ? "Gündüz" : "Gece"}</h2><span className={`quick-shift-badge ${quick.shift}`}>{quick.shift === "day" ? "GÜNDÜZ" : "GECE"}</span></div><p>Yalnız seçili gün ve vardiya değiştirilir; diğer günlerin kayıtları korunur.</p></div><div className="quick-header-actions"><div className="gop-shift-switch quick-header-shifts"><button type="button" className={quick.shift === "day" ? "active day" : ""} disabled={quickDirty || busy} onClick={() => changeQuickFocus(quick.date, "day")}><Sun size={15}/> Gündüz</button><button type="button" className={quick.shift === "night" ? "active night" : ""} disabled={quickDirty || busy} onClick={() => changeQuickFocus(quick.date, "night")}><Moon size={15}/> Gece</button></div><button type="button" onClick={closeQuickDialog}><X size={19}/></button></div></header>
        <div className="quick-day-picker-wrap">
          <button type="button" className={`quick-active-day-card ${quick.shift}`} aria-expanded={quickDayPickerOpen} onClick={() => setQuickDayPickerOpen((open) => !open)}>
            <span className="quick-active-day-main"><CalendarDays size={18}/><span><small>AKTİF GÜN</small><strong>{longDateText(quick.date)}</strong></span></span>
            <span className="quick-active-day-metrics"><span><small>Gündüz</small><b>{quickActiveSummary.dayCount}</b></span><span><small>Gece</small><b>{quickActiveSummary.nightCount}</b></span><span><small>Toplam Kişi</small><b>{quickActiveSummary.people}</b></span><span className="amount"><small>Hakediş</small><b>{money(quickActiveSummary.total)}</b></span></span>
            <span className="quick-day-change"><span>Gün Değiştir</span><b>{quickDayPickerOpen ? "▲" : "▼"}</b></span>
          </button>
          <div className="quick-direct-navigation" role="group" aria-label="Hızlı giriş gün gezinmesi"><button type="button" disabled={quickDirty || busy || quick.date <= range.start} onClick={() => changeQuickFocus(addDays(quick.date, -1), quick.shift)}>‹ Önceki Gün</button><button type="button" disabled={quickDirty || busy || quick.date >= range.end} onClick={() => changeQuickFocus(addDays(quick.date, 1), quick.shift)}>Sonraki Gün ›</button></div>
          {quickDayPickerOpen ? <div className="quick-day-popover"><div className="quick-day-popover-head"><strong>{dateText(range.start)} — {dateText(range.end)}</strong><span>{quickDirty ? "Kaydedilmemiş seçimler varken gün değiştirilemez." : "Günü seçin; pencere otomatik kapanır."}</span></div><div className="quick-day-popover-grid">{days.map((date) => { const summary = daySummaryByDate.get(date) || { dayCount: 0, nightCount: 0, people: 0, total: 0 }; return <button type="button" key={date} className={date === quick.date ? "active" : ""} disabled={quickDirty || busy} onClick={() => changeQuickFocus(date, quick.shift)}><small>{new Intl.DateTimeFormat("tr-TR", { weekday: "long" }).format(new Date(`${date}T12:00:00`))}</small><strong>{dateText(date, true)}</strong><span><b className="day">G {summary.dayCount}</b><b className="night">N {summary.nightCount}</b></span><em>{summary.people} kişi · {money(summary.total)}</em></button>; })}</div></div> : null}
        </div>
        <div className="quick-status-strip"><span className="selected"><i/><b>Seçilen</b><strong>{quick.ids.size}</strong></span><span className="checked"><i/><b>Kontrol</b><strong>{quickChecked}/{quick.ids.size}</strong></span><span className="pending"><i/><b>Bekleyen</b><strong>{quickPending}</strong></span><span className="pool"><i/><b>Toplam Personel</b><strong>{activeRosterPeople.length}</strong></span></div>
        <div className="quick-controls"><label className="gop-search"><Search size={14}/><input value={quick.query} onChange={(e) => setQuick({ ...quick, query: e.target.value })} placeholder="Personel, kod veya vasıf ara"/></label><div className="quick-add-bar"><QuickRosterPicker
          people={availableRosterPeople}
          attendance={quickHistory}
          date={quick.date}
          shift={quick.shift}
          historyLoading={quickHistoryLoading}
          busy={busy}
          disabled={rosterWriteBlocked}
          onAdd={addManyFromQuickPool}
          onNew={() => { setCardAddToRoster(true); setCardDialog({ ...EMPTY_PERSON }); }}
        /></div><div className="quick-legend"><span className="sel-dot"/> Seçildi <span className="ok-dot"/> Kontrol edildi <span className="save-dot"/> Kayıtlı</div></div>
        <div className="quick-groups">{quickGroups.length ? quickGroups.map(([role, people]) => { const selectable = people.filter((person) => quick.shift === "day" || personWageAtDate(person, quick.date).night > 0); const selectedCount = selectable.filter((person) => quick.ids.has(person.id)).length; const allSelected = selectable.length > 0 && selectedCount === selectable.length; return <section className="quick-group" key={role}><div className="quick-group-head"><strong>{role}</strong><span>{selectedCount} / {selectable.length} seçildi</span><button type="button" disabled={busy || dailyWriteBlocked || !selectable.length} onClick={() => setQuick((current) => { const ids = new Set(current.ids); const checked = new Set(current.checked); selectable.forEach((person) => { if (allSelected) { ids.delete(person.id); checked.delete(person.id); } else ids.add(person.id); }); return { ...current, ids, checked }; })}>{allSelected ? "Vasıf Seçimini Kaldır" : "Vasıfın Tümünü Seç"}</button></div><div className="quick-person-grid">{people.map((person) => { const selected = quick.ids.has(person.id); const checked = quick.checked.has(person.id); const historicalWage = personWageAtDate(person, quick.date); const blocked = quick.shift === "night" && historicalWage.night <= 0; return <article key={person.id} data-ky-quick-card-v2="20261017" data-ky-quick-layout="compact-v3" className={`kyq2-card ${selected ? "is-selected" : ""} ${checked ? "is-checked" : ""} ${blocked ? "is-blocked" : ""}`}>
  <div className="kyq2-identity-row">
    <span className="kyq2-avatar" aria-hidden="true">{quick.shift === "day" ? "G" : "N"}</span>
    <span className="kyq2-person"><strong title={person.name}>{person.name}</strong><small>{person.personnelNo || "Kod yok"} · {person.role || "Vasıfsız"}</small></span>
    <span className="kyq2-wage" title={`Seçili vardiya ücreti: ${money(quick.shift === "night" ? historicalWage.night : historicalWage.day)}`}>{money(quick.shift === "night" ? historicalWage.night : historicalWage.day)}</span>
  </div>
  <div className="kyq2-action-stack" role="group" aria-label={`${person.name} vardiya ve kontrol işlemleri`}>
    <button type="button" className={`kyq2-select ${selected ? "is-active" : ""}`} aria-pressed={selected} aria-label={`${person.name}: ${selected ? "Vardiya seçimini kaldır" : "Vardiyaya seç"}`} disabled={blocked || busy || dailyWriteBlocked} onClick={() => setQuick((current) => { const ids = new Set(current.ids); const checkedSet = new Set(current.checked); if (ids.has(person.id)) { ids.delete(person.id); checkedSet.delete(person.id); } else ids.add(person.id); return { ...current, ids, checked: checkedSet }; })}><span aria-hidden="true">{selected ? "●" : "○"}</span>{selected ? "SEÇİLDİ" : "VARDİYAYA SEÇ"}</button>
    <button type="button" className={`kyq2-verify ${checked ? "is-active" : ""}`} aria-pressed={checked} aria-label={`${person.name}: ${checked ? "Kontrol onayını kaldır" : "Kontrol edildi olarak işaretle"}`} disabled={!selected || blocked || busy || dailyWriteBlocked} onClick={() => setQuick((current) => { const next = new Set(current.checked); if (next.has(person.id)) next.delete(person.id); else next.add(person.id); return { ...current, checked: next }; })}><span aria-hidden="true">{checked ? "✓" : "□"}</span>{checked ? "KONTROL EDİLDİ" : "KONTROL ET"}</button>
  </div>
</article>; })}</div></section>; }) : <Empty>Bu filtrede personel bulunamadı.</Empty>}</div>
        <footer className="quick-footer"><div className="quick-density-controls" aria-label="Hızlı giriş görünüm ayarları"><label title="Personel satır yüksekliği"><span>Satır</span><input type="range" min="30" max="60" step="2" value={quickRowHeight} onChange={(e) => { const value = Number(e.target.value); setQuickRowHeight(value); writeQuickRowHeight(value); }}/><b>{quickRowHeight}px</b></label><label title="Kişi kartı genişliği"><span>En</span><input type="range" min="205" max="320" step="5" value={quickCardWidth} onChange={(e) => { const value = Number(e.target.value); setQuickCardWidth(value); writeQuickCardWidth(value); }}/><b>{quickCardWidth}px</b></label></div><div className={`quick-save-state ${quickDirty ? "dirty" : "saved"}`}><strong>{quickDirty ? "Kaydedilmemiş değişiklik var" : "Kayıtlı seçimler yüklendi"}</strong><small>{quickDirty ? "Gün veya vardiya değiştirmeden önce kaydedin." : "Seçim yapınca Kaydet aktif olur."}</small></div><button type="button" onClick={closeQuickDialog}><X size={14}/> Kapat</button><button type="button" className="primary" disabled={busy || dailyWriteBlocked || !quickDirty} onClick={() => saveQuick(false)}><Save size={15}/> {quick.shift === "day" ? "Gündüz" : "Gece"} Kaydet</button><button type="button" className="primary soft" disabled={busy || dailyWriteBlocked || !quickDirty || quick.date >= range.end} onClick={() => saveQuick(true)}><Save size={15}/> Kaydet ve Sonraki Gün</button></footer>
      </section></div> : null}

      {logOpen ? <div className="gop-dialog-backdrop" role="dialog" aria-modal="true"><section data-ky-dialog-key="gunluk-operasyon.log-analiz" className="gop-dialog gop-log-dialog"><header><div><span>GÜNLÜK GİRİŞ / LOG + ANALİZ</span><h2>Log</h2><p>{dateText(logRange.start)} — {dateText(logRange.end)}</p></div><button type="button" onClick={() => setLogOpen(false)}><X size={19}/></button></header>{!logRangeReady ? <p role="status" className="gop-lock-uncertain">Seçilen tarih aralığının işlem kayıtları yükleniyor veya doğrulanamadı. Eski tarihin kayıtları gösterilmiyor.</p> : null}{logLimitWarning ? <p role="status" className="gop-lock-uncertain">{logLimitWarning}</p> : null}<div className="log-tabs"><button className={logTab === "summary" ? "active" : ""} onClick={() => setLogTab("summary")}>Log + Özet</button><button className={logTab === "search" ? "active" : ""} onClick={() => setLogTab("search")}>Gelişmiş Arama</button><button className={logTab === "control" ? "active" : ""} onClick={() => setLogTab("control")}>Personel Kontrol</button></div>{logTab !== "control" ? <><div className="log-date-toolbar"><button type="button" onClick={() => moveLogWeek(-1)}>‹ Önceki Hafta</button><label>Başlangıç<input type="date" value={logRange.start} onChange={(e) => setLogRange({ ...logRange, start: e.target.value })}/></label><label>Bitiş<input type="date" value={logRange.end} onChange={(e) => setLogRange({ ...logRange, end: e.target.value })}/></label><button type="button" className="primary" onClick={searchLogRange}><Search size={14}/> Kayıt Ara</button><button type="button" onClick={() => moveLogWeek(1)}>Sonraki Hafta ›</button></div><div className="log-toolbar"><label>Personel / HKN<input value={logQuery} onChange={(e) => setLogQuery(e.target.value)} placeholder="Personel veya HKN ara"/></label><label>İşlem<input value={logAction} onChange={(e) => setLogAction(e.target.value)} placeholder="İşlem ara"/></label><label>Vardiya<select value={logShift} onChange={(e) => setLogShift(e.target.value)}><option value="all">Tümü</option><option value="day">Gündüz</option><option value="night">Gece</option></select></label></div></> : null}{logTab === "summary" ? <><div className="log-kpis"><Stat label="Dönem" value={`${rangeDays(logRange.start, logRange.end).length} gün`}/><Stat label="Kayıtlı personel" value={logPeople}/><Stat label="Toplam vardiya" value={logTotals.day + logTotals.night}/><Stat label="Toplam" value={money(logTotals.total)}/></div><div className="log-list">{visibleLogRows.length ? visibleLogRows.map((row, index) => { const paid = actionLabel(row) === "ÖDENDİ"; return <article className={paid ? "paid" : ""} key={row.id || `${row.createdAt}-${index}`}><div><strong>{paid ? "✓ ÖDENDİ · Bu kayıt ödenmiştir" : actionLabel(row)}</strong><small>İşlem zamanı: {dateTimeText(row.createdAt || row.timestamp)}</small></div><div><b>{row.personName || row.employeeName || row.name || employeeMap.get(rowEmployeeId(row))?.name || "Personel"}</b><span>Kayıt tarihi: {dateText(row.workDate || row.date)}</span></div><div><span>{String(row.shift || "").toLowerCase().includes("night") ? "Gece" : "Gündüz"}</span><small>{row.actorName || row.actor || row.source || "Sistem"}</small></div></article>; }) : <Empty>Bu dönemde log kaydı yok.</Empty>}</div></> : null}{logTab === "search" ? <div className="log-list search-mode">{visibleLogRows.length ? visibleLogRows.map((row, index) => <article key={row.id || index}><div><strong>{actionLabel(row)}</strong><small>{dateTimeText(row.createdAt || row.timestamp)}</small></div><div><b>{row.personName || row.employeeName || row.name || employeeMap.get(rowEmployeeId(row))?.name || "-"}</b><span>{dateText(row.workDate || row.date)}</span></div><div><span>{row.shift || "-"}</span><small>{row.qualification || ""}</small></div></article>) : <Empty>Filtreye uygun kayıt yok.</Empty>}</div> : null}{logTab === "control" ? <div className="person-control"><label>HKN veya isim ara<input list="gop-person-control-list" value={controlQuery} onChange={(e) => setControlQuery(e.target.value)} placeholder="HKN111 veya RESUL"/><datalist id="gop-person-control-list">{employees.filter((p) => p.active).map((p) => <option key={p.id} value={p.personnelNo || p.name}>{p.name}</option>)}</datalist></label>{controlPerson ? <><div className="log-kpis"><Stat label="Personel" value={controlPerson.name} hint={controlPerson.role}/><Stat label="Gündüz" value={controlTotals.day}/><Stat label="Gece" value={controlTotals.night}/><Stat label="Toplam" value={money(controlTotals.total)} hint={`${controlTotals.paid} ödendi vardiya`}/></div><div className="person-control-days">{personControlRows.length ? personControlRows.map((row, index) => <div key={`${rowDate(row)}-${index}`}><strong>{dateText(rowDate(row))}</strong><span>{rowDay(row) ? "Gündüz" : ""}{rowDay(row) && rowNight(row) ? " + " : ""}{rowNight(row) ? "Gece" : ""}</span><b>{money((rowDay(row) ? number(row.dayWage ?? controlPerson.dayRate) : 0) + (rowNight(row) ? number(row.nightWage ?? controlPerson.nightRate) : 0))}</b><em className={rowPaid(row) ? "paid" : "waiting"}>{rowPaid(row) ? "Ödendi" : "Hazır"}</em></div>) : <Empty>Seçili dönemde çalışma kaydı yok.</Empty>}</div></> : <Empty>Personel seçin veya HKN / isim yazarak arayın.</Empty>}</div> : null}</section></div> : null}

      {cardDialog ? <div className="gop-dialog-backdrop" role="dialog" aria-modal="true"><section data-ky-dialog-key="gunluk-operasyon.personel-karti" className="gop-dialog gop-person-dialog"><header><div><span>GÜNLÜK OPERASYON</span><h2>{cardDialog.id ? "Personel Kartını Düzenle" : "Yeni Personel"}</h2></div><button type="button" onClick={() => { setCardDialog(null); setCardAddToRoster(false); }}><X size={19}/></button></header><div className="gop-form-grid"><label>Ad soyad<input value={cardDialog.name} onChange={(e) => setCardDialog({ ...cardDialog, name: e.target.value })}/></label><label>Personel no<input value={cardDialog.personnelNo} onChange={(e) => setCardDialog({ ...cardDialog, personnelNo: e.target.value })}/></label><div className="gop-role-field"><label>Vasıf<select value={cardDialog.role} onChange={(e) => setCardDialog({ ...cardDialog, role: e.target.value })}><option value="">Vasıf seçin</option>{roleOptions.map((role) => <option key={role} value={role}>{role}</option>)}</select></label><button type="button" onClick={() => { const role = askNewRole(); if (role) setCardDialog({ ...cardDialog, role }); }}><Plus size={13}/> Vasıf Ekle</button></div><label>Aracı<input value={cardDialog.broker} onChange={(e) => setCardDialog({ ...cardDialog, broker: e.target.value })}/></label><label>Gündüz ücret<input type="number" min="0" value={cardDialog.dayRate} onChange={(e) => setCardDialog({ ...cardDialog, dayRate: number(e.target.value) })}/></label><label>Gece ücret<input type="number" min="0" value={cardDialog.nightRate} onChange={(e) => setCardDialog({ ...cardDialog, nightRate: number(e.target.value) })}/></label>{cardDialog.id ? <label>Yeni Ücret Geçerlilik Tarihi<input type="date" value={cardDialog.wageEffectiveDate || startOfWeek()} onChange={(e) => setCardDialog({ ...cardDialog, wageEffectiveDate: e.target.value })}/></label> : null}<div className="gop-wage-rule-hint">Ücret değişikliği önceki haftanın hakedişini değiştirmez; ödeme fişleri korunur.</div><label className="wide">Not<textarea rows="3" value={cardDialog.note} onChange={(e) => setCardDialog({ ...cardDialog, note: e.target.value })}/></label><label className="check"><input type="checkbox" checked={cardDialog.active !== false} onChange={(e) => setCardDialog({ ...cardDialog, active: e.target.checked })}/> Aktif personel</label></div>{cardDialog.id ? <details key={cardDialog.id} className="gop-person-history-toggle"
          onToggle={(event) => setHistoryPersonId(event.currentTarget.open ? cardDialog.id : "")}>
          <summary>Çalışma / Ödeme Geçmişi · 6 Ay / Tüm Kayıtlar</summary>
          {historyPersonId === cardDialog.id ? <DailyEmployeeWorkPaymentHistory
            key={cardDialog.id} employeeId={cardDialog.id} companyId={companyId}
            today={localDateKey()} money={money}/> : null}
        </details> : null}<footer><button type="button" onClick={() => { setCardDialog(null); setCardAddToRoster(false); }}>Vazgeç</button><button type="button" className="primary" disabled={busy} onClick={saveCard}><Save size={16}/> Kaydet</button></footer></section></div> : null}

      {excelPreview ? <div className="gop-dialog-backdrop" role="dialog" aria-modal="true"><section data-ky-dialog-key="gunluk-operasyon.excel-onizleme" className="gop-dialog gop-dialog-wide"><header><div><span>EXCEL KONTROL</span><h2>İçe Aktarım Önizleme</h2></div><button type="button" onClick={() => setExcelPreview(null)}><X size={19}/></button></header><div className="excel-preview"><p>{Array.isArray(excelPreview.rows) ? excelPreview.rows.length : 0} satır bulundu. Uygulamadan önce tarih ve personel eşleşmelerini kontrol edin. Boş hücreler mevcut vardiyaları silmez; yalnız yeni işaretli vardiyalar aktarılır.</p><div className="gop-table-wrap"><table><thead><tr><th>Personel</th><th>Tarih</th><th>Gündüz</th><th>Gece</th><th>Uyarı</th></tr></thead><tbody>{(excelPreview.rows || []).slice(0, 250).map((row, index) => <tr key={row.key || index}><td>{row.personName || row.excelName || row.personnelNo || "-"}</td><td>{dateText(row.workDate)}</td><td>{row.dayShift ? "✓" : ""}</td><td>{row.nightShift ? "✓" : ""}</td><td>{Array.isArray(row.warnings) ? row.warnings.join(", ") : row.warning || ""}</td></tr>)}</tbody></table></div></div><footer><button type="button" onClick={() => setExcelPreview(null)}>Vazgeç</button><button type="button" className="primary" disabled={busy || !excelPreview?.rows?.length} onClick={applyExcel}><Save size={15}/> Excel'i Uygula</button></footer></section></div> : null}
    </section>
  );
}
