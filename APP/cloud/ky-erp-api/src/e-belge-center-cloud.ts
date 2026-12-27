// @ts-nocheck
import type { Context, Hono } from "hono";
import { analyzeAccountingDocument, accountingDocumentIntelligenceStatus } from "./accounting-document-intelligence";
import { postAccountingDocumentAtomic, readAccountingPostingEvidence } from "./accounting-document-posting-atomic";
import { postPhysicalReceipt, postPhysicalCostLink, reconcileProvisionalReceipt, readPhysicalDocumentStatus } from "./accounting-physical-journal";
import { claimEBelgeFinalization, reclaimEBelgeFinalization, markEBelgeFinalization } from "./e-belge-finalize-guard";
import { getAuthenticatedUser } from "./auth-cloud";
import {registerOfficialZeroLineRepairRoutes,mayOfferZeroLineRepair} from "./e-belge-zero-line-route.ts";
import { verifyIsnetReadOnlySession } from "./isnet-runtime-v2";
import { processCloudArchiveJobs } from "./accounting-document-archive";
import { readFileHubAssetForMail } from "./file-hub-cloud-oauth";
import { requiredLotCoverageComplete, resolveAllocatedLotEvidence, sourceDocumentLot } from "./accounting-lot-allocation";
import { resolveProductLotPolicy, normalizeLotNo } from "./accounting-lot-reconciliation-core";
import { recordBoyahanePhysicalReceipt, recordGenericPhysicalReceipt } from "./accounting-physical-receipt";
import { reconcileEBelgeInvoice } from "./e-belge-match-engine";
import { readReconciliationCandidates } from "./e-belge-reconciliation-candidates.ts";
import { readMatchJob,startMatchJob,stepMatchJob,closeReviewedMatchJob } from "./e-belge-reconciliation-job.ts";
import { canManageOwnCompanyStorage } from "./file-hub-company-owner-access.ts";
import { chooseCanonicalDocumentModels, archiveDocumentIdentity } from "./e-belge-document-automation.ts";
import { parseCanonicalEBelgeUbl } from "./e-belge-ubl";
import {officeXmlReviewReasons} from "./isnet-intake-xml-diagnostic.ts";
import {officeFenceCondition} from "./isnet-office-coordinator.ts";
import {officePairSha,verifyStrictPdfIdentity,type StrictPairCommit} from "./isnet-office-strict-pair.ts";
import {readSingleElectricityLateFee} from "./e-belge-electricity-fee-proof.ts";
import {validateOfficeArchiveXml} from "./isnet-office-archive-identity.ts";
import {officePdfPendingCode,verifyOfficeIntakePdfReadback,type OfficePdfPendingCode} from "./isnet-office-intake-pdf.ts";
import {documentStart,documentDateScope,documentDateSql,enforceIntakeDay,driveArchiveAssetSql,isDriveArchiveAsset} from "./e-belge-document-period.ts";
import { explicitEBelgeDirection, resolveManualEBelgeDirection } from "./e-belge-direction";
import { eBelgeProductRouting, getEBelgeProduct, getEBelgeSupplierProfile, matchEBelgeProduct, resolveEBelgeExpenseCategory, validateEBelgeChemicalReceipt } from "./e-belge-product-store";
import { chooseExactCompanyByTax, verifiedContactEmail, verifiedContactPhone } from "./e-belge-company-identity.ts";
import { archivedRenTarget, repairArchivedRenOriginal } from "./e-belge-archived-ren-repair.ts";
import { createVerifiedKozbeyAmb, readKozbeyAutoInvoiceItems } from "./kozbey-incoming-policy.ts";
import { createNoLotSupplierCatalogItem,readSupplierCatalogSource } from "./supplier-no-lot-catalog.ts";
import { persistedSupplierLotPolicy } from "./supplier-lot-preference.ts";
import { KOZBEY, kozInbound } from "./kozbey-xml-catalog-core.ts";
import { verifiedXmlPartyRecoveryDecision } from "./e-belge-xml-party-recovery";
import { dispatchRequirement } from "./e-belge-dispatch-policy";
import { findExistingDocument,attachCanonicalOriginal,originalPresentSql,expenseApprovalSql,expenseRecoverySql,modelFollowupSql,isModelFollowup } from "./e-belge-document-integrity.ts";
import { eBelgePoolOrderBy } from "./e-belge-pool-sort";
import {poolDocumentFamily,poolFamilyStatsSql,financialInvoiceSql,dispatchTypeSql} from "./e-belge-pool-family";
import {readReviewOwner, reviewWhereSql, reviewCountSql, issueOwner, boyahaneReviewSql} from "./e-belge-review-ownership.ts";
import { companyBrowserSql, companyBrowserProjection } from "./company-document-browser-read.ts";
import { accountingAccess,accountingTenantReadAllowed } from "./accounting-access-policy";
import { registerEBelgeDraftRoutes, operatorAccess, operatorReadReady } from "./e-belge-draft-routes";
import {normalizedEttn,normalizedTax,normalizedIssueDate,compareIncomingDispatchIdentity,equalSourceLines,incomingDispatchKey} from "./e-belge-incoming-dispatch-identity.ts";

type AppEnv = { Bindings: Cloudflare.Env; Variables: { requestId: string } };
type Row = Record<string, any>;
const text=(v:unknown)=>v==null?"":String(v).trim();
const upper=(v:unknown)=>text(v).toLocaleUpperCase("tr-TR");
const now=()=>new Date().toISOString();
const numberValue=(v:unknown)=>{const n=Number(v??0);return Number.isFinite(n)?n:0};
const slugOf=(c:Context<AppEnv>,b:Row={})=>text(b.mainCompanySlug||b.main_company_slug||b.mainCompanyId||c.req.query("mainCompanySlug")||c.req.query("mainCompanyId")||c.req.header("X-KYERP-Tenant-Slug"));
const error=(code:string,message:string,details?:unknown)=>({ok:false,error:{code,message,...(details===undefined?{}:{details})}});
const normalize=(v:unknown)=>upper(v).replace(/İ/g,"I").replace(/ı/g,"I").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^A-Z0-9]+/g," ").replace(/\s+/g," ").trim();
const cleanTax=(v:unknown)=>text(v).replace(/\D/g,"");
const safeJson=(v:unknown)=>{if(v&&typeof v==="object"&&!Array.isArray(v))return v as Row;if(typeof v!=="string"||!v.trim())return{};try{const p=JSON.parse(v);return p&&typeof p==="object"&&!Array.isArray(p)?p:{}}catch{return{}}};
const safeArray=(v:unknown)=>{if(Array.isArray(v))return v;if(typeof v!=="string"||!v.trim())return[];try{const p=JSON.parse(v);return Array.isArray(p)?p:[]}catch{return[]}};
const directionOf=(v:unknown)=>/OUT|GIDEN/i.test(upper(v))?"OUTGOING":"INCOMING";
function documentTypeOf(v:unknown,direction:string){const x=upper(v),d=upper(direction);if(/IRSALIYE|DISPATCH|DESPATCH/.test(x))return d==="OUTGOING"?"GIDEN_IRSALIYE":d==="INCOMING"?"GELEN_IRSALIYE":"IRSALIYE";if(/IADE|RETURN/.test(x))return d==="OUTGOING"?"GIDEN_IADE_FATURA":d==="INCOMING"?"GELEN_IADE_FATURA":"IADE_FATURA";if(/ARSIV/.test(x))return d==="OUTGOING"?"GIDEN_E_ARSIV":d==="INCOMING"?"GELEN_E_ARSIV":"E_ARSIV";return d==="OUTGOING"?"GIDEN_FATURA":d==="INCOMING"?"GELEN_FATURA":"FATURA"}
const isInvoice=(v:unknown)=>/FATURA|INVOICE|ARSIV|IADE/.test(upper(v));
const isDispatch=(v:unknown)=>/IRSALIYE|DISPATCH|DESPATCH/.test(upper(v));
const allowedExt=new Set(["XML","PDF","JPG","JPEG","PNG","WEBP","BMP","TIFF","TIF"]);
const safePageInt=(value:unknown,fallback:number,max:number)=>{const n=Number(value);return Number.isSafeInteger(n)&&n>=1&&n<=max?n:fallback};
const validDate=(value:string)=>/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)&&!Number.isNaN(Date.parse(`${value}T00:00:00Z`))&&new Date(`${value}T00:00:00Z`).toISOString().slice(0,10)===value;
const MAX_FILES=20,MAX_FILE_BYTES=20*1024*1024,MAX_REQUEST_BYTES=80*1024*1024;

const columnsCache=new Map<string,Set<string>>();
async function columns(c:Context<AppEnv>,table:string){if(columnsCache.has(table))return columnsCache.get(table)!;try{const r=await c.env.DB.prepare(`PRAGMA table_info("${table.replace(/"/g,'""')}")`).all<Row>();const set=new Set((r.results||[]).map(x=>text(x.name)));columnsCache.set(table,set);return set}catch{return new Set<string>()}}
async function tableExists(c:Context<AppEnv>,table:string){const r=await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=? LIMIT 1").bind(table).first<Row>();return Boolean(r?.name)}
async function insertDynamic(c:Context<AppEnv>,table:string,data:Row){if(!(await tableExists(c,table)))return false;const cols=await columns(c,table),entries=Object.entries(data).filter(([k,v])=>cols.has(k)&&v!==undefined);if(!entries.length)return false;await c.env.DB.prepare(`INSERT INTO "${table}" (${entries.map(([k])=>`"${k}"`).join(",")}) VALUES (${entries.map(()=>"?").join(",")})`).bind(...entries.map(([,v])=>typeof v==="object"&&v!==null?JSON.stringify(v):v)).run();return true}

async function mainCompanyIdentity(c:Context<AppEnv>,slug:string){
  const canonicalNames=slug==="mecit-hakan"?["Hakan Emprime","Mecit Hakan Gürsu","Mecit Hakan Gursu","Mecit Hakan"]:[];
  const cols=await columns(c,"main_companies");
  if(!cols.size)return{names:[...canonicalNames,slug],taxNos:[],address:""};
  const wanted=["name","legal_name","title","tax_number","address"].filter(key=>cols.has(key));
  const selected=wanted.length?wanted.map(key=>`"${key}"`).join(","):"slug";
  const row=await c.env.DB.prepare(`SELECT ${selected} FROM main_companies WHERE slug=? LIMIT 1`).bind(slug).first<Row>().catch(()=>null);
  const names=[...canonicalNames,text(row?.name),text(row?.legal_name),text(row?.title),slug.replace(/[-_]+/g," ")].filter(Boolean);
  const taxNos=[cleanTax(row?.tax_number)].filter(Boolean);
  return{names:[...new Set(names)],taxNos:[...new Set(taxNos)],address:text(row?.address)};
}

async function resolveManualDirection(c:Context<AppEnv>,slug:string,requested:unknown,parsed:Row,kind:string){
  const owner=await mainCompanyIdentity(c,slug);
  const result=resolveManualEBelgeDirection({requestedDirection:requested,owner,supplier:{name:parsed.supplierName||parsed.partyName,taxNo:parsed.supplierTaxNo||parsed.partyTaxNo},customer:{name:parsed.customerName,taxNo:parsed.customerTaxNo},documentNo:parsed.documentNo});
  const direction=result.direction;
  const raw=safeJson(parsed.rawMetadata),contact=safeJson(direction==="OUTGOING"?raw.customerDetails:raw.supplierDetails);return{...parsed,direction,documentType:documentTypeOf(kind,direction),partyName:result.counterpartyName||text(parsed.partyName),partyTaxNo:result.counterpartyTaxNo||cleanTax(parsed.partyTaxNo),directionNeedsReview:!result.resolved,directionResolution:{basis:result.basis,confidence:result.confidence,supplierOwn:result.supplierOwn,customerOwn:result.customerOwn},rawMetadata:{...raw,partyAddress:text(contact.address),partyPhone:text(contact.phone),partyEmail:text(contact.email),partyTaxOffice:text(contact.taxOffice)}};
}

async function addIssue(c:Context<AppEnv>,slug:string,documentId:string,code:string,message:string,severity="WARNING",field=""){const existing=await c.env.DB.prepare(`SELECT id,is_resolved FROM accounting_document_issues WHERE main_company_slug=? AND document_id=? AND issue_code=? ORDER BY created_at DESC LIMIT 1`).bind(slug,documentId,code).first<Row>();if(existing){await c.env.DB.prepare(`UPDATE accounting_document_issues SET severity=?,field_name=?,message=?,is_resolved=0,resolved_at=NULL WHERE id=? AND main_company_slug=? AND document_id=?`).bind(severity,field||null,message,existing.id,slug,documentId).run();return}await c.env.DB.prepare(`INSERT INTO accounting_document_issues(id,main_company_slug,document_id,issue_code,severity,field_name,message,is_resolved,created_at) VALUES(?,?,?,?,?,?,?,0,?)`).bind(crypto.randomUUID(),slug,documentId,code,severity,field||null,message,now()).run()}
async function resolveIssues(c:Context<AppEnv>,slug:string,documentId:string,codes:string[]){if(!codes.length)return;const placeholders=codes.map(()=>"?").join(",");await c.env.DB.prepare(`UPDATE accounting_document_issues SET is_resolved=1,resolved_at=? WHERE main_company_slug=? AND document_id=? AND is_resolved=0 AND issue_code IN (${placeholders})`).bind(now(),slug,documentId,...codes).run()}
async function matchCompany(c:Context<AppEnv>,slug:string,name:string,taxNo:string){
  const tax=cleanTax(taxNo);
  // Legal identity is VKN/TCKN + tenant. A name/alias alone cannot establish
  // a financial counterparty; old aliases remain suggestions for manual review.
  if(!/^[0-9]{10,11}$/.test(tax))
    return{companyId:"",companyName:name,status:"TAX_REVIEW_REQUIRED",confidence:0};
  const candidates=(await c.env.DB.prepare(`SELECT id,name,tax_no FROM companies
     WHERE main_company_slug=? AND deleted_at IS NULL
       AND REPLACE(REPLACE(COALESCE(tax_no,''),' ',''),'-','')=? LIMIT 3`)
    .bind(slug,tax).all<Row>()).results||[];
  const chosen=chooseExactCompanyByTax(candidates,tax);
  if(chosen.company)return{companyId:text(chosen.company.id),companyName:text(chosen.company.name),status:"AUTO_MATCHED_VKN",confidence:1};
  return{companyId:"",companyName:name,status:chosen.status,confidence:0};
}
async function saveCompanyAlias(c:Context<AppEnv>,slug:string,companyId:string,rawName:string){
  const name=text(rawName),normalized=normalize(name);
  if(!companyId||!name||!normalized||!(await tableExists(c,"company_aliases")))return false;
  const existing=await c.env.DB.prepare("SELECT id,company_id FROM company_aliases WHERE main_company_slug=? AND normalized_name=? LIMIT 1").bind(slug,normalized).first<Row>();
  if(existing&&text(existing.company_id)!==companyId)throw Object.assign(new Error("Bu firma aliası başka bir firma kartına bağlı."),{code:"COMPANY_ALIAS_CONFLICT"});
  const ts=now(),cols=await columns(c,"company_aliases");
  if(existing){const values:Row={company_id:companyId,raw_name:name,is_active:1,deleted_at:null,updated_at:ts};const entries=Object.entries(values).filter(([key])=>cols.has(key));await c.env.DB.prepare(`UPDATE company_aliases SET ${entries.map(([key])=>`"${key}"=?`).join(",")} WHERE id=? AND main_company_slug=?`).bind(...entries.map(([,value])=>value),existing.id,slug).run();return true}
  return insertDynamic(c,"company_aliases",{id:crypto.randomUUID(),main_company_slug:slug,company_id:companyId,raw_name:name,normalized_name:normalized,is_active:1,source:"E_BELGE",created_at:ts,updated_at:ts});
}
async function productMatch(c:Context<AppEnv>,slug:string,line:Row,companyId=""){return matchEBelgeProduct(c,slug,line,companyId)}
function productRouting(product:Row|null,line:Row,supplierProfile:Row={}){return eBelgeProductRouting(product,line,supplierProfile)}
function supplierLotSnapshot(doc:Row|undefined){
  const profile=safeJson(safeJson(doc?.raw_metadata).supplierProfile);
  return profile.supplierLotCompanyId===doc?.party_company_id&&profile.supplierLotTaxNo===doc?.party_tax_no?profile:{};
}

async function scopedKozbeyDocumentProfile(c:Context<AppEnv>,slug:string,doc:Row){
  if(slug!==KOZBEY.tenant||doc.party_company_id!==KOZBEY.companyId||doc.party_tax_no!==KOZBEY.tax||doc.direction!=="INCOMING")return null;
  const profile=await getEBelgeSupplierProfile(c,slug,KOZBEY.companyId);
  return kozInbound({documentDirection:doc.direction,documentPartyTaxNo:doc.party_tax_no},profile)?profile:null;
}


async function rerouteDocumentLines(c:Context<AppEnv>,slug:string,documentId:string,companyId:string){
  const [supplierProfile,doc]=await Promise.all([
    getEBelgeSupplierProfile(c,slug,companyId),
    c.env.DB.prepare(`SELECT document_type,direction,party_company_id,party_tax_no,raw_metadata FROM accounting_documents WHERE id=? AND main_company_slug=? LIMIT 1`).bind(documentId,slug).first<Row>(),
  ]);
  const lines=(await c.env.DB.prepare(`SELECT * FROM accounting_document_lines WHERE main_company_slug=? AND document_id=? ORDER BY line_no`).bind(slug,documentId).all<Row>()).results||[];
  const lotAtIngest=supplierLotSnapshot(doc).supplierLotMode;
  const scopedSupplierProfile={...supplierProfile,lotTrackingPreference:lotAtIngest||"DEFAULT"};

  await resolveIssues(c,slug,documentId,["PRODUCT_UNMATCHED","LOT_REQUIRED","LOT_CONFLICT"]);
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    let product=text(line.product_id)?await getEBelgeProduct(c,slug,text(line.product_id)):null;
    const match=product?{productId:text(product.id),product,status:"EXISTING",source:"EXISTING"}:await productMatch(c,slug,(supplierProfile.kozbeyNoLotVerified||["TRACK","NO_TRACK"].includes(lotAtIngest))?{...line,productCode:line.product_code,supplierProductCode:line.supplier_product_code}:line,companyId);
    if(!product&&match.product)product=match.product;
    const routing=productRouting(product,{...line,documentDirection:doc?.direction,documentPartyTaxNo:doc?.party_tax_no},scopedSupplierProfile);
    const lotPolicy=routing.kozbeyNoLot?"NONE":routing.supplierLotPolicy||resolveProductLotPolicy(product,routing.routing);
    const expense=await resolveEBelgeExpenseCategory(c,slug,{companyId,productId:match.productId||text(line.product_id),description:text(line.description),fallbackId:routing.expenseCategoryId,fallbackName:routing.expenseCategoryName});
    const previous=safeJson(line.raw_metadata),sourceLot=sourceDocumentLot(previous,isDispatch(doc?.document_type)?"DISPATCH":"INVOICE");
    const raw={...previous,productMatchSource:match.source,productMatchStatus:match.status,productMatchNote:text(match.matchNote),packageReviewRequired:previous.packageReviewRequired===true||match.packageReviewRequired===true,routingType:routing.routing,chemical:routing.chemical,...(routing.kozbeyNoLot?{chemicalComplianceReview:routing.chemicalComplianceReview,kozbeyNoLot:true}:{}),...(routing.supplierLotMode?{supplierLotMode:routing.supplierLotMode,supplierLotScope:"FIRMA_KARTI_V1",chemicalComplianceReview:routing.chemicalComplianceReview}:{}),lotPolicy,lotRequired:lotPolicy==="REQUIRED",invoiceLotNo:isInvoice(doc?.document_type)?sourceLot:text(previous.invoiceLotNo),dispatchLotNo:isDispatch(doc?.document_type)?sourceLot:text(previous.dispatchLotNo),expenseCategoryId:expense?.categoryId||routing.expenseCategoryId||null,expenseCategoryName:expense?.categoryName||routing.expenseCategoryName||null,expenseCategorySource:expense?.source||null,expenseRuleId:expense?.ruleId||null,warehouse:routing.warehouse||null};
    await c.env.DB.prepare(`UPDATE accounting_document_lines SET product_id=?,match_status=?,match_confidence=?,unit_code=COALESCE(NULLIF(unit_code,''),?),raw_metadata=?,updated_at=? WHERE id=? AND main_company_slug=? AND document_id=?`).bind(match.productId||null,match.productId?(text(line.product_id)?"MANUAL":"AUTO_MATCHED"):"UNMATCHED",match.productId?1:0,routing.defaultUnit||null,JSON.stringify(raw),now(),line.id,slug,documentId).run();
    if(!match.productId&&routing.routing!=="EXPENSE")await addIssue(c,slug,documentId,"PRODUCT_UNMATCHED",`${text(line.description)||`Kalem ${i+1}`} stok/Boyahane kalemi; ürün kartıyla eşleşmeden LOT/stok akışına alınamaz.`,"ERROR","lines");
  }
  return{lineCount:lines.length,supplierProfile};
}

