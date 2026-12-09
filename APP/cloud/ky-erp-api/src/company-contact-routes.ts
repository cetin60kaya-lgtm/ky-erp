// Existing accounting permissions apply even when called from a mail composer.
// This is a read-only projection, not a provider contacts sync or an authority grant.
import type {Hono} from "hono";
import {getAuthenticatedUser} from "./auth-cloud";
import {accountingAccess,accountingTenantReadAllowed} from "./accounting-access-policy";
import {projectCompanyContacts} from "./company-contact-directory.ts";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,unknown>;
const text=(v:unknown)=>typeof v==="string"?v.trim():"";
const error=(code:string,message:string)=>({ok:false,error:{code,message}});
export function registerCompanyContactDirectoryRoutes(app:Hono<Env>){
  app.get("/api/muhasebe/company-contacts",async c=>{
    c.header("Cache-Control","no-store");
    const user=await getAuthenticatedUser(c);
    if(!user)return c.json(error("DIRECTORY_AUTH_REQUIRED","Oturum gerekli."),401);
    const candidates=[c.req.query("mainCompanySlug"),c.req.query("mainCompanyId"),c.req.header("X-KYERP-Tenant-Slug")].map(v=>text(v).toLowerCase()).filter(Boolean);
    const tenant=candidates[0];
    if(!tenant||candidates.some(x=>x!==tenant))return c.json(error("DIRECTORY_TENANT_REQUIRED","Ana firma seçimi gerekli."),400);
    if(["PERSONNEL","DENETIM"].includes(text(user.role).toUpperCase().replace(/İ/g,"I"))||!accountingAccess(user,"GET",c.req.path)||!accountingTenantReadAllowed(user,tenant))return c.json(error("DIRECTORY_FORBIDDEN","Firma rehberi için Muhasebe görme yetkisi gerekli."),403);
    if(!await c.env.DB.prepare("SELECT slug FROM main_companies WHERE slug=?").bind(tenant).first())return c.json(error("DIRECTORY_TENANT_NOT_FOUND","Ana firma bulunamadı."),404);
    // Read all three related sets in one consistent D1 batch; never silently truncate.
    const [companies,aliases,records]=await c.env.DB.batch<Row>([
      c.env.DB.prepare("SELECT id,main_company_slug,name,is_active,deleted_at FROM companies WHERE main_company_slug=? AND deleted_at IS NULL LIMIT 5001").bind(tenant),
      c.env.DB.prepare("SELECT company_id,main_company_slug,raw_name,is_active,deleted_at FROM company_aliases WHERE main_company_slug=? AND deleted_at IS NULL AND is_active=1 LIMIT 5001").bind(tenant),
      c.env.DB.prepare("SELECT file_name,main_company_slug,scope,data FROM json_store WHERE main_company_slug=? AND scope='MUHASEBE_INVOICE_MAIL_CONTACT' LIMIT 1501").bind(tenant)
    ]);
    if(companies.results.length>5000||aliases.results.length>5000||records.results.length>1500)return c.json(error("DIRECTORY_REVIEW_REQUIRED","Rehber sınırı aşıldı; eksik liste kullanılmayacak."),409);
    return c.json({ok:true,data:projectCompanyContacts(tenant,companies.results,aliases.results,records.results)});
  });
}
