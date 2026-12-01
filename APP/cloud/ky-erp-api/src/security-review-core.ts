import { checkCompanyAiAllowance, recordCompanyAiUsage } from "./company-billing-cloud";
// Security review is advisory: only fixed event categories and numeric aggregates leave D1.
type Scope = {type:"SYSTEM"|"COMPANY"|"SELF"; companySlug?:string; userId?:string};
type CountRow = {total:number; failed:number; denied:number; suspicious:number; privileged:number; revoked:number};
export const SECURITY_REVIEW_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
export function securityReviewScope(scope:Scope) {
  if(scope.type==="SYSTEM") return scope.companySlug ? {sql:" AND main_company_slug=?",binds:[scope.companySlug]} : {sql:"",binds:[]};
  if(scope.type==="COMPANY" && scope.companySlug) return {sql:" AND main_company_slug=?",binds:[scope.companySlug]};
  if(scope.type==="SELF" && scope.userId) return {sql:" AND (actor_user_id=? OR target_user_id=?)",binds:[scope.userId,scope.userId]};
  throw new Error("SECURITY_REVIEW_SCOPE_REQUIRED");
}
export function securityReviewFindings(counts:CountRow) {
  const findings:Array<{code:string;severity:"REVIEW"|"INFO";message:string}>=[];
  if(counts.failed>=5) findings.push({code:"FAILED_LOGIN_VOLUME",severity:"REVIEW",message:"Son 24 saatte en az 5 başarısız giriş kaydı var. Kullanıcı ve cihaz geçmişini inceleyin."});
  if(counts.denied>0) findings.push({code:"DENIED_APPROVAL",severity:"REVIEW",message:"Reddedilen giriş veya güvenlik onayları var. İstekleri kontrol edin."});
  if(counts.suspicious>0) findings.push({code:"SUSPICIOUS_SESSION",severity:"REVIEW",message:"Şüpheli olarak işaretlenen oturumlar var."});
  if(counts.privileged>0) findings.push({code:"PRIVILEGED_CHANGE",severity:"REVIEW",message:"Yetki veya güvenlik politikası değişikliği kaydedilmiş. Yetkili işlem geçmişini inceleyin."});
  if(counts.revoked>0) findings.push({code:"REVOKED_ACCESS",severity:"INFO",message:"Oturum veya cihaz erişimi iptal edilmiş. İptalin beklenen bir işlem olduğunu doğrulayın."});
  return findings;
}
export async function buildSecurityReview(db:any,scope:Scope,now=new Date()) {
  const filter=securityReviewScope(scope);
  const from=new Date(now.getTime()-86400000).toISOString(),to=now.toISOString();
  const row=await db.prepare(`SELECT COUNT(*) AS total,
    COUNT(CASE WHEN action IN ('LOGIN_FAILED_POLICY') THEN 1 END) AS failed,
    COUNT(CASE WHEN action IN ('LOGIN_DENIED','LOGIN_DENIED_PUSH','SESSION_TRUST_REJECTED','SESSION_TRUST_REJECTED_PUSH','SECURITY_ACTION_DENIED') THEN 1 END) AS denied,
    COUNT(CASE WHEN action IN ('SESSION_MARKED_SUSPICIOUS') THEN 1 END) AS suspicious,
    COUNT(CASE WHEN action IN ('SUPER_ADMIN_GRANTED','SUPER_ADMIN_REVOKED','SUPER_ADMIN_ONLY_ME_EXECUTED','SECURITY_CAPABILITY_GRANTED','SECURITY_CAPABILITY_REVOKED','SECURITY_POLICY_CHANGED','LOGIN_POLICY_CHANGED','LOGIN_POLICY_UPDATED','MFA_RESET','MFA_PROVIDER_RESET','PASSWORD_RESET','USER_DEACTIVATED','USER_ACTIVATED') THEN 1 END) AS privileged,
    COUNT(CASE WHEN action IN ('SESSION_REVOKED','SESSION_REVOKED_SECURITY_CENTER','SESSION_CLOSED_FROM_KY_SECURITY_MOBILE','TRUSTED_LOGIN_DEVICE_REVOKED','TRUSTED_LOGIN_DEVICE_REVOKED_SELF') THEN 1 END) AS revoked
    FROM auth_security_audit WHERE created_at>=? AND created_at<=?${filter.sql}`).bind(from,to,...filter.binds).first();
  if(!row) throw new Error("SECURITY_REVIEW_SOURCE_UNAVAILABLE");
  const counts=Object.fromEntries(["total","failed","denied","suspicious","privileged","revoked"].map(k=>[k,Number(row[k])])) as CountRow;
  if(Object.values(counts).some(v=>!Number.isSafeInteger(v)||v<0)) throw new Error("SECURITY_REVIEW_SOURCE_INVALID");
  return {from,to,counts,findings:securityReviewFindings(counts),advisory:true,coverage:"RECORDED_AUDIT_EVENTS_ONLY"};
}
export function securityAiPrompt(review:{counts:CountRow}) {
  // No tenant names, user IDs, raw messages, addresses, device IDs or credentials.
  return JSON.stringify(review.counts);
}

function securityAiError(code:string,message:string){return {ok:false,error:{code,message}};}
export async function runSecurityAiReview(c:any,selected:Scope,slug:string,actorUserId:string){
    if(!c.env.AI)return c.json(securityAiError("AI_UNAVAILABLE","Yapay zekâ bağlantısı hazır değil."),503);
    const allowance=await checkCompanyAiAllowance(c.env.DB,slug);
    if(!allowance.allowed||!allowance.metered)return c.json(securityAiError("AI_USAGE_BLOCKED","Firma AI kullanım veya ölçüm altyapısı hazır değil."),403);
    const review=await buildSecurityReview(c.env.DB,selected);
    let result:any;
    try{
      result=await c.env.AI.run(SECURITY_REVIEW_MODEL,{messages:[
        {role:"system",content:"KYERP güvenlik kayıtlarının yalnız verilen sayısal özetini Türkçe yorumla. Olay sayıları kanıtlanmış saldırı anlamına gelmez. Sıfır olay güvenli sistem kanıtı değildir. Sadece en fazla 350 karakterlik ihtiyatlı değerlendirme ve manuel inceleme önerisi yaz. Hiçbir hesap, cihaz veya yetki değişikliği yapma; başka veri veya araç erişimin yok."},
        {role:"user",content:securityAiPrompt(review)}
      ],temperature:0.1,max_tokens:180},{gateway:{id:String(c.env.AI_GATEWAY_ID||"").trim()||"default",skipCache:true,collectLog:false}});
    }catch{return c.json(securityAiError("AI_PROVIDER_ERROR","AI değerlendirmesi tamamlanamadı; kural denetimi bağımsızdır."),502);}
    let metered=false;
    try{metered=Boolean((await recordCompanyAiUsage(c.env.DB,{mainCompanySlug:slug,usage:result?.usage,sourceRef:crypto.randomUUID(),actorUserId:actorUserId,model:SECURITY_REVIEW_MODEL,note:"Güvenlik olayları sayısal değerlendirmesi"})).recorded)}catch{}
    const message=String((typeof result==="string"?result:result?.response||result?.result?.response)||"").trim().slice(0,350);
    if(!message)return c.json(securityAiError("AI_REVIEW_INVALID","AI sonucu doğrulanamadı."),502);
    c.header("Cache-Control","private, no-store");
    return c.json({ok:true,data:{message,model:SECURITY_REVIEW_MODEL,metered,advisory:true,from:review.from,to:review.to}});
}