// XML-only supplier/customer card bootstrap. Never overwrites an existing manual setting.
async function ensureOfficialXmlCompany(c:Context<AppEnv>,slug:string,p:Row){
  const raw=safeJson(p.rawMetadata),tax=cleanTax(p.partyTaxNo),name=text(p.partyName);
  if(raw.ublVerified!==true||p.directionNeedsReview===true||!["INCOMING","OUTGOING"].includes(upper(p.direction))||
     !/^[0-9]{10,11}$/.test(tax)||!name||name.length>240)return null;
  const byTaxRows=(await c.env.DB.prepare(`SELECT id,name,tax_no FROM companies WHERE main_company_slug=?
    AND deleted_at IS NULL AND REPLACE(REPLACE(COALESCE(tax_no,''),' ',''),'-','')=? LIMIT 3`)
    .bind(slug,tax).all<Row>()).results||[];
  const existing=chooseExactCompanyByTax(byTaxRows,tax);
  if(existing.status==="DUPLICATE_VKN_REVIEW")return null;
  const partyEmail=verifiedContactEmail(raw.partyEmail),partyPhone=verifiedContactPhone(raw.partyPhone);
  if(existing.company?.id){
    // Existing manual company fields are authoritative. Only fill blank contact fields.
    await c.env.DB.prepare(`UPDATE companies SET
        address=COALESCE(NULLIF(TRIM(address),''),?),
        phone=COALESCE(NULLIF(TRIM(phone),''),?),
        email=COALESCE(NULLIF(TRIM(email),''),?),
        tax_office=COALESCE(NULLIF(TRIM(tax_office),''),?)
       WHERE id=? AND main_company_slug=? AND deleted_at IS NULL`)
      .bind(text(raw.partyAddress).slice(0,500)||null,partyPhone||null,
        partyEmail||null,text(raw.partyTaxOffice).slice(0,120)||null,
        text(existing.company.id),slug).run();
    return{id:text(existing.company.id),created:false};
  }
  const key=normalize(name);
  const collision=await c.env.DB.prepare("SELECT id,tax_no FROM companies WHERE main_company_slug=? AND deleted_at IS NULL AND (normalized_name=? OR UPPER(name)=UPPER(?)) LIMIT 2")
    .bind(slug,key,name).all<Row>();
  if((collision.results||[]).length)return null; // Different VKN/name collision → manual review.
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(slug+":"+tax));
  const h=Array.from(new Uint8Array(digest)).slice(0,16).map(v=>v.toString(16).padStart(2,"0")).join("");
  const id=`${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
  const outgoing=upper(p.direction)==="OUTGOING",role=outgoing?"CUSTOMER":"SUPPLIER",ts=now();
  await c.env.DB.prepare(`INSERT OR IGNORE INTO companies
    (id,main_company_slug,name,normalized_name,company_type,type,tax_no,tax_office,phone,email,address,
     current_balance,opening_balance,default_record_type,is_active,supplier_debt_tracking,
     customer_receivable_tracking,payment_mode,vat_tracking_enabled,created_at,updated_at,deleted_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,0,0,'RESMI',1,0,?,? ,1,?,?,NULL)`)
    .bind(id,slug,name,key,role,role,tax,text(raw.partyTaxOffice)||null,partyPhone||null,
      partyEmail||null,text(raw.partyAddress)||null,outgoing?1:0,outgoing?"CREDIT":"CASH",ts,ts).run();
  const actual=await c.env.DB.prepare("SELECT id FROM companies WHERE id=? AND main_company_slug=? AND deleted_at IS NULL").bind(id,slug).first<Row>();
  return actual?.id?{id:text(actual.id),created:true}:null;
}

async function linkDocumentCanonicalModels(c:Context<AppEnv>,slug:string,documentId:string,fileName:string){
  const doc=await c.env.DB.prepare("SELECT id,raw_metadata,document_type,direction,document_no,party_company_id,posted_at FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1").bind(documentId,slug).first<Row>();
  if(!doc||doc.posted_at||upper(doc.direction)!=="OUTGOING"||!(isInvoice(doc.document_type)||isDispatch(doc.document_type)))return;
  const [lines,models]=await Promise.all([
    c.env.DB.prepare("SELECT id,description,raw_metadata FROM accounting_document_lines WHERE main_company_slug=? AND document_id=? ORDER BY line_no").bind(slug,documentId).all<Row>(),
    c.env.DB.prepare("SELECT id,model_name,model_code,company_id,customer_id,deleted_at FROM model_records WHERE main_company_slug=? AND deleted_at IS NULL LIMIT 10000").bind(slug).all<Row>(),
  ]);
  const list=lines.results||[],current=safeJson(doc.raw_metadata);
  const result=chooseCanonicalDocumentModels({models:models.results||[],lines:list,fileName,
    documentNo:text(doc.document_no),companyId:text(doc.party_company_id),
    explicitModelName:text(current.modelName||current.modelAdi||current.documentModelName),documentNote:text(current.documentNote)});
  if(result.status==="CONFLICT"||result.status==="AMBIGUOUS"){
    await addIssue(c,slug,documentId,"MODEL_MATCH_REVIEW","Belge model adı birden fazla kartla eşleşti veya kalemlerle çelişti.","ERROR","model");
    return;
  }
  if(!result.modelId&&!result.models.some((m:any)=>m.id)){
    if(result.fileHint||archiveDocumentIdentity(fileName))await addIssue(c,slug,documentId,"MODEL_NOT_FOUND","DDM/HKN belgesi için dosya veya kalemlerden tek ve kesin model kartı bulunamadı.","WARNING","model");
    return;
  }
  const ts=now();
  for(let i=0;i<list.length;i++){
    const m=result.models[i];if(!m?.id)continue;
    await c.env.DB.prepare("UPDATE accounting_document_lines SET raw_metadata=?,updated_at=? WHERE id=? AND main_company_slug=? AND document_id=?")
      .bind(JSON.stringify({...safeJson(list[i].raw_metadata),modelId:m.id,modelName:m.name,modelMatchSource:m.source}),ts,list[i].id,slug,documentId).run();
  }
  await c.env.DB.prepare("UPDATE accounting_documents SET raw_metadata=?,updated_at=? WHERE id=? AND main_company_slug=? AND posted_at IS NULL")
    .bind(JSON.stringify({...current,modelId:result.modelId||null,modelName:result.modelName||null,
      modelMatchStatus:result.status,modelIds:[...new Set(result.models.map((m:any)=>m.id).filter(Boolean))],
      fileModelHint:result.fileHint}),ts,documentId,slug).run();
  await resolveIssues(c,slug,documentId,["MODEL_NOT_FOUND","MODEL_MATCH_REVIEW"]);
}

async function stageFile(c:Context<AppEnv>,slug:string,file:File){const id=crypto.randomUUID(),ts=now(),safe=file.name.replace(/[^A-Za-z0-9._ÇĞİÖŞÜçğıöşü -]+/g,"_").slice(0,160),key=`accounting-intake/${slug}/${id}/${safe}`;await c.env.FILES.put(key,await file.arrayBuffer(),{httpMetadata:{contentType:file.type||"application/octet-stream"},customMetadata:{purpose:"TEMP_ACCOUNTING_INTAKE",originalName:file.name}});const ext=(file.name.split(".").pop()||"").toUpperCase();await c.env.DB.prepare(`INSERT INTO file_hub_assets(id,main_company_slug,logical_key,file_name,extension,mime_type,size_bytes,status,source_type,preview_status,preview_storage_key,metadata,first_seen_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'AVAILABLE','ACCOUNTING_STAGING','READY',?,?,?,?,?,?)`).bind(id,slug,`accounting-staging:${id}`,file.name,ext,file.type||null,file.size,key,JSON.stringify({temporary:true,requiresCanonicalArchive:true,eBelge:true}),ts,ts,ts,ts).run();return{id,key,ext,fileName:file.name}}
async function linkFile(c:Context<AppEnv>,slug:string,assetId:string,documentId:string,relationType:string){await c.env.DB.prepare(`INSERT OR IGNORE INTO file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,is_primary,confidence,source,metadata,created_at,updated_at) VALUES(?,?,?,?,?,?,1,1,'E_BELGE','{}',?,?)`).bind(crypto.randomUUID(),slug,assetId,"DOCUMENT",documentId,relationType,now(),now()).run()}
async function queueArchive(c:Context<AppEnv>,slug:string,documentId:string,assetId:string,documentType:string){await c.env.DB.prepare(`INSERT OR IGNORE INTO accounting_document_archive_jobs(id,main_company_slug,document_id,file_asset_id,purpose_code,status,attempts,created_at,updated_at) VALUES(?,?,?,?,?,'PENDING',0,?,?)`).bind(crypto.randomUUID(),slug,documentId,assetId,isDispatch(documentType)?"DELIVERY_NOTE":"INVOICE",now(),now()).run();await addIssue(c,slug,documentId,"CANONICAL_ARCHIVE_PENDING","Belge File Hub ana arşivine aktarım kuyruğunda.","INFO","file_asset_id")}
// Incoming dispatches require scope, issuer and recipient evidence, not sender email.
const incomingDispatch=(p:Row)=>upper(p.direction)==="INCOMING"&&isDispatch(p.documentType||p.document_type);
function sourceIdentity(slug:string,p:Row){
 const raw=safeJson(p.rawMetadata||p.raw_metadata),prior=safeJson(raw.earlySource);
 return {tenant:slug,issuerTax:normalizedTax(p.supplierTaxNo||raw.supplierTaxNo||prior.issuerTax||p.partyTaxNo||p.party_tax_no),recipientTax:normalizedTax(p.customerTaxNo||raw.customerTaxNo||prior.recipientTax),documentNo:text(p.documentNo||p.document_no),issueDate:normalizedIssueDate(p.issueDate||p.issue_date),ettn:normalizedEttn(p.uuid),direction:upper(p.direction),kind:isDispatch(p.documentType||p.document_type)?"DISPATCH":"OTHER"};
}
async function incomingDispatchDuplicate(c:Context<AppEnv>,slug:string,p:Row){
 const identity=sourceIdentity(slug,p),id=identity.ettn,no=identity.documentNo,tax=identity.issuerTax,date=identity.issueDate;
 const found=(await c.env.DB.prepare(`SELECT * FROM accounting_documents WHERE main_company_slug=? AND deleted_at IS NULL AND COALESCE(record_scope,'OFFICIAL')='OFFICIAL' AND
   ((?<>'' AND UPPER(TRIM(COALESCE(uuid,'')))=?) OR
    (?<>'' AND ?<>'' AND ?<>'' AND direction='INCOMING' AND (document_type LIKE '%IRSALIYE%' OR document_type LIKE '%DISPATCH%' OR document_type LIKE '%DESPATCH%') AND UPPER(TRIM(document_no))=UPPER(?) AND REPLACE(REPLACE(TRIM(party_tax_no),' ',''),'-','')=? AND issue_date=?)
    OR (?<>'' AND ?<>'' AND provider_type=? AND provider_document_id=?)) LIMIT 3`).bind(slug,id,id,no,tax,date,no,tax,date,text(p.providerType),text(p.providerDocumentId),upper(p.providerType),text(p.providerDocumentId)).all<Row>()).results||[];
 if(found.some(x=>!incomingDispatch(x)))throw Object.assign(new Error("ETTN veya sağlayıcı kimliği farklı belge türünde kayıtlı; otomatik aktarım durduruldu."),{code:"SOURCE_SCOPE_CONFLICT"});
 if(found.length>1)throw Object.assign(new Error("Birden fazla eski irsaliye aynı kimliğe aday; otomatik işlem durduruldu."),{code:"SOURCE_IDENTITY_AMBIGUOUS"});
 return found[0]||null;
}
async function reconcileEarlyDispatchFile(c:Context<AppEnv>,slug:string,doc:Row,p:Row,asset:Row){
 if(!incomingDispatch(doc))throw Object.assign(new Error("Kaynak belge kapsamı uyuşmuyor."),{code:"SOURCE_SCOPE_CONFLICT"});
 const old=sourceIdentity(slug,doc),next=sourceIdentity(slug,p),identity=compareIncomingDispatchIdentity(old,next);
 const owner=await mainCompanyIdentity(c,slug);
 const knownRecipient=owner.taxNos.includes(next.recipientTax)&&owner.taxNos.includes(old.recipientTax);
 const lines=(await c.env.DB.prepare("SELECT * FROM accounting_document_lines WHERE main_company_slug=? AND document_id=? ORDER BY line_no").bind(slug,doc.id).all<Row>()).results||[];
 const sameLines=equalSourceLines(lines,p.lines);
 const isXml=asset.ext==="XML",verifiedXml=isXml&&safeJson(p.rawMetadata).ublVerified===true&&p.directionNeedsReview!==true;
 const locked=Boolean(doc.posted_at)||["FINALIZING","FINALIZE_RETRY","APPROVED","POSTED"].includes(upper(doc.status));
 const existingXml=Boolean(doc.xml_file_asset_id);
 if(identity==="SAME_ETTN"&&knownRecipient&&sameLines&&(!isXml||verifiedXml)&&(!locked||existingXml)){
   if(isXml&&!existingXml){
     const raw={...safeJson(doc.raw_metadata),...safeJson(p.rawMetadata),earlySource:{...old,state:"XML_MATCHED",verifiedAt:now()}};
     const changed=await c.env.DB.prepare(`UPDATE accounting_documents SET uuid=?,provider_type=?,provider_document_id=COALESCE(?,provider_document_id),raw_metadata=?,xml_file_asset_id=?,updated_at=? WHERE main_company_slug=? AND id=? AND updated_at=? AND posted_at IS NULL AND status NOT IN ('FINALIZING','FINALIZE_RETRY','APPROVED','POSTED') AND xml_file_asset_id IS NULL`).bind(next.ettn,upper(p.providerType)||upper(doc.provider_type)||"MANUAL",text(p.providerDocumentId)||null,JSON.stringify(raw),asset.id,now(),slug,doc.id,doc.updated_at).run();
     if(changed.meta.changes!==1)throw Object.assign(new Error("Belge eşzamanlı değişti; tekrar işlem yapmadan kaydı kontrol edin."),{code:"SOURCE_VERSION_CONFLICT"});
     await resolveIssues(c,slug,doc.id,["EARLY_DISPATCH_XML_PENDING"]);
     doc={...doc,xml_file_asset_id:asset.id,raw_metadata:JSON.stringify(raw)};
   }
   return attachDuplicateFile(c,slug,doc,asset);
 }
 // Preserve conflicting bytes as evidence, never overwrite existing original XML or quantities.
 await c.env.DB.prepare("INSERT OR IGNORE INTO file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,is_primary,confidence,source,metadata,created_at,updated_at) VALUES(?,?,?,?,?,?,0,0,'E_BELGE','{}',?,?)").bind(crypto.randomUUID(),slug,asset.id,"DOCUMENT",doc.id,"SOURCE_REVIEW",now(),now()).run();
 await addIssue(c,slug,doc.id,"EARLY_DISPATCH_SOURCE_CONFLICT","İrsaliye kimliği, alıcısı, kalemleri veya resmî XML doğrulaması uyuşmadı. Yeni belge/tekrar kesim yapılmadı; kaynak mutabakatı gerekli.","ERROR","source");
 return {documentId:text(doc.id),duplicate:true,attached:"SOURCE_REVIEW",status:"REVIEW_REQUIRED",sourceConflict:true};
}
async function findDuplicate(c:Context<AppEnv>,slug:string,p:Row){return findExistingDocument(c.env.DB,slug,p)}
async function attachDuplicateFile(c:Context<AppEnv>,slug:string,doc:Row,asset:Row){
 const ext=upper(asset.ext);
 const originalId=ext==="XML"?text(doc.xml_file_asset_id):ext==="PDF"?text(doc.pdf_file_asset_id):"";
 if(originalId&&originalId!==text(asset.id)){
   const [old,next]=await Promise.all([readFileHubAssetForMail(c,slug,originalId,20*1024*1024),readFileHubAssetForMail(c,slug,text(asset.id),20*1024*1024)]);
   const sha=async(b:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),v=>v.toString(16).padStart(2,"0")).join("");
   if(old.bytes.byteLength!==next.bytes.byteLength||await sha(old.bytes)!==await sha(next.bytes))throw Object.assign(Error("Orijinal kaynak farklı; mevcut belge korundu."),{code:"DOCUMENT_ORIGINAL_LINK_REVIEW"});
   const proof=await c.env.DB.prepare("SELECT 1 ok FROM accounting_documents d WHERE d.id=? AND d.main_company_slug=? AND d.deleted_at IS NULL AND "+originalPresentSql(ext)).bind(doc.id,slug).first<Row>();if(!proof?.ok)throw Object.assign(Error("Mevcut orijinal bağı doğrulanamadı."),{code:"DOCUMENT_ORIGINAL_LINK_REVIEW"});
   return {documentId:text(doc.id),duplicate:true,attached:ext,alreadyIndexed:true};
 }
 if(ext==="XML"||ext==="PDF")await attachCanonicalOriginal(c.env.DB,slug,text(doc.id),text(asset.id),ext);
 else await linkFile(c,slug,asset.id,doc.id,ext||"ATTACHMENT");
 if(!asset.canonicalSource)await queueArchive(c,slug,doc.id,asset.id,doc.document_type);
 await linkDocumentCanonicalModels(c,slug,text(doc.id),text(asset.fileName));
 return{documentId:text(doc.id),duplicate:true,attached:ext};
}

async function createDocument(c:Context<AppEnv>,slug:string,p:Row,asset:Row,strictPdfAsset?:Row){
  const early=incomingDispatch(p);
  if(early){
    const identity=sourceIdentity(slug,p);
    // Normalize both channels before the existing unique UUID index participates.
    if(identity.ettn)p={...p,uuid:identity.ettn};
    const dupe=await incomingDispatchDuplicate(c,slug,p);
    if(dupe){if(strictPdfAsset)throw Error("INTAKE_STRICT_ALREADY_PRESENT");return reconcileEarlyDispatchFile(c,slug,dupe,p,asset);}
    const raw=safeJson(p.rawMetadata);
    const owner=await mainCompanyIdentity(c,slug);
    const verified=asset.ext==="XML"&&raw.ublVerified===true&&p.directionNeedsReview!==true&&owner.taxNos.includes(identity.recipientTax);
    p={...p,rawMetadata:{...raw,earlySource:{...identity,state:verified?"XML_VERIFIED":"XML_PENDING"}}};
  }else{
    const dupe=await findDuplicate(c,slug,p);if(dupe){if(strictPdfAsset)throw Error("INTAKE_STRICT_ALREADY_PRESENT");return attachDuplicateFile(c,slug,dupe,asset);}
  }
  const sourceKey=early?incomingDispatchKey(sourceIdentity(slug,p)):"";
  const stable=sourceKey?Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(sourceKey)))).slice(0,16).map(v=>v.toString(16).padStart(2,"0")).join(""):"";
  const id=stable?`${stable.slice(0,8)}-${stable.slice(8,12)}-5${stable.slice(13,16)}-a${stable.slice(17,20)}-${stable.slice(20,32)}`:crypto.randomUUID(),ts=now();if(!strictPdfAsset)await ensureOfficialXmlCompany(c,slug,p);const match=await matchCompany(c,slug,text(p.partyName),cleanTax(p.partyTaxNo)),confidence=numberValue(p.extractionConfidence),providerType=upper(p.providerType)||"MANUAL",sourceType=text(p.sourceType)||(asset.ext==="XML"?"XML_IMPORT":"AI_SCAN"),supplierProfile=await getEBelgeSupplierProfile(c,slug,match.companyId);
  const supplierLotMode=asset.ext==="XML"&&p.direction==="INCOMING"&&safeJson(p.rawMetadata).ublVerified===true&&p.directionNeedsReview!==true&&
    supplierProfile.lotEligibleSupplier===true&&supplierProfile.supplierTaxNo===p.partyTaxNo&&["TRACK","NO_TRACK"].includes(supplierProfile.lotTrackingPreference)?supplierProfile.lotTrackingPreference:"DEFAULT";
  const appliedSupplierProfile={...supplierProfile,lotTrackingPreference:supplierLotMode};
  const meta={...safeJson(p.rawMetadata),extractionConfidence:confidence,extractionQualityScore:numberValue(p.extractionQualityScore),extractor:p.extractor||null,extractorModel:p.extractorModel||null,needsManualReview:p.needsManualReview===true,manualReviewReasons:Array.isArray(p.manualReviewReasons)?p.manualReviewReasons:[],extractionDiscrepancies:Array.isArray(p.extractionDiscrepancies)?p.extractionDiscrepancies:[],supplierProfile:{isChemicalSupplier:supplierProfile.isChemicalSupplier===true,requireLot:supplierProfile.requireLot===true,...(supplierLotMode!=="DEFAULT"?{supplierLotMode,supplierLotCompanyId:match.companyId,supplierLotTaxNo:p.partyTaxNo}:{})}};
  await insertDynamic(c,"accounting_documents",{id,main_company_slug:slug,direction:p.direction,document_type:p.documentType,provider_type:providerType,provider_document_id:text(p.providerDocumentId)||null,source_type:sourceType,status:text(p.status)||"REVIEW_REQUIRED",record_scope:text(p.recordScope)||"OFFICIAL",document_no:text(p.documentNo)||null,uuid:text(p.uuid)||null,issue_date:text(p.issueDate)||null,due_date:text(p.dueDate)||null,currency:text(p.currency)||"TRY",party_company_id:match.companyId||null,party_name:text(p.partyName)||null,party_tax_no:cleanTax(p.partyTaxNo)||null,subtotal:numberValue(p.subtotal),tax_total:numberValue(p.taxTotal),discount_total:numberValue(p.discountTotal),payable_total:numberValue(p.payableTotal),file_asset_id:asset.id,xml_file_asset_id:asset.ext==="XML"?asset.id:null,pdf_file_asset_id:strictPdfAsset?.id||(asset.ext==="PDF"?asset.id:null),parser_version:text(p.parserVersion)||null,raw_metadata:meta,created_at:ts,updated_at:ts});
  const lines=Array.isArray(p.lines)?p.lines:[];
  const kozSource=supplierProfile.kozbeyNoLotVerified?await readKozbeyAutoInvoiceItems(c,slug,p,asset,match.companyId):null;
  const noLotSource=supplierLotMode==="NO_TRACK"&&!supplierProfile.kozbeyNoLotVerified
   ?await readSupplierCatalogSource(c,slug,p,asset,match.companyId):null;
  for(let i=0;i<lines.length;i++){
    const l=lines[i]; let pm=await productMatch(c,slug,l,match.companyId);
    if(!pm.product && pm.source==="NONE" && await createVerifiedKozbeyAmb(c,slug,kozSource,l))pm=await productMatch(c,slug,l,match.companyId);
    const currentLine={...l,documentDirection:p.direction,documentPartyTaxNo:p.partyTaxNo};
    let routing=productRouting(pm.product,currentLine,appliedSupplierProfile);
    if(noLotSource&&routing.supplierLotMode==="NO_TRACK"&&!routing.chemicalComplianceReview&&!pm.product&&pm.source==="NONE"&&
      await createNoLotSupplierCatalogItem(c,slug,noLotSource,l)){
      pm=await productMatch(c,slug,l,match.companyId);
      routing=productRouting(pm.product,currentLine,appliedSupplierProfile);
    }
    if((routing.supplierLotNeedsExactProduct&&pm.product&&pm.source!=="EXACT_CODE")||
      (routing.supplierLotMode==="NO_TRACK"&&pm.product&&!routing.chemicalComplianceReview&&routing.routing!=="CONSUMABLE")){
      pm={product:null,productId:"",source:"SUPPLIER_LOT_EXACT_PRODUCT_REQUIRED",status:"UNMATCHED"};
      routing=productRouting(null,currentLine,appliedSupplierProfile);
    }
    const lotPolicy=routing.kozbeyNoLot?"NONE":routing.supplierLotPolicy||resolveProductLotPolicy(pm.product,routing.routing),expense=await resolveEBelgeExpenseCategory(c,slug,{companyId:match.companyId,productId:pm.productId,description:text(l.description),fallbackId:routing.expenseCategoryId,fallbackName:routing.expenseCategoryName}),sourceLot=text(l.lotNo),raw={itemName:text(l.itemName),itemDescription:text(l.itemDescription),lineNote:text(l.lineNote),lotNo:sourceLot,invoiceLotNo:isInvoice(p.documentType)?sourceLot:"",dispatchLotNo:isDispatch(p.documentType)?sourceLot:"",productMatchSource:pm.source,routingType:routing.routing,chemical:routing.chemical,...(routing.kozbeyNoLot?{chemicalComplianceReview:routing.chemicalComplianceReview,kozbeyNoLot:true}:{}),...(routing.supplierLotMode?{supplierLotMode:routing.supplierLotMode,supplierLotScope:"FIRMA_KARTI_V1",chemicalComplianceReview:routing.chemicalComplianceReview}:{}),lotPolicy,lotRequired:lotPolicy==="REQUIRED",expenseCategoryId:expense?.categoryId||routing.expenseCategoryId||null,expenseCategoryName:expense?.categoryName||routing.expenseCategoryName||null,expenseCategorySource:expense?.source||null,expenseRuleId:expense?.ruleId||null,warehouse:routing.warehouse||null,extractionConfidence:l.extractionConfidence||null,packageWeightKg:numberValue(l.packageWeightKg),packageCount:numberValue(l.packageCount),calculatedKg:numberValue(l.calculatedKg),stockUnitReviewRequired:l.requiresStockUnitReview===true,packageReviewRequired:l.requiresStockUnitReview===true||pm.packageReviewRequired===true,packageReviewConfirmedAt:null,productIdentityNeedsReview:["AMBIGUOUS","PACKAGE_CONFLICT"].includes(text(pm.source))||pm.status==="AMBIGUOUS",productMatchNote:text(pm.matchNote),productMatchStatus:pm.status};
    await c.env.DB.prepare(`INSERT INTO accounting_document_lines(id,main_company_slug,document_id,line_no,product_id,product_code,supplier_product_code,description,quantity,unit_code,unit_price,discount_total,tax_rate,tax_amount,line_total,match_status,match_confidence,raw_metadata,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),slug,id,Number(l.lineNo||i+1),pm.productId||null,text(l.productCode)||null,text(l.supplierProductCode)||null,text(l.description)||null,numberValue(l.quantity),text(l.unitCode)||routing.defaultUnit||null,numberValue(l.unitPrice),numberValue(l.discountTotal),numberValue(l.taxRate),numberValue(l.taxAmount),numberValue(l.lineTotal),pm.productId?"AUTO_MATCHED":"UNMATCHED",pm.productId?1:0,JSON.stringify(raw),ts,ts).run();
    if(!pm.productId&&routing.routing!=="EXPENSE")await addIssue(c,slug,id,"PRODUCT_UNMATCHED",`${text(l.description)||`Kalem ${i+1}`} stok/Boyahane kalemi; ürün kartıyla eşleşmeden LOT/stok akışına alınamaz.`,"ERROR","lines");
    if(raw.productIdentityNeedsReview)await addIssue(c,slug,id,"PRODUCT_IDENTITY_REVIEW",
      `${text(l.description)||`Kalem ${i+1}`}: ürün kodu/adı veya 30/60 kg ambalajı çakışıyor; manuel kesin ürün seçimi zorunludur.`,"ERROR","lines");
    if(raw.packageReviewRequired&&["BOYAHANE","STOCK","CONSUMABLE"].includes(upper(routing.routing)))
      await addIssue(c,slug,id,"PACKAGE_STOCK_REVIEW_REQUIRED",
        `${text(l.description)||`Kalem ${i+1}`}: ${numberValue(raw.packageCount)} paket × ${numberValue(raw.packageWeightKg)} kg = ${numberValue(raw.calculatedKg)} kg karşılığı muhasebeci tarafından kontrol edilmelidir.`,"ERROR","lines");
  }
  if(safeJson(p.rawMetadata).incomingAccountingReview===true)await addIssue(c,slug,id,"INCOMING_ACCOUNTING_AMOUNTS_REVIEW","Alis faturasi tutar/KDV veya taraf kimligi kontrolu gerekli. Kesin kayit yapilmaz.","ERROR","amounts");
  if(!match.companyId)await addIssue(c,slug,id,"PARTY_UNMATCHED","Firma/cari otomatik eşleşmedi. Son onaydan önce cari seçin.","ERROR","party_company_id");
  if(early&&safeJson(safeJson(p.rawMetadata).earlySource).state==="XML_PENDING")await addIssue(c,slug,id,"EARLY_DISPATCH_XML_PENDING","Resmî XML ve alıcı/kalem mutabakatı bekleniyor. Kesin muhasebeleştirme kapalı.","ERROR","source");
  if(!lines.length)await addIssue(c,slug,id,"LINES_MISSING","Belge kalemleri bulunamadı veya okunamadı.","ERROR","lines");
  if(confidence>0&&confidence<.75)await addIssue(c,slug,id,"LOW_EXTRACTION_CONFIDENCE","Belge yapay zeka okuma güveni düşük; kritik alanları kontrol edin.","WARNING");
  if(p.needsManualReview===true)await addIssue(c,slug,id,"OCR_MANUAL_REVIEW_REQUIRED",`OCR sonuçları kritik alanlarda manuel kontrol gerektiriyor${Array.isArray(p.manualReviewReasons)&&p.manualReviewReasons.length?`: ${p.manualReviewReasons.join(", ")}`:"."}`,"ERROR","ocr");
  if(p.directionNeedsReview)await addIssue(c,slug,id,"DIRECTION_UNRESOLVED","Belgenin Hakan Emprime tarafına gelen mi giden mi olduğu otomatik doğrulanamadı. Ana firma VKN/ünvan eşleşmesini kontrol edin.","ERROR","direction");
  if(p.outgoingCounterpartyReview)await addIssue(c,slug,id,"OUTGOING_COUNTERPARTY_REVIEW","Giden tarama/PDF belgesinde alıcı müşteri kullanıcı tarafından doğrulanmalıdır.","ERROR","party_company_id");
  await linkFile(c,slug,asset.id,id,asset.ext);
  if(strictPdfAsset){
   await linkFile(c,slug,strictPdfAsset.id,id,"PDF");
   // Controlled import stops at the canonical pool. No auto-cari, model,
   // dispatch reconciliation, posting or external archive worker is invoked.
   await addIssue(c,slug,id,"CANONICAL_ARCHIVE_PENDING","Original pair verified; external archive requires separate approval.","INFO","file_asset_id");
  }else{
   if(!asset.canonicalSource)await queueArchive(c,slug,id,asset.id,p.documentType);
   await linkDocumentCanonicalModels(c,slug,id,text(asset.fileName));if(isDispatch(p.documentType))await autoReconcileInvoicesAfterDispatch(c,slug,id);
  }
  return{documentId:id,duplicate:false,status:"REVIEW_REQUIRED"};
}


/** Strict, independently verified office XML -> existing canonical document engine.
 * Archive remains the existing separate per-file queue. No Drive scan on intake.
 * A partially committed source stays explicitly blocked from financial finalization.
 */
