// @ts-nocheck
import type { Context, Hono } from "hono";
import * as XLSX from "xlsx";
import { sgkDetectLayout, sgkOfficialRowError, sgkStrictAmount } from "./ik-sgk-flexible-columns.ts";
import { getAuthenticatedUser } from "./auth-cloud.ts";
import { financePeriodGuard, financeSnapshotGuard, leaveRangeGuard, closeAuditGuard, isIkGuardConflict, financeMutationAuditId } from "./ik-monthly-write-guards.ts";
import { readIkPersonnelStorageReadiness, readIkPersonnelBinding } from "./ik-monthly-file-hub.ts";
import { archiveIkPrivateDocument, readIkPrivateDocument, verifyIkPrivateGoogleFolder } from "./file-hub-cloud-oauth.ts";
import { IK_ARCHIVE_PREFIX, encodeIkArchiveLocator, decodeIkArchiveLocator } from "./ik-private-archive-core.ts";
import { calculatePayrollAmounts as corePayrollAmounts, resolveReferencePay as coreReferencePay, splitPayment as coreSplitPayment } from "../../../shared/ik-payroll-core.mjs";

type Bindings = Cloudflare.Env;
type Variables = { requestId: string };
type AppEnv = { Bindings: Bindings; Variables: Variables };
type Row = Record<string, unknown>;

const CANONICAL_COMPANY_ID = "mecit-hakan";
const CANONICAL_COMPANY_ALIASES = new Set([
  "mecit-hakan",
  "main-mecit-hakan",
  "mecit-hakan-gursu",
  "hakan-baski",
  "main-hakan",
  "main-hakan-baski",
  "hkn-baski",
]);

const text = (value: unknown) =>
  value === undefined || value === null ? "" : String(value).trim();
const upper = (value: unknown) => text(value).toLocaleUpperCase("tr-TR");
const financeKey = (value: unknown) => upper(value).replace(/İ/g, "I").replace(/Ğ/g, "G").replace(/Ü/g, "U").replace(/Ş/g, "S").replace(/Ö/g, "O").replace(/Ç/g, "C");
const number = (value: unknown) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};
const flag = (value: unknown) => value === true || value === 1 || value === "1";
const nowIso = () => new Date().toISOString();

function ikAdminRole(role: unknown) {
  return ["SUPER_ADMIN", "ADMIN", "COMPANY_ADMIN"].includes(upper(role));
}

function normalizeHknPersonnelCode(value: unknown) {
  const raw = upper(value).replace(/\s+/g, "");
  const match = raw.match(/^(?:HKN-?)?(\d+)$/);
  if (!match) return "";
  const numberValue = Number(match[1]);
  if (!Number.isInteger(numberValue) || numberValue < 1 || numberValue > 99999) return "";
  return `HKN-${String(numberValue).padStart(2, "0")}`;
}

export function canonicalHrCompanyId(value: unknown) {
  const normalized = text(value)
    .toLowerCase()
    .replace(/_/g, "-")
    .replace(/\s+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!normalized || CANONICAL_COMPANY_ALIASES.has(normalized)) {
    return CANONICAL_COMPANY_ID;
  }
  return normalized;
}

export function hrDateOnly(value: unknown) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value === "number" || /^\d{11,}$/.test(text(value))) {
    const date = new Date(Number(value));
    return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
  }
  return text(value).slice(0, 10);
}

export function hrTodayIstanbul(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Istanbul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function companyIdOf(c: Context<AppEnv>, body: Row = {}) {
  return canonicalHrCompanyId(
    c.req.header("X-KYERP-Tenant-Slug") ||
      body.mainCompanyId ||
      body.main_company_id ||
      body.mainCompanySlug ||
      body.main_company_slug ||
      c.req.query("mainCompanyId") ||
      c.req.query("mainCompanySlug"),
  );
}

async function requireIkWriteAccess(c: Context<AppEnv>, body: Row, capability: "update" | "approve" = "update") {
  const user = await getAuthenticatedUser(c);
  if (!user) return { response: error(c, 401, "UNAUTHORIZED", "Oturum doğrulanamadı.") };
  const role = upper(user.role);
  const globalAdmin = ["SUPER_ADMIN", "ADMIN"].includes(role);
  const companyAdmin = role === "COMPANY_ADMIN";
  const sessionCompanyId = canonicalHrCompanyId(user.mainCompanySlug);
  const requestedCompanyId = companyIdOf(c, body);
  if (!globalAdmin && requestedCompanyId !== sessionCompanyId) {
    return { response: error(c, 403, "TENANT_FORBIDDEN", "Bu firma için İK işlemi yapamazsınız.") };
  }
  const permission = Array.isArray(user.permissions)
    ? user.permissions.find((item: Row) => upper(item.moduleKey) === "IK")
    : null;
  const allowed = globalAdmin || companyAdmin || (capability === "approve"
    ? flag(permission?.canApprove)
    : flag(permission?.canUpdate) || flag(permission?.canCreate));
  if (!allowed) {
    return { response: error(c, 403, "IK_PERMISSION_REQUIRED", capability === "approve" ? "İK onay yetkisi gereklidir." : "İK yazma yetkisi gereklidir.") };
  }
  return {
    user,
    companyId: globalAdmin ? requestedCompanyId : sessionCompanyId,
  };
}

async function bodyOf(c: Context<AppEnv>): Promise<Row> {
  try {
    const payload: unknown = await c.req.json();
    return payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Row)
      : {};
  } catch {
    return {};
  }
}

function okList(c: Context<AppEnv>, rows: Row[]) {
  return c.json(hrListResponse(rows));
}

export function hrListResponse<T>(rows: T[]) {
  return { ok: true as const, success: true as const, data: rows, items: rows };
}

function okData(c: Context<AppEnv>, data: unknown, status: 200 | 201 = 200) {
  return c.json({ ok: true, success: true, data }, status);
}

function okDataItems(c: Context<AppEnv>, data: unknown, items: unknown[]) {
  return c.json({ ok: true, success: true, data, items });
}

function error(c: Context<AppEnv>, status: 400 | 401 | 403 | 404 | 409 | 500, code: string, message: string) {
  return c.json({ ok: false, success: false, error: { code, message } }, status);
}

async function all(c: Context<AppEnv>, sql: string, values: unknown[] = []) {
  const result = await c.env.DB.prepare(sql).bind(...values).all<Row>();
  return result.results || [];
}

async function first(c: Context<AppEnv>, sql: string, values: unknown[] = []) {
  return c.env.DB.prepare(sql).bind(...values).first<Row>();
}

function mapMonthly(row: Row): Row {
  const hireDate = hrDateOnly(row.hire_date);
  const paymentType = text(row.bank_payment_type) || "Banka + Elden";
  const version = [text(row.updated_at), text(row.card_updated_at)].filter(Boolean).sort().at(-1) || text(row.updated_at || row.created_at);
  return {
    id: text(row.id),
    mainCompanyId: canonicalHrCompanyId(row.main_company_id),
    mainCompanySlug: CANONICAL_COMPANY_ID,
    code: text(row.code),
    personnelCode: text(row.code),
    fullName: text(row.full_name),
    department: text(row.department),
    title: text(row.title),
    workType: text(row.work_type) || "Aylık",
    sgkStatus: text(row.sgk_status) || "VAR",
    personnelStatus: text(row.personnel_status) || "NORMAL",
    status: text(row.status) || "Aktif",
    hireDate,
    startDate: hireDate,
    salary: number(row.salary),
    roadAllowance: number(row.road_allowance),
    paymentChannel: paymentType,
    bankPaymentType: paymentType,
    paymentType,
    bankAmount: number(row.bank_amount),
    cashAmount: number(row.cash_amount),
    baseEmployeeId: text(row.base_employee_id),
    extraPaymentLabel: "EK",
    extraPaymentAmount: number(row.extra_payment_amount),
    legalDeductionType: text(row.legal_deduction_type) || (flag(row.garnishment_active) || number(row.garnishment_amount) > 0 ? "ICRA" : "YOK"),
    garnishmentActive: flag(row.garnishment_active) || number(row.garnishment_amount) > 0,
    garnishmentAmount: number(row.garnishment_amount),
    garnishmentSource: text(row.garnishment_source) || "BANKA",
    legalStartPeriod: text(row.legal_start_period),
    legalEndPeriod: text(row.legal_end_period),
    garnishmentNote: text(row.garnishment_note),
    overtimeBaseHours: number(row.overtime_hourly_base) || 225,
    overtimeHourlyBase: number(row.overtime_hourly_base) || 225,
    annualLeaveEntitlement: number(row.annual_leave_entitlement) || 14,
    annualLeaveCarryover: number(row.annual_leave_carryover),
    note: text(row.note),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    cardUpdatedAt: row.card_updated_at,
    version,
  };
}

function overtimeMultiplierValue(value: unknown) {
  return number(value) >= 1.75 ? 2 : 1.5;
}

export function calculateOvertimeAmount(baseSalaryValue: unknown, hoursValue: unknown, multiplierValue: unknown, divisorValue: unknown = 225) {
  const baseSalary = Math.max(0, number(baseSalaryValue));
  const hours = Math.max(0, number(hoursValue));
  const divisor = number(divisorValue) || 225;
  const multiplier = overtimeMultiplierValue(multiplierValue);
  if (baseSalary <= 0 || hours <= 0 || divisor <= 0) return 0;
  return Math.round(((baseSalary / divisor) * hours * multiplier) * 100) / 100;
}

export function calculatePayrollAmounts(input: {
  salary?: unknown; road?: unknown; extra?: unknown; overtime?: unknown;
  advance?: unknown; deduction?: unknown; garnishment?: unknown;
}) { return corePayrollAmounts(input); }

// Canonical real salary stays in hr_monthly_employees.salary. With a linked
// KALICI EK: Referanslı personelde kartın EK tutarı önceliklidir.
// Eski kartlarda EK=0 olduğu hâlde gerçek maaş>referans ise tarihsel fark
// yalnız geriye uyumluluk için kullanılır; yeni kart kaydında fark sabit EK'ye yazılır.
// Referanssız personelde maaş ve sabit EK birbirinden bağımsız hakedişlerdir.
export function resolveReferencePay(actualInput: unknown, referenceInput: unknown, storedExtraInput: unknown, hasReference = false) {
  return coreReferencePay(actualInput, referenceInput, storedExtraInput, hasReference);
}

// Her açık ayda sabit EK vardır. Eski hatalı aylık 0 kaydı onu gizleyemez;
// yalnız kullanıcının açıkça onayladığı aylık sıfır istisnası korunur.
export function resolveMonthlyExtra(permanentValue: unknown, monthValue: unknown, monthlyOverride: boolean, allowMonthlyZeroExtra = false) {
  const permanent = Math.max(0, Math.round(number(permanentValue) * 100) / 100);
  const monthly = Math.max(0, Math.round(number(monthValue) * 100) / 100);
  if (!monthlyOverride || (permanent > 0 && monthly === 0 && !allowMonthlyZeroExtra)) return permanent;
  return monthly;
}

function paymentSplitByTypeAndSource(paymentTypeValue: unknown, netValue: unknown, bankPlanValue: unknown, bankDeductionsValue: unknown = 0) {
  return coreSplitPayment(paymentTypeValue, netValue, bankPlanValue, bankDeductionsValue);
}

// A legacy final-control log is not proof that a different payment channel
// was deliberately approved. Open periods default to the effective personnel
// channel; keep the old audit and require a fresh review before any output.
export function resolveMonthlyPaymentSource(periodType: unknown, periodBank: unknown, monthPlan: Row | null) {
  const mode = (value: unknown) => paymentSplitByTypeAndSource(value, 0, 0).mode;
  const differs = Boolean(monthPlan && mode(monthPlan.paymentType) !== mode(periodType));
  const reviewRequired = differs;
  const useMonthPlan = Boolean(monthPlan && !reviewRequired);
  return {
    paymentType: text(periodType),
    bankPlan: useMonthPlan ? number(monthPlan?.bankPlan) : number(periodBank),
    source: useMonthPlan ? "MONTH_OVERRIDE" : "PERIOD_PLAN",
    reviewRequired,
  };
}

// Current payment routing is shared in open periods; historical wage fields and frozen records are preserved.
export function projectOpenPaymentChannel(historical: Row, master: Row, frozen: boolean): Row {
  if (frozen) return historical;
  const type = text(master.bankPaymentType || master.paymentType || master.paymentChannel);
  return { ...historical, bankPaymentType:type, paymentType:type, paymentChannel:type,
    bankAmount:number(master.bankAmount), cashAmount:number(master.cashAmount) };
}
function overtimeMetaFromNote(value: unknown) {
  const raw = text(value);
  const match = raw.match(/^\[OT:(1\.5|2):(WEEKDAY_50|WEEKEND_100)\]\s*/i);
  const multiplier = match ? overtimeMultiplierValue(match[1]) : (upper(raw).includes("X2") ? 2 : 1.5);
  return {
    multiplier,
    kind: multiplier === 2 ? "WEEKEND_100" : "WEEKDAY_50",
    note: raw.replace(/^\[OT:(1\.5|2):(WEEKDAY_50|WEEKEND_100)\]\s*/i, "").trim(),
  };
}

function overtimeStoredNote(note: unknown, multiplierValue: unknown) {
  const multiplier = overtimeMultiplierValue(multiplierValue);
  const kind = multiplier === 2 ? "WEEKEND_100" : "WEEKDAY_50";
  const clean = text(note).replace(/^\[OT:(1\.5|2):(WEEKDAY_50|WEEKEND_100)\]\s*/i, "").trim();
  return `[OT:${multiplier}:${kind}]${clean ? ` ${clean}` : ""}`;
}

function mapAdjustment(row: Row): Row {
  const adjustmentType = text(row.adjustment_type);
  const overtimeMeta = financeKey(adjustmentType).includes("MESAI")
    ? overtimeMetaFromNote(row.note)
    : { multiplier: 1, kind: "", note: text(row.note) };
  return {
    id: text(row.id),
    employeeId: text(row.employee_id),
    personId: text(row.employee_id),
    date: hrDateOnly(row.date),
    adjustmentType,
    type: adjustmentType,
    hourOrDay: number(row.hour_or_day),
    hours: number(row.hour_or_day),
    amount: number(row.amount),
    overtimeMultiplier: overtimeMeta.multiplier,
    overtimeKind: overtimeMeta.kind,
    paymentMethod: text(row.payment_method) || "Elden",
    payrollEffect: text(row.payroll_effect),
    note: overtimeMeta.note,
    status: text(row.status) || "DRAFT",
    createdAt: row.created_at,
  };
}

function isLegacySyntheticOvertimeCorrection(row: Row) {
  return financeKey(row.adjustmentType || row.type).includes("MESAI")
    && Math.abs(number(row.hourOrDay || row.hours)) <= 0.0001
    && upper(row.note).includes("BORDRO KAYNAK KONTROL");
}

function mapLeave(row: Row): Row {
  return {
    id: text(row.id),
    employeeId: text(row.employee_id),
    personId: text(row.employee_id),
    recordType: text(row.record_type),
    type: text(row.record_type),
    effectType: text(row.effect_type),
    effect: text(row.effect_type),
    startDate: hrDateOnly(row.start_date),
    start: hrDateOnly(row.start_date),
    endDate: hrDateOnly(row.end_date),
    end: hrDateOnly(row.end_date),
    dayCount: number(row.day_count),
    days: number(row.day_count),
    documentPath: text(row.document_path),
    document: text(row.document_path),
    note: text(row.note),
    description: text(row.note),
    createdAt: row.created_at,
  };
}

