// Only transport failures and explicit transient HTTP responses are retryable.
// Never classify a rejected, expired, consumed or version-mismatched factor as temporary.
export function approvalFailureKind(error) {
  const code = String(error?.code || "");
  const status = Number(error?.status || 0);
  if (["PHONE_APPROVAL_CONSUMED", "APPROVAL_CONSUMED"].includes(code)) return "CONSUMED";
  if (["NETWORK_ERROR", "REQUEST_TIMEOUT"].includes(code)) return "TEMPORARY";
  if (code === "AUTH_HTTP_ERROR" && (status === 408 || status === 429 || status >= 500 && status <= 599)) return "TEMPORARY";
  if (code === "INTERNAL_ERROR" && status >= 500 && status <= 599) return "TEMPORARY";
  return "TERMINAL";
}

export function approvalRetryDelay(failures) {
  const count = Math.max(1, Math.min(4, Math.floor(Number(failures) || 1)));
  return Math.min(15000, 2200 * 2 ** (count - 1));
}

// Serialize explicit phone actions with the status request that may consume an approval.
// An existing poll is allowed to finish; a successful or superseded flow wins.
export async function beginPhoneAction(state, isCurrent) {
  if (!isCurrent() || state.actionBusy) return false;
  state.actionBusy = true;
  try {
    if (state.pollDone) await state.pollDone;
    if (isCurrent()) return true;
  } catch { /* a status failure must not leak into a second action */ }
  state.actionBusy = false;
  return false;
}