// Never expose raw DB/provider messages in an operator receipt. The stage
// distinguishes actual staging/registration faults from document identity.
async function officeIntakeStage(code:string,run:()=>Promise<any>){
 try{return await run()}catch(e){const v=e as {code?:string;message?:string};if(typeof v?.code==="string"&&/^(?:INTAKE|DOCUMENT|UBL|MAIL|ARCHIVE)_[A-Z0-9_]{1,60}$/.test(v.code))throw e;
 throw Object.assign(Error(code),{code});}
}
async function stageOfficeOriginal(c:Context<AppEnv>,slug:string,ettn:string,no:string,ext:"XML"|"PDF",bytes:ArrayBuffer){
 const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
 const logicalKey="isnet-office-intake:"+ettn+":"+ext,storageKey="accounting-intake/"+slug+"/isnet-office/"+ettn+"/"+sha+"."+ext.toLowerCase(),fileName=no+"."+ext.toLowerCase(),mime=ext==="XML"?"application/xml":"application/pdf";
 const find=()=>c.env.DB.prepare("SELECT * FROM file_hub_assets WHERE main_company_slug=? AND logical_key=? LIMIT 2").bind(slug,logicalKey).all<Row>();
 let rows=(await find()).results||[];
 if(!rows.length){
  const stable=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(slug+"|"+logicalKey))),b=>b.toString(16).padStart(2,"0")).join("").slice(0,32),id=stable.slice(0,8)+"-"+stable.slice(8,12)+"-5"+stable.slice(13,16)+"-a"+stable.slice(17,20)+"-"+stable.slice(20,32),ts=now();
  await c.env.FILES.put(storageKey,bytes,{httpMetadata:{contentType:mime},customMetadata:{sha256:sha,purpose:"TEMP_ACCOUNTING_INTAKE"}});
  await c.env.DB.prepare("INSERT OR IGNORE INTO file_hub_assets(id,main_company_slug,logical_key,file_name,extension,mime_type,size_bytes,status,source_type,preview_status,preview_storage_key,metadata,first_seen_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'AVAILABLE','ACCOUNTING_STAGING','READY',?,?,?,?,?,?)").bind(id,slug,logicalKey,fileName,ext,mime,bytes.byteLength,storageKey,JSON.stringify({temporary:true,requiresCanonicalArchive:true,eBelge:true,officeDirectIntake:true,sha256:sha}),ts,ts,ts,ts).run();
  rows=(await find()).results||[];
 }
 const row=rows[0];if(rows.length!==1||!row||upper(row.extension)!==ext||safeJson(row.metadata).sha256!==sha||Number(row.size_bytes)!==bytes.byteLength)throw Object.assign(Error("Office original identity conflict"),{code:"INTAKE_ORIGINAL_CONFLICT"});
 const actual=await readFileHubAssetForMail(c,slug,text(row.id),8*1024*1024);
 if(Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",actual.bytes)),b=>b.toString(16).padStart(2,"0")).join("")!==sha)throw Object.assign(Error("Office original readback failed"),{code:"INTAKE_ORIGINAL_CONFLICT"});
 // The indexed proof is written only after verified byte readback; never replace a competing digest.
 const indexed=await c.env.DB.prepare("UPDATE file_hub_assets SET sha256=? WHERE id=? AND main_company_slug=? AND logical_key=? AND source_type='ACCOUNTING_STAGING' AND (sha256 IS NULL OR sha256='')").bind(sha,row.id,slug,logicalKey).run();
 const proof=await c.env.DB.prepare("SELECT sha256 FROM file_hub_assets WHERE id=? AND main_company_slug=? AND logical_key=?").bind(row.id,slug,logicalKey).first<Row>();
 if(text(proof?.sha256)!==sha)throw Object.assign(Error("Office original indexed hash conflict"),{code:"INTAKE_ORIGINAL_CONFLICT"});

 return {id:text(row.id),ext,fileName};
}
// Strict pair: R2 objects remain invisible until the one D1 batch publishes
// both original pointers, all document rows and the matching successful receipt.
// No external work is scheduled in this path. Legacy createDocument uses its
// original immediate writes and follow-up behavior.
async function commitStrictOfficePair(c:Context<AppEnv>,slug:string,p:Row,input:Row,strict:StrictPairCommit){
 const {identity,entry,xml,pdf}=input,proof=strict.proof,lease=strict.lease,db=c.env.DB;
 const fail=(code:string)=>Object.assign(Error(code),{code});
 if(!pdf||proof.version!==1||lease.tenant!==slug||proof.jobId!==strict.jobId||proof.fence!==lease.fence||proof.ettn!==identity.ettn||proof.source!==entry.source||proof.date!==identity.date||proof.documentNo!==identity.no||await officePairSha(xml)!==proof.xmlSha256||await officePairSha(pdf)!==proof.pdfSha256)throw fail("INTAKE_STRICT_HASH_CONFLICT");
 const taxRow=await db.prepare("SELECT tax_number FROM main_companies WHERE slug=? AND is_active=1 LIMIT 2").bind(slug).all<Row>();
 const tax=taxRow.results?.[0]?.tax_number;
 if(taxRow.results?.length!==1||await officePairSha(String(tax||""))!==proof.taxHash)throw fail("INTAKE_STRICT_IDENTITY_CONFLICT");
 const checked=validateOfficeArchiveXml(xml,entry,String(tax),identity.date,identity.date);
 if(checked.no!==identity.no||checked.direction!==identity.direction)throw fail("INTAKE_STRICT_IDENTITY_CONFLICT");
 await verifyOfficeIntakePdfReadback(async()=>({bytes:new Uint8Array(pdf),mimeType:"application/pdf"}),pdf);
 verifyStrictPdfIdentity(xml,entry.source,strict.qrText);
 const receipt=JSON.parse(strict.completedRaw),claim=JSON.parse(strict.claimedRaw);
 if(claim.id!==strict.jobId||claim.strictOriginalPair!==true||claim.entries?.length!==1||claim.entries[0].ettn!==entry.ettn||claim.entries[0].source!==entry.source||!claim.claim?.id||receipt.id!==claim.id||receipt.state!=="COMPLETE"||receipt.cursor!==1||receipt.registered!==1||receipt.pdf!==1||receipt.pdfMatched!==1||receipt.claim||receipt.strictPairReceipt?.ettn!==entry.ettn||receipt.strictPairReceipt?.source!==entry.source||receipt.strictPairReceipt?.documentNo!==identity.no||receipt.strictPairReceipt?.date!==identity.date||receipt.strictPairReceipt?.xmlSha256!==proof.xmlSha256||receipt.strictPairReceipt?.pdfSha256!==proof.pdfSha256)throw fail("INTAKE_STRICT_SCOPE");
 if(await findExistingDocument(db,slug,p)||(incomingDispatch(p)&&await incomingDispatchDuplicate(c,slug,p)))throw fail("INTAKE_STRICT_ALREADY_PRESENT");
 const key="ISNET_OFFICE_INTAKE_V1:"+slug,ts=now(),attempt=crypto.randomUUID();
 const pending=[{ext:"XML",bytes:xml,sha:proof.xmlSha256},{ext:"PDF",bytes:pdf,sha:proof.pdfSha256}].map(a=>({...a,id:crypto.randomUUID(),logicalKey:"isnet-office-intake:"+entry.ettn+":"+a.ext,fileName:identity.no+"."+a.ext.toLowerCase(),storageKey:"accounting-intake/"+slug+"/strict-pair-pending/"+attempt+"/"+a.sha+"."+a.ext.toLowerCase(),mime:a.ext==="XML"?"application/xml":"application/pdf"}));
 const statements:D1PreparedStatement[]=[];
 const allowed=new Set(["accounting_documents","accounting_document_lines","accounting_document_issues","file_hub_relations"]);
 // A restricted write-plan adapter: reads execute against the original DB;
 // only explicitly allowed inserts are recorded. All other writes fail closed.
 const planDb={prepare(sql:string){
  const statement=db.prepare(sql),read=/^\s*(SELECT|PRAGMA)\b/i.test(sql),table=/^\s*INSERT(?: OR IGNORE)? INTO "?([a-z_]+)"?\s*\(/i.exec(sql)?.[1];
  const wrap=(bound:D1PreparedStatement)=>({first:(...args:any[])=>{if(!read)throw fail("INTAKE_STRICT_PLAN_INVALID");return bound.first(...args)},all:()=>{if(!read)throw fail("INTAKE_STRICT_PLAN_INVALID");return bound.all()},run:async()=>{if(!table||!allowed.has(table))throw fail("INTAKE_STRICT_PLAN_INVALID");statements.push(bound);return {meta:{changes:1},success:true}}});
  return {...wrap(statement),bind:(...args:any[])=>wrap(statement.bind(...args))};
 }};
 const planContext={env:{...c.env,DB:planDb}} as Context<AppEnv>;
 const result=await createDocument(planContext,slug,{...p,rawMetadata:{...p.rawMetadata,officeDirectIntakePending:false,officePdfReviewCode:"",strictOriginalPair:true,strictPairXmlSha256:proof.xmlSha256,strictPairPdfSha256:proof.pdfSha256}},pending[0],pending[1]);
 if(result.duplicate||!result.documentId||statements.length<4)throw fail("INTAKE_STRICT_PLAN_INVALID");
 const id=result.documentId;
 // Readback every temporary object before opening the D1 commit. A missing,
 // corrupt or timed-out object cannot create even one File Hub row.
 const attempted:string[]=[];let batchAttempted=false;
 try{
  for(const a of pending){
   attempted.push(a.storageKey);
   await c.env.FILES.put(a.storageKey,a.bytes,{httpMetadata:{contentType:a.mime},customMetadata:{sha256:a.sha,purpose:"TEMP_ACCOUNTING_STRICT_PAIR"}});
   const obj=await c.env.FILES.get(a.storageKey);
   if(!obj)throw fail("INTAKE_STRICT_STORAGE_READBACK");
   const bytes=await obj.arrayBuffer();
   if(bytes.byteLength!==a.bytes.byteLength||await officePairSha(bytes)!==a.sha)throw fail("INTAKE_STRICT_STORAGE_HASH");
  }
  const commitNow=Date.now(),fence=officeFenceCondition(lease,slug,commitNow);
  // Read current tax, start boundary, active claim and absence of any
  // competing UUID/provider/no or staging asset within the same transaction.
  const guard=db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM json_store j WHERE j.id=? AND j.scope='ISNET_OFFICE_INTAKE_V1' AND j.main_company_slug=? AND j.data=? AND json_extract(j.data,'$.expiresAt')>?) AND EXISTS(SELECT 1 FROM main_companies WHERE slug=? AND is_active=1 AND tax_number=?) AND NOT EXISTS(SELECT 1 FROM json_store WHERE scope='ISNET_OFFICE_AUTOMATION_V1' AND main_company_slug=? AND COALESCE(json_extract(data,'$.startDate'),'')>?) AND NOT EXISTS(SELECT 1 FROM accounting_documents WHERE main_company_slug=? AND deleted_at IS NULL AND (lower(trim(uuid))=? OR (provider_type='ISNET' AND provider_document_id=?) OR (document_no=? AND party_tax_no=? AND issue_date=?))) AND NOT EXISTS(SELECT 1 FROM file_hub_assets WHERE main_company_slug=? AND logical_key IN (?,?))"+fence.sql+" THEN 1 ELSE abs(-9223372036854775808) END AS ok").bind(key,slug,strict.claimedRaw,commitNow,slug,tax,slug,identity.date,slug,entry.ettn,entry.ettn,identity.no,cleanTax(p.partyTaxNo),identity.date,slug,pending[0].logicalKey,pending[1].logicalKey,...fence.args);
  const assets=pending.map(a=>db.prepare("INSERT INTO file_hub_assets(id,main_company_slug,logical_key,file_name,extension,mime_type,size_bytes,sha256,status,source_type,preview_status,preview_storage_key,metadata,first_seen_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,'AVAILABLE','ACCOUNTING_STAGING','READY',?,?,?,?,?,?)").bind(a.id,slug,a.logicalKey,a.fileName,a.ext,a.mime,a.bytes.byteLength,a.sha,a.storageKey,JSON.stringify({temporary:true,requiresCanonicalArchive:true,eBelge:true,officeDirectIntake:true,strictOriginalPair:true,sha256:a.sha}),ts,ts,ts,ts));
  const finish=db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope='ISNET_OFFICE_INTAKE_V1' AND main_company_slug=? AND data=?").bind(strict.completedRaw,ts,key,slug,strict.claimedRaw);
  const verify=db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM json_store WHERE id=? AND main_company_slug=? AND data=?) AND EXISTS(SELECT 1 FROM accounting_documents d WHERE d.id=? AND d.main_company_slug=? AND lower(trim(d.uuid))=? AND d.xml_file_asset_id=? AND d.pdf_file_asset_id=? AND d.posted_at IS NULL AND "+originalPresentSql("XML")+" AND "+originalPresentSql("PDF")+") AND (SELECT count(*) FROM accounting_document_lines WHERE main_company_slug=? AND document_id=?)=? THEN 1 ELSE abs(-9223372036854775808) END AS ok").bind(key,slug,strict.completedRaw,id,slug,entry.ettn,pending[0].id,pending[1].id,slug,id,p.lines.length);
  batchAttempted=true;
  const committed=await db.batch([guard,...assets,...statements,finish,verify]);
  if(committed.some(x=>!x.success&&x.success!==undefined))throw fail("INTAKE_RESULT_UNCERTAIN");
  return {existing:false,pdf:true,documentId:id,pdfVerification:"PROVIDER_MATCH" as const};
 }catch(e){
  if(!batchAttempted){
   // No D1 write was attempted. Remove only this attempt's unlinked objects.
   for(const k of attempted)try{await c.env.FILES.delete(k)}catch{/* still unlinked temporary object */}
   throw e;
  }
  // A timeout can mean the batch committed. Never delete possibly referenced
  // objects or retry. The caller reads the receipt and holds the claim.
  const session=typeof db.withSession==="function"?db.withSession("first-primary"):db;
  const saved=await session.prepare("SELECT data FROM json_store WHERE id=? AND main_company_slug=? AND scope='ISNET_OFFICE_INTAKE_V1'").bind(key,slug).first<Row>().catch(()=>null);
  if(saved?.data===strict.completedRaw)return {existing:false,pdf:true,documentId:id,pdfVerification:"PROVIDER_MATCH" as const};
  throw fail("INTAKE_RESULT_UNCERTAIN");
 }
}
export async function ingestVerifiedOfficeEBelge(c:Context<AppEnv>,slug:string,input:{entry:{source:string;ettn:string};identity:{no:string;date:string;ettn:string;direction:string};xml:ArrayBuffer;pdf:ArrayBuffer|null;strictPdf?:boolean;pdfInputIssue?:OfficePdfPendingCode;strictPair?:StrictPairCommit}){
  enforceIntakeDay(await documentStart(c.env.DB,slug),input.identity.date);
 const {identity,entry,xml,pdf}=input;
 const parsed=parseCanonicalEBelgeUbl(new TextDecoder("utf-8",{fatal:true}).decode(xml),identity.direction);
 const reviewReasons=officeXmlReviewReasons(identity,{uuid:normalizedEttn(parsed.uuid),documentNo:parsed.documentNo,issueDate:parsed.issueDate,ublVerified:safeJson(parsed.rawMetadata).ublVerified,lineCount:parsed.lines.length},normalizedEttn(identity.ettn));
 if(reviewReasons.length)throw Object.assign(Error("UBL identity or lines not verified"),{code:"INTAKE_XML_REVIEW",reviewReasons});
 const incomingInvoice=identity.direction==="INCOMING"&&parsed.documentType==="GELEN_FATURA";
 const monetary=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&Math.abs(v*100-Math.round(v*100))<0.00001;
 const incomingAccountingReview=incomingInvoice&&(!safeJson(parsed.rawMetadata).invoiceAmountsPresent||![parsed.subtotal,parsed.taxTotal,parsed.payableTotal].every(monetary)||parsed.payableTotal<=0||Math.abs(parsed.subtotal+parsed.taxTotal-parsed.payableTotal)>0.005||!parsed.lines.every((l:Row)=>monetary(l.lineTotal)&&monetary(l.taxAmount))||Math.abs(parsed.lines.reduce((sum:number,l:Row)=>sum+l.lineTotal,0)-parsed.subtotal)>0.005||Math.abs(parsed.lines.reduce((sum:number,l:Row)=>sum+l.taxAmount,0)-parsed.taxTotal)>0.005||!/^\d{10,11}$/.test(text(parsed.supplierTaxNo))||!/^\d{10,11}$/.test(text(parsed.customerTaxNo))||parsed.supplierTaxNo===parsed.customerTaxNo);
 const p={...parsed,uuid:identity.ettn,documentType:entry.source==="ARCHIVE_OUT"?"GIDEN_E_ARSIV":parsed.documentType,direction:identity.direction,providerType:"ISNET",providerDocumentId:identity.ettn,sourceType:"ISNET_DIRECT",status:"REVIEW_REQUIRED",extractionConfidence:1,rawMetadata:{...parsed.rawMetadata,officeDirectIntake:true,officeDirectIntakePending:true,...(incomingInvoice?{incomingAccountingReview}: {})}};
 if(input.strictPair)return commitStrictOfficePair(c,slug,p,input,input.strictPair);
 let doc=await findExistingDocument(c.env.DB,slug,p),existing=Boolean(doc);
 if(doc){
  // A missing ETTN or a competing/partial original is reviewed per document.
  // Never create a second document or overwrite an established original.
  if(normalizedEttn(doc.uuid)!==normalizedEttn(identity.ettn)||!text(doc.xml_file_asset_id))throw Object.assign(Error("Existing document needs source review"),{code:"INTAKE_EXISTING_REVIEW"});
  const original=await readFileHubAssetForMail(c,slug,text(doc.xml_file_asset_id),8*1024*1024);
  const digest=async(v:ArrayBuffer|Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",v)),b=>b.toString(16).padStart(2,"0")).join("");
  if(await digest(original.bytes)!==await digest(xml))throw Object.assign(Error("Existing original differs"),{code:"INTAKE_ORIGINAL_CONFLICT"});
 }else{
  const asset=await officeIntakeStage("INTAKE_STORAGE_FAILED",()=>stageOfficeOriginal(c,slug,identity.ettn,identity.no,"XML",xml));
  const result=await officeIntakeStage("INTAKE_ERP_WRITE_FAILED",()=>createDocument(c,slug,p,asset));
  if(result.sourceConflict||!result.documentId)throw Object.assign(Error("Canonical identity review"),{code:"INTAKE_EXISTING_REVIEW"});
  doc=await c.env.DB.prepare("SELECT * FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL").bind(result.documentId,slug).first<Row>();
  if(!doc||text(doc.xml_file_asset_id)!==asset.id)throw Object.assign(Error("Canonical XML link not verified"),{code:"INTAKE_PARTIAL_REVIEW"});
 }
 const id=text(doc.id);
 const verified=await c.env.DB.prepare("SELECT 1 ok FROM accounting_documents d WHERE d.id=? AND d.main_company_slug=? AND "+originalPresentSql("XML")).bind(id,slug).first<Row>();
 if(!verified?.ok)throw Object.assign(Error("Canonical XML link not verified"),{code:"INTAKE_PARTIAL_REVIEW"});
 let pdfReady=false,pdfReviewCode:OfficePdfPendingCode=pdf?"INTAKE_PDF_LINK_REVIEW":input.pdfInputIssue||"INTAKE_PDF_MISSING";
 let validInput=pdf;
 if(pdf){try{await verifyOfficeIntakePdfReadback(async()=>({bytes:new Uint8Array(pdf),mimeType:"application/pdf"}),null)}
 catch(e){validInput=null;pdfReviewCode=pdf.byteLength>8*1024*1024?"INTAKE_PDF_INPUT_LIMIT":officePdfPendingCode(e?.code);}}
 const inputRejected=Boolean((pdf&&!validInput)||input.pdfInputIssue&&input.pdfInputIssue!=="INTAKE_PDF_MISSING");
 if(!doc.pdf_file_asset_id&&validInput&&!inputRejected){
  try{const a=await stageOfficeOriginal(c,slug,identity.ettn,identity.no,"PDF",validInput);await attachDuplicateFile(c,slug,doc,a);}
  catch{pdfReviewCode="INTAKE_PDF_RESULT_UNCERTAIN";}
 }
 const current=await c.env.DB.prepare("SELECT pdf_file_asset_id,raw_metadata FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL").bind(id,slug).first<Row>();
 if(!current)throw Object.assign(Error("INTAKE_PARTIAL_REVIEW"),{code:"INTAKE_PARTIAL_REVIEW"});
 const pointer=text(current.pdf_file_asset_id),priorCode=text(safeJson(current.raw_metadata).officePdfReviewCode),priorConflict=priorCode==="INTAKE_PDF_ORIGINAL_CONFLICT"||safeJson(current.raw_metadata).officePdfConflictPending===true;
 if(!inputRejected&&pdfReviewCode!=="INTAKE_PDF_RESULT_UNCERTAIN"){
  try{
   if(pointer){
    const linked=await c.env.DB.prepare("SELECT 1 ok FROM accounting_documents d WHERE d.id=? AND d.main_company_slug=? AND d.pdf_file_asset_id=? AND "+originalPresentSql("PDF","d",true)).bind(id,slug,pointer).first<Row>();
    if(!linked?.ok)throw Object.assign(Error("INTAKE_PDF_LINK_REVIEW"),{code:"INTAKE_PDF_LINK_REVIEW"});
    await verifyOfficeIntakePdfReadback(()=>readFileHubAssetForMail(c,slug,pointer,8*1024*1024),validInput);
    if(!validInput&&priorConflict)pdfReviewCode="INTAKE_PDF_ORIGINAL_CONFLICT";
    else pdfReady=true;
   }else if(doc.pdf_file_asset_id||validInput)pdfReviewCode="INTAKE_PDF_LINK_REVIEW";
  }catch(e){pdfReviewCode=officePdfPendingCode(e?.code||"INTAKE_PDF_READBACK_FAILED")}
 }
 const nextCode=pdfReady?"":pdfReviewCode,conflictPending=(!pdfReady&&priorConflict)||nextCode==="INTAKE_PDF_ORIGINAL_CONFLICT";
 if(priorCode!==nextCode||priorConflict!==conflictPending){
  const changed=await c.env.DB.prepare("UPDATE accounting_documents SET raw_metadata=json_set(CASE WHEN json_valid(raw_metadata) THEN raw_metadata ELSE '{}' END,'$.officePdfReviewCode',?,'$.officePdfConflictPending',json(?)),updated_at=? WHERE id=? AND main_company_slug=? AND deleted_at IS NULL AND COALESCE(pdf_file_asset_id,'')=? AND COALESCE(raw_metadata,'')=?").bind(nextCode,JSON.stringify(conflictPending),now(),id,slug,pointer,String(current.raw_metadata??"")).run();
  if(Number(changed.meta.changes)!==1)throw Object.assign(Error("INTAKE_RESULT_UNCERTAIN"),{code:"INTAKE_RESULT_UNCERTAIN"});
 }else{
  const stable=await c.env.DB.prepare("SELECT 1 ok FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL AND COALESCE(pdf_file_asset_id,'')=? AND COALESCE(raw_metadata,'')=?").bind(id,slug,pointer,String(current.raw_metadata??"")).first<Row>();
  if(!stable?.ok)throw Object.assign(Error("INTAKE_RESULT_UNCERTAIN"),{code:"INTAKE_RESULT_UNCERTAIN"});
 }
 if(input.strictPdf&&pdf&&!pdfReady)throw Object.assign(Error(pdfReviewCode),{code:pdfReviewCode});
 // A stored original is not accounting approval. File readback above is
 // authoritative for intake; inconsistent source lines stay in review.
 let lineReview=false;
 const lines=(await c.env.DB.prepare("SELECT * FROM accounting_document_lines WHERE main_company_slug=? AND document_id=? ORDER BY line_no").bind(slug,id).all<Row>()).results||[];
 if(!equalSourceLines(lines,p.lines)){
  lineReview=true;
  const fee=await c.env.DB.prepare("SELECT * FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL AND posted_at IS NULL").bind(id,slug).first<Row>();
  if(fee&&fee.direction==="INCOMING"&&fee.document_type==="GELEN_FATURA"){
   const verifiedFee=await refreshElectricityFeeAccounting(c,slug,fee,lines);
   lineReview=!verifiedFee.eligible;
  }
 }
 else if(safeJson(current.raw_metadata).officeDirectIntakePending===true){
  const latest=await c.env.DB.prepare("SELECT updated_at,raw_metadata FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL").bind(id,slug).first<Row>();
  if(!latest)throw Object.assign(Error("INTAKE_RESULT_UNCERTAIN"),{code:"INTAKE_RESULT_UNCERTAIN"});
  if(safeJson(latest.raw_metadata).officeDirectIntakePending===true){
   const update=await c.env.DB.prepare("UPDATE accounting_documents SET raw_metadata=json_set(raw_metadata,'$.officeDirectIntakePending',json('false')),updated_at=? WHERE id=? AND main_company_slug=? AND updated_at=? AND COALESCE(raw_metadata,'')=? AND deleted_at IS NULL AND posted_at IS NULL AND status NOT IN ('POSTED','FINALIZING','FINALIZE_RETRY','APPROVED')").bind(now(),id,slug,latest.updated_at,String(latest.raw_metadata??"")).run();
   if(Number(update.meta.changes)!==1)lineReview=true;
  }
 }
 return {existing,pdf:pdfReady,documentId:id,...(lineReview?{businessReviewCode:"INTAKE_SOURCE_LINE_REVIEW" as const}:{}),...(pdfReady?{pdfVerification:validInput?"PROVIDER_MATCH" as const:"READBACK_ONLY" as const}:{pdfReviewCode})};
}

async function stageProviderR2Asset(c:Context<AppEnv>,slug:string,input:Row){const providerType=upper(input.providerType)||"ISNET",providerDocumentId=text(input.providerDocumentId||input.sourceId||input.documentNo),storageKey=text(input.storageKey),ext=upper(input.ext),fileName=text(input.fileName)||`${text(input.documentNo)||providerDocumentId||crypto.randomUUID()}.${ext.toLowerCase()}`,logicalKey=`e-belge-provider:${providerType}:${providerDocumentId||normalize(fileName)}:${ext}`;const existing=await c.env.DB.prepare(`SELECT id,main_company_slug,logical_key,file_name,extension,mime_type,size_bytes,status,source_type,preview_status,preview_storage_key FROM file_hub_assets WHERE main_company_slug=? AND logical_key=? LIMIT 1`).bind(slug,logicalKey).first<Row>();if(existing)return{...existing,ext};let sizeBytes=0;try{const head=storageKey?await c.env.FILES.head(storageKey):null;sizeBytes=Number(head?.size||0)}catch{}const id=crypto.randomUUID(),ts=now(),mimeType=text(input.mimeType)||(ext==="XML"?"application/xml":ext==="PDF"?"application/pdf":"application/octet-stream");await c.env.DB.prepare(`INSERT INTO file_hub_assets(id,main_company_slug,logical_key,file_name,extension,mime_type,size_bytes,status,source_type,preview_status,preview_storage_key,metadata,first_seen_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'AVAILABLE','E_DOCUMENT_PROVIDER','READY',?,?,?,?,?,?)`).bind(id,slug,logicalKey,fileName,ext,mimeType,sizeBytes,storageKey||null,JSON.stringify({providerType,providerDocumentId,providerManaged:true,sourceKey:storageKey||null}),ts,ts,ts,ts).run();return{id,ext,fileName,preview_storage_key:storageKey,mime_type:mimeType,size_bytes:sizeBytes}}

export async function ingestProviderEBelgeXml(c:Context<AppEnv>,slug:string,input:Row){const xmlText=text(input.xmlText);if(!xmlText)throw Object.assign(new Error("Provider XML içeriği olmadan canonical e-Belge oluşturulamaz."),{code:"PROVIDER_XML_REQUIRED"});const providerType=upper(input.providerType)||"ISNET",providerDocumentId=text(input.providerDocumentId||input.sourceId||input.documentNo||input.uuid),direction=directionOf(input.direction),parsed=parseCanonicalEBelgeUbl(xmlText,direction),documentNo=text(parsed.documentNo)||text(input.documentNo),xmlKey=text(input.xmlKey),pdfKey=text(input.pdfKey),rawMetadata={...safeJson(parsed.rawMetadata),...safeJson(input.rawMetadata),providerType,providerDocumentId,providerSourceId:text(input.sourceId),providerAutomationKey:text(input.automationKey),providerStatus:text(input.statusText),providerSyncedAt:now()};enforceIntakeDay(await documentStart(c.env.DB,slug),parsed.issueDate,safeJson(parsed.rawMetadata).ublVerified===true);const xmlAsset=await stageProviderR2Asset(c,slug,{providerType,providerDocumentId,storageKey:xmlKey,ext:"XML",fileName:`${documentNo||providerDocumentId||"belge"}.xml`,documentNo});const result=await createDocument(c,slug,{...parsed,direction,documentNo,providerType,providerDocumentId,sourceType:text(input.sourceType)||`${providerType}_DIRECT`,status:"REVIEW_REQUIRED",extractionConfidence:1,rawMetadata},xmlAsset);if(pdfKey&&!result.sourceConflict){const pdfAsset=await stageProviderR2Asset(c,slug,{providerType,providerDocumentId,storageKey:pdfKey,ext:"PDF",fileName:`${documentNo||providerDocumentId||"belge"}.pdf`,documentNo});const doc=await c.env.DB.prepare(`SELECT * FROM accounting_documents WHERE id=? AND main_company_slug=? LIMIT 1`).bind(result.documentId,slug).first<Row>();if(doc)await attachDuplicateFile(c,slug,doc,pdfAsset)}return{...result,providerType,providerDocumentId,documentNo}}

/** Ingest an already-indexed, explicitly bound Drive/OneDrive file in-place.
 * Source bytes never enter GitHub or application logs; File Hub remains canonical.
 * A PDF without configured extraction stays queued for manual review, never guessed.
 */
export async function ingestIndexedFileHubEBelge(env:Cloudflare.Env,slug:string,assetId:string){
  const c={env} as Context<AppEnv>;
  const asset=await env.DB.prepare(`SELECT a.id,a.file_name,a.extension,a.mime_type,a.status,
      l.relative_path,l.storage_connection_id,c.provider_type
    FROM file_hub_assets a JOIN file_hub_locations l
      ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1
    JOIN file_hub_connections c ON c.id=l.storage_connection_id AND c.main_company_slug=l.main_company_slug AND c.is_active=1
    WHERE a.id=? AND a.main_company_slug=? AND a.status='AVAILABLE' LIMIT 1`)
    .bind(assetId,slug).first<Row>();
  if(!asset)throw Object.assign(new Error("File Hub kaynağı bulunamadı."),{code:"FILE_HUB_SOURCE_MISSING"});
  const path=text(asset.relative_path).replace(/\\/g,"/"),ext=upper(asset.extension);
  // A competing PDF or control XML is never an authoritative invoice.
  if(path.split("/").some(segment=>["_inceleme","_durum","_uygulama"].includes(segment.toLocaleLowerCase("tr-TR"))) ||
     path.toLocaleLowerCase("tr-TR").includes(".partial-"))
    throw Object.assign(new Error("İşNet kontrol/inceleme dosyası resmi belge olarak alınamaz."),{code:"DOCUMENT_INTERNAL_ARCHIVE_FILE"});
  if(!["XML","PDF"].includes(ext))throw Object.assign(new Error("XML/PDF dışında belge otomatik alınamaz."),{code:"DOCUMENT_FORMAT_UNSUPPORTED"});
  const bindings=await env.DB.prepare(`SELECT root_path FROM file_hub_bindings
    WHERE main_company_slug=? AND storage_connection_id=? AND read_enabled=1 AND sync_enabled=1
      AND ((module_code IN ('E_BELGE','EBELGE') AND purpose_code='E_DOCUMENT')
       OR (module_code='MUHASEBE' AND purpose_code IN ('INVOICE','DELIVERY_NOTE')))`)
    .bind(slug,text(asset.storage_connection_id)).all<Row>();
  const authorized=(bindings.results||[]).some((b:Row)=>{
    const root=text(b.root_path).replace(/\\/g,"/").replace(/^\/+|\/+$/g,"");
    return !root || path.toLocaleLowerCase("tr-TR").startsWith((root+"/").toLocaleLowerCase("tr-TR")) || path.toLocaleLowerCase("tr-TR")===root.toLocaleLowerCase("tr-TR");
  });
  if(!authorized)throw Object.assign(new Error("Belge bu firma için atanmış senkron klasöründe değil."),{code:"DOCUMENT_BINDING_MISSING"});
  if(await isDriveArchiveAsset(env.DB,slug,assetId))throw Object.assign(Error("Drive yalnız arşiv kaynağıdır; belge ve ek otomatik oluşturulmaz."),{code:"DOCUMENT_ARCHIVE_ONLY"});
  const previous=await env.DB.prepare("SELECT entity_id FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=? AND entity_type='DOCUMENT' LIMIT 1")
    .bind(slug,assetId).first<Row>();
  if(previous?.entity_id)return {documentId:text(previous.entity_id),duplicate:true,alreadyIndexed:true};
  const start=await documentStart(env.DB,slug);
  // The unique XML in the same provider folder owns its sibling PDF.
  // No OCR, duplicate financial document or invoice-number-only matching.
  if(ext==="PDF"){
    const xmlRelativePath=path.replace(/\.pdf$/i,".xml");
    if(xmlRelativePath!==path){
      const siblings=await env.DB.prepare(`SELECT d.*
        FROM accounting_documents d
        JOIN file_hub_relations r
          ON r.main_company_slug=d.main_company_slug
         AND r.entity_type='DOCUMENT' AND r.entity_id=d.id
         AND r.relation_type='XML'
        JOIN file_hub_locations x
          ON x.main_company_slug=r.main_company_slug
         AND x.file_asset_id=r.file_asset_id AND x.is_available=1
        WHERE d.main_company_slug=? AND d.deleted_at IS NULL
          AND x.storage_connection_id=? AND LOWER(x.relative_path)=LOWER(?)
        LIMIT 2`).bind(slug,text(asset.storage_connection_id),xmlRelativePath).all<Row>();
      const matches=siblings.results||[];
      if(matches.length>1)throw Object.assign(new Error("Aynı klasör için birden fazla XML belge kaydı bulundu."),{code:"DOCUMENT_XML_MATCH_AMBIGUOUS"});
      if(matches.length===1){
        const doc=matches[0];enforceIntakeDay(start,doc.issue_date);
        if(text(doc.pdf_file_asset_id)&&text(doc.pdf_file_asset_id)!==assetId)
          throw Object.assign(new Error("Belgede başka bir orijinal PDF zaten bağlı."),{code:"DOCUMENT_PDF_CONFLICT"});
        const attached=await attachDuplicateFile(c,slug,doc,{
          id:assetId,ext:"PDF",fileName:text(asset.file_name),canonicalSource:true,
        });
        return {...attached,source:"FILE_HUB_XML_PDF"};
      }
    }
  }
  const downloaded=await readFileHubAssetForMail(c,slug,assetId,20*1024*1024);
  const bytes=downloaded.bytes;
  let parsed:Row;
  if(ext==="XML"){
    const xml=new TextDecoder("utf-8",{fatal:false}).decode(bytes);
    const ubl=parseCanonicalEBelgeUbl(xml,"INCOMING"),kind=isDispatch(ubl.documentType)?"IRSALIYE":"FATURA";enforceIntakeDay(start,ubl.issueDate,safeJson(ubl.rawMetadata).ublVerified===true);
    parsed=await resolveManualDirection(c,slug,"AUTO",ubl,kind);
    parsed={...parsed,sourceType:"FILE_HUB_XML",extractionConfidence:1,
      rawMetadata:{...safeJson(parsed.rawMetadata),fileHubAssetId:assetId,originalFileName:text(asset.file_name)}};
  }else{
    if(start)enforceIntakeDay(start,null,false);
    const readiness=accountingDocumentIntelligenceStatus(env as any);
    if(!readiness.configured)throw Object.assign(new Error("PDF ayrıştırma servisi hazır değil; dosya Drive'da korunuyor."),{code:"PDF_EXTRACTION_NOT_READY"});
    const file=new File([bytes],text(asset.file_name),{type:text(asset.mime_type)||"application/pdf"});
    const ai=await analyzeAccountingDocument(c,file,"AUTO"),canonical=ai?.canonical||ai?.data||ai||{};
    const fileHint=archiveDocumentIdentity(asset.file_name);
    const detected=isDispatch(canonical.inferredDocumentKind)?"IRSALIYE":"FATURA";
    const kind=fileHint?.series==="DDM"?"IRSALIYE":fileHint?.series==="HKN"?"FATURA":detected;
    parsed=await resolveManualDirection(c,slug,"AUTO",{...canonical,documentNo:text(canonical.documentNo)||fileHint?.documentNo},kind);
    parsed={...parsed,sourceType:"FILE_HUB_PDF",extractionConfidence:numberValue(canonical.extractionConfidence),
      needsManualReview:canonical.needsManualReview===true,manualReviewReasons:canonical.manualReviewReasons,
      rawMetadata:{...safeJson(canonical.rawMetadata),fileHubAssetId:assetId,
        originalFileName:text(asset.file_name),extractionProvider:canonical.extractor||"DOCUMENT_INTELLIGENCE"}};
  }
  const record=await createDocument(c,slug,parsed,{
    id:assetId,fileName:text(asset.file_name),ext,canonicalSource:true});
  // XML is the document authority. Attach the unique sibling PDF even if
  // PDF was indexed earlier, without requiring OCR or a second document.
  if(ext==="XML"&&!record.sourceConflict){
    const siblingPath=path.replace(/\.xml$/i,".pdf");
    if(siblingPath!==path){
      const found=await env.DB.prepare(`SELECT a.id,a.file_name
        FROM file_hub_locations l JOIN file_hub_assets a
          ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug
        WHERE l.main_company_slug=? AND l.storage_connection_id=?
          AND LOWER(l.relative_path)=LOWER(?) AND l.is_available=1
          AND a.status='AVAILABLE' AND UPPER(a.extension)='PDF' LIMIT 2`)
        .bind(slug,text(asset.storage_connection_id),siblingPath).all<Row>();
      if((found.results||[]).length===1){
        const pdf=found.results![0];
        const linkedDoc=await env.DB.prepare("SELECT * FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1")
          .bind(record.documentId,slug).first<Row>();
        if(linkedDoc&&(!text(linkedDoc.pdf_file_asset_id)||text(linkedDoc.pdf_file_asset_id)===text(pdf.id))){
          await attachDuplicateFile(c,slug,linkedDoc,{id:text(pdf.id),ext:"PDF",fileName:text(pdf.file_name),canonicalSource:true});
          await env.DB.prepare(`UPDATE file_hub_assets SET metadata=json_set(
            CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,
            '$.accountingImportState','ATTACHED','$.accountingImportUpdatedAt',?)
            WHERE id=? AND main_company_slug=?`).bind(now(),text(pdf.id),slug).run();
        }
      }
    }
  }
  const doc=await env.DB.prepare("SELECT id,document_type,posted_at FROM accounting_documents WHERE id=? AND main_company_slug=?")
    .bind(record.documentId,slug).first<Row>();
  let reconciliation:Row|null=null;
  if(doc&&!doc.posted_at&&isInvoice(doc.document_type)){
    try{reconciliation=await reconcileOne(c,slug,text(doc.id));}
    catch(error:any){reconciliation={status:"REVIEW_REQUIRED",code:text(error?.code)||"RECONCILE_FAILED"};}
  }
  return {...record,reconciliation,source:"FILE_HUB_CLOUD"};
}


/** No OCR guess or financial posting: a human enters every required identity and line. */
function prepareManualEBelgeInput(input:Row,fileName:string){
 const kind=upper(input.documentKind),direction=explicitEBelgeDirection(input.direction);
 const no=text(input.documentNo),date=text(input.issueDate),party=text(input.partyName),tax=cleanTax(input.partyTaxNo),currency=upper(input.currency||"TRY");
 const invalid=(message:string)=>{throw Object.assign(new Error(message),{code:"MANUAL_DOCUMENT_INVALID"})};
 if(!["FATURA","IRSALIYE"].includes(kind)||!["INCOMING","OUTGOING"].includes(direction))invalid("Manuel belge türünü ve gelen/giden yönünü seçin.");
 if(no.length<3||no.length>80||!validDate(date))invalid("Geçerli belge numarası ve tarihi girilmelidir.");
 if(party.length<2||party.length>200||(tax&&!/^[0-9]{10,11}$/.test(tax)))invalid("Karşı firma adını ve varsa geçerli VKN/TCKN bilgisini girin.");
 if(!/^[A-Z]{3}$/.test(currency))invalid("Üç harfli para birimi girin.");
 if(!Array.isArray(input.lines)||input.lines.length<1||input.lines.length>100)invalid("Manuel kayıt için en az bir, en fazla 100 kalem girin.");
 const round=(v:number)=>Math.round((v+Number.EPSILON)*100)/100;
 const lines=input.lines.map((row:Row,index:number)=>{
  const description=text(row.description);
  const quantity=Number(row.quantity),unitPrice=Number(row.unitPrice),taxRate=Number(row.taxRate),unitCode=upper(row.unitCode||"ADET");
  if(description.length<2||description.length>240||!Number.isFinite(quantity)||quantity<=0||quantity>1e9||!Number.isFinite(unitPrice)||unitPrice<0||unitPrice>1e9||!Number.isFinite(taxRate)||taxRate<0||taxRate>100||unitCode.length>20)
   invalid(`Kalem ${index+1} açıklama, miktar, birim fiyat veya KDV değeri geçersiz.`);
  const lineTotal=round(quantity*unitPrice),taxAmount=round(lineTotal*taxRate/100);
  return {lineNo:index+1,description,quantity,unitPrice,taxRate,unitCode,lineTotal,taxAmount,productCode:text(row.productCode).slice(0,100)};
 });
 const uuid=normalizedEttn(input.ettn),recipientTax=normalizedTax(input.recipientTaxNo);
 if(kind==="IRSALIYE"&&direction==="INCOMING"&&(!tax||!recipientTax||(text(input.ettn)&&!uuid)))invalid("Gelen irsaliye için düzenleyici ve alıcı VKN/TCKN ile varsa geçerli ETTN gerekir.");
 const subtotal=round(lines.reduce((sum: number,line:Row)=>sum+line.lineTotal,0));
 const taxTotal=round(lines.reduce((sum: number,line:Row)=>sum+line.taxAmount,0));
 return {direction,documentType:documentTypeOf(kind,direction),documentNo:no,issueDate:date,
  partyName:party,partyTaxNo:tax,uuid,customerTaxNo:direction==="INCOMING"?recipientTax:"",currency,subtotal,taxTotal,payableTotal:round(subtotal+taxTotal),
  lines,providerType:"MANUAL",sourceType:"MANUAL_REVIEW",extractionConfidence:0,
  rawMetadata:{originalFileName:fileName,manualSourceVerificationRequired:true,manuallyCalculatedTotals:true}};
}

async function preserveIntakeFailure(c:Context<AppEnv>,slug:string,asset:Row){
 // Never delete original bytes after an uncertain/partial DB write. File Hub keeps them for recovery.
 await c.env.DB.prepare("UPDATE file_hub_assets SET metadata=json_set(CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,'$.accountingImportState','NEEDS_REVIEW','$.accountingImportResult','INTAKE_UNCERTAIN'),updated_at=? WHERE id=? AND main_company_slug=?").bind(now(),asset.id,slug).run().catch(()=>{});
}
async function uploadOne(c:Context<AppEnv>,slug:string,file:File,requestedDirection:string,kind:string,analysisFile:File|null=null,manualData:Row|null=null){
  const ext=upper(file.name.split(".").pop());
  if(!allowedExt.has(ext))throw Object.assign(new Error(`${file.name}: desteklenmeyen dosya tipi.`),{code:"UNSUPPORTED_FILE"});
  if(file.size>MAX_FILE_BYTES)throw Object.assign(new Error(`${file.name}: dosya 20 MB sınırını aşıyor.`),{code:"FILE_TOO_LARGE"});
  if(manualData){
    if(ext==="XML")throw Object.assign(new Error("XML için manuel tahmin yerine asıl UBL doğrulaması gerekir."),{code:"MANUAL_XML_NOT_ALLOWED"});
    const parsed=prepareManualEBelgeInput(manualData,file.name),asset=await stageFile(c,slug,file);
    try{
      const record=await createDocument(c,slug,parsed,asset);
      if(!record.duplicate)await addIssue(c,slug,record.documentId,"MANUAL_SOURCE_REVIEW_REQUIRED",
        "Kaynak dosyadaki firma, tarih, tutar, KDV ve her kalem kullanıcı tarafından doğrulanmalıdır.","ERROR","source");
      return {...record,manual:true};
    }catch(e){await preserveIntakeFailure(c,slug,asset);throw e}
  }
  const readiness=accountingDocumentIntelligenceStatus(c.env as any);
  if(ext!=="XML"&&!readiness.configured)throw Object.assign(new Error("PDF/görsel okuma servisi production ortamında hazır değil. XML yükleme kullanılabilir."),{code:"DOCINTEL_NOT_CONFIGURED",detail:{provider:readiness.provider,endpointConfigured:readiness.endpointConfigured,keyConfigured:readiness.keyConfigured,workersAiConfigured:readiness.workersAiConfigured}});
  if(ext==="PDF"&&!readiness.azureConfigured&&!(analysisFile instanceof File))throw Object.assign(new Error("PDF için tarayıcı OCR önizlemesi hazırlanamadı. Dosyayı yeniden seçin veya görsel olarak yükleyin."),{code:"PDF_OCR_PREVIEW_REQUIRED"});
  const asset=await stageFile(c,slug,file);
  try{
    if(ext==="XML"){
      const xml=await file.text(),raw=parseCanonicalEBelgeUbl(xml,"INCOMING"),resolvedKind=isDispatch(raw.documentType)?"IRSALIYE":"FATURA";
      const parsed=await resolveManualDirection(c,slug,requestedDirection,raw,resolvedKind);
      return await createDocument(c,slug,{...parsed,extractionConfidence:1,rawMetadata:{...safeJson(parsed.rawMetadata),directionResolution:parsed.directionResolution,originalFileName:file.name}},asset);
    }
    const requestedKind=/IRSALIYE|DISPATCH|DESPATCH/i.test(kind)?"IRSALIYE":/FATURA|INVOICE/i.test(kind)?"FATURA":"AUTO";
    const analysisTarget=readiness.azureConfigured?file:(analysisFile instanceof File?analysisFile:file);
    const ai=await analyzeAccountingDocument(c,analysisTarget,requestedKind,analysisFile),canonical=ai?.canonical||ai?.data||ai||{};
    const resolvedKind=/IRSALIYE|DISPATCH|DESPATCH/i.test(text(canonical.inferredDocumentKind))?"IRSALIYE":"FATURA";
    const parsed=await resolveManualDirection(c,slug,requestedDirection,canonical,resolvedKind);
    const outgoing=parsed.direction==="OUTGOING";
    const hasCounterparty=Boolean(text(parsed.partyName)||cleanTax(parsed.partyTaxNo));
    return await createDocument(c,slug,{...parsed,outgoingCounterpartyReview:outgoing&&!hasCounterparty,sourceType:"AI_SCAN",rawMetadata:{...safeJson(canonical.rawMetadata),aiProvider:canonical.extractor||"DOCUMENT_INTELLIGENCE",requestedDocumentKind:requestedKind,inferredDocumentKind:resolvedKind,autoDetected:canonical.autoDetected===true,directionResolution:parsed.directionResolution,analysisSource:analysisTarget===file?"ORIGINAL_FILE":"CLIENT_PDF_PREVIEW",originalFileName:file.name}},asset);
  }catch(e){await preserveIntakeFailure(c,slug,asset);throw e}
}

/** Existing Microsoft mail account, explicit authorization checked by caller.
 * Never use sender as issuer; never import an unclassified attachment as a document. */
export async function ingestIncomingMailDispatch(c:Context<AppEnv>,slug:string,file:File){
 const ext=upper(file.name.split(".").pop());
 if(!["PDF","XML"].includes(ext)||!file.size||file.size>MAX_FILE_BYTES)throw Object.assign(new Error("Desteklenmeyen mail eki."),{code:"MAIL_ATTACHMENT_REVIEW"});
 let parsed:Row;
 if(ext==="XML"){
   const raw=parseCanonicalEBelgeUbl(await file.text(),"INCOMING");
   if(!isDispatch(raw.documentType)||safeJson(raw.rawMetadata).ublVerified!==true)throw Object.assign(new Error("İrsaliye XML doğrulaması gerekli."),{code:"MAIL_ATTACHMENT_REVIEW"});
   parsed=await resolveManualDirection(c,slug,"AUTO",raw,"IRSALIYE");
 }else{
   const readiness=accountingDocumentIntelligenceStatus(c.env as any);
   if(!readiness.azureConfigured)throw Object.assign(new Error("PDF okuma servisi hazır değil."),{code:"MAIL_OCR_UNAVAILABLE"});
   const ai=await analyzeAccountingDocument(c,file,"AUTO"),canonical=ai?.canonical||ai?.data||ai||{};
   if(!isDispatch(canonical.inferredDocumentKind))throw Object.assign(new Error("Ek otomatik irsaliye olarak doğrulanamadı."),{code:"MAIL_ATTACHMENT_REVIEW"});
   parsed=await resolveManualDirection(c,slug,"AUTO",canonical,"IRSALIYE");
 }
 const identity=sourceIdentity(slug,parsed),owner=await mainCompanyIdentity(c,slug);
 if(!incomingDispatch(parsed)||!incomingDispatchKey(identity)||!owner.taxNos.includes(identity.recipientTax)||identity.issuerTax===identity.recipientTax||!Array.isArray(parsed.lines)||!parsed.lines.length)
   throw Object.assign(new Error("Düzenleyici, alıcı, belge kimliği veya kalemler doğrulanamadı."),{code:"MAIL_ATTACHMENT_REVIEW"});
 const asset=await stageFile(c,slug,file);
 try{
  const result=await createDocument(c,slug,{...parsed,sourceType:ext==="PDF"?"OUTLOOK_PDF":"OUTLOOK_XML",rawMetadata:{...safeJson(parsed.rawMetadata),originalFileName:file.name}},asset);
  return {...result,assetId:asset.id};
 }catch(e){await preserveIntakeFailure(c,slug,asset);throw e}
}
// Newly received dispatches also refresh existing unposted invoice drafts.
// The established UBL/quantity engine remains the final relationship authority.
async function autoReconcileInvoicesAfterDispatch(c:Context<AppEnv>,slug:string,dispatchId:string){
  const dispatch=await c.env.DB.prepare(
    "SELECT id,direction,document_no,party_company_id,party_tax_no,issue_date FROM accounting_documents "+
    "WHERE id=? AND main_company_slug=? AND document_type LIKE '%IRSALIYE%' AND deleted_at IS NULL LIMIT 1"
  ).bind(dispatchId,slug).first<Row>();
  if(!dispatch)return{checked:0,matched:0};
  const partyId=text(dispatch.party_company_id),tax=cleanTax(dispatch.party_tax_no),no=normalize(dispatch.document_no);
  if(!partyId&&!tax)return{checked:0,matched:0};
  const date=text(dispatch.issue_date),epoch=date?Date.parse(date+"T00:00:00Z"):NaN;
  if(!Number.isFinite(epoch))return{checked:0,matched:0};
  const start=new Date(epoch-90*86400000).toISOString().slice(0,10);
  const end=new Date(epoch+90*86400000).toISOString().slice(0,10);
  const sql="SELECT id,raw_metadata FROM accounting_documents WHERE main_company_slug=? AND direction=? "+
    "AND document_type LIKE '%FATURA%' AND deleted_at IS NULL AND posted_at IS NULL "+
    "AND status NOT IN ('APPROVED','FINALIZING','FINALIZE_RETRY','POSTED') "+
    "AND issue_date BETWEEN ? AND ? "+
    "AND ((?<>'' AND party_company_id=?) OR (?<>'' AND party_tax_no=?)) "+
    "ORDER BY issue_date DESC LIMIT 60";
  const rows=(await c.env.DB.prepare(sql).bind(slug,text(dispatch.direction),
    start,end,partyId,partyId,tax,tax).all<Row>()).results||[];
  let checked=0,matched=0;
  for(const invoice of rows){
    const refs=safeArray(safeJson(invoice.raw_metadata).dispatchReferences)
      .map((x:unknown)=>normalize(x)).filter(Boolean);
    if(refs.length&&no&&!refs.includes(no))continue;
    checked++;
    try{
      const result=await reconcileOne(c,slug,text(invoice.id));
      if(result.status==="MATCHED")matched++;
    }catch{
      await addIssue(c,slug,text(invoice.id),"DISPATCH_RECONCILE_REVIEW",
        "İrsaliye geldi ancak otomatik fatura/irsaliye eşleştirmesi yeniden incelenmeli.","WARNING","relations");
    }
  }
  return{checked,matched};
}

function lineLotNo(line:Row,kind:"INVOICE"|"DISPATCH"){return sourceDocumentLot(safeJson(line.raw_metadata),kind)}
function rowDocument(row:Row,lines:Row[]){return{id:text(row.id),documentNo:text(row.document_no),partyCompanyId:text(row.party_company_id),partyTaxNo:cleanTax(row.party_tax_no),direction:text(row.direction),issueDate:row.issue_date,lines:lines.map(l=>({id:text(l.id),productId:text(l.product_id),productCode:text(l.product_code),supplierProductCode:text(l.supplier_product_code),description:text(l.description),quantity:numberValue(l.quantity),unitCode:text(l.unit_code),lotNo:lineLotNo(l,isDispatch(row.document_type)?"DISPATCH":"INVOICE")}))}}


// Source evidence repair: existing official outgoing HKN/DDM, never a new document.
// Existing nonempty lines are not replaced. Zero-line recovery is deliberately
// fail-closed until the separately verified source/financial repair is available.
async function refreshOutgoingModelEvidence(c:Context<AppEnv>,slug:string,doc:Row){
  if(upper(doc.direction)!=="OUTGOING"||!archiveDocumentIdentity(text(doc.document_no))||doc.posted_at||
    ["POSTED","FINALIZING","FINALIZE_RETRY","APPROVED"].includes(upper(doc.status)))return;
  const id=text(doc.id),meta=safeJson(doc.raw_metadata);
  const rows=(await c.env.DB.prepare("SELECT * FROM accounting_document_lines WHERE main_company_slug=? AND document_id=? ORDER BY line_no").bind(slug,id).all<Row>()).results||[];
  if(!rows.length){
    await addIssue(c,slug,id,"LINES_MISSING","Orijinal XML ile kalem mutabakatı ve güvenli kalem onarımı gerekli.","ERROR","lines");
    return;
  }
  if(!text(doc.xml_file_asset_id)||meta.modelEvidenceVersion===1)return;
  const asset=await readFileHubAssetForMail(c,slug,text(doc.xml_file_asset_id),20*1024*1024);
  if(!/\.xml$/i.test(text(asset.fileName))&&!/xml/i.test(text(asset.mimeType)))throw Object.assign(Error("Orijinal XML doğrulanamadı."),{code:"MODEL_SOURCE_XML_REQUIRED"});
  const raw=parseCanonicalEBelgeUbl(new TextDecoder("utf-8",{fatal:true}).decode(asset.bytes),"OUTGOING");
  const parsed=await resolveManualDirection(c,slug,"AUTO",raw,isDispatch(raw.documentType)?"IRSALIYE":"FATURA");
  const check=verifiedXmlPartyRecoveryDecision({...doc,party_company_id:null},parsed);
  const money=(a:unknown,b:unknown)=>a!=null&&b!=null&&Number.isFinite(Number(a))&&Number.isFinite(Number(b))&&Math.abs(Number(a)-Number(b))<0.005;
  const sameEttn=Boolean(normalizedEttn(doc.uuid)&&normalizedEttn(doc.uuid)===normalizedEttn(parsed.uuid));
  const owner=await mainCompanyIdentity(c,slug);
  if(!check.ok||!sameEttn||!owner.taxNos.includes(cleanTax(parsed.supplierTaxNo))||
    upper(doc.currency)!==upper(parsed.currency)||!money(doc.payable_total,parsed.payableTotal)||
    !money(doc.subtotal,parsed.subtotal)||!money(doc.tax_total,parsed.taxTotal)||
    !money(doc.discount_total,parsed.discountTotal)||!equalSourceLines(rows,parsed.lines)||
    rows.length!==parsed.lines.length)
    throw Object.assign(Error("XML ile mevcut belge/kalem kimliği uyuşmadı; belge değiştirilmedi."),{code:"MODEL_SOURCE_EVIDENCE_CONFLICT"});
  const sourceRows=new Map(parsed.lines.map((line:Row)=>[Number(line.lineNo),line]));
  const pairs=rows.map(row=>({row,line:sourceRows.get(Number(row.line_no))}));
  if(pairs.some(({row,line})=>!line||!equalSourceLines([row],[line])||
    (isInvoice(doc.document_type)&&(!money(row.line_total,line.lineTotal)||!money(row.tax_amount,line.taxAmount)||!money(row.unit_price,line.unitPrice)||!money(row.discount_total,line.discountTotal)))))
    throw Object.assign(Error("XML satır sırası veya tutarları uyuşmadı."),{code:"MODEL_SOURCE_LINE_CONFLICT"});
  const ts=now(),guard="EXISTS(SELECT 1 FROM accounting_documents d WHERE d.id=? AND d.main_company_slug=? AND d.updated_at=? AND d.posted_at IS NULL AND d.status NOT IN ('POSTED','FINALIZING','FINALIZE_RETRY','APPROVED'))";
  const statements=pairs.map(({row,line})=>c.env.DB.prepare("UPDATE accounting_document_lines SET raw_metadata=?,updated_at=? WHERE id=? AND main_company_slug=? AND document_id=? AND updated_at=? AND "+guard)
    .bind(JSON.stringify({...safeJson(row.raw_metadata),itemName:text(line.itemName),itemDescription:text(line.itemDescription),lineNote:text(line.lineNote)}),ts,row.id,slug,id,row.updated_at,id,slug,doc.updated_at));
  // Update document evidence only if every source line is still current.
  const lineGuard=rows.map(()=>"(id=? AND updated_at=?)").join(" OR ");
  statements.push(c.env.DB.prepare("UPDATE accounting_documents SET raw_metadata=?,updated_at=? WHERE id=? AND main_company_slug=? AND updated_at=? AND posted_at IS NULL AND status NOT IN ('POSTED','FINALIZING','FINALIZE_RETRY','APPROVED') AND (SELECT COUNT(*) FROM accounting_document_lines WHERE main_company_slug=? AND document_id=? AND ("+lineGuard+"))=?")
    .bind(JSON.stringify({...meta,documentNote:text(parsed.rawMetadata?.documentNote),dispatchReferences:safeArray(parsed.rawMetadata?.dispatchReferences),modelEvidenceVersion:1}),ts,id,slug,doc.updated_at,slug,id,...rows.flatMap(row=>[row.id,ts]),rows.length));
  // Limit D1 bound parameters and keep metadata only; no financial mutations.
  if(rows.length>35)throw Object.assign(Error("Kalem kapsamı otomatik kanıt yenileme sınırını aştı."),{code:"MODEL_SOURCE_LINE_LIMIT"});
  const results=await c.env.DB.batch(statements);
  if(results.some(x=>Number(x.meta?.changes)!==1))throw Object.assign(Error("Belge veya kalemler eşzamanlı değişti; yeniden kontrol gerekli."),{code:"MODEL_SOURCE_VERSION_CONFLICT"});
}

async function reconcileOne(c:Context<AppEnv>,slug:string,id:string,internalFinalize=false){
  let invoice=await c.env.DB.prepare(`SELECT * FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1`).bind(id,slug).first<Row>();
  if(!invoice)throw Object.assign(new Error("Belge bulunamadı."),{code:"NOT_FOUND"});
  if(invoice.posted_at||upper(invoice.status)==="POSTED")throw Object.assign(new Error("Muhasebeleştirilmiş belge yeniden eşleştirilemez; gerekirse yetkili düzeltme fişi kullanın."),{code:"DOCUMENT_ALREADY_POSTED"});
  if(["FINALIZING","APPROVED","FINALIZE_RETRY"].includes(upper(invoice.status)) &&
     !(internalFinalize&&upper(invoice.status)==="FINALIZING"))
    throw Object.assign(new Error("Kesin kayıt başlamış belge doğrudan eşleştirilemez."),{code:"DOCUMENT_FINALIZATION_LOCKED"});
  if(!internalFinalize&&upper(invoice.direction)==="OUTGOING"&&archiveDocumentIdentity(text(invoice.document_no))){
    await refreshOutgoingModelEvidence(c,slug,invoice);
    const latest=await c.env.DB.prepare("SELECT * FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1").bind(id,slug).first<Row>();
    if(!latest||latest.posted_at||["POSTED","FINALIZING","FINALIZE_RETRY","APPROVED"].includes(upper(latest.status)))throw Object.assign(Error("Belge değişti."),{code:"DOCUMENT_FINALIZATION_LOCKED"});
    await linkDocumentCanonicalModels(c,slug,id,text(safeJson(latest.raw_metadata).originalFileName)||text(latest.document_no)+".xml");
    invoice=await c.env.DB.prepare("SELECT * FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1").bind(id,slug).first<Row>()||latest;
  }
  if(text(invoice.party_company_id))await rerouteDocumentLines(c,slug,id,text(invoice.party_company_id));
  if(!isInvoice(invoice.document_type))return{documentId:id,status:"NOT_INVOICE",confidence:0,notes:["İrsaliye eşleştirmesi yalnız faturalarda çalışır."]};
  if(!["INCOMING","OUTGOING"].includes(upper(invoice.direction))){await addIssue(c,slug,id,"DIRECTION_UNRESOLVED","Fatura/irsaliye eşleştirmesi için belge yönü netleşmelidir.","ERROR","direction");return{documentId:id,status:"DIRECTION_UNRESOLVED",confidence:0,notes:["Belge yönü otomatik doğrulanamadı."]}}
  const invoiceLines=(await c.env.DB.prepare(`SELECT * FROM accounting_document_lines WHERE main_company_slug=? AND document_id=? ORDER BY line_no`).bind(slug,id).all<Row>()).results||[];
  const feeMeta=safeJson(invoice.raw_metadata);
  if(!internalFinalize&&feeMeta.officeDirectIntake===true&&(feeMeta.officeDirectIntakePending===true||feeMeta.incomingAccountingReview===true)){
    const refreshed=await refreshElectricityFeeAccounting(c,slug,invoice,invoiceLines);
    if(refreshed.roundingConflict) await addIssue(c,slug,id,ELECTRICITY_ACCOUNTING_ISSUE,"XML'de sıfırdan farklı yuvarlama tutarı var; net ve KDV uyuşsa da sağlayıcı teyidi gerekli.","ERROR","amounts");
    invoice=refreshed.doc;
  }
  const meta=safeJson(invoice.raw_metadata),refs=safeArray(meta.dispatchReferences).map(text).filter(Boolean);
  const requirement=dispatchRequirement(refs,invoiceLines);
  if(!requirement.required){
    // Utility/service expenses are valid payable invoices without an irsaliye.
    // Do not erase original XML/PDF, stock evidence, or financial postings.
    await resolveIssues(c,slug,id,["DISPATCH_UNMATCHED","DISPATCH_QUANTITY_MISMATCH","DISPATCH_REFERENCE_MISSING"]);
    const result={documentId:id,status:"NOT_REQUIRED",reason:requirement.reason,confidence:100,
      notes:["Gider/hizmet faturası: irsaliye eşleştirmesi zorunlu değil."]};
    await c.env.DB.prepare("UPDATE accounting_documents SET raw_metadata=?,updated_at=? WHERE id=? AND main_company_slug=? AND posted_at IS NULL")
      .bind(JSON.stringify({...meta,reconciliation:{...result,updatedAt:now()}}),now(),id,slug).run();
    return result;
  }
  const start=text(invoice.issue_date)?new Date(new Date(invoice.issue_date).getTime()-90*86400000).toISOString().slice(0,10):"1900-01-01",end=text(invoice.issue_date)?new Date(new Date(invoice.issue_date).getTime()+90*86400000).toISOString().slice(0,10):"2999-12-31";
  const candidateRows=await readReconciliationCandidates(c.env.DB,slug,invoice,start,end);
  const candidates=candidateRows.map(({doc,lines})=>rowDocument(doc,lines));
  const result=reconcileEBelgeInvoice(rowDocument(invoice,invoiceLines),candidates,refs);
  await resolveIssues(c,slug,id,["DISPATCH_UNMATCHED","DISPATCH_QUANTITY_MISMATCH","DISPATCH_REFERENCE_MISSING","LOT_REQUIRED","LOT_CONFLICT","PHYSICAL_RECEIPT_PENDING"]);
  await c.env.DB.prepare(`DELETE FROM accounting_document_relations WHERE main_company_slug=? AND document_id=? AND relation_type='INVOICE_OF'`).bind(slug,id).run();
  for(const linked of result.linkedDispatches)await c.env.DB.prepare(`INSERT OR IGNORE INTO accounting_document_relations(id,main_company_slug,document_id,related_document_id,relation_type,created_at) VALUES(?,?,?,?,?,?)`).bind(crypto.randomUUID(),slug,id,linked.id,"INVOICE_OF",now()).run();
  const kozProfile=await scopedKozbeyDocumentProfile(c,slug,invoice);
  for(const line of result.lines){
    const current=invoiceLines.find(x=>text(x.id)===line.invoiceLineId);if(!current)continue;
    const currentRaw=safeJson(current.raw_metadata),product=text(current.product_id)?await getEBelgeProduct(c,slug,text(current.product_id)):null,lotPolicy=kozProfile?"NONE":persistedSupplierLotPolicy(product,currentRaw.routingType,currentRaw,supplierLotSnapshot(invoice)),invoiceLotNo=sourceDocumentLot(currentRaw,"INVOICE");
    const waitingForCounterDocument=lotPolicy==="REQUIRED"&&!invoiceLotNo&&result.linkedDispatches.length===0;
    const lotResult=waitingForCounterDocument?{policy:lotPolicy,status:"WAITING_COUNTER_DOCUMENT",resolvedLotNo:"",dispatchLotNo:"",invoiceLotNo,canPostStock:false,requiresReview:false,message:"Fatura/irsaliye eşleşmesi ve LOT kaynağı bekleniyor.",lotAllocations:[]}:resolveAllocatedLotEvidence({policy:lotPolicy,invoiceLotNo,invoicedQuantity:current.quantity,allocations:line.allocations});
    const raw={...currentRaw,lotPolicy,lotRequired:lotPolicy==="REQUIRED",invoiceLotNo,lotNo:lotResult.resolvedLotNo,lotAllocations:lotResult.lotAllocations,lotReconciliationStatus:lotResult.status,lotReconciliationMessage:lotResult.message,lotCanPostStock:lotResult.canPostStock,lotRequiresReview:lotResult.requiresReview,reconciliation:{status:line.status,allocations:lotResult.lotAllocations,difference:line.difference,updatedAt:now()}};
    await c.env.DB.prepare(`UPDATE accounting_document_lines SET match_status=?,match_confidence=?,raw_metadata=?,updated_at=? WHERE id=? AND main_company_slug=? AND document_id=?`).bind(line.status,result.confidence/100,JSON.stringify(raw),now(),current.id,slug,id).run();
    if(lotResult.status==="CONFLICT")await addIssue(c,slug,id,"LOT_CONFLICT",`${text(current.description)||"Ürün"}: ${lotResult.message}`,"ERROR","lines");
    if(result.linkedDispatches.length>0&&!requiredLotCoverageComplete({policy:lotPolicy,quantity:current.quantity,lotNo:lotResult.resolvedLotNo,lotAllocations:lotResult.lotAllocations}))await addIssue(c,slug,id,"LOT_REQUIRED",`${text(current.description)||"Ürün"} için fatura ve bağlı irsaliyede LOT bulunamadı veya miktar kapsamı tamamlanmadı.`,"ERROR","lines");
  }
  if(result.status==="UNMATCHED")await addIssue(c,slug,id,"DISPATCH_UNMATCHED","Fatura için uygun irsaliye bulunamadı.","WARNING","relations");
  if(result.status==="MISMATCH"||result.status==="PARTIAL")await addIssue(c,slug,id,"DISPATCH_QUANTITY_MISMATCH",result.notes.join(" ")||"Fatura ve irsaliye miktarları kontrol gerektiriyor.","WARNING","lines");
  if(result.explicitReferences.length&&!result.linkedDispatches.some(x=>x.explicitReference))await addIssue(c,slug,id,"DISPATCH_REFERENCE_MISSING","Faturadaki irsaliye referansı belge havuzunda bulunamadı.","ERROR","relations");
  await c.env.DB.prepare(`UPDATE accounting_documents SET raw_metadata=?,updated_at=? WHERE id=? AND main_company_slug=?`).bind(JSON.stringify({...meta,reconciliation:{...result,updatedAt:now()}}),now(),id,slug).run();
  return{documentId:id,...result};
}

const ELECTRICITY_ACCOUNTING_ISSUE="INCOMING_ACCOUNTING_AMOUNTS_REVIEW";
type ElectricityProof=NonNullable<ReturnType<typeof readSingleElectricityLateFee>>;
const centsMatch=(v:unknown,cents:number)=>typeof v==="number"&&Math.abs(v*100-cents)<0.00001;
async function electricityFeeAccountingProof(c:Context<AppEnv>,slug:string,doc:Row,lines:Row[]):Promise<{proof:ElectricityProof;sha:string}|null>{
 const meta=safeJson(doc.raw_metadata),pdfCode=text(meta.officePdfReviewCode);
 if(doc.record_scope!=="OFFICIAL"||doc.provider_type!=="ISNET"||doc.source_type!=="ISNET_DIRECT"||
    doc.direction!=="INCOMING"||doc.document_type!=="GELEN_FATURA"||doc.currency!=="TRY"||
    meta.officeDirectIntake!==true||meta.ublVerified!==true||
    meta.officePdfConflictPending===true||(pdfCode!==""&&pdfCode!=="INTAKE_PDF_MISSING")||
    (pdfCode==="INTAKE_PDF_MISSING"&&text(doc.pdf_file_asset_id))||lines.length!==1)return null;
 const line=lines[0]!,raw=safeJson(line.raw_metadata),xmlId=text(doc.xml_file_asset_id),ettn=normalizedEttn(doc.uuid);
 if(!xmlId||!ettn||ettn!==normalizedEttn(doc.provider_document_id)||
    !text(doc.party_company_id)||normalize(raw.expenseCategoryName)!=="ELEKTRIK ENERJI"||
    raw.routingType!=="EXPENSE"||raw.lotPolicy!=="NONE"||raw.lotRequired===true||raw.chemical===true||
    raw.productIdentityNeedsReview===true||text(raw.lotNo||raw.invoiceLotNo||raw.dispatchLotNo)||
    safeArray(raw.lotAllocations).length||text(line.product_code||line.supplier_product_code)||
    line.quantity!==0||line.unit_code!=="C62"||line.unit_price!==0||line.tax_amount!==0||line.tax_rate!==0||
    line.discount_total!==0)return null;
 const [owner,party,asset]=await Promise.all([
  c.env.DB.prepare("SELECT tax_number FROM main_companies WHERE slug=? AND is_active=1 LIMIT 2").bind(slug).all<Row>(),
  c.env.DB.prepare("SELECT id,tax_no,name FROM companies WHERE main_company_slug=? AND id=? AND deleted_at IS NULL AND is_active=1").bind(slug,doc.party_company_id).first<Row>(),
  c.env.DB.prepare("SELECT a.sha256 FROM file_hub_assets a JOIN accounting_documents d ON d.xml_file_asset_id=a.id AND d.main_company_slug=a.main_company_slug WHERE a.main_company_slug=? AND a.id=? AND d.id=? AND "+originalPresentSql("XML")).bind(slug,xmlId,doc.id).first<Row>(),
 ]);
 const ownerTax=text(owner.results?.[0]?.tax_number),partyTax=text(party?.tax_no),sha=text(asset?.sha256).toLowerCase();
 if(owner.results?.length!==1||!party||!/^\d{10,11}$/.test(partyTax)||partyTax!==text(doc.party_tax_no)||
    ownerTax===partyTax||!/(?:^| )ELEKTRIK(?: |$)/.test(normalize(party.name))||!/^[0-9a-f]{64}$/.test(sha))return null;
 try{
  const original=await readFileHubAssetForMail(c,slug,xmlId,8*1024*1024),bytes=Uint8Array.from(original.bytes).buffer;
  if(await officePairSha(bytes)!==sha)return null;
  const day=text(doc.issue_date),identity=validateOfficeArchiveXml(bytes,{source:"INVOICE_IN",ettn:ettn.toLowerCase()},ownerTax,day,day);
  if(identity.no!==doc.document_no||identity.date!==day||identity.direction!=="INCOMING")return null;
  const xml=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
  const parsed=parseCanonicalEBelgeUbl(xml,"INCOMING"),proof=readSingleElectricityLateFee(xml);
  if(!proof||parsed.rawMetadata?.ublVerified!==true||parsed.rawMetadata?.invoiceAmountsPresent!==true||
    parsed.supplierTaxNo!==partyTax||parsed.customerTaxNo!==ownerTax||parsed.lines.length!==1||
    normalize(parsed.lines[0]!.description)!==normalize(line.description)||text(parsed.lines[0]!.lotNo)||
    !centsMatch(line.line_total,proof.netCents)||!centsMatch(doc.subtotal,proof.netCents)||
    !centsMatch(doc.tax_total,proof.vatCents)||!centsMatch(doc.payable_total,proof.totalCents))return null;
  return {proof,sha};
 }catch{return null;}
}
async function refreshElectricityFeeAccounting(c:Context<AppEnv>,slug:string,doc:Row,lines:Row[],duringFinalize=false){
 const evidence=await electricityFeeAccountingProof(c,slug,doc,lines);
 if(!evidence)return {doc,eligible:false,roundingConflict:false};
 if(evidence.proof.roundingConflict)return {doc,eligible:false,roundingConflict:true};
 const meta=safeJson(doc.raw_metadata);
 if(meta.incomingAccountingReview!==true&&meta.officeDirectIntakePending!==true&&meta.electricityFeeAccountingProof?.xmlSha256===evidence.sha)
   return {doc,eligible:true,roundingConflict:false};
 const ts=now(),line=lines[0]!;
 const statusSql=duringFinalize?"status='FINALIZING'":"status NOT IN ('POSTED','APPROVED','FINALIZING','FINALIZE_RETRY')";
 const metadata=JSON.stringify({...meta,officeDirectIntakePending:false,incomingAccountingReview:false,
   electricityFeeAccountingProof:{...evidence.proof,xmlSha256:evidence.sha}});
 const result=await c.env.DB.batch([
   c.env.DB.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM accounting_documents d WHERE d.id=? AND d.main_company_slug=? AND d.deleted_at IS NULL AND d.posted_at IS NULL AND d."+statusSql+" AND COALESCE(d.raw_metadata,'')=? AND d.updated_at=? AND d.xml_file_asset_id=?) AND (SELECT COUNT(*) FROM accounting_document_lines WHERE document_id=? AND main_company_slug=?)=1 AND EXISTS(SELECT 1 FROM accounting_document_lines WHERE id=? AND document_id=? AND main_company_slug=? AND updated_at=? AND COALESCE(raw_metadata,'')=?) THEN 1 ELSE abs(-9223372036854775808) END ok")
    .bind(doc.id,slug,String(doc.raw_metadata??""),doc.updated_at,doc.xml_file_asset_id,doc.id,slug,line.id,doc.id,slug,line.updated_at,String(line.raw_metadata??"")),
   c.env.DB.prepare("UPDATE accounting_documents SET raw_metadata=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(metadata,ts,doc.id,slug),
   c.env.DB.prepare("UPDATE accounting_document_issues SET is_resolved=1,resolved_at=? WHERE main_company_slug=? AND document_id=? AND issue_code=? AND is_resolved=0").bind(ts,slug,doc.id,ELECTRICITY_ACCOUNTING_ISSUE),
 ]);
 if(result.length!==3||result.some(r=>r.success===false)||Number(result[1]?.meta.changes)!==1)throw Object.assign(Error("Belge değişti; kaynak yeniden kontrol edilmeli."),{code:"ELECTRICITY_FEE_SOURCE_CHANGED"});
 return {doc:{...doc,raw_metadata:metadata,updated_at:ts},eligible:true,roundingConflict:false};
}


async function validateForFinal(c:Context<AppEnv>,slug:string,id:string){
  let doc=await c.env.DB.prepare(`SELECT * FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1`).bind(id,slug).first<Row>();
  if(!doc)throw Object.assign(new Error("Belge bulunamadı."),{code:"NOT_FOUND"});
  const metadata=safeJson(doc.raw_metadata);
  let expenseXmlReady=false;
  if(metadata.officeDirectIntake===true&&(metadata.officeDirectIntakePending===true||metadata.incomingAccountingReview===true||metadata.officePdfReviewCode==="INTAKE_PDF_MISSING")){
    const sourceLines=(await c.env.DB.prepare("SELECT * FROM accounting_document_lines WHERE main_company_slug=? AND document_id=? ORDER BY line_no LIMIT 2").bind(slug,id).all<Row>()).results||[];
    const proof=await refreshElectricityFeeAccounting(c,slug,doc,sourceLines,true);
    if(proof.roundingConflict)throw Object.assign(Error("XML'de sıfırdan farklı yuvarlama tutarı var; sağlayıcı teyidi olmadan kesin kayıt yapılamaz."),{code:"ELECTRICITY_FEE_ROUNDING_CONFLICT"});
    doc=proof.doc;
    expenseXmlReady=proof.eligible;
  }
  if(safeJson(doc.raw_metadata).officeDirectIntakePending===true)throw Object.assign(Error("İşNet kaynak ve kalem doğrulaması tamamlanmadı."),{code:"INTAKE_PARTIAL_REVIEW"});
  if(text(safeJson(doc.raw_metadata).officePdfReviewCode)&&!(expenseXmlReady&&safeJson(doc.raw_metadata).officePdfReviewCode==="INTAKE_PDF_MISSING"))throw Object.assign(Error("PDF review required"),{code:"INTAKE_PDF_REVIEW_REQUIRED"});
  if(incomingDispatch(doc)&&safeJson(safeJson(doc.raw_metadata).earlySource).state==="XML_PENDING")throw Object.assign(new Error("Resmî XML mutabakatı tamamlanmadan kesin kayıt yapılamaz."),{code:"EARLY_DISPATCH_XML_PENDING"});
  if(isInvoice(doc.document_type))await reconcileOne(c,slug,id,true);
  const lines=(await c.env.DB.prepare(`SELECT * FROM accounting_document_lines WHERE main_company_slug=? AND document_id=? ORDER BY line_no`).bind(slug,id).all<Row>()).results||[];
  if(!lines.length)throw Object.assign(Error("Belge kalemleri eksik; kesin kayıt yapılamaz."),{code:"LINES_MISSING"});
  const kozProfile=await scopedKozbeyDocumentProfile(c,slug,doc);
  for(const l of lines){
    const raw=safeJson(l.raw_metadata),product=text(l.product_id)?await getEBelgeProduct(c,slug,text(l.product_id)):null;
    const route=kozProfile?productRouting(product,{...l,documentDirection:doc.direction,documentPartyTaxNo:doc.party_tax_no},kozProfile).routing:upper(raw.routingType);
    const lotPolicy=kozProfile?"NONE":persistedSupplierLotPolicy(product,route,raw,supplierLotSnapshot(doc)),lotAllocations=safeArray(raw.lotAllocations||raw.reconciliation?.allocations);
    if(raw.lotReconciliationStatus==="CONFLICT")await addIssue(c,slug,id,"LOT_CONFLICT",`${text(l.description)||"Ürün"} fatura/irsaliye LOT bilgileri çelişiyor.`,"ERROR","lines");
    if(!requiredLotCoverageComplete({policy:lotPolicy,quantity:l.quantity,lotNo:raw.lotNo,lotAllocations}))await addIssue(c,slug,id,"LOT_REQUIRED",`${text(l.description)||"Ürün"} için LOT/fiziksel miktar kapsamı tamamlanmadan son onay verilemez.`,"ERROR","lines");
    if(["STOCK","BOYAHANE","CONSUMABLE"].includes(route)&&!text(l.product_id))await addIssue(c,slug,id,"PRODUCT_UNMATCHED",`${text(l.description)||"Stok/Boyahane kalemi"} için ürün kartı zorunludur.`,"ERROR","lines");
    if(raw.productIdentityNeedsReview===true)await addIssue(c,slug,id,"PRODUCT_IDENTITY_REVIEW",
      "Ürün kimliği veya ambalaj çeşidi çakışıyor. Kesin ürün seçimi yapılmalıdır.","ERROR","lines");
    if(["STOCK","BOYAHANE","CONSUMABLE"].includes(route)&&raw.packageReviewRequired===true&&!text(raw.packageReviewConfirmedAt))
      await addIssue(c,slug,id,"PACKAGE_STOCK_REVIEW_REQUIRED",
        "Ambalajın kilogram karşılığı onaylanmadan fiziksel stok girişi yapılamaz.","ERROR","lines");
    if(upper(raw.routingType)==="BOYAHANE"&&product){const lots=[text(raw.lotNo),...lotAllocations.map((a:Row)=>text(a.lotNo))].filter(Boolean);for(const lotNo of [...new Set(lots)])await validateEBelgeChemicalReceipt(c,slug,{product,lotNo})}
  }
  const blocking=await c.env.DB.prepare(`SELECT COUNT(*) n FROM accounting_document_issues i JOIN accounting_documents d ON d.id=i.document_id AND d.main_company_slug=i.main_company_slug WHERE i.main_company_slug=? AND i.document_id=? AND i.is_resolved=0 AND UPPER(COALESCE(i.severity,'')) IN ('ERROR','CRITICAL') AND NOT ${modelFollowupSql()}`).bind(slug,id).first<Row>();
  if(numberValue(blocking?.n)>0)throw Object.assign(new Error("Belgede çözülmemiş kritik kontroller var."),{code:"BLOCKING_ISSUES"});
  if(isInvoice(doc.document_type)&&!text(doc.party_company_id))throw Object.assign(new Error("Fatura firma/cari ile eşleşmeden son onay verilemez."),{code:"COMPANY_REQUIRED"});
  return{doc,lines};
}

async function dispatchSource(c:Context<AppEnv>,slug:string,allocation:Row){
  const [document,line]=await Promise.all([
    c.env.DB.prepare(`SELECT * FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1`).bind(text(allocation.dispatchId),slug).first<Row>(),
    c.env.DB.prepare(`SELECT * FROM accounting_document_lines WHERE id=? AND document_id=? AND main_company_slug=? LIMIT 1`).bind(text(allocation.dispatchLineId),text(allocation.dispatchId),slug).first<Row>(),
  ]);
  return document&&line?{document,line}:null;
}

async function routeOnePhysical(c:Context<AppEnv>,slug:string,args:{physicalDocument:Row;physicalLine:Row;financialDocument?:Row|null;financialLine?:Row|null;financialAllocatedQuantity?:number;lotNo:string;routing:string;product:Row;provisional?:boolean;sourceType:string}){
  if(args.routing==="BOYAHANE")return recordBoyahanePhysicalReceipt(c,slug,{physicalDocument:args.physicalDocument,physicalLine:args.physicalLine,product:args.product,lotNo:args.lotNo,supplierCompanyId:text(args.physicalDocument.party_company_id||args.financialDocument?.party_company_id),sourceType:args.sourceType,provisional:args.provisional===true,financialDocument:args.financialDocument||null,financialLine:args.financialLine||null,financialAllocatedQuantity:args.financialAllocatedQuantity,financialAllocatedTotal:args.financialLine&&numberValue(args.financialLine.quantity)>0&&args.financialAllocatedQuantity!==undefined?numberValue(args.financialLine.line_total)*(args.financialAllocatedQuantity/numberValue(args.financialLine.quantity)):undefined});
  return recordGenericPhysicalReceipt(c,slug,{physicalDocument:args.physicalDocument,physicalLine:args.physicalLine,productId:text(args.product.id),lotNo:args.lotNo,sourceType:args.sourceType,provisional:args.provisional===true,financialDocument:args.financialDocument||null,financialLine:args.financialLine||null});
}

async function routeStockAndLots(c:Context<AppEnv>,slug:string,doc:Row,lines:Row[]){
  if(upper(doc.direction)!=="INCOMING"||(!isInvoice(doc.document_type)&&!isDispatch(doc.document_type)))return{stockMovements:0,lots:0,pendingPhysicalReceipts:0};
  const documentIsDispatch=isDispatch(doc.document_type),documentIsInvoice=isInvoice(doc.document_type);
  let stockMovements=0,lots=0,pendingPhysicalReceipts=0;
  for(const l of lines){
    if(!text(l.product_id))continue;
    const raw=safeJson(l.raw_metadata),routing=upper(raw.routingType);
    if(!["STOCK","BOYAHANE","CONSUMABLE"].includes(routing))continue;
    const product=await getEBelgeProduct(c,slug,text(l.product_id));
    if(!product)throw Object.assign(new Error(`${text(l.description)||"Ürün"} ürün kartı bulunamadı.`),{code:"PRODUCT_NOT_FOUND"});
    const lotPolicy=resolveProductLotPolicy(product,routing),directLot=text(raw.dispatchLotNo||raw.lotNo||raw.invoiceLotNo);

    if(documentIsDispatch){
      if(lotPolicy==="REQUIRED"&&!directLot)throw Object.assign(new Error(`${text(l.description)||"Ürün"} için irsaliye LOT'u zorunludur.`),{code:"LOT_REQUIRED"});
      const receipt=await routeOnePhysical(c,slug,{physicalDocument:doc,physicalLine:l,lotNo:directLot,routing:routing==="CONSUMABLE"?"STOCK":routing,product,sourceType:"E_BELGE_DISPATCH"});
      if(receipt.created||receipt.movementCreated)stockMovements++;
      if(receipt.created&&routing==="BOYAHANE")lots++;
      continue;
    }

    const allocations=safeArray(raw.lotAllocations||raw.reconciliation?.allocations).filter((a:Row)=>text(a.dispatchId)&&text(a.dispatchLineId)&&numberValue(a.quantity)>0);
    if(documentIsInvoice&&allocations.length){
      const seen=new Set<string>();
      for(const allocation of allocations){
        const key=`${text(allocation.dispatchId)}:${text(allocation.dispatchLineId)}`;if(seen.has(key))continue;seen.add(key);
        const source=await dispatchSource(c,slug,allocation);if(!source){pendingPhysicalReceipts++;continue}
        const sourceRaw=safeJson(source.line.raw_metadata),allocationLot=text(allocation.lotNo||sourceRaw.dispatchLotNo||sourceRaw.lotNo||raw.invoiceLotNo||raw.lotNo);
        if(lotPolicy==="REQUIRED"&&!allocationLot)throw Object.assign(new Error(`${text(l.description)||"Ürün"} için bağlı irsaliye/fatura LOT'u eksik.`),{code:"LOT_REQUIRED"});
        const receipt=await routeOnePhysical(c,slug,{physicalDocument:source.document,physicalLine:source.line,financialDocument:doc,financialLine:l,financialAllocatedQuantity:numberValue(allocation.quantity),lotNo:allocationLot,routing:routing==="CONSUMABLE"?"STOCK":routing,product,sourceType:"E_BELGE_DISPATCH_LINKED_INVOICE"});
        if(receipt.created||receipt.movementCreated)stockMovements++;
        if(receipt.created&&routing==="BOYAHANE")lots++;
      }
      continue;
    }

    const allowProvisional=raw.allowInvoicePhysicalReceipt===true||raw.provisionalPhysicalReceiptApproved===true;
    if(!allowProvisional){pendingPhysicalReceipts++;await addIssue(c,slug,text(doc.id),"PHYSICAL_RECEIPT_PENDING",`${text(l.description)||"Stok kalemi"} için bağlı irsaliye veya onaylı manuel fiziksel giriş bekleniyor.`,"WARNING","lines");continue}
    if(lotPolicy==="REQUIRED"&&!directLot)throw Object.assign(new Error(`${text(l.description)||"Ürün"} için geçici fatura stok girişinde LOT zorunludur.`),{code:"LOT_REQUIRED"});
    const receipt=await routeOnePhysical(c,slug,{physicalDocument:doc,physicalLine:l,financialDocument:doc,financialLine:l,financialAllocatedQuantity:numberValue(l.quantity),lotNo:directLot,routing:routing==="CONSUMABLE"?"STOCK":routing,product,provisional:true,sourceType:"E_BELGE_INVOICE_PROVISIONAL"});
    if(receipt.created||receipt.movementCreated)stockMovements++;
    if(receipt.created&&routing==="BOYAHANE")lots++;
  }
  return{stockMovements,lots,pendingPhysicalReceipts};
}

// Canonical physical journal: actual dispatch is the source of quantity, invoice only allocates cost.
async function routePhysicalJournal(c:Context<AppEnv>,slug:string,doc:Row,lines:Row[],actor:Row={}) {
  const incoming=upper(doc.direction)==="INCOMING",dispatch=isDispatch(doc.document_type),invoice=isInvoice(doc.document_type);
  const result={stockMovements:0,lots:0,costLinks:0,pendingPhysicalReceipts:0,idempotent:0};
  if(!incoming||(!dispatch&&!invoice))return result;
  const kozProfile=await scopedKozbeyDocumentProfile(c,slug,doc);
  const kozScoped=Boolean(kozProfile);
  for(const line of lines){
    const raw=safeJson(line.raw_metadata);let route=upper(raw.routingType);
    if(!kozScoped&&!["STOCK","BOYAHANE","CONSUMABLE"].includes(route))continue;
    const productId=text(line.product_id),product=productId?await getEBelgeProduct(c,slug,productId):null;
    if(kozScoped){
      // Pending chemical items never enter the physical journal. An exact
      // supplier-scoped AMB card uses ordinary consumables on standard approval.
      route=productRouting(product,{...line,documentDirection:doc.direction,documentPartyTaxNo:doc.party_tax_no},kozProfile||{}).routing;
      if(route!=="CONSUMABLE")continue;
    }
    if(!product)throw Object.assign(new Error("Fiziksel satırın ürünü yok."),{code:"PRODUCT_NOT_FOUND"});
    const policy=kozScoped?"NONE":persistedSupplierLotPolicy(product,route,raw,supplierLotSnapshot(doc)),qty=numberValue(line.quantity);
    const productUnit=upper(product.unit||product.raw?.defaultUnit),invoiceUnit=upper(line.unit_code);
    const factor=numberValue(raw.packageWeightKg)>0&&["KG","KGM","KILOGRAM"].includes(productUnit)&&["C62","PCE","PCS","AD","ADET"].includes(invoiceUnit)?numberValue(raw.packageWeightKg):1;
    const physicalQty=qty*factor,physicalUnit=factor!==1?"KG":text(line.unit_code);
    if(qty<=0)throw Object.assign(new Error("Fiziksel miktar pozitif olmalıdır."),{code:"PHYSICAL_QUANTITY_INVALID"});
    const sourceLot=text(raw.dispatchLotNo||raw.lotNo||raw.invoiceLotNo),supplier=text(doc.party_company_id);
    if(!supplier)throw Object.assign(new Error("Fiziksel tedarikçi cari kartı zorunludur."),{code:"PHYSICAL_SUPPLIER_REQUIRED"});
    if(dispatch){
      const list=safeArray(raw.lotAllocations).filter((a:Row)=>numberValue(a.quantity)>0);
      const grouped=new Map<string,Row>();
      if(list.length){
        for(const alloc of list){
          const lot=text(alloc.lotNo||sourceLot),key=normalizeLotNo(lot);
          const current=grouped.get(key)||{lotNo:lot,quantity:0};
          current.quantity+=numberValue(alloc.quantity)*factor;
          grouped.set(key,current);
        }
        if(Math.abs([...grouped.values()].reduce((sum,a)=>sum+numberValue(a.quantity),0)-physicalQty)>0.00001)
          throw Object.assign(new Error("Çoklu LOT toplamı fiziksel irsaliye miktarıyla eşleşmiyor."),{code:"LOT_QUANTITY_MISMATCH"});
      }else grouped.set(normalizeLotNo(sourceLot),{lotNo:sourceLot,quantity:physicalQty});
      for(const allocation of grouped.values()){
        const args={tenant:slug,documentId:text(doc.id),documentLineId:text(line.id),
          physicalDocumentId:text(doc.id),physicalLineId:text(line.id),
          productId,supplierCompanyId:supplier,route,lotNo:text(allocation.lotNo),
          lotPolicy:policy,quantity:numberValue(allocation.quantity),
          unit:physicalUnit,sourceType:"E_BELGE_DISPATCH"};
        const matched=await reconcileProvisionalReceipt(c.env.DB,args);
        const receipt=matched || await postPhysicalReceipt(c.env.DB,args);
        result.idempotent+=receipt.idempotent?1:0;
        if(!receipt.idempotent){result.stockMovements++;if(route==="BOYAHANE")result.lots++}
      }
      continue;
    }
    const rawAllocations=safeArray(raw.lotAllocations||raw.reconciliation?.allocations)
      .filter((a:Row)=>text(a.dispatchId)&&text(a.dispatchLineId)&&numberValue(a.quantity)>0);
    if(rawAllocations.length){
      const grouped=new Map<string,Row>();
      for(const allocation of rawAllocations){
        const lot=text(allocation.lotNo||sourceLot),
          key=[text(allocation.dispatchId),text(allocation.dispatchLineId),normalizeLotNo(lot)].join(":");
        const current=grouped.get(key)||{...allocation,lotNo:lot,quantity:0};
        current.quantity+=numberValue(allocation.quantity);grouped.set(key,current);
      }
      if(Math.abs([...grouped.values()].reduce((sum,a)=>sum+numberValue(a.quantity),0)-qty)>0.00001)
        throw Object.assign(new Error("Faturadaki çoklu irsaliye/LOT tahsis miktarı tutarsız."),{code:"INVOICE_ALLOCATION_QUANTITY_MISMATCH"});
      for(const allocation of grouped.values()){
        const source=await dispatchSource(c,slug,allocation);
        if(!source||!isDispatch(source.document.document_type)||upper(source.document.direction)!=="INCOMING"||
           upper(source.document.status)!=="POSTED"||text(source.line.product_id)!==productId)
          throw Object.assign(new Error("Bağlı fiziksel irsaliye tamamlanmamış veya ürün farklı."),{code:"PHYSICAL_DISPATCH_REQUIRED"});
        const sourceRaw=safeJson(source.line.raw_metadata),lot=text(allocation.lotNo||sourceRaw.dispatchLotNo||sourceRaw.lotNo||sourceLot);
        const cost=numberValue(line.line_total)*(numberValue(allocation.quantity)/qty);
        const linked=await postPhysicalCostLink(c.env.DB,{
          tenant:slug,documentId:text(doc.id),documentLineId:text(line.id),invoiceId:text(doc.id),
          invoiceLineId:text(line.id),invoiceNo:text(doc.document_no),currency:text(doc.currency),
          physicalDocumentId:text(source.document.id),physicalLineId:text(source.line.id),
          productId,supplierCompanyId:text(source.document.party_company_id),route,lotNo:lot,
          lotPolicy:policy,quantity:numberValue(source.line.quantity)*(numberValue(sourceRaw.packageWeightKg)>0&&["KG","KGM","KILOGRAM"].includes(productUnit)&&["C62","AD","ADET","PCE","PCS"].includes(upper(source.line.unit_code))?numberValue(sourceRaw.packageWeightKg):1),
          allocatedQuantity:numberValue(allocation.quantity)*(numberValue(sourceRaw.packageWeightKg)>0&&["KG","KGM","KILOGRAM"].includes(productUnit)&&["C62","AD","ADET","PCE","PCS"].includes(upper(source.line.unit_code))?numberValue(sourceRaw.packageWeightKg):1),allocatedTotal:cost,
        });
        result.costLinks++;result.idempotent+=linked.idempotent?1:0;
      }
      continue;
    }
    // Invoice-first physical stock is opt-in only. The approved provisional record is
    // the only physical effect; the actual dispatch later reconciles it without adding quantity.
    const provisionalApproved=raw.allowInvoicePhysicalReceipt===true ||
      raw.provisionalPhysicalReceiptApproved===true;
    if(provisionalApproved){
      const role=upper(actor.role);
      if(!["OWNER","SUPER_ADMIN","COMPANY_OWNER","ADMIN","MUHASEBE","ACCOUNTING","FINANCE"].includes(role))
        throw Object.assign(new Error("Geçici fiziksel kabul yetkili mali kullanıcı onayı gerektirir."),
          {code:"PROVISIONAL_RECEIPT_FORBIDDEN"});
      const receiptArgs={tenant:slug,documentId:text(doc.id),documentLineId:text(line.id),
        physicalDocumentId:text(doc.id),physicalLineId:text(line.id),
        productId,supplierCompanyId:supplier,route,lotNo:sourceLot,
        lotPolicy:policy,quantity:physicalQty,unit:physicalUnit,
        provisional:true,sourceType:"E_BELGE_INVOICE_PROVISIONAL"};
      const receipt=await postPhysicalReceipt(c.env.DB,receiptArgs);
      if(!receipt.idempotent){result.stockMovements++;if(route==="BOYAHANE")result.lots++}
      const cost=await postPhysicalCostLink(c.env.DB,{...receiptArgs,
        invoiceId:text(doc.id),invoiceLineId:text(line.id),invoiceNo:text(doc.document_no),
        currency:text(doc.currency),allocatedQuantity:physicalQty,allocatedTotal:numberValue(line.line_total)});
      result.costLinks++;result.idempotent+=(receipt.idempotent?1:0)+(cost.idempotent?1:0);
      continue;
    }
    result.pendingPhysicalReceipts++;
    throw Object.assign(new Error("Fatura önce geldi. İrsaliye veya yetkili açık geçici fiziksel kabul onayı bekleniyor."),
      {code:"PHYSICAL_DISPATCH_REQUIRED"});
  }
  return result;
}


function poolFilter(filter:string){const f=upper(filter);if(f==="INCOMING_INVOICE")return{sql:`d.direction='INCOMING' AND ${financialInvoiceSql}`};if(f==="OUTGOING_INVOICE")return{sql:`d.direction='OUTGOING' AND ${financialInvoiceSql}`};if(f==="OUTGOING_EINVOICE")return{sql:`d.direction='OUTGOING' AND ${financialInvoiceSql} AND d.document_type NOT LIKE '%ARSIV%'`};if(f==="OUTGOING_ARCHIVE")return{sql:`d.direction='OUTGOING' AND ${financialInvoiceSql} AND d.document_type LIKE '%ARSIV%'`};if(f==="INCOMING_DISPATCH")return{sql:`d.direction='INCOMING' AND ${dispatchTypeSql}`};if(f==="OUTGOING_DISPATCH")return{sql:`d.direction='OUTGOING' AND ${dispatchTypeSql}`};if(f==="MATCHING_WAIT")return{sql:reviewWhereSql("MATCHING")};if(f==="ISSUE")return{sql:reviewWhereSql("DOCUMENT")};if(f==="REVIEW")return{sql:"d.status IN ('INGESTED','REVIEW_REQUIRED','READY_FOR_APPROVAL','APPROVED')"};if(f==="APPROVAL_WAIT")return{sql:`(${financialInvoiceSql}) AND (${expenseApprovalSql})`};if(f==="FINANCE_REVIEW")return{sql:`${financialInvoiceSql} AND d.posted_at IS NULL AND d.status IN ('FINALIZE_RETRY','FINALIZING','APPROVED')`};if(f==="FINANCE_PENDING")return{sql:`${financialInvoiceSql} AND d.posted_at IS NULL AND d.status IN ('INGESTED','REVIEW_REQUIRED','READY_FOR_APPROVAL') AND NOT COALESCE((${expenseApprovalSql}),0)`};if(f==="MISSING_ORIGINAL")return{sql:"(NOT "+originalPresentSql("XML")+" OR NOT "+originalPresentSql("PDF")+")"};if(f==="FINANCE_HISTORY")return{sql:`${financialInvoiceSql} AND d.status='POSTED' AND d.posted_at IS NOT NULL`};if(f==="HISTORY")return{sql:"d.status='POSTED'"};return{sql:"1=1"}}

import {registerProductionUnitEvidenceRoutes} from "./production-unit-evidence-route";
import { invoiceModelDesenPermission, invoiceModelLineSummary, modelLinkDocumentForDetail, registerInvoiceLineModelRoutes } from "./e-belge-invoice-line-model";

export function registerEBelgeCenterRoutes(app:Hono<AppEnv>){
  registerEBelgeDraftRoutes(app);
  registerOfficialZeroLineRepairRoutes(app);
  registerInvoiceLineModelRoutes(app);
  registerProductionUnitEvidenceRoutes(app);
  app.get("/api/e-belge/dashboard",async c=>{
    const slug=slugOf(c).toLowerCase();
    if(!slug)return c.json(error("MAIN_COMPANY_REQUIRED","Ana firma seçimi gerekli."),400);
    const todayValue=text(c.req.query("today"))||new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Istanbul"});
    const monthStart=text(c.req.query("monthStart"))||`${todayValue.slice(0,8)}01`;
    if(!validDate(todayValue)||!validDate(monthStart)||monthStart.slice(0,7)!==todayValue.slice(0,7))return c.json(error("INVALID_DASHBOARD_PERIOD","Bugün ve ay başlangıcı aynı geçerli ayda olmalıdır."),400);
    const monthDate=new Date(`${monthStart}T00:00:00Z`);
    const previousMonthStart=new Date(Date.UTC(monthDate.getUTCFullYear(),monthDate.getUTCMonth()-1,1)).toISOString().slice(0,10);
    const previousMonthEnd=new Date(Date.UTC(monthDate.getUTCFullYear(),monthDate.getUTCMonth(),0)).toISOString().slice(0,10);
    let stage="SUMMARY";
    try {
    const start=await documentStart(c.env.DB,slug),active=documentDateSql("issue_date",start),activeD=documentDateSql("d.issue_date",start);
    const summary=await c.env.DB.prepare(`SELECT COUNT(*) total,
      SUM(CASE WHEN date(issue_date)=? THEN 1 ELSE 0 END) todayTotal,
      SUM(CASE WHEN date(issue_date)=? AND direction='INCOMING' THEN 1 ELSE 0 END) todayIncoming,
      SUM(CASE WHEN date(issue_date)=? AND direction='OUTGOING' THEN 1 ELSE 0 END) todayOutgoing,
      SUM(CASE WHEN date(issue_date) BETWEEN ? AND ? THEN 1 ELSE 0 END) monthTotal,
      SUM(CASE WHEN date(issue_date) BETWEEN ? AND ? AND direction='INCOMING' THEN 1 ELSE 0 END) monthIncoming,
      SUM(CASE WHEN date(issue_date) BETWEEN ? AND ? AND direction='OUTGOING' THEN 1 ELSE 0 END) monthOutgoing,
      SUM(CASE WHEN date(issue_date) BETWEEN ? AND ? AND direction='INCOMING' THEN COALESCE(payable_total,0) ELSE 0 END) monthIncomingAmount,
      SUM(CASE WHEN date(issue_date) BETWEEN ? AND ? AND direction='OUTGOING' THEN COALESCE(payable_total,0) ELSE 0 END) monthOutgoingAmount,
      SUM(CASE WHEN date(issue_date) BETWEEN ? AND ? THEN 1 ELSE 0 END) previousMonthTotal,
      SUM(CASE WHEN date(issue_date) BETWEEN ? AND ? AND direction='INCOMING' THEN 1 ELSE 0 END) previousMonthIncoming,
      SUM(CASE WHEN date(issue_date) BETWEEN ? AND ? AND direction='OUTGOING' THEN 1 ELSE 0 END) previousMonthOutgoing,
      SUM(CASE WHEN date(issue_date) BETWEEN ? AND ? AND direction='INCOMING' THEN COALESCE(payable_total,0) ELSE 0 END) previousMonthIncomingAmount,
      SUM(CASE WHEN date(issue_date) BETWEEN ? AND ? AND direction='OUTGOING' THEN COALESCE(payable_total,0) ELSE 0 END) previousMonthOutgoingAmount
      FROM accounting_documents WHERE main_company_slug=? AND deleted_at IS NULL AND ${active}`)
      .bind(todayValue,todayValue,todayValue,monthStart,todayValue,monthStart,todayValue,monthStart,todayValue,monthStart,todayValue,monthStart,todayValue,previousMonthStart,previousMonthEnd,previousMonthStart,previousMonthEnd,previousMonthStart,previousMonthEnd,previousMonthStart,previousMonthEnd,previousMonthStart,previousMonthEnd,slug).first<Row>();
    stage="ATTENTION";
    const attention=await c.env.DB.prepare(`SELECT COUNT(*) n FROM accounting_documents d WHERE d.main_company_slug=? AND d.deleted_at IS NULL AND ${activeD} AND ${reviewWhereSql("DOCUMENT")}`).bind(slug).first<Row>();
    stage="MATCHING";
    const matching=await c.env.DB.prepare(`SELECT COUNT(*) n FROM accounting_documents d WHERE d.main_company_slug=? AND d.deleted_at IS NULL AND ${activeD} AND ${reviewWhereSql("MATCHING")}`).bind(slug).first<Row>();
    stage="RECENT";
    const recent=await c.env.DB.prepare(`SELECT d.id,d.document_no,d.document_type,d.direction,d.party_name,d.issue_date,d.payable_total,d.currency,d.status,d.source_type,d.created_at,d.updated_at,CASE WHEN (${financialInvoiceSql}) AND (${expenseApprovalSql}) THEN 1 ELSE 0 END approval_ready,(SELECT COUNT(*) FROM accounting_document_issues i WHERE i.main_company_slug=d.main_company_slug AND i.document_id=d.id AND i.is_resolved=0 AND UPPER(COALESCE(i.severity,'')) IN ('WARNING','ERROR','CRITICAL') AND NOT ${modelFollowupSql()}) issue_count,(SELECT COUNT(*) FROM accounting_document_issues i WHERE i.main_company_slug=d.main_company_slug AND i.document_id=d.id AND i.is_resolved=0 AND ${modelFollowupSql()}) model_followup_count,${reviewCountSql("DOCUMENT")} document_issue_count,${reviewCountSql("MODEL")} model_issue_count,${reviewCountSql("PHYSICAL")} physical_issue_count,${reviewCountSql("MATCHING")} matching_issue_count,${reviewCountSql("ARCHIVE")} archive_issue_count FROM accounting_documents d WHERE d.main_company_slug=? AND d.deleted_at IS NULL AND ${activeD} ORDER BY COALESCE(d.updated_at,d.created_at) DESC,d.id DESC LIMIT 10`).bind(slug).all<Row>();
    // Independent read-only REV3 metric families. A missing optional table never
    // breaks the existing overview. Unknown is null, not a fabricated zero.
    const metrics:Row={all:{},month:{},drafts:{}};
    try{
      const keys=["INCOMING_INVOICE","OUTGOING_EINVOICE","INCOMING_DISPATCH","OUTGOING_DISPATCH","OUTGOING_ARCHIVE","MATCHING_WAIT","ISSUE","APPROVAL_WAIT"];
      const dateSql="date(d.issue_date) BETWEEN ? AND ?";
      const columns=keys.flatMap((k,i)=>[
        "COUNT(CASE WHEN "+poolFilter(k).sql+" THEN 1 END) a"+i,
        "COUNT(CASE WHEN ("+poolFilter(k).sql+") AND "+dateSql+" THEN 1 END) m"+i
      ]).join(",");
      const values=keys.flatMap(()=>[monthStart,todayValue]);
      const row=await c.env.DB.prepare("SELECT "+columns+" FROM accounting_documents d WHERE d.main_company_slug=? AND d.deleted_at IS NULL AND COALESCE(d.record_scope,'OFFICIAL')='OFFICIAL' AND "+activeD).bind(...values,slug).first<Row>();
      if(row)keys.forEach((k,i)=>{metrics.all[k]=numberValue(row["a"+i]);metrics.month[k]=numberValue(row["m"+i])});
    }catch(e){console.error("EBELGE_REV3_METRICS_UNAVAILABLE",e instanceof Error?e.message:String(e))}
    try{
      const sql=poolFilter("MISSING_ORIGINAL").sql;
      const row=await c.env.DB.prepare("SELECT COUNT(*) n,COUNT(CASE WHEN date(d.issue_date) BETWEEN ? AND ? THEN 1 END) m FROM accounting_documents d WHERE d.main_company_slug=? AND d.deleted_at IS NULL AND COALESCE(d.record_scope,'OFFICIAL')='OFFICIAL' AND "+activeD+" AND ("+sql+")").bind(monthStart,todayValue,slug).first<Row>();
      if(row){metrics.all.MISSING_ORIGINAL=numberValue(row.n);metrics.month.MISSING_ORIGINAL=numberValue(row.m)}
    }catch(e){console.error("EBELGE_REV3_FILES_UNAVAILABLE",e instanceof Error?e.message:String(e))}
    try{
      const a=await operatorAccess(c,"GET");
      if(a&&a.tenant===slug&&await operatorReadReady(c)){
        for(const key of ["INCOMING_INVOICE","INCOMING_DISPATCH"]){
          const row=await c.env.DB.prepare("SELECT COUNT(*) n,COUNT(CASE WHEN date(d.issue_date) BETWEEN ? AND ? THEN 1 END) m FROM accounting_documents d WHERE d.main_company_slug=? AND d.deleted_at IS NULL AND COALESCE(d.record_scope,'OFFICIAL')='OFFICIAL' AND "+activeD+" AND ("+poolFilter(key).sql+") AND NOT EXISTS(SELECT 1 FROM accounting_document_read_state r WHERE r.main_company_slug=d.main_company_slug AND r.document_id=d.id AND r.user_id=?)").bind(monthStart,todayValue,slug,a.userId).first<Row>();
          if(row){metrics.all[key+"_UNREAD"]=numberValue(row.n);metrics.month[key+"_UNREAD"]=numberValue(row.m)}
        }
      }
    }catch(e){console.error("EBELGE_REV3_UNREAD_UNAVAILABLE",e instanceof Error?e.message:String(e))}
    try{
      const ready=await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='accounting_document_drafts'").first();
      if(ready){
        const result=await c.env.DB.prepare("SELECT CASE WHEN kind='INVOICE' AND json_extract(payload,'$.scenario')='EARSIVFATURA' THEN 'ARCHIVE' ELSE kind END kind,state,COUNT(*) n FROM accounting_document_drafts WHERE main_company_slug=? GROUP BY 1,state").bind(slug).all<Row>();
        for(const kind of ["INVOICE","DISPATCH","ARCHIVE"]){const rows=(result.results||[]).filter(x=>x.kind===kind);metrics.drafts[kind]={active:rows.filter(x=>x.state!=="CANCELLED").reduce((n,x)=>n+numberValue(x.n),0),checked:rows.filter(x=>x.state==="CHECKED").reduce((n,x)=>n+numberValue(x.n),0),cancelled:rows.filter(x=>x.state==="CANCELLED").reduce((n,x)=>n+numberValue(x.n),0)}}
      }
    }catch(e){console.error("EBELGE_REV3_DRAFT_METRICS_UNAVAILABLE",e instanceof Error?e.message:String(e))}
    c.header("Cache-Control","no-store");
    return c.json({ok:true,data:{mainCompanySlug:slug,documentStart:start||null,today:todayValue,monthStart,previousMonthStart,previousMonthEnd,metrics,summary:{...summary,attention:numberValue(attention?.n),matchingWait:numberValue(matching?.n)},recent:recent.results||[]}});
    }catch(e){
      const requestId=c.get("requestId")||crypto.randomUUID();
      console.error(JSON.stringify({code:"EBELGE_DASHBOARD_READ_FAILED",stage,requestId,message:e instanceof Error?e.message:String(e)}));
      return c.json({ok:false,error:{code:"EBELGE_DASHBOARD_READ_FAILED",message:"Belge özeti okunamadı ("+stage+"). Veriler değiştirilmedi.",requestId}},503);
    }
  });
  app.get("/api/e-belge/pool",async c=>{const slug=slugOf(c),page=safePageInt(c.req.query("page"),1,1000000),pageSize=safePageInt(c.req.query("pageSize"),50,100),q=text(c.req.query("q")),from=text(c.req.query("from")),to=text(c.req.query("to")),status=upper(c.req.query("status")),direction=upper(c.req.query("direction")),filter=poolFilter(text(c.req.query("filter"))),printStatus=upper(c.req.query("printStatus")),where=["d.main_company_slug=?","d.deleted_at IS NULL",filter.sql],args:any[]=[slug];const family=poolDocumentFamily(c.req.query("documentFamily"));if(!family)return c.json(error("INVALID_DOCUMENT_FAMILY","Belge türü geçersiz."),400);where.push(family.sql);
  const reviewOwner=readReviewOwner(c.req.query("reviewOwner"));if(!reviewOwner)return c.json(error("INVALID_REVIEW_OWNER","Kontrol alanı geçersiz."),400);
  const physicalRouting=upper(c.req.query("physicalRouting"));
  if(physicalRouting&&(physicalRouting!=="BOYAHANE"||reviewOwner!=="PHYSICAL"))return c.json(error("INVALID_PHYSICAL_ROUTING","Ürün kontrol kapsamı geçersiz."),400);
  where.push(reviewWhereSql(reviewOwner));if(physicalRouting==="BOYAHANE")where.push(boyahaneReviewSql);
  if((from&&!validDate(from))||(to&&!validDate(to))||(from&&to&&from>to))return c.json(error("INVALID_DATE_RANGE","Geçerli bir başlangıç ve bitiş tarihi seçin; bitiş başlangıçtan önce olamaz."),400);if(direction==="INCOMING"||direction==="OUTGOING"){where.push("d.direction=?");args.push(direction)}if(status&&status!=="ALL"){where.push("UPPER(COALESCE(d.status,''))=?");args.push(status)}if(q){where.push("(UPPER(COALESCE(d.document_no,'')) LIKE UPPER(?) OR UPPER(COALESCE(d.party_name,'')) LIKE UPPER(?) OR COALESCE(d.party_tax_no,'') LIKE ?)");args.push(`%${q}%`,`%${q}%`,`%${q}%`)}if(from){where.push(c.req.query("officialOnly")==="true"?"date(COALESCE(d.issue_date,d.created_at))>=?":"COALESCE(d.issue_date,d.created_at)>=?");args.push(from)}if(to){where.push(c.req.query("officialOnly")==="true"?"date(COALESCE(d.issue_date,d.created_at))<=?":"COALESCE(d.issue_date,d.created_at)<=?");args.push(c.req.query("officialOnly")==="true"?to:`${to}T23:59:59`)}
  const dateScope=documentDateScope(c.req.query("dateScope")),start=await documentStart(c.env.DB,slug);if(!dateScope)return c.json(error("INVALID_DATE_SCOPE","Belge dönemi geçersiz."),400);
  where.push(documentDateSql("d.issue_date",start,dateScope));
  if(c.req.query("officialOnly")==="true")where.push("COALESCE(d.record_scope,'OFFICIAL')='OFFICIAL'");
  if(upper(c.req.query("readStatus"))==="UNREAD"){
    const a=await operatorAccess(c,"GET");if(!a||a.tenant!==slug)return c.json(error("FORBIDDEN","Firma yetkisi doğrulanamadı."),403);
    if(!["INCOMING_INVOICE","INCOMING_DISPATCH"].includes(upper(c.req.query("filter"))))return c.json(error("INVALID_READ_FILTER","Okunmamış filtresi gelen belgeler içindir."),400);
    if(!await operatorReadReady(c))return c.json(error("READ_SCHEMA_REQUIRED","Okunma durumu şeması henüz uygulanmadı."),503);
    where.push("COALESCE(d.record_scope,'OFFICIAL')='OFFICIAL'","NOT EXISTS(SELECT 1 FROM accounting_document_read_state r WHERE r.main_company_slug=d.main_company_slug AND r.document_id=d.id AND r.user_id=?)");args.push(a.userId);
  }
  if(printStatus){
    if(printStatus!=="PENDING"||(family.key==="ALL"?upper(c.req.query("filter"))!=="INCOMING_INVOICE":family.key!=="INCOMING_INVOICE"))
      return c.json(error("INVALID_PRINT_STATUS_FILTER","Muhasebe çıktısı bekleyen filtresi yalnız gelen faturalara uygulanır."),400);
    where.push(`NOT EXISTS(SELECT 1 FROM json_store js
      WHERE js.id='EBELGE_ACCOUNTING_PRINT_V1:'||d.main_company_slug||':'||d.id
      AND js.main_company_slug=d.main_company_slug
      AND js.scope='EBELGE_ACCOUNTING_PRINT_V1'
      AND json_extract(CASE WHEN json_valid(js.data) THEN js.data ELSE '{}' END,'$.status')='PRINTED')`);
  }
  if(c.req.query("companyBrowser")==="1"){
    const browserFamily=upper(c.req.query("browserFamily")),expectedFilter=direction==="OUTGOING"&&browserFamily==="INVOICE"?"OUTGOING_EINVOICE":`${direction}_${browserFamily}`;
    if(!["INCOMING","OUTGOING"].includes(direction)||!["INVOICE","DISPATCH"].includes(browserFamily)||upper(c.req.query("filter"))!==expectedFilter||c.req.query("officialOnly")!=="true"||c.req.query("dateScope"))return c.json(error("INVALID_BROWSER_SCOPE","Firma belge kapsamı geçersiz."),400);
    const a=await operatorAccess(c,"GET");if(!a||a.tenant!==slug)return c.json(error("FORBIDDEN","Firma yetkisi doğrulanamadı."),403);
    const projected=await c.env.DB.prepare(companyBrowserSql(where.join(" AND "))).bind(...args).all<Row>();
    try{c.header("Cache-Control","no-store");return c.json({ok:true,data:companyBrowserProjection(projected.results||[],slug,direction,browserFamily)});}
    catch(e:any){return c.json(error("BROWSER_SCOPE_UNVERIFIED",e?.message==="BROWSER_SCOPE_TOO_LARGE"?"Belge kapsamı 2000 kaydı aşıyor; eksik sayaç gösterilmedi.":"Belge kapsamı doğrulanamadı."),409);}
  }
  const base=`FROM accounting_documents d WHERE ${where.join(" AND ")}`,count=await c.env.DB.prepare(`SELECT COUNT(*) n ${base}`).bind(...args).first<Row>(),rows=await c.env.DB.prepare(`SELECT d.*,CASE WHEN (${financialInvoiceSql}) AND (${expenseApprovalSql}) THEN 1 ELSE 0 END approval_ready,(SELECT COUNT(*) FROM accounting_document_lines l WHERE l.main_company_slug=d.main_company_slug AND l.document_id=d.id) line_count,(SELECT COUNT(*) FROM accounting_document_issues i WHERE i.main_company_slug=d.main_company_slug AND i.document_id=d.id AND i.is_resolved=0 AND UPPER(COALESCE(i.severity,'')) IN ('WARNING','ERROR','CRITICAL') AND NOT ${modelFollowupSql()}) issue_count,(SELECT COUNT(*) FROM accounting_document_issues i WHERE i.main_company_slug=d.main_company_slug AND i.document_id=d.id AND i.is_resolved=0 AND ${modelFollowupSql()}) model_followup_count,${reviewCountSql("DOCUMENT")} document_issue_count,${reviewCountSql("MODEL")} model_issue_count,${reviewCountSql("PHYSICAL")} physical_issue_count,${reviewCountSql("MATCHING")} matching_issue_count,${reviewCountSql("ARCHIVE")} archive_issue_count,(SELECT status FROM accounting_document_archive_jobs a WHERE a.main_company_slug=d.main_company_slug AND a.document_id=d.id ORDER BY a.created_at DESC LIMIT 1) archive_status ${base} ORDER BY ${eBelgePoolOrderBy(c.req.query("sortBy"),c.req.query("sortDirection"))} LIMIT ? OFFSET ?`).bind(...args,pageSize,(page-1)*pageSize).all<Row>();const stats=await c.env.DB.prepare(poolFamilyStatsSql).bind(slug).first<Row>();return c.json({ok:true,data:{items:rows.results||[],page,pageSize,total:numberValue(count?.n),stats,documentFamily:family.key,reviewOwner,physicalRouting,mainCompanySlug:slug,filterKey:upper(c.req.query("filter"))||"ALL"}})});
  app.get("/api/e-belge/file-inbox",async c=>{
    const a=await operatorAccess(c,"GET");if(!a)return c.json(error("FORBIDDEN","Firma erişimi doğrulanamadı."),403);
    const page=safePageInt(c.req.query("page"),1,1000000),pageSize=50;
    const state=upper(c.req.query("state"))||"ALL",q=text(c.req.query("q")).slice(0,150),scope=upper(c.req.query("scope"))||"ACTIVE";
    if(!["ACTIVE","ARCHIVE"].includes(scope))return c.json(error("INVALID_FILE_SCOPE","Dosya kapsamı geçersiz."),400);
    if(!["ALL","WAITING","PROCESSING","STAGED","ATTACHED","NEEDS_REVIEW","RETRY"].includes(state))return c.json(error("INVALID_STATE","Dosya durumu geçersiz."),400);
    const meta="CASE WHEN json_valid(a.metadata) THEN a.metadata ELSE '{}' END";
    const status="COALESCE(NULLIF(json_extract("+meta+",'$.accountingImportState'),''),'WAITING')";
    const pathSql="LOWER(REPLACE(l.relative_path,char(92),'/'))";
    const rootSql="LOWER(TRIM(REPLACE(COALESCE(b.root_path,''),char(92),'/'),'/'))";
    const base="FROM file_hub_assets a WHERE a.main_company_slug=? AND a.status='AVAILABLE' AND UPPER(a.extension) IN ('XML','PDF','JPG','JPEG','PNG','TIF','TIFF') AND EXISTS(SELECT 1 FROM file_hub_locations l JOIN file_hub_connections c ON c.id=l.storage_connection_id AND c.main_company_slug=l.main_company_slug JOIN file_hub_bindings b ON b.storage_connection_id=c.id AND b.main_company_slug=a.main_company_slug WHERE l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1 AND c.is_active=1 AND b.read_enabled=1 AND ((b.module_code IN ('E_BELGE','EBELGE') AND b.purpose_code='E_DOCUMENT') OR (b.module_code='MUHASEBE' AND b.purpose_code IN ('INVOICE','DELIVERY_NOTE'))) AND ("+rootSql+"='' OR "+pathSql+"="+rootSql+" OR instr("+pathSql+","+rootSql+"||'/')=1) AND instr('/'||"+pathSql+"||'/','/_inceleme/')=0 AND instr('/'||"+pathSql+"||'/','/_durum/')=0 AND instr('/'||"+pathSql+"||'/','/_uygulama/')=0 AND "+pathSql+" NOT LIKE '%.partial-%')";
    const where=[base],args:any[]=[a.tenant];
    const archiveAsset=driveArchiveAssetSql();
    if(scope==="ACTIVE")where.push("NOT ("+archiveAsset+")");
    else where.push(archiveAsset+" AND EXISTS(SELECT 1 FROM file_hub_locations l JOIN file_hub_connections c ON c.id=l.storage_connection_id AND c.main_company_slug=l.main_company_slug JOIN file_hub_bindings b ON b.storage_connection_id=c.id AND b.main_company_slug=l.main_company_slug WHERE l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1 AND c.is_active=1 AND c.provider_type='GOOGLE_DRIVE' AND b.read_enabled=1 AND b.module_code IN ('E_BELGE','EBELGE') AND b.purpose_code='E_DOCUMENT' AND ("+rootSql+"='' OR "+pathSql+"="+rootSql+" OR instr("+pathSql+","+rootSql+"||'/')=1))");
    if(q){where.push("instr(upper(a.file_name),upper(?))>0");args.push(q)}
    if(scope==="ACTIVE"&&state!=="ALL"){where.push(status+"=?");args.push(state)}
    try{
      const sql=where.join(" AND "),total=await c.env.DB.prepare("SELECT COUNT(*) n "+sql).bind(...args).first<Row>();
      const items=await c.env.DB.prepare("SELECT a.id,a.file_name,a.extension,a.size_bytes,a.source_type,a.last_seen_at,"+(scope==="ARCHIVE"?"'ARCHIVE_ONLY'":status)+" intake_state,(SELECT l.relative_path FROM file_hub_locations l JOIN file_hub_connections c ON c.id=l.storage_connection_id AND c.main_company_slug=l.main_company_slug WHERE l.main_company_slug=a.main_company_slug AND l.file_asset_id=a.id AND l.is_available=1 AND c.is_active=1 AND c.provider_type='GOOGLE_DRIVE' ORDER BY l.relative_path LIMIT 1) archive_path,(SELECT d.id FROM file_hub_relations r JOIN accounting_documents d ON d.id=r.entity_id AND d.main_company_slug=r.main_company_slug AND d.deleted_at IS NULL WHERE r.main_company_slug=a.main_company_slug AND r.file_asset_id=a.id AND r.entity_type='DOCUMENT' ORDER BY d.created_at DESC LIMIT 1) document_id "+sql+" ORDER BY a.last_seen_at DESC,a.id LIMIT ? OFFSET ?").bind(...args,pageSize,(page-1)*pageSize).all<Row>();
      c.header("Cache-Control","no-store");return c.json({ok:true,data:{mainCompanySlug:a.tenant,items:items.results||[],total:numberValue(total?.n),page,pageSize,scope}});
    }catch(e){console.error("EBELGE_FILE_INBOX_READ_FAILED",e instanceof Error?e.message:String(e));return c.json(error("FILE_INBOX_UNAVAILABLE","Dosya Kutusu okunamadı; hiçbir dosya değiştirilmedi."),503)}
  });
  app.get("/api/e-belge/documents/:id",async c=>{const slug=slugOf(c),id=c.req.param("id"),doc=await c.env.DB.prepare(`SELECT * FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1`).bind(id,slug).first<Row>();if(!doc)return c.json(error("NOT_FOUND","Belge bulunamadı."),404);const [lines,issues,relations,files,archive]=await Promise.all([c.env.DB.prepare(`SELECT * FROM accounting_document_lines WHERE main_company_slug=? AND document_id=? ORDER BY line_no`).bind(slug,id).all<Row>(),c.env.DB.prepare(`SELECT * FROM accounting_document_issues WHERE main_company_slug=? AND document_id=? ORDER BY is_resolved,severity DESC,created_at DESC`).bind(slug,id).all<Row>(),c.env.DB.prepare(`SELECT r.*,d.document_no related_document_no,d.document_type related_document_type FROM accounting_document_relations r LEFT JOIN accounting_documents d ON d.id=r.related_document_id AND d.main_company_slug=r.main_company_slug WHERE r.main_company_slug=? AND r.document_id=? ORDER BY r.created_at`).bind(slug,id).all<Row>(),c.env.DB.prepare(`SELECT a.id,a.file_name,a.extension,a.mime_type,a.size_bytes,a.sha256,a.status,a.preview_status,a.source_type,r.relation_type FROM file_hub_relations r JOIN file_hub_assets a ON a.id=r.file_asset_id AND a.main_company_slug=r.main_company_slug WHERE r.main_company_slug=? AND r.entity_type='DOCUMENT' AND r.entity_id=? ORDER BY a.created_at`).bind(slug,id).all<Row>(),c.env.DB.prepare(`SELECT * FROM accounting_document_archive_jobs WHERE main_company_slug=? AND document_id=? ORDER BY created_at DESC`).bind(slug,id).all<Row>()]);let physicalOperations:Row[]=[];let physicalStatus="READY";
    try{physicalOperations=await readPhysicalDocumentStatus(c.env.DB,slug,id)}
    catch(e:any){if(text(e?.code)==="PHYSICAL_SCHEMA_APPROVAL_REQUIRED")physicalStatus="SCHEMA_APPROVAL_REQUIRED";
      else throw e}
    const postingEvidence=["POSTED","FINALIZE_RETRY","FINALIZING","APPROVED"].includes(upper(doc.status))?await readAccountingPostingEvidence(c.env.DB,slug,doc).catch(()=>({state:"UNVERIFIED"})):null;
    const actor=await getAuthenticatedUser(c);
    const allowModelLinks=["GIDEN_FATURA","GIDEN_IRSALIYE","GELEN_IRSALIYE"].includes(doc.document_type)&&
      invoiceModelDesenPermission(actor,"view")&&await modelLinkDocumentForDetail(c.env.DB,slug,id).catch(()=>false);
    const lineModels=allowModelLinks?await invoiceModelLineSummary(c.env.DB,slug,id,lines.results||[]).catch(()=>null):null;
    return c.json({ok:true,data:{...doc,raw_metadata:safeJson(doc.raw_metadata),
      physicalOperations,physicalStatus,postingEvidence,showInvoiceModels:allowModelLinks,mayRepairSourceLines:mayOfferZeroLineRepair(doc,(lines.results||[]).length,actor,slug),
      lines:(lines.results||[]).map(x=>({...x,raw_metadata:safeJson(x.raw_metadata),...(lineModels?.has(x.id)?{model_links:lineModels.get(x.id)}:{})})),
      issues:(issues.results||[]).map(issue=>({...issue,production_followup:isModelFollowup(issue,doc.direction),review_owner:issueOwner(issue,doc.direction)})),relations:relations.results||[],files:files.results||[],
      archiveJobs:archive.results||[]}})});
  app.get("/api/e-belge/documents/:id/physical-operations",async c=>{
    const slug=slugOf(c),id=c.req.param("id"),user=await getAuthenticatedUser(c);
    if(!user?.id)return c.json(error("UNAUTHORIZED","Yetkili oturum gereklidir."),401);
    const row=await c.env.DB.prepare("SELECT id FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL").bind(id,slug).first<Row>();
    if(!row)return c.json(error("NOT_FOUND","Belge bulunamadı."),404);
    try{const records=await readPhysicalDocumentStatus(c.env.DB,slug,id);
      return c.json({ok:true,data:{status:"READY",items:records}})
    }catch(e:any){
      return c.json(error(text(e?.code)||"PHYSICAL_STATUS_FAILED",text(e?.message)||"Fiziksel durum alınamadı."),
        text(e?.code)==="PHYSICAL_SCHEMA_APPROVAL_REQUIRED"?503:500);
    }
  });
  app.get("/api/e-belge/company-suggestions",async c=>{const slug=slugOf(c),q=text(c.req.query("q")),term=`%${q}%`;const rows=await c.env.DB.prepare(`SELECT id,name,tax_no,company_type,current_balance FROM companies WHERE main_company_slug=? AND deleted_at IS NULL AND is_active=1 AND (?='' OR UPPER(name) LIKE UPPER(?) OR COALESCE(tax_no,'') LIKE ?) ORDER BY name COLLATE NOCASE LIMIT 30`).bind(slug,q,term,term).all<Row>();return c.json({ok:true,data:rows.results||[]})});
  app.post("/api/e-belge/upload",async c=>{
    const slug=slugOf(c),body=await c.req.parseBody({all:true}),direction=explicitEBelgeDirection(body.direction),kind=upper(body.documentKind||"AUTO");
    let rawFiles:any=body.files||body.file||[];const files=(Array.isArray(rawFiles)?rawFiles:[rawFiles]).filter((x:any)=>x instanceof File) as File[];
    if(!files.length)return c.json(error("FILES_REQUIRED","Yüklenecek XML/PDF/görsel bulunamadı."),400);
    const manualOnly=text(body.manualOnly)==="true";
    const manualData=manualOnly?safeJson(body.manualData):null;
    if(manualOnly){
      const user=await getAuthenticatedUser(c);
      if(!user?.id)return c.json(error("UNAUTHORIZED","Manuel belge kaydı için oturum gerekli."),401);
      if(!accountingTenantReadAllowed(user,slug)||!accountingAccess(user,"POST",c.req.path))return c.json(error("ACCOUNTING_FORBIDDEN","Bu firmada muhasebe kayıt yetkisi gerekli."),403);
      if(files.length!==1)return c.json(error("MANUAL_ONE_FILE","Manuel kayıtta tek kaynak dosya seçin."),400);
    }
    if(files.length>MAX_FILES)return c.json(error("TOO_MANY_FILES",`Tek seferde en fazla ${MAX_FILES} dosya yüklenebilir.`),413);
    const previews=files.map((_,index)=>{const raw=(body as any)[`preview_${index}`];return (Array.isArray(raw)?raw[0]:raw) instanceof File?(Array.isArray(raw)?raw[0]:raw) as File:null});
    const total=files.reduce((s,f)=>s+f.size,0)+previews.reduce((s,f)=>s+(f?.size||0),0);
    if(total>MAX_REQUEST_BYTES)return c.json(error("REQUEST_TOO_LARGE","Toplam yükleme ve OCR önizleme boyutu 80 MB sınırını aşıyor."),413);
    const items=[],errors=[];
    for(let index=0;index<files.length;index+=1){const file=files[index];try{items.push({fileName:file.name,...await uploadOne(c,slug,file,direction,kind,previews[index],manualData)})}catch(e:any){errors.push({fileName:file.name,code:text(e?.code)||"UPLOAD_FAILED",message:text(e?.message)||"Belge alınamadı."})}}
    const autoReconcile=[],reconcileIds=new Set<string>();
    const uploadedIds=[...new Set(items.filter((item:any)=>!item.sourceConflict).map((item:any)=>text(item.documentId)).filter(Boolean))];
    for(const documentId of uploadedIds){
      const doc=await c.env.DB.prepare("SELECT id,document_type,direction,party_company_id,party_tax_no,party_name,issue_date,created_at FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1").bind(documentId,slug).first<Row>();
      if(!doc||!["INCOMING","OUTGOING"].includes(upper(doc.direction)))continue;
      if(isInvoice(doc.document_type)){reconcileIds.add(documentId);continue}
      if(!isDispatch(doc.document_type))continue;
      const companyId=text(doc.party_company_id),taxNo=cleanTax(doc.party_tax_no),partyName=text(doc.party_name),base=text(doc.issue_date||doc.created_at);
      if(!companyId&&!taxNo&&!partyName)continue;
      const start=base?new Date(new Date(base).getTime()-90*86400000).toISOString().slice(0,10):"1900-01-01",end=base?new Date(new Date(base).getTime()+90*86400000).toISOString().slice(0,10):"2999-12-31";
      const related=(await c.env.DB.prepare(`SELECT id FROM accounting_documents WHERE main_company_slug=? AND deleted_at IS NULL AND direction=? AND document_type LIKE '%FATURA%' AND COALESCE(issue_date,created_at) BETWEEN ? AND ? AND ((?<>'' AND party_company_id=?) OR (?<>'' AND COALESCE(party_tax_no,'')=?) OR (?<>'' AND UPPER(COALESCE(party_name,''))=UPPER(?))) LIMIT 200`).bind(slug,doc.direction,start,end,companyId,companyId,taxNo,taxNo,partyName,partyName).all<Row>()).results||[];
      for(const row of related)reconcileIds.add(text(row.id));
    }
    for(const documentId of reconcileIds){try{autoReconcile.push(await reconcileOne(c,slug,documentId))}catch(e:any){autoReconcile.push({documentId,status:"ERROR",message:text(e?.message)||"Otomatik eşleştirme tamamlanamadı."})}}
    return c.json({ok:errors.length===0,data:{items,errors,total:files.length,autoReconcile}},errors.length?207:201);

  });
  app.patch("/api/e-belge/documents/:id",async c=>{
    const slug=slugOf(c),id=c.req.param("id"),b=await c.req.json<Row>().catch(()=>({})),doc=await c.env.DB.prepare(`SELECT * FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL`).bind(id,slug).first<Row>();
    if(!doc)return c.json(error("NOT_FOUND","Belge bulunamadı."),404);
    if(doc.posted_at||["POSTED","FINALIZING","APPROVED","FINALIZE_RETRY"].includes(upper(doc.status)))
      return c.json(error("DOCUMENT_FINALIZATION_LOCKED","Kesin kayıt/inceleme aşamasındaki belge doğrudan değiştirilemez."),409);
    let companyId=text(doc.party_company_id),partyName=text(doc.party_name),partyTaxNo=cleanTax(doc.party_tax_no);
    if(Object.prototype.hasOwnProperty.call(b,"partyCompanyId")&&text(b.partyCompanyId)){
      const company=await c.env.DB.prepare(`SELECT id,name,tax_no FROM companies WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1`).bind(text(b.partyCompanyId),slug).first<Row>();
      if(!company)return c.json(error("COMPANY_NOT_FOUND","Seçilen firma bulunamadı."),404);
      const documentTax=cleanTax(doc.party_tax_no),selectedTax=cleanTax(company.tax_no);
      if(/^[0-9]{10,11}$/.test(documentTax)&&documentTax!==selectedTax)
        return c.json(error("COMPANY_VKN_MISMATCH","Belgedeki VKN/TCKN ile seçilen firma farklı. Yanlış cari eşleştirmesi engellendi."),409);
      if(b.saveAlias!==false&&partyName&&normalize(partyName)!==normalize(company.name))await saveCompanyAlias(c,slug,text(company.id),partyName);
      companyId=text(company.id);partyName=text(company.name);partyTaxNo=cleanTax(company.tax_no);await resolveIssues(c,slug,id,["PARTY_UNMATCHED","OUTGOING_COUNTERPARTY_REVIEW"]);
    }
    const targetDirection=Object.prototype.hasOwnProperty.call(b,"direction")?explicitEBelgeDirection(b.direction):upper(doc.direction);
    if(targetDirection==="AUTO")return c.json(error("DIRECTION_REQUIRED","Belge yönü GELEN veya GİDEN olmalıdır."),400);
    const requestedType=text(b.documentType||b.documentKind),kind=requestedType||text(doc.document_type),targetType=documentTypeOf(kind,targetDirection);
    const documentNo=Object.prototype.hasOwnProperty.call(b,"documentNo")?text(b.documentNo):text(doc.document_no),issueDate=Object.prototype.hasOwnProperty.call(b,"issueDate")?text(b.issueDate):text(doc.issue_date),dueDate=Object.prototype.hasOwnProperty.call(b,"dueDate")?text(b.dueDate):text(doc.due_date),currency=Object.prototype.hasOwnProperty.call(b,"currency")?upper(b.currency):upper(doc.currency)||"TRY",note=Object.prototype.hasOwnProperty.call(b,"note")?text(b.note):text(doc.note);
    const updated=await c.env.DB.prepare(`UPDATE accounting_documents SET direction=?,document_type=?,document_no=?,issue_date=?,due_date=?,currency=?,party_company_id=?,party_name=?,party_tax_no=?,note=?,status='REVIEW_REQUIRED',updated_at=? WHERE id=? AND main_company_slug=? AND posted_at IS NULL AND status NOT IN ('POSTED','FINALIZING','FINALIZE_RETRY','APPROVED')`).bind(targetDirection,targetType,documentNo||null,issueDate||null,dueDate||null,currency||"TRY",companyId||null,partyName||null,partyTaxNo||null,note||null,now(),id,slug).run();
    if(Number(updated.meta?.changes)!==1)return c.json(error("DOCUMENT_FINALIZATION_LOCKED","Belge bu sırada kesin kayda geçti; tekrar açıp kontrol edin."),409);
    if(companyId)await rerouteDocumentLines(c,slug,id,companyId);
    await resolveIssues(c,slug,id,["DIRECTION_UNRESOLVED"]);
    return c.json({ok:true,data:{id,direction:targetDirection,documentType:targetType}});
  });

  /** Bounded tenant-scoped, user-approved backfill for old XML documents.
   * Never auto-post, invent missing identities, or approve an invoice.
   * Keyset cursor makes repeated calls resumable and avoids duplicate cards.
   */
  app.post("/api/e-belge/recover-companies-batch",async c=>{
    const user=await getAuthenticatedUser(c);
    if(!user?.id)return c.json(error("UNAUTHORIZED","Muhasebe için oturum gerekli."),401);
    const b=await c.req.json<Row>().catch(()=>({}));
    const slug=slugOf(c,b);
    if(!slug||!accountingTenantReadAllowed(user,slug)||!accountingAccess(user,"POST",c.req.path))
      return c.json(error("ACCOUNTING_FORBIDDEN","Firma/cari eşleştirme yetkisi gerekli."),403);
    if(b.confirmed!==true)return c.json(error("COMPANY_BATCH_APPROVAL_REQUIRED","XML'den toplu cari eşleştirmeyi açıkça onaylayın."),400);
    const cursor=safeJson(b.cursor),afterTime=text(cursor.createdAt),afterId=text(cursor.id);
    if(afterTime&&(!/^\\d{4}-\\d{2}-\\d{2}T/.test(afterTime)||!afterId||afterId.length>128))
      return c.json(error("INVALID_CURSOR","Eşleştirme devam konumu geçersiz."),400);
    const rows=(await c.env.DB.prepare(`SELECT d.*
      FROM accounting_documents d
      WHERE d.main_company_slug=? AND d.deleted_at IS NULL AND d.posted_at IS NULL
        AND COALESCE(d.record_scope,'OFFICIAL')='OFFICIAL'
        AND d.xml_file_asset_id IS NOT NULL
        AND COALESCE(TRIM(d.party_company_id),'')=''
        AND d.status NOT IN ('POSTED','FINALIZING','FINALIZE_RETRY','APPROVED')
        AND (d.created_at>? OR (d.created_at=? AND d.id>?))
      ORDER BY d.created_at ASC,d.id ASC LIMIT 21`)
      .bind(slug,afterTime,afterTime,afterId).all<Row>()).results||[];
    const batch=rows.slice(0,20),out={scanned:0,created:0,linked:0,reviewRequired:0,routingReview:0,errors:0};
    for(const doc of batch){
      out.scanned+=1;
      try{
        const source=await readFileHubAssetForMail(c,slug,text(doc.xml_file_asset_id),20*1024*1024);
        if(!/\\.xml$/i.test(text(source.fileName))&&!/xml/i.test(text(source.mimeType))){out.reviewRequired++;continue}
        const xml=parseCanonicalEBelgeUbl(new TextDecoder("utf-8",{fatal:false}).decode(source.bytes),"INCOMING");
        const parsed=await resolveManualDirection(c,slug,"AUTO",xml,isDispatch(xml.documentType)?"IRSALIYE":"FATURA");
        const decision=verifiedXmlPartyRecoveryDecision(doc,parsed);
        if(!decision.ok){out.reviewRequired++;continue}
        const card=await ensureOfficialXmlCompany(c,slug,parsed);
        if(!card?.id){out.reviewRequired++;continue}
        const match=await matchCompany(c,slug,text(parsed.partyName),cleanTax(parsed.partyTaxNo));
        if(!match.companyId||match.companyId!==card.id){out.reviewRequired++;continue}
        const result=await c.env.DB.prepare(`UPDATE accounting_documents SET party_company_id=?,updated_at=?
          WHERE id=? AND main_company_slug=? AND COALESCE(TRIM(party_company_id),'')=''
            AND posted_at IS NULL AND status NOT IN ('POSTED','FINALIZING','FINALIZE_RETRY','APPROVED')`)
          .bind(match.companyId,now(),doc.id,slug).run();
        if(Number(result.meta?.changes)!==1){out.reviewRequired++;continue}
        await resolveIssues(c,slug,text(doc.id),["PARTY_UNMATCHED"]);
        out.linked+=1;if(card.created===true)out.created+=1;
        try{await rerouteDocumentLines(c,slug,text(doc.id),match.companyId)}
        catch{
          out.routingReview+=1;
          await addIssue(c,slug,text(doc.id),"PRODUCT_ROUTING_REVIEW",
            "Cari doğrulandı; ürün, gider ve LOT yönlendirmesi ayrıca incelenmeli.","WARNING","lines").catch(()=>undefined);
        }
        // Existing or new utility expense lines must not inherit spurious
        // dispatch warnings. Physical stock and explicit XML references stay gated.
        if(isInvoice(doc.document_type))
          await reconcileOne(c,slug,text(doc.id)).catch(()=>undefined);
      }catch{out.errors+=1}
    }
    const last=batch[batch.length-1],hasMore=rows.length>20;
    return c.json({ok:true,data:{...out,hasMore,
      nextCursor:hasMore&&last?{createdAt:text(last.created_at),id:text(last.id)}:null,
      completed:!hasMore,financialPosting:false}});
  });

  app.post("/api/e-belge/documents/:id/recover-company-from-xml",async c=>{
    const user=await getAuthenticatedUser(c);
    if(!user?.id)return c.json(error("UNAUTHORIZED","Yetkili oturum gerekli."),401);
    if(!accountingAccess(user,"POST",c.req.path))
      return c.json(error("ACCOUNTING_FORBIDDEN","Firma kaydı ve eşleştirme için muhasebe işlem yetkisi gerekli."),403);
    const body=await c.req.json<Row>().catch(()=>({}));
    if(body.confirmed!==true)return c.json(error("RECOVERY_APPROVAL_REQUIRED","XML'den cari oluşturma/eşleştirme için açık kullanıcı onayı gerekli."),400);
    const slug=slugOf(c),id=c.req.param("id");
    if(!slug)return c.json(error("TENANT_REQUIRED","Aktif ana firma seçilmelidir."),400);
    if(body.repairArchivedOriginal===true){
      const gate=await operatorAccess(c,"POST",body);
      if(!gate||gate.tenant!==slug||!canManageOwnCompanyStorage(user,slug))
        return c.json(error("ARCHIVED_ORIGINAL_OWNER_REQUIRED","Bu işlem yalnız kendi ana firmasının yetkili yöneticisine açıktır."),403);
      if(!archivedRenTarget(slug,id))
        return c.json(error("ARCHIVED_ORIGINAL_SCOPE","Bu kaynak onarımı yalnız doğrulanmış tek eski irsaliye içindir."),404);
      try{return c.json({ok:true,data:await repairArchivedRenOriginal(c,gate.tenant,id,user.id)});}
      catch{return c.json(error("ARCHIVED_ORIGINAL_REVIEW","Özgün dosya, mevcut kayıt veya cari yeniden doğrulanamadı; işlem sonucunu kontrol edin."),409);}
    }
    const doc=await c.env.DB.prepare(`SELECT * FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1`).bind(id,slug).first<Row>();
    if(!doc)return c.json(error("NOT_FOUND","Belge bulunamadı."),404);
    if(doc.party_company_id)return c.json({ok:true,data:{documentId:id,status:"ALREADY_LINKED",idempotent:true}});
    const fileId=text(doc.xml_file_asset_id);
    if(!fileId)return c.json(error("VERIFIED_XML_REQUIRED","Bu belgede asıl XML dosyası kayıtlı değil; manuel cari kontrolü gereklidir."),409);
    try{
      const asset=await readFileHubAssetForMail(c,slug,fileId,20*1024*1024);
      if(!/\.xml$/i.test(text(asset.fileName))&&!/xml/i.test(text(asset.mimeType)))
        return c.json(error("VERIFIED_XML_REQUIRED","Kaynak dosya doğrulanmış UBL-TR XML değil."),409);
      const raw=parseCanonicalEBelgeUbl(new TextDecoder("utf-8",{fatal:false}).decode(asset.bytes),"INCOMING");
      const kind=isDispatch(raw.documentType)?"IRSALIYE":"FATURA";
      const parsed=await resolveManualDirection(c,slug,"AUTO",raw,kind);
      const decision=verifiedXmlPartyRecoveryDecision(doc,parsed);
      if(!decision.ok)
        return c.json(error(decision.code,"XML ile mevcut belge kimliği birebir uyuşmuyor; otomatik cari değiştirilmeyecek."),409);
      const card=await ensureOfficialXmlCompany(c,slug,parsed);
      if(!card?.id)return c.json(error("COMPANY_IDENTITY_REVIEW","VKN veya firma ünvanı çakışıyor; otomatik yeni firma kartı oluşturulmadı."),409);
      const match=await matchCompany(c,slug,text(parsed.partyName),cleanTax(parsed.partyTaxNo));
      if(!match.companyId||match.companyId!==card.id)
        return c.json(error("COMPANY_IDENTITY_REVIEW","Kesin VKN ile tek firma kimliği doğrulanamadı."),409);
      const changed=await c.env.DB.prepare(`UPDATE accounting_documents SET party_company_id=?,updated_at=?
         WHERE id=? AND main_company_slug=? AND party_company_id IS NULL AND posted_at IS NULL
           AND status NOT IN ('POSTED','FINALIZING','FINALIZE_RETRY','APPROVED')`)
        .bind(match.companyId,now(),id,slug).run();
      if(Number(changed.meta?.changes)!==1)return c.json(error("DOCUMENT_CHANGED","Belge bu sırada değişti; güncel kaydı tekrar açın."),409);
      await resolveIssues(c,slug,id,["PARTY_UNMATCHED"]);
      let routingReview=false;
      try{await rerouteDocumentLines(c,slug,id,match.companyId)}
      catch{routingReview=true;await addIssue(c,slug,id,"PRODUCT_ROUTING_REVIEW","Cari eşleşti; ürün ve LOT yönlendirmesi ayrıca kontrol edilmelidir.","WARNING","lines").catch(()=>undefined)}
      return c.json({ok:true,data:{documentId:id,status:routingReview?"COMPANY_LINKED_PRODUCT_REVIEW":"COMPANY_LINKED",
        cardCreated:card.created===true,requiresProductReview:routingReview}});
    }catch(e:any){
      return c.json(error(text(e?.code)||"XML_RECOVERY_FAILED",text(e?.message)||"XML belgesi okunamadı; kayıt değişmedi."),409);
    }
  });
  app.post("/api/e-belge/documents/:id/reconcile",async c=>{try{const slug=slugOf(c),id=c.req.param("id"),data=await reconcileOne(c,slug,id);if(!["NOT_INVOICE","DIRECTION_UNRESOLVED"].includes(data.status))await resolveIssues(c,slug,id,["RECONCILE_DOCUMENT_REVIEW"]);return c.json({ok:true,data})}catch(e:any){return c.json(error(text(e.code)||"RECONCILE_FAILED",text(e.message)||"Eşleştirme tamamlanamadı."),text(e.code)==="NOT_FOUND"?404:409)}});
  app.get("/api/e-belge/reconcile-all",async c=>{
    try{
      const slug=slugOf(c),job=await readMatchJob(c.env.DB,slug),user=await getAuthenticatedUser(c);
      if(!job)return c.json({ok:true,data:null});
      const ids=[...new Set(job.results.filter(row=>row.status==="ERROR").map(row=>row.documentId).concat(job.activeDocumentId?[job.activeDocumentId]:[]))],labels={};
      for(let i=0;i<ids.length;i+=80){
        const group=ids.slice(i,i+80);
        const rows=(await c.env.DB.prepare("SELECT id,document_no FROM accounting_documents WHERE main_company_slug=? AND deleted_at IS NULL AND id IN ("+group.map(()=>"?").join(",")+")").bind(slug,...group).all<Row>()).results||[];
        for(const row of rows)labels[row.id]=row.document_no||row.id;
      }
      return c.json({ok:true,data:{...job,documentLabels:labels,mayCloseReview:canManageOwnCompanyStorage(user,slug)&&accountingAccess(user,"PUT",c.req.path)}});
    }
    catch{return c.json(error("RECONCILE_STATUS_UNAVAILABLE","Önceki eşleştirme makbuzu okunamadı; yeni işlem açılmadı."),503)}
  });
  app.post("/api/e-belge/reconcile-all",async c=>{
    const b=await c.req.json<Row>().catch(()=>({})),slug=slugOf(c,b);
    try{
      if(b.action==="START"){
        if(b.confirmed!==true)return c.json(error("RECONCILE_APPROVAL_REQUIRED","Yeni eşleştirme için açık onay gerekir."),400);
        const data=await startMatchJob(c.env.DB,slug,{requestId:b.requestId,expectedJobId:b.expectedJobId},async()=>{
          const rows=(await c.env.DB.prepare(`SELECT id FROM accounting_documents WHERE main_company_slug=? AND (document_type LIKE '%FATURA%' OR document_type LIKE '%ARSIV%' OR document_type LIKE '%INVOICE%' OR document_type LIKE '%IADE%') AND deleted_at IS NULL AND posted_at IS NULL AND status NOT IN ('POSTED','FINALIZING','FINALIZE_RETRY','APPROVED') ORDER BY COALESCE(issue_date,created_at) DESC,id LIMIT 500`).bind(slug).all<Row>()).results||[];
          return rows.map(row=>text(row.id));
        });return c.json({ok:true,data});
      }
      if(b.action==="CLOSE_REVIEW"){
        const user=await getAuthenticatedUser(c);
        if(!canManageOwnCompanyStorage(user,slug)||!accountingAccess(user,"PUT",c.req.path))return c.json(error("FORBIDDEN","Belirsiz makbuzu yalnız kendi firmasının yetkili yöneticisi inceleme sonrası kapatabilir."),403);
        return c.json({ok:true,data:await closeReviewedMatchJob(c.env.DB,slug,{jobId:b.jobId,expectedCursor:b.expectedCursor,expectedProgressAt:b.expectedProgressAt,confirmed:b.confirmed},String(user.id))});
      }
      if(b.action==="STEP")return c.json({ok:true,data:await stepMatchJob(c.env.DB,slug,{jobId:b.jobId,expectedCursor:b.expectedCursor},async id=>{
        try{return await reconcileOne(c,slug,id)}catch(e:any){
          const code=/^[A-Z][A-Z0-9_]{1,70}$/.test(String(e?.code||""))?String(e.code):"RECONCILE_OUTCOME_REVIEW";
          if(!["NOT_FOUND","DOCUMENT_ALREADY_POSTED","DOCUMENT_FINALIZATION_LOCKED"].includes(code)){
            // A document failure is not a financial approval. Preserve the
            // actual receipt and make the issue visible on its own detail.
            const doc=await c.env.DB.prepare("SELECT id FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL AND posted_at IS NULL AND status NOT IN ('POSTED','FINALIZING','FINALIZE_RETRY','APPROVED')").bind(id,slug).first<Row>().catch(()=>null);
            if(doc)await addIssue(c,slug,id,"RECONCILE_DOCUMENT_REVIEW","Eşleştirme bu belgede tamamlanamadı ("+code+"). Belgeyi açıp yeniden kontrol edin.","ERROR","relations").catch(()=>undefined);
          }
          throw e;
        }
      })});
      return c.json(error("RECONCILE_REQUEST_REQUIRED","Ekranı yenileyip mevcut eşleştirme makbuzunu okuyun; eski toplu istek tekrar çalıştırılmadı."),409);
    }catch(e:any){return c.json(error(text(e.code)||"RECONCILE_STATUS_UNAVAILABLE","Eşleştirme durumu doğrulanamadı. Önce makbuzu okuyun, işlemi yeniden göndermeyin."),409)}
  });
  app.post("/api/e-belge/documents/:id/issues/:issueId/resolve",async c=>{
    const slug=slugOf(c),id=c.req.param("id"),issueId=c.req.param("issueId");
    const issue=await c.env.DB.prepare(`SELECT i.issue_code,d.status,d.posted_at FROM accounting_document_issues i
      JOIN accounting_documents d ON d.id=i.document_id AND d.main_company_slug=i.main_company_slug
      WHERE i.id=? AND i.document_id=? AND i.main_company_slug=? AND d.deleted_at IS NULL LIMIT 1`)
      .bind(issueId,id,slug).first<Row>();
    if(!issue)return c.json(error("ISSUE_NOT_FOUND","Kontrol kaydı bulunamadı."),404);
    if(["EARLY_DISPATCH_XML_PENDING","EARLY_DISPATCH_SOURCE_CONFLICT","RECONCILE_DOCUMENT_REVIEW",ELECTRICITY_ACCOUNTING_ISSUE,"MODEL_NOT_FOUND","MODEL_MATCH_REVIEW"].includes(issue.issue_code))return c.json(error("SOURCE_RECONCILIATION_REQUIRED","Kaynak mutabakatı tamamlanmadan bu kontrol elle kapatılamaz."),409);
    if(issue.issue_code==="MANUAL_SOURCE_REVIEW_REQUIRED"){
      const user=await getAuthenticatedUser(c),b=await c.req.json<Row>().catch(()=>({}));
      if(!user?.id||!accountingTenantReadAllowed(user,slug)||!accountingAccess(user,"POST",c.req.path))return c.json(error("ACCOUNTING_FORBIDDEN","Bu firmada manuel belge doğrulaması için muhasebe yetkisi gerekir."),403);
      if(b.confirmed!==true)return c.json(error("MANUAL_CONFIRM_REQUIRED","Belge ve kalemleri kontrol ettiğinizi açıkça onaylayın."),400);
      if(issue.posted_at||["POSTED","FINALIZING","APPROVED","FINALIZE_RETRY"].includes(upper(issue.status)))
        return c.json(error("DOCUMENT_LOCKED","Kesinleşen belge üzerinde kontrol değiştirilemez."),409);
    }
    await c.env.DB.prepare(`UPDATE accounting_document_issues SET is_resolved=1,resolved_at=? WHERE id=? AND main_company_slug=? AND document_id=?`)
      .bind(now(),issueId,slug,id).run();
    return c.json({ok:true,data:{issueId,resolved:true}});
  });
  app.post("/api/e-belge/documents/:id/finalize",async c=>{
    const slug=slugOf(c),id=c.req.param("id"),b=await c.req.json<Row>().catch(()=>({}));
    const user=await getAuthenticatedUser(c);
    if(!user?.id)return c.json(error("UNAUTHORIZED","Muhasebeleştirme için geçerli kullanıcı oturumu gereklidir."),401);
    if(b.confirmed!==true)return c.json(error("FINALIZE_APPROVAL_REQUIRED","Kesin muhasebe kaydı açık onay gerektirir."),400);
    const expected=text(b.expectedUpdatedAt);
    if(!expected)return c.json(error("FINALIZE_VERSION_REQUIRED","Belge sürümünü yeniden okuyup onaylayın."),412);
    const existing=await c.env.DB.prepare("SELECT status,posted_at FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1").bind(id,slug).first<Row>();
    if(existing?.posted_at)return c.json({ok:true,data:{documentId:id,status:"POSTED",postedAt:existing.posted_at,idempotent:true}});
    // Batch confirmation never authorizes physical acceptance or recovery.
    // The normal versioned claim and final validation remain mandatory.
    const bulkRecovery=b.bulkApproval===true&&b.bulkRecovery===true;
    if(b.bulkApproval===true){
      if(b.retryPhysical===true||b.confirmPhysicalReceipt===true)return c.json(error("BULK_PHYSICAL_FORBIDDEN","Fiziksel kabul ayrı onay gerektirir."),409);
      const ready=await c.env.DB.prepare(`SELECT d.* FROM accounting_documents d WHERE d.id=? AND d.main_company_slug=? AND d.deleted_at IS NULL AND d.updated_at=? AND (${financialInvoiceSql}) AND (${bulkRecovery?expenseRecoverySql:expenseApprovalSql})`).bind(id,slug,expected).first<Row>();
      if(!ready)return c.json(error("BULK_DOCUMENT_NOT_READY","Belge değişti veya mali onaya hazır değil; ayrı inceleyin."),409);
      if(bulkRecovery){
        const evidence=await readAccountingPostingEvidence(c.env.DB,slug,ready).catch(()=>null);
        const physical=await readPhysicalDocumentStatus(c.env.DB,slug,id).catch(()=>null);
        if(evidence?.state!=="NO_CANONICAL_EFFECTS"||!physical||physical.length)
          return c.json(error("BULK_RECOVERY_REVIEW_REQUIRED","Önceki mali veya fiziksel işlem sonucu ayrı mutabakat gerektiriyor."),409);
      }
    }
    const claim=existing?.status==="FINALIZE_RETRY"&&(b.retryPhysical===true||bulkRecovery)
      ?await reclaimEBelgeFinalization(c.env.DB,slug,id,expected,String(user.id))
      :await claimEBelgeFinalization(c.env.DB,slug,id,expected,String(user.id));
    if(!claim.ok)return c.json(error(claim.code,"Belge başka işlemde olabilir veya sürümü değişmiş; güncel belgeyi açıp yeniden kontrol edin.",claim),claim.code==="NOT_FOUND"?404:409);
    let phase="VALIDATING";
    try {
      if(existing?.status==="FINALIZE_RETRY"&&(b.retryPhysical===true||bulkRecovery))await resolveIssues(c,slug,id,["FINANCIAL_FINALIZE_REVIEW"]);
      const {doc,lines}=await validateForFinal(c,slug,id);
      if(b.bulkApproval===true&&lines.some(l=>upper(safeJson(l.raw_metadata).routingType)!=="EXPENSE"))
        throw Object.assign(new Error("Fiziksel ürün işlemleri ayrı onay gerektirir."),{code:"BULK_PHYSICAL_FORBIDDEN"});
      if(b.confirmPhysicalReceipt===true){
        if(upper(doc.direction)!=="INCOMING"||!isInvoice(doc.document_type))
          throw Object.assign(new Error("Fiziksel teslim kabulü yalnız gelen alış faturalarında yapılabilir."),{code:"PHYSICAL_RECEIPT_NOT_APPLICABLE"});
        if(!["OWNER","SUPER_ADMIN","COMPANY_OWNER","ADMIN","MUHASEBE","ACCOUNTING","FINANCE"].includes(upper(user.role)))
          throw Object.assign(new Error("Fiziksel teslim onayı için muhasebe yetkisi gerekir."),{code:"PHYSICAL_RECEIPT_FORBIDDEN"});
        const ts=now();
        for(const l of lines){
          const raw=safeJson(l.raw_metadata),route=upper(raw.routingType);
          if(!["BOYAHANE","STOCK","CONSUMABLE"].includes(route))continue;
          if(!text(l.product_id)||!text(raw.lotNo||raw.invoiceLotNo))
            throw Object.assign(new Error("Teslim alınan ürün ve LOT doğrulanmadan fiziksel giriş yapılmaz."),{code:"PHYSICAL_PRODUCT_LOT_REQUIRED"});
          const next={...raw,provisionalPhysicalReceiptApproved:true,physicalReceiptApprovedBy:text(user.id),physicalReceiptApprovedAt:ts};
          await c.env.DB.prepare("UPDATE accounting_document_lines SET raw_metadata=?,updated_at=? WHERE id=? AND document_id=? AND main_company_slug=?")
            .bind(JSON.stringify(next),ts,l.id,id,slug).run();
          l.raw_metadata=JSON.stringify(next);
        }
      }
      // Stok/Boyahane fiziksel girişleri farklı tablolara ve json_store'a yazılıyor.
      // Aynı atomik D1 planına alınmadıkları sürece asla "POSTED" gösterme.
      phase="PHYSICAL";
      const inventory=await routePhysicalJournal(c,slug,doc,lines,user);
      await markEBelgeFinalization(c.env.DB,slug,id,"APPROVED");
      phase="FINANCE";
      const posting=await postAccountingDocumentAtomic(c.env.DB,slug,id,String(user.id));
      const archiveTask=processCloudArchiveJobs(c,slug,{documentId:id,limit:10}).catch(()=>({processed:0,total:0,results:[]}));
      try{c.executionCtx.waitUntil(archiveTask)}catch{await archiveTask}
      return c.json({ok:true,data:{...posting,inventory,cloudArchiveQueued:true}});
    }catch(e:any){
      // A DB/R2/physical failure cannot be silently presented as POSTED.
      // Partial stocks/financial effects require explicit review, not automatic blind retry.
      const state=phase==="VALIDATING"?"REVIEW_REQUIRED":"FINALIZE_RETRY";
      const diagnostic=/^[A-Z_]{1,40}$/.test(String(e.diagnostic||""))?String(e.diagnostic):null;
      await markEBelgeFinalization(c.env.DB,slug,id,state).catch(()=>undefined);
      // Persist only safe technical categories, never raw D1 messages.
      if(state==="FINALIZE_RETRY")await addIssue(c,slug,id,"FINANCIAL_FINALIZE_REVIEW","Kesin kayıt sonucu kontrol edilmeli. Aşama: "+phase+(diagnostic?" / "+diagnostic:"")+".","ERROR","finance").catch(()=>undefined);
      return c.json(error(text(e.code)||"FINALIZE_RETRY_REQUIRED",text(e.message)||"Kesin kayıt tamamlanamadı.",{
        state,phase,diagnostic,retryRequiresReview:state==="FINALIZE_RETRY",
      }),409);
    }
  });
  app.get("/api/e-belge/integrations",async c=>{const slug=slugOf(c);const [archive,connections,isnetSettingsRow,isnetSyncRow,isnetCanonical]=await Promise.all([c.env.DB.prepare(`SELECT status,COUNT(*) n FROM accounting_document_archive_jobs WHERE main_company_slug=? GROUP BY status`).bind(slug).all<Row>().catch(()=>({results:[]})),c.env.DB.prepare(`SELECT provider_type,status,COUNT(*) n FROM file_hub_connections WHERE main_company_slug=? GROUP BY provider_type,status`).bind(slug).all<Row>().catch(()=>({results:[]})),c.env.DB.prepare(`SELECT data,updated_at FROM json_store WHERE scope='ISNET_SETTINGS' AND file_name=? AND (main_company_slug=? OR main_company_slug IS NULL) ORDER BY updated_at DESC LIMIT 1`).bind(slug,slug).first<Row>().catch(()=>null),c.env.DB.prepare(`SELECT data,updated_at FROM json_store WHERE scope='ISNET_SYNC_RUN' AND file_name='latest' AND (main_company_slug=? OR main_company_slug IS NULL) ORDER BY updated_at DESC LIMIT 1`).bind(slug).first<Row>().catch(()=>null),c.env.DB.prepare(`SELECT COUNT(*) n FROM accounting_documents WHERE main_company_slug=? AND provider_type='ISNET' AND deleted_at IS NULL`).bind(slug).first<Row>().catch(()=>null)]);const settings=safeJson(isnetSettingsRow?.data),sync=safeJson(isnetSyncRow?.data),configured=Boolean(text(settings.username)||text(settings.companyId)),health=await verifyIsnetReadOnlySession(c,slug).catch(()=>{console.warn(JSON.stringify({level:"warn",requestId:c.get("requestId"),path:"/api/e-belge/integrations",code:"ISNET_HEALTH_UNAVAILABLE"}));return {status:"CHECK_UNAVAILABLE",connected:false,lastVerifiedAt:null,source:"ISNET_RECIPIENT_READ_ONLY",sourceError:"ISNET_HEALTH_UNAVAILABLE"};}),connected=health.connected===true,isnetStatus=health.status||"UNVERIFIED",ocr=accountingDocumentIntelligenceStatus(c.env as any),ocrConfigured=ocr.configured;return c.json({ok:true,data:{mainCompanySlug:slug,providers:[{key:"ISNET",label:"İşNet",status:isnetStatus,configured,connected,companySelected:Boolean(text(settings.companyId)),lastSyncAt:text(sync.completedAt||sync.updatedAt||isnetSyncRow?.updated_at)||null,lastSyncStatus:text(sync.status)||"NOT_RUN",lastVerifiedAt:health.lastVerifiedAt,verificationSource:health.source,sourceError:health.sourceError||null,canonicalDocumentCount:numberValue(isnetCanonical?.n)},{key:"MANUAL",label:"Manuel / XML / PDF / Görsel",status:ocrConfigured?"OCR_ACTIVE":"XML_ACTIVE_OCR_NOT_CONFIGURED",ocrConfigured,ocrProvider:ocr.provider,ocrEndpointConfigured:ocr.endpointConfigured,ocrKeyConfigured:ocr.keyConfigured,ocrApiVersion:ocr.apiVersion,formats:["XML","PDF","JPG","JPEG","PNG","WEBP","BMP","TIF","TIFF"]},{key:"PARASUT",label:"Paraşüt",status:"READY_FOR_ADAPTER"},{key:"LOGO",label:"Logo",status:"READY_FOR_ADAPTER"},{key:"MIKRO",label:"Mikro",status:"READY_FOR_ADAPTER"}],fileHub:connections.results||[],archive:archive.results||[]}})});
}
