import type {Context,Hono} from "hono";
import {getAuthenticatedUser} from "./auth-cloud";
import {accountingTenantCandidates,accountingTenantReadAllowed} from "./accounting-access-policy";
import {model360PublicIdentity} from "./model-360-identity-core.ts";
import {JOB_SCOPE,SOURCE_SQL,sourceOptions,printJobFields,printJobId,selectJobEvidence,prepareJobRevision,revisionStatus,revisionInsertArgs,INSERT_REVISION_SQL,parse,jobTypesByModel,type Row} from "./desen-print-jobs-core.ts";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
const t=(v:unknown)=>String(v??"").trim();
const grant=(v:unknown)=>v===true||v===1||v==="1";
const failure=(code:string,status=409)=>Object.assign(Error(code),{code,status});
async function gate(c:Context<Env>,write=false){
 const user=await getAuthenticatedUser(c) as Row|null;
 const tenant=accountingTenantCandidates(t(c.req.query("mainCompanySlug")),t(c.req.header("X-KYERP-Tenant-Slug")),{});
 const permission=(Array.isArray(user?.permissions)?user.permissions:[]).find((p:Row)=>t(p.moduleKey||p.module_key).toUpperCase()==="DESEN");
 const owner=["SUPER_ADMIN","ADMIN","COMPANY_ADMIN","OWNER","COMPANY_OWNER"].includes(t(user?.role).toUpperCase());
 if(!user||tenant.length!==1||!accountingTenantReadAllowed(user,tenant[0])||(!owner&&!(write?(grant(permission?.canUpdate)||grant(permission?.can_update)):(grant(permission?.canView)||grant(permission?.can_view)))))throw failure("DESEN_JOB_FORBIDDEN",403);
 const slug=tenant[0],modelId=t(c.req.param("id")),actor=t(user.id||user.userId||user.user_id);
 if(!/^[A-Za-z0-9_-]{8,80}$/.test(modelId)||write&&!actor)throw failure("DESEN_JOB_IDENTITY_INVALID",400);
 const model=await c.env.DB.prepare("SELECT * FROM model_records WHERE main_company_slug=? AND id=? AND deleted_at IS NULL LIMIT 1").bind(slug,modelId).first<Row>();
 if(!model)throw failure("MODEL_NOT_FOUND",404);
 const companyId=t(model.company_id||model.customer_id);
 if(write&&(!companyId||(model.company_id&&model.customer_id&&model.company_id!==model.customer_id)||["ARCHIVE","ARCHIVED","CANCELLED","IPTAL"].includes(t(model.status).toUpperCase())))throw failure("MODEL_CUSTOMER_REVIEW_REQUIRED");
 return {slug,modelId,actor,companyId,model};
}
async function optionsFor(c:Context<Env>,slug:string,modelId:string){
 const rows=(await c.env.DB.prepare(SOURCE_SQL+" LIMIT 1001").bind(slug,modelId).all<Row>()).results||[];
 if(rows.length>1000)throw failure("JOB_SOURCE_LIMIT");
 return sourceOptions(rows);
}
function publicProof(p:Row){
 return {relationId:p.relationId,assetId:p.assetId,fileName:p.fileName,role:p.role,extension:p.extension,mime:p.mime,sha256:p.sha256,isDtf:p.isDtf,modifiedAt:p.modifiedAt,previewUrl:"/api/file-hub/files/"+encodeURIComponent(p.assetId)+"/preview"};
}
function publicRevision(r:Row,options:Row[]){
 const evidence=(r.evidence||[]).map((e:Row)=>({...publicProof(e),kind:e.kind,current:options.some(p=>p.relationId===e.relationId&&p.assetId===e.assetId&&p.sha256===e.sha256&&p.modifiedAt===e.modifiedAt&&p.locationId===e.locationId&&p.connectionId===e.connectionId&&p.providerFileId===e.providerFileId&&p.role===e.role)}));
 return {...r,evidence,status:revisionStatus(r,options)};
}
async function revisionsFor(c:Context<Env>,slug:string,modelId:string){
 const rows=(await c.env.DB.prepare("SELECT data FROM json_store WHERE scope=? AND main_company_slug=? AND json_valid(data) AND json_extract(data,'$.modelId')=? ORDER BY created_at DESC,id DESC LIMIT 1001").bind(JOB_SCOPE,slug,modelId).all<Row>()).results||[];
 if(rows.length>1000)throw failure("JOB_HISTORY_LIMIT");
 return rows.map(r=>parse(r.data));
}
export async function readPrintJobTypes(c:Context<Env>,slug:string){
 const rows=(await c.env.DB.prepare("WITH latest AS (SELECT data,ROW_NUMBER() OVER(PARTITION BY json_extract(data,'$.jobId') ORDER BY CAST(json_extract(data,'$.revision') AS INTEGER) DESC) rn FROM json_store WHERE scope=? AND main_company_slug=? AND json_valid(data)) SELECT DISTINCT json_extract(data,'$.modelId') model_id,json_extract(data,'$.fields.type') type FROM latest WHERE rn=1 AND COALESCE(json_extract(data,'$.withdrawn'),0)=0").bind(JOB_SCOPE,slug).all<Row>()).results||[];
 return jobTypesByModel(rows);
}
export function registerDesenPrintJobRoutes(app:Hono<Env>){
 const base="/api/desen/workflow/models/:id/print-jobs";
 app.get(base,async c=>{
  try{
   const g=await gate(c);
   const [options,revisions]=await Promise.all([optionsFor(c,g.slug,g.modelId),revisionsFor(c,g.slug,g.modelId)]);
   c.header("Cache-Control","private, no-store");
   return c.json({ok:true,data:{identity:model360PublicIdentity(g.model),options:options.map(publicProof),revisions:revisions.map(r=>publicRevision(r,options))}});
  }catch(e:any){return c.json({ok:false,error:{code:e?.code||"JOB_READ_FAILED",message:"İş kayıtları doğrulanamadı."}},e?.status===403?403:e?.status===404?404:409);}
 });
 app.post(base,async c=>{
  try{
   const g=await gate(c,true);
   const body=await c.req.json<Row>();
   if(t(body.mainCompanySlug)&&t(body.mainCompanySlug)!==g.slug)throw failure("DESEN_JOB_TENANT_CONFLICT",403);
   const fields=printJobFields(body),jobId=await printJobId(g.slug,g.modelId,fields);
   const expected=body.expectedRevision;
   if(!Number.isInteger(expected)||expected<0||expected>=1000)throw failure("JOB_REVISION_INVALID",400);
   const prior=expected>0?await c.env.DB.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(jobId+":"+expected,JOB_SCOPE,g.slug).first<Row>():null;
   if(expected>0&&(!prior||parse(prior.data).companyId!==g.companyId))throw failure("JOB_REVISION_OR_CUSTOMER_CHANGED");
   const withdraw=body.action==="WITHDRAW";
   if(withdraw&&(!prior||parse(prior.data).withdrawn===true||body.confirmed!==true||!t(body.reason)||t(body.reason).length>500))throw failure("JOB_WITHDRAW_REASON_REQUIRED");
   const options=withdraw?[]:await optionsFor(c,g.slug,g.modelId);
   const evidence=withdraw?[]:selectJobEvidence(fields.type,body.evidence,options);
   const at=new Date().toISOString();
   const revision={...(withdraw?{fields,evidence,pantone:{status:"PENDING",codes:[]},checks:{},printRecord:null,actor:g.actor,at,withdrawn:true,reason:t(body.reason)}:prepareJobRevision(fields,evidence,body,g.actor,at)),modelId:g.modelId,companyId:g.companyId,jobId,revision:expected+1};
   const result=await c.env.DB.prepare(INSERT_REVISION_SQL).bind(...revisionInsertArgs(g.slug,g.modelId,g.companyId,revision,expected)).run();
   if(Number(result.meta?.changes||0)!==1)throw failure("JOB_REVISION_OR_SOURCE_CHANGED");
   const read=await c.env.DB.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(jobId+":"+revision.revision,JOB_SCOPE,g.slug).first<Row>();
   if(!read||read.data!==JSON.stringify(revision))throw failure("JOB_READBACK_UNVERIFIED");
   c.header("Cache-Control","private, no-store");
   return c.json({ok:true,data:{identity:model360PublicIdentity(g.model),revision:publicRevision(revision,await optionsFor(c,g.slug,g.modelId))}});
  }catch(e:any){return c.json({ok:false,error:{code:e?.code||t(e?.message).slice(0,80)||"JOB_WRITE_FAILED",message:"İş kaydedilemedi. Model, kaynak ve revizyonu yeniden kontrol edin."}},e?.status===403?403:e?.status===404?404:e?.status===400?400:409);}
 });
}
