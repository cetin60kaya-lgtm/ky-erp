// Shared directory projection and bounded edits of the existing contact rows.
import type {Hono,Context} from "hono";
import {getAuthenticatedUser} from "./auth-cloud";
import {accountingAccess,accountingTenantReadAllowed} from "./accounting-access-policy";
import {projectCompanyContacts} from "./company-contact-directory.ts";
import {managedCompanyContacts,contactPresentationEdit,prepareCompanyContact} from "./company-contact-management.ts";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,unknown>;
const text=(v:unknown)=>typeof v==="string"?v.trim():"";
const error=(code:string,message:string)=>({ok:false,error:{code,message}});
async function authorize(c:Context<Env>){
  c.header("Cache-Control","no-store");
  const user=await getAuthenticatedUser(c);
  if(!user)return {failure:c.json(error("DIRECTORY_AUTH_REQUIRED","Oturum gerekli."),401)} as const;
  const candidates=[c.req.query("mainCompanySlug"),c.req.query("mainCompanyId"),c.req.header("X-KYERP-Tenant-Slug")].map(v=>text(v).toLowerCase()).filter(Boolean);
  const tenant=candidates[0];
  if(!tenant||candidates.some(x=>x!==tenant))return {failure:c.json(error("DIRECTORY_TENANT_REQUIRED","Ana firma seçimi gerekli."),400)} as const;
  if(["PERSONNEL","DENETIM"].includes(text(user.role).toUpperCase().replace(/İ/g,"I"))||!accountingAccess(user,c.req.method,c.req.path)||!accountingTenantReadAllowed(user,tenant))return {failure:c.json(error("DIRECTORY_FORBIDDEN","Firma rehberi için uygun Muhasebe yetkisi gerekli."),403)} as const;
  if(!await c.env.DB.prepare("SELECT slug FROM main_companies WHERE slug=?").bind(tenant).first())return {failure:c.json(error("DIRECTORY_TENANT_NOT_FOUND","Ana firma bulunamadı."),404)} as const;
  return {tenant} as const;
}
export async function directory(c:Context<Env>,tenant:string){
  const [companies,aliases,records]=await c.env.DB.batch<Row>([
    c.env.DB.prepare("SELECT id,main_company_slug,name,is_active,deleted_at FROM companies WHERE main_company_slug=? AND deleted_at IS NULL LIMIT 5001").bind(tenant),
    c.env.DB.prepare("SELECT company_id,main_company_slug,raw_name,is_active,deleted_at FROM company_aliases WHERE main_company_slug=? AND deleted_at IS NULL AND is_active=1 LIMIT 5001").bind(tenant),
    c.env.DB.prepare("SELECT file_name,main_company_slug,scope,data,updated_at FROM json_store WHERE main_company_slug=? AND scope='MUHASEBE_INVOICE_MAIL_CONTACT' LIMIT 1501").bind(tenant)
  ]);
  if(companies.results.length>5000||aliases.results.length>5000||records.results.length>1500)return null;
  return {companies:companies.results,aliases:aliases.results,records:records.results};
}
export function registerCompanyContactDirectoryRoutes(app:Hono<Env>){
  app.get("/api/muhasebe/company-contacts",async c=>{
    const a=await authorize(c);if(a.failure)return a.failure;
    const d=await directory(c,a.tenant);
    if(!d)return c.json(error("DIRECTORY_REVIEW_REQUIRED","Rehber sınırı aşıldı; eksik liste kullanılmayacak."),409);
    return c.json({ok:true,data:projectCompanyContacts(a.tenant,d.companies,d.aliases,d.records)});
  });
  app.get("/api/muhasebe/company-contacts/:companyId",async c=>{
    const a=await authorize(c);if(a.failure)return a.failure;
    const d=await directory(c,a.tenant);
    if(!d)return c.json(error("DIRECTORY_REVIEW_REQUIRED","Rehber sınırı aşıldı."),409);
    const data=managedCompanyContacts(a.tenant,c.req.param("companyId")??"",d.companies,d.aliases,d.records);
    if(!data)return c.json(error("DIRECTORY_COMPANY_NOT_FOUND","Firma bulunamadı."),404);
    return c.json({ok:true,data});
  });
  app.post("/api/muhasebe/company-contacts/:companyId",async c=>{
    const a=await authorize(c);if(a.failure)return a.failure;
    const companyId=c.req.param("companyId")??"";
    let b:Row;
    try{const v=await c.req.json();if(!v||typeof v!=="object"||Array.isArray(v))throw Error();b=v;}catch{return c.json(error("DIRECTORY_CREATE_INVALID","Geçersiz kişi kaydı."),400);}
    if(Object.keys(b).some(k=>!["mainCompanySlug","contact"].includes(k))||(b.mainCompanySlug!==undefined&&text(b.mainCompanySlug).toLowerCase()!==a.tenant))return c.json(error("DIRECTORY_CREATE_INVALID","Firma bağlamı geçersiz."),400);
    const d=await directory(c,a.tenant);if(!d)return c.json(error("DIRECTORY_REVIEW_REQUIRED","Rehber sınırı aşıldı."),409);
    let data:ReturnType<typeof prepareCompanyContact>;
    try{data=prepareCompanyContact(a.tenant,companyId,b.contact,d.companies,d.aliases,d.records);}catch(e){
      const code=e instanceof Error&&/^DIRECTORY_[A-Z_]+$/.test(e.message)?e.message:"DIRECTORY_CREATE_INVALID";
      return c.json(error(code,"Kişi veya firma eşleşmesini kontrol edin; mevcut e-posta yeniden kaydedilmez."),422);
    }
    const id=crypto.randomUUID(),ts=new Date().toISOString();
    const r=await c.env.DB.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) SELECT ?,'MUHASEBE_INVOICE_MAIL_CONTACT',?,?,?,?,? WHERE EXISTS(SELECT 1 FROM companies WHERE id=? AND main_company_slug=? AND name=? AND is_active=1 AND deleted_at IS NULL) AND NOT EXISTS(SELECT 1 FROM json_store WHERE scope='MUHASEBE_INVOICE_MAIL_CONTACT' AND main_company_slug=? AND (NOT json_valid(data) OR LOWER(TRIM(json_extract(CASE WHEN json_valid(data) THEN data ELSE '{}' END,'$.email')))=?))").bind(crypto.randomUUID(),a.tenant,id,JSON.stringify(data),ts,ts,companyId,a.tenant,data.customerName,a.tenant,data.email).run();
    if(Number(r.meta.changes)!==1)return c.json(error("DIRECTORY_CREATE_CONFLICT","Firma veya rehber değişmiş; listeyi yenileyin."),409);
    return c.json({ok:true,data:{id,companyId}},201);
  });
  app.patch("/api/muhasebe/company-contacts/:companyId/:contactId",async c=>{
    const a=await authorize(c);if(a.failure)return a.failure;
    const companyId=c.req.param("companyId")??"",contactId=c.req.param("contactId")??"";
    let b:Row;
    try{const v=await c.req.json();if(!v||typeof v!=="object"||Array.isArray(v))throw Error();b=v;}catch{return c.json(error("DIRECTORY_EDIT_INVALID","Geçersiz kayıt."),400);}
    if(Object.keys(b).some(k=>!["mainCompanySlug","expectedUpdatedAt","patch"].includes(k))||(b.mainCompanySlug!==undefined&&text(b.mainCompanySlug).toLowerCase()!==a.tenant)||!text(b.expectedUpdatedAt))return c.json(error("DIRECTORY_EDIT_INVALID","Firma ve kayıt sürümü gerekli."),400);
    const d=await directory(c,a.tenant);
    if(!d)return c.json(error("DIRECTORY_REVIEW_REQUIRED","Rehber sınırı aşıldı."),409);
    const data=managedCompanyContacts(a.tenant,companyId,d.companies,d.aliases,d.records);
    const contact=data?.contacts.find(p=>p.id===contactId);
    if(!data?.companyActive||!contact)return c.json(error("DIRECTORY_EDIT_UNRESOLVED","Aktif firma ve kesin eşleşmiş kişi gerekli."),409);
    if(contact.updatedAt!==b.expectedUpdatedAt)return c.json(error("DIRECTORY_EDIT_STALE","Kişi değişmiş; listeyi yenileyin."),409);
    const original=d.records.find(p=>p.file_name===contactId);
    if(!original||typeof original.data!=="string")return c.json(error("DIRECTORY_EDIT_UNRESOLVED","Kaynak kayıt doğrulanamadı."),409);
    let edited:Row;
    try{edited=contactPresentationEdit(JSON.parse(original.data),b.patch);}catch{return c.json(error("DIRECTORY_EDIT_INVALID","Kişi alanlarını kontrol edin; firma, e-posta ve departman bu işlemle değiştirilemez."),422);}
    // Compare-and-swap the original row; do not overwrite an edit from invoice mail or another session.
    const ts=new Date(Math.max(Date.now(),(Date.parse(contact.updatedAt)||0)+1)).toISOString();
    const r=await c.env.DB.prepare("UPDATE json_store SET data=?,updated_at=? WHERE scope='MUHASEBE_INVOICE_MAIL_CONTACT' AND main_company_slug=? AND file_name=? AND updated_at=? AND data=? AND EXISTS(SELECT 1 FROM companies WHERE main_company_slug=? AND id=? AND name=? AND is_active=1 AND deleted_at IS NULL)").bind(JSON.stringify(edited),ts,a.tenant,contactId,contact.updatedAt,original.data,a.tenant,companyId,data.companyName).run();
    if(Number(r.meta.changes)!==1)return c.json(error("DIRECTORY_EDIT_STALE","Kaynak değişmiş; listeyi yenileyin."),409);
    return c.json({ok:true,data:{id:contactId,updatedAt:ts}});
  });
}
