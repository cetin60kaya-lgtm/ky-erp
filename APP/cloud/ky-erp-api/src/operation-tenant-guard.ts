import type {Context,Next} from "hono";
import {getAuthenticatedUser} from "./auth-cloud";
import {accountingTenantReadAllowed} from "./accounting-access-policy";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,any>;
import {exactOperationTenant,boyahaneAccess} from "./operation-tenant-policy";
export async function operationTenant(c:Context<Env>){
 // All route implementations consume the canonical query slug; never permit
 // a header-only selection to reach a legacy default-firm resolver.
 const query=String(c.req.query("mainCompanySlug")||"").trim();
 if(!query||query!==query.toLowerCase())return "";
 const values:unknown[]=[...(c.req.queries("mainCompanySlug")||[]),...(c.req.queries("main_company_slug")||[]),c.req.header("X-KYERP-Tenant-Slug")];
 const ids:unknown[]=[...(c.req.queries("mainCompanyId")||[])];
 if(!["GET","HEAD","OPTIONS"].includes(c.req.method.toUpperCase())){
  const ct=String(c.req.header("Content-Type")||"").toLowerCase();
  try{
   if(ct.includes("json")||ct.includes("text/plain")){
    const b=await c.req.raw.clone().json() as Row;
    if(b&&typeof b==="object"){values.push(b.mainCompanySlug,b.main_company_slug);ids.push(b.mainCompanyId);}
   }else if(ct.includes("multipart/form-data")||ct.includes("application/x-www-form-urlencoded")){
    const form=await c.req.raw.clone().formData();
    for(const k of ["mainCompanySlug","main_company_slug"])values.push(...form.getAll(k));
    ids.push(...form.getAll("mainCompanyId"));
   }
  }catch{return "";}
 }
 if(exactOperationTenant(values)!==query||values.some(v=>String(v??"").trim()&&String(v).trim()!==query))return "";
 // A company ID is not necessarily its slug. Resolve against the existing
 // company record rather than treating a legitimate pair as contradictory.
 const firm=await c.env.DB.prepare("SELECT id FROM main_companies WHERE slug=? LIMIT 1").bind(query).first<Row>();
 if(!firm||ids.some(v=>String(v??"").trim()&&![query,String(firm.id)].includes(String(v).trim())))return "";
 return query;
}
export async function enforceBoyahaneTenant(c:Context<Env>,next:Next){
 if(c.req.method==="OPTIONS")return next();
 const user=await getAuthenticatedUser(c);
 if(!user)return c.json({ok:false,error:{code:"UNAUTHORIZED",message:"Boyahane için geçerli oturum zorunludur."}},401);
 const slug=await operationTenant(c);
 if(!slug)return c.json({ok:false,error:{code:"MAIN_COMPANY_REQUIRED",message:"Boyahane için tek ve geçerli ana firma seçin."}},400);
 if(!accountingTenantReadAllowed(user,slug)||!boyahaneAccess(user,c.req.method,c.req.path))
  return c.json({ok:false,error:{code:"BOYAHANE_FORBIDDEN",message:"Bu firma veya Boyahane işlemi için yetkiniz yok."}},403);
 return next();
}
