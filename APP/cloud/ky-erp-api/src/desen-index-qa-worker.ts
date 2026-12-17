// Entry used ONLY by wrangler.production-local.jsonc; normal Worker main is untouched.
import {Hono} from "hono";
import {cors} from "hono/cors";
import shell from "./main";
import {getAuthenticatedUser} from "./auth-cloud";
import {accountingTenantCandidates,accountingTenantReadAllowed} from "./accounting-access-policy";
import {QA_PATH,qaOrigin,qaScope} from "./desen-index-qa-guard.mjs";
import {readIndexBackup,restoreDesenIndexD1} from "./desen-index-d1-qa.mjs";
type Env={Bindings:Cloudflare.Env&{DESEN_INDEX_QA_ENABLED?:string;DESEN_INDEX_QA_TENANT?:string;DESEN_INDEX_QA_FIRM_ID?:string};Variables:{requestId:string}};
const qa=new Hono<Env>();
qa.use("*",cors({origin:origin=>qaOrigin(origin)?origin:undefined,allowMethods:["GET","POST","OPTIONS"],allowHeaders:["Authorization","Content-Type","X-KYERP-Tenant-Slug"],maxAge:0}));
qa.use("*",async(c,next)=>{
 c.header("Cache-Control","private, no-store");
 if(c.env.DESEN_INDEX_QA_ENABLED!=="1"||!qaOrigin(c.req.header("Origin")||""))return c.json({ok:false,error:{code:"QA_DISABLED"}},404);
 const user=await getAuthenticatedUser(c);
 const candidates=accountingTenantCandidates(c.req.query("mainCompanySlug")||"",c.req.header("X-KYERP-Tenant-Slug")||"",{});
 if(!user||candidates.length!==1||!accountingTenantReadAllowed(user,candidates[0])||!qaScope(c.env,c.req.url,c.req.header("Origin")||"",candidates[0],user))return c.json({ok:false,error:{code:"QA_FORBIDDEN"}},403);
 const firm=await c.env.DB.prepare("SELECT id FROM main_companies WHERE slug=? AND COALESCE(is_active,1)=1").bind(candidates[0]).first<{id:string}>();
 if(firm?.id!==c.env.DESEN_INDEX_QA_FIRM_ID)return c.json({ok:false,error:{code:"QA_FIRM_MISMATCH"}},409);
 await next();
});
qa.get(QA_PATH,c=>c.json({ok:true,data:{mode:"ISOLATED_TEST",tenant:c.env.DESEN_INDEX_QA_TENANT}}));
qa.post(QA_PATH,async c=>{
 try{
  if(!/^application\/json(?:;|$)/i.test(c.req.header("Content-Type")||""))return c.json({ok:false,error:{code:"QA_JSON_REQUIRED"}},415);
  const backup=await readIndexBackup(c.req.raw);
  if(backup?.context?.firm?.id!==c.env.DESEN_INDEX_QA_FIRM_ID)throw Error("QA_FIRM_MISMATCH");
  return c.json({ok:true,data:await restoreDesenIndexD1(c.env.DB,backup,c.env.DESEN_INDEX_QA_TENANT!)});
 }catch(e){const value=e instanceof Error?e.message:"";const code=/^[A-Z][A-Z0-9_]*(?::[a-z_]+)?$/.test(value)?value:"QA_RESTORE_REJECTED";return c.json({ok:false,error:{code,message:"TEST içe aktarımı doğrulanamadı. Otomatik tekrar yok."}},409);}
});
export default {fetch(request:Request,env:Env["Bindings"],ctx:ExecutionContext){
 const path=new URL(request.url).pathname;
 return path===QA_PATH?qa.fetch(request,env,ctx):shell.fetch(request,env,ctx);
}};
