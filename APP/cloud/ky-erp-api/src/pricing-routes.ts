// R02: draft-only API. Registered behind the existing accounting tenant guard.
// Schema must be deployed separately; do not auto-create tables from a request.
import type {Context,Hono} from "hono";
import {getAuthenticatedUser} from "./auth-cloud";
import {accountingAccess,accountingTenantReadAllowed} from "./accounting-access-policy";
import {pricingStore,PricingStoreError} from "./pricing-store.ts";
import type {PriceScope} from "./pricing-domain.ts";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Ctx=Context<Env>;
const base="/api/muhasebe/pricing";
const text=(x:unknown)=>typeof x==="string"?x.trim():"";
const object=(x:unknown):x is Record<string,unknown>=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const error=(code:string)=>({ok:false,error:{code,message:"Fiyatlandırma işlemi tamamlanamadı."}});
async function access(c:Ctx){
  const actor=await getAuthenticatedUser(c);
  if(!actor||!text(actor.id))return {response:c.json(error("AUTH_REQUIRED"),401)} as const;
  const candidates=[c.req.header("X-KYERP-Tenant-Slug"),c.req.query("mainCompanySlug"),c.req.query("mainCompanyId")].map(v=>text(v).toLowerCase()).filter(Boolean);
  const tenant=candidates[0];
  if(!tenant||candidates.some(v=>v!==tenant))return {response:c.json(error("PRICING_TENANT_REQUIRED"),400)} as const;
  const role=text(actor.role).toUpperCase().replace(/İ/g,"I");
  if(["DENETIM","PERSONNEL"].includes(role)||!accountingAccess(actor,c.req.method,c.req.path)||!accountingTenantReadAllowed(actor,tenant))return {response:c.json(error("PRICING_FORBIDDEN"),403)} as const;
  const schema=await c.env.DB.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name IN ('pricing_cases','pricing_events','pricing_decision_evidence')").first<{n:number}>();
  if(schema?.n!==3)return {response:c.json(error("PRICING_SCHEMA_NOT_READY"),503)} as const;
  return {tenant,store:pricingStore(c.env.DB,tenant,text(actor.id))} as const;
}
async function input(c:Ctx){
  if(!text(c.req.header("Content-Type")).toLowerCase().includes("application/json"))throw new PricingStoreError("PRICING_JSON_REQUIRED");
  const raw=await c.req.text();
  if(raw.length>32768)throw new PricingStoreError("PRICING_BODY_TOO_LARGE");
  let body:unknown;
  try{body=JSON.parse(raw);}catch{throw new PricingStoreError("PRICING_JSON_INVALID");}
  if(!object(body))throw new PricingStoreError("PRICING_JSON_INVALID");
  return body;
}
function exactKeys(o:Record<string,unknown>,allowed:readonly string[]){
  if(Object.keys(o).some(k=>!allowed.includes(k)))throw new PricingStoreError("PRICING_FIELD_NOT_ALLOWED");
}
function handled(c:Ctx,e:unknown){
  if(!(e instanceof PricingStoreError))throw e;
  if(e.code.endsWith("_NOT_FOUND"))return c.json(error(e.code),404);
  if(e.code.endsWith("_CONFLICT"))return c.json(error(e.code),409);
  return c.json(error(e.code),400);
}
export function registerPricingRoutes(app:Hono<Env>){
  app.post(base+"/cases",async c=>{
    const a=await access(c);if(a.response)return a.response;
    try{
      const b=await input(c);
      exactKeys(b,["customerId","modelId","variantKey","workKey","operationKey","previousCaseId"]);
      if(b.previousCaseId!=null&&typeof b.previousCaseId!=="string")throw new PricingStoreError("PRICING_CASE_INVALID");
      const data=await a.store.createCase({customerId:text(b.customerId),modelId:text(b.modelId),variantKey:text(b.variantKey),workKey:text(b.workKey),operationKey:text(b.operationKey),previousCaseId:b.previousCaseId==null?null:text(b.previousCaseId)});
      return c.json({ok:true,data});
    }catch(e){return handled(c,e);}
  });
  app.post(base+"/cases/:id/drafts",async c=>{
    const a=await access(c);if(a.response)return a.response;
    try{
      const b=await input(c);
      exactKeys(b,["requestId","scope","round","amount"]);
      if(!object(b.scope)||typeof b.round!=="number"||typeof b.amount!=="string"||!/^[1-9]\d{0,23}$/.test(b.amount))throw new PricingStoreError("PRICING_DRAFT_INVALID");
      exactKeys(b.scope,["tenant","customer","model","variant","technique","specification","season","productionYear","unit","currency","tax","minQty","maxQty"]);
      if(!["tenant","customer","model","variant","technique","specification","season","unit","currency","tax"].every(k=>typeof (b.scope as Record<string,unknown>)[k]==="string")||!["productionYear","minQty","maxQty"].every(k=>typeof (b.scope as Record<string,unknown>)[k]==="number"))throw new PricingStoreError("PRICING_SCOPE_INVALID");
      if(b.scope.tenant!==a.tenant)throw new PricingStoreError("PRICING_SCOPE_MISMATCH");
      const data=await a.store.appendDraft(c.req.param("id")??"",{requestId:text(b.requestId),scope:b.scope as unknown as PriceScope,round:b.round,amount:b.amount});
      return c.json({ok:true,data});
    }catch(e){return handled(c,e);}
  });
  app.get(base+"/cases/:id/history",async c=>{
    const a=await access(c);if(a.response)return a.response;
    try{
      const limit=c.req.query("limit");
      if(limit!==undefined&&!/^\d{1,3}$/.test(limit))throw new PricingStoreError("PRICING_HISTORY_QUERY_INVALID");
      const data=await a.store.history(c.req.param("id")??"",limit===undefined?100:Number(limit));
      return c.json({ok:true,data:data.filter(row=>row.source_kind==="USER"&&row.kind==="DRAFT")});
    }catch(e){return handled(c,e);}
  });
}
