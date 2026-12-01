import { checkCompanyAiAllowance, recordCompanyAiUsage } from "./company-billing-cloud";
import { buildSecurityReview, securityAiPrompt, SECURITY_REVIEW_MODEL, type Scope } from "./security-review-core";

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
