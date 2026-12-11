// A filename is only a technique hint, never production or customer evidence.
// Accept legacy separators for quarantine; only the canonical single-space suffix
// is eligible to become a model-name candidate. Never infer EMP from no suffix.
export function hasDtfImageSuffix(value: unknown): boolean {
  const name=String(value??"").trim();
  return /(?:^|[\s_-])DTF\s*\.(?:jpe?g|png|webp)$/i.test(name);
}
export function dtfImageNameCandidate(value: unknown): string | null {
  const name=String(value??"").trim();
  if (!/^[^/\\]+ DTF\.(?:jpe?g)$/i.test(name)) return null;
  const stem=name.replace(/ DTF\.(?:jpe?g)$/i,"");
  if (!stem || stem.trim()!==stem || /(?:^|[\s_-])DTF$/i.test(stem)) return null;
  return stem;
}
export function assertLegacyDesignImageAllowed(fileName: unknown): void {
  if(hasDtfImageSuffix(fileName)) throw new Error("DTF_IMAGE_REVIEW_REQUIRED: DTF görseli doğrulanmış model ve ayrı iş bağlantısı gerektirir.");
}