function mapPayroll(row: Row): Row {
  return {
    id: text(row.id),
    mainCompanyId: canonicalHrCompanyId(row.main_company_id),
    year: number(row.year),
    month: number(row.month),
    employeeId: text(row.employee_id),
    salary: number(row.salary),
    roadAllowance: number(row.road_allowance),
    overtimeAmount: number(row.overtime_amount),
    premiumAmount: number(row.premium_amount),
    garnishmentAmount: number(row.garnishment_amount),
    deductionAmount: number(row.deduction_amount),
    advanceAmount: number(row.advance_amount),
    bankAmount: number(row.bank_amount),
    cashAmount: number(row.cash_amount),
    totalAmount: number(row.total_amount),
    status: text(row.status) || "DRAFT",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function monthlyRows(c: Context<AppEnv>, companyId = companyIdOf(c)) {
  return (
    await all(
      c,
      `SELECT e.*,
              s.extra_payment_label,
              s.extra_payment_amount,
              s.base_employee_id,
              s.legal_deduction_type,
              s.garnishment_active,
              s.garnishment_amount,
              s.garnishment_source,
              s.legal_start_period,
              s.legal_end_period,
              s.garnishment_note,
              s.updated_at AS card_updated_at
         FROM hr_monthly_employees e
         LEFT JOIN ik_person_card_settings s
           ON s.employee_id = e.id AND s.main_company_id = e.main_company_id
        WHERE e.main_company_id = ?
        ORDER BY e.code COLLATE NOCASE ASC, e.full_name COLLATE NOCASE ASC`,
      [companyId],
    )
  ).map(mapMonthly);
}

async function adjustmentRows(c: Context<AppEnv>, companyId = companyIdOf(c)) {
  const employeeId = text(c.req.query("employeeId"));
  const year = text(c.req.query("year"));
  const month = text(c.req.query("month")).padStart(2, "0");
  const rows = await all(
    c,
    `SELECT a.*
       FROM hr_monthly_adjustments_v2 a
       JOIN hr_monthly_employees e ON e.id = a.employee_id
      WHERE e.main_company_id = ?
        AND (? = '' OR a.employee_id = ?)
      ORDER BY a.date DESC, a.id DESC`,
    [companyId, employeeId, employeeId],
  );
  return rows
    .map(mapAdjustment)
    .filter((row) => !isLegacySyntheticOvertimeCorrection(row))
    .filter((row) => !year || text(row.date).startsWith(`${year}-${month}`));
}

async function leaveRows(c: Context<AppEnv>, companyId = companyIdOf(c)) {
  const employeeId = text(c.req.query("employeeId"));
  return (
    await all(
      c,
      `SELECT l.*
         FROM hr_leave_records_v2 l
         JOIN hr_monthly_employees e ON e.id = l.employee_id
        WHERE e.main_company_id = ?
          AND (? = '' OR l.employee_id = ?)
        ORDER BY l.start_date DESC, l.id DESC`,
      [companyId, employeeId, employeeId],
    )
  ).map(mapLeave);
}

async function payrollRows(c: Context<AppEnv>, companyId = companyIdOf(c)) {
  const year = text(c.req.query("year"));
  const month = text(c.req.query("month"));
  const employeeId = text(c.req.query("employeeId") || c.req.query("personnelId"));
  return (
    await all(
      c,
      `SELECT * FROM hr_payrolls_v2
        WHERE main_company_id = ?
          AND (? = '' OR year = ?)
          AND (? = '' OR month = ?)
          AND (? = '' OR employee_id = ?)
        ORDER BY year DESC, month DESC, employee_id ASC`,
      [companyId, year, year, month, month, employeeId, employeeId],
    )
  ).map(mapPayroll);
}

async function employeeBelongsToCompany(c: Context<AppEnv>, id: string, companyId: string) {
  return Boolean(
    await first(c, "SELECT id FROM hr_monthly_employees WHERE id = ? AND main_company_id = ?", [
      id,
      companyId,
    ]),
  );
}

function ikAuditStatement(c: Context<AppEnv>, input: Row) {
  return c.env.DB.prepare(
    `INSERT INTO hr_monthly_audit_logs
      (id, main_company_id, period, employee_id, entity_type, action, summary, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      text(input.id) || crypto.randomUUID(),
      canonicalHrCompanyId(input.mainCompanyId),
      text(input.period),
      text(input.employeeId) || null,
      text(input.entityType),
      text(input.action),
      text(input.summary),
      JSON.stringify(input.details || {}),
      nowIso(),
    );
}

async function audit(c: Context<AppEnv>, input: Row) {
  await ikAuditStatement(c, input).run();
}

async function getMonthly(c: Context<AppEnv>) {
  return okList(c, await monthlyRows(c));
}

async function getMonthlyById(c: Context<AppEnv>) {
  const row = await first(
    c,
    "SELECT * FROM hr_monthly_employees WHERE id = ? AND main_company_id = ?",
    [c.req.param("id"), companyIdOf(c)],
  );
  return row ? okData(c, mapMonthly(row)) : error(c, 404, "NOT_FOUND", "Aylık personel bulunamadı.");
}

export function calculatePermanentPaymentPlan(salaryValue: unknown, roadValue: unknown, extraValue: unknown, hasReference: boolean, paymentType: unknown, bankPlan: unknown) {
  const total = Math.max(0, Math.round((number(salaryValue) + number(roadValue) + (hasReference ? 0 : Math.max(0, number(extraValue)))) * 100) / 100);
  const split = paymentSplitByTypeAndSource(paymentType, total, bankPlan);
  return { bank: split.bank, cash: split.cash, paymentType: split.mode === "ELDEN" ? "Elden" : split.mode === "BANKA" ? "Banka" : "Banka + Elden" };
}

// Permanent plan projections share the master payment channel and the
// reference/EK calculation; old persisted cash amounts are not a second source.
export function projectIkPermanentPlans(employees: Row[]): Row[] {
  const byId = new Map(employees.map(employee => [text(employee.id), employee]));
  return employees.map(employee => {
    const reference = byId.get(text(employee.baseEmployeeId));
    const pay = resolveReferencePay(employee.salary, reference?.salary, employee.extraPaymentAmount, Boolean(employee.baseEmployeeId));
    const plan = calculatePermanentPaymentPlan(pay.actualSalary, employee.roadAllowance, pay.extra, Boolean(employee.baseEmployeeId), employee.bankPaymentType || employee.paymentChannel || employee.paymentType, employee.bankAmount);
    return { ...employee, paymentType: plan.paymentType, paymentChannel: plan.paymentType, bankPaymentType: plan.paymentType,
      bankAmount: plan.bank, cashAmount: plan.cash, effectiveBaseSalary: pay.salary, effectiveExtra: pay.extra,
      fixedEntitlement: Math.round((plan.bank + plan.cash) * 100) / 100 };
  });
}

function monthlyValues(body: Row, current: Row = {}) {
  const salary = number(body.salary ?? current.salary);
  const road = number(body.roadAllowance ?? body.road_allowance ?? current.road_allowance);
  const sgk = text(body.sgkStatus ?? body.sgk_status ?? current.sgk_status) || "VAR";
  const requestedPayment =
    text(body.bankPaymentType ?? body.paymentChannel ?? current.bank_payment_type) ||
    "Banka + Elden";
  const enteredBank = Math.max(0, number(body.bankAmount ?? current.bank_amount));
  const plan = calculatePermanentPaymentPlan(salary, road, body.extraPaymentAmount, Boolean(text(body.baseEmployeeId)), requestedPayment, enteredBank);
  return {
    code: text(body.code ?? body.personnelCode ?? current.code),
    fullName: text(body.fullName ?? body.adSoyad ?? current.full_name).replace(/\s+/g, " "),
    department: text(body.department ?? current.department) || null,
    title: text(body.title ?? current.title) || null,
    workType: text(body.workType ?? current.work_type) || "Aylık",
    sgkStatus: sgk,
    status: text(body.status ?? current.status) || "Aktif",
    hireDate: hrDateOnly(body.hireDate ?? body.startDate ?? current.hire_date) || null,
    salary,
    roadAllowance: road,
    bankPaymentType: plan.paymentType,
    bankAmount: plan.bank,
    cashAmount: plan.cash,
    overtimeHourlyBase: number(body.overtimeHourlyBase ?? body.overtimeBaseHours ?? current.overtime_hourly_base) || 225,
    annualLeaveEntitlement: number(body.annualLeaveEntitlement ?? current.annual_leave_entitlement) || 14,
    annualLeaveCarryover: number(body.annualLeaveCarryover ?? current.annual_leave_carryover),
    note: text(body.note ?? current.note) || null,
  };
}

async function nextMonthlyPersonnelCode(c: Context<AppEnv>, companyId: string) {
  const row = await first(
    c,
    `SELECT MAX(code_no) AS max_code FROM (
       SELECT CASE
         WHEN UPPER(TRIM(code)) LIKE 'HKN-%'
          AND CAST(SUBSTR(TRIM(code), 5) AS INTEGER) > 0
         THEN CAST(SUBSTR(TRIM(code), 5) AS INTEGER)
         ELSE 0
       END AS code_no
       FROM hr_monthly_employees
       WHERE main_company_id=?
       UNION ALL
       SELECT CASE
         WHEN UPPER(TRIM(old_value)) LIKE 'HKN-%'
          AND CAST(SUBSTR(TRIM(old_value), 5) AS INTEGER) > 0
         THEN CAST(SUBSTR(TRIM(old_value), 5) AS INTEGER)
         ELSE 0
       END AS code_no
       FROM ik_employee_change_history
       WHERE main_company_id=? AND field_name='personnelCode'
       UNION ALL
       SELECT CASE
         WHEN UPPER(TRIM(new_value)) LIKE 'HKN-%'
          AND CAST(SUBSTR(TRIM(new_value), 5) AS INTEGER) > 0
         THEN CAST(SUBSTR(TRIM(new_value), 5) AS INTEGER)
         ELSE 0
       END AS code_no
       FROM ik_employee_change_history
       WHERE main_company_id=? AND field_name='personnelCode'
     )`,
    [companyId, companyId, companyId],
  );
  const next = Math.max(0, Math.trunc(number(row?.max_code))) + 1;
  return `HKN-${String(next).padStart(2, "0")}`;
}

async function createMonthly(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const companyId = companyIdOf(c, body);
  const value = monthlyValues(body);
  if (!value.fullName) return error(c, 400, "FULL_NAME_REQUIRED", "Ad soyad zorunludur.");
  if (!value.hireDate) return error(c, 400, "HIRE_DATE_REQUIRED", "İşe giriş tarihi zorunludur.");
  value.status = "Aktif";
  value.code = await nextMonthlyPersonnelCode(c, companyId);
  const duplicateCode = await first(
    c,
    "SELECT id FROM hr_monthly_employees WHERE main_company_id=? AND upper(trim(code))=upper(trim(?)) LIMIT 1",
    [companyId, value.code],
  );
  if (duplicateCode) return error(c, 409, "DUPLICATE_PERSONNEL_CODE", "Bu HKN personel kodu zaten kullanılıyor.");
  const duplicate = await first(
    c,
    "SELECT id FROM hr_monthly_employees WHERE main_company_id = ? AND lower(trim(full_name)) = lower(trim(?)) LIMIT 1",
    [companyId, value.fullName],
  );
  if (duplicate) return error(c, 409, "DUPLICATE_EMPLOYEE", "Bu aylık personel zaten kayıtlı.");
  const id = text(body.id) || crypto.randomUUID();
  const timestamp = nowIso();
  await c.env.DB.prepare(
    `INSERT INTO hr_monthly_employees
      (id, main_company_id, code, full_name, department, title, work_type, sgk_status, status,
       hire_date, salary, road_allowance, bank_payment_type, bank_amount, cash_amount,
       overtime_hourly_base, annual_leave_entitlement, annual_leave_carryover, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id, companyId, value.code || null, value.fullName, value.department, value.title,
      value.workType, value.sgkStatus, value.status, value.hireDate, value.salary,
      value.roadAllowance, value.bankPaymentType, value.bankAmount, value.cashAmount,
      value.overtimeHourlyBase, value.annualLeaveEntitlement, value.annualLeaveCarryover,
      value.note, timestamp, timestamp,
    )
    .run();
  await audit(c, { mainCompanyId: companyId, employeeId: id, entityType: "PERSONEL", action: "CREATE", summary: `${value.fullName} aylık personel kartı açıldı.`, details: value });
  return okData(c, mapMonthly({ id, main_company_id: companyId, code: value.code, full_name: value.fullName, department: value.department, title: value.title, work_type: value.workType, sgk_status: value.sgkStatus, status: value.status, hire_date: value.hireDate, salary: value.salary, road_allowance: value.roadAllowance, bank_payment_type: value.bankPaymentType, bank_amount: value.bankAmount, cash_amount: value.cashAmount, overtime_hourly_base: value.overtimeHourlyBase, annual_leave_entitlement: value.annualLeaveEntitlement, annual_leave_carryover: value.annualLeaveCarryover, note: value.note, created_at: timestamp, updated_at: timestamp }), 201);
}

async function updateMonthly(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const companyId = companyIdOf(c, body);
  const id = c.req.param("id");
  const current = await first(c, "SELECT * FROM hr_monthly_employees WHERE id = ? AND main_company_id = ?", [id, companyId]);
  if (!current) return error(c, 404, "NOT_FOUND", "Aylık personel bulunamadı.");
  const value = monthlyValues(body, current);
  if (!value.fullName) return error(c, 400, "FULL_NAME_REQUIRED", "Ad soyad zorunludur.");
  if (body.annualLeaveEntitlement !== undefined && number(body.annualLeaveEntitlement) !== number(current.annual_leave_entitlement)) {
    const profile = await leaveProfile(c, companyId, id);
    const statutory = calculateStatutoryAnnualLeave(value.hireDate, profile.birthDate, hrTodayIstanbul());
    if (statutory.eligible && value.annualLeaveEntitlement < statutory.entitlementDays) {
      return error(c, 409, "LEAVE_ENTITLEMENT_BELOW_STATUTORY", "Personel kartındaki yıllık izin hakkı kanuni asgari hakkın altına indirilemez.");
    }
  }
  if (/^HKN-\d+$/i.test(text(current.code))) value.code = upper(current.code);
  const timestamp = nowIso();
  await c.env.DB.prepare(
    `UPDATE hr_monthly_employees SET code=?, full_name=?, department=?, title=?, work_type=?,
       sgk_status=?, status=?, hire_date=?, salary=?, road_allowance=?, bank_payment_type=?,
       bank_amount=?, cash_amount=?, overtime_hourly_base=?, annual_leave_entitlement=?,
       annual_leave_carryover=?, note=?, updated_at=? WHERE id=? AND main_company_id=?`,
  ).bind(value.code || null, value.fullName, value.department, value.title, value.workType, value.sgkStatus, value.status, value.hireDate, value.salary, value.roadAllowance, value.bankPaymentType, value.bankAmount, value.cashAmount, value.overtimeHourlyBase, value.annualLeaveEntitlement, value.annualLeaveCarryover, value.note, timestamp, id, companyId).run();
  const saved = await first(c, "SELECT * FROM hr_monthly_employees WHERE id = ?", [id]);
  await audit(c, { mainCompanyId: companyId, employeeId: id, entityType: "PERSONEL", action: "UPDATE", summary: `${value.fullName} aylık personel kartı güncellendi.`, details: value });
  return okData(c, mapMonthly(saved || current));
}

async function deleteMonthly(c: Context<AppEnv>) {
  const companyId = companyIdOf(c);
  const id = c.req.param("id");
  const current = await first(c, "SELECT * FROM hr_monthly_employees WHERE id = ? AND main_company_id = ?", [id, companyId]);
  if (!current) return error(c, 404, "NOT_FOUND", "Aylık personel bulunamadı.");
  const timestamp = nowIso();
  const effectiveExitDate = hrTodayIstanbul();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE hr_monthly_employees SET status='Pasif', updated_at=? WHERE id=? AND main_company_id=?").bind(timestamp, id, companyId),
    c.env.DB.prepare(`INSERT INTO ik_person_card_settings(employee_id,main_company_id,active_passive,exit_date,updated_at)
      VALUES (?,?,?,?,?)
      ON CONFLICT(employee_id) DO UPDATE SET
        active_passive=excluded.active_passive,
        exit_date=excluded.exit_date,
        updated_at=excluded.updated_at`)
      .bind(id, companyId, "Pasif", effectiveExitDate, timestamp),
  ]);
  const saved = { ...current, status: "Pasif", updated_at: timestamp };
  return okData(c, { ...mapMonthly(saved), exitDate: effectiveExitDate });
}

async function updateLeaveBalances(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const companyId = companyIdOf(c, body);
  const ids = Array.isArray(body.employeeIds) ? body.employeeIds.map(text).filter(Boolean) : [];
  if (!ids.length) return error(c, 400, "EMPLOYEE_REQUIRED", "Güncellenecek personel seçilmedi.");
  const entitlement = number(body.annualLeaveEntitlement ?? body.annualLeaveDays ?? 14);
  const carryover = number(body.annualLeaveCarryover ?? body.previousYearLeave);
  await c.env.DB.batch(ids.map((id) => c.env.DB.prepare("UPDATE hr_monthly_employees SET annual_leave_entitlement=?, annual_leave_carryover=?, updated_at=? WHERE id=? AND main_company_id=?").bind(entitlement, carryover, nowIso(), id, companyId)));
  return okList(c, await monthlyRows(c, companyId));
}

async function listAdjustments(c: Context<AppEnv>) { return okList(c, await adjustmentRows(c)); }
async function listLeaves(c: Context<AppEnv>) { return okList(c, await leaveRows(c)); }
async function listPayrolls(c: Context<AppEnv>) { return okList(c, await payrollRows(c)); }

async function saveAdjustment(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const companyId = companyIdOf(c, body);
  const employeeId = text(body.employeeId || body.personId);
  if (!(await employeeBelongsToCompany(c, employeeId, companyId))) return error(c, 400, "INVALID_EMPLOYEE", "Personel bulunamadı.");
  const id = c.req.param("id") || text(body.id) || crypto.randomUUID();
  const current = c.req.param("id") ? await first(c, "SELECT * FROM hr_monthly_adjustments_v2 WHERE id=? AND employee_id=?", [id, employeeId]) : null;
  if (c.req.param("id") && !current) return error(c, 404, "NOT_FOUND", "Mesai/avans/kesinti kaydı bulunamadı.");
  const date = hrDateOnly(body.date ?? current?.date) || hrDateOnly(nowIso());
  const adjustmentType = text(body.adjustmentType ?? body.type ?? current?.adjustment_type) || "Mesai";
  const hourOrDay = number(body.hourOrDay ?? body.hours ?? current?.hour_or_day);
  const isOvertime = financeKey(adjustmentType).includes("MESAI");
  const multiplier = overtimeMultiplierValue(body.overtimeMultiplier || overtimeMetaFromNote(current?.note).multiplier);
  const amount = isOvertime
    ? await overtimeAmountForEmployee(c, companyId, employeeId, hourOrDay, multiplier)
    : number(body.amount ?? current?.amount);
  if (isOvertime && hourOrDay <= 0) return error(c, 400, "OVERTIME_HOURS_REQUIRED", "Mesai saati sıfırdan büyük olmalıdır.");
  const paymentMethod = isOvertime ? "Bordro" : (text(body.paymentMethod ?? current?.payment_method) || "Elden");
  const payrollEffect = isOvertime ? "Bordroya yansir" : (text(body.payrollEffect ?? current?.payroll_effect) || "Bordrodan düş");
  const note = isOvertime
    ? overtimeStoredNote(body.note ?? body.description ?? overtimeMetaFromNote(current?.note).note, multiplier)
    : (text(body.note ?? body.description ?? overtimeMetaFromNote(current?.note).note) || null);
  const status = text(body.status ?? current?.status) || "DRAFT";
  if (current) await c.env.DB.prepare("UPDATE hr_monthly_adjustments_v2 SET date=?,adjustment_type=?,hour_or_day=?,amount=?,payment_method=?,payroll_effect=?,note=?,status=? WHERE id=?").bind(date, adjustmentType, hourOrDay, amount, paymentMethod, payrollEffect, note, status, id).run();
  else await c.env.DB.prepare("INSERT INTO hr_monthly_adjustments_v2 (id,employee_id,date,adjustment_type,hour_or_day,amount,payment_method,payroll_effect,note,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(id, employeeId, date, adjustmentType, hourOrDay, amount, paymentMethod, payrollEffect, note, status, nowIso()).run();
  const saved = await first(c, "SELECT * FROM hr_monthly_adjustments_v2 WHERE id=?", [id]);
  return okData(c, mapAdjustment(saved || { id, employee_id: employeeId, date, adjustment_type: adjustmentType, hour_or_day: hourOrDay, amount, payment_method: paymentMethod, payroll_effect: payrollEffect, note, status }), current ? 200 : 201);
}

// Referans maaşı veya sabit EK güncellendiğinde bağlı personelin gerçek
// ücret tabanı bordrodan farklı kalmasın; eski hareket tutarlarını değiştirme.
async function currentRealSalary(c: Context<AppEnv>, companyId: string, employeeId: string, movementDate = "") {
  const employee = await first(c, `SELECT salary,road_allowance,overtime_hourly_base
    FROM hr_monthly_employees WHERE id=? AND main_company_id=? LIMIT 1`, [employeeId, companyId]);
  if (!employee) return null;
  const card = await first(c, "SELECT base_employee_id,extra_payment_amount FROM ik_person_card_settings WHERE employee_id=? AND main_company_id=? LIMIT 1", [employeeId, companyId]);
  const referenceId = text(card?.base_employee_id);
  const reference = referenceId
    ? await first(c, "SELECT salary FROM hr_monthly_employees WHERE id=? AND main_company_id=? LIMIT 1", [referenceId, companyId])
    : null;
  const real = resolveReferencePay(employee.salary, reference?.salary, card?.extra_payment_amount, Boolean(referenceId));
  if (movementDate) {
    const period = movementDate.slice(0,7);
    const periodEnd = `${period}-${String(new Date(number(period.slice(0,4)),number(period.slice(5,7)),0).getDate()).padStart(2,"0")}`;
    const [allEmployees, changes] = await Promise.all([monthlyRows(c,companyId), all(c,"SELECT employee_id,field_name,old_value,new_value,effective_date,created_at FROM ik_employee_change_history WHERE main_company_id=? AND effective_date>?",[companyId,periodEnd])]);
    const calc = await personCardCalc(c,companyId,employeeId);
    const projected = projectIkPermanentPlans(allEmployees.map(row=>applyHistoricalEmployeeValues(text(row.id)===employeeId ? {...row,deductionHourlyBase:calc.deductionHourlyBase} : row,changes,periodEnd)));
    const dated = projected.find(row=>text(row.id)===employeeId);
    if (dated) return { ...employee, realSalary: Boolean(dated.baseEmployeeId) ? number(dated.effectiveBaseSalary)+number(dated.effectiveExtra) : number(dated.salary), road_allowance:dated.roadAllowance, overtime_hourly_base:dated.overtimeHourlyBase, datedDeductionHourlyBase:dated.deductionHourlyBase };
  }
  return { ...employee, realSalary: real.actualSalary };
}

async function overtimeAmountForEmployee(c: Context<AppEnv>, companyId: string, employeeId: string, hours: number, multiplierValue: unknown, movementDate = "") {
  const employee = await currentRealSalary(c, companyId, employeeId, movementDate);
  if (!employee) return 0;
  const salary = number(employee.realSalary);
  const divisor = number(employee.overtime_hourly_base) || 225;
  return calculateOvertimeAmount(salary, hours, multiplierValue, divisor);
}

const IK_PERSON_CARD_CALC_SCOPE = "IK_PERSON_CARD_CALC";
const IK_LEAVE_PROFILE_SCOPE = "IK_LEAVE_PROFILE";
const IK_LEAVE_BALANCE_ADJUSTMENT_SCOPE = "IK_LEAVE_BALANCE_ADJUSTMENT";
const IK_LEAVE_CASH_REQUEST_SCOPE = "IK_LEAVE_CASH_REQUEST";

function fullYearsBetween(startValue: unknown, endValue: unknown) {
  const start = hrDateOnly(startValue);
  const end = hrDateOnly(endValue);
  if (!start || !end || end < start) return 0;
  let years = number(end.slice(0, 4)) - number(start.slice(0, 4));
  if (end.slice(5) < start.slice(5)) years -= 1;
  return Math.max(0, years);
}

function anniversaryInYear(dateValue: unknown, year: number) {
  const date = hrDateOnly(dateValue);
  if (!date || !year) return "";
  const month = number(date.slice(5, 7));
  const day = number(date.slice(8, 10));
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return String(year) + "-" + String(month).padStart(2, "0") + "-" + String(Math.min(day, lastDay)).padStart(2, "0");
}

export function calculateStatutoryAnnualLeave(hireDateValue: unknown, birthDateValue: unknown, asOfValue: unknown = hrTodayIstanbul()) {
  const hireDate = hrDateOnly(hireDateValue);
  const birthDate = hrDateOnly(birthDateValue);
  const asOf = hrDateOnly(asOfValue) || hrTodayIstanbul();
  const serviceYears = fullYearsBetween(hireDate, asOf);
  const age = birthDate ? fullYearsBetween(birthDate, asOf) : null;
  let entitlementDays = serviceYears < 1 ? 0 : serviceYears <= 5 ? 14 : serviceYears < 15 ? 20 : 26;
  if (serviceYears >= 1 && age !== null && (age <= 18 || age >= 50)) entitlementDays = Math.max(entitlementDays, 20);
  const anniversaryThisYear = anniversaryInYear(hireDate, number(asOf.slice(0, 4)));
  const nextEntitlementDate = !hireDate ? "" : anniversaryThisYear > asOf
    ? anniversaryThisYear
    : anniversaryInYear(hireDate, number(asOf.slice(0, 4)) + 1);
  return { hireDate, birthDate, asOf, serviceYears, age, entitlementDays, nextEntitlementDate, eligible: serviceYears >= 1 };
}

type LeaveProfile = {
  birthDate: string;
  adjustments: Row[];
  carryoverBasisYear?: string;
  updatedAt?: string;
};

function leaveProfileFileName(companyId: string, employeeId: string) {
  return companyId + ":" + employeeId;
}

function parseLeaveProfile(row: Row | null | undefined): LeaveProfile {
  try {
    const parsed = JSON.parse(text(row?.data) || "{}") as Row;
    return {
      birthDate: hrDateOnly(parsed.birthDate),
      adjustments: Array.isArray(parsed.adjustments) ? parsed.adjustments as Row[] : [],
      carryoverBasisYear: text(parsed.carryoverBasisYear),
      updatedAt: text(parsed.updatedAt || row?.updated_at),
    };
  } catch {
    return { birthDate: "", adjustments: [] };
  }
}

export function calculateAnnualLeaveBalance(input: { entitlement: number; carryover: number; adjustment: number; used: number; planned?: number }) {
  const annualRight = Math.round((input.entitlement + input.carryover + input.adjustment) * 2) / 2;
  const usedDays = Math.round(input.used * 2) / 2;
  const balance = Math.round((annualRight - usedDays) * 2) / 2;
  const plannedDays = Math.round((input.planned || 0) * 2) / 2;
  return { annualRight, usedDays, balance, projectedBalance: Math.round((balance - plannedDays) * 2) / 2, excessDays: Math.max(0, -balance) };
}

export function leaveAdjustmentTotal(profile: LeaveProfile | null | undefined, year = hrTodayIstanbul().slice(0, 4)) {
  // A correction belongs to its recorded year. It must not be re-added in every later year.
  return (profile?.adjustments || [])
    .filter((item) => hrDateOnly(item.date || item.createdAt).startsWith(year))
    .reduce((sum, item) => sum + number(item.days), 0);
}
export function annualLeaveDaysForYear(plan: Row, year: string): number {
  let calculation: Row = {};
  try {
    calculation = typeof plan.calculation_json === "string"
      ? JSON.parse(plan.calculation_json) as Row
      : {};
  } catch {}
  const details = Array.isArray(plan.dayDetails) ? plan.dayDetails : Array.isArray(calculation.dayDetails) ? calculation.dayDetails : null;
  if (details && details.length) {
    return Math.round(details.filter((day: Row) => hrDateOnly(day.date).startsWith(year))
      .reduce((sum: number, day: Row) => sum + number(day.counted), 0) * 2) / 2;
  }
  const start = hrDateOnly(plan.startDate || plan.start_date);
  return start.startsWith(year) ? number(plan.countedDays ?? plan.counted_days ?? plan.day_count) : 0;
}
async function annualUsedForYear(c: Context<AppEnv>, companyId: string, employeeId: string, year: string, excludingPlanId = "") {
  const [managed, legacy] = await Promise.all([
    all(c, `SELECT id,start_date,counted_days,calculation_json FROM ik_leave_plans
      WHERE main_company_id=? AND employee_id=? AND status IN ('APPROVED','TAKEN') AND id<>?`,
      [companyId,employeeId,excludingPlanId]),
    all(c, `SELECT l.start_date,l.day_count,l.record_type FROM hr_leave_records_v2 l
      JOIN hr_monthly_employees e ON e.id=l.employee_id
      WHERE e.main_company_id=? AND l.employee_id=?
      AND (l.document_path IS NULL OR l.document_path NOT LIKE 'ik-leave-plan:%')`,
      [companyId,employeeId]),
  ]);
  return Math.round((managed.reduce((total, row) => total + annualLeaveDaysForYear(row, year), 0)
    + legacy.filter((row) => financeKey(row.record_type).includes("YILLIK")).reduce((total, row) => total + annualLeaveDaysForYear(row, year), 0)) * 2) / 2;
}

function parseLeaveAdjustment(row: Row | null | undefined): Row | null {
  try {
    const parsed = JSON.parse(text(row?.data) || "{}") as Row;
    const employeeId = text(parsed.employeeId);
    if (!employeeId) return null;
    return {
      id: text(parsed.id || row?.id),
      employeeId,
      date: hrDateOnly(parsed.date),
      days: number(parsed.days),
      reason: text(parsed.reason),
      actor: text(parsed.actor),
      createdAt: text(parsed.createdAt || row?.created_at),
    };
  } catch {
    return null;
  }
}

async function leaveAdjustmentRows(c: Context<AppEnv>, companyId: string, employeeId = ""): Promise<Row[]> {
  const prefix = employeeId ? companyId + ":" + employeeId + ":%" : companyId + ":%";
  const rows = await all(
    c,
    "SELECT id,file_name,data,created_at FROM json_store WHERE scope=? AND main_company_slug=? AND file_name LIKE ? ORDER BY created_at ASC",
    [IK_LEAVE_BALANCE_ADJUSTMENT_SCOPE, companyId, prefix],
  ).catch(() => []);
  return rows.map(parseLeaveAdjustment).filter(Boolean) as Row[];
}

async function leaveProfile(c: Context<AppEnv>, companyId: string, employeeId: string): Promise<LeaveProfile> {
  const [row, adjustmentRows] = await Promise.all([
    first(c, "SELECT data,updated_at FROM json_store WHERE scope=? AND main_company_slug=? AND file_name=? LIMIT 1", [IK_LEAVE_PROFILE_SCOPE, companyId, leaveProfileFileName(companyId, employeeId)]).catch(() => null),
    leaveAdjustmentRows(c, companyId, employeeId),
  ]);
  const profile = parseLeaveProfile(row);
  profile.adjustments = [...profile.adjustments, ...adjustmentRows].sort((a, b) => text(a.createdAt).localeCompare(text(b.createdAt)));
  return profile;
}

async function leaveProfileMap(c: Context<AppEnv>, companyId: string): Promise<Map<string, LeaveProfile>> {
  const [rows, adjustmentRows] = await Promise.all([
    all(c, "SELECT file_name,data,updated_at FROM json_store WHERE scope=? AND main_company_slug=? AND file_name LIKE ?", [IK_LEAVE_PROFILE_SCOPE, companyId, companyId + ":%"]).catch(() => []),
    leaveAdjustmentRows(c, companyId),
  ]);
  const prefix = companyId + ":";
  const result = new Map<string, LeaveProfile>();
  for (const row of rows) {
    const fileName = text(row.file_name);
    if (!fileName.startsWith(prefix)) continue;
    result.set(fileName.slice(prefix.length), parseLeaveProfile(row));
  }
  for (const adjustment of adjustmentRows) {
    const employeeId = text(adjustment.employeeId);
    if (!employeeId) continue;
    const profile = result.get(employeeId) || { birthDate: "", adjustments: [] };
    profile.adjustments.push(adjustment);
    profile.adjustments.sort((a, b) => text(a.createdAt).localeCompare(text(b.createdAt)));
    result.set(employeeId, profile);
  }
  return result;
}

async function leaveCashRequests(c: Context<AppEnv>, companyId: string): Promise<Row[]> {
  const rows = await all(c, "SELECT id,file_name,data,created_at,updated_at FROM json_store WHERE scope=? AND main_company_slug=? ORDER BY updated_at DESC", [IK_LEAVE_CASH_REQUEST_SCOPE, companyId]).catch(() => []);
  return rows.map((row) => {
    try {
      const parsed = JSON.parse(text(row.data) || "{}") as Row;
      return { ...parsed, id: text(parsed.id || row.id), createdAt: parsed.createdAt || row.created_at, updatedAt: parsed.updatedAt || row.updated_at };
    } catch {
      return null;
    }
  }).filter(Boolean) as Row[];
}

type PersonCardCalc = {
  deductionHourlyBase: number;
};

type AbsenceDeductionResult = {
  hours: number;
  deductionDivisor: number;
  salaryHourly: number;
  salaryCut: number;
  roadDaily: number;
  roadCut: number;
  total: number;
};

function personCardCalcFileName(companyId: string, employeeId: string) {
  return `${companyId}:${employeeId}`;
}

function parsePersonCardCalc(row: Row | null | undefined): PersonCardCalc {
  try {
    const parsed = JSON.parse(text(row?.data) || "{}") as Row;
    return { deductionHourlyBase: number(parsed.deductionHourlyBase) || 300 };
  } catch {
    return { deductionHourlyBase: 300 };
  }
}

async function personCardCalc(c: Context<AppEnv>, companyId: string, employeeId: string): Promise<PersonCardCalc> {
  const row = await first(c, "SELECT data FROM json_store WHERE scope=? AND file_name=? LIMIT 1", [IK_PERSON_CARD_CALC_SCOPE, personCardCalcFileName(companyId, employeeId)]);
  return parsePersonCardCalc(row);
}

function personCardCalcStatement(c: Context<AppEnv>, companyId: string, employeeId: string, deductionHourlyBase: number, timestamp: string) {
  const fileName = personCardCalcFileName(companyId, employeeId);
  const id = `ik-person-card-calc:${companyId}:${employeeId}`;
  const data = JSON.stringify({ deductionHourlyBase, updatedAt: timestamp });
  return c.env.DB.prepare(`INSERT INTO json_store (id,scope,main_company_slug,file_name,data,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET scope=excluded.scope,main_company_slug=excluded.main_company_slug,file_name=excluded.file_name,data=excluded.data,updated_at=excluded.updated_at`)
    .bind(id, IK_PERSON_CARD_CALC_SCOPE, null, fileName, data, timestamp, timestamp);
}

async function absenceDeductionForEmployee(c: Context<AppEnv>, companyId: string, employeeId: string, mode: "DAY" | "HOUR", hoursValue: unknown, movementDate = ""): Promise<AbsenceDeductionResult> {
  const employee = await currentRealSalary(c, companyId, employeeId, movementDate);
  if (!employee) return { hours: 0, deductionDivisor: 300, salaryHourly: 0, salaryCut: 0, roadDaily: 0, roadCut: 0, total: 0 };
  const salary = Math.max(0, number(employee.realSalary));
  const road = Math.max(0, number(employee.road_allowance));
  const calc = await personCardCalc(c, companyId, employeeId);
  const deductionDivisor = number(employee.datedDeductionHourlyBase ?? calc.deductionHourlyBase) || 300;
  const salaryDaily = Math.round((salary / 30) * 100) / 100;
  const roadDaily = Math.round((road / 30) * 100) / 100;
  if (mode === "DAY") {
    return { hours: 10, deductionDivisor, salaryHourly: Math.round((salary / deductionDivisor) * 100) / 100, salaryCut: salaryDaily, roadDaily, roadCut: roadDaily, total: Math.round((salaryDaily + roadDaily) * 100) / 100 };
  }
  const hours = Math.max(0, Math.min(number(hoursValue), 10));
  const salaryHourly = Math.round((salary / deductionDivisor) * 100) / 100;
  const salaryCut = Math.round((salaryHourly * hours) * 100) / 100;
  const roadCut = hours >= 10 ? roadDaily : 0;
  return { hours, deductionDivisor, salaryHourly, salaryCut, roadDaily, roadCut, total: Math.round((salaryCut + roadCut) * 100) / 100 };
}

async function saveAdvancedFinance(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const companyId = companyIdOf(c, body);
  const adjustmentType = text(body.adjustmentType || body.type) || "Avans";
  const isBulkAdvance = upper(adjustmentType).includes("TOPLU") && upper(adjustmentType).includes("AVANS");
  const singleEmployeeId = text(body.employeeId);
  if (!isBulkAdvance && Array.isArray(body.employeeIds) && body.employeeIds.length) {
    return error(c, 400, "SINGLE_EMPLOYEE_ONLY", "Tekli avans/kesinti/mesai işleminde yalnız employeeId kullanılmalıdır.");
  }
  const employeeIds: string[] = isBulkAdvance && Array.isArray(body.employeeIds)
    ? [...new Set(body.employeeIds.map((value: unknown) => text(value)).filter(Boolean))]
    : [singleEmployeeId].filter(Boolean);
  if (!employeeIds.length) return error(c, 400, "EMPLOYEE_REQUIRED", isBulkAdvance ? "Toplu işlem için employeeIds zorunludur." : "Tekli işlem için employeeId zorunludur.");
  const valid = await all(c, `SELECT e.id,e.hire_date,s.exit_date FROM hr_monthly_employees e LEFT JOIN ik_person_card_settings s ON s.employee_id=e.id AND s.main_company_id=e.main_company_id WHERE e.main_company_id=? AND e.id IN (${employeeIds.map(() => "?").join(",")})`, [companyId, ...employeeIds]);
  if (valid.length !== employeeIds.length) return error(c, 400, "INVALID_EMPLOYEE", "Başka firmaya ait veya geçersiz personel var.");

  const date = hrDateOnly(body.date) || hrTodayIstanbul();
  const invalidEmployment = valid.find((row) => {
    const hire = hrDateOnly(row.hire_date);
    const exit = hrDateOnly(row.exit_date);
    return (hire && date < hire) || (exit && date > exit);
  });
  if (invalidEmployment) return error(c, 409, "FINANCE_OUTSIDE_EMPLOYMENT", "Mesai/avans/kesinti tarihi personelin çalışma dönemi dışında olamaz.");
  const dateYear = number(date.slice(0, 4));
  const dateMonth = number(date.slice(5, 7));
  const financeLock = await rejectAdvancedPeriodLocked(c, companyId, dateYear, dateMonth);
  if (financeLock) return financeLock;
  const paidFinance = await rejectIkPaidFinance(c, companyId, employeeIds, date);
  if (paidFinance) return paidFinance;
  const hourOrDay = number(body.hourOrDay || body.hours);
  const typeUpper = upper(adjustmentType);
  const isOvertime = typeUpper.includes("MESAI");
  const isAbsenceDay = (typeUpper.includes("EKSIK") || typeUpper.includes("EKSİK")) && (typeUpper.includes("GUN") || typeUpper.includes("GÜN"));
  const isAbsenceHour = (typeUpper.includes("EKSIK") || typeUpper.includes("EKSİK")) && typeUpper.includes("SAAT");
  const isAbsence = isAbsenceDay || isAbsenceHour || typeUpper.includes("DEVAMSIZ") || typeUpper.includes("GELMEDI") || typeUpper.includes("GELMEDİ");
  const absenceMode: "DAY" | "HOUR" = isAbsenceDay || typeUpper.includes("DEVAMSIZ") || typeUpper.includes("GELMEDI") || typeUpper.includes("GELMEDİ") ? "DAY" : "HOUR";
  if (isOvertime && hourOrDay <= 0) return error(c, 400, "OVERTIME_HOURS_REQUIRED", "Mesai saati sıfırdan büyük olmalıdır.");
  if (isAbsence && absenceMode === "HOUR" && (hourOrDay <= 0 || hourOrDay > 10)) return error(c, 400, "ABSENCE_HOURS_INVALID", "Eksik saat 0 dan büyük ve en fazla 10 saat olmalıdır.");
  let amount = number(body.amount);
  if (!isOvertime && !isAbsence && amount <= 0 && hourOrDay <= 0) return error(c, 400, "AMOUNT_REQUIRED", "Tutar veya süre sıfırdan büyük olmalıdır.");

  const paymentMethod = text(body.paymentMethod) || (isOvertime ? "Bordro" : "Elden");
  const payrollEffect = text(body.payrollEffect) || (isOvertime ? "Bordroya yansir" : "Bordrodan düş");
  const status = text(body.status) || "APPROVED";
  const multiplier = overtimeMultiplierValue(body.overtimeMultiplier);
  const statements: D1PreparedStatement[] = [];
  const clientMutationId = text(body.clientMutationId);
  if (clientMutationId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clientMutationId)) return error(c,400,"IK_MUTATION_ID_INVALID","Geçersiz işlem kimliği.");
  const auditId = clientMutationId ? await financeMutationAuditId(companyId,clientMutationId) : crypto.randomUUID();
  const alreadyRecorded = () => first(c,"SELECT id FROM hr_monthly_audit_logs WHERE id=? AND main_company_id=?",[auditId,companyId]);
  if (await alreadyRecorded()) return error(c,409,"IK_MUTATION_ALREADY_RECORDED","Bu hareket işlemi daha önce kaydedildi. Tekrar göndermeyin; listeyi yenileyin.");

  for (const employeeId of employeeIds) {
    const absence: AbsenceDeductionResult | null = isAbsence
      ? await absenceDeductionForEmployee(c, companyId, employeeId, absenceMode, hourOrDay, date)
      : null;
    const rowAmount = isOvertime
      ? await overtimeAmountForEmployee(c, companyId, employeeId, hourOrDay, multiplier, date)
      : isAbsence ? number(absence?.total) : amount;
    if (rowAmount <= 0) return error(c, 400, "AMOUNT_REQUIRED", "Hesaplanan tutar sıfırdan büyük olmalıdır.");
    const storedHourOrDay = isAbsence && absenceMode === "DAY" ? 1 : hourOrDay;
    const rowNote = isOvertime
      ? overtimeStoredNote(body.note || body.reason, multiplier)
      : isAbsence
        ? [absenceMode === "DAY"
            ? `1 gün eksik · Maaş/30: ${number(absence?.salaryCut).toFixed(2)} · Yol/30: ${number(absence?.roadCut).toFixed(2)}`
            : `Eksik saat: ${number(absence?.hours)}/10 · Kesinti böleni: ${number(absence?.deductionDivisor)} · Maaş kesintisi: ${number(absence?.salaryCut).toFixed(2)} · Yol kesintisi: ${number(absence?.roadCut).toFixed(2)}`,
          text(body.note || body.reason)].filter(Boolean).join(" · ")
        : (text(body.note || body.reason) || null);
    statements.push(c.env.DB.prepare("INSERT INTO hr_monthly_adjustments_v2 (id,employee_id,date,adjustment_type,hour_or_day,amount,payment_method,payroll_effect,note,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
      .bind(crypto.randomUUID(), employeeId, date, adjustmentType, storedHourOrDay, rowAmount, isOvertime ? "Bordro" : paymentMethod, isOvertime || isAbsence ? "Bordroya yansir" : payrollEffect, rowNote, status, nowIso()));
  }
  const savedCount = statements.length;
  statements.push(ikAuditStatement(c, {
    id: auditId,
    mainCompanyId: companyId,
    period: date.slice(0, 7),
    employeeId: employeeIds.length === 1 ? employeeIds[0] : undefined,
    entityType: "HAREKET",
    action: "FINANCE_CREATE",
    summary: `${adjustmentType} kaydı eklendi.`,
    details: { employeeIds, adjustmentType, date, hourOrDay, amount, paymentMethod, payrollEffect },
  }));
  statements.unshift(financePeriodGuard(c.env.DB,companyId,date,employeeIds));
  try { await c.env.DB.batch(statements); }
  catch (cause) {
    if (await alreadyRecorded()) return error(c,409,"IK_MUTATION_ALREADY_RECORDED","Bu hareket işlemi daha önce kaydedildi. Listeyi yenileyin.");
    if (isIkGuardConflict(cause)) return error(c,409,"IK_FINANCE_PERIOD_CHANGED","Dönem veya ödeme durumu değişti. Hiçbir hareket yazılmadı; listeyi yenileyin.");
    throw cause;
  }
  return okData(c, { savedCount, employeeIds, adjustmentType, overtimeMultiplier: isOvertime ? multiplier : undefined });
}

async function updateAdvancedFinance(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const id = text(body.id);
  const companyId = companyIdOf(c, body);
  const current = await first(c, "SELECT a.* FROM hr_monthly_adjustments_v2 a JOIN hr_monthly_employees e ON e.id=a.employee_id WHERE a.id=? AND e.main_company_id=?", [id, companyId]);
  if (!current) return error(c, 404, "NOT_FOUND", "Mesai/avans/kesinti kaydı bulunamadı.");
  if (Array.isArray(body.employeeIds) && body.employeeIds.length) {
    return error(c, 400, "SINGLE_EMPLOYEE_ONLY", "Hareket güncellemesinde yalnız employeeId kullanılmalıdır.");
  }
  const employeeId = text(body.employeeId || current.employee_id);
  const valid = await first(c, `SELECT e.id,e.hire_date,s.exit_date FROM hr_monthly_employees e LEFT JOIN ik_person_card_settings s ON s.employee_id=e.id AND s.main_company_id=e.main_company_id WHERE e.id=? AND e.main_company_id=? LIMIT 1`, [employeeId, companyId]);
  if (!valid) return error(c, 400, "INVALID_EMPLOYEE", "Başka firmaya ait veya geçersiz personel var.");

  const targetDate = hrDateOnly(body.date || current.date);
  const validHire = hrDateOnly(valid.hire_date);
  const validExit = hrDateOnly(valid.exit_date);
  if ((validHire && targetDate < validHire) || (validExit && targetDate > validExit)) {
    return error(c, 409, "FINANCE_OUTSIDE_EMPLOYMENT", "Mesai/avans/kesinti tarihi personelin çalışma dönemi dışında olamaz.");
  }
  const updateLock = await rejectAdvancedPeriodLocked(c, companyId, number(targetDate.slice(0, 4)), number(targetDate.slice(5, 7)));
  if (updateLock) return updateLock;
  const sourceDate = hrDateOnly(current.date);
  const sourceLock = await rejectIkLockedRange(c, companyId, sourceDate, sourceDate);
  if (sourceLock) return sourceLock;
  const sourcePaid = await rejectIkPaidFinance(c, companyId, [text(current.employee_id)], sourceDate);
  if (sourcePaid) return sourcePaid;
  const targetPaid = await rejectIkPaidFinance(c, companyId, [employeeId], targetDate);
  if (targetPaid) return targetPaid;

  const adjustmentType = text(body.adjustmentType || body.type || current.adjustment_type);
  const typeUpper = upper(adjustmentType);
  const isOvertime = typeUpper.includes("MESAI");
  const isAbsenceDay = (typeUpper.includes("EKSIK") || typeUpper.includes("EKSİK")) && (typeUpper.includes("GUN") || typeUpper.includes("GÜN"));
  const isAbsenceHour = (typeUpper.includes("EKSIK") || typeUpper.includes("EKSİK")) && typeUpper.includes("SAAT");
  const isAbsence = isAbsenceDay || isAbsenceHour || typeUpper.includes("DEVAMSIZ") || typeUpper.includes("GELMEDI") || typeUpper.includes("GELMEDİ");
  const absenceMode: "DAY" | "HOUR" = isAbsenceDay || typeUpper.includes("DEVAMSIZ") || typeUpper.includes("GELMEDI") || typeUpper.includes("GELMEDİ") ? "DAY" : "HOUR";
  const hourOrDay = number(body.hourOrDay ?? body.hours ?? current.hour_or_day);
  const multiplier = overtimeMultiplierValue(body.overtimeMultiplier || overtimeMetaFromNote(current.note).multiplier);
  if (isOvertime && hourOrDay <= 0) return error(c, 400, "OVERTIME_HOURS_REQUIRED", "Mesai saati sıfırdan büyük olmalıdır.");
  if (isAbsence && absenceMode === "HOUR" && (hourOrDay <= 0 || hourOrDay > 10)) return error(c, 400, "ABSENCE_HOURS_INVALID", "Eksik saat 0 dan büyük ve en fazla 10 saat olmalıdır.");
  const absence: AbsenceDeductionResult | null = isAbsence
    ? await absenceDeductionForEmployee(c, companyId, employeeId, absenceMode, hourOrDay, targetDate)
    : null;
  const amount = isOvertime
    ? await overtimeAmountForEmployee(c, companyId, employeeId, hourOrDay, multiplier, targetDate)
    : isAbsence ? number(absence?.total) : number(body.amount ?? current.amount);
  if (amount <= 0) return error(c, 400, "AMOUNT_REQUIRED", "Tutar sıfırdan büyük olmalıdır.");

  const note = isOvertime
    ? overtimeStoredNote(body.note ?? overtimeMetaFromNote(current.note).note, multiplier)
    : isAbsence
      ? [absenceMode === "DAY"
          ? `1 gün eksik · Maaş/30: ${number(absence?.salaryCut).toFixed(2)} · Yol/30: ${number(absence?.roadCut).toFixed(2)}`
          : `Eksik saat: ${number(absence?.hours)}/10 · Kesinti böleni: ${number(absence?.deductionDivisor)} · Maaş kesintisi: ${number(absence?.salaryCut).toFixed(2)} · Yol kesintisi: ${number(absence?.roadCut).toFixed(2)}`,
        text(body.note ?? overtimeMetaFromNote(current.note).note)].filter(Boolean).join(" · ")
      : (text(body.note ?? overtimeMetaFromNote(current.note).note) || null);
  const next = {
    ...current, employee_id:employeeId, date:targetDate, adjustment_type:adjustmentType,
    hour_or_day:isAbsence && absenceMode === "DAY" ? 1 : hourOrDay, amount,
    payment_method:isOvertime ? "Bordro" : (text(body.paymentMethod || current.payment_method) || "Elden"),
    payroll_effect:isOvertime || isAbsence ? "Bordroya yansir" : text(body.payrollEffect || current.payroll_effect),
    note, status:text(body.status || current.status),
  };
  try { await c.env.DB.batch([
    financeSnapshotGuard(c.env.DB,companyId,current),
    financePeriodGuard(c.env.DB,companyId,sourceDate,[text(current.employee_id)]),
    financePeriodGuard(c.env.DB,companyId,targetDate,[employeeId]),
    c.env.DB.prepare("UPDATE hr_monthly_adjustments_v2 SET employee_id=?,date=?,adjustment_type=?,hour_or_day=?,amount=?,payment_method=?,payroll_effect=?,note=?,status=? WHERE id=?")
      .bind(next.employee_id,next.date,next.adjustment_type,next.hour_or_day,next.amount,next.payment_method,next.payroll_effect,next.note,next.status,id),
    ikAuditStatement(c, {
      mainCompanyId:companyId,period:targetDate.slice(0,7),employeeId,entityType:"HAREKET",
      action:"FINANCE_UPDATE",summary:`${adjustmentType} kaydı düzenlendi.`,details:{id,before:mapAdjustment(current),after:mapAdjustment(next)},
    }),
  ]); } catch (cause) {
    if (isIkGuardConflict(cause)) return error(c,409,"IK_FINANCE_SOURCE_CHANGED","Hareket veya dönem başka oturumda değişti. Kayıt yazılmadı; listeyi yenileyin.");
    throw cause;
  }
  const saved = await first(c, "SELECT * FROM hr_monthly_adjustments_v2 WHERE id=?", [id]);
  if (!saved) return error(c,409,"FINANCE_READBACK_MISSING","Hareket kaydı doğrulanamadı. Listeyi yenileyin.");
  return okData(c,mapAdjustment(saved));
}

async function deleteAdvancedFinance(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const id = text(body.id);
  const companyId = companyIdOf(c, body);
  const current = await first(c, "SELECT a.* FROM hr_monthly_adjustments_v2 a JOIN hr_monthly_employees e ON e.id=a.employee_id WHERE a.id=? AND e.main_company_id=?", [id, companyId]);
  if (!current) return error(c, 404, "NOT_FOUND", "Mesai/avans/kesinti kaydı bulunamadı.");
  const deleteDate = hrDateOnly(current.date);
  const deleteLock = await rejectAdvancedPeriodLocked(c, companyId, number(deleteDate.slice(0, 4)), number(deleteDate.slice(5, 7)));
  if (deleteLock) return deleteLock;
  const paidFinance = await rejectIkPaidFinance(c, companyId, [text(current.employee_id)], deleteDate);
  if (paidFinance) return paidFinance;
  try { await c.env.DB.batch([
    financeSnapshotGuard(c.env.DB,companyId,current),
    financePeriodGuard(c.env.DB,companyId,deleteDate,[text(current.employee_id)]),
    c.env.DB.prepare("DELETE FROM hr_monthly_adjustments_v2 WHERE id=?").bind(id),
    ikAuditStatement(c, {
    mainCompanyId: companyId,
    period: deleteDate.slice(0, 7),
    employeeId: text(current.employee_id),
    entityType: "HAREKET",
    action: "FINANCE_DELETE",
    summary: `${text(current.adjustment_type)} kaydı silindi.`,
    details: { id, adjustmentType: text(current.adjustment_type), amount: number(current.amount), date: deleteDate },
    }),
  ]); } catch (cause) {
    if (isIkGuardConflict(cause)) return error(c,409,"IK_FINANCE_SOURCE_CHANGED","Hareket veya dönem değişti; silme yapılmadı. Listeyi yenileyin.");
    throw cause;
  }
  return okData(c, { id, deleted: true });
}

async function deleteAdjustment(c: Context<AppEnv>) {
  const id = c.req.param("id");
  const companyId = companyIdOf(c);
  const row = await first(c, "SELECT a.* FROM hr_monthly_adjustments_v2 a JOIN hr_monthly_employees e ON e.id=a.employee_id WHERE a.id=? AND e.main_company_id=?", [id, companyId]);
  if (!row) return error(c, 404, "NOT_FOUND", "Mesai/avans/kesinti kaydı bulunamadı.");
  await c.env.DB.prepare("DELETE FROM hr_monthly_adjustments_v2 WHERE id=?").bind(id).run();
  return okData(c, { id, deleted: true });
}

async function saveLeave(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const companyId = companyIdOf(c, body);
  const employeeId = text(body.employeeId || body.personId);
  if (!(await employeeBelongsToCompany(c, employeeId, companyId))) return error(c, 400, "INVALID_EMPLOYEE", "Personel bulunamadı.");
  const id = c.req.param("id") || text(body.id) || crypto.randomUUID();
  const current = c.req.param("id") ? await first(c, "SELECT * FROM hr_leave_records_v2 WHERE id=? AND employee_id=?", [id, employeeId]) : null;
  if (c.req.param("id") && !current) return error(c, 404, "NOT_FOUND", "İzin kaydı bulunamadı.");
  const recordType = text(body.recordType ?? body.type ?? current?.record_type) || "Yıllık izin";
  const effectType = text(body.effectType ?? body.effect ?? current?.effect_type) || "Yıllık izinden düş";
  const startDate = hrDateOnly(body.startDate ?? body.start ?? current?.start_date);
  const endDate = hrDateOnly(body.endDate ?? body.end ?? current?.end_date);
  if (!startDate || !endDate) return error(c, 400, "DATE_REQUIRED", "İzin başlangıç ve bitiş tarihi zorunludur.");
  const leaveLock = await rejectAdvancedPeriodLocked(c, companyId, number(startDate.slice(0, 4)), number(startDate.slice(5, 7)));
  if (leaveLock) return leaveLock;
  const dayCount = number(body.dayCount ?? body.days ?? current?.day_count) || 1;
  const documentPath = text(body.documentPath ?? body.document ?? current?.document_path) || null;
  const note = text(body.note ?? body.description ?? current?.note) || null;
  if (current) await c.env.DB.prepare("UPDATE hr_leave_records_v2 SET record_type=?,effect_type=?,start_date=?,end_date=?,day_count=?,document_path=?,note=? WHERE id=?").bind(recordType, effectType, startDate, endDate, dayCount, documentPath, note, id).run();
  else await c.env.DB.prepare("INSERT INTO hr_leave_records_v2 (id,employee_id,record_type,effect_type,start_date,end_date,day_count,document_path,note,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)").bind(id, employeeId, recordType, effectType, startDate, endDate, dayCount, documentPath, note, nowIso()).run();
  const saved = await first(c, "SELECT * FROM hr_leave_records_v2 WHERE id=?", [id]);
  return okData(c, mapLeave(saved || { id, employee_id: employeeId, record_type: recordType, effect_type: effectType, start_date: startDate, end_date: endDate, day_count: dayCount, document_path: documentPath, note }), current ? 200 : 201);
}

async function deleteLeave(c: Context<AppEnv>) {
  const id = c.req.param("id");
  const companyId = companyIdOf(c);
  const row = await first(c, "SELECT l.* FROM hr_leave_records_v2 l JOIN hr_monthly_employees e ON e.id=l.employee_id WHERE l.id=? AND e.main_company_id=?", [id, companyId]);
  if (!row) return error(c, 404, "NOT_FOUND", "İzin kaydı bulunamadı.");
  const leaveDate = hrDateOnly(row.start_date);
  const leaveLock = await rejectAdvancedPeriodLocked(c, companyId, number(leaveDate.slice(0, 4)), number(leaveDate.slice(5, 7)));
  if (leaveLock) return leaveLock;
  await c.env.DB.prepare("DELETE FROM hr_leave_records_v2 WHERE id=?").bind(id).run();
  return okData(c, { id, deleted: true });
}

async function salaryContracts(c: Context<AppEnv>) {
  const employeeId = text(c.req.param("id"));
  if (!(await employeeBelongsToCompany(c, employeeId, companyIdOf(c)))) return error(c, 404, "NOT_FOUND", "Personel bulunamadı.");
  const rows = await all(c, "SELECT * FROM hr_salary_contracts WHERE employee_id=? ORDER BY effective_date DESC", [employeeId]);
  return okList(c, rows.map((row) => ({ id: text(row.id), employeeId, salary: number(row.salary), roadAllowance: number(row.road_allowance), bankPaymentType: text(row.bank_payment_type), bankAmount: number(row.bank_amount), cashAmount: number(row.cash_amount), contractType: text(row.contract_type), contractStart: hrDateOnly(row.contract_start), contractEnd: hrDateOnly(row.contract_end), effectiveDate: hrDateOnly(row.effective_date), note: text(row.note), createdAt: row.created_at })));
}

async function createSalaryContract(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const employeeId = text(c.req.param("id"));
  if (!(await employeeBelongsToCompany(c, employeeId, companyIdOf(c, body)))) return error(c, 404, "NOT_FOUND", "Personel bulunamadı.");
  const id = text(body.id) || crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO hr_salary_contracts (id,employee_id,salary,road_allowance,bank_payment_type,bank_amount,cash_amount,contract_type,contract_start,contract_end,effective_date,note,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(id, employeeId, number(body.salary), number(body.roadAllowance), text(body.bankPaymentType) || "BANK_CASH", number(body.bankAmount), number(body.cashAmount), text(body.contractType) || null, hrDateOnly(body.contractStart || body.contractStartDate), hrDateOnly(body.contractEnd || body.contractEndDate) || null, hrDateOnly(body.effectiveDate), text(body.note) || null, nowIso()).run();
  const row = await first(c, "SELECT * FROM hr_salary_contracts WHERE id=?", [id]);
  return okData(c, row || { id, employeeId }, 201);
}

export function employmentStateAtPeriod(employee: Row, card: Row, period: string) {
  const year = number(period.slice(0, 4));
  const month = number(period.slice(5, 7));
  if (!year || month < 1 || month > 12) return "INVALID_PERIOD";
  const periodStart = `${period}-01`;
  const periodEnd = `${period}-${String(new Date(year, month, 0).getDate()).padStart(2, "0")}`;
  const hireDate = hrDateOnly(employee.hireDate || employee.startDate || employee.hire_date);
  const exitDate = hrDateOnly(card.exit_date || employee.exitDate || employee.exit_date);
  const currentStatus = upper(`${text(card.active_passive)} ${text(employee.status)}`);

  if (!hireDate) return "MISSING_HIRE_DATE";
  if (exitDate && exitDate < hireDate) return "INVALID_LIFECYCLE";
  if (hireDate > periodEnd) return "NOT_STARTED";
  if (exitDate && exitDate < periodStart) return "EXITED";
  if (currentStatus.includes("PAS") && !exitDate) return "MISSING_EXIT_DATE";
  if (hireDate.startsWith(period) && exitDate?.startsWith(period)) return "ENTERED_EXITED";
  if (hireDate.startsWith(period)) return "NEW_HIRE";
  if (exitDate?.startsWith(period)) return "EXIT_MONTH";
  return "ACTIVE";
}

export function suggestedSgkDaysAtPeriod(employee: Row, card: Row, period: string, sgkCovered = true) {
  if (!sgkCovered) return 0;
  const year = number(period.slice(0, 4));
  const month = number(period.slice(5, 7));
  if (!year || month < 1 || month > 12) return null;
  const periodStart = `${period}-01`;
  const periodEnd = `${period}-${String(new Date(year, month, 0).getDate()).padStart(2, "0")}`;
  const hireDate = hrDateOnly(employee.hireDate || employee.startDate || employee.hire_date);
  const exitDate = hrDateOnly(card.exit_date || employee.exitDate || employee.exit_date);
  if (!hireDate || (exitDate && exitDate < hireDate)) return null;
  if (hireDate > periodEnd || (exitDate && exitDate < periodStart)) return 0;
  const coverageStart = hireDate > periodStart ? hireDate : periodStart;
  const coverageEnd = exitDate && exitDate < periodEnd ? exitDate : periodEnd;
  if (coverageStart > coverageEnd) return 0;
  if (coverageStart === periodStart && coverageEnd === periodEnd) return 30;
  const startMs = Date.parse(`${coverageStart}T00:00:00Z`);
  const endMs = Date.parse(`${coverageEnd}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  return Math.max(0, Math.min(30, Math.floor((endMs - startMs) / 86_400_000) + 1));
}

export function advancedEmployeeVisible(employee: Row, card: Row, period: string) {
  if (card.payroll_included !== undefined && card.payroll_included !== null && !flag(card.payroll_included)) return false;
  return ["ACTIVE", "NEW_HIRE", "EXIT_MONTH", "ENTERED_EXITED", "MISSING_HIRE_DATE", "MISSING_EXIT_DATE"].includes(employmentStateAtPeriod(employee, card, period));
}

const HISTORICAL_PAYROLL_FIELDS = new Set([
  "salary",
  "roadAllowance",
  "paymentChannel",
  "bankPaymentType",
  "bankAmount",
  "cashAmount",
  "overtimeBaseHours",
  "overtimeHourlyBase",
  "deductionHourlyBase",
  "extraPaymentAmount",
  "baseEmployeeId",
]);

export function applyHistoricalEmployeeValues(employee: Row, changeRows: Row[] = [], periodEnd = "") {
  if (!periodEnd) return { ...employee };
  const result: Row = { ...employee };
  const own = changeRows
    .filter((row) => text(row.employee_id || row.employeeId) === text(employee.id))
    .filter((row) => hrDateOnly(row.effective_date || row.effectiveDate) > periodEnd)
    .sort((a, b) => {
      const byDate = hrDateOnly(b.effective_date || b.effectiveDate).localeCompare(hrDateOnly(a.effective_date || a.effectiveDate));
      if (byDate) return byDate;
      return text(b.created_at || b.createdAt).localeCompare(text(a.created_at || a.createdAt));
    });
  for (const row of own) {
    const field = text(row.field_name || row.fieldName);
    if (!HISTORICAL_PAYROLL_FIELDS.has(field)) continue;
    const oldValue = row.old_value ?? row.oldValue;
    if (["salary", "roadAllowance", "bankAmount", "cashAmount", "overtimeBaseHours", "overtimeHourlyBase", "deductionHourlyBase"].includes(field)) {
      result[field] = number(oldValue);
      if (field === "overtimeBaseHours") result.overtimeHourlyBase = number(oldValue) || 225;
      if (field === "overtimeHourlyBase") result.overtimeBaseHours = number(oldValue) || 225;
      continue;
    }
    if (field === "paymentChannel" || field === "bankPaymentType") {
      const paymentType = text(oldValue) || "Banka + Elden";
      result.paymentChannel = paymentType;
      result.bankPaymentType = paymentType;
      result.paymentType = paymentType;
    }
    if (field === "extraPaymentAmount") result.extraPaymentAmount = number(oldValue);
    if (field === "baseEmployeeId") result.baseEmployeeId = text(oldValue);
  }
  return result;
}

async function advancedSyncState(c: Context<AppEnv>) {
  const companyId = companyIdOf(c);
  const probes: Array<{ key: string; sql: string; values: unknown[] }> = [
    { key: "employee", sql: "SELECT MAX(COALESCE(updated_at,created_at,'')) AS stamp,COUNT(*) AS count FROM hr_monthly_employees WHERE main_company_id=?", values: [companyId] },
    { key: "card", sql: "SELECT MAX(COALESCE(updated_at,'')) AS stamp,COUNT(*) AS count FROM ik_person_card_settings WHERE main_company_id=?", values: [companyId] },
    { key: "history", sql: "SELECT MAX(COALESCE(created_at,'')) AS stamp,COUNT(*) AS count FROM ik_employee_change_history WHERE main_company_id=?", values: [companyId] },
    { key: "salary", sql: "SELECT MAX(COALESCE(s.created_at,s.effective_date,'')) AS stamp,COUNT(*) AS count FROM hr_salary_contracts s JOIN hr_monthly_employees e ON e.id=s.employee_id WHERE e.main_company_id=?", values: [companyId] },
    { key: "adjustment", sql: "SELECT MAX(COALESCE(a.created_at,a.date,'')) AS stamp,COUNT(*) AS count FROM hr_monthly_adjustments_v2 a JOIN hr_monthly_employees e ON e.id=a.employee_id WHERE e.main_company_id=?", values: [companyId] },
    { key: "leave", sql: "SELECT MAX(COALESCE(l.created_at,l.start_date,'')) AS stamp,COUNT(*) AS count FROM hr_leave_records_v2 l JOIN hr_monthly_employees e ON e.id=l.employee_id WHERE e.main_company_id=?", values: [companyId] },
    { key: "leavePlan", sql: "SELECT MAX(COALESCE(updated_at,created_at,'')) AS stamp,COUNT(*) AS count FROM ik_leave_plans WHERE main_company_id=?", values: [companyId] },
    { key: "payroll", sql: "SELECT MAX(COALESCE(updated_at,created_at,'')) AS stamp,COUNT(*) AS count FROM hr_payrolls_v2 WHERE main_company_id=?", values: [companyId] },
    { key: "sgk", sql: "SELECT MAX(COALESCE(updated_at,'')) AS stamp,COUNT(*) AS count FROM ik_person_monthly_compliance WHERE main_company_id=?", values: [companyId] },
    { key: "audit", sql: "SELECT MAX(COALESCE(created_at,'')) AS stamp,COUNT(*) AS count FROM hr_monthly_audit_logs WHERE main_company_id=?", values: [companyId] },
    { key: "document", sql: "SELECT MAX(COALESCE(d.created_at,d.date,'')) AS stamp,COUNT(*) AS count FROM hr_employee_documents d JOIN hr_monthly_employees e ON e.id=d.employee_id WHERE e.main_company_id=?", values: [companyId] },
    { key: "sgkImport", sql: "SELECT MAX(COALESCE(created_at,'')) AS stamp,COUNT(*) AS count FROM ik_sgk_imports WHERE main_company_id=?", values: [companyId] },
    { key: "close", sql: "SELECT MAX(COALESCE(updated_at,created_at,'')) AS stamp,COUNT(*) AS count FROM ik_monthly_close WHERE main_company_id=?", values: [companyId] },
  ];
  const parts: string[] = [];
  let updatedAt = "";
  // One D1 read request; every probe must be valid.
  const versionSql = probes.map(probe => `SELECT '${probe.key}' AS probe_key, p.* FROM (${probe.sql}) p`).join(" UNION ALL ");
  const result = await all(c,versionSql,probes.flatMap(probe=>probe.values));
  const byKey = new Map(result.map(row=>[text(row.probe_key),row]));
  for (const probe of probes) {
    const row = byKey.get(probe.key);
    if (!row) throw new Error("IK_SYNC_PROBE_MISSING");
    const stamp = text(row.stamp), count = number(row.count);
    parts.push(`${probe.key}:${stamp}:${count}`);
    if (stamp > updatedAt) updatedAt = stamp;
  }
  return okData(c, { mainCompanyId: companyId, version: parts.join("|"), updatedAt });
}

const IK_MONTH_PREPARED_ENTITY = "IK_DONEM";
const IK_MONTH_PREPARED_ACTION = "MONTH_PREPARED";

async function advancedPeriodLockRow(c: Context<AppEnv>, companyId: string, year: number, month: number) {
  return first(c, "SELECT is_locked,locked_at,updated_at FROM ik_monthly_close WHERE main_company_id=? AND period_year=? AND period_month=? LIMIT 1", [companyId, year, month]);
}

async function rejectAdvancedPeriodLocked(c: Context<AppEnv>, companyId: string, year: number, month: number) {
  const row = await advancedPeriodLockRow(c, companyId, year, month);
  return flag(row?.is_locked)
    ? error(c, 409, "IK_PERIOD_LOCKED", `${year}-${String(month).padStart(2, "0")} dönemi kapalıdır. Dönem yeniden açılmadan bordro/hareket/izin değiştirilemez.`)
    : null;
}

// Check the full interval, including the original dates of edited records.
async function rejectIkLockedRange(c: Context<AppEnv>, companyId: string, from: string, to: string) {
  const start = hrDateOnly(from);
  const end = hrDateOnly(to);
  if (!start || !end || end < start) return error(c, 400, "IK_DATE_RANGE_INVALID", "Geçerli tarih aralığı seçin.");
  const firstMonth = Number(start.slice(0, 7).replace("-", ""));
  const lastMonth = Number(end.slice(0, 7).replace("-", ""));
  const locked = await first(c, `SELECT period_year,period_month FROM ik_monthly_close
    WHERE main_company_id=? AND is_locked=1 AND (period_year*100+period_month) BETWEEN ? AND ?
    ORDER BY period_year,period_month LIMIT 1`, [companyId, firstMonth, lastMonth]);
  if (!locked) return null;
  return error(c, 409, "IK_PERIOD_LOCKED", `${locked.period_year}-${String(locked.period_month).padStart(2,"0")} dönemi kapalıdır. Kayıt değiştirilemez.`);
}

async function rejectIkPaidFinance(c: Context<AppEnv>, companyId: string, employeeIds: string[], date: string) {
  if (!employeeIds.length) return null;
  const paid = await first(c, `SELECT id FROM hr_payrolls_v2 WHERE main_company_id=? AND year=? AND month=?
    AND status='PAID' AND employee_id IN (${employeeIds.map(() => "?").join(",")}) LIMIT 1`,
    [companyId, Number(date.slice(0,4)), Number(date.slice(5,7)), ...employeeIds]);
  return paid ? error(c, 409, "PAYROLL_PAID_LOCKED", "Ödenmiş bordronun mali hareketleri değiştirilemez. Yetkili düzeltme gerekir.") : null;
}

async function advancedPeriodState(c: Context<AppEnv>) {
  const companyId = companyIdOf(c);
  const year = number(c.req.query("year")) || new Date().getFullYear();
  const month = number(c.req.query("month")) || new Date().getMonth() + 1;
  if (month < 1 || month > 12) return error(c, 400, "INVALID_MONTH", "Geçerli bir ay seçilmelidir.");
  const period = `${year}-${String(month).padStart(2, "0")}`;
  const row = await first(
    c,
    `SELECT id,created_at
       FROM hr_monthly_audit_logs
      WHERE main_company_id=? AND period=? AND entity_type=? AND action=?
      ORDER BY created_at DESC
      LIMIT 1`,
    [companyId, period, IK_MONTH_PREPARED_ENTITY, IK_MONTH_PREPARED_ACTION],
  );
  const lock = await advancedPeriodLockRow(c, companyId, year, month);
  return okData(c, {
    mainCompanyId: companyId,
    year,
    month,
    period,
    prepared: Boolean(row),
    preparedAt: row?.created_at || null,
    isLocked: flag(lock?.is_locked),
    lockedAt: lock?.locked_at || null,
  });
}

async function prepareAdvancedPeriod(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const companyId = companyIdOf(c, body);
  const year = number(body.year) || new Date().getFullYear();
  const month = number(body.month) || new Date().getMonth() + 1;
  if (month < 1 || month > 12) return error(c, 400, "INVALID_MONTH", "Geçerli bir ay seçilmelidir.");
  const period = `${year}-${String(month).padStart(2, "0")}`;

  let row = await first(
    c,
    `SELECT id,created_at
       FROM hr_monthly_audit_logs
      WHERE main_company_id=? AND period=? AND entity_type=? AND action=?
      ORDER BY created_at DESC
      LIMIT 1`,
    [companyId, period, IK_MONTH_PREPARED_ENTITY, IK_MONTH_PREPARED_ACTION],
  );

  if (!row) {
    await audit(c, {
      mainCompanyId: companyId,
      period,
      entityType: IK_MONTH_PREPARED_ENTITY,
      action: IK_MONTH_PREPARED_ACTION,
      summary: "Aylık İK dönemi hazırlandı.",
      details: { year, month, prepared: true },
    });
    row = await first(
      c,
      `SELECT id,created_at
         FROM hr_monthly_audit_logs
        WHERE main_company_id=? AND period=? AND entity_type=? AND action=?
        ORDER BY created_at DESC
        LIMIT 1`,
      [companyId, period, IK_MONTH_PREPARED_ENTITY, IK_MONTH_PREPARED_ACTION],
    );
  }

  return okData(c, {
    mainCompanyId: companyId,
    year,
    month,
    period,
    prepared: true,
    preparedAt: row?.created_at || nowIso(),
  });
}

async function advancedMonth(c: Context<AppEnv>) {
  const companyId = companyIdOf(c);
  const year = number(c.req.query("year")) || new Date().getFullYear();
  const month = number(c.req.query("month")) || new Date().getMonth() + 1;
  const period = `${year}-${String(month).padStart(2, "0")}`;
  const periodStart = `${period}-01`;
  const periodEnd = `${period}-${String(new Date(year, month, 0).getDate()).padStart(2, "0")}`;
  const [employees, cards, adjustments, leaves, payroll, documents, contracts, profiles, compliance, cardDayRows, calcRows, historyRows, sgkImportRows, closeRows, closeLogRows, latestCloseChecks] = await Promise.all([
    monthlyRows(c, companyId),
    all(c, "SELECT * FROM ik_person_card_settings WHERE main_company_id=?", [companyId]),
    adjustmentRows(c, companyId),
    leaveRows(c, companyId),
    payrollRows(c, companyId),
    all(c, "SELECT d.* FROM hr_employee_documents d JOIN hr_monthly_employees e ON e.id=d.employee_id WHERE e.main_company_id=? ORDER BY d.date DESC", [companyId]),
    all(c, "SELECT s.* FROM hr_salary_contracts s JOIN hr_monthly_employees e ON e.id=s.employee_id WHERE e.main_company_id=? ORDER BY s.effective_date DESC", [companyId]),
    all(c, "SELECT employee_id,personnel_status FROM ik_person_hr_profiles WHERE main_company_id=?", [companyId]).catch(() => []),
    all(c, "SELECT employee_id,sgk_covered,sgk_days,note FROM ik_person_monthly_compliance WHERE main_company_id=? AND period=?", [companyId, period]).catch(() => []),
    all(c, "SELECT employee_id,COUNT(DISTINCT work_date) AS card_days FROM ik_time_clock_events WHERE main_company_id=? AND work_date BETWEEN ? AND ? GROUP BY employee_id", [companyId, periodStart, periodEnd]).catch(() => []),
    all(c, "SELECT file_name,data FROM json_store WHERE scope=? AND file_name LIKE ?", [IK_PERSON_CARD_CALC_SCOPE, `${companyId}:%`]).catch(() => []),
    all(c, "SELECT employee_id,field_name,old_value,new_value,effective_date,created_at FROM ik_employee_change_history WHERE main_company_id=? AND effective_date>? ORDER BY effective_date DESC,created_at DESC", [companyId, periodEnd]).catch(() => []),
    all(c, "SELECT * FROM ik_sgk_imports WHERE main_company_id=? AND period_year=? AND period_month=? ORDER BY version_no DESC,created_at DESC LIMIT 1", [companyId, year, month]).catch(() => []),
    all(c, "SELECT * FROM ik_monthly_close WHERE main_company_id=? AND period_year=? AND period_month=? LIMIT 1", [companyId, year, month]).catch(() => []),
    all(c, "SELECT * FROM ik_monthly_close_logs WHERE main_company_id=? AND period_year=? AND period_month=? ORDER BY created_at DESC LIMIT 100", [companyId, year, month]).catch(() => []),
    all(c, "SELECT details_json,created_at FROM hr_monthly_audit_logs WHERE main_company_id=? AND period=? AND entity_type='AY_SONU' AND action='CHECK' ORDER BY created_at DESC LIMIT 1", [companyId, period]).catch(() => []),
  ]);
  const calcPrefix = `${companyId}:`;
  const calcByEmployee = new Map<string, PersonCardCalc>();
  for (const row of calcRows) {
    const fileName = text(row.file_name);
    if (!fileName.startsWith(calcPrefix)) continue;
    calcByEmployee.set(fileName.slice(calcPrefix.length), parsePersonCardCalc(row));
  }
  const currentEmployeesWithCalc = projectIkPermanentPlans(employees.map((employee) => ({
    ...employee,
    deductionHourlyBase: number(calcByEmployee.get(text(employee.id))?.deductionHourlyBase) || 300,
  })));
  const paidIds = new Set(payroll.filter(row => number(row.year) === year && number(row.month) === month && upper(row.status) === "PAID").map(row => text(row.employeeId)));
  const rawEmployeesWithCalc = projectIkPermanentPlans(currentEmployeesWithCalc.map((employee) => projectOpenPaymentChannel(applyHistoricalEmployeeValues(employee, historyRows, periodEnd), employee, flag(closeRows[0]?.is_locked) || paidIds.has(text(employee.id)))));
  const cardsByEmployee = new Map(cards.map((row) => [text(row.employee_id), row]));
  const profileByEmployee = new Map(profiles.map((row) => [text(row.employee_id), row]));
  const complianceByEmployee = new Map(compliance.map((row) => [text(row.employee_id), row]));
  const cardDaysByEmployee = new Map(cardDayRows.map((row) => [text(row.employee_id), number(row.card_days)]));
  const allEmployees = rawEmployeesWithCalc.map((employee) => {
    const card = cardsByEmployee.get(text(employee.id)) || {};
    const profile = profileByEmployee.get(text(employee.id)) || {};
    const monthlyCompliance = complianceByEmployee.get(text(employee.id));
    const sgkValue = number(card.sgk_follow);
    const fallbackSgk = card.sgk_follow === undefined ? text(employee.sgkStatus) !== "YOK" : sgkValue === 1;
    const sgkFollow = monthlyCompliance ? number(monthlyCompliance.sgk_covered) === 1 : fallbackSgk;
    const sgkDays = monthlyCompliance?.sgk_days === null || monthlyCompliance?.sgk_days === undefined ? null : number(monthlyCompliance.sgk_days);
    const suggestedSgkDays = suggestedSgkDaysAtPeriod(employee, card, period, sgkFollow);
    const sgkNote = text(monthlyCompliance?.note);
    const sgkDaySource = !sgkFollow
      ? "SGK_DISI"
      : sgkDays === null
        ? "ONERI"
        : sgkNote.includes("[KYERP:SGK_SOURCE=SISTEM_ONERISI]")
          ? "SISTEM_ONERISI"
          : "MANUEL";
    const pdksCardDays = cardDaysByEmployee.get(text(employee.id)) || 0;
    const sgkPdksMatch = sgkDays === null ? null : sgkDays === pdksCardDays;
    return {
      ...employee,
      id: text(employee.id),
      personnelStatus: text(profile.personnel_status) || text(employee.personnelStatus) || "NORMAL",
      cardNo: text(card.card_no),
      identityNo: text(card.identity_no),
      exitDate: hrDateOnly(card.exit_date),
      payrollIncluded: card.payroll_included === undefined ? true : flag(card.payroll_included),
      cardSource: text(card.card_source) || "TNF",
      personelKodu: text(card.personel_kodu) || text(employee.code),
      activePassive: text(card.active_passive) || text(employee.status),
      periodEmploymentState: employmentStateAtPeriod(employee, card, period),
      paymentType: text(employee.bankPaymentType) || text(card.payment_type),
      sgkFollow,
      sgkStatus: sgkFollow ? "VAR" : "YOK",
      sgkDays,
      suggestedSgkDays,
      sgkDaySource,
      sgkNote,
      sgkPeriod: period,
      pdksCardDays,
      sgkPdksMatch,
      phone: text(card.phone),
    };
  });
  const masterEmployees = currentEmployeesWithCalc.map((employee) => {
    const card = cardsByEmployee.get(text(employee.id)) || {};
    const profile = profileByEmployee.get(text(employee.id)) || {};
    const monthlyCompliance = complianceByEmployee.get(text(employee.id));
    const sgkValue = number(card.sgk_follow);
    const fallbackSgk = card.sgk_follow === undefined ? text(employee.sgkStatus) !== "YOK" : sgkValue === 1;
    const sgkFollow = monthlyCompliance ? number(monthlyCompliance.sgk_covered) === 1 : fallbackSgk;
    const sgkDays = monthlyCompliance?.sgk_days === null || monthlyCompliance?.sgk_days === undefined ? null : number(monthlyCompliance.sgk_days);
    const suggestedSgkDays = suggestedSgkDaysAtPeriod(employee, card, period, sgkFollow);
    const sgkNote = text(monthlyCompliance?.note);
    const sgkDaySource = !sgkFollow
      ? "SGK_DISI"
      : sgkDays === null
        ? "ONERI"
        : sgkNote.includes("[KYERP:SGK_SOURCE=SISTEM_ONERISI]")
          ? "SISTEM_ONERISI"
          : "MANUEL";
    const pdksCardDays = cardDaysByEmployee.get(text(employee.id)) || 0;
    return {
      ...employee,
      id: text(employee.id),
      personnelStatus: text(profile.personnel_status) || text(employee.personnelStatus) || "NORMAL",
      cardNo: text(card.card_no),
      identityNo: text(card.identity_no),
      exitDate: hrDateOnly(card.exit_date),
      payrollIncluded: card.payroll_included === undefined ? true : flag(card.payroll_included),
      cardSource: text(card.card_source) || "TNF",
      personelKodu: text(card.personel_kodu) || text(employee.code),
      activePassive: text(card.active_passive) || text(employee.status),
      periodEmploymentState: employmentStateAtPeriod(employee, card, period),
      paymentType: text(employee.bankPaymentType),
      sgkFollow,
      sgkStatus: sgkFollow ? "VAR" : "YOK",
      sgkDays,
      suggestedSgkDays,
      sgkDaySource,
      sgkNote,
      sgkPeriod: period,
      pdksCardDays,
      sgkPdksMatch: sgkDays === null ? null : sgkDays === pdksCardDays,
      phone: text(card.phone),
    };
  });
  const mergedEmployees = allEmployees
    .filter((employee) => advancedEmployeeVisible(employee, cardsByEmployee.get(text(employee.id)) || {}, period));
  const visibleEmployeeIds = new Set(mergedEmployees.map((employee) => text(employee.id)));
  const sgkImport = sgkImportRows[0] || null;
  const sgkRowsRaw = sgkImport
    ? await all(c, "SELECT * FROM ik_sgk_rows WHERE import_id=? ORDER BY full_name COLLATE NOCASE,id", [text(sgkImport.id)]).catch(() => [])
    : [];
  const sgkRows = sgkRowsRaw.map((row) => {
    let source: Row = {};
    try { source = JSON.parse(text(row.raw_json) || "{}") as Row; } catch {}
    return {
      id: text(row.id),
      importId: text(row.import_id),
      employeeId: text(row.employee_id),
      fullName: text(row.full_name),
      identityNo: text(row.identity_no),
      personCode: text(row.person_code),
      hireDate: hrDateOnly(row.hire_date),
      exitDate: hrDateOnly(row.exit_date),
      sgkDays: number(row.sgk_days),
      normalEarning: number(row.normal_earning),
      otherEarning: number(row.other_earning),
      gross: number(row.total_earning || row.gross),
      sgkBase: number(row.sgk_base),
      sgkPremium: number(row.sgk_premium),
      unemploymentPremium: number(row.unemployment_premium),
      incomeTax: number(row.income_tax),
      stampTax: number(row.stamp_tax),
      specialDeduction: number(row.special_deduction),
      employerSgk: number(row.employer_sgk),
      employerUnemployment: number(row.employer_unemployment),
      sgkIncentive: number(row.sgk_incentive),
      net: number(row.net),
      employerNetCost: number(row.employer_net_cost),
      differenceReason: text(row.difference_reason),
      source,
    };
  });
  const sgkByEmployee = new Map<string, Row>();
  for (const row of sgkRows) {
    const employeeId = text(row.employeeId);
    if (!employeeId) continue;
    const current = sgkByEmployee.get(employeeId) || { sgkDays: 0, sgkNet: 0, sgkGross: 0 };
    current.sgkDays = number(current.sgkDays) + number(row.sgkDays);
    current.sgkNet = number(current.sgkNet) + number(row.net);
    current.sgkGross = number(current.sgkGross) + number(row.gross);
    sgkByEmployee.set(employeeId, current);
  }
  const withOfficialSgk = (employee: Row) => {
    const official = sgkByEmployee.get(text(employee.id));
    return official
      ? {
          ...employee,
          sgkDays: number(official.sgkDays),
          sgkDaySource: "RESMI_BORDRO",
          sgkNet: number(official.sgkNet),
          sgkGross: number(official.sgkGross),
          sgkImportVersion: number(sgkImport?.version_no) || 1,
        }
      : employee;
  };
  const employeesWithSgk = mergedEmployees.map(withOfficialSgk);
  const masterEmployeesWithSgk = masterEmployees.map(withOfficialSgk);
  const closeRow = closeRows[0] || {};
  const fileHubPersonnelStorage = await readIkPersonnelStorageReadiness(c.env.DB,companyId).catch(()=>({state:"UNKNOWN",providerVerified:false}));
  let checks: Row[] = [];
  try {
    const parsed = JSON.parse(text(latestCloseChecks[0]?.details_json) || "{}") as Row;
    checks = Array.isArray(parsed?.checks) ? parsed.checks as Row[] : [];
  } catch {}
  return okData(c, {
    mainCompanyId: companyId,
    year,
    month,
    employees: employeesWithSgk,
    masterEmployees: masterEmployeesWithSgk,
    rawEmployees: allEmployees,
    rawLeaves: leaves,
    rawDocuments: documents.map(mapPrivateDocument),
    adjustments: adjustments.filter((row) => visibleEmployeeIds.has(text(row.employeeId))),
    leaves: leaves.filter((row) => visibleEmployeeIds.has(text(row.employeeId))),
    payroll: payroll.filter((row) => visibleEmployeeIds.has(text(row.employeeId))),
    documents: documents
      .filter((row) => visibleEmployeeIds.has(text(row.employee_id)))
      .map(mapPrivateDocument),
    contracts: contracts
      .filter((row) => visibleEmployeeIds.has(text(row.employee_id)))
      .map((row) => ({ id: text(row.id), employeeId: text(row.employee_id), salary: number(row.salary), roadAllowance: number(row.road_allowance), bankAmount: number(row.bank_amount), cashAmount: number(row.cash_amount), paymentType: text(row.bank_payment_type), startDate: hrDateOnly(row.contract_start || row.effective_date), endDate: hrDateOnly(row.contract_end), note: text(row.note) })),
    sgkImport: sgkImport ? { id: text(sgkImport.id), fileName: text(sgkImport.file_name), versionNo: number(sgkImport.version_no) || 1, status: text(sgkImport.status) || "CONFIRMED", createdAt: sgkImport.created_at } : null,
    sgkRows,
    fileHubPersonnelStorage,
    resolvedDays: [],
    checks,
    close: { isLocked: flag(closeRow.is_locked), lockedAt: closeRow.locked_at || null },
    closeLogs: closeLogRows.map((row) => ({ id: text(row.id), action: text(row.action), reason: text(row.reason), userName: text(row.user_name), createdAt: row.created_at })),
  });
}

async function advancedPayroll(c: Context<AppEnv>, selectedYear?: number, selectedMonth?: number, selectedCompanyId?: string) {
  const companyId = selectedCompanyId || companyIdOf(c);
  const year = selectedYear || number(c.req.query("year")) || new Date().getFullYear();
  const month = selectedMonth || number(c.req.query("month")) || new Date().getMonth() + 1;
  const period = `${year}-${String(month).padStart(2, "0")}`;
  const periodEnd = `${period}-${String(new Date(year, month, 0).getDate()).padStart(2, "0")}`;
  const [currentEmployees, saved, adjustments, cards, historyRows, closeRows, monthlyControlLogs, compensationChanges] = await Promise.all([
    monthlyRows(c, companyId),
    payrollRows(c, companyId),
    adjustmentRows(c, companyId),
    all(c, "SELECT employee_id,payroll_included,active_passive,exit_date FROM ik_person_card_settings WHERE main_company_id=?", [companyId]),
    all(c, "SELECT employee_id,field_name,old_value,new_value,effective_date,created_at FROM ik_employee_change_history WHERE main_company_id=? AND effective_date>? ORDER BY effective_date DESC,created_at DESC", [companyId, periodEnd]).catch(() => []),
    all(c, "SELECT is_locked FROM ik_monthly_close WHERE main_company_id=? AND period_year=? AND period_month=? LIMIT 1", [companyId, year, month]),
    all(c, "SELECT employee_id,details_json,created_at FROM hr_monthly_audit_logs WHERE main_company_id=? AND period=? AND entity_type='BORDRO' AND action='FINAL_CONTROL' ORDER BY created_at ASC", [companyId, period]),
    all(c, "SELECT employee_id,field_name,effective_date,created_at FROM ik_employee_change_history WHERE main_company_id=? AND change_type='COMPENSATION'", [companyId]),
  ]);
  const paidIds = new Set(saved.filter(row => number(row.year) === year && number(row.month) === month && upper(row.status) === "PAID").map(row => text(row.employeeId)));
  const rawEmployees = projectIkPermanentPlans(currentEmployees.map((employee) => projectOpenPaymentChannel(applyHistoricalEmployeeValues(employee, historyRows, periodEnd), employee, flag(closeRows[0]?.is_locked) || paidIds.has(text(employee.id)))));
  const cardsByEmployee = new Map(cards.map((row) => [text(row.employee_id), row]));
  const employees = rawEmployees.filter((employee) => advancedEmployeeVisible(employee, cardsByEmployee.get(text(employee.id)) || {}, period));
  const byEmployee = new Map(saved.filter((row) => number(row.year) === year && number(row.month) === month).map((row) => [text(row.employeeId), row]));
  const closedPeriod = flag(closeRows[0]?.is_locked);
  const monthPlanByEmployee = new Map<string, Row>();
  for (const row of monthlyControlLogs) {
    try {
      const details = JSON.parse(text(row.details_json) || "{}") as Row;
      if (row.employee_id && details.bankPlan !== undefined) monthPlanByEmployee.set(text(row.employee_id), { ...details, savedAt: text(row.created_at) });
    } catch { /* Older audit formats are kept but never used as a payment plan. */ }
  }
  const normalizeType = (value: unknown) => { const valueUpper = financeKey(value); if (valueUpper.includes("TOPLU") && valueUpper.includes("AVANS")) return "TOPLU_AVANS"; if (valueUpper.includes("AVANS")) return "AVANS"; if (valueUpper.includes("HACIZ") || valueUpper.includes("HACİZ")) return "HACIZ"; if (valueUpper.includes("ICRA") || valueUpper.includes("İCRA")) return "ICRA"; if (((valueUpper.includes("EKSIK") || valueUpper.includes("EKSİK")) && (valueUpper.includes("GUN") || valueUpper.includes("GÜN") || valueUpper.includes("SAAT"))) || valueUpper.includes("DEVAMSIZ") || valueUpper.includes("GELMEDI") || valueUpper.includes("GELMEDİ")) return "KESINTI"; if (valueUpper.includes("KESINT")) return "KESINTI"; if (valueUpper.includes("MESAI")) return "MESAI"; return valueUpper; };
  const lines = employees.map((employee) => {
    const row = byEmployee.get(text(employee.id));
    const reference = employee.baseEmployeeId ? rawEmployees.find((item) => text(item.id) === text(employee.baseEmployeeId)) : null;
    const split = resolveReferencePay(employee.salary, reference?.salary, employee.extraPaymentAmount, Boolean(employee.baseEmployeeId));
    const salary = split.salary;
    const extra = split.extra;
    const own = adjustments.filter((item) => text(item.employeeId) === text(employee.id) && text(item.date).startsWith(period) && !upper(item.payrollEffect).includes("SADECE"));
    const overtime = own.filter((item) => normalizeType(item.adjustmentType) === "MESAI").reduce((sum, item) => sum + number(item.amount), 0);
    const advanceRows = own.filter((item) => ["AVANS", "TOPLU_AVANS"].includes(normalizeType(item.adjustmentType)));
    const deductionRows = own.filter((item) => normalizeType(item.adjustmentType) === "KESINTI");
    const legalRows = own.filter((item) => ["ICRA", "HACIZ"].includes(normalizeType(item.adjustmentType)));
    const advance = advanceRows.reduce((sum, item) => sum + number(item.amount), 0);
    const deduction = deductionRows.reduce((sum, item) => sum + number(item.amount), 0);
    const garnishment = legalRows.reduce((sum, item) => sum + number(item.amount), 0);
    const bankDeductions = [...advanceRows, ...deductionRows, ...legalRows].filter((item) => upper(item.paymentMethod).includes("BANKA")).reduce((sum, item) => sum + number(item.amount), 0);
    const { net: baseNet } = calculatePayrollAmounts({
      salary,
      road: employee.roadAllowance,
      extra,
      overtime,
      advance,
      deduction,
      garnishment,
    });
    const systemPayment = paymentSplitByTypeAndSource(employee.paymentType, baseNet, employee.bankAmount, bankDeductions);
    const systemFinal = { salaryPay: salary, roadPay: number(employee.roadAllowance), overtimeAmount: overtime, premiumAmount: extra, garnishmentAmount: garnishment, deductionAmount: deduction, advanceAmount: advance, bank: systemPayment.bank, cash: systemPayment.cash, total: baseNet };
    const savedStatus = upper(row?.status);
    const hasSavedFinal = Boolean(row && ["OVERRIDE", "CALCULATED", "PAID", "MANUAL_APPROVED"].includes(savedStatus));
    const latestMonthPlan = monthPlanByEmployee.get(text(employee.id));
    // Yeni kalıcı ücret/EK değişikliği eski açık ay kaydından sonra yapıldıysa
    // eski premium_amount değerinin güncel kartı gizlemesine izin verme.
    // PAID veya kilitli dönemlerin gerçek kayıtları aşağıda sabit tutulur.
    const sourceChangedAt = [
      text(employee.updatedAt), text(employee.cardUpdatedAt),
      text(reference?.updatedAt), text(reference?.cardUpdatedAt),
    ].filter(Boolean).sort().at(-1) || "";
    const savedControlAt = text(latestMonthPlan?.savedAt || row?.updatedAt);
    const relatedChanges = compensationChanges.filter(change => [text(employee.id), text(reference?.id)].includes(text(change.employee_id)) && HISTORICAL_PAYROLL_FIELDS.has(text(change.field_name)));
    const effectiveChangeAt = relatedChanges.length
      ? relatedChanges.filter(change => hrDateOnly(change.effective_date) <= periodEnd).map(change => text(change.created_at)).sort().at(-1) || ""
      : sourceChangedAt;
    const newerPermanentSource = Boolean(row && savedControlAt && effectiveChangeAt > savedControlAt);
    // CALCULATED durumu tek başına aylık EK'yi kalıcı hâle getirmez.
    const monthlyOverride = Boolean(row && !newerPermanentSource && (
      ["OVERRIDE", "MANUAL_APPROVED"].includes(savedStatus) ||
      (savedStatus === "CALCULATED" && latestMonthPlan)
    ));
    const savedFinal = hasSavedFinal ? { salaryPay: number(row.salary), roadPay: number(row.roadAllowance), overtimeAmount: number(row.overtimeAmount), premiumAmount: number(row.premiumAmount), garnishmentAmount: number(row.garnishmentAmount), deductionAmount: number(row.deductionAmount), advanceAmount: number(row.advanceAmount), bank: number(row.bankAmount), cash: number(row.cashAmount), total: number(row.totalAmount) } : null;
    // The personnel card is permanent. An explicit monthly override belongs ONLY to
    // its period. Current finance movements always come from their dated source rows.
    const latestRoutingChangeAt = compensationChanges.filter(change => text(change.employee_id) === text(employee.id) && ["bankPaymentType","paymentChannel","bankAmount","cashAmount"].includes(text(change.field_name))).map(change => text(change.created_at)).sort().at(-1) || "";
    const monthPlan = monthlyOverride && !(latestRoutingChangeAt > savedControlAt) ? latestMonthPlan : null;
    const currentSalary = monthlyOverride ? number(row.salary) : salary;
    const currentRoad = monthlyOverride ? number(row.roadAllowance) : number(employee.roadAllowance);
    const currentExtra = resolveMonthlyExtra(extra, row?.premiumAmount, monthlyOverride, latestMonthPlan?.allowMonthlyZeroExtra === true);
    const currentNet = calculatePayrollAmounts({
      salary: currentSalary, road: currentRoad, extra: currentExtra,
      overtime, advance, deduction, garnishment,
    }).net;
    const paymentSource = resolveMonthlyPaymentSource(employee.paymentType, employee.bankAmount, monthPlan);
    const { paymentType, bankPlan } = paymentSource;
    const monthPayment = paymentSplitByTypeAndSource(paymentType, currentNet, bankPlan, bankDeductions);
    const currentFinal = {
      salaryPay: currentSalary, roadPay: currentRoad, overtimeAmount: overtime, premiumAmount: currentExtra,
      garnishmentAmount: garnishment, deductionAmount: deduction, advanceAmount: advance,
      bank: monthPayment.bank, cash: monthPayment.cash, total: currentNet,
    };
    // Paid or locked periods are historical snapshots; never silently rewrite them.
    // In an open period the projection follows the latest source records immediately.
    const frozen = Boolean(hasSavedFinal && (closedPeriod || savedStatus === "PAID"));
    const final = frozen ? savedFinal! : currentFinal;
    const sourceChangedSinceSave = Boolean(savedFinal && !frozen && (paymentSource.reviewRequired || [
      final.salaryPay - savedFinal.salaryPay, final.roadPay - savedFinal.roadPay,
      final.premiumAmount - savedFinal.premiumAmount, final.overtimeAmount - savedFinal.overtimeAmount,
      final.advanceAmount - savedFinal.advanceAmount, final.deductionAmount - savedFinal.deductionAmount,
      final.garnishmentAmount - savedFinal.garnishmentAmount, final.bank - savedFinal.bank,
      final.cash - savedFinal.cash,
    ].some((value) => Math.abs(value) > 0.01)));
    return {
      employeeId: employee.id, code: employee.code, fullName: employee.fullName, department: employee.department,
      system: systemFinal, final, status: hasSavedFinal ? savedStatus : "SYSTEM",
      paymentType: frozen ? (savedFinal!.bank > 0 && savedFinal!.cash > 0 ? "Banka + Elden" : savedFinal!.bank > 0 ? "Banka" : "Elden") : paymentType, bankPlan, sourceChangedSinceSave, frozen,
      paymentSource: frozen ? "FROZEN" : paymentSource.source,
      periodPaymentType: text(employee.paymentType),
      paymentReviewRequired: !frozen && paymentSource.reviewRequired,
      allowMonthlyZeroExtra: Boolean(monthlyOverride && latestMonthPlan?.allowMonthlyZeroExtra === true),
      payrollVersion: text(row?.updatedAt),
    };
  });
  const totals = lines.reduce((sum, row) => ({ bank: sum.bank + number(row.final.bank), cash: sum.cash + number(row.final.cash), total: sum.total + number(row.final.total) }), { bank: 0, cash: 0, total: 0 });
  return okData(c, { mainCompanyId: companyId, year, month, policy: { roadByActualPresence: true, defaultOvertimeBase: 225, advanceFirstFromCash: false, deductionRespectsSource: true, legalDeductionsAreMovements: true }, lines, totals });
}

export const IK_PERSON_CARD_VERSION_GUARD_SQL = `INSERT INTO hr_monthly_employees(id,main_company_id,full_name)
    SELECT ?,?,NULL WHERE NOT EXISTS (
      SELECT 1 FROM hr_monthly_employees e
      LEFT JOIN ik_person_card_settings s ON s.employee_id=e.id AND s.main_company_id=e.main_company_id
      WHERE e.id=? AND e.main_company_id=? AND COALESCE(e.updated_at,'')=? AND COALESCE(s.updated_at,'')=?
    )`;

async function savePersonCard(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const companyId = companyIdOf(c, body);
  const employeeId = text(c.req.param("employeeId"));
  const [current, currentCard] = await Promise.all([
    first(c, "SELECT * FROM hr_monthly_employees WHERE id=? AND main_company_id=?", [employeeId, companyId]),
    first(c, "SELECT * FROM ik_person_card_settings WHERE employee_id=? AND main_company_id=? LIMIT 1", [employeeId, companyId]),
  ]);
  if (!current) return error(c, 404, "NOT_FOUND", "Personel bulunamadı.");
  const currentVersion = [text(current.updated_at), text(currentCard?.updated_at)].filter(Boolean).sort().at(-1) || text(current.updated_at || current.created_at);
  const expectedVersion = text(body.expectedVersion);
  if (expectedVersion && expectedVersion !== currentVersion) {
    return error(c, 409, "PERSONNEL_VERSION_CONFLICT", "Personel kartı başka bir bilgisayarda değişti. Güncel kaydı yeniden yükleyip değişikliği tekrar kontrol edin.");
  }
  const currentCalc = await personCardCalc(c, companyId, employeeId);
  const cardNo = text(body.cardNo);
  if (cardNo) {
    const duplicate = await first(c, "SELECT employee_id FROM ik_person_card_settings WHERE main_company_id=? AND card_no=? AND employee_id<>?", [companyId, cardNo, employeeId]);
    if (duplicate) return error(c, 409, "DUPLICATE_CARD", "Bu kart numarası başka bir personele bağlı.");
  }
  const baseEmployeeId = text(body.baseEmployeeId);
  if (baseEmployeeId === employeeId) return error(c, 400, "INVALID_BASE_EMPLOYEE", "Personel kendisini baz personel seçemez.");
  const baseEmployee = baseEmployeeId ? await first(c, "SELECT id,salary FROM hr_monthly_employees WHERE id=? AND main_company_id=?", [baseEmployeeId, companyId]) : null;
  if (baseEmployeeId && !baseEmployee) return error(c, 400, "INVALID_BASE_EMPLOYEE", "Baz personel bulunamadı.");
  const actualSalary = number(body.salary ?? current.salary);
  if (baseEmployee && actualSalary < number(baseEmployee.salary)) return error(c, 409, "REFERENCE_SALARY_EXCEEDS_REAL", "Gerçek maaş referans maaştan düşük olamaz. Referans maaşı veya gerçek maaşı düzeltin.");
  const hasExplicitExtra = body.extraPaymentAmount !== undefined && body.extraPaymentAmount !== null && body.extraPaymentAmount !== "";
  const enteredExtra = number(body.extraPaymentAmount ?? currentCard?.extra_payment_amount);
  if (enteredExtra < 0) return error(c, 400, "EXTRA_PAYMENT_INVALID", "EK ödeme negatif olamaz.");
  const referenceSalary = number(baseEmployee?.salary);
  // Referanslı personelde gerçek maaş = referans maaş + kalıcı EK.
  // EK'yi tekrar maaş farkına çevirerek kullanıcının sabit tutarını silme.
  const extraPaymentAmount = baseEmployee
    ? (hasExplicitExtra ? Math.round(enteredExtra * 100) / 100 : Math.max(0, Math.round((actualSalary - referenceSalary) * 100) / 100))
    : Math.round(enteredExtra * 100) / 100;
  if (baseEmployee && Math.abs(Math.round((referenceSalary + extraPaymentAmount - actualSalary) * 100)) > 1) {
    return error(c, 409, "REFERENCE_EXTRA_TOTAL_MISMATCH", "Referanslı personelde gerçek maaş, referans maaş + sabit EK tutarına eşit olmalıdır.");
  }
  const legalTypeRaw = upper(body.legalDeductionType ?? (text(currentCard?.legal_deduction_type) || (flag(currentCard?.garnishment_active) || number(currentCard?.garnishment_amount) > 0 ? "ICRA" : "YOK")));
  const legalType = legalTypeRaw === "HACIZ" ? "HACIZ" : legalTypeRaw === "ICRA" ? "ICRA" : "YOK";
  const legalAmount = legalType === "YOK" ? 0 : number(body.garnishmentAmount ?? currentCard?.garnishment_amount);
  const legalSource = upper(body.garnishmentSource ?? currentCard?.garnishment_source) === "ELDEN" ? "ELDEN" : "BANKA";
  const personnelStatus = ["RETIRED","EMEKLI","EMEKLİ"].includes(upper(body.personnelStatus)) ? "RETIRED" : "NORMAL";
  const overtimeHourlyBase = number(body.overtimeHourlyBase ?? body.overtimeBaseHours ?? current.overtime_hourly_base) || 225;
  const deductionHourlyBase = number(body.deductionHourlyBase ?? currentCalc.deductionHourlyBase) || 300;
  if (overtimeHourlyBase <= 0) return error(c, 400, "OVERTIME_DIVISOR_INVALID", "Mesai saat böleni sıfırdan büyük olmalıdır.");
  if (deductionHourlyBase <= 0) return error(c, 400, "DEDUCTION_DIVISOR_INVALID", "Kesinti saat böleni sıfırdan büyük olmalıdır.");
  const period = /^\d{4}-\d{2}$/.test(text(body.period))
    ? text(body.period)
    : `${number(body.year) || new Date().getFullYear()}-${String(number(body.month) || new Date().getMonth() + 1).padStart(2, "0")}`;
  const effectiveDate = hrDateOnly(body.effectiveDate) || hrTodayIstanbul();
  const periodLockRow = await advancedPeriodLockRow(c, companyId, number(period.slice(0, 4)), number(period.slice(5, 7)));
  const periodLocked = flag(periodLockRow?.is_locked);
  const skipPeriodCompliance = body.skipPeriodCompliance === true;
  const preservePeriodCompliance = body.preservePeriodCompliance === true;
  if (periodLocked && !skipPeriodCompliance) {
    return error(c, 409, "IK_PERIOD_LOCKED", "Seçili dönem kapalı. Personel ana kartını güncellemek için dönemsel SGK alanlarını değiştirmeden tekrar kaydedin.");
  }
  const sgkCovered = body.sgkFollow === true || upper(body.sgkStatus) === "VAR";
  const maxSgkDays = 30;
  const rawSgkDays = body.sgkDays === null || body.sgkDays === undefined || body.sgkDays === "" ? null : Math.round(number(body.sgkDays));
  if (rawSgkDays !== null && (rawSgkDays < 0 || rawSgkDays > maxSgkDays)) {
    return error(c, 400, "SGK_DAYS_INVALID", `SGK gün sayısı 0-${maxSgkDays} arasında olmalıdır.`);
  }
  const sgkDays = sgkCovered ? rawSgkDays : 0;
  const hireDate = hrDateOnly(body.hireDate || body.startDate || current.hire_date);
  if (!hireDate) return error(c, 400, "HIRE_DATE_REQUIRED", "İşe giriş tarihi zorunludur.");
  const updatedLeaveRight = body.annualLeaveEntitlement !== undefined && body.annualLeaveEntitlement !== null && body.annualLeaveEntitlement !== ""
    && number(body.annualLeaveEntitlement) !== number(current.annual_leave_entitlement);
  if (updatedLeaveRight) {
    const profile = await leaveProfile(c, companyId, employeeId);
    const statutory = calculateStatutoryAnnualLeave(hireDate, profile.birthDate, hrTodayIstanbul());
    if (statutory.eligible && number(body.annualLeaveEntitlement) < statutory.entitlementDays) {
      return error(c, 409, "LEAVE_ENTITLEMENT_BELOW_STATUTORY", "Kanuni yıllık izin hakkı azaltılamaz. Hakediş & Ayarlar'dan personel hakkını kontrol edin.");
    }
  }
  const effectiveExitDate = hrDateOnly(body.exitDate);
  if (effectiveExitDate && effectiveExitDate < hireDate) {
    return error(c, 400, "EXIT_BEFORE_HIRE", "İşten çıkış tarihi işe giriş tarihinden önce olamaz.");
  }
  const activePassive = effectiveExitDate ? "Pasif" : "Aktif";
  body.hireDate = hireDate;
  body.startDate = hireDate;
  body.exitDate = effectiveExitDate;
  body.activePassive = activePassive;
  body.status = activePassive;
  const timestamp = nowIso();
  const value = monthlyValues({ ...current, ...body, baseEmployeeId, extraPaymentAmount,
    code: body.personelKodu || body.code || current.code,
    bankPaymentType: body.paymentType || current.bank_payment_type,
    sgkStatus: body.sgkFollow === false ? "YOK" : "VAR" }, current);
  const cardStatement = c.env.DB.prepare(
    `INSERT INTO ik_person_card_settings (
       employee_id,main_company_id,card_no,identity_no,payroll_included,card_source,personel_kodu,exit_date,
       active_passive,work_type,sgk_follow,payment_type,note,phone,extra_payment_label,extra_payment_amount,
       base_employee_id,legal_deduction_type,garnishment_active,garnishment_amount,garnishment_source,
       legal_start_period,legal_end_period,garnishment_note,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(employee_id) DO UPDATE SET
       main_company_id=excluded.main_company_id,
       card_no=excluded.card_no,
       identity_no=excluded.identity_no,
       payroll_included=excluded.payroll_included,
       card_source=excluded.card_source,
       personel_kodu=excluded.personel_kodu,
       exit_date=excluded.exit_date,
       active_passive=excluded.active_passive,
       work_type=excluded.work_type,
       sgk_follow=excluded.sgk_follow,
       payment_type=excluded.payment_type,
       note=excluded.note,
       phone=excluded.phone,
       extra_payment_label=excluded.extra_payment_label,
       extra_payment_amount=excluded.extra_payment_amount,
       base_employee_id=excluded.base_employee_id,
       legal_deduction_type=excluded.legal_deduction_type,
       garnishment_active=excluded.garnishment_active,
       garnishment_amount=excluded.garnishment_amount,
       garnishment_source=excluded.garnishment_source,
       legal_start_period=excluded.legal_start_period,
       legal_end_period=excluded.legal_end_period,
       garnishment_note=excluded.garnishment_note,
       updated_at=excluded.updated_at`,
  ).bind(
    employeeId, companyId, cardNo, text(body.identityNo), body.payrollIncluded === false ? 0 : 1,
    text(body.cardSource) || "TNF", text(body.personelKodu || body.code), effectiveExitDate,
    activePassive, text(body.workType) || "AYLIK",
    body.sgkFollow === null ? 2 : body.sgkFollow === false ? 0 : 1, value.bankPaymentType,
    text(body.note), text(body.phone), "EK", extraPaymentAmount, baseEmployeeId, legalType,
    legalType !== "YOK" && legalAmount > 0 ? 1 : 0, legalAmount, legalSource,
    text(body.legalStartPeriod ?? currentCard?.legal_start_period), text(body.legalEndPeriod ?? currentCard?.legal_end_period), text(body.garnishmentNote ?? currentCard?.garnishment_note), timestamp,
  );
  const profileStatements: D1PreparedStatement[] = [
    c.env.DB.prepare(`INSERT INTO ik_person_hr_profiles(employee_id,main_company_id,personnel_status,updated_by,updated_at)
      VALUES (?,?,?,?,?) ON CONFLICT(employee_id) DO UPDATE SET
      main_company_id=excluded.main_company_id,personnel_status=excluded.personnel_status,
      updated_by=excluded.updated_by,updated_at=excluded.updated_at`)
      .bind(employeeId, companyId, personnelStatus, text(body.userName) || "IK", nowIso()),
  ];
  if (!periodLocked && !preservePeriodCompliance) {
    profileStatements.push(
      c.env.DB.prepare(`INSERT INTO ik_person_monthly_compliance(main_company_id,employee_id,period,sgk_covered,sgk_days,note,updated_by,updated_at)
        VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(main_company_id,employee_id,period) DO UPDATE SET
        sgk_covered=excluded.sgk_covered,sgk_days=excluded.sgk_days,note=excluded.note,
        updated_by=excluded.updated_by,updated_at=excluded.updated_at`)
        .bind(companyId, employeeId, period, sgkCovered ? 1 : 0, sgkDays, text(body.sgkNote), text(body.userName) || "IK", nowIso()),
    );
  }
  const statements: D1PreparedStatement[] = [
    cardStatement,
    personCardCalcStatement(c, companyId, employeeId, deductionHourlyBase, timestamp),
    ...profileStatements,
    monthlyEmployeeCardStatement(c, employeeId, companyId, value, timestamp),
  ];
  const updatedEmployee = { salary: value.salary, road_allowance: value.roadAllowance,
    bank_payment_type: value.bankPaymentType, bank_amount: value.bankAmount, cash_amount: value.cashAmount,
    overtime_hourly_base: value.overtimeHourlyBase, hire_date: value.hireDate, status: value.status };
  const updatedCard = { extra_payment_amount: extraPaymentAmount, base_employee_id: baseEmployeeId,
    exit_date: effectiveExitDate, active_passive: activePassive };
  const trackedChanges = [
    ["salary", number(current.salary), number(updatedEmployee?.salary)],
    ["roadAllowance", number(current.road_allowance), number(updatedEmployee?.road_allowance)],
    ["bankPaymentType", text(current.bank_payment_type), text(updatedEmployee?.bank_payment_type)],
    ["bankAmount", number(current.bank_amount), number(updatedEmployee?.bank_amount)],
    ["cashAmount", number(current.cash_amount), number(updatedEmployee?.cash_amount)],
    ["extraPaymentAmount", number(currentCard?.extra_payment_amount), number(updatedCard?.extra_payment_amount)],
    ["baseEmployeeId", text(currentCard?.base_employee_id), text(updatedCard?.base_employee_id)],
    ["overtimeHourlyBase", number(current.overtime_hourly_base) || 225, number(updatedEmployee?.overtime_hourly_base) || 225],
    ["deductionHourlyBase", number(currentCalc.deductionHourlyBase) || 300, deductionHourlyBase],
    ["startDate", hrDateOnly(current.hire_date), hrDateOnly(updatedEmployee?.hire_date)],
    ["exitDate", hrDateOnly(currentCard?.exit_date), hrDateOnly(updatedCard?.exit_date)],
    ["employmentStatus", text(currentCard?.active_passive || current.status), text(updatedCard?.active_passive || updatedEmployee?.status)],
  ].filter(([, before, after]) => String(before ?? "") !== String(after ?? ""));

  if (trackedChanges.length) {
    const historyStatements = trackedChanges.map(([field, before, after]) => c.env.DB.prepare(`INSERT INTO ik_employee_change_history
      (id,main_company_id,employee_id,change_type,field_name,old_value,new_value,effective_date,note,actor_user_id,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).bind(
        crypto.randomUUID(), companyId, employeeId,
        ["salary","roadAllowance","bankPaymentType","bankAmount","cashAmount","extraPaymentAmount","baseEmployeeId","overtimeHourlyBase","deductionHourlyBase"].includes(String(field)) ? "COMPENSATION" : "PERSONNEL",
        String(field), text(before), text(after), effectiveDate,
        text(body.changeNote || body.note) || "İK personel / ücret kartı güncellendi",
        text(body.userId || body.userName) || "IK", nowIso(),
      ));
    statements.push(...historyStatements);

    const compensationChanged = trackedChanges.some(([field]) => ["salary","roadAllowance","bankPaymentType","bankAmount","cashAmount","extraPaymentAmount","baseEmployeeId"].includes(String(field)));
    if (compensationChanged) {
      statements.push(c.env.DB.prepare(`INSERT INTO hr_salary_contracts
        (id,employee_id,salary,road_allowance,bank_payment_type,bank_amount,cash_amount,contract_type,contract_start,contract_end,effective_date,note,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(
          crypto.randomUUID(), employeeId, number(updatedEmployee?.salary), number(updatedEmployee?.road_allowance),
          text(updatedEmployee?.bank_payment_type) || "BANKA_ELDEN", number(updatedEmployee?.bank_amount), number(updatedEmployee?.cash_amount),
          "İK ücret değişikliği", effectiveDate, null, effectiveDate,
          text(body.changeNote || body.note) || "İK ücret / ödeme planı güncellendi", timestamp,
        ));
    }
    statements.push(ikAuditStatement(c, {
      mainCompanyId: companyId,
      period: effectiveDate.slice(0, 7),
      employeeId,
      entityType: "PERSONEL",
      action: "PERSON_CARD_UPDATE",
      summary: `${trackedChanges.length} personel/ücret alanı güncellendi.`,
      details: { effectiveDate, changes: trackedChanges.map(([field, before, after]) => ({ field, before, after })) },
    }));
  }

  if (trackedChanges.some(([field]) => HISTORICAL_PAYROLL_FIELDS.has(String(field)))) {
    const effectiveLock = await rejectAdvancedPeriodLocked(c, companyId, number(effectiveDate.slice(0,4)), number(effectiveDate.slice(5,7)));
    if (effectiveLock) return effectiveLock;
  }
  // D1 batch is transactional: no partial card, settings, history or audit writes.
  // No-op if the read versions still match. A missing/deleted or changed row
  // deliberately violates the existing NOT NULL constraint and aborts the entire D1 batch.
  const guard = c.env.DB.prepare(IK_PERSON_CARD_VERSION_GUARD_SQL)
    .bind(employeeId,companyId,employeeId,companyId,text(current.updated_at),text(currentCard?.updated_at));
  try {
    await c.env.DB.batch([guard,...statements]);
  } catch (writeError) {
    const latest = await first(c,`SELECT e.updated_at,s.updated_at AS card_updated_at FROM hr_monthly_employees e
      LEFT JOIN ik_person_card_settings s ON s.employee_id=e.id AND s.main_company_id=e.main_company_id
      WHERE e.id=? AND e.main_company_id=?`,[employeeId,companyId]);
    if (!latest || text(latest.updated_at)!==text(current.updated_at) || text(latest.card_updated_at)!==text(currentCard?.updated_at))
      return error(c,409,"PERSONNEL_VERSION_CONFLICT","Kart başka bir oturumda değişti. Hiçbir kısmi yazım yapılmadı; kartı yenileyin.");
    throw writeError;
  }
  const freshVersionRow = await first(c, `SELECT e.*,s.extra_payment_amount,s.base_employee_id,s.legal_deduction_type,s.garnishment_active,s.garnishment_amount,s.garnishment_source,s.legal_start_period,s.legal_end_period,s.garnishment_note,s.updated_at AS card_updated_at
      FROM hr_monthly_employees e
      LEFT JOIN ik_person_card_settings s ON s.employee_id=e.id AND s.main_company_id=e.main_company_id
      WHERE e.id=? AND e.main_company_id=? LIMIT 1`, [employeeId, companyId]);
  const freshVersion = [text(freshVersionRow?.updated_at), text(freshVersionRow?.card_updated_at)].filter(Boolean).sort().at(-1) || "";
  if (!freshVersionRow || freshVersion !== timestamp) return error(c, 409, "PERSONNEL_VERSION_CONFLICT", "Kart kaydı başka bir güncellemeyle çakıştı. Güncel kartı yeniden okuyun.");
  return okData(c, {
    employeeId, saved: true, code: text(freshVersionRow?.code), version: freshVersion, updatedAt: freshVersion,
    mainCompanyId: companyId, masterCard: {
      ...mapMonthly(freshVersionRow || {}), cardNo, identityNo: text(body.identityNo), phone: text(body.phone),
      payrollIncluded: body.payrollIncluded !== false, exitDate: effectiveExitDate, activePassive, personnelStatus, deductionHourlyBase,
      effectiveBaseSalary: baseEmployee ? referenceSalary : value.salary, effectiveExtra: extraPaymentAmount,
      fixedEntitlement: Math.round((value.bankAmount + value.cashAmount) * 100) / 100,
    },
    baseEmployeeId, extraPaymentAmount,
    legalDeductionType: legalType, garnishmentSource: legalSource,
    overtimeHourlyBase, deductionHourlyBase,
    personnelStatus, period, sgkCovered, sgkDays, effectiveDate,
    periodComplianceSkipped: periodLocked || preservePeriodCompliance,
    changedFields: trackedChanges.map(([field]) => field),
  });
}
async function adminMaintainPerson(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const companyId = companyIdOf(c, body);
  const employeeId = text(c.req.param("employeeId"));
  const user = await getAuthenticatedUser(c);
  if (!user) return error(c, 401, "UNAUTHORIZED", "Oturum doğrulanamadı.");
  if (!ikAdminRole(user.role)) {
    return error(c, 403, "ADMIN_REQUIRED", "Personel numarası değiştirme ve kalıcı silme yalnız yönetici onayıyla yapılabilir.");
  }

  const current = await first(c, "SELECT * FROM hr_monthly_employees WHERE id=? AND main_company_id=? LIMIT 1", [employeeId, companyId]);
  if (!current) return error(c, 404, "NOT_FOUND", "Personel bulunamadı.");
  const currentCode = normalizeHknPersonnelCode(current.code) || text(current.code);
  const action = upper(body.action);
  const reason = text(body.reason);

  if (action === "RECODE") {
    const nextCode = normalizeHknPersonnelCode(body.personnelCode || body.code);
    if (!nextCode) return error(c, 400, "PERSONNEL_CODE_INVALID", "Personel kodu HKN-01 biçiminde olmalıdır.");
    if (nextCode === currentCode) return okData(c, { employeeId, code: currentCode, changed: false });
    const duplicate = await first(c, "SELECT id,full_name FROM hr_monthly_employees WHERE main_company_id=? AND UPPER(TRIM(code))=UPPER(TRIM(?)) AND id<>? LIMIT 1", [companyId, nextCode, employeeId]);
    if (duplicate) return error(c, 409, "DUPLICATE_PERSONNEL_CODE", `${nextCode} başka bir personele ait.`);

    const timestamp = nowIso();
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE hr_monthly_employees SET code=?,updated_at=? WHERE id=? AND main_company_id=?").bind(nextCode, timestamp, employeeId, companyId),
      c.env.DB.prepare(`INSERT INTO ik_person_card_settings(employee_id,main_company_id,personel_kodu,updated_at)
        VALUES (?,?,?,?) ON CONFLICT(employee_id) DO UPDATE SET personel_kodu=excluded.personel_kodu,updated_at=excluded.updated_at`)
        .bind(employeeId, companyId, nextCode, timestamp),
      c.env.DB.prepare(`INSERT INTO ik_employee_change_history
        (id,main_company_id,employee_id,change_type,field_name,old_value,new_value,effective_date,note,actor_user_id,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(crypto.randomUUID(), companyId, employeeId, "ADMIN_PERSONNEL_CODE", "personnelCode", currentCode, nextCode, hrTodayIstanbul(), reason || "Yönetici tarafından personel kodu düzeltildi.", text(user.id), timestamp),
    ]);
    await audit(c, {
      mainCompanyId: companyId,
      employeeId,
      entityType: "PERSONEL",
      action: "ADMIN_RECODE",
      summary: `${text(current.full_name)} personel kodu ${currentCode} → ${nextCode} değiştirildi.`,
      details: { oldCode: currentCode, newCode: nextCode, reason, actorUserId: text(user.id), actorRole: text(user.role) },
    });
    return okData(c, { employeeId, oldCode: currentCode, code: nextCode, changed: true });
  }

  if (action === "MERGE") {
    const targetEmployeeId = text(body.targetEmployeeId);
    if (!targetEmployeeId || targetEmployeeId === employeeId) {
      return error(c, 400, "MERGE_TARGET_INVALID", "Birleştirme için farklı bir doğru personel seçilmelidir.");
    }
    const target = await first(c, "SELECT * FROM hr_monthly_employees WHERE id=? AND main_company_id=? LIMIT 1", [targetEmployeeId, companyId]);
    if (!target) return error(c, 404, "MERGE_TARGET_NOT_FOUND", "Doğru personel kaydı bulunamadı.");
    const targetCode = normalizeHknPersonnelCode(target.code) || text(target.code);
    const mergeReason = reason || "Yönetici tarafından mükerrer personel kaydı doğru personelle birleştirildi.";

    const tables = await all(c, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
    const skipTables = new Set(["hr_monthly_employees", "ik_person_card_settings", "ik_person_hr_profiles"]);
    const statements: D1PreparedStatement[] = [];
    const moved: Array<{ table: string; count: number }> = [];

    for (const row of tables) {
      const table = text(row.name);
      if (!/^[A-Za-z0-9_]+$/.test(table) || skipTables.has(table)) continue;
      let columns: Row[] = [];
      try { columns = await all(c, `SELECT name FROM pragma_table_info('${table}')`); } catch { continue; }
      if (!columns.some((column) => text(column.name) === "employee_id")) continue;
      let count = 0;
      try {
        const countRow = await first(c, `SELECT COUNT(*) AS count FROM "${table}" WHERE employee_id=?`, [employeeId]);
        count = number(countRow?.count);
      } catch { continue; }
      if (!count) continue;
      statements.push(c.env.DB.prepare(`UPDATE "${table}" SET employee_id=? WHERE employee_id=?`).bind(targetEmployeeId, employeeId));
      moved.push({ table, count });
    }

    try {
      statements.push(
        c.env.DB.prepare("UPDATE ik_person_card_settings SET base_employee_id=NULL,updated_at=? WHERE employee_id=? AND base_employee_id=?")
          .bind(nowIso(), targetEmployeeId, employeeId),
        c.env.DB.prepare("UPDATE ik_person_card_settings SET base_employee_id=?,updated_at=? WHERE base_employee_id=? AND employee_id<>?")
          .bind(targetEmployeeId, nowIso(), employeeId, targetEmployeeId),
        c.env.DB.prepare("DELETE FROM ik_person_card_settings WHERE employee_id=? AND main_company_id=?")
          .bind(employeeId, companyId),
        c.env.DB.prepare("DELETE FROM ik_person_hr_profiles WHERE employee_id=? AND main_company_id=?")
          .bind(employeeId, companyId),
        c.env.DB.prepare(`INSERT INTO ik_employee_change_history
          (id,main_company_id,employee_id,change_type,field_name,old_value,new_value,effective_date,note,actor_user_id,created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(crypto.randomUUID(), companyId, targetEmployeeId, "ADMIN_PERSONNEL_MERGE_CODE_RETIRED", "personnelCode", currentCode, targetCode, hrTodayIstanbul(), mergeReason, text(user.id), nowIso()),
        c.env.DB.prepare("DELETE FROM hr_monthly_employees WHERE id=? AND main_company_id=?")
          .bind(employeeId, companyId),
      );
      await c.env.DB.batch(statements);
    } catch (cause) {
      return error(c, 409, "PERSONNEL_MERGE_CONFLICT",
        "Personel kayıtlarında aynı dönem/gün/grup için çakışan bağlı kayıt var. Birleştirme yapılmadı; çakışan kayıt önce düzeltilmelidir.");
    }

    try {
      await c.env.DB.prepare("DELETE FROM json_store WHERE scope='IK_PERSON_CARD_CALC' AND file_name LIKE ?")
        .bind(`%${employeeId}%`).run();
    } catch {}

    await audit(c, {
      mainCompanyId: companyId,
      employeeId: targetEmployeeId,
      entityType: "PERSONEL",
      action: "ADMIN_PERSONNEL_MERGE",
      summary: `${text(current.full_name)} (${currentCode}) kaydı ${text(target.full_name)} (${targetCode}) kaydıyla birleştirildi.`,
      details: {
        sourceEmployeeId: employeeId,
        sourceCode: currentCode,
        sourceName: text(current.full_name),
        targetEmployeeId,
        targetCode,
        targetName: text(target.full_name),
        reason: mergeReason,
        moved,
        actorUserId: text(user.id),
        actorRole: text(user.role),
      },
    });
    return okData(c, {
      merged: true,
      sourceEmployeeId: employeeId,
      sourceCode: currentCode,
      targetEmployeeId,
      targetCode,
      targetName: text(target.full_name),
      moved,
    });
  }

  if (action !== "HARD_DELETE") {
    return error(c, 400, "ADMIN_ACTION_INVALID", "Yönetici işlemi RECODE, MERGE veya HARD_DELETE olmalıdır.");
  }
  const deleteReason = reason || "Yönetici tarafından yanlış/mükerrer boş personel kaydı silindi.";

  const tables = await all(c, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  const cleanupTables = new Set(["ik_person_card_settings", "ik_person_hr_profiles", "ik_person_monthly_compliance"]);
  const auditTables = new Set(["ik_employee_change_history", "hr_monthly_audit_logs", "ik_audit_logs", "auth_security_audit"]);
  const blockers: Array<{ table: string; count: number }> = [];
  for (const row of tables) {
    const table = text(row.name);
    if (!/^[A-Za-z0-9_]+$/.test(table) || table === "hr_monthly_employees" || cleanupTables.has(table) || auditTables.has(table)) continue;
    let columns: Row[] = [];
    try { columns = await all(c, `SELECT name FROM pragma_table_info('${table}')`); } catch { continue; }
    const names = new Set(columns.map((column) => text(column.name)));
    const employeeColumn = names.has("employee_id") ? "employee_id" : names.has("person_id") ? "person_id" : "";
    if (!employeeColumn) continue;
    try {
      const countRow = await first(c, `SELECT COUNT(*) AS count FROM "${table}" WHERE "${employeeColumn}"=?`, [employeeId]);
      const count = number(countRow?.count);
      if (count > 0) blockers.push({ table, count });
    } catch {}
  }
  if (blockers.length) {
    return error(c, 409, "PERSONNEL_HAS_OPERATIONAL_HISTORY",
      "Bu kayıtta geçmiş işlem var; doğrudan silinemez. Doğru Personel seçip Birleştir işlemini kullanın.");
  }

  const timestamp = nowIso();
  try { await c.env.DB.prepare("UPDATE ik_person_card_settings SET base_employee_id=NULL,updated_at=? WHERE base_employee_id=?").bind(timestamp, employeeId).run(); } catch {}
  for (const table of cleanupTables) {
    try {
      const exists = await first(c, "SELECT name FROM sqlite_master WHERE type='table' AND name=? LIMIT 1", [table]);
      if (exists?.name) await c.env.DB.prepare(`DELETE FROM "${table}" WHERE employee_id=?`).bind(employeeId).run();
    } catch {}
  }
  try {
    await c.env.DB.prepare("DELETE FROM json_store WHERE scope='IK_PERSON_CARD_CALC' AND file_name LIKE ?").bind(`%${employeeId}%`).run();
  } catch {}

  await c.env.DB.prepare(`INSERT INTO ik_employee_change_history
    (id,main_company_id,employee_id,change_type,field_name,old_value,new_value,effective_date,note,actor_user_id,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(crypto.randomUUID(), companyId, employeeId, "ADMIN_PERSONNEL_CODE_RETIRED", "personnelCode", currentCode, "RETIRED", hrTodayIstanbul(), deleteReason, text(user.id), timestamp).run();

  const deleted = await c.env.DB.prepare("DELETE FROM hr_monthly_employees WHERE id=? AND main_company_id=?").bind(employeeId, companyId).run();
  if (!number(deleted.meta?.changes)) return error(c, 500, "HARD_DELETE_FAILED", "Personel ana kaydı silinemedi.");

  await audit(c, {
    mainCompanyId: companyId,
    employeeId: null,
    entityType: "PERSONEL",
    action: "ADMIN_HARD_DELETE",
    summary: `${text(current.full_name)} (${currentCode}) yanlış/mükerrer personel kaydı yönetici onayıyla kalıcı silindi.`,
    details: { deletedEmployeeId: employeeId, code: currentCode, fullName: text(current.full_name), reason: deleteReason, actorUserId: text(user.id), actorRole: text(user.role) },
  });
  return okData(c, { employeeId, code: currentCode, fullName: text(current.full_name), deleted: true });
}

async function saveAdvancedBulkCompensation(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const companyId = companyIdOf(c, body);
  const employeeIds = Array.isArray(body.employeeIds)
    ? [...new Set(body.employeeIds.map((value: unknown) => text(value)).filter(Boolean))]
    : [];
  if (!employeeIds.length) return error(c, 400, "EMPLOYEE_REQUIRED", "Toplu düzenleme için en az bir personel seçilmelidir.");

  const action = upper(body.action);
  if (!["SALARY_PERCENT", "ROAD_SET", "ROAD_PERCENT"].includes(action)) {
    return error(c, 400, "BULK_COMPENSATION_ACTION_INVALID", "Toplu ücret işlemi geçersiz.");
  }
  const effectiveDate = hrDateOnly(body.effectiveDate) || hrTodayIstanbul();
  const lock = await rejectAdvancedPeriodLocked(c, companyId, number(effectiveDate.slice(0, 4)), number(effectiveDate.slice(5, 7)));
  if (lock) return lock;

  const percent = number(body.percent);
  const value = number(body.value);
  if (action.endsWith("_PERCENT") && (percent <= -100 || percent > 500)) {
    return error(c, 400, "PERCENT_INVALID", "Yüzde değişim -100 ile 500 arasında olmalıdır.");
  }
  if (action === "ROAD_SET" && value < 0) {
    return error(c, 400, "ROAD_VALUE_INVALID", "Yol yardımı negatif olamaz.");
  }

  const placeholders = employeeIds.map(() => "?").join(",");
  const rows = await all(c, `SELECT e.id,e.full_name,e.code,e.salary,e.road_allowance,e.bank_payment_type,e.bank_amount,e.cash_amount,
    s.base_employee_id,s.extra_payment_amount,r.salary AS reference_salary
    FROM hr_monthly_employees e
    LEFT JOIN ik_person_card_settings s ON s.employee_id=e.id AND s.main_company_id=e.main_company_id
    LEFT JOIN hr_monthly_employees r ON r.id=s.base_employee_id AND r.main_company_id=e.main_company_id
    WHERE e.main_company_id=? AND e.id IN (${placeholders})`, [companyId, ...employeeIds]);
  if (rows.length !== employeeIds.length) return error(c, 400, "INVALID_EMPLOYEE", "Seçimde başka firmaya ait veya bulunamayan personel var.");

  const note = text(body.note) || (action === "SALARY_PERCENT"
    ? `Toplu maaş değişimi %${percent}`
    : action === "ROAD_SET" ? `Toplu yol yardımı: ${value}` : `Toplu yol değişimi %${percent}`);
  const statements: D1PreparedStatement[] = [];
  const preview: Row[] = [];
  const timestamp = nowIso();

  for (const row of rows) {
    const oldSalary = number(row.salary);
    const oldRoad = number(row.road_allowance);
    const hasReference = Boolean(text(row.base_employee_id));
    const oldPay = resolveReferencePay(oldSalary, row.reference_salary, row.extra_payment_amount, hasReference);
    const nextSalary = action === "SALARY_PERCENT" ? Math.max(0, Math.round(oldPay.actualSalary * (1 + percent / 100) * 100) / 100) : oldSalary;
    const nextRoad = action === "ROAD_SET"
      ? Math.max(0, Math.round(value * 100) / 100)
      : action === "ROAD_PERCENT" ? Math.max(0, Math.round(oldRoad * (1 + percent / 100) * 100) / 100) : oldRoad;
    const field = action === "SALARY_PERCENT" ? "salary" : "roadAllowance";
    const before = action === "SALARY_PERCENT" ? oldPay.actualSalary : oldRoad;
    const after = action === "SALARY_PERCENT" ? nextSalary : nextRoad;
    if (Math.abs(after - before) <= 0.001) continue;

    let nextExtra = number(row.extra_payment_amount);
    if (hasReference && action === "SALARY_PERCENT") {
      if (row.reference_salary === null || row.reference_salary === undefined) return error(c, 409, "REFERENCE_EMPLOYEE_MISSING", "Referans personel bulunamadı. Toplu ücret işlemi yapılmadı.");
      const referenceRow = rows.find(candidate => text(candidate.id) === text(row.base_employee_id));
      if (referenceRow?.base_employee_id) return error(c, 409, "REFERENCE_CHAIN_REVIEW_REQUIRED", "Zincirli referans maaşları tekli karttan düzenleyin. Toplu işlem yapılmadı.");
      const nextReference = referenceRow ? Math.round(number(row.reference_salary) * (1 + percent / 100) * 100) / 100 : number(row.reference_salary);
      nextExtra = Math.round((nextSalary - nextReference) * 100) / 100;
      if (nextExtra < 0) return error(c, 409, "REFERENCE_SALARY_EXCEEDS_REAL", "Toplu artış sonucu gerçek maaş referansın altına düşüyor. Hiçbir kayıt değiştirilmedi.");
      if (nextExtra !== number(row.extra_payment_amount)) {
        statements.push(c.env.DB.prepare("UPDATE ik_person_card_settings SET extra_payment_amount=?,updated_at=? WHERE employee_id=? AND main_company_id=?")
          .bind(nextExtra, timestamp, text(row.id), companyId));
        statements.push(c.env.DB.prepare(`INSERT INTO ik_employee_change_history
          (id,main_company_id,employee_id,change_type,field_name,old_value,new_value,effective_date,note,actor_user_id,created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(), companyId, text(row.id), "COMPENSATION", "extraPaymentAmount", text(row.extra_payment_amount), text(nextExtra), effectiveDate, note, text(body.userId || body.userName) || "IK", timestamp));
      }
    }
    const planSalary = hasReference && action !== "SALARY_PERCENT" ? oldPay.actualSalary : nextSalary;
    const plan = calculatePermanentPaymentPlan(planSalary, nextRoad, nextExtra, hasReference, row.bank_payment_type, row.bank_amount);
    statements.push(
      c.env.DB.prepare("UPDATE hr_monthly_employees SET salary=?,road_allowance=?,bank_amount=?,cash_amount=?,updated_at=? WHERE id=? AND main_company_id=?")
        .bind(nextSalary, nextRoad, plan.bank, plan.cash, timestamp, text(row.id), companyId),
      c.env.DB.prepare(`INSERT INTO ik_employee_change_history
        (id,main_company_id,employee_id,change_type,field_name,old_value,new_value,effective_date,note,actor_user_id,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(crypto.randomUUID(), companyId, text(row.id), "COMPENSATION", field, text(action === "SALARY_PERCENT" ? oldSalary : before), text(after), effectiveDate, note, text(body.userId || body.userName) || "IK", timestamp),
      c.env.DB.prepare(`INSERT INTO hr_salary_contracts
        (id,employee_id,salary,road_allowance,bank_payment_type,bank_amount,cash_amount,contract_type,contract_start,contract_end,effective_date,note,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(crypto.randomUUID(), text(row.id), nextSalary, nextRoad, text(row.bank_payment_type) || "BANKA_ELDEN",
          plan.bank, plan.cash, "Toplu ücret değişikliği", effectiveDate, null, effectiveDate, note, timestamp),
    );
    for (const [planField, oldAmount, newAmount] of [
      ["bankAmount", number(row.bank_amount), plan.bank],
      ["cashAmount", number(row.cash_amount), plan.cash],
    ] as const) {
      if (Math.abs(newAmount - oldAmount) < 0.005) continue;
      statements.push(c.env.DB.prepare(`INSERT INTO ik_employee_change_history
        (id,main_company_id,employee_id,change_type,field_name,old_value,new_value,effective_date,note,actor_user_id,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(), companyId, text(row.id), "COMPENSATION", planField, text(oldAmount), text(newAmount), effectiveDate, note, text(body.userId || body.userName) || "IK", timestamp));
    }
    preview.push({
      employeeId: text(row.id), fullName: text(row.full_name), code: text(row.code),
      field, before, after, difference: Math.round((after - before) * 100) / 100,
    });
  }

  if (!preview.length) return okData(c, { changed: 0, rows: [], effectiveDate, message: "Seçili personelde değişecek tutar yok." });
  await c.env.DB.batch(statements);
  await audit(c, {
    mainCompanyId: companyId,
    period: effectiveDate.slice(0, 7),
    entityType: "UCRET",
    action: "BULK_COMPENSATION_UPDATE",
    summary: `${preview.length} personelde toplu ücret/yol düzenlemesi yapıldı.`,
    details: { action, percent, value, effectiveDate, note, employeeIds, rows: preview },
  });
  return okData(c, { changed: preview.length, rows: preview, effectiveDate, action, note });
}

function monthlyEmployeeCardStatement(c: Context<AppEnv>, employeeId: string, companyId: string, value: ReturnType<typeof monthlyValues>, timestamp: string) {
  return c.env.DB.prepare("UPDATE hr_monthly_employees SET code=?,full_name=?,department=?,title=?,work_type=?,sgk_status=?,status=?,hire_date=?,salary=?,road_allowance=?,bank_payment_type=?,bank_amount=?,cash_amount=?,overtime_hourly_base=?,annual_leave_entitlement=?,annual_leave_carryover=?,note=?,updated_at=? WHERE id=? AND main_company_id=?").bind(value.code || null, value.fullName, value.department, value.title, value.workType, value.sgkStatus, value.status, value.hireDate, value.salary, value.roadAllowance, value.bankPaymentType, value.bankAmount, value.cashAmount, value.overtimeHourlyBase, value.annualLeaveEntitlement, value.annualLeaveCarryover, value.note, timestamp, employeeId, companyId);
}

async function saveAdvancedPayrollOverride(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const companyId = companyIdOf(c, body);
  const employeeId = text(body.employeeId || body.personId);
  const year = number(body.year) || new Date().getFullYear();
  const month = number(body.month) || new Date().getMonth() + 1;
  const period = `${year}-${String(month).padStart(2, "0")}`;
  const payrollLock = await rejectAdvancedPeriodLocked(c, companyId, year, month);
  if (payrollLock) return payrollLock;
  const override = body.override && typeof body.override === "object" && !Array.isArray(body.override) ? body.override as Row : {};
  const employee = await first(c, `SELECT e.*, s.extra_payment_amount, s.base_employee_id FROM hr_monthly_employees e LEFT JOIN ik_person_card_settings s ON s.employee_id=e.id AND s.main_company_id=e.main_company_id WHERE e.id=? AND e.main_company_id=?`, [employeeId, companyId]);
  if (!employee) return error(c, 404, "NOT_FOUND", "Personel bulunamadı.");
  const existing = await first(c, "SELECT * FROM hr_payrolls_v2 WHERE main_company_id=? AND year=? AND month=? AND employee_id=?", [companyId, year, month, employeeId]);
  if (upper(existing?.status) === "PAID") return error(c, 409, "PAYROLL_PAID_LOCKED", "Ödenmiş bordro yetkili düzeltme olmadan değiştirilemez.");
  const reference = text(employee.base_employee_id)
    ? await first(c, "SELECT salary FROM hr_monthly_employees WHERE id=? AND main_company_id=?", [text(employee.base_employee_id), companyId])
    : null;
  if (text(employee.base_employee_id) && !reference) return error(c, 409, "REFERENCE_EMPLOYEE_MISSING", "Referans personel bulunamadı; EK hesaplaması güvenle yapılamaz.");
  const compensation = resolveReferencePay(employee.salary, reference?.salary, employee.extra_payment_amount, Boolean(employee.base_employee_id));
  const salary = compensation.salary;
  const premium = compensation.extra;
  const allAdjustments = await adjustmentRows(c, companyId);
  const normalizeType = (value: unknown) => { const valueUpper = financeKey(value); if (valueUpper.includes("TOPLU") && valueUpper.includes("AVANS")) return "TOPLU_AVANS"; if (valueUpper.includes("AVANS")) return "AVANS"; if (valueUpper.includes("HACIZ") || valueUpper.includes("HACİZ")) return "HACIZ"; if (valueUpper.includes("ICRA") || valueUpper.includes("İCRA")) return "ICRA"; if (((valueUpper.includes("EKSIK") || valueUpper.includes("EKSİK")) && (valueUpper.includes("GUN") || valueUpper.includes("GÜN") || valueUpper.includes("SAAT"))) || valueUpper.includes("DEVAMSIZ") || valueUpper.includes("GELMEDI") || valueUpper.includes("GELMEDİ")) return "KESINTI"; if (valueUpper.includes("KESINT")) return "KESINTI"; if (valueUpper.includes("MESAI")) return "MESAI"; return valueUpper; };
  const own = allAdjustments.filter((item) => text(item.employeeId) === employeeId && text(item.date).startsWith(period) && !upper(item.payrollEffect).includes("SADECE"));
  const overtime = own.filter((item) => normalizeType(item.adjustmentType) === "MESAI").reduce((sum, item) => sum + number(item.amount), 0);
  const advanceRows = own.filter((item) => ["AVANS", "TOPLU_AVANS"].includes(normalizeType(item.adjustmentType)));
  const deductionRows = own.filter((item) => normalizeType(item.adjustmentType) === "KESINTI");
  const legalRows = own.filter((item) => ["ICRA", "HACIZ"].includes(normalizeType(item.adjustmentType)));
  const advanceDefault = advanceRows.reduce((sum, item) => sum + number(item.amount), 0);
  const deductionDefault = deductionRows.reduce((sum, item) => sum + number(item.amount), 0);
  const garnishmentDefault = legalRows.reduce((sum, item) => sum + number(item.amount), 0);
  const bankDeductions = [...advanceRows, ...deductionRows, ...legalRows].filter((item) => upper(item.paymentMethod).includes("BANKA")).reduce((sum, item) => sum + number(item.amount), 0);
  const road = number(employee.road_allowance);
  const overtimeFinal = overtime;
  const deduction = deductionDefault;
  const advance = advanceDefault;
  const garnishment = garnishmentDefault;
  const { net: calculatedTotal } = calculatePayrollAmounts({
    salary,
    road,
    extra: premium,
    overtime: overtimeFinal,
    advance,
    deduction,
    garnishment,
  });
  const defaultPayment = paymentSplitByTypeAndSource(employee.bank_payment_type, calculatedTotal, employee.bank_amount, bankDeductions);
  const bankProvided = override.bank !== undefined;
  const cashProvided = override.cash !== undefined;
  let bank = bankProvided ? Math.max(0, number(override.bank)) : defaultPayment.bank;
  let cash = cashProvided ? Math.max(0, number(override.cash)) : defaultPayment.cash;
  if (bankProvided && !cashProvided) cash = Math.max(calculatedTotal - bank, 0);
  if (!bankProvided && cashProvided) bank = Math.max(calculatedTotal - cash, 0);
  const paymentDiff = Math.round((bank + cash - calculatedTotal) * 100) / 100;
  if (Math.abs(paymentDiff) > 0.01) {
    return error(c, 409, "PAYMENT_TOTAL_MISMATCH", "Banka + elden toplamı net ödenecek tutara eşit olmalıdır.");
  }
  if ((defaultPayment.mode === "ELDEN" && bank > 0.01) || (defaultPayment.mode === "BANKA" && cash > 0.01)) return error(c, 409, "PAYMENT_CHANNEL_CARD_REQUIRED", "Ödeme kanalı personel kartından belirlenir.");
  const total = calculatedTotal;
  const timestamp = nowIso();
  const id = text(existing?.id) || crypto.randomUUID();
  await c.env.DB.prepare(`INSERT INTO hr_payrolls_v2 (id,main_company_id,year,month,employee_id,salary,road_allowance,overtime_amount,premium_amount,garnishment_amount,deduction_amount,advance_amount,bank_amount,cash_amount,total_amount,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(main_company_id,year,month,employee_id) DO UPDATE SET salary=excluded.salary,road_allowance=excluded.road_allowance,overtime_amount=excluded.overtime_amount,premium_amount=excluded.premium_amount,garnishment_amount=excluded.garnishment_amount,deduction_amount=excluded.deduction_amount,advance_amount=excluded.advance_amount,bank_amount=excluded.bank_amount,cash_amount=excluded.cash_amount,total_amount=excluded.total_amount,status=excluded.status,updated_at=excluded.updated_at`).bind(id, companyId, year, month, employeeId, salary, road, overtimeFinal, premium, garnishment, deduction, advance, bank, cash, total, "OVERRIDE", text(existing?.created_at) || timestamp, timestamp).run();
  const saved = await first(c, "SELECT * FROM hr_payrolls_v2 WHERE main_company_id=? AND year=? AND month=? AND employee_id=?", [companyId, year, month, employeeId]);
  await audit(c, { mainCompanyId: companyId, period, employeeId, entityType: "BORDRO", action: "OVERRIDE", summary: "Bordro ödeme planı güncellendi.", details: { reason: text(body.reason), premiumAmount: premium, garnishmentAmount: garnishment, bank, cash, total } });
  return okData(c, mapPayroll(saved || { id, main_company_id: companyId, year, month, employee_id: employeeId, salary, road_allowance: road, overtime_amount: overtimeFinal, premium_amount: premium, garnishment_amount: garnishment, deduction_amount: deduction, advance_amount: advance, bank_amount: bank, cash_amount: cash, total_amount: total, status: "OVERRIDE" }));
}

async function saveAdvancedPayrollFinalControl(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const companyId = companyIdOf(c, body);
  const employeeId = text(body.employeeId);
  const year = number(body.year) || new Date().getFullYear();
  const month = number(body.month) || new Date().getMonth() + 1;
  const period = `${year}-${String(month).padStart(2, "0")}`;
  const payrollLock = await rejectAdvancedPeriodLocked(c, companyId, year, month);
  if (payrollLock) return payrollLock;

  const employee = await first(c, "SELECT * FROM hr_monthly_employees WHERE id=? AND main_company_id=? LIMIT 1", [employeeId, companyId]);
  if (!employee) return error(c, 404, "NOT_FOUND", "Personel bulunamadı.");
  const currentCard = await first(c, "SELECT * FROM ik_person_card_settings WHERE employee_id=? AND main_company_id=? LIMIT 1", [employeeId, companyId]);
  const currentVersion = [text(employee.updated_at), text(currentCard?.updated_at)].filter(Boolean).sort().at(-1) || text(employee.updated_at || employee.created_at);
  const expectedVersion = text(body.expectedVersion);
  if (expectedVersion && expectedVersion !== currentVersion) {
    return error(c, 409, "PERSONNEL_VERSION_CONFLICT", "Personel/ücret kaynağı başka bir oturumda değişti. Güncel kaydı yükleyip son kontrolü tekrar yapın.");
  }
  const updatePersonnelCard = body.updatePersonnelCard === true;
  const personnelEffectiveDate = hrDateOnly(body.effectiveDate) || hrTodayIstanbul();
  const existing = await first(c, "SELECT id,status,created_at,updated_at FROM hr_payrolls_v2 WHERE main_company_id=? AND year=? AND month=? AND employee_id=? LIMIT 1", [companyId, year, month, employeeId]);
  const expectedPayrollVersion = text(body.expectedPayrollVersion);
  if (expectedPayrollVersion && text(existing?.updated_at) !== expectedPayrollVersion) {
    return error(c, 409, "PAYROLL_VERSION_CONFLICT", "Aylık bordro başka bir oturumda değişti. Kaydı yeniden yükleyip kontrol edin.");
  }
  if (upper(existing?.status) === "PAID") {
    return error(c, 409, "PAYROLL_PAID_LOCKED", "Ödenmiş bordro sessizce değiştirilemez. Önce yetkili ödeme düzeltmesi yapılmalıdır.");
  }

  const desired = {
    salary: Math.max(0, number(body.salary)),
    road: Math.max(0, number(body.road)),
    extra: Math.max(0, number(body.extra)),
    overtime: Math.max(0, number(body.overtime)),
    advance: Math.max(0, number(body.advance)),
    deduction: Math.max(0, number(body.deduction)),
    garnishment: Math.max(0, number(body.garnishment)),
    bank: Math.max(0, number(body.bank)),
    cash: Math.max(0, number(body.cash)),
  };
  const referenceId = text(currentCard?.base_employee_id);
  const referenceEmployee = referenceId
    ? await first(c, "SELECT id,salary FROM hr_monthly_employees WHERE id=? AND main_company_id=? LIMIT 1", [referenceId, companyId])
    : null;
  if (referenceId && !referenceEmployee) return error(c, 409, "REFERENCE_EMPLOYEE_MISSING", "Bağlı referans personel bulunamadı; bordro ana maaşı güvenle kaydedilemez.");
  if (updatePersonnelCard && referenceEmployee && Math.abs(desired.salary - number(referenceEmployee.salary)) > 0.01) {
    return error(c, 409, "REFERENCE_BASE_MISMATCH", "Ana maaş referans maaşla eşleşmiyor. Personel referansını ve EK farkını kontrol edin.");
  }
  if (!updatePersonnelCard && body.allowMonthlyZeroExtra === true && desired.extra !== 0) {
    return error(c, 400, "MONTHLY_EXTRA_OVERRIDE_INVALID", "Aylık EK sıfırlama izni yalnız EK=0 olduğunda kullanılabilir.");
  }
  // A permanent EK cannot be silently erased by a stale month-only form.
  // Month-only EK=0 needs the explicit confirmation flag; card editing is separate.
  const permanentExtra = resolveReferencePay(employee.salary, referenceEmployee?.salary, currentCard?.extra_payment_amount, Boolean(referenceId)).extra;
  if (!updatePersonnelCard && permanentExtra > 0 && desired.extra === 0 && body.allowMonthlyZeroExtra !== true) {
    return error(c, 409, "MONTHLY_EXTRA_ZERO_CONFIRM_REQUIRED", "Personel kartında kalıcı EK vardır. Yalnız bu ay için EK=0 işlemini Son Kontrol ekranında ayrıca onaylayın.");
  }
  const realSalaryForMaster = referenceEmployee ? Math.round((desired.salary + desired.extra) * 100) / 100 : desired.salary;
  const { earnings, net } = calculatePayrollAmounts(desired);
  const paymentDiff = Math.round((desired.bank + desired.cash - net) * 100) / 100;
  if (Math.abs(paymentDiff) > 0.01) {
    return error(c, 409, "PAYMENT_TOTAL_MISMATCH", "Banka + elden toplamı net ödenecek tutara eşit olmalıdır.");
  }

  const requestedPaymentType = upper(body.paymentType);
  const requestedOnlyCash = requestedPaymentType.includes("ELDEN") && !requestedPaymentType.includes("BANKA");
  const requestedOnlyBank = requestedPaymentType.includes("BANKA") && !requestedPaymentType.includes("ELDEN");
  const resolvedPaymentType = requestedOnlyCash ? "Elden" : requestedOnlyBank ? "Banka" : "BANKA_ELDEN";
  const masterMode = paymentSplitByTypeAndSource(employee.bank_payment_type, 0, 0).mode;
  if (!updatePersonnelCard && paymentSplitByTypeAndSource(resolvedPaymentType, 0, 0).mode !== masterMode) {
    return error(c, 409, "PAYMENT_CHANNEL_CARD_REQUIRED", "Ödeme tipi tek personel kartından belirlenir. Kartı güncelleyip tekrar kontrol edin.");
  }

  const allAdjustments = await adjustmentRows(c, companyId);
  const normalizeType = (value: unknown) => {
    const valueUpper = financeKey(value);
    if (valueUpper.includes("TOPLU") && valueUpper.includes("AVANS")) return "TOPLU_AVANS";
    if (valueUpper.includes("AVANS")) return "AVANS";
    if (valueUpper.includes("HACIZ") || valueUpper.includes("HACİZ")) return "HACIZ";
    if (valueUpper.includes("ICRA") || valueUpper.includes("İCRA")) return "ICRA";
    if (((valueUpper.includes("EKSIK") || valueUpper.includes("EKSİK")) && (valueUpper.includes("GUN") || valueUpper.includes("GÜN") || valueUpper.includes("SAAT"))) || valueUpper.includes("DEVAMSIZ") || valueUpper.includes("GELMEDI") || valueUpper.includes("GELMEDİ")) return "KESINTI";
    if (valueUpper.includes("KESINT")) return "KESINTI";
    if (valueUpper.includes("MESAI")) return "MESAI";
    return valueUpper;
  };
  const own = allAdjustments.filter((item) =>
    text(item.employeeId) === employeeId &&
    text(item.date).startsWith(period) &&
    !upper(item.payrollEffect).includes("SADECE")
  );
  const overtimeRows = own.filter((item) => normalizeType(item.adjustmentType) === "MESAI");
  const advanceRows = own.filter((item) => ["AVANS","TOPLU_AVANS"].includes(normalizeType(item.adjustmentType)));
  const deductionRows = own.filter((item) => normalizeType(item.adjustmentType) === "KESINTI");
  const legalRows = own.filter((item) => ["ICRA","HACIZ"].includes(normalizeType(item.adjustmentType)));
  const current = {
    overtime: overtimeRows.reduce((sum, item) => sum + number(item.amount), 0),
    advance: advanceRows.reduce((sum, item) => sum + number(item.amount), 0),
    deduction: deductionRows.reduce((sum, item) => sum + number(item.amount), 0),
    garnishment: legalRows.reduce((sum, item) => sum + number(item.amount), 0),
  };
  const toCents = (value: unknown) => Math.round(number(value) * 100);
  const currentBankDeductions = [...advanceRows, ...deductionRows, ...legalRows]
    .filter((item) => upper(item.paymentMethod).includes("BANKA"))
    .reduce((sum, item) => sum + number(item.amount), 0);

  const timestamp = nowIso();
  const correctionDate = hrDateOnly(body.date) || `${period}-${String(new Date(year, month, 0).getDate()).padStart(2, "0")}`;
  const reason = text(body.reason) || "Son bordro kontrolü";
  const statements: D1PreparedStatement[] = [];
  const sourceUpdateIds: string[] = [];
  const sourceCreatedIds: string[] = [];
  const sourceDeletedIds: string[] = [];
  const legalTypeUpdateIds: string[] = [];
  const normalizeSource = (value: unknown) => upper(value).includes("BANKA") ? "Banka" : "Elden";
  const advanceSource = normalizeSource(body.advanceSource);
  const deductionSource = normalizeSource(body.deductionSource);
  const garnishmentSource = normalizeSource(body.garnishmentSource);
  const legalTypeCode = financeKey(body.legalType) === "HACIZ" ? "HACIZ" : "ICRA";
  const legalType = legalTypeCode === "HACIZ" ? "Haciz" : "Icra";

  const reclassifySource = (rows: Row[], targetSource: string) => {
    for (const item of rows) {
      if (normalizeSource(item.paymentMethod) === targetSource) continue;
      const id = text(item.id);
      if (!id) continue;
      sourceUpdateIds.push(id);
      statements.push(
        c.env.DB.prepare("UPDATE hr_monthly_adjustments_v2 SET payment_method=? WHERE id=?")
          .bind(targetSource, id),
      );
    }
  };
  reclassifySource(advanceRows, advanceSource);
  reclassifySource(deductionRows, deductionSource);
  reclassifySource(legalRows, garnishmentSource);

  for (const item of legalRows) {
    if (normalizeType(item.adjustmentType) === legalTypeCode) continue;
    const id = text(item.id);
    if (!id) continue;
    legalTypeUpdateIds.push(id);
    statements.push(
      c.env.DB.prepare("UPDATE hr_monthly_adjustments_v2 SET adjustment_type=? WHERE id=?")
        .bind(legalType, id),
    );
  }

  const bankDeductionsAfter = Math.max(0, Math.round((
    (advanceSource === "Banka" ? desired.advance : 0) +
    (deductionSource === "Banka" ? desired.deduction : 0) +
    (garnishmentSource === "Banka" ? desired.garnishment : 0)
  ) * 100) / 100);

  const manualDeductionRows = deductionRows.filter((item) => {
    const valueUpper = financeKey(item.adjustmentType);
    return (valueUpper.includes("KESINT") || valueUpper.includes("KESİNT")) &&
      !valueUpper.includes("EKSIK") &&
      !valueUpper.includes("EKSİK") &&
      !valueUpper.includes("DEVAMSIZ") &&
      !valueUpper.includes("GELMEDI") &&
      !valueUpper.includes("GELMEDİ");
  });
  const derivedDeductionRows = deductionRows.filter((item) => !manualDeductionRows.some((manual) => text(manual.id) === text(item.id)));
  const derivedDeductionTotal = derivedDeductionRows.reduce((sum, item) => sum + number(item.amount), 0);
  if (toCents(desired.deduction) < toCents(derivedDeductionTotal)) {
    return error(c, 409, "DERIVED_DEDUCTION_LOCKED", "Kesinti toplamı eksik gün/saat gibi hesaplanan kaynakların altına indirilemez. Önce ilgili kaynak hareketini düzenleyin.");
  }
  const desiredManualDeduction = Math.max(Math.round((desired.deduction - derivedDeductionTotal) * 100) / 100, 0);
  const currentManualDeduction = manualDeductionRows.reduce((sum, item) => sum + number(item.amount), 0);

  const ensureUnambiguous = (label: string, rows: Row[], currentAmount: number, desiredAmount: number) => {
    if (toCents(currentAmount) === toCents(desiredAmount) || rows.length <= 1) return null;
    return error(c, 409, "FINANCE_SOURCE_AMBIGUOUS", label + " için birden fazla gerçek kaynak kaydı var. Toplamı tek satıra ezmemek için ilgili hareketi Mesai / Avans / Kesinti ekranından düzenleyin.");
  };
  const ambiguousOvertime = ensureUnambiguous("Mesai", overtimeRows, current.overtime, desired.overtime);
  if (ambiguousOvertime) return ambiguousOvertime;
  if (!overtimeRows.length && toCents(desired.overtime) > 0) {
    return error(c, 409, "OVERTIME_SOURCE_REQUIRED", "Mesai toplamı için önce gerçek bir Mesai kaydı gerekir. Saat ve oranı Mesai / Avans / Kesinti ekranından girin.");
  }

  if (overtimeRows.length === 1 && toCents(desired.overtime) === 0 && toCents(current.overtime) !== 0) {
    return error(c, 409, "OVERTIME_ZERO_REQUIRES_SOURCE", "Mesai sıfırlanacaksa gerçek hareketi alt listeden düzenleyin.");
  }
  const ambiguousAdvance = ensureUnambiguous("Avans", advanceRows, current.advance, desired.advance);
  if (ambiguousAdvance) return ambiguousAdvance;
  const ambiguousDeduction = ensureUnambiguous("Kesinti", manualDeductionRows, currentManualDeduction, desiredManualDeduction);
  if (ambiguousDeduction) return ambiguousDeduction;
  const ambiguousLegal = ensureUnambiguous("İcra / Haciz", legalRows, current.garnishment, desired.garnishment);
  if (ambiguousLegal) return ambiguousLegal;

  const syncOvertimeSource = () => {
    const target = Math.max(Math.round(desired.overtime * 100) / 100, 0);
    const currentAmount = overtimeRows.reduce((sum, item) => sum + number(item.amount), 0);
    if (toCents(target) === toCents(currentAmount)) return;
    const existingRow = overtimeRows[0];
    if (!existingRow) return;
    const id = text(existingRow.id);
    if (!id) return;
    
    sourceUpdateIds.push(id);
    statements.push(
      c.env.DB.prepare("UPDATE hr_monthly_adjustments_v2 SET amount=? WHERE id=?")
        .bind(target, id),
    );
  };

  const syncCanonicalSource = (rows: Row[], desiredAmount: number, adjustmentType: string, source: string) => {
    const target = Math.max(Math.round(desiredAmount * 100) / 100, 0);
    const currentAmount = rows.reduce((sum, item) => sum + number(item.amount), 0);
    if (toCents(target) === toCents(currentAmount)) return;
    const existingRow = rows[0];
    if (existingRow) {
      const id = text(existingRow.id);
      if (!id) return;
      if (toCents(target) === 0) {
        sourceDeletedIds.push(id);
        statements.push(c.env.DB.prepare("DELETE FROM hr_monthly_adjustments_v2 WHERE id=?").bind(id));
        return;
      }
      sourceUpdateIds.push(id);
      statements.push(c.env.DB.prepare("UPDATE hr_monthly_adjustments_v2 SET amount=?,payment_method=?,payroll_effect=?,adjustment_type=? WHERE id=?")
        .bind(target, normalizeSource(source), "Bordroya yansir", adjustmentType || text(existingRow.adjustmentType), id));
      return;
    }
    if (toCents(target) === 0) return;
    const id = crypto.randomUUID();
    sourceCreatedIds.push(id);
    statements.push(c.env.DB.prepare("INSERT INTO hr_monthly_adjustments_v2 (id,employee_id,date,adjustment_type,hour_or_day,amount,payment_method,payroll_effect,note,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
      .bind(id, employeeId, correctionDate, adjustmentType, 0, target, normalizeSource(source), "Bordroya yansir", reason, "APPROVED", timestamp));
  };

  syncOvertimeSource();
  syncCanonicalSource(advanceRows, desired.advance, advanceRows[0] ? text(advanceRows[0].adjustmentType) : "Avans", advanceSource);
  syncCanonicalSource(manualDeductionRows, desiredManualDeduction, manualDeductionRows[0] ? text(manualDeductionRows[0].adjustmentType) : "Ozel kesinti", deductionSource);
  syncCanonicalSource(legalRows, desired.garnishment, legalType, garnishmentSource);

  const resolvedUpper = upper(resolvedPaymentType);
  const onlyCash = resolvedUpper.includes("ELDEN") && !resolvedUpper.includes("BANKA");
  const onlyBank = resolvedUpper.includes("BANKA") && !resolvedUpper.includes("ELDEN");
  const bankPlan = onlyCash
    ? 0
    : onlyBank
      ? earnings
      : Math.min(earnings, Math.max(Math.round((desired.bank + bankDeductionsAfter) * 100) / 100, 0));
  const cashPlan = onlyBank ? 0 : onlyCash ? earnings : Math.max(Math.round((earnings - bankPlan) * 100) / 100, 0);
  // A permanent card never inherits this month's overtime or deductions.
  const permanentEarnings = Math.max(0, Math.round((desired.salary + desired.road + desired.extra) * 100) / 100);
  const permanentBankPlan = onlyCash ? 0 : onlyBank ? permanentEarnings : Math.min(permanentEarnings, bankPlan);
  const permanentCashPlan = onlyBank ? 0 : onlyCash ? permanentEarnings : Math.max(0, Math.round((permanentEarnings - permanentBankPlan) * 100) / 100);
  const canonicalPayment = paymentSplitByTypeAndSource(resolvedPaymentType, net, bankPlan, bankDeductionsAfter);
  if (Math.abs(canonicalPayment.bank - desired.bank) > 0.01 || Math.abs(canonicalPayment.cash - desired.cash) > 0.01) {
    return error(c, 409, "PAYMENT_SOURCE_MISMATCH", "Banka/Elden dağılımı hareket kaynaklarıyla uyumlu değil. Otomatik dengeleyip tekrar kaydedin.");
  }

  // The standard final-control save edits only this month's snapshot and finance sources.
  // Permanent master-card and salary-contract writes require the explicit second action.
  if (updatePersonnelCard) statements.push(
    c.env.DB.prepare(`UPDATE hr_monthly_employees
      SET salary=?,road_allowance=?,bank_payment_type=?,bank_amount=?,cash_amount=?,updated_at=?
      WHERE id=? AND main_company_id=?`)
      .bind(realSalaryForMaster, desired.road, resolvedPaymentType, permanentBankPlan, permanentCashPlan, timestamp, employeeId, companyId),
  );
  if (updatePersonnelCard) statements.push(
    c.env.DB.prepare(`INSERT INTO ik_person_card_settings
      (employee_id,main_company_id,payment_type,extra_payment_label,extra_payment_amount,updated_at)
      VALUES (?,?,?,?,?,?)
      ON CONFLICT(employee_id) DO UPDATE SET
        main_company_id=excluded.main_company_id,payment_type=excluded.payment_type,
        extra_payment_label=excluded.extra_payment_label,extra_payment_amount=excluded.extra_payment_amount,
        updated_at=excluded.updated_at`)
      .bind(employeeId, companyId, resolvedPaymentType, "EK", desired.extra, timestamp),
  );

  const financialChanges = [
    ["salary", number(employee.salary), realSalaryForMaster],
    ["roadAllowance", number(employee.road_allowance), desired.road],
    ["bankPaymentType", text(employee.bank_payment_type), resolvedPaymentType],
    ["bankAmount", number(employee.bank_amount), permanentBankPlan],
    ["cashAmount", number(employee.cash_amount), permanentCashPlan],
    ["extraPaymentAmount", number(currentCard?.extra_payment_amount), desired.extra],
  ].filter(([, before, after]) => String(before ?? "") !== String(after ?? ""));

  if (updatePersonnelCard) for (const [field, before, after] of financialChanges) {
    statements.push(
      c.env.DB.prepare(`INSERT INTO ik_employee_change_history
        (id,main_company_id,employee_id,change_type,field_name,old_value,new_value,effective_date,note,actor_user_id,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(crypto.randomUUID(), companyId, employeeId, "COMPENSATION", String(field), text(before), text(after), personnelEffectiveDate, reason, text(body.userId || body.userName) || "IK", timestamp),
    );
  }

  const salaryPlanChanged = financialChanges.some(([field]) => ["salary","roadAllowance","bankPaymentType","bankAmount","cashAmount"].includes(String(field)));
  if (updatePersonnelCard && salaryPlanChanged) {
    statements.push(
      c.env.DB.prepare(`INSERT INTO hr_salary_contracts
        (id,employee_id,salary,road_allowance,bank_payment_type,bank_amount,cash_amount,contract_type,contract_start,contract_end,effective_date,note,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(crypto.randomUUID(), employeeId, realSalaryForMaster, desired.road, resolvedPaymentType, permanentBankPlan, permanentCashPlan, "Personel kartı kalıcı güncelleme", personnelEffectiveDate, null, personnelEffectiveDate, reason, timestamp),
    );
  }

  const payrollId = text(existing?.id) || crypto.randomUUID();
  statements.push(
    c.env.DB.prepare(`INSERT INTO hr_payrolls_v2
      (id,main_company_id,year,month,employee_id,salary,road_allowance,overtime_amount,premium_amount,garnishment_amount,deduction_amount,advance_amount,bank_amount,cash_amount,total_amount,status,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(main_company_id,year,month,employee_id) DO UPDATE SET
        salary=excluded.salary,road_allowance=excluded.road_allowance,overtime_amount=excluded.overtime_amount,
        premium_amount=excluded.premium_amount,garnishment_amount=excluded.garnishment_amount,
        deduction_amount=excluded.deduction_amount,advance_amount=excluded.advance_amount,
        bank_amount=excluded.bank_amount,cash_amount=excluded.cash_amount,total_amount=excluded.total_amount,
        status=excluded.status,updated_at=excluded.updated_at`)
      .bind(
        payrollId, companyId, year, month, employeeId,
        desired.salary, desired.road, desired.overtime, desired.extra, desired.garnishment,
        desired.deduction, desired.advance, desired.bank, desired.cash, net, "OVERRIDE",
        text(existing?.created_at) || timestamp, timestamp,
      ),
  );

  const auditDetails = JSON.stringify({
    reason,
    scope: updatePersonnelCard ? "MONTH_AND_PERSONNEL_CARD" : "MONTH_ONLY",
    personnelEffectiveDate: updatePersonnelCard ? personnelEffectiveDate : null,
    allowMonthlyZeroExtra: !updatePersonnelCard && desired.extra === 0 && body.allowMonthlyZeroExtra === true,
    current,
    desired,
    net,
    sourceUpdateIds,
    sourceCreatedIds,
    sourceDeletedIds,
    legalTypeUpdateIds,
    paymentType: resolvedPaymentType,
    paymentChannelConfirmed: body.paymentChannelConfirmed === true,
    bankPlan,
    cashPlan,
    bankDeductionsBefore: currentBankDeductions,
    changes: [
      ...(updatePersonnelCard ? financialChanges.map(([field, before, after]) => ({ field, before, after })) : []),
      ...(["overtime", "advance", "deduction", "garnishment"].filter((key) => toCents(current[key]) !== toCents(desired[key])).map((field) => ({field, before: current[field], after: desired[field]}))),
    ],
    bankDeductionsAfter,
    sourceUpdateIds,
    legalTypeUpdateIds,
    financialChanges: updatePersonnelCard ? financialChanges.map(([field, before, after]) => ({ field, before, after })) : [],
  });
  statements.push(
    c.env.DB.prepare(`INSERT INTO hr_monthly_audit_logs
      (id,main_company_id,period,employee_id,entity_type,action,summary,details_json,created_at)
      VALUES (?,?,?,?,?,?,?,?,?)`)
      .bind(crypto.randomUUID(), companyId, period, employeeId, "BORDRO", "FINAL_CONTROL", updatePersonnelCard ? "Aylık bordro ve kalıcı personel kartı güncellendi." : "Yalnız aylık bordro ve dönem hareketleri güncellendi.", auditDetails, timestamp),
  );

  await c.env.DB.batch(statements);
  const freshVersionRow = await first(c, `SELECT e.updated_at,s.updated_at AS card_updated_at
      FROM hr_monthly_employees e
      LEFT JOIN ik_person_card_settings s ON s.employee_id=e.id AND s.main_company_id=e.main_company_id
      WHERE e.id=? AND e.main_company_id=? LIMIT 1`, [employeeId, companyId]);
  const version = [text(freshVersionRow?.updated_at), text(freshVersionRow?.card_updated_at)].filter(Boolean).sort().at(-1) || timestamp;

  return okData(c, {
    employeeId,
    period,
    current,
    final: { ...desired, actualSalary: realSalaryForMaster, total: net },
    paymentType: resolvedPaymentType,
    bankPlan,
    cashPlan,
    cardBankPlan: updatePersonnelCard ? permanentBankPlan : null,
    cardCashPlan: updatePersonnelCard ? permanentCashPlan : null,
    payrollVersion: timestamp,
    bankDeductions: bankDeductionsAfter,
    updatePersonnelCard,
    personnelEffectiveDate: updatePersonnelCard ? personnelEffectiveDate : null,
    version,
    updatedAt: version,
    changedFields: updatePersonnelCard ? financialChanges.map(([field]) => field) : [],
  });
}

// A payroll cannot become PAID from an outdated, unbalanced or already-paid
// snapshot. Keep this pure so the same rule is verified without production D1.
export function validatePayrollBatchTransition(savedRows: Row[], employeeIds: string[], projectionLines: Row[], targetStatus: unknown): { code: string; message: string } | null {
  const status = upper(targetStatus);
  if (status !== "CALCULATED" && status !== "PAID") {
    return { code: "PAYROLL_STATUS_INVALID", message: "Bordro durumu geçersiz. Yalnız Kaydet veya Ödendi işlemini kullanın." };
  }
  const bySavedId = new Map(savedRows.map((row) => [text(row.employee_id), row]));
  const byProjectionId = new Map(projectionLines.map((line) => [text(line.employeeId), line]));
  const cents = (value: unknown) => Math.round(number(value) * 100);
  for (const id of employeeIds) {
    const saved = bySavedId.get(id);
    if (!saved) return { code: "PAYROLL_NOT_FROZEN", message: "Bazı personellerin Son Kontrol kaydı eksik. Önce eksik kayıtları tamamlayın." };
    if (upper(saved.status) === "PAID") {
      return { code: "PAYROLL_PAID_LOCKED", message: "Ödenmiş bordro tekrar Kaydedildi/Ödendi durumuna alınamaz. Geçmiş ödeme korunuyor." };
    }
    if (!["OVERRIDE", "CALCULATED", "MANUAL_APPROVED"].includes(upper(saved.status))) {
      return { code: "PAYROLL_NOT_FROZEN", message: "Bazı personellerin bordrosu Son Kontrol ile sabitlenmemiş." };
    }
    const projection = byProjectionId.get(id);
    const final = projection?.final as Row | undefined;
    if (!final || projection?.frozen === true) {
      return { code: "PAYROLL_PROJECTION_MISSING", message: "Personelin güncel açık dönem bordrosu bulunamadı. Listeyi yenileyin." };
    }
    if (projection?.sourceChangedSinceSave === true) {
      return { code: "PAYROLL_SOURCE_CHANGED", message: "Personel kartı, EK veya hareketler son bordro kaydından sonra değişmiş. Son Kontrol ile tekrar kaydedin." };
    }
    const canonicalNet = calculatePayrollAmounts({
      salary: final.salaryPay, road: final.roadPay, extra: final.premiumAmount,
      overtime: final.overtimeAmount, advance: final.advanceAmount,
      deduction: final.deductionAmount, garnishment: final.garnishmentAmount,
    }).net;
    if (cents(canonicalNet) !== cents(final.total)
      || cents(final.bank) + cents(final.cash) !== cents(final.total)) {
      return { code: "PAYROLL_TOTAL_MISMATCH", message: "Maaş + Yol + EK + Mesai - Kesintiler veya Banka + Elden toplamı net ödemeyle eşleşmiyor." };
    }
    // The UI projection must also be the actual persisted snapshot being marked
    // PAID; never freeze a stale database row merely because its status exists.
    const columns: [unknown, unknown][] = [
      [saved.salary, final.salaryPay], [saved.road_allowance, final.roadPay],
      [saved.premium_amount, final.premiumAmount], [saved.overtime_amount, final.overtimeAmount],
      [saved.advance_amount, final.advanceAmount], [saved.deduction_amount, final.deductionAmount],
      [saved.garnishment_amount, final.garnishmentAmount], [saved.bank_amount, final.bank],
      [saved.cash_amount, final.cash], [saved.total_amount, final.total],
    ];
    if (columns.some(([stored, effective]) => cents(stored) !== cents(effective))) {
      return { code: "PAYROLL_SNAPSHOT_STALE", message: "Kaydedilen bordro güncel hesaptan farklı. Önce Son Kontrol/Kaydet yapın." };
    }
  }
  return null;
}

// Materialized pre-update snapshot is evaluated inside the write statement.
// All selected IDs and versions must still match before any UPDATE.
export const PAYROLL_ATOMIC_TRANSITION_SQL = `
WITH expected AS MATERIALIZED (
  SELECT json_extract(value,'$.id') AS id, json_extract(value,'$.version') AS version
  FROM json_each(?)
), eligible AS MATERIALIZED (
  SELECT p.id FROM hr_payrolls_v2 p JOIN expected e ON e.id=p.id AND e.version=p.updated_at
  WHERE p.main_company_id=? AND p.year=? AND p.month=? AND p.status!='PAID'
), gate AS MATERIALIZED (
  SELECT (SELECT COUNT(*) FROM eligible)=(SELECT COUNT(*) FROM expected)
     AND NOT EXISTS (SELECT 1 FROM ik_monthly_close
       WHERE main_company_id=? AND period_year=? AND period_month=? AND is_locked=1) AS ok
)
UPDATE hr_payrolls_v2 SET status=?,updated_at=?
WHERE id IN (SELECT id FROM eligible) AND (SELECT ok FROM gate)=1
`;

async function saveAdvancedPayrollLines(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const companyId = companyIdOf(c, body);
  const year = number(body.year) || new Date().getFullYear();
  const month = number(body.month) || new Date().getMonth() + 1;
  const period = `${year}-${String(month).padStart(2, "0")}`;
  const payrollLock = await rejectAdvancedPeriodLocked(c, companyId, year, month);
  if (payrollLock) return payrollLock;
  const employeeIds = Array.isArray(body.employeeIds) ? [...new Set(body.employeeIds.map(text).filter(Boolean))] : [];
  if (!employeeIds.length) return error(c, 400, "EMPLOYEE_REQUIRED", "Bordro kaydı için en az bir personel seçilmelidir.");
  const requested = upper(body.status || "CALCULATED");
  if (requested !== "PAID" && requested !== "CALCULATED") {
    return error(c, 400, "PAYROLL_STATUS_INVALID", "Bordro durumu geçersiz.");
  }
  const status = requested;
  const placeholders = employeeIds.map(() => "?").join(",");
  const rows = await all(c, `SELECT * FROM hr_payrolls_v2 WHERE main_company_id=? AND year=? AND month=? AND employee_id IN (${placeholders})`, [companyId, year, month, ...employeeIds]);
  // One read-only, canonical server projection for the entire selected batch.
  // Reject the whole batch before any status update when even one row is unsafe.
  const projectionResponse = await advancedPayroll(c, year, month, companyId);
  if (!projectionResponse.ok) return projectionResponse;
  const projectionBody = await projectionResponse.json() as { data?: { lines?: Row[] } };
  const lines = Array.isArray(projectionBody?.data?.lines) ? projectionBody.data.lines : [];
  const guard = validatePayrollBatchTransition(rows, employeeIds, lines, status);
  if (guard) return error(c, 409, guard.code, guard.message);
  const timestamp = nowIso();
  // Tek SQLite statement: herhangi bir satır eskidiyse veya dönem kilitlendiyse
  // hiçbir satır güncellenmez. Ayrı UPDATE'lerin no-op sonucu batch'i rollback etmez.
  const expected = JSON.stringify(rows.map((row) => ({ id: text(row.id), version: text(row.updated_at) })));
  const result = await c.env.DB.prepare(PAYROLL_ATOMIC_TRANSITION_SQL)
    .bind(expected, companyId, year, month, companyId, year, month, status, timestamp).run();
  if (number(result.meta?.changes) !== rows.length) {
    return error(c, 409, "PAYROLL_CONCURRENT_CHANGE", "Bordro başka oturumda değişti; ödeme işaretlemesi durduruldu. Güncel listeyi yeniden kontrol edin.");
  }
  await audit(c, {
    mainCompanyId: companyId,
    period,
    entityType: "BORDRO",
    action: status === "PAID" ? "PAYMENT_COMPLETE" : "PAYROLL_SAVE",
    summary: status === "PAID" ? `${rows.length} personelin ödemesi tamamlandı.` : `${rows.length} personelin bordrosu sabitlendi.`,
    details: { employeeIds, status, reason: text(body.reason) },
  });
  return okData(c, { year, month, period, employeeIds, status, count: rows.length });
}

async function saveAdvancedSettlementDraft(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const companyId = companyIdOf(c, body);
  const employeeId = text(body.employeeId);
  const year = number(body.year) || new Date().getFullYear();
  const month = number(body.month) || new Date().getMonth() + 1;
  if (!(await employeeBelongsToCompany(c, employeeId, companyId))) return error(c, 404, "NOT_FOUND", "Personel bulunamadı.");
  const period = `${year}-${String(month).padStart(2, "0")}`;
  const id = crypto.randomUUID();
  await audit(c, {
    mainCompanyId: companyId,
    period,
    employeeId,
    entityType: "KIDEM_AYRILIS",
    action: "DRAFT",
    summary: "Kıdem / ayrılış taslağı oluşturuldu.",
    details: { id, reason: text(body.reason) || "Kıdem / ayrılış taslağı" },
  });
  return okData(c, { id, employeeId, period, status: "DRAFT" }, 201);
}

function sgkHeaderKey(value: unknown) {
  return upper(value)
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/İ/g, "I").replace(/Ş/g, "S").replace(/Ğ/g, "G").replace(/Ü/g, "U").replace(/Ö/g, "O").replace(/Ç/g, "C")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim().replace(/\s+/g, " ");
}

function sgkNameKey(value: unknown) {
  return sgkHeaderKey(value).replace(/\s+/g, " ");
}

function sgkNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value * 100) / 100;
  const raw = text(value).replace(/₺|TL/gi, "").replace(/\s+/g, "");
  if (!raw) return 0;
  let normalized = raw;
  if (raw.includes(",")) normalized = raw.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(,\d{3})+$/.test(raw)) normalized = raw.replace(/,/g, "");
  const parsed = Number(normalized.replace(/[^0-9.-]/g, ""));
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0;
}

function sgkDate(value: unknown) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  if (typeof value === "number" && value > 1000 && value < 100000) {
    const decoded = XLSX.SSF.parse_date_code(value);
    if (decoded?.y && decoded?.m && decoded?.d) return `${String(decoded.y).padStart(4, "0")}-${String(decoded.m).padStart(2, "0")}-${String(decoded.d).padStart(2, "0")}`;
  }
  const raw = text(value);
  if (!raw) return "";
  const iso = raw.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  const tr = raw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (tr) return `${tr[3]}-${tr[2].padStart(2, "0")}-${tr[1].padStart(2, "0")}`;
  return "";
}

function sgkPeriodFromText(value: unknown) {
  const raw = sgkHeaderKey(value);
  const numeric = raw.match(/(?:^|\s)(0?[1-9]|1[0-2])\s*[./-]?\s*(20\d{2})(?:\s|$)/);
  if (numeric) return { month: Number(numeric[1]), year: Number(numeric[2]) };
  const months: Record<string, number> = { OCAK:1, SUBAT:2, MART:3, NISAN:4, MAYIS:5, HAZIRAN:6, TEMMUZ:7, AGUSTOS:8, EYLUL:9, EKIM:10, KASIM:11, ARALIK:12 };
  for (const [name, month] of Object.entries(months)) {
    const m = raw.match(new RegExp(`(?:^|\\s)${name}(?:\\s+AYI)?(?:\\s+|.*?)(20\\d{2})`));
    if (m) return { month, year: Number(m[1]) };
  }
  return null;
}

function sgkColumn(headers: unknown[], aliases: string[]) {
  const normalized = headers.map(sgkHeaderKey);
  for (const alias of aliases.map(sgkHeaderKey)) {
    const exact = normalized.findIndex((value) => value === alias);
    if (exact >= 0) return exact;
    const contains = normalized.findIndex((value) => value.includes(alias));
    if (contains >= 0) return contains;
  }
  return -1;
}

async function previewAdvancedSgk(c: Context<AppEnv>) {
  const form = await c.req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return error(c, 400, "FILE_REQUIRED", "Resmi bordro XLS/XLSX dosyası seçilmelidir.");
  if (file.size <= 0) return error(c, 400, "FILE_EMPTY", "Bordro dosyası boş.");
  if (file.size > 15 * 1024 * 1024) return error(c, 413, "FILE_TOO_LARGE", "Bordro dosyası en fazla 15 MB olabilir.");
  const fileName = text(file.name);
  if (!/\.(xls|xlsx)$/i.test(fileName)) return error(c, 400, "SGK_FILE_TYPE", "Yalnız .xls veya .xlsx bordro dosyası kabul edilir.");

  const body: Row = {};
  for (const [key, value] of form.entries()) if (!(value instanceof File)) body[key] = value;
  const companyId = companyIdOf(c, body);
  const selectedYear = number(body.year);
  const selectedMonth = number(body.month);

  let workbook: XLSX.WorkBook;
  try {
    const buffer = await file.arrayBuffer();
    workbook = XLSX.read(buffer, { type: "array", cellDates: true, dense: false });
  } catch {
    return error(c, 400, "SGK_EXCEL_PARSE", "Bordro Excel dosyası okunamadı.");
  }
  // Preview scans every worksheet and tolerates renamed/reordered columns.
  // Unknown headers are returned for a one-time user mapping, never guessed.
  const sheets = workbook.SheetNames.slice(0, 20).map((sheetName) => ({
    sheetName,
    matrix: XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: true, defval: "" }) as unknown[][],
  }));
  if (!sheets.some((item) => item.matrix.length)) return error(c, 400, "SGK_EXCEL_EMPTY", "Bordro dosyasında satır bulunamadı.");
  let options: { sheetName?: string; headerRow?: number; columns?: Record<string, string> } = {};
  if (text(body.mapping)) {
    try {
      const parsed = JSON.parse(text(body.mapping));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const row = Number(parsed.headerRow);
        options = {
          sheetName: typeof parsed.sheetName === "string" ? parsed.sheetName.slice(0, 100) : undefined,
          headerRow: Number.isInteger(row) && row >= 0 && row <= 119 ? row : undefined,
          columns: parsed.columns && typeof parsed.columns === "object" ? parsed.columns : {},
        };
      }
    } catch { return error(c, 400, "SGK_MAPPING_INVALID", "Muhasebe sütun eşleştirmesi geçersiz."); }
  }
  const layout = sgkDetectLayout(sheets, options);
  if (layout.needsMapping) {
    return okData(c, {
      fileName, needsMapping: true, sheetName: layout.sheetName,
      headerRow: layout.headerRow, headers: layout.headers,
      columns: layout.columns,
      availableSheets: sheets.map((sheet) => sheet.sheetName),
      message: "Muhasebe formatı tanınmadı. Personel Adı ve Net İstihkak sütunlarını bir kez seçin.",
    });
  }
  const sheetName = layout.sheetName;
  const matrix = sheets.find((sheet) => sheet.sheetName === sheetName)!.matrix;
  const headerIndex = layout.headerRow;
  const headers = layout.headers;
  const col = {
    name: layout.columns.name,
    identity: layout.columns.identity, code: layout.columns.code,
    hire: layout.columns.hire, exit: layout.columns.exit, days: layout.columns.days,
    normal: layout.columns.normal, other: layout.columns.other,
    gross: layout.columns.gross, base: layout.columns.base,
    sgkPremium: layout.columns.sgkPremium, unemployment: layout.columns.unemployment,
    incomeTax: layout.columns.incomeTax, stampTax: layout.columns.stampTax,
    specialDeduction: layout.columns.specialDeduction,
    employerSgk: layout.columns.employerSgk,
    employerUnemployment: layout.columns.employerUnemployment,
    incentive: layout.columns.incentive,
    employerCost: layout.columns.employerCost, net: layout.columns.net,
  };
  if (col.name < 0 || col.net < 0) return error(c, 409, "SGK_REQUIRED_COLUMN", "Personel Adı ve Net İstihkak sütunları eşlenmeden bordro alınamaz.");

  const people = await all(c, `SELECT e.id,e.code,e.full_name,s.identity_no,s.payroll_included
      FROM hr_monthly_employees e
      LEFT JOIN ik_person_card_settings s ON s.employee_id=e.id AND s.main_company_id=e.main_company_id
      WHERE e.main_company_id=?`, [companyId]);
  const byIdentity = new Map<string, Row>();
  const byCode = new Map<string, Row>();
  const byName = new Map<string, Row[]>();
  for (const person of people) {
    const identity = text(person.identity_no).replace(/\D/g, "");
    if (identity) byIdentity.set(identity, person);
    const code = sgkHeaderKey(person.code).replace(/\s+/g, "");
    if (code) byCode.set(code, person);
    const name = sgkNameKey(person.full_name);
    const list = byName.get(name) || [];
    list.push(person);
    byName.set(name, list);
  }

  const topText = matrix.slice(0, Math.min(headerIndex + 1, 30)).flat().map(text).filter(Boolean);
  let detected = sgkPeriodFromText(topText.join(" "));
  if (!detected) detected = sgkPeriodFromText(fileName);
  const detectedYear = detected?.year || 0;
  const detectedMonth = detected?.month || 0;
  const periodDetected = Boolean(detectedYear && detectedMonth);
  const periodMatches = periodDetected
    ? (!selectedYear || !selectedMonth || (selectedYear === detectedYear && selectedMonth === detectedMonth))
    : false;

  const workplaceText = topText.find((value) => /ISYERI|İŞYERİ|SICIL|SİCİL/i.test(value)) || "";
  const rows: Row[] = [];
  const maxRows = Math.min(matrix.length, headerIndex + 1 + 5000);
  for (let i = headerIndex + 1; i < maxRows; i += 1) {
    const source = matrix[i] || [];
    const fullName = text(source[col.name]).replace(/\s+/g, " ");
    if (!fullName || /^(NORMAL GUN|GUNLUK UCRET|LISTELENEN|TOPLAM|BRUT ODEMELER|NET ODEMELER)/.test(sgkHeaderKey(fullName))) continue;
    const identityNo = col.identity >= 0 ? text(source[col.identity]).replace(/\D/g, "") : "";
    const personCode = col.code >= 0 ? text(source[col.code]) : "";
    const identityMatch = identityNo ? byIdentity.get(identityNo) : null;
    const codeMatch = personCode ? byCode.get(sgkHeaderKey(personCode).replace(/\s+/g, "")) : null;
    const nameMatches = byName.get(sgkNameKey(fullName)) || [];
    const nameMatch = nameMatches.length === 1 ? nameMatches[0] : null;
    const identityConflict = Boolean(identityMatch && codeMatch && text(identityMatch.id) !== text(codeMatch.id));
    const nameConflict = Boolean((identityMatch || codeMatch) && nameMatches.length === 1 && text(nameMatch?.id) !== text((identityMatch || codeMatch)?.id));
    // Hakan Emprime staff can only match an existing KY ERP personnel card.
    // Name similarity alone is never enough: people working at the employer's
    // home or other workplaces may share a name with an HKN employee.
    const matched = identityConflict || nameConflict ? null : (identityMatch || codeMatch || null);
    const nameOnlyCandidate = !matched && nameMatches.length === 1 && !identityNo && !personCode;
    // Workbook captions and summary rows are not employees, even when
    // accountants insert extra lines beneath each person.
    if (!matched && !identityNo && !personCode && !nameMatches.length) continue;
    const officialNet = col.net >= 0 ? sgkStrictAmount(source[col.net]) : null;
    const invalidNet = officialNet === null || officialNet < 0;
    const payrollIncluded = matched?.payroll_included;
    const inHakanEmprimePayroll = matched && (payrollIncluded === null || payrollIncluded === undefined || flag(payrollIncluded));
    const employeeId = inHakanEmprimePayroll ? text(matched.id) : "";
    rows.push({
      sourceFile: fileName,
      workplace: workplaceText,
      workplaceNo: "",
      rowNumber: i + 1,
      selected: Boolean(employeeId) && !invalidNet,
      sheetName,
      employeeId: employeeId || null,
      fullName,
      identityNo,
      personCode,
      hireDate: col.hire >= 0 ? sgkDate(source[col.hire]) : "",
      exitDate: col.exit >= 0 ? sgkDate(source[col.exit]) : "",
      sgkDays: col.days >= 0 ? sgkNumber(source[col.days]) : 0,
      normalEarning: col.normal >= 0 ? sgkNumber(source[col.normal]) : 0,
      otherEarning: col.other >= 0 ? sgkNumber(source[col.other]) : 0,
      gross: col.gross >= 0 ? sgkNumber(source[col.gross]) : 0,
      sgkBase: col.base >= 0 ? sgkNumber(source[col.base]) : 0,
      sgkPremium: col.sgkPremium >= 0 ? sgkNumber(source[col.sgkPremium]) : 0,
      unemploymentPremium: col.unemployment >= 0 ? sgkNumber(source[col.unemployment]) : 0,
      incomeTax: col.incomeTax >= 0 ? sgkNumber(source[col.incomeTax]) : 0,
      stampTax: col.stampTax >= 0 ? sgkNumber(source[col.stampTax]) : 0,
      specialDeduction: col.specialDeduction >= 0 ? sgkNumber(source[col.specialDeduction]) : 0,
      employerSgk: col.employerSgk >= 0 ? sgkNumber(source[col.employerSgk]) : 0,
      employerUnemployment: col.employerUnemployment >= 0 ? sgkNumber(source[col.employerUnemployment]) : 0,
      sgkIncentive: col.incentive >= 0 ? sgkNumber(source[col.incentive]) : 0,
      employerNetCost: col.employerCost >= 0 ? sgkNumber(source[col.employerCost]) : 0,
      net: officialNet,
      status: identityConflict || nameConflict ? "KIMLIK_CELISKI"
        : matched && !inHakanEmprimePayroll ? "HKN_BORDRO_HARIC"
        : invalidNet ? "NET_GECERSIZ"
        : employeeId ? (identityMatch ? "TC_ESLESTI" : "KOD_ESLESTI")
        : nameOnlyCandidate ? "AD_DOGRULAMA_GEREKLI"
        : (nameMatches.length > 1 ? "AYNI_AD_COKLU" : "HKN_DISI_ESLESMEDI"),
    });
  }
  if (!rows.length) return error(c, 400, "SGK_ROWS_EMPTY", "Bordro dosyasında personel satırı bulunamadı.");
  return okData(c, {
    fileName,
    workplace: workplaceText,
    sheetName,
    headerRow: headerIndex,
    recognizedHeaders: headers,
    mappingRequired: false,
    year: detectedYear,
    month: detectedMonth,
    periodDetected,
    periodMatches,
    selectedYear,
    selectedMonth,
    rows,
    matched: rows.filter((row) => row.employeeId).length,
    unmatched: rows.filter((row) => !row.employeeId).length,
  });
}

async function confirmAdvancedSgk(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const companyId = companyIdOf(c, body);
  const year = number(body.year);
  const month = number(body.month);
  if (!year || month < 1 || month > 12) return error(c, 400, "INVALID_PERIOD", "SGK bordrosu için geçerli yıl ve ay zorunludur.");
  const locked = await rejectAdvancedPeriodLocked(c, companyId, year, month);
  if (locked) return locked;
  const rows = Array.isArray(body.rows) ? body.rows.filter((row: Row) => text(row.employeeId)) as Row[] : [];
  if (!rows.length) return error(c, 400, "SGK_ROWS_REQUIRED", "Aktarılacak eşleşmiş bordro satırı bulunamadı.");
  for (const row of rows) {
    const invalid = sgkOfficialRowError(row);
    if (invalid) return error(c, 409, invalid, "Resmî bordroda eksik/geçersiz Net İstihkak veya SGK günü var. Dosyayı ve eşleştirmeyi kontrol edin.");
    if (row.sourcePeriod && text(row.sourcePeriod) !== `${year}-${String(month).padStart(2, "0")}`) {
      return error(c, 409, "SGK_PERIOD_MISMATCH", "Resmî bordro farklı bir dönemden alınmış.");
    }
  }
  const sourceKeys = new Set<string>();
  const repeated = new Map<string, number>();
  for (const row of rows) {
    const sourceKey = [text(row.sourceFile), text(row.sheetName), text(row.rowNumber)].join("|");
    if (sourceKeys.has(sourceKey)) return error(c, 409, "SGK_DUPLICATE_SOURCE_ROW", "Aynı muhasebe dosyasının satırı iki kez eklenmiş.");
    sourceKeys.add(sourceKey);
    repeated.set(text(row.employeeId), (repeated.get(text(row.employeeId)) || 0) + 1);
  }
  if ([...repeated.values()].some((count) => count > 1) && body.allowMultipleWorkplaceRows !== true)
    return error(c, 409, "SGK_MULTIPLE_WORKPLACE_CONFIRM_REQUIRED", "Aynı personele ait birden çok işyeri satırı var. Dosya tekrarını kontrol edip birleşimi ayrıca onaylayın.");

  const employeeIds = [...new Set(rows.map((row) => text(row.employeeId)).filter(Boolean))];
  const validRows = await all(c, `SELECT e.id,e.full_name,e.code,s.identity_no,s.payroll_included
    FROM hr_monthly_employees e
    LEFT JOIN ik_person_card_settings s ON s.employee_id=e.id AND s.main_company_id=e.main_company_id
    WHERE e.main_company_id=? AND e.id IN (${employeeIds.map(() => "?").join(",")})`, [companyId, ...employeeIds]);
  if (validRows.length !== employeeIds.length) return error(c, 400, "INVALID_EMPLOYEE", "Yalnız KY ERP / Hakan Emprime personel kartında kayıtlı çalışanlar alınabilir.");
  const validPeople = new Map(validRows.map((person) => [text(person.id), person]));
  for (const row of rows) {
    const employee = validPeople.get(text(row.employeeId));
    if (!employee || (employee.payroll_included !== null && employee.payroll_included !== undefined && !flag(employee.payroll_included))) {
      return error(c, 409, "SGK_HKN_PAYROLL_SCOPE", "Bu kişi Hakan Emprime'nin aylık bordro kapsamına dahil değil. Muhasebe dosyasında bulunması yeterli değildir.");
    }
    const sourceIdentity = text(row.identityNo).replace(/\D/g, "");
    const registeredIdentity = text(employee.identity_no).replace(/\D/g, "");
    if (sourceIdentity && registeredIdentity && sourceIdentity !== registeredIdentity) {
      return error(c, 409, "SGK_HKN_IDENTITY_MISMATCH", "Muhasebe bordrosundaki kimlik numarası seçilen Hakan Emprime personel kartıyla uyuşmuyor. Aktarım durduruldu.");
    }
    const sourceName = sgkNameKey(row.fullName);
    const registeredName = sgkNameKey(employee.full_name);
    const sourceCode = sgkHeaderKey(row.personCode).replace(/\s+/g, "");
    const registeredCode = sgkHeaderKey(employee.code).replace(/\s+/g, "");
    if (sourceCode && registeredCode && sourceCode !== registeredCode && !sourceIdentity) {
      return error(c, 409, "SGK_HKN_CODE_MISMATCH", "Bordrodaki personel kodu farklı bir Hakan Emprime çalışanına ait olabilir. Eşleştirmeyi kontrol edin.");
    }
    if (sourceName !== registeredName && !(sourceIdentity && registeredIdentity && sourceIdentity === registeredIdentity)
        && !(sourceCode && registeredCode && sourceCode === registeredCode)) {
      return error(c, 409, "SGK_HKN_NAME_MISMATCH", "Muhasebe satırı seçilen Hakan Emprime personeliyle doğrulanamıyor. Farklı işyerindeki kişi aktarılmadı.");
    }
  }
  // The month's official payroll must not change underneath a paid employee.
  const alreadyPaid = await first(c, `SELECT id FROM hr_payrolls_v2 WHERE main_company_id=? AND year=? AND month=? AND status='PAID' AND employee_id IN (${employeeIds.map(() => "?").join(",")}) LIMIT 1`, [companyId, year, month, ...employeeIds]);
  if (alreadyPaid) return error(c, 409, "SGK_PAID_PAYROLL_LOCKED", "Ödenmiş personelin resmî bordrosu sessizce değiştirilemez. Yetkili düzeltme süreci gereklidir.");

  const versionRow = await first(c, "SELECT MAX(version_no) AS version_no FROM ik_sgk_imports WHERE main_company_id=? AND period_year=? AND period_month=?", [companyId, year, month]);
  const versionNo = number(versionRow?.version_no) + 1;
  const importId = crypto.randomUUID();
  const timestamp = nowIso();
  const fileName = text(body.fileName) || "SGK Bordro";

  const grouped = new Map<string, Row>();
  const sums = ["sgkDays","normalEarning","otherEarning","gross","sgkBase","sgkPremium","unemploymentPremium","incomeTax","stampTax","specialDeduction","employerSgk","employerUnemployment","sgkIncentive","net","employerNetCost"];
  for (const row of rows) {
    const employeeId = text(row.employeeId);
    const current = grouped.get(employeeId) || {
      employeeId,
      fullName: text(row.fullName),
      identityNo: text(row.identityNo),
      personCode: text(row.personCode),
      hireDate: hrDateOnly(row.hireDate),
      exitDate: hrDateOnly(row.exitDate),
      sources: [],
    };
    for (const key of sums) current[key] = number(current[key]) + (key === "net" ? sgkStrictAmount(row.net)! : number(row[key]));
    (current.sources as unknown[]).push({ sourceFile: text(row.sourceFile), sheetName: text(row.sheetName), workplace: text(row.workplace), rowNumber: number(row.rowNumber) });
    grouped.set(employeeId, current);
  }

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(`INSERT INTO ik_sgk_imports
      (id,main_company_id,period_year,period_month,file_name,version_no,status,created_at)
      VALUES (?,?,?,?,?,?,?,?)`)
      .bind(importId, companyId, year, month, fileName, versionNo, "CONFIRMED", timestamp),
  ];
  for (const row of grouped.values()) {
    statements.push(
      c.env.DB.prepare(`INSERT INTO ik_sgk_rows
        (id,import_id,employee_id,full_name,identity_no,sgk_days,gross,net,raw_json,created_at,
         person_code,hire_date,exit_date,normal_earning,other_earning,total_earning,sgk_base,sgk_premium,
         unemployment_premium,income_tax,stamp_tax,special_deduction,employer_sgk,employer_unemployment,
         sgk_incentive,employer_net_cost,difference_reason)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(
          crypto.randomUUID(), importId, text(row.employeeId), text(row.fullName), text(row.identityNo),
          number(row.sgkDays), number(row.gross), number(row.net), JSON.stringify({ sources: row.sources || [] }), timestamp,
          text(row.personCode), hrDateOnly(row.hireDate), hrDateOnly(row.exitDate), number(row.normalEarning),
          number(row.otherEarning), number(row.gross), number(row.sgkBase), number(row.sgkPremium),
          number(row.unemploymentPremium), number(row.incomeTax), number(row.stampTax), number(row.specialDeduction),
          number(row.employerSgk), number(row.employerUnemployment), number(row.sgkIncentive),
          number(row.employerNetCost), text(row.differenceReason),
        ),
    );
    statements.push(
      c.env.DB.prepare(`INSERT INTO ik_person_monthly_compliance
        (main_company_id,employee_id,period,sgk_covered,sgk_days,note,updated_by,updated_at)
        VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT(main_company_id,employee_id,period) DO UPDATE SET
          sgk_covered=excluded.sgk_covered,sgk_days=excluded.sgk_days,note=excluded.note,
          updated_by=excluded.updated_by,updated_at=excluded.updated_at`)
        .bind(companyId, text(row.employeeId), `${year}-${String(month).padStart(2, "0")}`, 1, number(row.sgkDays), `Resmi bordro v${versionNo}`, "IK_SGK_IMPORT", timestamp),
    );
  }
  await c.env.DB.batch(statements);
  await audit(c, {
    mainCompanyId: companyId,
    period: `${year}-${String(month).padStart(2, "0")}`,
    entityType: "SGK_BORDRO",
    action: "CONFIRM",
    summary: `Resmi bordro v${versionNo} onaylandı.`,
    details: { importId, fileName, versionNo, matched: grouped.size, inputRows: rows.length },
  });
  return okData(c, { id: importId, importId, year, month, versionNo, fileName, matched: grouped.size, inputRows: rows.length, status: "CONFIRMED" }, 201);
}

function safeIkDocumentName(value: unknown) {
  return text(value).replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "evrak.bin";
}
function privateDocumentStorageKey(companyId:string,employeeId:string,date:string,id:string,fileName:string){
  return `ik/documents/${companyId}/${employeeId}/${date.slice(0,7)}/${id}-${safeIkDocumentName(fileName)}`;
}
function mapPrivateDocument(row:Row){
  const isFileHub=text(row.file_path).startsWith(IK_ARCHIVE_PREFIX);
  return {id:text(row.id),employeeId:text(row.employee_id),documentType:text(row.document_type),fileName:text(row.file_name),date:hrDateOnly(row.date),status:text(row.status),note:text(row.note),storageType:isFileHub?"FILE_HUB_PRIVATE":"R2_PRIVATE",storagePath:isFileHub?"Özel File Hub":"Özel ERP arşivi"};
}
async function verifyAdvancedDocumentStorage(c:Context<AppEnv>){
  const companyId=companyIdOf(c);
  try{return okData(c,await verifyIkPrivateGoogleFolder(c,companyId))}
  catch{return error(c,409,"IK_ARCHIVE_FOLDER_UNVERIFIED","Özel File Hub klasörü doğrulanamadı. Atama, bulut oturumu ve klasör erişimini kontrol edin. Dosya yazılmadı.")}
}
async function uploadAdvancedDocument(c: Context<AppEnv>) {
  const form = await c.req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return error(c, 400, "FILE_REQUIRED", "Yüklenecek evrak seçilmelidir.");
  if (file.size <= 0) return error(c, 400, "FILE_EMPTY", "Seçilen evrak boş.");
  if (file.size > 25 * 1024 * 1024) return error(c, 413, "FILE_TOO_LARGE", "İK evrakı en fazla 25 MB olabilir.");
  const body: Row = {};
  for (const [key, value] of form.entries()) if (!(value instanceof File)) body[key] = value;
  const companyId = companyIdOf(c, body);
  const employeeId = text(body.employeeId);
  if (!(await employeeBelongsToCompany(c, employeeId, companyId))) return error(c,400,"INVALID_EMPLOYEE","Evrak için geçerli personel seçilmelidir.");
  const binding=await readIkPersonnelBinding(c.env.DB,companyId);
  if(binding.state!=="BINDING_MISSING"&&binding.state!=="CONFIGURED_UNVERIFIED")return error(c,409,"IK_ARCHIVE_BINDING_INVALID","Özel File Hub ataması eksik veya desteklenmiyor. Yanlış depolamaya kayıt yapılmadı.");
  const id = crypto.randomUUID();
  const documentDate = hrDateOnly(body.date) || hrTodayIstanbul();
  const fileName = text(file.name) || "evrak.bin";
  const storageKey = privateDocumentStorageKey(companyId,employeeId,documentDate,id,fileName);
  const documentType=text(body.documentType || "Personel evrağı");
  const status=text(body.status || "KAYITLI");
  let path=storageKey,storageType="R2_PRIVATE";
  // Preserve a private recovery original: provider/key outages must not destroy HR records.
  await c.env.FILES.put(storageKey, file.stream(), {
    httpMetadata: { contentType: file.type || "application/octet-stream" },
    customMetadata: { originalName: fileName.slice(0,512), employeeId, companyId, documentType:documentType.slice(0,128) },
  });
  try {
    if(binding.state==="CONFIGURED_UNVERIFIED"){
      try{
        const locator=await archiveIkPrivateDocument(c,companyId,employeeId,id,await file.arrayBuffer());
        path=encodeIkArchiveLocator(locator);storageType="FILE_HUB_PRIVATE";
      }catch{
        await c.env.FILES.delete(storageKey).catch(()=>undefined);
        return error(c,409,"IK_ARCHIVE_WRITE_UNVERIFIED","File Hub yükleme ve okuma doğrulanamadı. Evrak kaydı oluşturulmadı. Sağlayıcıda belirsiz şifreli dosya kalmış olabilir; otomatik tekrar yapılmadı.");
      }
    }
    await c.env.DB.batch([
      c.env.DB.prepare(`INSERT INTO hr_employee_documents
      (id,employee_id,document_type,file_name,file_path,date,status)
      VALUES (?,?,?,?,?,?,?)`).bind(id,employeeId,documentType,fileName,path,documentDate,status),
      ikAuditStatement(c,{mainCompanyId:companyId,period:documentDate.slice(0,7),employeeId,entityType:"EVRAK",action:"UPLOAD",summary:"İK evrakı kaydedildi.",details:{id,documentType,storageType,note:text(body.note),size:file.size,providerVerified:storageType==="FILE_HUB_PRIVATE"}}),
    ]);
  } catch(cause) {
    await c.env.FILES.delete(storageKey).catch(()=>undefined);
    throw cause;
  }
  return okData(c,{id,employeeId,documentType,fileName,storageType,date:documentDate,status},201);
}

async function downloadAdvancedDocument(c: Context<AppEnv>) {
  const companyId = companyIdOf(c);
  const documentId = text(c.req.param("documentId"));
  const row = await first(c, `SELECT d.id,d.employee_id,d.file_name,d.file_path,d.document_type,d.date
      FROM hr_employee_documents d
      JOIN hr_monthly_employees e ON e.id=d.employee_id
      WHERE d.id=? AND e.main_company_id=? LIMIT 1`, [documentId, companyId]);
  if (!row) return error(c,404,"DOCUMENT_NOT_FOUND","Evrak bulunamadı.");
  const storageKey=text(row.file_path);
  if(!storageKey)return error(c,404,"DOCUMENT_FILE_MISSING","Evrak dosya bağlantısı bulunamadı.");
  const headers=new Headers({"Cache-Control":"private, no-store","Content-Disposition":`attachment; filename*=UTF-8''${encodeURIComponent(text(row.file_name)||"evrak")}`,"X-Content-Type-Options":"nosniff","Content-Type":"application/octet-stream"});
  const employeeId=text(row.employee_id);
  const fileHub=storageKey.startsWith(IK_ARCHIVE_PREFIX);
  if(fileHub&&c.req.query("source")!=="recovery"){
    try{
      const bytes=await readIkPrivateDocument(c,companyId,employeeId,documentId,decodeIkArchiveLocator(storageKey));
      return new Response(bytes,{status:200,headers});
    }catch{return error(c,409,"IK_ARCHIVE_READ_UNVERIFIED","File Hub orijinali doğrulanamadı. Özel ERP yedeğini ayrı indirme işlemiyle kullanabilirsiniz.")}
  }
  const key=fileHub?privateDocumentStorageKey(companyId,employeeId,hrDateOnly(row.date),documentId,text(row.file_name)):storageKey;
  // Never use a document row as an arbitrary R2 object reader.
  if(!key.startsWith(`ik/documents/${companyId}/${employeeId}/`)||key.includes(".."))return error(c,404,"DOCUMENT_FILE_MISSING","Evrak depolama kapsamı doğrulanamadı.");
  const object=await c.env.FILES.get(key);
  if(!object?.body)return error(c,404,"DOCUMENT_OBJECT_MISSING","Özel ERP evrak dosyası bulunamadı.");
  return new Response(object.body,{status:200,headers});
}

async function runAdvancedCloseCheck(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const companyId = companyIdOf(c, body);
  const year = number(body.year) || new Date().getFullYear();
  const month = number(body.month) || new Date().getMonth() + 1;
  const period = `${year}-${String(month).padStart(2, "0")}`;
  const periodEnd = `${period}-${String(new Date(year, month, 0).getDate()).padStart(2, "0")}`;
  const auditBaseline = body.lock === true ? number((await first(c,"SELECT COUNT(*) AS n FROM hr_monthly_audit_logs WHERE main_company_id=?",[companyId]))?.n) : 0;
  const [employees, cards, payroll] = await Promise.all([
    monthlyRows(c, companyId),
    all(c, "SELECT employee_id,payroll_included,active_passive,exit_date FROM ik_person_card_settings WHERE main_company_id=?", [companyId]),
    all(c, "SELECT * FROM hr_payrolls_v2 WHERE main_company_id=? AND year=? AND month=?", [companyId, year, month]),
  ]);
  const cardsByEmployee = new Map(cards.map((row) => [text(row.employee_id), row]));
  const visible = employees.filter((employee) => advancedEmployeeVisible(employee, cardsByEmployee.get(text(employee.id)) || {}, period));
  const payrollByEmployee = new Map(payroll.map((row) => [text(row.employee_id), row]));
  const missingPayroll = visible.filter((employee) => !payrollByEmployee.has(text(employee.id)));
  const unbalanced = payroll.filter((row) => {
    const net = calculatePayrollAmounts({salary:row.salary,road:row.road_allowance,extra:row.premium_amount,overtime:row.overtime_amount,advance:row.advance_amount,deduction:row.deduction_amount,garnishment:row.garnishment_amount}).net;
    const recorded = Math.round(number(row.total_amount)*100);
    return Math.round(net*100)!==recorded || Math.round(number(row.bank_amount)*100)+Math.round(number(row.cash_amount)*100)!==recorded;
  });
  // A generated CALCULATED row is not proof that an accountant reviewed the person.
  // Historical PAID rows remain protected, including legacy periods without a control log.
  const finalControlLogs = await all(c,
    "SELECT employee_id FROM hr_monthly_audit_logs WHERE main_company_id=? AND period=? AND entity_type='BORDRO' AND action='FINAL_CONTROL'",
    [companyId, period],
  );
  const reviewedEmployeeIds = new Set(finalControlLogs.map((row) => text(row.employee_id)));
  const unreviewed = visible.filter((employee) => {
    const id = text(employee.id);
    const saved = payrollByEmployee.get(id);
    return saved && upper(saved.status) !== "PAID" && !reviewedEmployeeIds.has(id);
  });
  // A later employee/finance change invalidates the review until Son Kontrol is saved again.
  const projectionResponse = await advancedPayroll(c, year, month, companyId);
  if (!projectionResponse.ok) return error(c, 409, "PAYROLL_PROJECTION_UNAVAILABLE", "Güncel bordro hesabı okunamadı; ay sonu kontrolü tamamlanamadı.");
  const projectionBody = await projectionResponse.json() as { data?: { lines?: Row[] } };
  const staleAfterReview = (projectionBody.data?.lines || []).filter((line) =>
    (line.sourceChangedSinceSave === true || line.paymentReviewRequired === true) && upper(line.status) !== "PAID"
  );
  const badDates = visible.filter((employee) => {
    const card = cardsByEmployee.get(text(employee.id)) || {};
    const exitDate = hrDateOnly(card.exit_date);
    return Boolean(exitDate && employee.hireDate && exitDate < employee.hireDate);
  });
  const missingHire = visible.filter((employee) => !hrDateOnly(employee.hireDate));
  const passiveWithoutExit = employees.filter((employee) => {
    const card = cardsByEmployee.get(text(employee.id)) || {};
    const lifecycle = upper(`${text(card.active_passive)} ${text(employee.status)}`);
    return lifecycle.includes("PAS") && !hrDateOnly(card.exit_date);
  });
  const checks = [
    { type: "PERSONEL_TARIH", title: "İşe giriş / çıkış tarih sırası", ok: badDates.length === 0, detail: badDates.length ? `${badDates.length} personelde tarih sırası hatalı.` : "İşe giriş / çıkış tarih sırası tutarlı." },
    { type: "PERSONEL_GIRIS", title: "İşe giriş tarihleri", ok: missingHire.length === 0, detail: missingHire.length ? `${missingHire.length} dönem personelinde işe giriş tarihi eksik. Geçmiş dönem kapsamı kesinleştirilemez.` : "Dönem personelinin işe giriş tarihleri tam." },
    { type: "PERSONEL_CIKIS", title: "Pasif personel çıkış tarihleri", ok: passiveWithoutExit.length === 0, detail: passiveWithoutExit.length ? `${passiveWithoutExit.length} pasif personelde işten çıkış tarihi eksik.` : "Pasif personelin çıkış tarihleri tam." },
    { type: "BORDRO_KAPSAM", title: "Bordro kapsamı", ok: missingPayroll.length === 0, detail: missingPayroll.length ? `${missingPayroll.length} dönem personelinin bordrosu henüz sabitlenmedi.` : `${visible.length} dönem personelinin bordrosu kayıtlı.` },
    { type: "ODEME_DENGE", title: "Banka + elden dengesi", ok: unbalanced.length === 0, detail: unbalanced.length ? `${unbalanced.length} bordro satırında ödeme dengesi bozuk.` : "Tüm bordro satırlarında banka + elden = net." },
    { type: "BORDRO_HAZIR", title: "Bordro düzenleme dengesi", ok: missingPayroll.length === 0 && unbalanced.length === 0, detail: missingPayroll.length || unbalanced.length ? "Eksik veya dengesiz bordro satırları düzeltilmelidir." : "Bordro satırları ay kilidine hazır." },
    { type: "KISI_SON_KONTROL", title: "Her personel için son kontrol", ok: unreviewed.length === 0, detail: unreviewed.length ? `${unreviewed.length} kişi için Kaydet ve Sonraki Personel kontrolü eksik.` : "Tüm dönem personelleri son kontrolden geçti." },
    { type: "KAYNAK_GUNCELLIGI", title: "Son kayıttan sonraki ücret / hareket değişikliği", ok: staleAfterReview.length === 0, detail: staleAfterReview.length ? `${staleAfterReview.length} kişinin son kaydından sonra kaynak değişti. Son Kontrol ile yeniden kaydedin.` : "Son kontrolden sonra ücret ve ödeme kaynaklarında tutarsızlık yok." },
  ];
  await audit(c, { mainCompanyId: companyId, period, entityType: "AY_SONU", action: "CHECK", summary: "Ay sonu kontrolü çalıştırıldı.", details: { checks, periodEnd } });
  let lockRow = await advancedPeriodLockRow(c, companyId, year, month);
  if (body.unlock === true) {
    const timestamp = nowIso();
    const id = crypto.randomUUID();
    await c.env.DB.batch([
      c.env.DB.prepare(`INSERT INTO ik_monthly_close
        (id,main_company_id,period_year,period_month,is_locked,locked_at,created_at,updated_at)
        VALUES (?,?,?,?,0,NULL,?,?)
        ON CONFLICT(main_company_id,period_year,period_month) DO UPDATE SET
          is_locked=0,locked_at=NULL,updated_at=excluded.updated_at`)
        .bind(id, companyId, year, month, timestamp, timestamp),
      c.env.DB.prepare(`INSERT INTO ik_monthly_close_logs
        (id,main_company_id,period_year,period_month,action,reason,old_json,new_json,user_name,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .bind(crypto.randomUUID(), companyId, year, month, "UNLOCK", text(body.reason || "Yetkili kullanıcı dönemi yeniden açtı."), JSON.stringify({ isLocked: flag(lockRow?.is_locked) }), JSON.stringify({ isLocked: false }), text(body.userName || "Sistem"), timestamp),
    ]);
    await audit(c, { mainCompanyId: companyId, period, entityType: "AY_SONU", action: "UNLOCK", summary: "İK aylık dönem kilidi açıldı.", details: { reason: text(body.reason) } });
    lockRow = await advancedPeriodLockRow(c, companyId, year, month);
    return okData(c, { year, month, period, periodEnd, checks, isLocked: false, lockedAt: null });
  }
  if (body.lock === true) {
    const blocking = checks.filter((item) => !item.ok);
    if (blocking.length) {
      return error(c, 409, "IK_MONTH_CLOSE_BLOCKED", `Ay sonu kilitlenemedi. Önce şu kontrolleri tamamlayın: ${blocking.map((item) => item.title).join(", ")}.`);
    }
    const timestamp = nowIso();
    const id = crypto.randomUUID();
    try { await c.env.DB.batch([
      closeAuditGuard(c.env.DB,companyId,auditBaseline+1),
      c.env.DB.prepare(`INSERT INTO ik_monthly_close
        (id,main_company_id,period_year,period_month,is_locked,locked_at,created_at,updated_at)
        VALUES (?,?,?,?,1,?,?,?)
        ON CONFLICT(main_company_id,period_year,period_month) DO UPDATE SET
          is_locked=1,locked_at=excluded.locked_at,updated_at=excluded.updated_at`)
        .bind(id, companyId, year, month, timestamp, timestamp, timestamp),
      c.env.DB.prepare(`INSERT INTO ik_monthly_close_logs
        (id,main_company_id,period_year,period_month,action,reason,old_json,new_json,user_name,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .bind(crypto.randomUUID(), companyId, year, month, "LOCK", text(body.reason || "Ay sonu kontrolleri tamamlandı."), JSON.stringify({ isLocked: flag(lockRow?.is_locked) }), JSON.stringify({ isLocked: true }), text(body.userName || "Sistem"), timestamp),
    ]); } catch(cause) { if(isIkGuardConflict(cause))return error(c,409,"IK_CLOSE_SOURCE_CHANGED","Kontrol sırasında İK kaydı değişti. Ay kilitlenmedi; kontrolü yeniden çalıştırın."); throw cause; }
    await audit(c, { mainCompanyId: companyId, period, entityType: "AY_SONU", action: "LOCK", summary: "İK aylık dönem kullanıcı onayıyla kilitlendi.", details: { checks, blockingCount: blocking.length } });
    lockRow = await advancedPeriodLockRow(c, companyId, year, month);
  }
  return okData(c, { year, month, period, periodEnd, checks, isLocked: flag(lockRow?.is_locked), lockedAt: lockRow?.locked_at || null });
}

async function auditLogs(c: Context<AppEnv>) {
  const companyId = companyIdOf(c);
  const limit = Math.min(Math.max(number(c.req.query("limit")) || 200, 1), 500);
  const period = text(c.req.query("period"));
  const rows = await all(c, "SELECT * FROM hr_monthly_audit_logs WHERE main_company_id=? AND (?='' OR period=?) ORDER BY created_at DESC LIMIT ?", [companyId, period, period, limit]);
  return okList(c, rows.map((row) => ({ id: text(row.id), mainCompanyId: companyId, period: text(row.period), employeeId: text(row.employee_id), entityType: text(row.entity_type), action: text(row.action), summary: text(row.summary), details: (() => { try { return JSON.parse(text(row.details_json) || "{}"); } catch { return {}; } })(), createdAt: row.created_at })));
}


const DEFAULT_TR_OFFICIAL_HOLIDAY_RULES_2026 = [
  { date: "2026-01-01", name: "Yılbaşı", fraction: 1 },
  { date: "2026-03-19", name: "Ramazan Bayramı Arefesi", fraction: 0.5 },
  { date: "2026-03-20", name: "Ramazan Bayramı 1. Gün", fraction: 1 },
  { date: "2026-03-21", name: "Ramazan Bayramı 2. Gün", fraction: 1 },
  { date: "2026-03-22", name: "Ramazan Bayramı 3. Gün", fraction: 1 },
  { date: "2026-04-23", name: "Ulusal Egemenlik ve Çocuk Bayramı", fraction: 1 },
  { date: "2026-05-01", name: "Emek ve Dayanışma Günü", fraction: 1 },
  { date: "2026-05-19", name: "Atatürk'ü Anma, Gençlik ve Spor Bayramı", fraction: 1 },
  { date: "2026-05-26", name: "Kurban Bayramı Arefesi", fraction: 0.5 },
  { date: "2026-05-27", name: "Kurban Bayramı 1. Gün", fraction: 1 },
  { date: "2026-05-28", name: "Kurban Bayramı 2. Gün", fraction: 1 },
  { date: "2026-05-29", name: "Kurban Bayramı 3. Gün", fraction: 1 },
  { date: "2026-05-30", name: "Kurban Bayramı 4. Gün", fraction: 1 },
  { date: "2026-07-15", name: "Demokrasi ve Milli Birlik Günü", fraction: 1 },
  { date: "2026-08-30", name: "Zafer Bayramı", fraction: 1 },
  { date: "2026-10-28", name: "Cumhuriyet Bayramı Arifesi", fraction: 0.5 },
  { date: "2026-10-29", name: "Cumhuriyet Bayramı", fraction: 1 },
  // 2027 Diyanet dini günler listesi + 2429 sayılı Kanun sabit resmî tatilleri.
  { date: "2027-01-01", name: "Yılbaşı", fraction: 1 },
  { date: "2027-03-08", name: "Ramazan Bayramı Arefesi", fraction: 0.5 },
  { date: "2027-03-09", name: "Ramazan Bayramı 1. Gün", fraction: 1 },
  { date: "2027-03-10", name: "Ramazan Bayramı 2. Gün", fraction: 1 },
  { date: "2027-03-11", name: "Ramazan Bayramı 3. Gün", fraction: 1 },
  { date: "2027-04-23", name: "Ulusal Egemenlik ve Çocuk Bayramı", fraction: 1 },
  { date: "2027-05-01", name: "Emek ve Dayanışma Günü", fraction: 1 },
  { date: "2027-05-15", name: "Kurban Bayramı Arefesi", fraction: 0.5 },
  { date: "2027-05-16", name: "Kurban Bayramı 1. Gün", fraction: 1 },
  { date: "2027-05-17", name: "Kurban Bayramı 2. Gün", fraction: 1 },
  { date: "2027-05-18", name: "Kurban Bayramı 3. Gün", fraction: 1 },
  { date: "2027-05-19", name: "Kurban Bayramı 4. Gün / Atatürk'ü Anma", fraction: 1 },
  { date: "2027-07-15", name: "Demokrasi ve Milli Birlik Günü", fraction: 1 },
  { date: "2027-08-30", name: "Zafer Bayramı", fraction: 1 },
  { date: "2027-10-28", name: "Cumhuriyet Bayramı Arifesi", fraction: 0.5 },
  { date: "2027-10-29", name: "Cumhuriyet Bayramı", fraction: 1 },
];

function addIsoDays(value: string, amount: number) {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return "";
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

export function calculateAnnualLeaveRange(
  startDate: string,
  returnDate: string,
  countedWeekdays: number[] = [1, 2, 3, 4, 5, 6],
  excludeOfficialHolidays = true,
  officialHolidayRules: Array<string | Row> = [],
) {
  const weekdayNames = ["Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi"];
  const official = new Map<string, { name: string; fraction: number }>();
  for (const rule of officialHolidayRules) {
    if (typeof rule === "string") {
      official.set(rule, { name: "Resmi tatil", fraction: 1 });
      continue;
    }
    const date = hrDateOnly(rule?.date || rule?.holidayDate || rule?.workDate);
    if (!date) continue;
    official.set(date, {
      name: text(rule?.name || rule?.title) || "Resmi tatil",
      fraction: Math.max(0, Math.min(1, number(rule?.fraction ?? rule?.holidayFraction ?? 1) || 1)),
    });
  }

  const counted = new Set(countedWeekdays.map(Number));
  const countedDates: string[] = [];
  const excludedDates: Array<{ date: string; reason: string }> = [];
  const partialDates: Array<{ date: string; reason: string; counted: number }> = [];
  const calendarDates: string[] = [];
  const dayDetails: Row[] = [];
  let countedDays = 0;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(returnDate) || returnDate <= startDate) {
    return { startDate, returnDate, lastLeaveDate: "", calendarDays: 0, calendarDates, countedDays, countedDates, excludedDates, partialDates, dayDetails };
  }

  for (let date = startDate, guard = 0; date < returnDate && guard < 371; date = addIsoDays(date, 1), guard += 1) {
    calendarDates.push(date);
    const weekday = new Date(`${date}T00:00:00.000Z`).getUTCDay();
    const weekdayCounted = counted.has(weekday);
    const holiday = official.get(date);
    let countedAmount = weekdayCounted ? 1 : 0;
    const reasons: string[] = [];

    if (!weekdayCounted) reasons.push("Haftalık izin / şirket sayım günü değil");
    if (weekdayCounted && excludeOfficialHolidays && holiday) {
      countedAmount = Math.max(0, countedAmount - holiday.fraction);
      reasons.push(holiday.fraction >= 1 ? holiday.name : `${holiday.name} (yarım gün)`);
    }

    countedAmount = Math.round(countedAmount * 2) / 2;
    countedDays += countedAmount;
    if (countedAmount > 0) countedDates.push(date);
    if (countedAmount === 0) excludedDates.push({ date, reason: reasons.join(" + ") || "Sayılmayan gün" });
    if (countedAmount > 0 && countedAmount < 1) partialDates.push({ date, reason: reasons.join(" + ") || "Kısmi resmi tatil", counted: countedAmount });
    dayDetails.push({
      date,
      weekday,
      weekdayName: weekdayNames[weekday],
      counted: countedAmount,
      holidayName: holiday?.name || "",
      holidayFraction: holiday?.fraction || 0,
      status: countedAmount === 1 ? "COUNTED" : countedAmount === 0 ? "EXCLUDED" : "PARTIAL",
      reason: reasons.join(" + ") || "Yıllık izinden sayılır",
    });
  }

  return {
    startDate,
    returnDate,
    lastLeaveDate: calendarDates.at(-1) || "",
    calendarDays: calendarDates.length,
    calendarDates,
    countedDays: Math.round(countedDays * 2) / 2,
    countedDates,
    excludedDates,
    partialDates,
    dayDetails,
  };
}

async function leavePolicyV2(c: Context<AppEnv>, companyId = companyIdOf(c)) {
  const row = await first(c, "SELECT * FROM ik_leave_counting_policy WHERE main_company_id=? LIMIT 1", [companyId]);
  let countedWeekdays = [1, 2, 3, 4, 5, 6];
  try {
    const parsed = JSON.parse(text(row?.counted_weekdays_json) || "[]");
    if (Array.isArray(parsed) && parsed.length) countedWeekdays = parsed.map(Number).filter((day) => day >= 0 && day <= 6);
  } catch {}
  return {
    mainCompanyId: companyId,
    countedWeekdays,
    excludeOfficialHolidays: row ? flag(row.exclude_official_holidays) : true,
    maxConcurrentDepartment: Math.max(1, number(row?.max_concurrent_department) || 1),
    updatedAt: row?.updated_at || null,
  };
}

async function officialHolidayDatesV2(c: Context<AppEnv>, companyId: string) {
  const rules = new Map<string, Row>(DEFAULT_TR_OFFICIAL_HOLIDAY_RULES_2026.map((item) => [item.date, { ...item }]));
  try {
    const exists = await first(c, "SELECT name FROM sqlite_master WHERE type='table' AND name='json_store' LIMIT 1");
    if (exists?.name) {
      const rows = await all(c, "SELECT data FROM json_store WHERE scope='IK_OFFICIAL_HOLIDAY' AND (main_company_slug=? OR main_company_slug IS NULL)", [companyId]);
      for (const row of rows) {
        try {
          const parsed = JSON.parse(text(row.data) || "{}");
          const date = hrDateOnly(parsed?.date || parsed?.holidayDate || parsed?.workDate);
          if (!date) continue;
          rules.set(date, {
            date,
            name: text(parsed?.name || parsed?.title) || "Şirket / resmi tatil",
            fraction: Math.max(0, Math.min(1, number(parsed?.fraction ?? parsed?.holidayFraction ?? 1) || 1)),
          });
        } catch {}
      }
    }
  } catch {}
  return [...rules.values()].sort((a, b) => text(a.date).localeCompare(text(b.date)));
}

async function saveAdvancedLeavePolicyV2(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const writeAccess = await requireIkWriteAccess(c, body, "update");
  if (writeAccess.response) return writeAccess.response;
  const companyId = writeAccess.companyId;
  const rawDays = Array.isArray(body.countedWeekdays) ? body.countedWeekdays : [1, 2, 3, 4, 5, 6];
  const countedWeekdays = [...new Set(rawDays.map(Number).filter((day) => day >= 0 && day <= 6))].sort();
  if (!countedWeekdays.length) return error(c, 400, "LEAVE_POLICY_EMPTY", "En az bir izin sayım günü seçilmelidir.");
  const excludeOfficialHolidays = body.excludeOfficialHolidays !== false;
  const maxConcurrentDepartment = Math.max(1, number(body.maxConcurrentDepartment) || 1);
  await c.env.DB.prepare(`INSERT INTO ik_leave_counting_policy
    (main_company_id,counted_weekdays_json,exclude_official_holidays,max_concurrent_department,updated_by,updated_at)
    VALUES (?,?,?,?,?,?)
    ON CONFLICT(main_company_id) DO UPDATE SET
      counted_weekdays_json=excluded.counted_weekdays_json,
      exclude_official_holidays=excluded.exclude_official_holidays,
      max_concurrent_department=excluded.max_concurrent_department,
      updated_by=excluded.updated_by,
      updated_at=excluded.updated_at`)
    .bind(companyId, JSON.stringify(countedWeekdays), excludeOfficialHolidays ? 1 : 0, maxConcurrentDepartment, text(body.userName) || "Sistem", nowIso()).run();
  const policy = await leavePolicyV2(c, companyId);
  await audit(c, { mainCompanyId: companyId, entityType: "IZIN_POLITIKASI", action: "UPDATE", summary: "Yıllık izin gün sayım ayarları güncellendi.", details: policy });
  return okData(c, { policy });
}

async function previewAdvancedLeaveV2(c: Context<AppEnv>, supplied?: Row) {
  const body = supplied || await bodyOf(c);
  const companyId = companyIdOf(c, body);
  const employeeId = text(body.employeeId || body.personId);
  const startDate = hrDateOnly(body.startDate || body.start);
  const returnDate = hrDateOnly(body.returnDate || body.endDate || body.end);
  if (!employeeId || !startDate || !returnDate || returnDate <= startDate) {
    return supplied ? null : error(c, 400, "LEAVE_DATE_REQUIRED", "Personel, izne çıkış ve işe dönüş tarihi zorunludur. İşe dönüş tarihi izne çıkıştan sonra olmalıdır.");
  }
  const employees = await monthlyRows(c, companyId);
  const employee = employees.find((row) => text(row.id) === employeeId);
  if (!employee) return supplied ? null : error(c, 400, "INVALID_EMPLOYEE", "Personel bulunamadı.");
  const employeeCard = await first(c, "SELECT exit_date FROM ik_person_card_settings WHERE employee_id=? AND main_company_id=? LIMIT 1", [employeeId, companyId]).catch(() => null);
  const hireDate = hrDateOnly(employee.hireDate || employee.startDate || employee.hire_date);
  const exitDate = hrDateOnly(employeeCard?.exit_date || employee.exitDate || employee.exit_date);
  if (hireDate && startDate < hireDate) return supplied ? null : error(c, 409, "LEAVE_BEFORE_HIRE", "İzin başlangıcı personelin işe giriş tarihinden önce olamaz.");
  if (exitDate && startDate > exitDate) return supplied ? null : error(c, 409, "LEAVE_AFTER_EXIT", "İzin başlangıcı personelin işten çıkış tarihinden sonra olamaz.");
  const policy = await leavePolicyV2(c, companyId);
  const officialHolidays = await officialHolidayDatesV2(c, companyId);
  const range = calculateAnnualLeaveRange(startDate, returnDate, policy.countedWeekdays, policy.excludeOfficialHolidays, officialHolidays);
  const yearsInRange = [...new Set(range.calendarDates.map((date) => date.slice(0, 4)))];
  const definedHolidayYears = new Set(officialHolidays.map((rule) => hrDateOnly(rule.date).slice(0, 4)));
  const uncoveredHolidayYears = policy.excludeOfficialHolidays
    ? yearsInRange.filter((year) => !definedHolidayYears.has(year))
    : [];
  if (!range.calendarDays || range.calendarDays > 370) return supplied ? null : error(c, 400, "LEAVE_RANGE_INVALID", "İzin aralığı 1 ile 370 takvim günü arasında olmalıdır.");
  if (exitDate && range.lastLeaveDate > exitDate) return supplied ? null : error(c, 409, "LEAVE_AFTER_EXIT", "İzin günleri personelin işten çıkış tarihinden sonraya taşamaz.");

  const currentId = text(body.id);
  const [managedOverlaps, legacyOverlaps] = await Promise.all([
    all(c, `SELECT id,employee_id,start_date,end_date,status,record_type
        FROM ik_leave_plans WHERE main_company_id=? AND status<>'CANCELLED'
        AND start_date<=? AND end_date>=? AND id<>?`,
      [companyId, range.lastLeaveDate, startDate, currentId]),
    all(c, `SELECT l.id,l.employee_id,l.start_date,l.end_date,'TAKEN' AS status,l.record_type
        FROM hr_leave_records_v2 l JOIN hr_monthly_employees e ON e.id=l.employee_id
        WHERE e.main_company_id=? AND (l.document_path IS NULL OR l.document_path NOT LIKE 'ik-leave-plan:%')
        AND l.start_date<=? AND l.end_date>=?`,
      [companyId, range.lastLeaveDate, startDate]),
  ]);
  const overlaps = [...managedOverlaps, ...legacyOverlaps.filter((row) => financeKey(row.record_type).includes("YILLIK"))];
  const employeeMap = new Map(employees.map((row) => [text(row.id), row]));
  const sameDepartmentCount = overlaps.filter((row) => {
    const other = employeeMap.get(text(row.employee_id));
    return text(row.employee_id) !== employeeId && text(other?.department) && text(other?.department) === text(employee.department);
  }).length;
  const departmentLimitExceeded = sameDepartmentCount + 1 > policy.maxConcurrentDepartment;
  const conflicts = overlaps.map((row) => {
    const other = employeeMap.get(text(row.employee_id));
    const same = text(row.employee_id) === employeeId;
    const sameDepartment = Boolean(text(other?.department) && text(other?.department) === text(employee.department));
    return {
      id: text(row.id), employeeId: text(row.employee_id), fullName: text(other?.fullName) || "-", department: text(other?.department),
      startDate: hrDateOnly(row.start_date), endDate: hrDateOnly(row.end_date), status: text(row.status),
      severity: same ? "CRITICAL" : sameDepartment && departmentLimitExceeded ? "WARNING" : "INFO",
      message: same ? "Personelin aynı tarihlerde başka izin kaydı var." : sameDepartment && departmentLimitExceeded ? `${text(employee.department) || "Aynı bölüm"} için eş zamanlı izin sınırı aşılıyor.` : "Başka personelin izin planıyla tarih kesişiyor.",
    };
  });
  const entitlementYear = startDate.slice(0, 4);
  const usedDaysInYear = await annualUsedForYear(c, companyId, employeeId, entitlementYear, currentId);
  const profile = await leaveProfile(c, companyId, employeeId);
  const statutory = calculateStatutoryAnnualLeave(hireDate, profile.birthDate, startDate);
  const recordedEntitlement = number(employee.annualLeaveEntitlement);
  const effectiveEntitlement = Math.max(recordedEntitlement, statutory.entitlementDays);
  const carryover = number(employee.annualLeaveCarryover);
  const adjustmentDays = leaveAdjustmentTotal(profile, entitlementYear);
  const annualUsed = usedDaysInYear;
  const balanceState = calculateAnnualLeaveBalance({ entitlement: effectiveEntitlement, carryover, adjustment: adjustmentDays, used: annualUsed });
  const annualRight = balanceState.annualRight;
  const balanceBefore = balanceState.balance;
  const balanceAfter = Math.round((balanceBefore - range.countedDays) * 2) / 2;
  const annualCoveredDays = Math.min(Math.max(0, balanceBefore), range.countedDays);
  const annualExcessDays = Math.max(0, Math.round((range.countedDays - annualCoveredDays) * 2) / 2);
  const data = {
    ok: true, employee, policy, officialHolidays, uncoveredHolidayYears, ...range,
    conflicts,
    hasCriticalConflict: conflicts.some((row) => row.severity === "CRITICAL"),
    hasDepartmentWarning: conflicts.some((row) => row.severity === "WARNING"),
    statutoryEntitlement: statutory.entitlementDays,
    recordedEntitlement,
    effectiveEntitlement,
    annualCarryover: carryover,
    balanceAdjustment: adjustmentDays,
    birthDate: profile.birthDate,
    age: statutory.age,
    serviceYears: statutory.serviceYears,
    nextEntitlementDate: statutory.nextEntitlementDate,
    entitlementYear, annualRight, annualUsed, balanceBefore, balanceAfter, annualCoveredDays, annualExcessDays,
  };
  return supplied ? data : okData(c, data);
}

async function saveAdvancedLeaveRecordV2(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const writeAccess = await requireIkWriteAccess(c, body, "update");
  if (writeAccess.response) return writeAccess.response;
  const companyId = writeAccess.companyId;
  const employeeId = text(body.employeeId || body.personId);
  const recordType = text(body.recordType || body.type) || "Yıllık izin";
  const isAnnual = financeKey(recordType).includes("YILLIK");
  if (!isAnnual) {
    if (!(await employeeBelongsToCompany(c, employeeId, companyId))) return error(c, 400, "INVALID_EMPLOYEE", "Personel bulunamadı.");
    const employment = await first(c, `SELECT e.hire_date,s.exit_date FROM hr_monthly_employees e LEFT JOIN ik_person_card_settings s ON s.employee_id=e.id AND s.main_company_id=e.main_company_id WHERE e.id=? AND e.main_company_id=? LIMIT 1`, [employeeId, companyId]);
    const startDate = hrDateOnly(body.startDate || body.start);
    const endDate = hrDateOnly(body.endDate || body.end || startDate);
    if (!startDate || !endDate || endDate < startDate) return error(c, 400, "DATE_REQUIRED", "Geçerli izin başlangıç ve bitiş tarihi zorunludur.");
    const hireDate = hrDateOnly(employment?.hire_date);
    const exitDate = hrDateOnly(employment?.exit_date);
    if (hireDate && startDate < hireDate) return error(c, 409, "LEAVE_BEFORE_HIRE", "İzin personelin işe giriş tarihinden önce olamaz.");
    if (exitDate && endDate > exitDate) return error(c, 409, "LEAVE_AFTER_EXIT", "İzin personelin işten çıkış tarihinden sonraya taşamaz.");
    const leaveLock = await rejectAdvancedPeriodLocked(c, companyId, number(startDate.slice(0, 4)), number(startDate.slice(5, 7)));
    if (leaveLock) return leaveLock;
    const intervalLock = await rejectIkLockedRange(c, companyId, startDate, endDate);
    if (intervalLock) return intervalLock;
    const dates = Array.isArray(body.dates) ? body.dates.map(hrDateOnly).filter(Boolean) : [];
    const diffDays = Math.max(1, Math.floor((new Date(`${endDate}T00:00:00Z`).getTime() - new Date(`${startDate}T00:00:00Z`).getTime()) / 86400000) + 1);
    const dayCount = number(body.dayCount || body.days) || dates.length || diffDays;
    const id = text(body.id) || crypto.randomUUID();
    try { await c.env.DB.batch([
      leaveRangeGuard(c.env.DB,companyId,startDate,endDate),
      c.env.DB.prepare(`INSERT INTO hr_leave_records_v2 (id,employee_id,record_type,effect_type,start_date,end_date,day_count,document_path,note,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).bind(id, employeeId, recordType, text(body.effectType || body.wageEffect) || "Kayıt", startDate, endDate, dayCount, text(body.documentPath || body.documentId), text(body.note), nowIso()),
      ikAuditStatement(c,{mainCompanyId:companyId,period:startDate.slice(0,7),employeeId,entityType:"IZIN",action:"CREATE",summary:"İzin kaydı oluşturuldu.",details:{id,recordType,startDate,endDate,dayCount}}),
    ]); } catch(cause) { if(isIkGuardConflict(cause))return error(c,409,"IK_PERIOD_LOCKED","İzin dönemi değişti; kayıt yapılmadı."); throw cause; }
    return okData(c, { id, employeeId, recordType, startDate, endDate, dayCount, status: "TAKEN" }, 201);
  }

  const preview = await previewAdvancedLeaveV2(c, body) as Row | null;
  if (!preview) return error(c, 400, "LEAVE_PREVIEW_FAILED", "Yıllık izin günleri hesaplanamadı.");
  const annualStart = text(preview.startDate);
  const annualLock = await rejectAdvancedPeriodLocked(c, companyId, number(annualStart.slice(0, 4)), number(annualStart.slice(5, 7)));
  if (annualLock) return annualLock;
  const intervalLock = await rejectIkLockedRange(c, companyId, annualStart, text(preview.lastLeaveDate));
  if (intervalLock) return intervalLock;
  if (preview.hasCriticalConflict) return error(c, 409, "LEAVE_CONFLICT", "Personelin seçilen tarihlerde başka yıllık izin kaydı var.");
  if (preview.hasDepartmentWarning && body.allowDepartmentConflict !== true) return error(c, 409, "DEPARTMENT_LEAVE_CONFLICT", "Aynı bölümde izin çakışması var. Yetkili onayı gerekir.");

  const statusRaw = upper(body.status || (text(preview.startDate) > new Date().toISOString().slice(0, 10) ? "PLANNED" : "APPROVED"));
  const status = ["PLANNED", "APPROVED", "TAKEN"].includes(statusRaw) ? statusRaw : "PLANNED";
  if (status !== "PLANNED") {
    const approvalAccess = await requireIkWriteAccess(c, body, "approve");
    if (approvalAccess.response) return approvalAccess.response;
  }
  if (status !== "PLANNED" && Array.isArray(preview.uncoveredHolidayYears) && preview.uncoveredHolidayYears.length) {
    return error(c, 409, "LEAVE_HOLIDAY_CALENDAR_MISSING", "Resmî tatil günleri doğrulanmamış yıl için izin yalnız planlanabilir. Önce ilgili yılın tatil takvimini tanımlayın.");
  }
  const excessDays = number(preview.annualExcessDays);
  const advanceLeaveReason = text(body.advanceLeaveReason);
  if (status !== "PLANNED" && excessDays > 0) {
    if (body.allowAdvanceLeave !== true) return error(c, 409, "LEAVE_ADVANCE_APPROVAL_REQUIRED", "Hak edilen izni aşan günler için gerekçeli avans izin onayı gereklidir; ücret kesintisi otomatik yapılmaz.");
    if (!advanceLeaveReason) return error(c, 400, "LEAVE_ADVANCE_REASON_REQUIRED", "Eksi bakiye / avans izin için açıklama zorunludur.");
    const advanceAccess = await requireIkWriteAccess(c, body, "approve");
    if (advanceAccess.response) return advanceAccess.response;
  }
  const planId = text(body.id) || crypto.randomUUID();
  const existingPlan = body.id
    ? await first(c, "SELECT main_company_id,employee_id,status,start_date,end_date FROM ik_leave_plans WHERE id=? LIMIT 1", [planId])
    : null;
  if (body.id && (!existingPlan || text(existingPlan.main_company_id) !== companyId)) {
    return error(c, 404, "LEAVE_PLAN_NOT_FOUND", "Bu firmada düzenlenecek izin planı bulunamadı.");
  }
  if (existingPlan && text(existingPlan.employee_id) !== employeeId) {
    return error(c, 409, "LEAVE_PERSON_IMMUTABLE", "İzin kaydının personeli değiştirilemez; mevcut izni iptal edip doğru kişi için yeni kayıt açın.");
  }
  if (existingPlan) {
    const previousLock = await rejectIkLockedRange(c, companyId, text(existingPlan.start_date), text(existingPlan.end_date));
    if (previousLock) return previousLock;
  }
  const marker = `ik-leave-plan:${planId}`;
  const documentNo = text(body.documentNo || body.documentId);
  const note = text(body.note);
  const effectType = text(body.effectType || body.wageEffect) || "Ücretli";
  const excludedDates = Array.isArray(preview.excludedDates) ? preview.excludedDates : [];
  const calculationSnapshot = {
    policy: preview.policy,
    entitlementYear: preview.entitlementYear,
    annualRight: preview.annualRight,
    balanceBefore: preview.balanceBefore,
    balanceAfter: preview.balanceAfter,
    annualCoveredDays: preview.annualCoveredDays,
    advanceLeaveDays: excessDays,
    advanceLeaveReason: excessDays > 0 ? advanceLeaveReason : "",
    advanceLeaveApproved: excessDays > 0 && status !== "PLANNED",
    countedDays: preview.countedDays,
    countedDates: preview.countedDates,
    excludedDates: preview.excludedDates,
    partialDates: preview.partialDates,
    dayDetails: preview.dayDetails,
    officialHolidays: preview.officialHolidays,
    calculatedAt: nowIso(),
  };
  const writeStatements: D1PreparedStatement[] = [
    c.env.DB.prepare(`INSERT INTO ik_leave_plans
      (id,main_company_id,employee_id,record_type,effect_type,start_date,end_date,return_date,counted_days,excluded_json,calculation_json,status,document_no,note,created_by,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET employee_id=excluded.employee_id,record_type=excluded.record_type,effect_type=excluded.effect_type,start_date=excluded.start_date,end_date=excluded.end_date,return_date=excluded.return_date,counted_days=excluded.counted_days,excluded_json=excluded.excluded_json,calculation_json=excluded.calculation_json,status=excluded.status,document_no=excluded.document_no,note=excluded.note,updated_at=excluded.updated_at`)
      .bind(planId, companyId, employeeId, recordType, effectType, text(preview.startDate), text(preview.lastLeaveDate), text(preview.returnDate), number(preview.countedDays), JSON.stringify(excludedDates), JSON.stringify(calculationSnapshot), status, documentNo, note, text(body.userName) || "Sistem", nowIso(), nowIso()),
    c.env.DB.prepare("DELETE FROM hr_leave_records_v2 WHERE document_path=?").bind(marker),
  ];
  let recordId = "";
  if (status !== "PLANNED") {
    recordId = crypto.randomUUID();
    writeStatements.push(c.env.DB.prepare(`INSERT INTO hr_leave_records_v2
      (id,employee_id,record_type,effect_type,start_date,end_date,day_count,document_path,note,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).bind(recordId, employeeId, recordType, effectType, text(preview.startDate), text(preview.lastLeaveDate), number(preview.countedDays), marker, note, nowIso()));
  }
  writeStatements.unshift(leaveRangeGuard(c.env.DB,companyId,annualStart,text(preview.lastLeaveDate)));
  if(existingPlan) writeStatements.unshift(leaveRangeGuard(c.env.DB,companyId,text(existingPlan.start_date),text(existingPlan.end_date)));
  writeStatements.push(ikAuditStatement(c, { mainCompanyId: companyId, period: text(preview.startDate).slice(0, 7), employeeId, entityType: "IZIN", action: status === "PLANNED" ? "PLAN" : "APPROVE", summary: `${recordType}: ${number(preview.countedDays)} gün${excessDays > 0 ? ` · ${excessDays} gün avans/eksi bakiye` : ""}`, details: { planId, recordId, startDate: preview.startDate, lastLeaveDate: preview.lastLeaveDate, returnDate: preview.returnDate, countedDays: preview.countedDays, annualExcessDays: excessDays, advanceLeaveReason, salaryDeductionApplied: false } }));
  try { await c.env.DB.batch(writeStatements); } catch(cause) { if(isIkGuardConflict(cause))return error(c,409,"IK_PERIOD_LOCKED","İzin dönemi değişti; kayıt yapılmadı."); throw cause; }
  return okData(c, { ...preview, planId, recordId, status, message: status === "PLANNED" ? "Yıllık izin planı kaydedildi." : "Yıllık izin resmi kaydı oluşturuldu." }, 201);
}

async function cancelAdvancedLeaveV2(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const writeAccess = await requireIkWriteAccess(c, body, "update");
  if (writeAccess.response) return writeAccess.response;
  const companyId = writeAccess.companyId;
  const id = text(body.id);
  if (!id) return error(c, 400, "ID_REQUIRED", "İzin kaydı seçilmelidir.");
  const plan = await first(c, "SELECT * FROM ik_leave_plans WHERE id=? AND main_company_id=? LIMIT 1", [id, companyId]);
  if (!plan) return error(c, 404, "NOT_FOUND", "İzin planı bulunamadı.");
  const planStart = hrDateOnly(plan.start_date);
  const cancelLock = await rejectAdvancedPeriodLocked(c, companyId, number(planStart.slice(0, 4)), number(planStart.slice(5, 7)));
  if (cancelLock) return cancelLock;
  const intervalLock = await rejectIkLockedRange(c, companyId, planStart, hrDateOnly(plan.end_date));
  if (intervalLock) return intervalLock;
  try { await c.env.DB.batch([
    leaveRangeGuard(c.env.DB,companyId,planStart,hrDateOnly(plan.end_date)),
    c.env.DB.prepare("UPDATE ik_leave_plans SET status='CANCELLED',note=?,updated_at=? WHERE id=?").bind(text(body.reason || plan.note || "İptal edildi"), nowIso(), id),
    c.env.DB.prepare("DELETE FROM hr_leave_records_v2 WHERE document_path=?").bind(`ik-leave-plan:${id}`),
    ikAuditStatement(c, { mainCompanyId: companyId, period: hrDateOnly(plan.start_date).slice(0, 7), employeeId: text(plan.employee_id), entityType: "IZIN", action: "CANCEL", summary: "Yıllık izin kaydı iptal edildi.", details: { id, reason: text(body.reason) } }),
  ]); } catch(cause) { if(isIkGuardConflict(cause))return error(c,409,"IK_PERIOD_LOCKED","İzin dönemi değişti; iptal yapılmadı."); throw cause; }
  return okData(c, { id, cancelled: true, message: "İzin kaydı iptal edildi; izin bakiyesi etkisi geri alındı." });
}

async function saveAdvancedLeaveProfileV2(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const access = await requireIkWriteAccess(c, body, "update");
  if (access.response) return access.response;
  const companyId = access.companyId;
  const actor = text(access.user?.fullName || access.user?.username || access.user?.id) || "IK";
  const employeeId = text(body.employeeId || body.personId);
  const employee = await first(c, "SELECT id,full_name,hire_date,annual_leave_entitlement,annual_leave_carryover FROM hr_monthly_employees WHERE id=? AND main_company_id=? LIMIT 1", [employeeId, companyId]);
  if (!employee) return error(c, 404, "NOT_FOUND", "Personel bulunamadı.");

  const current = await leaveProfile(c, companyId, employeeId);
  const birthDate = body.birthDate === undefined ? current.birthDate : hrDateOnly(body.birthDate);
  if (birthDate && birthDate > hrTodayIstanbul()) return error(c, 400, "BIRTH_DATE_INVALID", "Doğum tarihi gelecekte olamaz.");

  const entitlementProvided = body.annualLeaveEntitlement !== undefined && body.annualLeaveEntitlement !== null && body.annualLeaveEntitlement !== "";
  const carryoverProvided = body.annualLeaveCarryover !== undefined && body.annualLeaveCarryover !== null && body.annualLeaveCarryover !== "";
  const entitlement = entitlementProvided ? Math.max(0, number(body.annualLeaveEntitlement)) : number(employee.annual_leave_entitlement);
  const carryover = carryoverProvided ? number(body.annualLeaveCarryover) : number(employee.annual_leave_carryover);
  if (!Number.isFinite(carryover)) return error(c, 400, "LEAVE_CARRYOVER_INVALID", "Devreden izin sayısal olmalıdır.");

  const statutory = calculateStatutoryAnnualLeave(employee.hire_date, birthDate, hrTodayIstanbul());
  if (entitlementProvided && statutory.eligible && entitlement < statutory.entitlementDays) {
    return error(c, 400, "LEAVE_ENTITLEMENT_BELOW_STATUTORY", "Yıllık izin hakkı kanuni asgari hakkın altına indirilemez.");
  }

  const adjustmentProvided = body.adjustmentDays !== undefined && body.adjustmentDays !== null && body.adjustmentDays !== "";
  const adjustmentDays = adjustmentProvided ? number(body.adjustmentDays) : 0;
  const adjustmentReason = text(body.adjustmentReason || body.reason);
  if (adjustmentProvided && Math.abs(adjustmentDays) > 0 && !adjustmentReason) {
    return error(c, 400, "LEAVE_ADJUSTMENT_REASON_REQUIRED", "İzin bakiye düzeltmesi için gerekçe zorunludur.");
  }

  const timestamp = nowIso();
  const profileData = {
    birthDate,
    updatedAt: timestamp,
    updatedBy: actor,
    carryoverBasisYear: carryoverProvided ? hrTodayIstanbul().slice(0, 4) : current.carryoverBasisYear || "",
  };
  const profileId = "ik-leave-profile:" + companyId + ":" + employeeId;
  const fileName = leaveProfileFileName(companyId, employeeId);
  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare("INSERT INTO json_store (id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET scope=excluded.scope,main_company_slug=excluded.main_company_slug,file_name=excluded.file_name,data=excluded.data,updated_at=excluded.updated_at")
      .bind(profileId, IK_LEAVE_PROFILE_SCOPE, companyId, fileName, JSON.stringify(profileData), timestamp, timestamp),
  ];
  if (entitlementProvided || carryoverProvided) {
    statements.push(c.env.DB.prepare("UPDATE hr_monthly_employees SET annual_leave_entitlement=?,annual_leave_carryover=?,updated_at=? WHERE id=? AND main_company_id=?")
      .bind(entitlement, carryover, timestamp, employeeId, companyId));
  }
  if (adjustmentProvided && Math.abs(adjustmentDays) > 0) {
    const adjustmentId = crypto.randomUUID();
    const adjustment = {
      id: adjustmentId,
      employeeId,
      date: hrDateOnly(body.adjustmentDate) || hrTodayIstanbul(),
      days: adjustmentDays,
      reason: adjustmentReason,
      actor,
      createdAt: timestamp,
    };
    statements.push(
      c.env.DB.prepare("INSERT INTO json_store (id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
        .bind("ik-leave-adjustment:" + adjustmentId, IK_LEAVE_BALANCE_ADJUSTMENT_SCOPE, companyId, companyId + ":" + employeeId + ":" + adjustmentId, JSON.stringify(adjustment), timestamp, timestamp),
    );
  }
  await c.env.DB.batch(statements);
  const freshProfile = await leaveProfile(c, companyId, employeeId);
  await audit(c, {
    mainCompanyId: companyId,
    employeeId,
    entityType: "IZIN_BAKIYE",
    action: adjustmentProvided && adjustmentDays ? "BALANCE_ADJUST" : "PROFILE_UPDATE",
    summary: adjustmentProvided && adjustmentDays ? "Yıllık izin bakiyesi gerekçeli düzeltildi." : "Yıllık izin profil bilgileri güncellendi.",
    details: { birthDate, entitlement, carryover, adjustmentDays, adjustmentReason, statutory, actorUserId: text(access.user?.id) },
  });
  return okData(c, {
    employeeId,
    birthDate,
    annualLeaveEntitlement: entitlement,
    annualLeaveCarryover: carryover,
    balanceAdjustment: leaveAdjustmentTotal(freshProfile),
    adjustments: freshProfile.adjustments,
    statutory,
    saved: true,
  });
}

async function saveAdvancedLeaveCashRequestV2(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const requestedStatus = upper(body.status) || "REQUESTED";
  const access = await requireIkWriteAccess(c, body, requestedStatus === "REQUESTED" ? "update" : "approve");
  if (access.response) return access.response;
  const companyId = access.companyId;
  const actor = text(access.user?.fullName || access.user?.username || access.user?.id) || "IK";
  const employeeId = text(body.employeeId || body.personId);
  const employee = await first(c, "SELECT e.id,e.full_name,e.salary,e.hire_date,s.exit_date FROM hr_monthly_employees e LEFT JOIN ik_person_card_settings s ON s.employee_id=e.id AND s.main_company_id=e.main_company_id WHERE e.id=? AND e.main_company_id=? LIMIT 1", [employeeId, companyId]);
  if (!employee) return error(c, 404, "NOT_FOUND", "Personel bulunamadı.");

  const requestedDays = Math.max(0, number(body.requestedDays || body.days));
  if (requestedDays <= 0) return error(c, 400, "LEAVE_CASH_DAYS_REQUIRED", "Talep edilen izin günü sıfırdan büyük olmalıdır.");
  const requestTypeRaw = upper(body.requestType);
  const requestType = requestTypeRaw === "TERMINATION_PAYOUT" ? "TERMINATION_PAYOUT" : "ACTIVE_EMPLOYMENT_REQUEST";
  const statusRaw = upper(body.status);
  const status = ["REQUESTED", "REVIEWED", "DECLINED", "CLOSED"].includes(statusRaw) ? statusRaw : "REQUESTED";
  const id = text(body.id) || crypto.randomUUID();
  const existing = text(body.id)
    ? await first(c, "SELECT data,created_at FROM json_store WHERE id=? AND scope=? AND main_company_slug=? LIMIT 1", [id, IK_LEAVE_CASH_REQUEST_SCOPE, companyId]).catch(() => null)
    : null;
  let existingData: Row = {};
  try { existingData = JSON.parse(text(existing?.data) || "{}") as Row; } catch {}

  const requestDate = hrDateOnly(body.requestDate) || hrTodayIstanbul();
  const referenceDailyAmount = Math.round((Math.max(0, number(employee.salary)) / 30) * 100) / 100;
  const referenceAmount = Math.round(referenceDailyAmount * requestedDays * 100) / 100;
  const data = {
    id,
    employeeId,
    fullName: text(employee.full_name),
    requestType,
    requestDate,
    requestedDays,
    referenceDailyAmount,
    referenceAmount,
    status,
    note: text(body.note),
    decisionNote: text(body.decisionNote),
    exitDate: hrDateOnly(employee.exit_date),
    balanceEffectDays: 0,
    legalNotice: requestType === "ACTIVE_EMPLOYMENT_REQUEST"
      ? "İş ilişkisi devam ederken izin yerine yapılan ödeme yıllık izin bakiyesini kapatmaz."
      : "İşten çıkış izin ücreti bu talep ekranında yalnız kayda alınır; gerçek ödeme/bordro işlemi ayrıca tamamlanır.",
    createdAt: existingData.createdAt || existing?.created_at || nowIso(),
    updatedAt: nowIso(),
    updatedBy: actor,
  };
  const fileName = companyId + ":" + employeeId + ":" + id;
  await c.env.DB.prepare("INSERT INTO json_store (id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET scope=excluded.scope,main_company_slug=excluded.main_company_slug,file_name=excluded.file_name,data=excluded.data,updated_at=excluded.updated_at")
    .bind(id, IK_LEAVE_CASH_REQUEST_SCOPE, companyId, fileName, JSON.stringify(data), data.createdAt, data.updatedAt).run();
  await audit(c, {
    mainCompanyId: companyId,
    employeeId,
    entityType: "IZIN_UCRET_TALEBI",
    action: existing ? "UPDATE" : "CREATE",
    summary: "İzin ücreti talebi kaydedildi; yıllık izin bakiyesine otomatik düşüm yapılmadı.",
    details: { id, requestType, requestDate, requestedDays, referenceAmount, status, balanceEffectDays: 0, actorUserId: text(access.user?.id) },
  });
  return okData(c, data, existing ? 200 : 201);
}

async function leaveCenterV2(c: Context<AppEnv>) {
  const companyId = companyIdOf(c);
  const [policy, employees, profiles, cashRequests] = await Promise.all([
    leavePolicyV2(c, companyId), monthlyRows(c, companyId),
    leaveProfileMap(c, companyId), leaveCashRequests(c, companyId),
  ]);
  const today = hrTodayIstanbul();
  const requestedYear = text(c.req.query("year"));
  const currentYear = /^20\d{2}$/.test(requestedYear) ? requestedYear : today.slice(0, 4);
  const asOfDate = currentYear === today.slice(0, 4)
    ? today
    : currentYear < today.slice(0, 4) ? `${currentYear}-12-31` : `${currentYear}-01-01`;
  const [workedTotalRows, workedYearRows] = await Promise.all([
    all(c, "SELECT employee_id,COUNT(DISTINCT work_date) AS worked_days FROM ik_time_clock_events WHERE main_company_id=? GROUP BY employee_id", [companyId]).catch(() => []),
    all(c, "SELECT employee_id,COUNT(DISTINCT work_date) AS worked_days FROM ik_time_clock_events WHERE main_company_id=? AND work_date LIKE ? GROUP BY employee_id", [companyId, currentYear + "-%"]).catch(() => []),
  ]);
  const workedTotal = new Map(workedTotalRows.map((row) => [text(row.employee_id), number(row.worked_days)]));
  const workedYear = new Map(workedYearRows.map((row) => [text(row.employee_id), number(row.worked_days)]));
  const employeeMap = new Map(employees.map((row) => [text(row.id), row]));
  const managedRows = await all(c, "SELECT * FROM ik_leave_plans WHERE main_company_id=? ORDER BY start_date ASC", [companyId]);
  const managedPlans = managedRows.map((row) => {
    const employee = employeeMap.get(text(row.employee_id));
    let excludedDates: unknown[] = [];
    let calculation: Row = {};
    try { const parsed = JSON.parse(text(row.excluded_json) || "[]"); if (Array.isArray(parsed)) excludedDates = parsed; } catch {}
    try { const parsed = JSON.parse(text(row.calculation_json) || "{}"); if (parsed && typeof parsed === "object") calculation = parsed; } catch {}
    return {
      id: text(row.id),
      employeeId: text(row.employee_id),
      fullName: text(employee?.fullName) || "-",
      code: text(employee?.code),
      department: text(employee?.department),
      title: text(employee?.title),
      recordType: text(row.record_type),
      effectType: text(row.effect_type) || "Ücretli",
      startDate: hrDateOnly(row.start_date),
      endDate: hrDateOnly(row.end_date),
      lastLeaveDate: hrDateOnly(row.end_date),
      returnDate: hrDateOnly(row.return_date),
      countedDays: number(row.counted_days),
      excludedDates,
      countedDates: Array.isArray(calculation.countedDates) ? calculation.countedDates : [],
      partialDates: Array.isArray(calculation.partialDates) ? calculation.partialDates : [],
      dayDetails: Array.isArray(calculation.dayDetails) ? calculation.dayDetails : [],
      policySnapshot: calculation.policy || null,
      entitlementYear: text(calculation.entitlementYear) || hrDateOnly(row.start_date).slice(0, 4),
      annualCoveredDays: number(calculation.annualCoveredDays),
      advanceLeaveDays: number(calculation.advanceLeaveDays),
      advanceLeaveReason: text(calculation.advanceLeaveReason),
      advanceLeaveApproved: flag(calculation.advanceLeaveApproved),
      status: text(row.status),
      documentNo: text(row.document_no),
      note: text(row.note),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      legacy: false,
    };
  });
  const legacyRows = await all(c, `SELECT l.* FROM hr_leave_records_v2 l JOIN hr_monthly_employees e ON e.id=l.employee_id
      WHERE e.main_company_id=? AND (l.document_path IS NULL OR l.document_path NOT LIKE 'ik-leave-plan:%') ORDER BY l.start_date ASC`, [companyId]);
  const legacyPlans = legacyRows.filter((row) => financeKey(row.record_type).includes("YILLIK")).map((row) => {
    const employee = employeeMap.get(text(row.employee_id));
    const endDate = hrDateOnly(row.end_date);
    return { id: `legacy:${text(row.id)}`, employeeId: text(row.employee_id), fullName: text(employee?.fullName) || "-", code: text(employee?.code), department: text(employee?.department), title: text(employee?.title), recordType: text(row.record_type), effectType: text(row.effect_type) || "Ücretli", startDate: hrDateOnly(row.start_date), endDate, lastLeaveDate: endDate, returnDate: addIsoDays(endDate, 1), countedDays: number(row.day_count), excludedDates: [], countedDates: [], partialDates: [], dayDetails: [], policySnapshot: null, status: "TAKEN", documentNo: "", note: text(row.note), createdAt: row.created_at, updatedAt: row.created_at, legacy: true };
  });
  const plans = [...managedPlans, ...legacyPlans].sort((a, b) => text(a.startDate).localeCompare(text(b.startDate)));
  const active = managedPlans.filter((row) => row.status !== "CANCELLED");
  const conflicts: Row[] = [];
  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      const a = active[i], b = active[j];
      const overlapStart = a.startDate > b.startDate ? a.startDate : b.startDate;
      const overlapEnd = a.endDate < b.endDate ? a.endDate : b.endDate;
      if (overlapStart > overlapEnd) continue;
      const sameEmployee = a.employeeId === b.employeeId;
      const sameDepartment = Boolean(a.department && a.department === b.department);
      if (!sameEmployee && !sameDepartment) continue;
      const departmentCount = sameDepartment ? active.filter((item) => item.department === a.department && item.startDate <= overlapEnd && item.endDate >= overlapStart).length : 0;
      if (sameEmployee || departmentCount > policy.maxConcurrentDepartment) conflicts.push({ id: `${a.id}:${b.id}`, severity: sameEmployee ? "CRITICAL" : "WARNING", department: a.department || b.department, startDate: overlapStart, endDate: overlapEnd, people: [a.fullName, b.fullName], message: sameEmployee ? "Aynı personelin çakışan izin kayıtları var." : `${a.department || "Aynı bölüm"} için eş zamanlı izin sınırı aşılıyor.` });
    }
  }
  const enrichedEmployees = employees.map((employee) => {
    const employeeId = text(employee.id);
    const profile = profiles.get(employeeId) || { birthDate: "", adjustments: [] };
    const statutory = calculateStatutoryAnnualLeave(employee.hireDate || employee.hire_date, profile.birthDate, asOfDate);
    const recordedEntitlement = number(employee.annualLeaveEntitlement);
    const effectiveEntitlement = Math.max(recordedEntitlement, statutory.entitlementDays);
    const carryover = number(employee.annualLeaveCarryover);
    const balanceAdjustment = leaveAdjustmentTotal(profile, currentYear);
    const personPlans = plans.filter((plan) => text(plan.employeeId) === employeeId && plan.status !== "CANCELLED");
    const annualPersonPlans = personPlans.filter((plan) => annualLeaveDaysForYear(plan, currentYear) > 0);
    const usedAllTimeDays = personPlans.filter((plan) => plan.legacy || ["APPROVED", "TAKEN"].includes(upper(plan.status))).reduce((sum, plan) => sum + number(plan.countedDays), 0);
    const daysThisYear = (rows: Row[]) => rows.reduce((sum, plan) => sum + annualLeaveDaysForYear(plan, currentYear), 0);
    const usedOrApprovedDays = daysThisYear(annualPersonPlans.filter((plan) => plan.legacy || ["APPROVED", "TAKEN"].includes(upper(plan.status))));
    const takenDays = daysThisYear(annualPersonPlans.filter((plan) => plan.legacy || upper(plan.status) === "TAKEN" || (upper(plan.status) === "APPROVED" && text(plan.endDate) < asOfDate)));
    const approvedUpcomingDays = daysThisYear(annualPersonPlans.filter((plan) => upper(plan.status) === "APPROVED" && text(plan.endDate) >= asOfDate));
    const plannedDays = daysThisYear(annualPersonPlans.filter((plan) => upper(plan.status) === "PLANNED"));
    const balanceState = calculateAnnualLeaveBalance({ entitlement: effectiveEntitlement, carryover, adjustment: balanceAdjustment, used: usedOrApprovedDays, planned: plannedDays });
    const { annualRight, balance } = balanceState;
    return {
      ...employee,
      birthDate: profile.birthDate,
      leaveProfile: profile,
      statutoryEntitlement: statutory.entitlementDays,
      recordedEntitlement,
      effectiveEntitlement,
      annualCarryover: carryover,
      balanceAdjustment,
      annualRight,
      entitlementYear: currentYear,
      asOfDate,
      carryoverBasisYear: profile.carryoverBasisYear || "",
      carryoverReconciliationRequired: Boolean(profile.carryoverBasisYear && profile.carryoverBasisYear !== currentYear)
        || (currentYear !== today.slice(0, 4) && !profile.carryoverBasisYear),
      usedDaysAllTime: usedAllTimeDays,
      advanceLeaveDays: balanceState.excessDays,
      usedDays: usedOrApprovedDays,
      takenDays,
      approvedUpcomingDays,
      plannedDays,
      balance,
      projectedBalance: balanceState.projectedBalance,
      age: statutory.age,
      serviceYears: statutory.serviceYears,
      nextEntitlementDate: statutory.nextEntitlementDate,
      leaveEligible: statutory.eligible,
      pdksWorkedDaysTotal: workedTotal.get(employeeId) || 0,
      pdksWorkedDaysYear: workedYear.get(employeeId) || 0,
    };
  });
  return okData(c, { policy, employees: enrichedEmployees, plans, conflicts, cashRequests, asOf: today });
}

async function leaveCenter(c: Context<AppEnv>) {
  const plans = await leaveRows(c);
  return okData(c, { policy: { countedWeekdays: [1, 2, 3, 4, 5], excludeOfficialHolidays: true, maxConcurrentDepartment: 1 }, plans, conflicts: [] });
}

async function cancelAdvancedLeave(c: Context<AppEnv>) {
  const body = await bodyOf(c);
  const id = text(body.id);
  const companyId = companyIdOf(c, body);
  const current = await first(c, "SELECT l.id FROM hr_leave_records_v2 l JOIN hr_monthly_employees e ON e.id=l.employee_id WHERE l.id=? AND e.main_company_id=?", [id, companyId]);
  if (!current) return error(c, 404, "NOT_FOUND", "İzin kaydı bulunamadı.");
  await c.env.DB.prepare("DELETE FROM hr_leave_records_v2 WHERE id=?").bind(id).run();
  return okData(c, { id, cancelled: true });
}

const IK_RETIRED_WRITE_ROUTES = new Set([
  "/api/ik/monthly-employees/leave-balances",
  "/api/ik/monthly-adjustments",
  "/api/ik/leaves",
  "/api/ik/advanced/payroll/override",
]);

/**
 * All relational IK endpoints enter through a single session/tenant/capability gate.
 * Parsing from a clone preserves the original JSON or multipart request for handlers.
 * Historical direct-write endpoints are retired instead of bypassing the new ledger.
 */
async function ikRelationalAccess(c: Context<AppEnv>): Promise<Response | null> {
  const method = c.req.method.toUpperCase();
  const path = c.req.path;
  const user = await getAuthenticatedUser(c);
  if (!user) return error(c, 401, "UNAUTHORIZED", "İK için oturum doğrulanamadı.");
  const role = financeKey(user.role);
  const admin = ["SUPER_ADMIN","ADMIN"].includes(role);
  const companyAdmin = role === "COMPANY_ADMIN";
  const readOnly = method === "GET" || method === "HEAD" || path === "/api/ik/advanced/leave/preview";
  let body: Row = {};
  if (method !== "GET" && method !== "HEAD") {
    const raw = c.req.raw.clone();
    const type = text(c.req.header("content-type")).toLowerCase();
    try {
      if (type.includes("application/json")) {
        const value = await raw.json() as unknown;
        if (value && typeof value === "object" && !Array.isArray(value)) body = value as Row;
      } else if (type.includes("multipart/form-data")) {
        const form = await raw.formData();
        for (const key of ["mainCompanyId","mainCompanySlug","main_company_id","main_company_slug"]) {
          const value = form.get(key);
          if (typeof value === "string") body[key] = value;
        }
      }
    } catch { return error(c, 400, "IK_BODY_INVALID", "İK isteği okunamadı."); }
  }
  const sessionCompanyId = canonicalHrCompanyId(user.mainCompanySlug);
  const requestedCompanyId = companyIdOf(c, body);
  if (!admin && requestedCompanyId !== sessionCompanyId) {
    return error(c, 403, "TENANT_FORBIDDEN", "Başka firmaya ait İK verisine erişim yok.");
  }
  const explicitTenant = text(body.mainCompanyId || body.mainCompanySlug || body.main_company_id || body.main_company_slug);
  const headerTenant = text(c.req.header("X-KYERP-Tenant-Slug"));
  if (explicitTenant && headerTenant && canonicalHrCompanyId(explicitTenant) !== canonicalHrCompanyId(headerTenant)) {
    return error(c, 403, "TENANT_CONFLICT", "İstek firması ile oturum firma başlığı farklı.");
  }
  const permission = Array.isArray(user.permissions)
    ? user.permissions.find((p: Row) => financeKey(p.moduleKey || p.module_key) === "IK")
    : null;
  const allowed = admin || companyAdmin || (readOnly
    ? flag(permission?.canView) || flag(permission?.canUpdate) || flag(permission?.canCreate) || flag(permission?.canApprove)
    : flag(permission?.canUpdate) || flag(permission?.canCreate));
  if (!allowed) return error(c, 403, "IK_PERMISSION_REQUIRED", "Bu İK işlemi için yetkiniz yok.");

  if (!readOnly && (
    IK_RETIRED_WRITE_ROUTES.has(path) ||
    /^\/api\/ik\/(?:leaves|monthly-adjustments)\/[^/]+$/.test(path) ||
    path === "/api/ik/advanced/payroll/override"
  )) return error(c, 410, "IK_LEGACY_WRITE_RETIRED", "Eski İK yazma yolu kapatıldı. Güncel Personel / İzin / Bordro ekranını kullanın.");

  const requiresApproval = path === "/api/ik/advanced/sgk/confirm"
    || (path === "/api/ik/advanced/close-check" && (body.lock === true || body.unlock === true))
    || (path === "/api/ik/advanced/payroll/save" && financeKey(body.status) === "PAID")
    || (path === "/api/ik/advanced/leave" && ["APPROVED","TAKEN"].includes(financeKey(body.status)))
    || (path === "/api/ik/advanced/leave/cash-request" && financeKey(body.status) !== "" && financeKey(body.status) !== "REQUESTED");
  if (requiresApproval && !(admin || companyAdmin || flag(permission?.canApprove))) {
    return error(c, 403, "IK_APPROVAL_REQUIRED", "Bu işlem için İK onay yetkisi gerekir.");
  }
  return null;
}
function protect(handler: (c: Context<AppEnv>) => Promise<Response>) {
  return async (c: Context<AppEnv>) => {
    try {
      const rejected = await ikRelationalAccess(c);
      if (rejected) return rejected;
      return await handler(c);
    } catch (cause) {
      console.error(JSON.stringify({ message: "IK relational route failed", path: c.req.path, error: cause instanceof Error ? cause.message : String(cause) }));
      return error(c, 500, "IK_DATABASE_ERROR", "İK ilişkisel verisi işlenemedi.");
    }
  };
}

export function registerIkRelationalCloudRoutes(app: Hono<AppEnv>) {
  app.get("/api/ik/monthly-employees", protect(getMonthly));
  app.post("/api/ik/monthly-employees", protect(createMonthly));
  app.post("/api/ik/monthly-employees/leave-balances", protect(updateLeaveBalances));
  app.get("/api/ik/monthly-employees/:id/salary-contracts", protect(salaryContracts));
  app.post("/api/ik/monthly-employees/:id/salary-contracts", protect(createSalaryContract));
  app.get("/api/ik/monthly-employees/:id", protect(getMonthlyById));
  app.patch("/api/ik/monthly-employees/:id", protect(updateMonthly));
  app.delete("/api/ik/monthly-employees/:id", protect(deleteMonthly));


  app.get("/api/ik/monthly-adjustments", protect(listAdjustments));
  app.post("/api/ik/monthly-adjustments", protect(saveAdjustment));
  app.patch("/api/ik/monthly-adjustments/:id", protect(saveAdjustment));
  app.delete("/api/ik/monthly-adjustments/:id", protect(deleteAdjustment));
  app.get("/api/ik/leaves", protect(listLeaves));
  app.post("/api/ik/leaves", protect(saveLeave));
  app.patch("/api/ik/leaves/:id", protect(saveLeave));
  app.delete("/api/ik/leaves/:id", protect(deleteLeave));
  app.get("/api/ik/payroll", protect(listPayrolls));

  app.get("/api/ik/advanced/sync-state", protect(advancedSyncState));
  app.get("/api/ik/advanced/period-state", protect(advancedPeriodState));
  app.post("/api/ik/advanced/period-prepare", protect(prepareAdvancedPeriod));
  app.get("/api/ik/advanced/month", protect(advancedMonth));
  app.get("/api/ik/advanced/payroll", protect(advancedPayroll));
  app.post("/api/ik/advanced/payroll/override", protect(saveAdvancedPayrollOverride));
  app.post("/api/ik/advanced/payroll/final-control", protect(saveAdvancedPayrollFinalControl));
  app.post("/api/ik/advanced/payroll/save", protect(saveAdvancedPayrollLines));
  app.post("/api/ik/advanced/settlement-draft", protect(saveAdvancedSettlementDraft));
  app.post("/api/ik/advanced/sgk/preview", protect(previewAdvancedSgk));
  app.post("/api/ik/advanced/sgk/confirm", protect(confirmAdvancedSgk));
  app.get("/api/ik/advanced/documents/storage-check", protect(verifyAdvancedDocumentStorage));
  app.post("/api/ik/advanced/documents/upload", protect(uploadAdvancedDocument));
  app.get("/api/ik/advanced/documents/:documentId/content", protect(downloadAdvancedDocument));
  app.post("/api/ik/advanced/close-check", protect(runAdvancedCloseCheck));
  app.get("/api/ik/advanced/audit-logs", protect(auditLogs));
  app.get("/api/ik/advanced/leave-center", protect(leaveCenterV2));
  app.post("/api/ik/advanced/leave/preview", protect(async (c) => (await previewAdvancedLeaveV2(c)) as Response));
  app.post("/api/ik/advanced/leave/policy", protect(saveAdvancedLeavePolicyV2));
  app.post("/api/ik/advanced/leave/profile", protect(saveAdvancedLeaveProfileV2));
  app.post("/api/ik/advanced/leave/cash-request", protect(saveAdvancedLeaveCashRequestV2));
  app.post("/api/ik/advanced/person-card/:employeeId", protect(savePersonCard));
  app.post("/api/ik/advanced/person-card/:employeeId/admin-maintenance", protect(adminMaintainPerson));
  app.post("/api/ik/advanced/compensation/bulk", protect(saveAdvancedBulkCompensation));
  app.post("/api/ik/advanced/finance-movement", protect(saveAdvancedFinance));
  app.post("/api/ik/advanced/finance-movement/update", protect(updateAdvancedFinance));
  app.post("/api/ik/advanced/finance-movement/delete", protect(deleteAdvancedFinance));
  app.post("/api/ik/advanced/leave", protect(saveAdvancedLeaveRecordV2));
  app.post("/api/ik/advanced/leave/cancel", protect(cancelAdvancedLeaveV2));
}
