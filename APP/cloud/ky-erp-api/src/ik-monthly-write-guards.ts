// Atomic guards for D1 batches. Existing NOT NULL full_name constraint
// aborts the entire transaction only when a guard condition is violated.
export const IK_FINANCE_PERIOD_GUARD_SQL = `INSERT INTO hr_monthly_employees(id,main_company_id,full_name)
 SELECT ?,?,NULL WHERE EXISTS(SELECT 1 FROM ik_monthly_close
  WHERE main_company_id=? AND period_year=? AND period_month=? AND is_locked=1)
 OR EXISTS(SELECT 1 FROM hr_payrolls_v2 WHERE main_company_id=? AND year=? AND month=? AND status='PAID'
  AND employee_id IN(SELECT value FROM json_each(?)))`;
export const IK_FINANCE_SNAPSHOT_GUARD_SQL = `INSERT INTO hr_monthly_employees(id,main_company_id,full_name)
 SELECT ?,?,NULL WHERE NOT EXISTS(SELECT 1 FROM hr_monthly_adjustments_v2 a
 JOIN hr_monthly_employees e ON e.id=a.employee_id
 WHERE a.id=? AND e.main_company_id=? AND a.employee_id IS ? AND a.date IS ?
 AND a.adjustment_type IS ? AND a.hour_or_day IS ? AND a.amount IS ?
 AND a.payment_method IS ? AND a.payroll_effect IS ? AND a.note IS ? AND a.status IS ? AND a.created_at IS ?)`;
export const IK_LEAVE_RANGE_GUARD_SQL = `INSERT INTO hr_monthly_employees(id,main_company_id,full_name)
 SELECT ?,?,NULL WHERE EXISTS(SELECT 1 FROM ik_monthly_close
 WHERE main_company_id=? AND is_locked=1 AND (period_year*100+period_month) BETWEEN ? AND ?)`;
export const IK_CLOSE_AUDIT_GUARD_SQL = `INSERT INTO hr_monthly_employees(id,main_company_id,full_name)
 SELECT ?,?,NULL WHERE (SELECT COUNT(*) FROM hr_monthly_audit_logs WHERE main_company_id=?)<>?`;
export function financePeriodGuard(db: D1Database, companyId:string, date:string, employeeIds:string[]) {
 const year=Number(date.slice(0,4)), month=Number(date.slice(5,7));
 return db.prepare(IK_FINANCE_PERIOD_GUARD_SQL).bind("ik-finance-period-guard",companyId,companyId,year,month,companyId,year,month,JSON.stringify(employeeIds));
}
export function financeSnapshotGuard(db:D1Database,companyId:string,current:Record<string,unknown>) {
 return db.prepare(IK_FINANCE_SNAPSHOT_GUARD_SQL).bind("ik-finance-snapshot-guard",companyId,current.id,companyId,
 ...["employee_id","date","adjustment_type","hour_or_day","amount","payment_method","payroll_effect","note","status","created_at"].map(key=>current[key]??null));
}
export function leaveRangeGuard(db:D1Database,companyId:string,start:string,end:string) {
 const month=(date:string)=>Number(date.slice(0,7).replace("-",""));
 return db.prepare(IK_LEAVE_RANGE_GUARD_SQL).bind("ik-leave-range-guard",companyId,companyId,month(start),month(end));
}
export function closeAuditGuard(db:D1Database,companyId:string,count:number) {
 return db.prepare(IK_CLOSE_AUDIT_GUARD_SQL).bind("ik-close-audit-guard",companyId,companyId,count);
}
export function isIkGuardConflict(cause:unknown) {
 return /NOT NULL constraint failed: hr_monthly_employees\.full_name/i.test(cause instanceof Error?cause.message:String(cause));
}
export async function financeMutationAuditId(companyId:string,key:string) {
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([companyId,key])));
 return "ik-finance-"+[...new Uint8Array(bytes)].map(value=>value.toString(16).padStart(2,"0")).join("");
}
