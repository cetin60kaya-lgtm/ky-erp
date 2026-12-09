import type {Hono,Context} from "hono";
import {getAuthenticatedUser} from "./auth-cloud";
import {accountingAccess,accountingTenantReadAllowed} from "./accounting-access-policy";
import {directory} from "./company-contact-routes";
import {managedCompanyContacts} from "./company-contact-management.ts";
import {validateAuthorityInput,reviewVerbalAuthority} from "./company-contact-authority-core.ts";
import {persistedPriceReferences} from "./pricing-persisted-reference.ts";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,unknown>;
type Ctx=Context<Env>;
const text=(v:unknown)=>typeof v==="string"?v.trim():"";
const err=(code:string,message:string)=>({ok:false,error:{code,message}});
async function access(c:Ctx){
 c.header("Cache-Control","private, no-store");
 const user=await getAuthenticatedUser(c);
 if(!user||!text(user.id))return {failure:c.json(err("AUTH_REQUIRED","Oturum gerekli."),401)} as const;
 const candidates=[c.req.query("mainCompanySlug"),c.req.header("X-KYERP-Tenant-Slug"),c.req.query("mainCompanyId")].map(v=>text(v).toLowerCase()).filter(Boolean),tenant=candidates[0];
 if(!tenant||candidates.some(v=>v!==tenant))return {failure:c.json(err("TENANT_REQUIRED","Ana firma seçimi gerekli."),400)} as const;
 if(["PERSONNEL","DENETIM"].includes(text(user.role).toUpperCase().replace(/İ/g,"I"))||!accountingAccess(user,c.req.method,c.req.path)||!accountingTenantReadAllowed(user,tenant))return {failure:c.json(err("CONTACT_AUTHORITY_FORBIDDEN","Muhasebe görüntüleme/onay yetkisi gerekli."),403)} as const;
 if(!await c.env.DB.prepare("SELECT slug FROM main_companies WHERE slug=?").bind(tenant).first())return {failure:c.json(err("TENANT_NOT_FOUND","Ana firma bulunamadı."),404)} as const;
 const schema=await c.env.DB.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name IN ('company_contact_authority_events','pricing_verbal_reviews')").first<{n:number}>();
 if(schema?.n!==2)return {failure:c.json(err("AUTHORITY_SCHEMA_NOT_READY","Yetki şeması hazır değil."),503)} as const;
 return {tenant,actor:text(user.id)} as const;
}
async function body(c:Ctx,tenant:string){
 const raw=await c.req.text();if(raw.length>20000)throw Error("INPUT_INVALID");
 const d=JSON.parse(raw);if(!d||typeof d!=="object"||Array.isArray(d))throw Error("INPUT_INVALID");
 if(Object.prototype.hasOwnProperty.call(d,"mainCompanySlug")){if(text(d.mainCompanySlug).toLowerCase()!==tenant)throw Error("INPUT_INVALID");delete d.mainCompanySlug;}
 return d as Row;
}
async function contact(c:Ctx,tenant:string,companyId:string,personId:string){
 const d=await directory(c,tenant);if(!d)return null;
 const data=managedCompanyContacts(tenant,companyId,d.companies,d.aliases,d.records),person=data?.contacts.find(p=>p.id===personId),original=d.records.find(p=>p.file_name===personId);
 if(!data?.companyActive||!person||!original||typeof original.data!=="string")return null;
 return {data,person,original,records:d.records};
}
async function roleRows(c:Ctx,tenant:string,companyId:string,personId:string){
 const r=await c.env.DB.prepare("SELECT * FROM company_contact_authority_events WHERE main_company_slug=? AND company_id=? AND contact_id=? ORDER BY effective_at DESC,recorded_at DESC,id DESC LIMIT 501").bind(tenant,companyId,personId).all<Row>();
 return r.results.length>500?null:r.results;
}
export function registerCompanyContactAuthorityRoutes(app:Hono<Env>){
 app.get("/api/muhasebe/pricing/cases/:caseId/verbal-reviews",async c=>{
  const a=await access(c);if(a.failure)return a.failure;
  const caseId=c.req.param("caseId")??"",now=new Date().toISOString();
  const job=await c.env.DB.prepare("SELECT * FROM pricing_cases WHERE main_company_slug=? AND id=?").bind(a.tenant,caseId).first<Row>();
  if(!job)return c.json(err("PRICING_CASE_NOT_FOUND","Fiyat işi bulunamadı."),404);
  const model=await c.env.DB.prepare("SELECT company_id,customer_id,deleted_at FROM model_records WHERE main_company_slug=? AND id=?").bind(a.tenant,job.model_id).first<Row>();
  const company=await c.env.DB.prepare("SELECT id FROM companies WHERE main_company_slug=? AND id=? AND deleted_at IS NULL AND is_active=1").bind(a.tenant,job.customer_id).first<Row>();
  const links=model?[model.company_id,model.customer_id].map(text).filter(Boolean):[];
  const canonical=Boolean(company&&model&&!model.deleted_at&&links.length&&links.every(x=>x===job.customer_id));
  const r=await c.env.DB.prepare("SELECT e.*,p.customer_id,d.evidence_id,d.channel,d.outcome,d.our_person_id,d.customer_person_id,d.customer_department_id,d.giver_side,d.giver_person_id,d.authority_status,d.decider_person_id,d.decider_department_id,d.recorded_by,d.recorded_at,d.source_note,v.id review_id,v.authority_event_id,v.reviewer_id,v.reviewed_at FROM pricing_events e JOIN pricing_cases p ON p.main_company_slug=e.main_company_slug AND p.id=e.case_id LEFT JOIN pricing_decision_evidence d ON d.main_company_slug=e.main_company_slug AND d.event_id=e.id LEFT JOIN pricing_verbal_reviews v ON v.main_company_slug=e.main_company_slug AND v.event_id=e.id WHERE e.main_company_slug=? AND e.case_id=? ORDER BY e.occurred_at DESC,e.id DESC LIMIT 201").bind(a.tenant,caseId).all<Row>();
  if(r.results.length>200)return c.json(err("PRICING_REVIEW_LIMIT","Fiyat olayları sınırı aşıldı; eksik teyit gösterilmez."),409);
  const cache=new Map<string,Row[]|null>(),items=[],confirmed=new Set<string>();
  for(const event of r.results.filter(e=>e.kind==="PHONE_DECLARATION")){
    let status="UNREVIEWED";
    if(event.review_id){
      const key=text(event.decider_person_id);
      if(!cache.has(key))cache.set(key,await roleRows(c,a.tenant,text(event.customer_id),key));
      const roles=cache.get(key);
      try{const d=roles?reviewVerbalAuthority(event,roles,now):null;status=d?.status==="CONFIRMED"&&d.evidenceId===event.authority_event_id?"ROLE_REVIEW_CONFIRMED":"ROLE_REVIEW_REQUIRED";}catch{status="ROLE_REVIEW_REQUIRED";}
    }
    if(status==="ROLE_REVIEW_CONFIRMED")confirmed.add(text(event.id));
    items.push({eventId:event.id,reviewId:event.review_id||null,reviewedAt:event.reviewed_at||null,reviewerId:event.reviewer_id||null,status});
  }
  return c.json({ok:true,data:{items,...persistedPriceReferences(job,r.results,confirmed,now,canonical),source:"VERBAL_REVIEW_HISTORY"}});
 });

 const route="/api/muhasebe/company-contacts/:companyId/:contactId/authority";
 app.get(route,async c=>{
  const a=await access(c);if(a.failure)return a.failure;
  const companyId=c.req.param("companyId")??"",personId=c.req.param("contactId")??"";
  if(!await contact(c,a.tenant,companyId,personId))return c.json(err("CONTACT_AUTHORITY_UNRESOLVED","Kesin eşleşmiş kişi bulunamadı."),404);
  const data=await roleRows(c,a.tenant,companyId,personId);if(!data)return c.json(err("CONTACT_AUTHORITY_LIMIT","Yetki geçmişi inceleme gerekli."),409);
  return c.json({ok:true,data});
 });
 app.post(route+"/approve",async c=>{
  const a=await access(c);if(a.failure)return a.failure;
  const companyId=c.req.param("companyId")??"",personId=c.req.param("contactId")??"",now=new Date().toISOString();
  let input:ReturnType<typeof validateAuthorityInput>;
  try{input=validateAuthorityInput(await body(c,a.tenant),now);}catch{return c.json(err("CONTACT_AUTHORITY_INVALID","Rol, tarih ve doğrulama açıklamasını kontrol edin."),422);}
  const previous=await c.env.DB.prepare("SELECT * FROM company_contact_authority_events WHERE main_company_slug=? AND verified_by=? AND request_id=?").bind(a.tenant,a.actor,input.requestId).first<Row>();
  if(previous){
   if(previous.company_id!==companyId||previous.contact_id!==personId||previous.role!==input.role||previous.action!==input.action||previous.effective_at!==input.effectiveAt||previous.source_note!==input.sourceNote)return c.json(err("CONTACT_AUTHORITY_CONFLICT","Aynı kayıt isteği farklı içerik taşıyor."),409);
   return c.json({ok:true,data:previous});
  }
  const p=await contact(c,a.tenant,companyId,personId);if(!p||input.action==="GRANT"&&!p.person.active)return c.json(err("CONTACT_AUTHORITY_UNRESOLVED","Aktif ve kesin eşleşmiş kişi gerekli."),409);
  const original=JSON.parse(String(p.original.data)) as Row,linked={...original,companyId};
  if(p.records.some(r=>r.file_name!==personId&&(()=>{try{return text(JSON.parse(String(r.data)).email).toLowerCase()===p.person.email;}catch{return true;}})()))return c.json(err("CONTACT_AUTHORITY_EMAIL_REVIEW","Paylaşılan/bozuk adres kaydı inceleme gerektirir."),409);
  const id=crypto.randomUUID();
  const bind=c.env.DB.prepare("UPDATE json_store SET data=?,updated_at=? WHERE scope='MUHASEBE_INVOICE_MAIL_CONTACT' AND main_company_slug=? AND file_name=? AND data=? AND updated_at=? AND EXISTS(SELECT 1 FROM companies WHERE main_company_slug=? AND id=? AND is_active=1 AND deleted_at IS NULL) AND NOT EXISTS(SELECT 1 FROM json_store x WHERE x.scope='MUHASEBE_INVOICE_MAIL_CONTACT' AND x.main_company_slug=? AND x.file_name<>? AND (NOT json_valid(x.data) OR LOWER(TRIM(json_extract(CASE WHEN json_valid(x.data) THEN x.data ELSE '{}' END,'$.email')))=?))").bind(JSON.stringify(linked),now,a.tenant,personId,p.original.data,p.person.updatedAt,a.tenant,companyId,a.tenant,personId,p.person.email);
  const insert=c.env.DB.prepare("INSERT INTO company_contact_authority_events(main_company_slug,id,company_id,contact_id,department_code,contact_name,contact_email,role,action,effective_at,recorded_at,verified_by,request_id,source_note) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(main_company_slug,verified_by,request_id) DO NOTHING").bind(a.tenant,id,companyId,personId,p.person.departmentCode,p.person.firstName+" "+p.person.lastName,p.person.email,input.role,input.action,input.effectiveAt,now,a.actor,input.requestId,input.sourceNote);
  try{await c.env.DB.batch([bind,insert]);}catch{return c.json(err("CONTACT_AUTHORITY_CONFLICT","Kişi kimliği veya doğrulama kaydı değişti; yeniden inceleyin."),409);}
  const stored=await c.env.DB.prepare("SELECT * FROM company_contact_authority_events WHERE main_company_slug=? AND verified_by=? AND request_id=?").bind(a.tenant,a.actor,input.requestId).first<Row>();
  if(!stored||stored.company_id!==companyId||stored.contact_id!==personId||stored.role!==input.role||stored.action!==input.action||stored.effective_at!==input.effectiveAt||stored.source_note!==input.sourceNote)return c.json(err("CONTACT_AUTHORITY_CONFLICT","Yetki kaydı doğrulanamadı."),409);
  return c.json({ok:true,data:stored});
 });
 app.post("/api/muhasebe/pricing/cases/:caseId/verbal-declarations/:eventId/approve",async c=>{
  const a=await access(c);if(a.failure)return a.failure;
  const caseId=c.req.param("caseId")??"",eventId=c.req.param("eventId")??"",now=new Date().toISOString();
  let note="";
  try{const b=await body(c,a.tenant);if(Object.keys(b).length!==1||!Object.prototype.hasOwnProperty.call(b,"sourceNote"))throw Error();note=text(b.sourceNote);if(note.length<10||note.length>4000)throw Error();}catch{return c.json(err("PRICING_VERBAL_REVIEW_INVALID","Görüşme doğrulama açıklaması gerekli."),422);}
  const event=await c.env.DB.prepare("SELECT e.*,p.customer_id,d.outcome,d.authority_status,d.decider_person_id,d.decider_department_id,d.recorded_at FROM pricing_events e JOIN pricing_cases p ON p.main_company_slug=e.main_company_slug AND p.id=e.case_id JOIN pricing_decision_evidence d ON d.main_company_slug=e.main_company_slug AND d.event_id=e.id WHERE e.main_company_slug=? AND e.case_id=? AND e.id=?").bind(a.tenant,caseId,eventId).first<Row>();
  if(!event)return c.json(err("PRICING_EVENT_NOT_FOUND","Görüşme kaydı bulunamadı."),404);
  const previous=await c.env.DB.prepare("SELECT * FROM pricing_verbal_reviews WHERE main_company_slug=? AND event_id=?").bind(a.tenant,eventId).first<Row>();
  if(previous){if(previous.reviewer_id!==a.actor||previous.source_note!==note)return c.json(err("PRICING_VERBAL_REVIEW_CONFLICT","Bu görüşme daha önce doğrulandı."),409);return c.json({ok:true,data:previous});}
  const roles=await roleRows(c,a.tenant,text(event.customer_id),text(event.decider_person_id));
  if(!roles)return c.json(err("CONTACT_AUTHORITY_LIMIT","Yetki geçmişi inceleme gerekli."),409);
  let result;
  try{result=reviewVerbalAuthority(event,roles,now);}catch{return c.json(err("PRICING_VERBAL_REVIEW_INVALID","Görüşme doğrulanamıyor."),422);}
  if(result.status!=="CONFIRMED"||!result.evidenceId)return c.json(err("PRICING_VERBAL_AUTHORITY_UNCONFIRMED","Görüşme tarihinde müşteri karar yetkisi doğrulanmadı."),409);
  try{await c.env.DB.prepare("INSERT INTO pricing_verbal_reviews(main_company_slug,event_id,id,authority_event_id,reviewer_id,reviewed_at,source_note) VALUES(?,?,?,?,?,?,?) ON CONFLICT(main_company_slug,event_id) DO NOTHING").bind(a.tenant,eventId,crypto.randomUUID(),result.evidenceId,a.actor,now,note).run();}catch{return c.json(err("PRICING_VERBAL_AUTHORITY_CONFLICT","Yetki kanıtı değişmiş; tekrar inceleyin."),409);}
  const stored=await c.env.DB.prepare("SELECT * FROM pricing_verbal_reviews WHERE main_company_slug=? AND event_id=?").bind(a.tenant,eventId).first<Row>();
  if(!stored||stored.reviewer_id!==a.actor||stored.source_note!==note)return c.json(err("PRICING_VERBAL_REVIEW_CONFLICT","Görüşme doğrulama kaydı çakıştı."),409);
  return c.json({ok:true,data:stored});
 });
}
