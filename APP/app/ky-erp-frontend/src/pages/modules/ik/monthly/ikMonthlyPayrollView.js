import { payrollPresentation } from "./ikPayrollPresentation.js";

export function needsPayrollReview(row) {
  return Math.abs(Number(row?.diff || 0)) > 0.01 || !payrollPresentation(row).reconciled ||
    Boolean(row?.saved?.paymentReviewRequired || row?.sourceChangedSinceSave);
}

export function mergeServerPayrollTotal(row, final) {
  if (final?.total === undefined) return row;
  const total = Number(final.total);
  const bank = Number(final.bank);
  const cash = Number(final.cash);
  // Bad numeric values remain invalid, rather than silently becoming a balanced zero.
  if (![total,bank,cash].every(Number.isFinite)) return { ...row, net: NaN, total: NaN, diff: Infinity };
  return { ...row, net: total, total, diff: Math.round((bank + cash - total) * 100) / 100 };
}
