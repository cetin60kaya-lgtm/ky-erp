import type {Context,Next} from "hono";
import {getAuthenticatedUser} from "./auth-cloud";
import {accountingTenantReadAllowed} from "./accounting-access-policy";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,any>;
import {exactOperationTenant,boyahaneAccess} from "./operation-tenant-policy";
export async function operationTenant(c:Context<Env>){
 const values:unknown[]=[...(c.req.queries("mainCompanySlug")||[]),...(c.req.queries("main_company_slug")||[]),...(c.req.queries("mainCompanyId")||[]),c.req.header("X-KYERP-Tenant-Slug")];
 if(!["GET","HEAD","OPTIONS"].includes(c.req.method.toUpperCase())){
  const ct=String(c.req.header("Content-Type")||"").toLowerCase();
  try{
   if(ct.includes("json")||ct.includes("text/plain")){
    const b=await c.req.raw.clone().json() as Row;
    if(b&&typeof b==="object")values.push(b.mainCompanySlug,b.main_company_slug,b.mainCompanyId);
   }else if(ct.includes("multipart/form-data")||ct.includes("application/x-www-form-urlencoded")){
    const form=await c.req.raw.clone().formData();
    for(const k of ["mainCompanySlug","main_company_slug","mainCompanyId"])values.push(...form.getAll(k));
   }
  }catch{return "";}
 }
 return exactOperationTenant(values);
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
