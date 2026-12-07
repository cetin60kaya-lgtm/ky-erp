// Only a server-confirmed master receipt may replace master values. Historical
// projections, paid payroll snapshots and period SGK remain untouched.
export function mergeConfirmedMasterCard(snapshot, receipt, companyId, employeeId) {
  const card = receipt?.masterCard;
  if (receipt?.saved !== true || receipt.mainCompanyId !== companyId || receipt.employeeId !== employeeId ||
      !card || card.id !== employeeId || card.version !== receipt.version ||
      !Array.isArray(snapshot.masterEmployees)) return snapshot;
  const masterEmployees = snapshot.masterEmployees.map(employee => {
    if (employee.id !== employeeId || (employee.version && employee.version > card.version)) return employee;
    const { sgkStatus, ...master } = card;
    return { ...employee, ...master };
  });
  return { ...snapshot, masterEmployees };
}
