// Draft and unconfirmed verbal declaration API. Existing accounting tenant guard.
// Schema must be deployed separately; do not auto-create tables from a request.
import type {Context,Hono} from "hono";
import {getAuthenticatedUser} from "./auth-cloud";
import {accountingAccess,accountingTenantReadAllowed} from "./accounting-access-policy";
import {pricingStore,PricingStoreError} from "./pricing-store.ts";
import type {PriceScope} from "./pricing-domain.ts";
import {appendVerbalDecision,type VerbalInput} from "./pricing-verbal-store.ts";
import {resolveVerbalParties,type PartySelection} from "./pricing-verbal-parties.ts";
import {directory} from "./company-contact-routes";
import {projectCompanyContacts} from "./company-contact-directory.ts";
import {draftCustomerQuote} from "./pricing-quote-preview.ts";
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
  if(!await c.env.DB.prepare("SELECT slug FROM main_companies WHERE slug=? LIMIT 1").bind(tenant).first())return {response:c.json(error("PRICING_TENANT_NOT_FOUND"),404)} as const;
  c.header("Cache-Control","private, no-store");
  const schema=await c.env.DB.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name IN ('pricing_cases','pricing_events','pricing_decision_evidence')").first<{n:number}>();
  if(schema?.n!==3)return {response:c.json(error("PRICING_SCHEMA_NOT_READY"),503)} as const;
  return {tenant,actorId:text(actor.id),store:pricingStore(c.env.DB,tenant,text(actor.id))} as const;
}
async function input(c:Ctx,tenant:string){
  if(!text(c.req.header("Content-Type")).toLowerCase().includes("application/json"))throw new PricingStoreError("PRICING_JSON_REQUIRED");
  const raw=await c.req.text();
  if(raw.length>32768)throw new PricingStoreError("PRICING_BODY_TOO_LARGE");
  let body:unknown;
  try{body=JSON.parse(raw);}catch{throw new PricingStoreError("PRICING_JSON_INVALID");}
  if(!object(body))throw new PricingStoreError("PRICING_JSON_INVALID");
  if(Object.prototype.hasOwnProperty.call(body,"mainCompanySlug")){
    if(text(body.mainCompanySlug).toLowerCase()!==tenant)throw new PricingStoreError("PRICING_TENANT_MISMATCH");
    delete body.mainCompanySlug;
  }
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
async function verbalDirectory(c:Ctx,tenant:string,caseId:string){
  const job=await c.env.DB.prepare("SELECT customer_id FROM pricing_cases WHERE main_company_slug=? AND id=?").bind(tenant,caseId).first<{customer_id:string}>();
  if(!job)throw new PricingStoreError("PRICING_CASE_NOT_FOUND");
  const data=await directory(c,tenant);
  if(!data)throw new PricingStoreError("PRICING_DIRECTORY_LIMIT");
  const external=projectCompanyContacts(tenant,data.companies,data.aliases,data.records).contacts.filter(p=>p.companyId===job.customer_id);
  const internal=await c.env.DB.prepare("SELECT u.id,u.full_name name FROM auth_users u JOIN auth_user_security s ON s.user_id=u.id WHERE s.main_company_slug=? AND u.is_active=1 AND TRIM(COALESCE(u.full_name,''))<>'' ORDER BY u.full_name,u.id LIMIT 1001").bind(tenant).all<{id:string;name:string}>();
  if(internal.results.length>1000)throw new PricingStoreError("PRICING_DIRECTORY_LIMIT");
  return {customerId:job.customer_id,internal:internal.results,external:external.map(p=>({id:p.id,companyId:p.companyId,departmentCode:p.departmentCode,firstName:p.firstName,lastName:p.lastName}))};
}
export function registerPricingRoutes(app:Hono<Env>){
  app.get(base+"/cases/:id/verbal-parties",async c=>{
    const a=await access(c);if(a.response)return a.response;
    try{return c.json({ok:true,data:await verbalDirectory(c,a.tenant,c.req.param("id")??"")});}catch(e){return handled(c,e);}
  });
  app.post(base+"/cases/:id/verbal-declarations",async c=>{
    const a=await access(c);if(a.response)return a.response;
    try{
      const b=await input(c,a.tenant);
      exactKeys(b,["requestId","scope","round","amount","occurredAt","channel","outcome","ourPersonId","customerPersonId","giverSide","giverPersonId","deciderPersonId","sourceNote"]);
      if(!object(b.scope)||typeof b.round!=="number"||typeof b.amount!=="string"||!/^[1-9]\d{0,23}$/.test(b.amount)||!["PHONE","FACE_TO_FACE"].includes(text(b.channel))||!["PRICE_GIVEN","PRICE_APPROVED","PRICE_REJECTED","ASSIGNED","DISCUSSION"].includes(text(b.outcome)))throw new PricingStoreError("PRICING_VERBAL_INVALID");
      exactKeys(b.scope,["tenant","customer","model","variant","technique","specification","season","productionYear","unit","currency","tax","minQty","maxQty"]);
      if(!["tenant","customer","model","variant","technique","specification","season","unit","currency","tax"].every(k=>typeof (b.scope as Record<string,unknown>)[k]==="string")||!["productionYear","minQty","maxQty"].every(k=>typeof (b.scope as Record<string,unknown>)[k]==="number")||b.scope.tenant!==a.tenant)throw new PricingStoreError("PRICING_SCOPE_INVALID");
      const occurredAt=text(b.occurredAt),timestamp=Date.parse(occurredAt);
      if(!Number.isFinite(timestamp)||new Date(timestamp).toISOString()!==occurredAt||timestamp>Date.now())throw new PricingStoreError("PRICING_VERBAL_DATE_INVALID");
      const caseId=c.req.param("id")??"",d=await verbalDirectory(c,a.tenant,caseId);
      let parties;
      try{parties=resolveVerbalParties(a.tenant,d.customerId,{ourPersonId:text(b.ourPersonId),customerPersonId:text(b.customerPersonId),giverSide:text(b.giverSide) as PartySelection["giverSide"],giverPersonId:text(b.giverPersonId)||null,deciderPersonId:text(b.deciderPersonId)||null,outcome:text(b.outcome)},d.internal,d.external);}catch{throw new PricingStoreError("PRICING_PARTY_UNCONFIRMED");}
      try{
        const data=await appendVerbalDecision(c.env.DB,a.tenant,a.actorId,caseId,{...parties,requestId:text(b.requestId),scope:b.scope as unknown as PriceScope,round:b.round,amount:b.amount,occurredAt,channel:text(b.channel) as VerbalInput["channel"],outcome:text(b.outcome) as VerbalInput["outcome"],sourceNote:text(b.sourceNote)});
        return c.json({ok:true,data});
      }catch(e){if(e instanceof Error&&/^(?:PRICE_EVIDENCE_INCOMPLETE|PRICE_AMOUNT_INVALID|PRICE_DECISION_EVIDENCE_INCOMPLETE|PRICE_DECIDER_MISSING|PRICE_GIVER_MISSING|PRICE_GIVER_SCOPE_MISMATCH|PRICE_DECIDER_SCOPE_MISMATCH|VERBAL_EVIDENCE_KIND_MISMATCH)$/.test(e.message))throw new PricingStoreError(e.message);throw e;}
    }catch(e){return handled(c,e);}
  });

  // Read-only customer quote projection: explicit event selection, no send or draft-provider call.
  app.get(base+"/quote-preview",async c=>{
    const a=await access(c);if(a.response)return a.response;
    const ids=text(c.req.query("events")).split(",").filter(Boolean);
    if(!ids.length||ids.length>30||new Set(ids).size!==ids.length||ids.some(id=>!/^[A-Za-z0-9_-]{1,200}$/.test(id)))return c.json(error("QUOTE_SELECTION_INVALID"),400);
    const rows=await c.env.DB.prepare("SELECT e.*,p.id job_id,p.customer_id,p.model_id,p.variant_key,p.operation_key,m.model_name,m.model_code,co.name company_name FROM pricing_events e JOIN pricing_cases p ON p.main_company_slug=e.main_company_slug AND p.id=e.case_id JOIN model_records m ON m.main_company_slug=p.main_company_slug AND m.id=p.model_id AND m.deleted_at IS NULL JOIN companies co ON co.main_company_slug=p.main_company_slug AND co.id=p.customer_id AND co.deleted_at IS NULL AND co.is_active=1 WHERE e.main_company_slug=? AND e.id IN ("+ids.map(()=>"?").join(",")+") AND e.source_kind='USER' AND e.kind='DRAFT' AND COALESCE(NULLIF(TRIM(m.company_id),''),NULLIF(TRIM(m.customer_id),''))=p.customer_id AND (NULLIF(TRIM(m.company_id),'') IS NULL OR NULLIF(TRIM(m.customer_id),'') IS NULL OR m.company_id=m.customer_id)").bind(a.tenant,...ids).all<Record<string,unknown>>();
    if(rows.results.length!==ids.length)return c.json(error("QUOTE_SELECTION_REVIEW"),409);
    try{return c.json({ok:true,data:draftCustomerQuote(ids.map(id=>rows.results.find(r=>r.id===id)!))});}
    catch{return c.json(error("QUOTE_SCOPE_REVIEW"),409);}
  });

  // Real canonical model identities only. No automatic new model or order creation.
  app.get(base+"/models/:modelId/history",async c=>{
    const a=await access(c);if(a.response)return a.response;
    const modelId=text(c.req.param("modelId"));
    if(!modelId||modelId.length>200)return c.json(error("PRICING_MODEL_INVALID"),400);
    if(!await c.env.DB.prepare("SELECT id FROM model_records WHERE main_company_slug=? AND id=? AND deleted_at IS NULL").bind(a.tenant,modelId).first())return c.json(error("PRICING_MODEL_NOT_FOUND"),404);
    const rows=await c.env.DB.prepare("SELECT p.id case_id,p.model_id,p.customer_id,p.variant_key,p.work_key,p.operation_key,e.id,e.kind,e.round_number,e.amount_scaled,e.currency,e.unit,e.tax,e.min_qty,e.max_qty,e.occurred_at,d.channel,d.outcome,d.authority_status FROM pricing_cases p JOIN pricing_events e ON e.main_company_slug=p.main_company_slug AND e.case_id=p.id LEFT JOIN pricing_decision_evidence d ON d.main_company_slug=e.main_company_slug AND d.event_id=e.id WHERE p.main_company_slug=? AND p.model_id=? AND ((e.source_kind='USER' AND (e.kind='DRAFT' OR (e.kind='PHONE_DECLARATION' AND d.event_id IS NOT NULL))) OR (e.source_kind='MAIL' AND e.kind IN ('CUSTOMER_APPROVAL','PRICE_REJECTED','ASSIGNMENT') AND d.event_id IS NOT NULL)) ORDER BY e.occurred_at DESC,e.id DESC LIMIT 201").bind(a.tenant,modelId).all();
    return c.json({ok:true,data:{modelId,rows:rows.results.slice(0,200),truncated:rows.results.length>200}});
  });
  app.get(base+"/models",async c=>{
    const a=await access(c);if(a.response)return a.response;
    const q=text(c.req.query("q"));
    if(q.length<2||q.length>120)return c.json(error("PRICING_MODEL_SEARCH_INVALID"),400);
    const rows=await c.env.DB.prepare(
      "SELECT m.id model_id,m.model_name,m.model_code,m.order_no,co.id customer_id,co.name company_name FROM model_records m JOIN companies co ON co.main_company_slug=m.main_company_slug AND co.id=COALESCE(NULLIF(TRIM(m.company_id),''),NULLIF(TRIM(m.customer_id),'')) WHERE m.main_company_slug=? AND m.deleted_at IS NULL AND co.deleted_at IS NULL AND co.is_active=1 AND (NULLIF(TRIM(m.company_id),'') IS NULL OR NULLIF(TRIM(m.customer_id),'') IS NULL OR m.company_id=m.customer_id) AND (INSTR(LOWER(COALESCE(m.model_name,'')),LOWER(?))>0 OR INSTR(LOWER(COALESCE(m.model_code,'')),LOWER(?))>0 OR INSTR(LOWER(COALESCE(m.order_no,'')),LOWER(?))>0) ORDER BY m.model_name,m.id LIMIT 101"
    ).bind(a.tenant,q,q,q).all();
    return c.json({ok:true,data:{rows:rows.results.slice(0,100),truncated:rows.results.length>100}});
  });
  app.get(base+"/cases",async c=>{
    const a=await access(c);if(a.response)return a.response;
    const q=text(c.req.query("q"));if(q.length>120)return c.json(error("PRICING_QUERY_INVALID"),400);
    const result=await c.env.DB.prepare(
      "SELECT p.id,p.customer_id,p.model_id,p.variant_key,p.work_key,p.operation_key,p.previous_case_id,p.created_at,co.name company_name,m.model_name,m.model_code,(SELECT COUNT(*) FROM pricing_events e WHERE e.main_company_slug=p.main_company_slug AND e.case_id=p.id AND e.kind='DRAFT' AND e.source_kind='USER') draft_count FROM pricing_cases p LEFT JOIN companies co ON co.main_company_slug=p.main_company_slug AND co.id=p.customer_id LEFT JOIN model_records m ON m.main_company_slug=p.main_company_slug AND m.id=p.model_id WHERE p.main_company_slug=? AND (?='' OR INSTR(LOWER(COALESCE(m.model_name,'')),LOWER(?))>0 OR INSTR(LOWER(COALESCE(m.model_code,'')),LOWER(?))>0 OR INSTR(LOWER(COALESCE(co.name,'')),LOWER(?))>0 OR INSTR(LOWER(p.work_key),LOWER(?))>0) ORDER BY p.created_at DESC,p.id DESC LIMIT 201"
    ).bind(a.tenant,q,q,q,q,q).all();
    return c.json({ok:true,data:{rows:result.results.slice(0,200),truncated:result.results.length>200}});
  });

  app.post(base+"/cases",async c=>{
    const a=await access(c);if(a.response)return a.response;
    try{
      const b=await input(c,a.tenant);
      exactKeys(b,["customerId","modelId","variantKey","workKey","operationKey","previousCaseId"]);
      if(b.previousCaseId!=null&&typeof b.previousCaseId!=="string")throw new PricingStoreError("PRICING_CASE_INVALID");
      const data=await a.store.createCase({customerId:text(b.customerId),modelId:text(b.modelId),variantKey:text(b.variantKey),workKey:text(b.workKey),operationKey:text(b.operationKey),previousCaseId:b.previousCaseId==null?null:text(b.previousCaseId)});
      return c.json({ok:true,data});
    }catch(e){return handled(c,e);}
  });
  app.post(base+"/cases/:id/drafts",async c=>{
    const a=await access(c);if(a.response)return a.response;
    try{
      const b=await input(c,a.tenant);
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
      const take=limit===undefined?100:Number(limit);
      if(take<1||take>200)throw new PricingStoreError("PRICING_HISTORY_QUERY_INVALID");
      const id=c.req.param("id")??"";
      if(!await c.env.DB.prepare("SELECT id FROM pricing_cases WHERE main_company_slug=? AND id=?").bind(a.tenant,id).first())throw new PricingStoreError("PRICING_CASE_NOT_FOUND");
      const data=await c.env.DB.prepare("SELECT e.id,e.kind,e.round_number,e.amount_scaled,e.currency,e.unit,e.tax,e.min_qty,e.max_qty,e.scope_key,e.occurred_at,d.channel,d.outcome,d.our_person_id,d.customer_person_id,d.customer_department_id,d.giver_side,d.giver_person_id,d.decider_person_id,d.decider_department_id,d.authority_status,d.recorded_by,d.source_note, (SELECT u.full_name FROM auth_users u JOIN auth_user_security s ON s.user_id=u.id WHERE s.main_company_slug=e.main_company_slug AND u.id=d.our_person_id LIMIT 1) our_person_name, (SELECT json_extract(CASE WHEN json_valid(j.data) THEN j.data ELSE '{}' END,'$.firstName') || ' ' || json_extract(CASE WHEN json_valid(j.data) THEN j.data ELSE '{}' END,'$.lastName') FROM json_store j WHERE j.main_company_slug=e.main_company_slug AND j.scope='MUHASEBE_INVOICE_MAIL_CONTACT' AND j.file_name=d.customer_person_id LIMIT 1) customer_person_name FROM pricing_events e LEFT JOIN pricing_decision_evidence d ON d.main_company_slug=e.main_company_slug AND d.event_id=e.id WHERE e.main_company_slug=? AND e.case_id=? AND ((e.source_kind='USER' AND (e.kind='DRAFT' OR (e.kind='PHONE_DECLARATION' AND d.event_id IS NOT NULL))) OR (e.source_kind='MAIL' AND e.kind IN ('CUSTOMER_APPROVAL','PRICE_REJECTED','ASSIGNMENT') AND d.event_id IS NOT NULL)) ORDER BY e.occurred_at DESC,e.id DESC LIMIT ?").bind(a.tenant,id,take).all();
      return c.json({ok:true,data:data.results});
    }catch(e){return handled(c,e);}
  });
}
