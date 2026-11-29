import type {Context,Next} from "hono";
import {getAuthenticatedUser} from "./auth-cloud";
import {accountingTenantReadAllowed} from "./accounting-access-policy";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,any>;
export function exactOperationTenant(values:unknown[]):string{
 const candidates=[...new Set(values.map(v=>String(v??"").trim().toLowerCase()).filter(Boolean))];
 return candidates.length===1&&/^[a-z0-9_-]{1,100}$/.test(candidates[0]!)?candidates[0]!:"";
}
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
export function boyahaneAccess(user:Row,method:string,path:string){
 if(["SUPER_ADMIN","ADMIN"].includes(String(user.role||"").toUpperCase()))return true;
 const p=(Array.isArray(user.permissions)?user.permissions:[]).find((r:Row)=>String(r.moduleKey||r.module_key).toUpperCase()==="BOYAHANE");
 const yes=(k:string)=>[true,1,"1"].includes(p?.["can"+k]??p?.["can_"+k.toLowerCase()]);
 if(!yes("View"))return false;
 if(["GET","HEAD","OPTIONS"].includes(method))return true;
 if(method==="DELETE")return yes("Delete");
 if(["PATCH","PUT"].includes(method))return yes("Update");
 if(/\/(complete|approve|close)$/.test(path))return yes("Approve")||yes("Update");
 if(/\/(start|action)$/.test(path))return yes("Update");
 return yes("Create");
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
