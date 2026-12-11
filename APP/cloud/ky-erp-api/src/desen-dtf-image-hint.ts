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

// Require an exact, unique existing model (name or code), including customer
// identity. A filename alone cannot choose between customers or create a DTF job.
type ModelRow=Record<string,any>;
const key=(v:unknown)=>String(v??"").trim().normalize("NFC").toLocaleUpperCase("tr-TR");
export function resolveDtfImageModel(rows:ModelRow[],fileName:unknown,linkedModelId?:unknown){
 const candidate=dtfImageNameCandidate(fileName);
 if(!candidate)return null;
 const matches=rows.filter(r=>!r.deleted_at&&(key(r.model_name)===key(candidate)||key(r.model_code)===key(candidate)));
 if(matches.length!==1)return null;
 const model=matches[0],id=String(model.id??""),companyId=String(model.company_id||model.customer_id||"").trim();
 if(!/^[A-Za-z0-9_-]{8,80}$/.test(id)||!companyId||model.company_id&&model.customer_id&&model.company_id!==model.customer_id||
    ["ARCHIVE","ARCHIVED","CANCELLED","IPTAL"].includes(key(model.status))||
    linkedModelId&&id!==String(linkedModelId))return null;
 return {id,companyId,modelName:String(model.model_name||model.model_code||"")};
}
