const text=(value:unknown)=>value==null?"":String(value).trim();
const number=(value:unknown)=>{const n=Number(value??0);return Number.isFinite(n)?n:0;};
export async function readIkMonthlySyncState(db:D1Database,companyId:string) {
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
  const result=(await db.prepare(versionSql).bind(...probes.flatMap(probe=>probe.values)).all<Record<string,unknown>>()).results||[];
  const byKey = new Map(result.map(row=>[text(row.probe_key),row]));
  for (const probe of probes) {
    const row = byKey.get(probe.key);
    if (!row) throw new Error("IK_SYNC_PROBE_MISSING");
    const stamp = text(row.stamp), count = number(row.count);
    parts.push(`${probe.key}:${stamp}:${count}`);
    if (stamp > updatedAt) updatedAt = stamp;
  }
  return {mainCompanyId:companyId,version:parts.join("|"),updatedAt};
}
