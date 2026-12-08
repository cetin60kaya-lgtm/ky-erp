// Pure safety helpers; server-side D1 guards remain authoritative.
export function frozenEmployee(rows, employeeId) {
  return Boolean(employeeId && rows.some(row => row.employee?.id === employeeId && (row.paidLocked || row.saved?.status === "PAID")));
}

export function financeAuditSource(log, movements) {
  if (log?.entityType !== "HAREKET" || !log.employeeId || !["FINANCE_CREATE","FINANCE_UPDATE"].includes(log.action)) return null;
  const ids = log.action === "FINANCE_CREATE" ? log.details?.movementIds : [log.details?.id];
  if (!Array.isArray(ids) || ids.length !== 1 || !ids[0]) return null;
  return movements.find(row => row.id === ids[0] && row.employeeId === log.employeeId && String(row.date || row.adjustmentDate || "").slice(0,7) === log.period) || null;
}

export function selectMonthlyOutputRows(rows, group, selectedIds, action) {
  const selected = group === "SELECTED" ? rows.filter(row => selectedIds.includes(row.employee.id))
    : group === "BANK" ? rows.filter(row => row.bank > 0)
    : group === "CASH" ? rows.filter(row => row.cash > 0) : rows;
  return action === "BANK_LIST" ? selected.filter(row => row.bank > 0 && row.saved?.status !== "PAID") : selected;
}
