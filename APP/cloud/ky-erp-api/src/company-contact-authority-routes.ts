import {sourceScopeKeys,reviewedSourceCandidate,insertScopeReviewSql,type ScopeSource,type ScopeCandidate} from "./pricing-source-scope-review.ts";
import {reviewDraftPriceCandidates} from "./pricing-draft-reference-adapter.ts";
import type {Hono,Context} from "hono";
import {getAuthenticatedUser} from "./auth-cloud";
import {accountingAccess,accountingTenantReadAllowed} from "./accounting-access-policy";
import {directory} from "./company-contact-routes";
import {managedCompanyContacts} from "./company-contact-management.ts";
import {validateAuthorityInput,reviewVerbalAuthority} from "./company-contact-authority-core.ts";
import {persistedPriceReferences} from "./pricing-persisted-reference.ts";
import {loadModel360DocumentAudit} from "./model-360-identity";
import {calculateInvoiceReview} from "./pricing-invoice-review.ts";
import {summarizeInvoiceReviews,documentPaymentPlans} from "./pricing-invoice-reconciliation.ts";
import {writtenAuthority} from "./pricing-written-decision.ts";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,unknown>;
type Ctx=Context<Env>;
const text=(v:unknown)=>typeof v==="string"?v.trim():"";
const err=(code:string,message:string)=>({ok:false,error:{code,message}});
async function access(c:Ctx,priceTransfer=false){
 c.header("Cache-Control","private, no-store");
 const user=await getAuthenticatedUser(c);
 if(!user||!text(user.id))return {failure:c.json(err("AUTH_REQUIRED","Oturum gerekli."),401)} as const;
 const candidates=[c.req.query("mainCompanySlug"),c.req.header("X-KYERP-Tenant-Slug"),c.req.query("mainCompanyId")].map(v=>text(v).toLowerCase()).filter(Boolean),tenant=candidates[0];
 if(!tenant||candidates.some(v=>v!==tenant))return {failure:c.json(err("TENANT_REQUIRED","Ana firma seçimi gerekli."),400)} as const;
 if(["PERSONNEL","DENETIM"].includes(text(user.role).toUpperCase().replace(/İ/g,"I"))||!accountingAccess(user,priceTransfer?"PATCH":c.req.method,priceTransfer?"/api/e-belge/operator-drafts":c.req.path)||!accountingTenantReadAllowed(user,tenant))return {failure:c.json(err("CONTACT_AUTHORITY_FORBIDDEN","Muhasebe görüntüleme/onay yetkisi gerekli."),403)} as const;
 if(!await c.env.DB.prepare("SELECT slug FROM main_companies WHERE slug=?").bind(tenant).first())return {failure:c.json(err("TENANT_NOT_FOUND","Ana firma bulunamadı."),404)} as const;
 const schema=await c.env.DB.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name IN ('company_contact_authority_events','pricing_verbal_reviews')").first<{n:number}>();
 if(schema?.n!==2)return {failure:c.json(err("AUTHORITY_SCHEMA_NOT_READY","Yetki şeması hazır değil."),503)} as const;
 return {tenant,actor:text(user.id),canApprove:accountingAccess(user,"POST","/api/muhasebe/pricing/source-line-reference/approve"),canUpdate:accountingAccess(user,"PATCH","/api/e-belge/operator-drafts")} as const;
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
async function loadCaseReferences(c:Ctx,tenant:string,caseId:string,now:string){
  const job=await c.env.DB.prepare("SELECT * FROM pricing_cases WHERE main_company_slug=? AND id=?").bind(tenant,caseId).first<Row>();
  if(!job)return {error:"PRICING_CASE_NOT_FOUND" as const};
  const model=await c.env.DB.prepare("SELECT company_id,customer_id,deleted_at FROM model_records WHERE main_company_slug=? AND id=?").bind(tenant,job.model_id).first<Row>();
  const company=await c.env.DB.prepare("SELECT id FROM companies WHERE main_company_slug=? AND id=? AND deleted_at IS NULL AND is_active=1").bind(tenant,job.customer_id).first<Row>();
  const links=model?[model.company_id,model.customer_id].map(text).filter(Boolean):[];
  const canonical=Boolean(company&&model&&!model.deleted_at&&links.length&&links.every(x=>x===job.customer_id));
  const r=await c.env.DB.prepare("SELECT e.*,p.customer_id,d.evidence_id,d.channel,d.outcome,d.our_person_id,d.customer_person_id,d.customer_department_id,d.giver_side,d.giver_person_id,d.authority_status,d.decider_person_id,d.decider_department_id,d.recorded_by,d.recorded_at,d.source_note,v.id review_id,v.authority_event_id,v.reviewer_id,v.reviewed_at FROM pricing_events e JOIN pricing_cases p ON p.main_company_slug=e.main_company_slug AND p.id=e.case_id LEFT JOIN pricing_decision_evidence d ON d.main_company_slug=e.main_company_slug AND d.event_id=e.id LEFT JOIN pricing_verbal_reviews v ON v.main_company_slug=e.main_company_slug AND v.event_id=e.id WHERE e.main_company_slug=? AND e.case_id=? ORDER BY e.occurred_at DESC,e.id DESC LIMIT 201").bind(tenant,caseId).all<Row>();
  if(r.results.length>200)return {error:"PRICING_REVIEW_LIMIT" as const};
  const cache=new Map<string,Row[]|null>(),items=[],confirmed=new Set<string>();
  for(const event of r.results.filter(e=>e.kind==="PHONE_DECLARATION")){
    let status="UNREVIEWED";
    if(event.review_id){
      const key=text(event.decider_person_id);
      if(!cache.has(key))cache.set(key,await roleRows(c,tenant,text(event.customer_id),key));
      const roles=cache.get(key);
      try{const d=roles?reviewVerbalAuthority(event,roles,now):null;status=d?.status==="CONFIRMED"&&d.evidenceId===event.authority_event_id?"ROLE_REVIEW_CONFIRMED":"ROLE_REVIEW_REQUIRED";}catch{status="ROLE_REVIEW_REQUIRED";}
    }
    if(status==="ROLE_REVIEW_CONFIRMED")confirmed.add(text(event.id));
    items.push({eventId:event.id,reviewId:event.review_id||null,reviewedAt:event.reviewed_at||null,reviewerId:event.reviewer_id||null,status});
  }
  const written=[];
  const hasWritten=await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='pricing_mail_decision_sources'").first();
  if(hasWritten){
    const receipts=await c.env.DB.prepare("SELECT * FROM pricing_mail_decision_sources WHERE main_company_slug=? AND case_id=? ORDER BY occurred_at DESC,id DESC LIMIT 201").bind(tenant,caseId).all<Row>();
    if(receipts.results.length>200)return {error:"PRICING_REVIEW_LIMIT" as const};
    for(const receipt of receipts.results){
      const key=text(receipt.customer_person_id);
      if(!cache.has(key))cache.set(key,await roleRows(c,tenant,text(job.customer_id),key));
      const roles=cache.get(key);
      let ok=false;try{ok=Boolean(canonical&&roles&&writtenAuthority({...receipt,customer_id:job.customer_id},roles,now)===receipt.authority_event_id);}catch{}
      const event=r.results.find(e=>e.id===receipt.id&&e.source_kind==="MAIL"&&e.evidence_digest===receipt.source_digest);
      if(ok&&event&&event.authority_status==="CONFIRMED"&&event.outcome===receipt.outcome&&event.amount_scaled===receipt.amount_scaled)confirmed.add(text(receipt.id));
      written.push({id:receipt.id,outcome:receipt.outcome,amount:receipt.amount_scaled,quantity:receipt.quantity,occurredAt:receipt.occurred_at,personId:receipt.customer_person_id,department:receipt.department_code,status:ok&&(receipt.outcome==="ASSIGNED_UNPRICED"||confirmed.has(text(receipt.id)))?"ROLE_REVIEW_CONFIRMED":"ROLE_REVIEW_REQUIRED"});
    }
  }
  return {job,model,canonical,data:{items,written,...persistedPriceReferences(job,r.results,confirmed,now,canonical),source:"VERBAL_REVIEW_HISTORY"}};
}
 // Source projection shared by GET and explicit approver route; no browser-supplied price authority.
 const sourceRoute="/api/muhasebe/pricing/source-line-reference";
 const sourceInput=(v:Row)=>{
  const documentId=text(v.documentId),lineId=text(v.lineId),partyId=text(v.partyId),currency=text(v.currency),requestedQuantity=text(v.quantity),requestedUnit=text(v.unit);
  if(![documentId,lineId,partyId].every(x=>x.length>0&&x.length<=200)||!["TRY","USD","EUR","GBP"].includes(currency)||!/^\d{1,7}(?:[.,]0{1,3})?$/.test(requestedQuantity)||!["C62","ADET","AD","PCS","PCE"].includes(requestedUnit))return null;
  return {documentId,lineId,partyId,currency,requestedQuantity,requestedUnit};
 };
 type Input=NonNullable<ReturnType<typeof sourceInput>>;
 async function loadSource(c:Ctx,a:{tenant:string},input:Input){
  const {documentId,lineId,partyId,currency,requestedQuantity,requestedUnit}=input;
  const review=(reason:string)=>({reason,candidates:[] as (ScopeCandidate & Awaited<ReturnType<typeof sourceScopeKeys>>)[],source:null as ScopeSource|null});
  const table=await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='accounting_document_model_links'").first();
  if(!table)return review("CANONICAL_MODEL_LINK_REQUIRED");
  const columns=(await c.env.DB.prepare("PRAGMA table_info(accounting_document_model_links)").all<Row>()).results;
  if(!["document_id","document_line_id","model_id","main_company_slug"].every(n=>columns.some(x=>x.name===n)))return review("CANONICAL_MODEL_LINK_REQUIRED");
  const src=await c.env.DB.prepare("SELECT d.id,d.updated_at AS document_version,l.updated_at AS line_version,l.quantity,l.unit_code,f.sha256,d.xml_file_asset_id,substr(d.issue_date,1,10) AS issue_day FROM accounting_documents d JOIN accounting_document_lines l ON l.main_company_slug=d.main_company_slug AND l.document_id=d.id JOIN file_hub_assets f ON f.main_company_slug=d.main_company_slug AND f.id=d.xml_file_asset_id WHERE d.main_company_slug=? AND d.id=? AND l.id=? AND d.party_company_id=? AND d.direction='OUTGOING' AND d.document_type='GIDEN_IRSALIYE' AND d.deleted_at IS NULL AND COALESCE(TRIM(d.duplicate_of_id),'')='' AND COALESCE(d.record_scope,'OFFICIAL')='OFFICIAL' AND UPPER(COALESCE(d.status,'')) NOT IN ('','DRAFT','PENDING','FAILED','UNKNOWN_REVIEW_REQUIRED','CANCELLED','CANCELED','REJECTED','IPTAL','REDDEDILDI') AND CASE WHEN json_valid(d.raw_metadata) THEN json_extract(d.raw_metadata,'$.ublVerified') ELSE 0 END=1 AND UPPER(f.status)='AVAILABLE'").bind(a.tenant,documentId,lineId,partyId).first<Row>();
  if(!src||!text(src.document_version)||!text(src.line_version)||!/^[a-f0-9]{64}$/i.test(text(src.sha256))||!Number.isSafeInteger(src.quantity)||Number(src.quantity)<=0||!text(src.xml_file_asset_id)||!/^\d{4}-\d{2}-\d{2}$/.test(text(src.issue_day)))return review("SOURCE_XML_OR_QUANTITY_REVIEW");
  if(Number(requestedQuantity.replace(",","."))!==src.quantity||requestedUnit!==text(src.unit_code))return review("DRAFT_QUANTITY_OR_UNIT_REVIEW");
  const links=(await c.env.DB.prepare("SELECT DISTINCT model_id FROM accounting_document_model_links WHERE main_company_slug=? AND document_id=? AND document_line_id=? LIMIT 2").bind(a.tenant,documentId,lineId).all<Row>()).results;
  if(links.length!==1||!text(links[0].model_id))return review("CANONICAL_MODEL_LINK_REQUIRED");
  const model=text(links[0].model_id),jobs=(await c.env.DB.prepare("SELECT id FROM pricing_cases WHERE main_company_slug=? AND customer_id=? AND model_id=? ORDER BY id LIMIT 11").bind(a.tenant,partyId,model).all<Row>()).results;
  if(jobs.length>10)return review("PRICE_CASE_LIMIT");
  const now=new Date().toISOString(),candidates: (ScopeCandidate & Awaited<ReturnType<typeof sourceScopeKeys>>)[]=[];
  const source:ScopeSource={tenant:a.tenant,documentId,lineId,partyId,modelId:model,documentVersion:text(src.document_version),lineVersion:text(src.line_version),xmlAssetId:text(src.xml_file_asset_id),xmlSha256:text(src.sha256).toLowerCase(),quantity:Number(src.quantity),unit:text(src.unit_code),currency,issueDate:text(src.issue_day)};
  if(!Number.isFinite(Date.parse(source.issueDate+"T00:00:00Z"))||new Date(source.issueDate+"T00:00:00Z").toISOString().slice(0,10)!==source.issueDate)return review("SOURCE_XML_OR_QUANTITY_REVIEW");
  for(const j of jobs){
   const loaded=await loadCaseReferences(c,a.tenant,text(j.id),now);
   if(loaded.error||!loaded.canonical)return review("PRICE_CASE_BINDING_REVIEW");
   for(const candidate of reviewDraftPriceCandidates({tenant:a.tenant,customer:partyId,model,quantity:Number(src.quantity),unitCode:text(src.unit_code),currency,asOf:now},loaded.data)){
    const workKey=text(loaded.job.work_key);if(!workKey)return review("PRICE_CASE_BINDING_REVIEW");
    const value:ScopeCandidate={caseId:text(j.id),workKey,scope:candidate.scope,price:candidate.price,evidenceId:candidate.evidenceId,approvedAt:candidate.approvedAt};
    candidates.push({...value,...await sourceScopeKeys(source,value)});
   }
   if(candidates.length>20)return review("PRICE_CANDIDATE_LIMIT");
  }
  return {reason:candidates.length?"COMMERCIAL_SCOPE_CONFIRMATION_REQUIRED":"NO_REVIEWED_PRICE",candidates,source};
 }
 const schemaReady=async(c:Ctx)=>Boolean(await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ebelge_source_price_scope_reviews'").first());
 const readReviews=async(c:Ctx,tenant:string,sourceKey:string)=>(await c.env.DB.prepare("SELECT token,scope_key,reviewed_at FROM ebelge_source_price_scope_reviews WHERE main_company_slug=? AND source_key=? LIMIT 101").bind(tenant,sourceKey).all<{token:string;scope_key:string;reviewed_at:string}>()).results;

// Reuse the existing reviewed #848 projection. Nothing here writes accounting records.
export async function resolveControlledSourcePrice(c:Ctx,tenant:string,input:Input,token:string,day:string,scenario:string){
 const today=new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Istanbul"});
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day+"T00:00:00Z"))||new Date(day+"T00:00:00Z").toISOString().slice(0,10)!==day||day>today||!["TEMELFATURA","TICARIFATURA"].includes(scenario)||!await schemaReady(c))return null;
 const result=await loadSource(c,{tenant},input),source=result.source;
 const rows=source&&result.candidates.length?await readReviews(c,tenant,result.candidates[0].sourceKey):[];
 const candidate=reviewedSourceCandidate(result.candidates,rows,rows.length<=100);
 if(!source||!candidate||candidate.token!==token||source.issueDate>day||new Date(candidate.approvedAt).toLocaleDateString("sv-SE",{timeZone:"Europe/Istanbul"})>day||!/^(?:0|[1-9]\d{0,6})\.\d{4}$/.test(candidate.price)||Number(candidate.price)<=0)return null;
 return {source,candidate};
}
export async function verifyControlledDraftPrices(c:Ctx,tenant:string,data:ReturnType<typeof import("./e-belge-draft-core.ts").normalizeDraft>){
 const lines=data.lines.filter(l=>l.approvedPriceToken);
 if(lines.length>20)throw Error("Onaylı fiyat bağlantısı en çok 20 kalem için tek işlemde doğrulanabilir.");
 for(const l of lines){
  const input=sourceInput({documentId:l.sourceDocumentId,lineId:l.sourceLineId,partyId:data.partyId,currency:data.currency,quantity:l.quantity,unit:l.unit});
  const current=input?await resolveControlledSourcePrice(c,tenant,input,l.approvedPriceToken!,data.issueDate,data.scenario):null;
  if(!current||current.candidate.price!==l.price)throw Error("Onaylı fiyat veya ticari kapsam değişti. Fiyatı yeniden sorgulayın.");
 }
}
export function registerCompanyContactAuthorityRoutes(app:Hono<Env>){
 app.get(sourceRoute,async c=>{
  const a=await access(c);if(a.failure)return a.failure;
  const input=sourceInput(c.req.query());if(!input)return c.json(err("PRICE_SOURCE_INVALID","Kaynak kimliği ve para birimi gerekli."),400);
  const result=await loadSource(c,a,input),ready=await schemaReady(c);
  const rows=ready&&result.candidates.length?await readReviews(c,a.tenant,result.candidates[0].sourceKey):[];
  const approved=reviewedSourceCandidate(result.candidates,rows,ready&&rows.length<=100);
  const reason=approved?"MANUAL_SCOPE_CONFIRMED":result.reason;
  // Operator attestation is not legal/tax approval; no draft mutation.
  return c.json({ok:true,data:{documentId:input.documentId,lineId:input.lineId,partyId:input.partyId,currency:input.currency,status:approved?"SCOPE_CONFIRMED":"REVIEW_REQUIRED",reason,candidates:result.candidates.map(v=>({caseId:v.caseId,workKey:v.workKey,scope:v.scope,price:v.price,evidenceId:v.evidenceId,approvedAt:v.approvedAt,token:v.token,scopeConfirmed:approved?.token===v.token,transferAllowed:false})),scopeReviewReady:ready,canApprove:ready&&a.canApprove&&rows.length<=100,canRequestTransfer:Boolean(approved&&a.canUpdate),transferAllowed:false,sendAllowed:false}});
 });
 app.post(sourceRoute+"/approve",async c=>{
  const a=await access(c);if(a.failure)return a.failure;
  if(!a.canApprove)return c.json(err("PRICE_SCOPE_FORBIDDEN","Kapsam onay yetkisi gerekli."),403);
  if(!await schemaReady(c))return c.json(err("PRICE_SCOPE_SCHEMA_REQUIRED","Kapsam onay şeması hazır değil."),503);
  let b:Row;try{b=await body(c,a.tenant);}catch{return c.json(err("PRICE_SCOPE_INPUT","Kaynak ve kapsam onayı gerekli."),422);}
  const keys=["documentId","lineId","partyId","currency","quantity","unit","token","sourceNote","confirmed"];
  const input=sourceInput(b),token=text(b.token),note=text(b.sourceNote);
  if(Object.keys(b).length!==keys.length||keys.some(k=>!Object.prototype.hasOwnProperty.call(b,k))||!input||b.confirmed!==true||!/^[a-f0-9]{64}$/.test(token)||note.length<10||note.length>1000)return c.json(err("PRICE_SCOPE_INPUT","Kaynak, açık kapsam onayı ve kanıt açıklaması gerekli."),422);
  const result=await loadSource(c,a,input),matches=result.candidates.filter(v=>v.token===token),source=result.source;
  if(!source||matches.length!==1)return c.json(err("PRICE_SCOPE_STALE","Kaynak veya onaylı fiyat değişmiş; yeniden inceleyin."),409);
  const candidate=matches[0],now=new Date().toISOString();
  const snapshot=JSON.stringify({source,caseId:candidate.caseId,workKey:candidate.workKey,scope:candidate.scope,price:candidate.price,evidenceId:candidate.evidenceId,approvedAt:candidate.approvedAt,sourceKey:candidate.sourceKey,scopeKey:candidate.scopeKey,token});
  try{await c.env.DB.prepare(insertScopeReviewSql).bind(a.tenant,token,candidate.sourceKey,candidate.scopeKey,source.documentId,source.lineId,candidate.caseId,candidate.evidenceId,a.actor,now,note,snapshot,source.tenant,source.documentId,source.lineId,source.partyId,source.modelId,source.documentVersion,source.lineVersion,source.xmlAssetId,source.xmlSha256,source.quantity,source.unit,source.issueDate,a.tenant,candidate.sourceKey,candidate.scopeKey).run();}catch{return c.json(err("PRICE_SCOPE_CONFLICT","Kaynak kapsamı veya kayıt değişmiş."),409);}
  const row=await c.env.DB.prepare("SELECT token,reviewed_by,source_note,snapshot_json FROM ebelge_source_price_scope_reviews WHERE main_company_slug=? AND token=?").bind(a.tenant,token).first<Row>();
  if(!row||row.reviewed_by!==a.actor||row.source_note!==note||row.snapshot_json!==snapshot)return c.json(err("PRICE_SCOPE_CONFLICT","Kapsam başka bir karara bağlı veya kaynak değişmiş."),409);
  // Never return a price usable as an approved transfer from a write response.
  return c.json({ok:true,data:{token,status:"SCOPE_RECORDED",transferAllowed:false,sendAllowed:false}});
 });
 
 // Explicit price-only transfer into the working editor; existing draft SAVE remains separate.
 app.post(sourceRoute+"/transfer",async c=>{
  const a=await access(c,true);if(a.failure)return a.failure;
  if(!a.canUpdate)return c.json(err("PRICE_TRANSFER_FORBIDDEN","Taslak güncelleme yetkisi gerekli."),403);
  let b:Row;try{b=await body(c,a.tenant);}catch{return c.json(err("PRICE_TRANSFER_INPUT","Kaynak ve açık aktarım onayı gerekli."),422);}
  const keys=["documentId","lineId","partyId","currency","quantity","unit","token","issueDate","scenario","confirmed"];
  const input=sourceInput(b),token=text(b.token),day=text(b.issueDate),today=new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Istanbul"});
  if(Object.keys(b).length!==keys.length||keys.some(k=>!Object.prototype.hasOwnProperty.call(b,k))||!input||b.confirmed!==true||!/^[a-f0-9]{64}$/.test(token)||!["TEMELFATURA","TICARIFATURA"].includes(text(b.scenario))||day!==today)return c.json(err("PRICE_TRANSFER_INPUT","Yalnız bugünkü normal fatura taslağına açık fiyat aktarımı yapılabilir."),422);
  if(!await schemaReady(c))return c.json(err("PRICE_SCOPE_SCHEMA_REQUIRED","Kapsam onay şeması hazır değil."),503);
  const resolved=await resolveControlledSourcePrice(c,a.tenant,input,token,day,text(b.scenario));
  if(!resolved)return c.json(err("PRICE_TRANSFER_STALE","Güncel kapsam, kaynak veya müşteri fiyat onayı değişmiş."),409);
  const {source,candidate}=resolved;
  return c.json({ok:true,data:{mainCompanySlug:a.tenant,documentId:source.documentId,lineId:source.lineId,partyId:source.partyId,currency:source.currency,quantity:source.quantity,unit:source.unit,issueDate:day,scenario:b.scenario,token,pricePatch:{price:candidate.price,approvedPriceToken:token},evidenceId:candidate.evidenceId,approvedAt:candidate.approvedAt,saveRequired:true,sendAllowed:false}});
 });

 app.get("/api/muhasebe/pricing/cases/:caseId/verbal-reviews",async c=>{
  const a=await access(c);if(a.failure)return a.failure;
  const caseId=c.req.param("caseId")??"",now=new Date().toISOString();
  const loaded=await loadCaseReferences(c,a.tenant,caseId,now);
  if(loaded.error)return c.json(err(loaded.error,"Fiyat geçmişi doğrulanamadı."),loaded.error==="PRICING_CASE_NOT_FOUND"?404:409);
  return c.json({ok:true,data:loaded.data});
 });

 app.get("/api/muhasebe/pricing/cases/:caseId/invoice-reviews",async c=>{
  const a=await access(c);if(a.failure)return a.failure;
  const caseId=c.req.param("caseId")??"";
  if(!await c.env.DB.prepare("SELECT id FROM pricing_cases WHERE main_company_slug=? AND id=?").bind(a.tenant,caseId).first())return c.json(err("PRICING_CASE_NOT_FOUND","Fiyat işi bulunamadı."),404);
  if(!await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='pricing_invoice_review_records'").first())return c.json(err("PRICING_INVOICE_SCHEMA_NOT_READY","Fatura kontrol şeması hazır değil."),503);
  const r=await c.env.DB.prepare("SELECT id,document_id,line_id,quantity,currency,reference_scaled,actual_scaled,unit_delta_scaled,total_delta_scaled,reviewed_by,reviewed_at,source_note FROM pricing_invoice_review_records WHERE main_company_slug=? AND case_id=? ORDER BY reviewed_at DESC,id DESC LIMIT 201").bind(a.tenant,caseId).all<Row>();
  return c.json({ok:true,data:{caseId,rows:r.results.slice(0,200),truncated:r.results.length>200,source:"HISTORICAL_MANUAL_REVIEW"}});
 });
 app.get("/api/muhasebe/pricing/cases/:caseId/invoice-reconciliation",async c=>{
  const a=await access(c);if(a.failure)return a.failure;
  const caseId=c.req.param("caseId")??"";
  if(!await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='pricing_invoice_review_records'").first())return c.json(err("PRICING_INVOICE_SCHEMA_NOT_READY","Fatura kontrol şeması hazır değil."),503);
  const loaded=await loadCaseReferences(c,a.tenant,caseId,new Date().toISOString());
  if(loaded.error)return c.json(err(loaded.error,"Fiyat geçmişi doğrulanamadı."),loaded.error==="PRICING_CASE_NOT_FOUND"?404:409);
  if(!loaded.canonical||!loaded.model)return c.json(err("PRICING_MODEL_REVIEW","Firma/model bağı doğrulanamadı."),409);
  const d=await loadModel360DocumentAudit(c.env.DB,a.tenant,text(loaded.job.model_id),loaded.model);
  const r=await c.env.DB.prepare("SELECT r.*,d.updated_at live_document_version,l.updated_at live_line_version,d.xml_file_asset_id live_asset_id,f.sha256 live_xml_sha256,UPPER(f.status) live_asset_status FROM pricing_invoice_review_records r LEFT JOIN accounting_documents d ON d.main_company_slug=r.main_company_slug AND d.id=r.document_id AND d.deleted_at IS NULL LEFT JOIN accounting_document_lines l ON l.main_company_slug=r.main_company_slug AND l.document_id=d.id AND l.id=r.line_id LEFT JOIN file_hub_assets f ON f.main_company_slug=r.main_company_slug AND f.id=d.xml_file_asset_id WHERE r.main_company_slug=? AND r.case_id=? ORDER BY r.reviewed_at DESC,r.id DESC LIMIT 201").bind(a.tenant,caseId).all<Row>();
  const summary=summarizeInvoiceReviews(loaded.job,r.results.slice(0,200),loaded.data.references,d.invoicePricing,r.results.length>200);
  const plans=await c.env.DB.prepare("SELECT p.id,p.source_document_id,p.counterparty_type,p.counterparty_id,p.amount,p.paid_amount,p.currency,p.status,p.due_date FROM accounting_payment_plans p WHERE p.main_company_slug=? AND EXISTS(SELECT 1 FROM pricing_invoice_review_records r WHERE r.main_company_slug=p.main_company_slug AND r.case_id=? AND r.document_id=p.source_document_id) ORDER BY p.due_date,p.id LIMIT 201").bind(a.tenant,caseId).all<Row>();
  return c.json({ok:true,data:{caseId,...summary,paymentPlans:documentPaymentPlans(plans.results.slice(0,200),text(loaded.job.customer_id)),paymentPlansTruncated:plans.results.length>200}});
 });
 app.post("/api/muhasebe/pricing/cases/:caseId/invoice-reviews/approve",async c=>{
  const a=await access(c);if(a.failure)return a.failure;
  const caseId=c.req.param("caseId")??"",now=new Date().toISOString();
  if(!await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='pricing_invoice_review_records'").first())return c.json(err("PRICING_INVOICE_SCHEMA_NOT_READY","Fatura kontrol şeması hazır değil."),503);
  let b:Row;
  try{b=await body(c,a.tenant);const keys=["documentId","lineId","referenceEvidenceId","expectedReference","expectedActual","expectedQuantity","sourceNote"];if(Object.keys(b).length!==keys.length||keys.some(k=>!Object.prototype.hasOwnProperty.call(b,k))||keys.filter(k=>k!=="expectedQuantity").some(k=>typeof b[k]!=="string"||!text(b[k]))||text(b.sourceNote).length<10||text(b.sourceNote).length>4000||typeof b.expectedQuantity!=="number")throw Error();}
  catch{return c.json(err("PRICING_INVOICE_REVIEW_INVALID","Fatura kalemi, fiyat referansı ve kapsam teyidi açıklaması gerekli."),422);}
  const loaded=await loadCaseReferences(c,a.tenant,caseId,now);
  if(loaded.error)return c.json(err(loaded.error,"Fiyat geçmişi doğrulanamadı."),loaded.error==="PRICING_CASE_NOT_FOUND"?404:409);
  if(!loaded.canonical||!loaded.model)return c.json(err("PRICING_MODEL_REVIEW","Firma/model bağı doğrulanamadı."),409);
  const refs=loaded.data.references.filter(r=>r.reference?.evidenceId===b.referenceEvidenceId);
  if(refs.length!==1)return c.json(err("PRICING_REFERENCE_REVIEW","Güncel fiyat referansı bulunamadı."),409);
  const d=await loadModel360DocumentAudit(c.env.DB,a.tenant,text(loaded.job.model_id),loaded.model);
  const lines=d.invoicePricing.filter(r=>r.documentId===b.documentId&&r.lineId===b.lineId),sources=d.rows.filter(r=>r.document_id===b.documentId&&r.line_id===b.lineId);
  if(lines.length!==1||sources.length!==1)return c.json(err("PRICING_LINE_REVIEW","Kesin model-fatura kalemi bulunamadı."),409);
  let result;
  try{result=calculateInvoiceReview(loaded.job,refs[0],lines[0]);}catch{return c.json(err("PRICING_LINE_REVIEW","Fiyat ve belge kalemi karşılaştırılabilir değil."),409);}
  if(result.referenceScaled!==b.expectedReference||result.actualScaled!==b.expectedActual||result.quantity!==b.expectedQuantity)return c.json(err("PRICING_INVOICE_STALE","Kaynak fiyat veya miktar değişmiş; yeniden inceleyin."),409);
  const source=sources[0],assetId=text(source.xml_file_asset_id);
  const asset=await c.env.DB.prepare("SELECT id,sha256 FROM file_hub_assets WHERE main_company_slug=? AND id=? AND UPPER(status)='AVAILABLE'").bind(a.tenant,assetId).first<Row>();
  const hash=text(asset?.sha256).toLowerCase();
  if(!/^[0-9a-f]{64}$/.test(hash))return c.json(err("PRICING_XML_REVIEW","Mevcut XML arşivinin hash kaydı doğrulanamadı."),409);
  const note=text(b.sourceNote),snapshot={source:"HISTORICAL_MANUAL_REVIEW",caseId,document:lines[0],reference:refs[0].reference,scope:result.scope,xmlAssetId:assetId,xmlSha256:hash,documentVersion:source.document_updated_at,lineVersion:source.line_updated_at,reviewedBy:a.actor,note};
  const payload=JSON.stringify(snapshot),digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(payload))),x=>x.toString(16).padStart(2,"0")).join("");
  const id=crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO pricing_invoice_review_records(main_company_slug,id,case_id,document_id,line_id,reference_evidence_id,xml_asset_id,xml_sha256,scope_key,quantity,currency,reference_scaled,actual_scaled,unit_delta_scaled,total_delta_scaled,source_digest,snapshot_json,reviewed_by,reviewed_at,source_note) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM accounting_documents d JOIN accounting_document_lines l ON l.main_company_slug=d.main_company_slug AND l.document_id=d.id JOIN file_hub_assets f ON f.main_company_slug=d.main_company_slug AND f.id=d.xml_file_asset_id WHERE d.main_company_slug=? AND d.id=? AND l.id=? AND d.deleted_at IS NULL AND d.updated_at=? AND l.updated_at=? AND d.xml_file_asset_id=? AND LOWER(f.sha256)=? AND UPPER(f.status)='AVAILABLE') ON CONFLICT(main_company_slug,document_id,line_id) DO NOTHING").bind(a.tenant,id,caseId,b.documentId,b.lineId,result.referenceEvidenceId,assetId,hash,JSON.stringify(result.scope),result.quantity,result.currency,result.referenceScaled,result.actualScaled,result.unitDeltaScaled,result.totalDeltaScaled,digest,payload,a.actor,now,note,a.tenant,b.documentId,b.lineId,source.document_updated_at,source.line_updated_at,assetId,hash).run();
  const stored=await c.env.DB.prepare("SELECT id,case_id,source_digest,quantity,currency,reference_scaled,actual_scaled,unit_delta_scaled,total_delta_scaled,reviewed_at FROM pricing_invoice_review_records WHERE main_company_slug=? AND document_id=? AND line_id=?").bind(a.tenant,b.documentId,b.lineId).first<Row>();
  if(!stored||stored.case_id!==caseId||stored.source_digest!==digest)return c.json(err("PRICING_INVOICE_REVIEW_CONFLICT","Kalem değişmiş veya daha önce başka bir kontrol kaydına bağlanmış."),409);
  return c.json({ok:true,data:{...stored,source:"HISTORICAL_MANUAL_REVIEW"}});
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
