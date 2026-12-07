// Runtime-neutral payroll arithmetic shared by the ERP browser and Worker.
const num = value => { const n = Number(value ?? 0); return Number.isFinite(n) ? n : 0; };
const round = value => Math.round(num(value) * 100) / 100;
const positive = value => Math.max(round(value), 0);
export function calculatePayrollAmounts(input = {}) {
  const earnings = round(num(input.salary) + num(input.road) + num(input.extra) + num(input.overtime));
  const net = positive(earnings - num(input.advance) - num(input.deduction) - num(input.garnishment));
  return { earnings, net };
}
export function resolveReferencePay(actualInput, referenceInput, storedExtraInput, hasReference = false) {
  const real = positive(actualInput), storedExtra = positive(storedExtraInput);
  if (!hasReference) return { actualSalary: real, salary: real, extra: storedExtra };
  if (referenceInput === undefined || referenceInput === null) return { actualSalary: real, salary: positive(real - storedExtra), extra: storedExtra, missingReference: true };
  const salary = positive(referenceInput);
  const legacyDifference = positive(real - salary);
  const extra = storedExtra > 0 ? storedExtra : legacyDifference;
  return { actualSalary: round(salary + extra), salary, extra, legacyFallback: storedExtra <= 0 && legacyDifference > 0 };
}
export function splitPayment(paymentTypeValue, netValue, bankPlanValue = 0, bankDeductionsValue = 0) {
  const net = positive(netValue);
  const type = String(paymentTypeValue ?? "").trim().toLocaleUpperCase("tr-TR");
  if (type.includes("ELDEN") && !type.includes("BANKA")) return { bank: 0, cash: net, mode: "ELDEN" };
  if (type.includes("BANKA") && !type.includes("ELDEN")) return { bank: net, cash: 0, mode: "BANKA" };
  const bank = Math.min(net, positive(positive(bankPlanValue) - positive(bankDeductionsValue)));
  return { bank, cash: positive(net - bank), mode: "BANKA_ELDEN" };
}
