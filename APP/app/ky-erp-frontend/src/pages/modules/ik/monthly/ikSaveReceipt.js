// An HTTP response alone is not a successful payroll/personnel write.
export function requireIkWriteReceipt(response) {
  if (response?.ok !== true || response.data === undefined || response.data === null) {
    throw Object.assign(new Error("Kayıt yanıtı doğrulanamadı. Tekrar kaydetmeden önce mevcut kaydı kontrol edin."), { code: "IK_WRITE_UNCERTAIN" });
  }
  return response.data;
}

export function normalizeIkWriteError(error) {
  if (error?.code === "IK_WRITE_UNCERTAIN") return error;
  if (["IK_DOCUMENT_COMMIT_UNCERTAIN", "IK_ARCHIVE_WRITE_UNVERIFIED", "IK_MUTATION_ALREADY_RECORDED", "FINANCE_READBACK_MISSING"].includes(error?.code)) {
    return Object.assign(new Error(error.message || "Evrak kayıt sonucu doğrulanamadı. Tekrar yüklemeden önce mevcut kaydı kontrol edin."), { code: "IK_WRITE_UNCERTAIN", sourceCode: error.code });
  }
  if (["NETWORK_ERROR", "REQUEST_TIMEOUT"].includes(error?.code) || Number(error?.status || 0) >= 500) {
    return Object.assign(new Error("Kayıt sonucu doğrulanamadı. Aynı işlemi tekrar göndermeden önce Yenile ile mevcut kaydı kontrol edin."), { code: "IK_WRITE_UNCERTAIN" });
  }
  return error;
}

// Payroll is read as soon as the authoritative period gate resolves; it does
// not depend on the slower historical leave/audit queries.
export function readIkPayrollAfterPeriod(periodRequest, isValidPrepared, readPayroll) {
  return periodRequest.then(state => isValidPrepared(state) ? readPayroll() : null);
}
