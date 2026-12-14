// @ts-nocheck
// KY ERP: Firma + IK Aylik personeli + vasif + kriptografik cihaz yetkisi.
// Bu modül bordro, maas, avans ve mesai verisini ASLA sorgulamaz/dondurmez.
import { hash } from "bcryptjs";
import {viewerProofConditionSql,viewerPublicationShaSql,viewerPublicationModifiedSql,viewerCatalogModelsSql,realModelScopeSql,viewerCoverFileSql} from "./desen-viewer-catalog-scope.ts";
import {readSmallImages} from "./desen-small-image-index.ts";
import { getAuthenticatedUser,expiredDesenDeviceSession,renewExpiredDesenDeviceSession } from "./auth-cloud";
import { calculateStatutoryAnnualLeave, calculateAnnualLeaveBalance } from "./ik-relational-cloud";
import { savePersonnelProductionEntry } from "./production-runtime-v2";
import { viewerId, viewerOccupations, viewerFileView, viewerContentType, viewerSizeAllowed, reviewedArchiveImageSql } from "./desen-viewer-core.ts";
import { streamPublishedDesignViewerFile,readReadyDesignDrivePng,readOrBuildDesenSmallImage } from "./file-hub-cloud-oauth";
import {readyDrivePreview} from "./desen-drive-ready-preview.ts";
import {viewerPsdProof,fullCanvasKey,pngCanvasInfo,psdSha256} from "./file-hub-psd-proof.ts";
import { designPhotoSearchTerms } from "./desen-ai";
import {SHARED_DESEN_ROLE,sharedDesenEmployeeId,isSharedDesenAccount,sharedDesenManagerScope,canSetSharedDesenPassword,validSharedDesenPassword,SHARED_DESEN_PASSWORD_MIN} from "./desen-shared-access.ts";

const text = (value: unknown) => value === null || value === undefined ? "" : String(value).trim();
const roleOf = (value: unknown) => text(value).toUpperCase().replace(/İ/g, "I");
const nowIso = () => new Date().toISOString();
const OCCUPATIONS = new Set(["PERSONEL", "MAKINACI", "NUMUNECI", "BOYACI"]);
const DEVICE_KINDS = new Set(["MOBILE", "WORKPLACE"]);
const limitLabel = (value: unknown) => text(value).slice(0, 100);
const safeJson = (value: unknown) => {try {const result=JSON.parse(text(value)||"{}");return result&&typeof result==="object"&&!Array.isArray(result)?result:{};}catch{return {};}};
const annualType = (value: unknown) => text(value).toLocaleUpperCase("tr-TR").replace(/İ/g,"I").includes("YILLIK");
const isoYear = (year:number) => String(year)+"-01-01";
const err = (c: any, status: number, code: string, message: string) => c.json({ ok:false, error:{code,message} },status);
const ok = (c: any, data: unknown) => {c.header("Cache-Control","no-store");return c.json({ok:true,data});};
async function bodyOf(c: any) {try {const x=await c.req.json();return x && typeof x==="object"&&!Array.isArray(x)?x:{};}catch{return {};}}
async function ready(c:any) {
  const results=await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('ky_employee_portal_accounts','ky_employee_portal_devices','ky_employee_portal_approvers','ky_employee_portal_nonces')").all();
  return (results.results||[]).length===4;
}
async function ownAccount(c:any) {
  const user=await getAuthenticatedUser(c);
  if(!user) return null;
  const account=await c.env.DB.prepare("SELECT a.*,u.is_active AS login_active FROM ky_employee_portal_accounts a JOIN auth_users u ON u.id=a.auth_user_id WHERE a.auth_user_id=? AND a.is_active=1 AND u.is_active=1 LIMIT 1").bind(user.id).first();
  if(!account || text(account.main_company_slug)!==text(user.mainCompanySlug)) return null;
  if((roleOf(account.occupation)===SHARED_DESEN_ROLE||text(account.employee_id).startsWith("KY-DESEN-SHARED:"))&&(!isSharedDesenAccount(account)||roleOf(user.role)!=="PERSONNEL"))return null;
  return {user,account};
}
function localCompany(user:any, requested:unknown) {
  const role=roleOf(user?.role);
  return role==="SUPER_ADMIN"||role==="ADMIN"?text(requested||user.mainCompanySlug):text(user.mainCompanySlug);
}
async function manager(c:any,companyRequested:unknown,needOwner=false) {
  const user=await getAuthenticatedUser(c);if(!user)return null;
  const role=roleOf(user.role),company=localCompany(user,companyRequested);
  if(!company || role==="PERSONNEL")return null;
  // Personel hesabina sonradan rol verilse bile firma cihaz idaresi yapamaz.
  const portal=await c.env.DB.prepare("SELECT id FROM ky_employee_portal_accounts WHERE auth_user_id=? LIMIT 1").bind(user.id).first();
  if(portal)return null;
  const owner=role==="SUPER_ADMIN"||role==="ADMIN"||role==="COMPANY_ADMIN";
  if(needOwner&&!owner)return null;
  if(!owner) {
    const grant=await c.env.DB.prepare("SELECT user_id FROM ky_employee_portal_approvers WHERE user_id=? AND main_company_slug=? LIMIT 1").bind(user.id,company).first();
    if(!grant)return null;
  }
  if(!(role==="SUPER_ADMIN"||role==="ADMIN") && company!==text(user.mainCompanySlug))return null;
  const companyRow=await c.env.DB.prepare("SELECT slug FROM main_companies WHERE slug=? AND COALESCE(is_active,1)<>0 LIMIT 1").bind(company).first();
  if(!companyRow)return null;
  return {user,company,owner};
}
function auditStatement(c:any,actor:string,target:string,company:string,action:string,details:any={}) {
  return c.env.DB.prepare("INSERT INTO auth_security_audit (id,actor_user_id,target_user_id,main_company_slug,action,session_id,ip_address,detail,created_at) VALUES (?,?,?,?,?,NULL,NULL,?,?)").bind(crypto.randomUUID(),actor||null,target||null,company,action,JSON.stringify(details),nowIso());
}
async function audit(c:any,actor:string,target:string,company:string,action:string,details:any={}) {
  try {await c.env.DB.prepare("INSERT INTO auth_security_audit (id,actor_user_id,target_user_id,main_company_slug,action,session_id,ip_address,detail,created_at) VALUES (?,?,?,?,?,NULL,NULL,?,?)").bind(crypto.randomUUID(),actor||null,target||null,company,action,JSON.stringify(details),nowIso()).run();}catch(e){console.error("KY_PERSONNEL_AUDIT",e);}
}
function base64Bytes(value:string) {
  const base=text(value).replace(/-/g,"+").replace(/_/g,"/");
  const binary=atob(base+"=".repeat((4-base.length%4)%4));
  return Uint8Array.from(binary,(ch)=>ch.charCodeAt(0));
}
async function sha256(value:string) {
  const d=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)));
  return Array.from(d,x=>x.toString(16).padStart(2,"0")).join("");
}
async function authorizedDevice(c:any,context:any) {
  const id=text(c.req.header("X-KYERP-Employee-Device")), ts=text(c.req.header("X-KYERP-Employee-Timestamp"));
  const nonce=text(c.req.header("X-KYERP-Employee-Nonce")), sig=text(c.req.header("X-KYERP-Employee-Signature"));
  if(!id||!ts||!nonce||!sig||!/^[a-zA-Z0-9_-]{15,100}$/.test(nonce))return null;
  if(!Number.isFinite(Number(ts))||Math.abs(Date.now()-Number(ts))>90000)return null;
  const device=await c.env.DB.prepare("SELECT * FROM ky_employee_portal_devices WHERE id=? AND account_user_id=? AND main_company_slug=? AND status='APPROVED' AND revoked_at IS NULL LIMIT 1").bind(id,context.user.id,context.account.main_company_slug).first();
  if(!device)return null;
  if(device.kind==="MOBILE"&&!Number(context.account.mobile_enabled))return null;
  if(device.kind==="WORKPLACE"&&!Number(context.account.workplace_enabled))return null;
  try {
    const jwk=JSON.parse(device.public_key_jwk);
    if(jwk.kty!=="EC"||jwk.crv!=="P-256")return null;
    const key=await crypto.subtle.importKey("jwk",jwk,{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
    const raw=await c.req.raw.clone().text();
    if(raw.length>100000)return null;
    const bodyHash=await sha256(raw);
    const path=new URL(c.req.url).pathname;
    const signed=["KYERP-EMP-DEVICE-V1",id,c.req.method.toUpperCase(),path,ts,nonce,context.user.id,bodyHash].join("|");
    const valid=await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},key,base64Bytes(sig),new TextEncoder().encode(signed));
    if(!valid)return null;
    // Nonce tek kullanimlidir; tekrar gonderilen imza kabul edilmez.
    const result=await c.env.DB.prepare("INSERT OR IGNORE INTO ky_employee_portal_nonces(nonce,device_id,expires_at) VALUES (?,?,?)").bind(nonce,id,new Date(Date.now()+120000).toISOString()).run();
    if(Number(result?.meta?.changes||0)!==1)return null;
    c.executionCtx?.waitUntil?.(c.env.DB.prepare("DELETE FROM ky_employee_portal_nonces WHERE expires_at<?").bind(nowIso()).run());
    c.executionCtx?.waitUntil?.(c.env.DB.prepare("UPDATE ky_employee_portal_devices SET last_seen_at=? WHERE id=?").bind(nowIso(),id).run());
    return device;
  }catch(e){return null;}
}
async function prove(c:any,allowSharedDesen=false) {
  if(!(await ready(c)))return {response:err(c,503,"PERSONNEL_SCHEMA_NOT_READY","0060 personel erisim veritabani gecisi gereklidir.")};
  const ctx=await ownAccount(c);
  if(!ctx)return {response:err(c,403,"PERSONNEL_ACCOUNT_REQUIRED","Firma personel erisim hesabi bulunamadi.")};
  if(isSharedDesenAccount(ctx.account)&&!allowSharedDesen)return {response:err(c,403,"DESEN_VIEW_ONLY","Ortak desen hesabı yalnız desen görüntüleyebilir.")};
  if(!text(ctx.account.activated_at))return {response:err(c,403,"PERSONNEL_NOT_APPROVED","Personel hesabi onayi bekleniyor.")};
  const device=await authorizedDevice(c,ctx);
  if(!device)return {response:err(c,403,"PERSONNEL_DEVICE_REQUIRED","Bu cihaz onayli degil veya cihaz imzasi dogrulanamadi.")};
  return {...ctx,device};
}
function dateInIstanbul() {
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Istanbul",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
  return [parts.find(x=>x.type==="year")?.value,parts.find(x=>x.type==="month")?.value,parts.find(x=>x.type==="day")?.value].join("-");
}
async function ownInfo(c:any,ctx:any) {
  const company=text(ctx.account.main_company_slug),employeeId=text(ctx.account.employee_id);
  // KASITLI SECIM: salary/road_allowance/bank/cash/payroll/sgk veya TCKN kolonu yok.
  const person=await c.env.DB.prepare("SELECT e.id,e.code,e.full_name,e.department,e.title,e.hire_date,e.annual_leave_entitlement,e.annual_leave_carryover,s.card_no FROM hr_monthly_employees e LEFT JOIN ik_person_card_settings s ON s.employee_id=e.id AND s.main_company_id=e.main_company_id WHERE e.id=? AND e.main_company_id=? LIMIT 1").bind(employeeId,company).first();
  if(!person)return null;
  const today=dateInIstanbul(),year=Number(today.slice(0,4)),lastYear=year-1;
  const since=isoYear(lastYear),nextYear=isoYear(year+1);
  const [clockRows,leaveRows,profileRow,adjustRows,plannedRows]=await Promise.all([
    c.env.DB.prepare("SELECT work_date,event_time FROM ik_time_clock_events WHERE main_company_id=? AND employee_id=? AND work_date>=? AND work_date<=? ORDER BY work_date DESC,event_time ASC LIMIT 250").bind(company,employeeId,String(year)+"-01-01",today).all(),
    // SQLite UPPER() does not convert Turkish dotless i. Filter record_type using the same Turkish normalization as IK.
    c.env.DB.prepare("SELECT start_date,end_date,day_count,record_type,document_path FROM hr_leave_records_v2 WHERE employee_id=? AND start_date>=? AND start_date<? ORDER BY start_date DESC").bind(employeeId,since,nextYear).all(),
    c.env.DB.prepare("SELECT data FROM json_store WHERE scope='IK_LEAVE_PROFILE' AND main_company_slug=? AND file_name=? LIMIT 1").bind(company,company+":"+employeeId).first(),
    c.env.DB.prepare("SELECT data FROM json_store WHERE scope='IK_LEAVE_BALANCE_ADJUSTMENT' AND main_company_slug=? AND file_name LIKE ?").bind(company,company+":"+employeeId+":%").all(),
    c.env.DB.prepare("SELECT start_date,end_date,counted_days FROM ik_leave_plans WHERE main_company_id=? AND employee_id=? AND status='PLANNED' AND start_date>=? AND start_date<?").bind(company,employeeId,isoYear(year),nextYear).all(),
  ]);
  const profile=safeJson(profileRow?.data);
  const adjustment=(Array.isArray(profile.adjustments)?profile.adjustments:[]).reduce((s:any,r:any)=>s+Number(r.days||0),0)
    +(adjustRows.results||[]).reduce((s:any,r:any)=>s+Number(safeJson(r.data).days||0),0);
  // hr_leave_records_v2 already mirrors approved managed leave plans using document_path markers.
  // Never add a second copy from ik_leave_plans to used days.
  const leaveItems=(leaveRows.results||[]).filter((row:any)=>annualType(row.record_type)).map((row:any)=>({startDate:text(row.start_date),endDate:text(row.end_date),days:Number(row.day_count||0),managed:Boolean(text(row.document_path).startsWith("ik-leave-plan:"))}));
  const usedIn=(y:number)=>leaveItems.filter((x:any)=>x.startDate.startsWith(String(y))).reduce((s:number,x:any)=>s+x.days,0);
  const approvedUpcomingDays=leaveItems.filter((x:any)=>x.startDate.startsWith(String(year))&&x.managed&&x.endDate>=today).reduce((s:number,x:any)=>s+x.days,0);
  const plannedDays=(plannedRows.results||[]).reduce((s:number,x:any)=>s+Number(x.counted_days||0),0);
  const statutory=calculateStatutoryAnnualLeave(person.hire_date,profile.birthDate,today);
  const entitlement=Math.max(Number(person.annual_leave_entitlement||0),statutory.entitlementDays);
  const carryover=Number(person.annual_leave_carryover||0);
  const used=usedIn(year),balance=calculateAnnualLeaveBalance({entitlement,carryover,adjustment,used});
  const days=new Map();
  for(const row of clockRows.results||[]) {
    const date=text(row.work_date); if(!days.has(date))days.set(date,[]);
    days.get(date).push(text(row.event_time).slice(0,5));
  }
  return {
    person:{id:employeeId,code:text(person.code),fullName:text(person.full_name),department:text(person.department),occupation:text(ctx.account.occupation),machineId:text(ctx.account.machine_id),cardNo:text(person.card_no),hireDate:text(person.hire_date).slice(0,10)},
    attendance:Array.from(days,([date,stamps])=>({date,stamps,firstStamp:stamps[0]||"",lastStamp:stamps.length>1?stamps[stamps.length-1]:"",incomplete:stamps.length===1})),
    annualLeave:{year,previousYear:lastYear,entitlement,carryover,adjustment,usedThisYear:used,usedPreviousYear:usedIn(lastYear),approvedUpcomingDays,plannedDays,annualRight:balance.annualRight,remaining:balance.balance,nextEntitlementDate:statutory.nextEntitlementDate,history:leaveItems},
    capabilities:{selfInfo:true,workForm:text(ctx.account.occupation)==="MAKINACI"?"MACHINE_ENTRY":text(ctx.account.occupation)==="NUMUNECI"?"SAMPLE_FORM_PLANNED":text(ctx.account.occupation)==="BOYACI"?"DYE_FORM_PLANNED":"SELF_ONLY",deviceKind:ctx.device.kind},
  };
}
// All staff viewer routes reuse the existing account and device proof.
// Never return generic File Hub search, provider IDs, folders, or accounting data.
async function viewerAccount(c:any){
  const ctx=await prove(c,true);
  if(ctx.response)return ctx;
  if(!isSharedDesenAccount(ctx.account)&&!viewerOccupations.has(roleOf(ctx.account.occupation)))return {response:err(c,403,"DESIGN_VIEW_FORBIDDEN","Desen görüntüleme yetkiniz yok.")};
  const person=isSharedDesenAccount(ctx.account)?null:await c.env.DB.prepare("SELECT status FROM hr_monthly_employees WHERE id=? AND main_company_id=? LIMIT 1").bind(ctx.account.employee_id,ctx.account.main_company_slug).first();
  if(!isSharedDesenAccount(ctx.account)&&(!person||["PASIF","PASSIVE","INACTIVE","TERMINATED","AYRILDI"].includes(roleOf(person.status))))return {response:err(c,403,"PERSONNEL_INACTIVE","Aktif personel kaydı gerekli.")};
  if(!await viewerDeviceStillAllowed(c,ctx))return {response:err(c,403,"PERSONNEL_DEVICE_REQUIRED","Cihaz veya firma erişimi kapalı.")};
  return {ctx,slug:text(ctx.account.main_company_slug),sharedCatalog:isSharedDesenAccount(ctx.account)};
}
// Fresh authorization before returning data after a slow provider read.
async function viewerDeviceStillAllowed(c:any,ctx:any){
 const row=await c.env.DB.prepare(`SELECT a.occupation,a.username_local,a.employee_id,a.main_company_slug,a.activated_at,a.mobile_enabled,a.workplace_enabled,d.kind,e.id employee_exists,e.status employee_status,u.role login_role FROM ky_employee_portal_accounts a
 JOIN auth_users u ON u.id=a.auth_user_id AND u.is_active=1
 JOIN main_companies m ON m.slug=a.main_company_slug AND COALESCE(m.is_active,1)<>0
 LEFT JOIN hr_monthly_employees e ON e.id=a.employee_id AND e.main_company_id=a.main_company_slug
 JOIN ky_employee_portal_devices d ON d.account_user_id=a.auth_user_id AND d.main_company_slug=a.main_company_slug
 WHERE a.auth_user_id=? AND a.main_company_slug=? AND a.is_active=1 AND d.id=? AND d.status='APPROVED' AND d.revoked_at IS NULL LIMIT 1`).bind(ctx.user.id,ctx.account.main_company_slug,ctx.device.id).first();
 return Boolean(row&&row.activated_at&&((isSharedDesenAccount(row)&&row.login_role==="PERSONNEL")||(viewerOccupations.has(roleOf(row.occupation))&&row.employee_exists&&!["PASIF","PASSIVE","INACTIVE","TERMINATED","AYRILDI"].includes(roleOf(row.employee_status))))&&(row.kind==="MOBILE"?Number(row.mobile_enabled):row.kind==="WORKPLACE"&&Number(row.workplace_enabled)));
}
async function viewerContext(c:any){
  const base=await viewerAccount(c);if(base.response)return base;
  const {ctx,slug}=base;
  const modelId=text(c.req.param("modelId"));
  if(!viewerId(modelId))return {response:err(c,400,"MODEL_ID_INVALID","Model kodu geçersiz.")};
  const model=await c.env.DB.prepare("SELECT id,model_name,model_code,customer_name,image_url,status,company_id,customer_id FROM model_records WHERE id=? AND main_company_slug=? AND deleted_at IS NULL AND (COALESCE(company_id,'')='' OR COALESCE(customer_id,'')='' OR company_id=customer_id) LIMIT 1").bind(modelId,slug).first();
  if(!model||["ARCHIVE","ARCHIVED","CANCELLED","IPTAL"].includes(roleOf(model.status)))return {response:err(c,404,"MODEL_NOT_FOUND","Model bulunamadı veya erişim yok.")};
  return {ctx,slug,model,sharedCatalog:base.sharedCatalog};
}
async function publishedViewerRows(c:any,scope:any,assetId=""){
  const sql=`SELECT DISTINCT a.id asset_id,a.file_name,a.extension,a.size_bytes,a.main_company_slug,a.preview_status,a.preview_storage_key,a.metadata asset_metadata,r.metadata relation_metadata,r.relation_type,l.provider_modified_at,l.provider_file_id,l.storage_connection_id,l.relative_path,
    ${viewerPublicationModifiedSql} publication_modified_at,
    ${viewerPublicationShaSql} publication_sha256,
    CASE WHEN ${reviewedArchiveImageSql} THEN 1 ELSE 0 END archive_image_reviewed,
    (SELECT json_extract(ev.details,'$.review') FROM file_hub_events ev JOIN model_records em ON em.id=r.entity_id AND em.main_company_slug=r.main_company_slug AND em.deleted_at IS NULL
      WHERE ev.id=json_extract(CASE WHEN json_valid(r.metadata) THEN r.metadata ELSE '{}' END,'$.viewerArchiveReviewId')
      AND ev.main_company_slug=r.main_company_slug AND ev.file_asset_id=a.id AND ev.event_type='DESEN_ARCHIVE_OPERATOR_REVIEW' AND ev.actor_type='USER' AND json_valid(ev.details)
      AND json_extract(ev.details,'$.proof.assetId')=a.id AND json_extract(ev.details,'$.proof.modelId')=r.entity_id
      AND json_extract(ev.details,'$.proof.companyId')=COALESCE(NULLIF(em.company_id,''),em.customer_id,'')
      AND (COALESCE(em.company_id,'')='' OR COALESCE(em.customer_id,'')='' OR em.company_id=em.customer_id)
      AND json_extract(ev.details,'$.proof.role')=r.relation_type AND json_extract(ev.details,'$.proof.sha256')=json_extract(CASE WHEN json_valid(r.metadata) THEN r.metadata ELSE '{}' END,'$.viewerSha256')
      AND json_extract(ev.details,'$.proof.providerFileId')=l.provider_file_id AND json_extract(ev.details,'$.proof.connectionId')=l.storage_connection_id AND json_extract(ev.details,'$.proof.providerModifiedAt')=l.provider_modified_at LIMIT 1) viewer_review
    FROM file_hub_relations r JOIN model_records m ON m.id=r.entity_id AND m.main_company_slug=r.main_company_slug AND m.deleted_at IS NULL
    JOIN file_hub_assets a ON a.id=r.file_asset_id AND a.main_company_slug=r.main_company_slug
    JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1
    JOIN file_hub_connections sc ON sc.id=l.storage_connection_id AND sc.main_company_slug=l.main_company_slug AND sc.is_active=1 AND sc.provider_type='GOOGLE_DRIVE'
    WHERE r.main_company_slug=? AND r.entity_type='MODEL' AND r.entity_id=? AND a.status='AVAILABLE'
      AND NOT EXISTS(SELECT 1 FROM file_hub_relations other
        WHERE other.main_company_slug=r.main_company_slug AND other.file_asset_id=r.file_asset_id
          AND other.entity_type='MODEL' AND other.entity_id<>r.entity_id)
      AND ${viewerProofConditionSql(scope.sharedCatalog)}
      AND (?='' OR a.id=?) ORDER BY a.file_name LIMIT 201`;
  const result=await c.env.DB.prepare(sql).bind(scope.slug,scope.model.id,assetId,assetId).all();
  const rows=result.results||[];
  if(rows.length>200)throw Error("VIEWER_FILE_LIMIT");
  return rows.map((row:any)=>({row,file:viewerFileView(row,scope.model.image_url)})).filter((item:any)=>item.file);
}
function registerDesignViewerRoutes(app:any){
  app.post("/api/employee-portal/design-viewer/resume",async(c:any)=>{
    const previous=await expiredDesenDeviceSession(c);if(!previous)return err(c,401,"DESEN_LOGIN_REQUIRED","Yeniden giriş yapın.");
    const p=previous.principal,account=await c.env.DB.prepare("SELECT * FROM ky_employee_portal_accounts WHERE auth_user_id=? AND main_company_slug=? AND is_active=1 AND activated_at IS NOT NULL").bind(p.id,p.main_company_slug).first();
    if(!account||!isSharedDesenAccount(account))return err(c,403,"PERSONNEL_ACCOUNT_REQUIRED","Hesap kapalı.");
    const device=await authorizedDevice(c,{user:{id:p.id},account});if(!device)return err(c,403,"PERSONNEL_DEVICE_REQUIRED","Cihaz onayı kaldırılmış veya cihaz doğrulanamadı.");
    const result=await renewExpiredDesenDeviceSession(c,previous,device.id);if(!result)return err(c,401,"DESEN_LOGIN_REQUIRED","Yeniden giriş yapın.");
    return ok(c,result);
  });
  app.post("/api/employee-portal/design-viewer/photo-query",async(c:any)=>{
    const scope=await viewerAccount(c);if(scope.response)return scope.response;
    const body=await bodyOf(c);
    try{
      const terms=await designPhotoSearchTerms(c,scope.slug,text(body.jpegBase64));
      if(!terms.length)return err(c,422,"PHOTO_NO_FEATURES","Fotoğraftan aranabilir özellik çıkarılamadı.");
      return ok(c,{terms});
    }catch(e){
      const code=e instanceof Error?e.message:"";
      if(code==="PHOTO_INVALID")return err(c,400,code,"Fotoğraf biçimi veya boyutu geçersiz.");
      if(code==="AI_BLOCKED")return err(c,403,code,"Firmanızın AI kullanım izni veya limiti uygun değil.");
      return err(c,503,"PHOTO_ANALYSIS_FAILED","Fotoğraf analizi tamamlanamadı. Tekrar deneyin veya model adıyla arayın.");
    }
  });
  // The catalog is a signed, read-only request. Filters live in the signed body.
  app.post("/api/employee-portal/design-viewer/catalog",async(c:any)=>{
    const scope=await viewerAccount(c);if(scope.response)return scope.response;
    const body=await bodyOf(c),q=text(body.q).slice(0,160),companyId=text(body.companyId).slice(0,100);
    const page=Math.max(0,Math.min(10000,Math.floor(Number(body.page)||0))),size=8;
    if(body.indexOnly===true&&scope.sharedCatalog){
      const rows=await c.env.DB.prepare("SELECT m.id,m.model_name,m.model_code,m.customer_name,COALESCE(NULLIF(m.company_id,''),m.customer_id,'') company_id FROM model_records m WHERE "+realModelScopeSql+" ORDER BY m.model_name COLLATE NOCASE,m.id LIMIT 5001").bind(scope.slug).all();
      const models=rows.results||[];return ok(c,{index:models.slice(0,5000).map((r:any)=>({modelId:r.id,modelName:r.model_name,modelCode:r.model_code,companyName:r.customer_name,companyId:r.company_id})),truncated:models.length>5000});
    }
    const sort=["model_recent","recent","name","name_desc","model_new","model_old","file_old"].includes(body.sort)?body.sort:"model_recent";
    const filter=body.filter==="placement"?"placement":body.filter==="outgoing"?"outgoing":"";
    // Reuse the existing Desen Workflow AI index only for the exact published image revision.
    // No private metadata, Drive paths or raw AI descriptions leave the server.
    const fastPage=scope.sharedCatalog&&!q&&!filter&&(!Array.isArray(body.photoTerms)||!body.photoTerms.length)&&["model_recent","name","name_desc"].includes(sort);
    const pageOrder=sort==="name"?"m.model_name COLLATE NOCASE,m.id":sort==="name_desc"?"m.model_name COLLATE NOCASE DESC,m.id":"julianday(m.created_at) IS NULL,julianday(m.created_at) DESC,m.id";
    const selected=fastPage?"selected_models AS (SELECT m.id,ROW_NUMBER() OVER(ORDER BY "+pageOrder+") page_rank FROM model_records m WHERE "+realModelScopeSql+" AND (?='' OR COALESCE(NULLIF(m.company_id,''),m.customer_id,'')=?) ORDER BY "+pageOrder+" LIMIT ? OFFSET ?), ":"";
    const base=`WITH ${selected}published_files AS (
      SELECT m.id,m.model_name,m.model_code,m.customer_name,COALESCE(NULLIF(m.company_id,''),m.customer_id,'') company_id,
        MAX(CASE WHEN r.relation_type='MODEL_IMAGE' AND m.image_url='/api/file-hub/files/'||a.id||'/preview' THEN a.id END) image_id,
        MIN(CASE WHEN r.relation_type='MODEL_IMAGE' AND m.image_url='/api/file-hub/files/'||a.id||'/preview' THEN a.first_seen_at END) first_seen_at,
        MAX(CASE WHEN r.relation_type='MODEL_IMAGE' AND m.image_url='/api/file-hub/files/'||a.id||'/preview' THEN json_extract(CASE WHEN json_valid(a.metadata) THEN a.metadata ELSE '{}' END,'$.providerCreatedAt') END) created_at,
        MAX(CASE WHEN r.relation_type='MODEL_IMAGE' AND m.image_url='/api/file-hub/files/'||a.id||'/preview' THEN l.provider_modified_at END) modified_at,MAX(l.provider_modified_at) file_modified_at,
        MAX(julianday(r.created_at)) file_added_order,
        strftime('%Y-%m-%dT%H:%M:%fZ',MAX(julianday(r.created_at))) file_added_at,
        COUNT(DISTINCT CASE WHEN r.relation_type='PLACEMENT' THEN a.id END) placement_count,
        COUNT(DISTINCT CASE WHEN r.relation_type='OUTGOING_DESIGN' OR r.relation_type='RIP_PDF' THEN a.id END) outgoing_count,
        MAX(CASE WHEN r.relation_type='MODEL_IMAGE' AND json_extract(CASE WHEN json_valid(j.data) THEN j.data ELSE '{}' END,'$.metadata.analysis.visionStatus')='COMPLETED'
          AND json_extract(CASE WHEN json_valid(j.data) THEN j.data ELSE '{}' END,'$.metadata.analysis.sourceFingerprint') =
            a.id||':'||(${viewerPublicationShaSql})
          THEN json_extract(CASE WHEN json_valid(j.data) THEN j.data ELSE '{}' END,'$.metadata.analysis.searchText') ELSE '' END) analysis_text
      FROM model_records m
      JOIN file_hub_relations r ON r.entity_type='MODEL' AND r.entity_id=m.id AND r.main_company_slug=m.main_company_slug
      JOIN file_hub_assets a ON a.id=r.file_asset_id AND a.main_company_slug=r.main_company_slug AND a.status='AVAILABLE'
      JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1
      JOIN file_hub_connections sc ON sc.id=l.storage_connection_id AND sc.main_company_slug=l.main_company_slug AND sc.is_active=1 AND sc.provider_type='GOOGLE_DRIVE'
      LEFT JOIN json_store j ON j.scope='DESEN_WORKFLOW_MODEL' AND j.main_company_slug=m.main_company_slug AND j.file_name=m.id
      WHERE m.main_company_slug=? AND m.deleted_at IS NULL
        ${fastPage?"AND m.id IN (SELECT id FROM selected_models)":""}
        AND UPPER(COALESCE(m.status,'')) NOT IN ('ARCHIVE','ARCHIVED','CANCELLED','IPTAL')
        AND ((r.relation_type='MODEL_IMAGE' AND UPPER(a.extension) IN ('JPG','JPEG','PNG','WEBP') AND ${viewerCoverFileSql('a.file_name')} AND (m.image_url='/api/file-hub/files/'||a.id||'/preview' OR ${reviewedArchiveImageSql}))
          OR (r.relation_type='PLACEMENT' AND UPPER(a.extension) IN ('PDF','AI','PSD','PSB','EPS'))
          OR (r.relation_type IN ('MODEL_SOURCE','OUTGOING_DESIGN','RIP_PDF') AND UPPER(a.extension) IN ('PDF','PSD','PSB','AI','EPS','TIF','TIFF','JPG','JPEG','PNG','WEBP')
            AND UPPER(a.file_name) NOT IN ('MODEL.JPG','MODEL.JPEG','MODEL.PNG','MODEL.WEBP')))
        AND NOT EXISTS(SELECT 1 FROM file_hub_relations other WHERE other.main_company_slug=r.main_company_slug AND other.file_asset_id=r.file_asset_id AND other.entity_type='MODEL' AND other.entity_id<>r.entity_id)
        AND ${viewerProofConditionSql(scope.sharedCatalog)}
      GROUP BY m.id
    ), ${viewerCatalogModelsSql(scope.sharedCatalog,fastPage)}`;
    const fold=(expr:string)=>"lower(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace("+expr+",'İ','i'),'I','i'),'ı','i'),'Ş','s'),'ş','s'),'Ğ','g'),'ğ','g'),'Ü','u'),'ü','u'),'Ö','o'),'ö','o'),'Ç','c'),'ç','c'))";
    const normalize=(v:string)=>v.toLocaleLowerCase("tr-TR").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/ı/g,"i");
    const normalized=normalize(q);
    const photoTerms=Array.isArray(body.photoTerms)?[...new Set(body.photoTerms.slice(0,12).map((x:any)=>normalize(text(x).slice(0,60))).filter((x:string)=>x.length>=3))]:[];
    const terms=normalized.split(/\s+/).filter(Boolean).slice(0,8);
    const searchable=fold("COALESCE(model_name,'')||' '||COALESCE(model_code,'')||' '||COALESCE(customer_name,'')||' '||COALESCE(analysis_text,'')");
    const where=" WHERE (?='' OR company_id=?)"+terms.map(()=> " AND instr("+searchable+",?)>0").join("")+(filter==="placement"?" AND placement_count>0":filter==="outgoing"?" AND outgoing_count>0":"");
    const score=photoTerms.length?photoTerms.map(()=>"(CASE WHEN instr("+fold("COALESCE(analysis_text,'')")+",?)>0 THEN 1 ELSE 0 END)").join("+"):"0";
    const order=fastPage?"(SELECT page_rank FROM selected_models WHERE id=ranked.id)":(photoTerms.length?"photo_score DESC,":"")+({model_recent:"julianday(model_opened_at) IS NULL,julianday(model_opened_at) DESC,id",recent:"file_added_order IS NULL,file_added_order DESC,id",file_old:"file_added_order IS NULL,file_added_order ASC,id",name:"model_name COLLATE NOCASE,id",name_desc:"model_name COLLATE NOCASE DESC,id",model_new:"julianday(created_at) IS NULL,julianday(created_at) DESC,id",model_old:"julianday(created_at) IS NULL,julianday(created_at) ASC,id"}[sort]);
    try{
      const result=await c.env.DB.prepare(base+", ranked AS (SELECT *,("+score+") photo_score FROM images"+where+") SELECT id,model_name,model_code,customer_name,company_id,image_id,first_seen_at,created_at,modified_at,file_modified_at,file_added_at,placement_count,outgoing_count FROM ranked"+(photoTerms.length?" WHERE photo_score>0":"")+" ORDER BY "+order+" LIMIT ? OFFSET ?").bind(...(fastPage?[scope.slug,companyId,companyId,size+1,page*size]:[]),scope.slug,scope.slug,...photoTerms,companyId,companyId,...terms,size+1,fastPage?0:page*size).all();
      const firms=body.includeCompanies===false?null:scope.sharedCatalog?await c.env.DB.prepare("SELECT COALESCE(NULLIF(m.company_id,''),m.customer_id,'') company_id,MAX(m.customer_name) company_name FROM model_records m WHERE "+realModelScopeSql+" AND COALESCE(NULLIF(m.company_id,''),m.customer_id,'')<>'' GROUP BY company_id ORDER BY company_name COLLATE NOCASE,company_id").bind(scope.slug).all():await c.env.DB.prepare(base+" SELECT company_id,MAX(customer_name) company_name FROM images WHERE company_id<>'' GROUP BY company_id ORDER BY company_name COLLATE NOCASE,company_id").bind(scope.slug,scope.slug).all();
      const rows=result.results||[];
      const thumbs=scope.sharedCatalog?await readSmallImages(c.env.DB,scope.slug,rows.slice(0,size).map((r:any)=>r.image_id)).catch(()=>new Map()):new Map();
      return ok(c,{models:rows.slice(0,size).map((r:any)=>({modelId:text(r.id),modelName:text(r.model_name),modelCode:text(r.model_code),companyId:text(r.company_id),companyName:text(r.customer_name),imageId:text(r.image_id),thumbnail:thumbs.has(r.image_id)?"data:"+thumbs.get(r.image_id).mime+";base64,"+thumbs.get(r.image_id).base64:"",imageCreatedAt:text(r.created_at),imageIndexedAt:text(r.first_seen_at),imageModifiedAt:text(r.modified_at),fileModifiedAt:text(r.file_modified_at),fileAddedAt:text(r.file_added_at),placementCount:Number(r.placement_count),outgoingCount:Number(r.outgoing_count)})),...(firms?{companies:(firms.results||[]).map((r:any)=>({id:text(r.company_id),name:text(r.company_name)}))}:{}),hasMore:rows.length>size});
    }catch{return err(c,409,"VIEWER_CATALOG_UNVERIFIED","Model listesi doğrulanamadı.");}
  });

  app.get("/api/employee-portal/design-viewer/:modelId/thumbnail/:assetId",async(c:any)=>{
    const scope=await viewerContext(c);if(scope.response)return scope.response;
    const id=text(c.req.param("assetId"));if(!viewerId(id)||scope.model.image_url!=="/api/file-hub/files/"+id+"/preview")return err(c,404,"THUMBNAIL_NOT_FOUND","Model görseli yok.");
    const rows=await publishedViewerRows(c,scope,id);if(rows.length!==1||rows[0].file.group!=="IMAGE")return err(c,404,"THUMBNAIL_NOT_FOUND","Model görseli yok.");
    try{const small=await readOrBuildDesenSmallImage(c,scope.slug,id);if(!small)return err(c,404,"THUMBNAIL_PENDING","Küçük görsel indeksleniyor.");
      const latest=await publishedViewerRows(c,scope,id);if(latest.length!==1||latest[0].row.publication_sha256!==rows[0].row.publication_sha256||!await viewerDeviceStillAllowed(c,scope.ctx))return err(c,403,"PERSONNEL_DEVICE_REQUIRED","Cihaz veya görsel erişimi değişti.");
      return new Response(small.bytes,{headers:{"Content-Type":small.mime,"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
    }catch{return err(c,503,"THUMBNAIL_PENDING","Küçük görsel henüz hazır değil.");}
  });
  app.get("/api/employee-portal/design-viewer/:modelId",async(c:any)=>{
    const scope=await viewerContext(c);if(scope.response)return scope.response;
    let items;
    try{items=await publishedViewerRows(c,scope);}catch{return err(c,409,"VIEWER_FILE_LIST_UNVERIFIED","Dosya listesi kontrol bekliyor.");}
    const files=[...new Map(items.map((x:any)=>[x.file.id,x.file])).values()];
    if(!files.length&&!scope.sharedCatalog)return err(c,404,"MODEL_NOT_FOUND","Model bulunamadı veya yayımlanmamış.");
    return ok(c,{modelId:scope.model.id,modelName:text(scope.model.model_name),modelCode:text(scope.model.model_code),companyName:text(scope.model.customer_name),files});
  });
  app.get("/api/employee-portal/design-viewer/:modelId/files/:assetId",async(c:any)=>{
    const scope=await viewerContext(c);if(scope.response)return scope.response;
    const id=text(c.req.param("assetId"));
    if(!viewerId(id))return err(c,400,"FILE_ID_INVALID","Dosya kimliği geçersiz.");
    const rows=await publishedViewerRows(c,scope,id);
    if(rows.length!==1)return err(c,404,"FILE_NOT_FOUND","Dosya bulunamadı veya yayımlanmamış.");
    const {row,file}=rows[0];
    // Staff must never receive the source Photoshop binary from the viewer.
    if(["PSD","PSB"].includes(file.extension)){
      const ready=row.relation_type==="OUTGOING_DESIGN"?readyDrivePreview(row):null;
      if(ready){
        try{
          const {bytes}=await readReadyDesignDrivePng(c,scope.slug,row,ready);
          const latest=await publishedViewerRows(c,scope,id);
          const current=latest.length===1?readyDrivePreview(latest[0].row):null;
          if(!current||JSON.stringify(current)!==JSON.stringify(ready))throw Error("VIEWER_ACCESS_CHANGED");
          if(!await viewerDeviceStillAllowed(c,scope.ctx))return err(c,403,"PERSONNEL_DEVICE_REQUIRED","Cihaz erişimi kaldırıldı.");
          return new Response(bytes,{headers:{"Content-Type":"image/png","Content-Disposition":"attachment; filename*=UTF-8''"+encodeURIComponent(ready.name),"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
        }catch{return err(c,409,"VIEWER_READY_PNG_CHANGED","Hazır PNG değişmiş veya okunamıyor. DESEN biriminden güncel önizlemeyi isteyin.");}
      }
      // A previously linked Drive PNG may not silently fall back to an older render.
      if(row.relation_type==="OUTGOING_DESIGN"&&safeJson(row.relation_metadata).viewerReadyPng)return err(c,409,"VIEWER_READY_PNG_CHANGED","Hazır PNG ilişkisi güncel değil.");
      const proof=viewerPsdProof(row);
      if(!proof)return err(c,409,"VIEWER_PSD_PREVIEW_REQUIRED","Bu kalıbın doğrulanmış PNG önizlemesi henüz yayımlanmadı.");
      try{
        const object=await c.env.FILES.get(fullCanvasKey(scope.slug,id,proof));
        if(!object||object.size!==proof.bytes||object.httpMetadata?.contentType!=="image/png"||object.customMetadata?.role!=="PSD_FULL_CANVAS_V1"||object.customMetadata?.fileAssetId!==id||object.customMetadata?.mainCompanySlug!==scope.slug||object.customMetadata?.sourceSha256!==proof.sourceSha256||object.customMetadata?.claimId!==proof.claimId||object.customMetadata?.previewSha256!==proof.previewSha256)throw Error("PREVIEW_PROOF_MISMATCH");
        const bytes=await object.arrayBuffer(),canvas=pngCanvasInfo(new Uint8Array(bytes));
        if(bytes.byteLength!==proof.bytes||!canvas||canvas.width!==proof.width||canvas.height!==proof.height||await psdSha256(bytes)!==proof.previewSha256)throw Error("PREVIEW_BYTES_MISMATCH");
        // Recheck the current publication and source identity after the object read.
        const latest=await publishedViewerRows(c,scope,id);
        if(latest.length!==1||viewerPsdProof(latest[0].row)?.claimId!==proof.claimId||!await viewerDeviceStillAllowed(c,scope.ctx))throw Error("PREVIEW_PUBLICATION_CHANGED");
        return new Response(bytes,{headers:{"Content-Type":"image/png","Content-Disposition":"attachment; filename*=UTF-8''"+encodeURIComponent(file.displayFileName),"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
      }catch{return err(c,409,"VIEWER_PSD_PREVIEW_REQUIRED","Kalıp önizlemesi güncel kaynakla doğrulanamadı.");}
    }
    if(!file.previewable)return err(c,409,"VIEWER_PREVIEW_REQUIRED","Bu dosyanın güvenli PDF veya görsel önizlemesi gerekli.");
    if(!viewerSizeAllowed(file.sizeBytes))return err(c,413,"VIEWER_FILE_TOO_LARGE","Dosya 50 MB sınırını aşıyor veya boyutu doğrulanamadı. PDF/JPG önizlemesini kullanın.");
    try{
      const body=await streamPublishedDesignViewerFile(c,scope.slug,row);
      const current=await publishedViewerRows(c,scope,id);
      if(current.length!==1||current[0].row.publication_sha256!==row.publication_sha256||current[0].row.provider_file_id!==row.provider_file_id||current[0].row.storage_connection_id!==row.storage_connection_id||current[0].row.provider_modified_at!==row.provider_modified_at||current[0].row.relation_type!==row.relation_type)throw Error("VIEWER_PUBLICATION_CHANGED");
      if(!await viewerDeviceStillAllowed(c,scope.ctx))return err(c,403,"PERSONNEL_DEVICE_REQUIRED","Cihaz erişimi kaldırıldı.");
      return new Response(body,{headers:{"Content-Type":viewerContentType(file.extension),"Content-Disposition":"attachment; filename*=UTF-8''"+encodeURIComponent(file.name),"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
    }catch{return err(c,409,"VIEWER_FILE_CHANGED_OR_UNAVAILABLE","Dosya değişmiş veya geçici olarak okunamıyor. Desen birimi güncel dosyayı doğrulamalı.");}
  });
}
export function registerEmployeePortalRoutes(app:any) {
  registerDesignViewerRoutes(app);
  // Firma secimi icin yalniz aktif sirket adlari yayinlanir; kisi veya mali veri yok.
  app.get("/api/employee-portal/companies",async(c:any)=>{
    const rows=await c.env.DB.prepare("SELECT slug,name FROM main_companies WHERE COALESCE(is_active,1)<>0 ORDER BY name COLLATE NOCASE").all();
    return ok(c,(rows.results||[]).map((row:any)=>({slug:text(row.slug),name:text(row.name)})));
  });
  app.get("/api/employee-portal/account",async(c:any)=>{
    if(!(await ready(c)))return err(c,503,"PERSONNEL_SCHEMA_NOT_READY","0060 personel erisim semasi gerekli.");
    const ctx=await ownAccount(c);if(!ctx)return err(c,403,"PERSONNEL_ACCOUNT_REQUIRED","Personel hesabi bulunamadi.");
    const shared=isSharedDesenAccount(ctx.account);
    const devices=shared?await c.env.DB.prepare("SELECT id,kind,status,approved_at,revoked_at FROM ky_employee_portal_devices WHERE account_user_id=? AND main_company_slug=? AND id=? LIMIT 1").bind(ctx.user.id,ctx.account.main_company_slug,text(c.req.query("deviceId"))).all():await c.env.DB.prepare("SELECT id,kind,label,status,created_at,approved_at,revoked_at FROM ky_employee_portal_devices WHERE account_user_id=? AND main_company_slug=? ORDER BY created_at DESC").bind(ctx.user.id,ctx.account.main_company_slug).all();
    const [company,person]=await Promise.all([
      c.env.DB.prepare("SELECT name FROM main_companies WHERE slug=? AND COALESCE(is_active,1)<>0 LIMIT 1").bind(ctx.account.main_company_slug).first(),
      c.env.DB.prepare("SELECT status FROM hr_monthly_employees WHERE id=? AND main_company_id=? LIMIT 1").bind(ctx.account.employee_id,ctx.account.main_company_slug).first(),
    ]);
    if(!company)return err(c,403,"COMPANY_INACTIVE","Firma erişimi kapalı.");
    return ok(c,{userId:ctx.user.id,companySlug:ctx.account.main_company_slug,companyName:text(company.name),sharedDesen:shared,employeeActive:shared||Boolean(person&&!["PASIF","PASSIVE","INACTIVE","TERMINATED","AYRILDI"].includes(roleOf(person.status))),occupation:ctx.account.occupation,accountApproved:Boolean(ctx.account.activated_at),mobileEnabled:Boolean(ctx.account.mobile_enabled),workplaceEnabled:Boolean(ctx.account.workplace_enabled),devices:devices.results||[]});
  });
  app.post("/api/employee-portal/devices/register",async(c:any)=>{
    if(!(await ready(c)))return err(c,503,"PERSONNEL_SCHEMA_NOT_READY","0060 personel erisim semasi gerekli.");
    const ctx=await ownAccount(c);if(!ctx)return err(c,403,"PERSONNEL_ACCOUNT_REQUIRED","Personel hesabi bulunamadi.");
    const body=await bodyOf(c),kind=roleOf(body.kind),label=limitLabel(body.label);
    const shared=isSharedDesenAccount(ctx.account);
    if(shared&&(!ctx.account.activated_at||label.length<3))return err(c,400,"DESEN_DEVICE_LABEL_REQUIRED","Adınızı ve cihaz adınızı yazın.");
    const key=body.publicKeyJwk;
    if(!DEVICE_KINDS.has(kind)||!label||!key||key.kty!=="EC"||key.crv!=="P-256"||!text(key.x)||!text(key.y))return err(c,400,"DEVICE_FIELDS_INVALID","Cihaz adi, turu ve P-256 acik anahtari gerekli.");
    if((kind==="MOBILE"&&!ctx.account.mobile_enabled)||(kind==="WORKPLACE"&&!ctx.account.workplace_enabled))return err(c,403,"DEVICE_KIND_NOT_ALLOWED","Bu hesap icin cihaz turu acik degil.");
    try{await crypto.subtle.importKey("jwk",key,{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);}catch{return err(c,400,"DEVICE_KEY_INVALID","Cihaz acik anahtari gecersiz.");}
    // Stable public key retries are idempotent; a revoked key is never re-approved.
    const canonicalKey=JSON.stringify({kty:"EC",crv:"P-256",x:key.x,y:key.y,ext:true});
    const lookup=()=>c.env.DB.prepare("SELECT id,status,kind,label FROM ky_employee_portal_devices WHERE account_user_id=? AND main_company_slug=? AND public_key_jwk=? ORDER BY created_at DESC LIMIT 1").bind(ctx.user.id,ctx.account.main_company_slug,canonicalKey).first();
    const prior=await lookup();
    if(prior){
      if(!["PENDING","APPROVED"].includes(prior.status)||prior.kind!==kind)return err(c,409,"DEVICE_KEY_REVOKED","Eski cihaz anahtarı iptal edilmiş; yeni cihaz talebi gerekir.");
      return ok(c,{...prior,accountApproved:Boolean(ctx.account.activated_at)});
    }
    const id=crypto.randomUUID(),timestamp=nowIso();
    const inserted=await c.env.DB.prepare(`INSERT INTO ky_employee_portal_devices(id,main_company_slug,account_user_id,kind,label,public_key_jwk,status,created_at,updated_at)
      SELECT ?,?,?,?,?,?,'PENDING',?,?
      WHERE NOT EXISTS(SELECT 1 FROM ky_employee_portal_devices WHERE account_user_id=? AND main_company_slug=? AND public_key_jwk=?)
      AND (SELECT COUNT(*) FROM ky_employee_portal_devices WHERE account_user_id=? AND main_company_slug=? AND status IN ('PENDING','APPROVED'))<?`).bind(id,ctx.account.main_company_slug,ctx.user.id,kind,label,canonicalKey,timestamp,timestamp,ctx.user.id,ctx.account.main_company_slug,canonicalKey,ctx.user.id,ctx.account.main_company_slug,shared?100:5).run();
    const actual=await lookup();
    if(!actual)return err(c,429,"DEVICE_LIMIT",shared?"Firma cihaz sınırı dolu. Yönetimden eski cihazları kontrol edin.":"En fazla beş aktif veya bekleyen cihaz kaydı olabilir.");
    if(!["PENDING","APPROVED"].includes(actual.status)||actual.kind!==kind)return err(c,409,"DEVICE_KEY_REVOKED","Bu cihaz anahtarı artık geçerli değil.");
    if(Number(inserted?.meta?.changes||0)===1)await audit(c,ctx.user.id,ctx.user.id,ctx.account.main_company_slug,"PERSONNEL_DEVICE_REQUESTED",{id,kind,label});
    return ok(c,{...actual,accountApproved:Boolean(ctx.account.activated_at)});
  });
  app.get("/api/employee-portal/me",async(c:any)=>{
    const ctx=await prove(c);if(ctx.response)return ctx.response;
    const data=await ownInfo(c,ctx);
    return data?ok(c,data):err(c,404,"IK_PERSON_NOT_FOUND","Ik Aylik personel karti bulunamadi.");
  });
  app.get("/api/employee-portal/work",async(c:any)=>{
    const ctx=await prove(c);if(ctx.response)return ctx.response;
    const occupation=roleOf(ctx.account.occupation);
    if(occupation!=="MAKINACI")return ok(c,{occupation,form:occupation==="BOYACI"?"DYE_FORM_PLANNED":occupation==="NUMUNECI"?"SAMPLE_FORM_PLANNED":"SELF_ONLY",models:[]});
    const rows=await c.env.DB.prepare("SELECT id,model_name,model_code FROM model_records WHERE main_company_slug=? AND deleted_at IS NULL AND UPPER(COALESCE(status,'ACTIVE')) NOT IN ('COMPLETED','CLOSED','CANCELLED','TAMAMLANDI','KAPALI','IPTAL') ORDER BY updated_at DESC LIMIT 80").bind(ctx.account.main_company_slug).all();
    return ok(c,{occupation,form:"MACHINE_ENTRY",machineId:text(ctx.account.machine_id),models:(rows.results||[]).map((x:any)=>({id:x.id,name:text(x.model_name),code:text(x.model_code)}))});
  });
  app.post("/api/employee-portal/work/machine-production",async(c:any)=>{
    const ctx=await prove(c);if(ctx.response)return ctx.response;
    if(roleOf(ctx.account.occupation)!=="MAKINACI"||!text(ctx.account.machine_id))return err(c,403,"MACHINE_FORM_REQUIRED","Bu personelin makinaci formu veya makine atamasi yok.");
    const body=await bodyOf(c);
    const person=await c.env.DB.prepare("SELECT full_name,status FROM hr_monthly_employees WHERE id=? AND main_company_id=? LIMIT 1").bind(ctx.account.employee_id,ctx.account.main_company_slug).first();
    if(!person||roleOf(person.status)==="PASIF")return err(c,403,"PERSONNEL_INACTIVE","Aktif IK personel kaydi gerekli.");
    try {
      const row=await savePersonnelProductionEntry(c,{
        companySlug:ctx.account.main_company_slug,employeeId:ctx.account.employee_id,
        machineId:ctx.account.machine_id,operatorName:text(person.full_name),
        userId:ctx.user.id,deviceId:ctx.device.id,date:dateInIstanbul(),
      },body);
      await audit(c,ctx.user.id,ctx.user.id,ctx.account.main_company_slug,"PERSONNEL_MACHINE_PRODUCTION_RECORDED",{productionId:row.id,modelId:row.modelId,machineId:row.machineId,quantity:row.quantity});
      return ok(c,row);
    }catch(error){return err(c,409,"PRODUCTION_NOT_SAVED",error instanceof Error?error.message:"Uretim kaydi tamamlanamadi.");}
  });

  // Same canonical users/sessions/device keys; a reserved non-HR service
  // principal, never a synthetic employee record or a privileged ERP user.
  async function sharedManager(companyRequested:any,c:any){
    if(!await ready(c))return null;
    const user=await getAuthenticatedUser(c);
    if(!user)return null;
    // Use actual stored company membership, never the auth DTO default fallback.
    const company=sharedDesenManagerScope({role:user.role,mainCompanySlug:text(user.security?.main_company_slug)},companyRequested);
    if(!company)return null;
    const linked=await c.env.DB.prepare("SELECT id FROM ky_employee_portal_accounts WHERE auth_user_id=? LIMIT 1").bind(user.id).first();
    if(linked)return null;
    const firm=await c.env.DB.prepare("SELECT slug,name FROM main_companies WHERE slug=? AND COALESCE(is_active,1)<>0 LIMIT 1").bind(company).first();
    if(!firm)return null;
    return {user,company,firm,canSetPassword:canSetSharedDesenPassword(user.role)};
  }
  async function sharedRow(c:any,company:string){
    const row=await c.env.DB.prepare("SELECT a.*,u.is_active login_active,u.role login_role FROM ky_employee_portal_accounts a JOIN auth_users u ON u.id=a.auth_user_id WHERE a.main_company_slug=? AND a.username_local='desen' LIMIT 1").bind(company).first();
    if(row&&(!isSharedDesenAccount(row)||row.login_role!=="PERSONNEL"))throw Error("DESEN_SHARED_NAME_CONFLICT");
    return row;
  }
  app.get("/api/employee-portal/admin/desen-shared",async(c:any)=>{
    const actor=await sharedManager(c.req.query("companySlug"),c);
    if(!actor)return err(c,403,"DESEN_COMPANY_REQUIRED","Aktif firma oturumu gerekli.");
    let account;try{account=await sharedRow(c,actor.company);}catch{return err(c,409,"DESEN_SHARED_NAME_CONFLICT","desen adı mevcut başka bir hesapta. Yetkili incelemesi gerekli.");}
    const devices=account?await c.env.DB.prepare("SELECT id,kind,label,status,created_at,approved_at,last_seen_at,revoked_at FROM ky_employee_portal_devices WHERE account_user_id=? AND main_company_slug=? ORDER BY CASE WHEN status IN ('PENDING','APPROVED') AND revoked_at IS NULL THEN 0 ELSE 1 END, created_at DESC LIMIT 300").bind(account.auth_user_id,actor.company).all():{results:[]};
    return ok(c,{companyName:actor.firm.name,username:"desen",configured:!!account,active:!!(account?.is_active&&account?.login_active&&account?.activated_at),canSetPassword:actor.canSetPassword,passwordMinLength:SHARED_DESEN_PASSWORD_MIN,devices:devices.results||[]});
  });
  app.post("/api/employee-portal/admin/desen-shared",async(c:any)=>{
    const body=await bodyOf(c),actor=await sharedManager(body.companySlug,c);
    if(!actor||!actor.canSetPassword)return err(c,403,"DESEN_PASSWORD_MANAGER_REQUIRED","Firma sahibi veya muhasebe yetkilisi gerekli.");
    const password=typeof body.password==="string"?body.password:"";
    if(!validSharedDesenPassword(password))return err(c,400,"DESEN_PASSWORD_INVALID","En az 8 karakter, en çok 72 UTF-8 bayt ve kolay tahmin edilemeyen bir şifre gerekli.");
    let current;try{current=await sharedRow(c,actor.company);}catch{return err(c,409,"DESEN_SHARED_NAME_CONFLICT","desen adı başka bir hesapta kullanılıyor.");}
    const uid=current?.auth_user_id||crypto.randomUUID(),timestamp=nowIso(),digest=await hash(password,12);
    try{
      if(!current){
        await c.env.DB.batch([
          c.env.DB.prepare("INSERT INTO auth_users(id,username,password_hash,full_name,role,is_active,must_change_password,created_at,updated_at) VALUES (?,?,?,?, 'PERSONNEL',1,0,?,?)").bind(uid,actor.company+"--desen",digest,"KY DESEN Ortak",timestamp,timestamp),
          c.env.DB.prepare("INSERT INTO auth_user_security(user_id,email,main_company_slug,role_override,mfa_enabled,email_verified,approval_required,google_mfa_enabled,microsoft_mfa_enabled,login_policy,session_seconds,created_at,updated_at) VALUES (?,NULL,?,NULL,0,0,0,0,0,'ANY_MFA',36000,?,?)").bind(uid,actor.company,timestamp,timestamp),
          c.env.DB.prepare("INSERT INTO ky_employee_portal_accounts(id,main_company_slug,employee_id,auth_user_id,username_local,occupation,machine_id,mobile_enabled,workplace_enabled,activated_at,approved_by_user_id,created_by_user_id,created_at,updated_at) VALUES (?,?,?,?, 'desen',?,'',1,1,?,?,?, ?,?)").bind(crypto.randomUUID(),actor.company,sharedDesenEmployeeId(actor.company),uid,SHARED_DESEN_ROLE,timestamp,actor.user.id,actor.user.id,timestamp,timestamp),
          auditStatement(c,actor.user.id,uid,actor.company,"DESEN_SHARED_CREATED"),
        ]);
      }else{
        // Password rotation revokes sessions, not approved physical devices.
        await c.env.DB.batch([
          c.env.DB.prepare("UPDATE auth_users SET password_hash=?,must_change_password=0,updated_at=? WHERE id=? AND role='PERSONNEL'").bind(digest,timestamp,uid),
          c.env.DB.prepare("UPDATE auth_sessions SET revoked_at=?,revoked_by=? WHERE user_id=? AND revoked_at IS NULL").bind(timestamp,actor.user.id,uid),
          auditStatement(c,actor.user.id,uid,actor.company,"DESEN_SHARED_PASSWORD_CHANGED"),
        ]);
      }
    }catch(error){
      // Only a whitelisted constraint identifier, never SQL bindings, hashes or user data.
      const message=String(error instanceof Error?error.message:error);
      const reason=message.includes("AUTH_MFA_POLICY_REQUIRED")?"AUTH_MFA_POLICY_REQUIRED":message.includes("UNIQUE constraint failed")?"UNIQUE_CONSTRAINT":"D1_WRITE_FAILED";
      console.error(JSON.stringify({event:"DESEN_SHARED_SAVE_FAILED",reason}));
      return err(c,409,"DESEN_SHARED_SAVE_CONFLICT",reason==="AUTH_MFA_POLICY_REQUIRED"?"Hesap güvenlik politikası doğrulanamadı. Sistem yöneticisine bildirin.":"Hesap kaydı tamamlanmadı. Mevcut hesapları kontrol edin.");
    }
    const saved=await sharedRow(c,actor.company);
    const stored=await c.env.DB.prepare("SELECT id FROM auth_users WHERE id=? AND role='PERSONNEL' AND password_hash=? LIMIT 1").bind(uid,digest).first();
    if(!stored||!saved||saved.auth_user_id!==uid)return err(c,409,"DESEN_SHARED_READBACK_FAILED","Hesap kaydı doğrulanamadı.");
    return ok(c,{configured:true,username:"desen"});
  });
  app.post("/api/employee-portal/admin/desen-shared/devices/:id/decision",async(c:any)=>{
    const body=await bodyOf(c),actor=await sharedManager(body.companySlug,c);
    if(!actor)return err(c,403,"DESEN_COMPANY_REQUIRED","Aktif firma oturumu gerekli.");
    let account;try{account=await sharedRow(c,actor.company);}catch{return err(c,409,"DESEN_SHARED_NAME_CONFLICT","Ortak hesap doğrulanamadı.");}
    if(!account)return err(c,404,"DESEN_SHARED_NOT_FOUND","Ortak hesap bulunamadı.");
    const decision=roleOf(body.decision);
    if(!["APPROVE","DENY","REVOKE"].includes(decision))return err(c,400,"DEVICE_DECISION_INVALID","Geçersiz karar.");
    const id=text(c.req.param("id")),expected=decision==="REVOKE"?"APPROVED":"PENDING",wanted=decision==="APPROVE"?"APPROVED":decision==="DENY"?"DENIED":"REVOKED",stamp=nowIso();
    const row=await c.env.DB.prepare("SELECT id,kind FROM ky_employee_portal_devices WHERE id=? AND main_company_slug=? AND account_user_id=? AND status=? AND revoked_at IS NULL").bind(id,actor.company,account.auth_user_id,expected).first();
    if(!row)return err(c,409,"DEVICE_STATE_CHANGED","Cihaz bulunamadı veya karar değişti.");
    if(decision==="APPROVE"&&(!account.is_active||!account.login_active||!account.activated_at||(row.kind==="MOBILE"?!account.mobile_enabled:!account.workplace_enabled)))return err(c,409,"DESEN_SHARED_INACTIVE","Ortak hesap veya cihaz türü kapalı.");
    const result=await c.env.DB.prepare("UPDATE ky_employee_portal_devices SET status=?,approved_by_user_id=?,approved_at=CASE WHEN ?='APPROVED' THEN ? ELSE approved_at END,revoked_at=CASE WHEN ?='REVOKED' THEN ? ELSE revoked_at END,updated_at=? WHERE id=? AND main_company_slug=? AND account_user_id=? AND status=? AND revoked_at IS NULL").bind(wanted,actor.user.id,wanted,stamp,wanted,stamp,stamp,id,actor.company,account.auth_user_id,expected).run();
    if(Number(result.meta?.changes||0)!==1)return err(c,409,"DEVICE_STATE_CHANGED","Cihaz kararı değişti.");
    await audit(c,actor.user.id,account.auth_user_id,actor.company,"DESEN_SHARED_DEVICE_"+wanted,{deviceId:id});
    return ok(c,{id,status:wanted});
  });
  app.get("/api/employee-portal/admin/employees",async(c:any)=>{
    if(!(await ready(c)))return err(c,503,"PERSONNEL_SCHEMA_NOT_READY","0060 semasi gerekli.");
    const actor=await manager(c,c.req.query("companySlug"),true);if(!actor)return err(c,403,"COMPANY_ADMIN_REQUIRED","Firma sahibi veya yetkili firma yoneticisi gerekli.");
    const rows=await c.env.DB.prepare("SELECT e.id,e.code,e.full_name,e.department,e.title,e.status,a.auth_user_id,a.username_local,a.occupation,a.machine_id,a.mobile_enabled,a.workplace_enabled,a.activated_at,a.is_active,u.is_active AS login_active FROM hr_monthly_employees e LEFT JOIN ky_employee_portal_accounts a ON a.employee_id=e.id AND a.main_company_slug=e.main_company_id LEFT JOIN auth_users u ON u.id=a.auth_user_id WHERE e.main_company_id=? ORDER BY e.full_name COLLATE NOCASE").bind(actor.company).all();
    const pending=await c.env.DB.prepare("SELECT d.id,d.account_user_id,d.kind,d.label,d.status,d.created_at,a.employee_id,a.occupation,a.activated_at AS account_approved_at,e.full_name FROM ky_employee_portal_devices d JOIN ky_employee_portal_accounts a ON a.auth_user_id=d.account_user_id AND a.main_company_slug=d.main_company_slug JOIN hr_monthly_employees e ON e.id=a.employee_id AND e.main_company_id=a.main_company_slug WHERE d.main_company_slug=? AND d.status='PENDING' ORDER BY d.created_at DESC").bind(actor.company).all();
    const approved=await c.env.DB.prepare("SELECT d.id,d.kind,d.label,d.created_at,d.approved_at,d.last_seen_at,d.account_user_id,e.full_name FROM ky_employee_portal_devices d JOIN ky_employee_portal_accounts a ON a.auth_user_id=d.account_user_id AND a.main_company_slug=d.main_company_slug JOIN hr_monthly_employees e ON e.id=a.employee_id AND e.main_company_id=a.main_company_slug WHERE d.main_company_slug=? AND d.status='APPROVED' AND d.revoked_at IS NULL ORDER BY d.approved_at DESC").bind(actor.company).all();
    return ok(c,{companySlug:actor.company,employees:(rows.results||[]).map((x:any)=>({employeeId:x.id,code:x.code,fullName:x.full_name,department:x.department,title:x.title,status:x.status,accountUserId:x.auth_user_id||"",username:x.username_local||"",occupation:x.occupation||"",machineId:x.machine_id||"",mobileEnabled:Boolean(x.mobile_enabled),workplaceEnabled:Boolean(x.workplace_enabled),approved:Boolean(x.activated_at),active:Boolean(x.is_active)&&Boolean(x.login_active)})),pendingDevices:pending.results||[],approvedDevices:approved.results||[]});
  });
  app.get("/api/employee-portal/admin/machines",async(c:any)=>{
    if(!(await ready(c)))return err(c,503,"PERSONNEL_SCHEMA_NOT_READY","0060 semasi gerekli.");
    const actor=await manager(c,c.req.query("companySlug"),true);
    if(!actor)return err(c,403,"COMPANY_ADMIN_REQUIRED","Firma yoneticisi gerekli.");
    const rows=await c.env.DB.prepare("SELECT id,machine_no,machine_name FROM machine_shift_defaults WHERE main_company_slug=? AND deleted_at IS NULL AND COALESCE(is_active,1)<>0 ORDER BY sort_order,machine_no").bind(actor.company).all();
    return ok(c,(rows.results||[]).map((m:any)=>({id:text(m.id),machineNo:text(m.machine_no),name:text(m.machine_name||m.machine_no||m.id)})));
  });
  app.get("/api/employee-portal/admin/approvers",async(c:any)=>{
    if(!(await ready(c)))return err(c,503,"PERSONNEL_SCHEMA_NOT_READY","0060 semasi gerekli.");
    const actor=await manager(c,c.req.query("companySlug"),true);
    if(!actor)return err(c,403,"COMPANY_ADMIN_REQUIRED","Firma yoneticisi gerekli.");
    const rows=await c.env.DB.prepare("SELECT p.user_id,u.username,u.full_name,p.created_at FROM ky_employee_portal_approvers p JOIN auth_users u ON u.id=p.user_id WHERE p.main_company_slug=? AND u.is_active=1 ORDER BY p.created_at DESC").bind(actor.company).all();
    return ok(c,(rows.results||[]).map((x:any)=>({userId:text(x.user_id),name:text(x.full_name||x.username),grantedAt:text(x.created_at)})));
  });
  app.post("/api/employee-portal/admin/accounts",async(c:any)=>{
    if(!(await ready(c)))return err(c,503,"PERSONNEL_SCHEMA_NOT_READY","0060 semasi gerekli.");
    const body=await bodyOf(c),actor=await manager(c,body.companySlug,true);
    if(!actor)return err(c,403,"COMPANY_ADMIN_REQUIRED","Firma sahibi gerekli.");
    const employeeId=text(body.employeeId),local=text(body.username).toLocaleLowerCase("tr-TR");
    if(local==="desen"||employeeId.startsWith("KY-DESEN-SHARED:"))return err(c,400,"DESEN_RESERVED_ACCOUNT","desen adı ortak DESEN hesabına ayrılmıştır.");
    const occupation=roleOf(body.occupation||"PERSONEL"),machineId=text(body.machineId);
    const password=String(body.password||"");
    if(!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(local)||!OCCUPATIONS.has(occupation)||password.length<10||!employeeId)return err(c,400,"ACCOUNT_FIELDS_INVALID","Personel, 3-40 karakter kullanici adi, vasif ve en az 10 karakter parola gerekli.");
    if(occupation==="MAKINACI"){
      if(!machineId)return err(c,400,"MACHINE_REQUIRED","Makinaci icin makine atanmalidir.");
      const validMachine=await c.env.DB.prepare("SELECT id FROM machine_shift_defaults WHERE main_company_slug=? AND deleted_at IS NULL AND COALESCE(is_active,1)<>0 AND (id=? OR machine_no=?) LIMIT 1").bind(actor.company,machineId,machineId).first();
      if(!validMachine)return err(c,400,"MACHINE_ASSIGNMENT_INVALID","Yalniz firmaya ait aktif makine atanabilir.");
    }
    const person=await c.env.DB.prepare("SELECT id,full_name,status FROM hr_monthly_employees WHERE id=? AND main_company_id=? LIMIT 1").bind(employeeId,actor.company).first();
    if(!person||roleOf(person.status)==="PASIF")return err(c,404,"PERSON_NOT_ACTIVE","Firmada aktif IK Aylik personeli bulunamadi.");
    const username=actor.company+"--"+local,uid=crypto.randomUUID(),id=crypto.randomUUID(),timestamp=nowIso();
    const statements=[
      c.env.DB.prepare("INSERT INTO auth_users(id,username,password_hash,full_name,role,is_active,must_change_password,created_at,updated_at) VALUES (?,?,?,?, 'PERSONNEL',1,0,?,?)").bind(uid,username,await hash(password,12),text(person.full_name),timestamp,timestamp),
      c.env.DB.prepare("INSERT INTO auth_user_security(user_id,email,main_company_slug,role_override,mfa_enabled,email_verified,approval_required,google_mfa_enabled,microsoft_mfa_enabled,login_policy,session_seconds,created_at,updated_at) VALUES (?,NULL,?,NULL,0,0,0,0,0,'PASSWORD_ONLY',28800,?,?)").bind(uid,actor.company,timestamp,timestamp),
      c.env.DB.prepare("INSERT INTO ky_employee_portal_accounts(id,main_company_slug,employee_id,auth_user_id,username_local,occupation,machine_id,mobile_enabled,workplace_enabled,created_by_user_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").bind(id,actor.company,employeeId,uid,local,occupation,machineId,body.mobileEnabled===false?0:1,body.workplaceEnabled===true?1:0,actor.user.id,timestamp,timestamp),
    ];
    try{await c.env.DB.batch(statements);}catch(e){return err(c,409,"PERSONNEL_ACCOUNT_CONFLICT","Personel zaten kayitli veya kullanici adi tekrar ediyor. Yarim kayit olusturulmadi.");}
    await audit(c,actor.user.id,uid,actor.company,"PERSONNEL_ACCOUNT_CREATED",{employeeId,occupation,machineId});
    return ok(c,{id,userId:uid,username:local,loginUsername:username,occupation,accountApproved:false});
  });
  // Personel hesabinin ilk onayi cihaz onayindan AYRI ve yalniz firma yoneticisine aittir.
  app.post("/api/employee-portal/admin/accounts/:userId/decision",async(c:any)=>{
    if(!(await ready(c)))return err(c,503,"PERSONNEL_SCHEMA_NOT_READY","0060 semasi gerekli.");
    const body=await bodyOf(c),actor=await manager(c,body.companySlug,true);
    if(!actor)return err(c,403,"COMPANY_ADMIN_REQUIRED","Firma yetkilisi gerekli.");
    const decision=roleOf(body.decision);
    if(!["APPROVE","REVOKE"].includes(decision))return err(c,400,"ACCOUNT_DECISION_INVALID","Hesabi onaylama veya onayi kaldirma karari gerekli.");
    const target=await c.env.DB.prepare("SELECT id,auth_user_id,is_active,activated_at,occupation,username_local,employee_id,main_company_slug FROM ky_employee_portal_accounts WHERE auth_user_id=? AND main_company_slug=? LIMIT 1").bind(c.req.param("userId"),actor.company).first();
    if(!target||isSharedDesenAccount(target))return err(c,404,"PERSONNEL_ACCOUNT_NOT_FOUND","Firma personel hesabi bulunamadi.");
    if(decision==="APPROVE"&&!Number(target.is_active))return err(c,409,"PERSONNEL_ACCOUNT_INACTIVE","Pasif personel hesabi onaylanamaz.");
    const timestamp=nowIso();
    if(decision==="APPROVE"){
      if(text(target.activated_at))return err(c,409,"ACCOUNT_STATE_CHANGED","Hesap zaten onayli veya durumu degismis.");
      const result=await c.env.DB.batch([
        c.env.DB.prepare("UPDATE ky_employee_portal_accounts SET activated_at=?,approved_by_user_id=?,updated_at=? WHERE id=? AND main_company_slug=? AND activated_at IS NULL").bind(timestamp,actor.user.id,timestamp,target.id,actor.company),
        auditStatement(c,actor.user.id,target.auth_user_id,actor.company,"PERSONNEL_ACCOUNT_APPROVED"),
      ]);
      if(Number(result?.[0]?.meta?.changes||0)!==1)return err(c,409,"ACCOUNT_STATE_CHANGED","Hesap durumu degismis.");
    }else{
      // Hesap onayi geri alindiginda mevcut cihazlar da iptal edilir; tekrar onay atlanamaz.
      if(!text(target.activated_at))return err(c,409,"ACCOUNT_STATE_CHANGED","Hesap zaten onaysiz.");
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE ky_employee_portal_accounts SET activated_at=NULL,approved_by_user_id=NULL,updated_at=? WHERE id=? AND main_company_slug=?").bind(timestamp,target.id,actor.company),
        c.env.DB.prepare("UPDATE ky_employee_portal_devices SET status='REVOKED',revoked_at=?,updated_at=? WHERE account_user_id=? AND main_company_slug=? AND status IN ('PENDING','APPROVED')").bind(timestamp,timestamp,target.auth_user_id,actor.company),
        c.env.DB.prepare("UPDATE auth_sessions SET revoked_at=COALESCE(revoked_at,?) WHERE user_id=? AND revoked_at IS NULL").bind(timestamp,target.auth_user_id),
        auditStatement(c,actor.user.id,target.auth_user_id,actor.company,"PERSONNEL_ACCOUNT_APPROVAL_REVOKED"),
      ]);
    }
    return ok(c,{userId:target.auth_user_id,accountApproved:decision==="APPROVE"});
  });
  app.patch("/api/employee-portal/admin/accounts/:userId",async(c:any)=>{
    if(!(await ready(c)))return err(c,503,"PERSONNEL_SCHEMA_NOT_READY","0060 semasi gerekli.");
    const body=await bodyOf(c),actor=await manager(c,body.companySlug,true);if(!actor)return err(c,403,"COMPANY_ADMIN_REQUIRED","Firma sahibi gerekli.");
    const target=await c.env.DB.prepare("SELECT * FROM ky_employee_portal_accounts WHERE auth_user_id=? AND main_company_slug=? LIMIT 1").bind(c.req.param("userId"),actor.company).first();
    if(!target||isSharedDesenAccount(target))return err(c,404,"PERSONNEL_NOT_FOUND","Personel erisimi bulunamadi.");
    const occupation=roleOf(body.occupation||target.occupation),machineId=body.machineId===undefined?text(target.machine_id):text(body.machineId);
    if(!OCCUPATIONS.has(occupation)||(occupation==="MAKINACI"&&!machineId))return err(c,400,"PERSONNEL_FORM_INVALID","Vasif veya makine gecersiz.");
    if(occupation==="MAKINACI"){
      const validMachine=await c.env.DB.prepare("SELECT id FROM machine_shift_defaults WHERE main_company_slug=? AND deleted_at IS NULL AND COALESCE(is_active,1)<>0 AND (id=? OR machine_no=?) LIMIT 1").bind(actor.company,machineId,machineId).first();
      if(!validMachine)return err(c,400,"MACHINE_ASSIGNMENT_INVALID","Yalniz firmaya ait aktif makine atanabilir.");
    }
    const mobile=body.mobileEnabled===undefined?Number(target.mobile_enabled):body.mobileEnabled===true?1:0;
    const workplace=body.workplaceEnabled===undefined?Number(target.workplace_enabled):body.workplaceEnabled===true?1:0;
    const active=body.isActive===undefined?Number(target.is_active):body.isActive===true?1:0;
    const timestamp=nowIso();
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE ky_employee_portal_accounts SET occupation=?,machine_id=?,mobile_enabled=?,workplace_enabled=?,is_active=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(occupation,machineId,mobile,workplace,active,timestamp,target.id,actor.company),
      c.env.DB.prepare("UPDATE auth_users SET is_active=?,updated_at=? WHERE id=?").bind(active,timestamp,target.auth_user_id),
      ...(!mobile?[c.env.DB.prepare("UPDATE ky_employee_portal_devices SET status='REVOKED',revoked_at=?,updated_at=? WHERE account_user_id=? AND main_company_slug=? AND kind='MOBILE' AND status IN ('PENDING','APPROVED')").bind(timestamp,timestamp,target.auth_user_id,actor.company)]:[]),
      ...(!workplace?[c.env.DB.prepare("UPDATE ky_employee_portal_devices SET status='REVOKED',revoked_at=?,updated_at=? WHERE account_user_id=? AND main_company_slug=? AND kind='WORKPLACE' AND status IN ('PENDING','APPROVED')").bind(timestamp,timestamp,target.auth_user_id,actor.company)]:[]),
      ...(active?[]:[
        c.env.DB.prepare("UPDATE auth_sessions SET revoked_at=COALESCE(revoked_at,?) WHERE user_id=? AND revoked_at IS NULL").bind(timestamp,target.auth_user_id),
        c.env.DB.prepare("UPDATE ky_employee_portal_devices SET status='REVOKED',revoked_at=?,updated_at=? WHERE account_user_id=? AND main_company_slug=? AND status IN ('PENDING','APPROVED')").bind(timestamp,timestamp,target.auth_user_id,actor.company),
        c.env.DB.prepare("UPDATE ky_employee_portal_accounts SET activated_at=NULL,approved_by_user_id=NULL,updated_at=? WHERE id=? AND main_company_slug=?").bind(timestamp,target.id,actor.company),
      ]),
    ]);
    await audit(c,actor.user.id,target.auth_user_id,actor.company,"PERSONNEL_ACCESS_UPDATED",{occupation,machineId,mobile,workplace,active});
    return ok(c,{userId:target.auth_user_id,occupation,machineId,mobileEnabled:!!mobile,workplaceEnabled:!!workplace,isActive:!!active});
  });
  app.post("/api/employee-portal/admin/approvers",async(c:any)=>{
    if(!(await ready(c)))return err(c,503,"PERSONNEL_SCHEMA_NOT_READY","0060 semasi gerekli.");
    const body=await bodyOf(c),actor=await manager(c,body.companySlug,true);
    if(!actor)return err(c,403,"COMPANY_ADMIN_REQUIRED","Firma sahibi gerekli.");
    const userId=text(body.userId),enabled=body.enabled===true;
    const user=await c.env.DB.prepare("SELECT u.id,u.role,s.main_company_slug,s.role_override FROM auth_users u JOIN auth_user_security s ON s.user_id=u.id WHERE u.id=? AND u.is_active=1 LIMIT 1").bind(userId).first();
    if(!user||user.main_company_slug!==actor.company||roleOf(user.role)==="PERSONNEL"||roleOf(user.role_override)==="SUPER_ADMIN")return err(c,403,"APPROVER_NOT_ELIGIBLE","Ayni firmadaki yetkili bir ERP kullanicisi secin.");
    const grant=enabled?
      c.env.DB.prepare("INSERT INTO ky_employee_portal_approvers(main_company_slug,user_id,granted_by_user_id,created_at) VALUES (?,?,?,?) ON CONFLICT(main_company_slug,user_id) DO UPDATE SET granted_by_user_id=excluded.granted_by_user_id").bind(actor.company,userId,actor.user.id,nowIso()):
      c.env.DB.prepare("DELETE FROM ky_employee_portal_approvers WHERE main_company_slug=? AND user_id=?").bind(actor.company,userId);
    await c.env.DB.batch([grant,auditStatement(c,actor.user.id,userId,actor.company,enabled?"PERSONNEL_APPROVER_GRANTED":"PERSONNEL_APPROVER_REVOKED")]);
    return ok(c,{userId,enabled});
  });
  app.get("/api/employee-portal/admin/pending",async(c:any)=>{
    if(!(await ready(c)))return err(c,503,"PERSONNEL_SCHEMA_NOT_READY","0060 semasi gerekli.");
    const actor=await manager(c,c.req.query("companySlug"));if(!actor)return err(c,403,"DEVICE_APPROVER_REQUIRED","Cihaz onay yetkisi gerekli.");
    const rows=await c.env.DB.prepare("SELECT d.id,d.kind,d.label,d.created_at,a.username_local,a.occupation,a.activated_at AS account_approved_at,e.full_name FROM ky_employee_portal_devices d JOIN ky_employee_portal_accounts a ON a.auth_user_id=d.account_user_id AND a.main_company_slug=d.main_company_slug JOIN hr_monthly_employees e ON e.id=a.employee_id AND e.main_company_id=a.main_company_slug WHERE d.main_company_slug=? AND d.status='PENDING' ORDER BY d.created_at DESC").bind(actor.company).all();
    return ok(c,rows.results||[]);
  });
  app.post("/api/employee-portal/admin/devices/:id/decision",async(c:any)=>{
    if(!(await ready(c)))return err(c,503,"PERSONNEL_SCHEMA_NOT_READY","0060 semasi gerekli.");
    const body=await bodyOf(c),actor=await manager(c,body.companySlug);if(!actor)return err(c,403,"DEVICE_APPROVER_REQUIRED","Cihaz onay yetkisi gerekli.");
    const decision=roleOf(body.decision);if(!["APPROVE","DENY","REVOKE"].includes(decision))return err(c,400,"DEVICE_DECISION_INVALID","Onay, ret veya iptal secilmeli.");
    const device=await c.env.DB.prepare("SELECT d.*,a.is_active AS account_active,a.mobile_enabled,a.workplace_enabled,e.status AS employee_status,u.is_active AS login_active FROM ky_employee_portal_devices d JOIN ky_employee_portal_accounts a ON a.auth_user_id=d.account_user_id AND a.main_company_slug=d.main_company_slug JOIN hr_monthly_employees e ON e.id=a.employee_id AND e.main_company_id=a.main_company_slug JOIN auth_users u ON u.id=a.auth_user_id WHERE d.id=? AND d.main_company_slug=? LIMIT 1").bind(c.req.param("id"),actor.company).first();
    if(!device)return err(c,404,"DEVICE_NOT_FOUND","Firma cihaz kaydi bulunamadi.");
    if(decision==="APPROVE"&&(!Number(device.account_active)||!Number(device.login_active)||["PASIF","PASSIVE","INACTIVE","TERMINATED","AYRILDI"].includes(roleOf(device.employee_status))))return err(c,409,"ACCOUNT_INACTIVE","Pasif personel cihazi onaylanamaz.");
    if(decision==="APPROVE"&&((device.kind==="MOBILE"&&!device.mobile_enabled)||(device.kind==="WORKPLACE"&&!device.workplace_enabled)))return err(c,409,"DEVICE_KIND_BLOCKED","Personel kartinda bu cihaz turu acik degil.");
    const wanted=decision==="APPROVE"?"APPROVED":decision==="DENY"?"DENIED":"REVOKED";
    const expected=decision==="REVOKE"?"APPROVED":"PENDING",timestamp=nowIso();
    if(text(device.status)!==expected)return err(c,409,"DEVICE_STATE_CHANGED","Cihaz karari daha once degistirilmis.");
    const result=await c.env.DB.batch([
      c.env.DB.prepare("UPDATE ky_employee_portal_devices SET status=?,approved_by_user_id=?,approved_at=CASE WHEN ?='APPROVED' THEN ? ELSE approved_at END,revoked_at=CASE WHEN ?='REVOKED' THEN ? ELSE revoked_at END,updated_at=? WHERE id=? AND main_company_slug=? AND status=?").bind(wanted,actor.user.id,wanted,timestamp,wanted,timestamp,timestamp,device.id,actor.company,expected),
      auditStatement(c,actor.user.id,device.account_user_id,actor.company,"PERSONNEL_DEVICE_"+wanted,{deviceId:device.id,kind:device.kind}),
    ]);
    if(Number(result?.[0]?.meta?.changes||0)!==1)return err(c,409,"DEVICE_STATE_CHANGED","Cihaz karari daha once degistirilmis.");
    // Cihaz karari hesap onayini DEGISTIRMEZ. Iki onay birbirinden bagimsizdir.
    return ok(c,{id:device.id,status:wanted,kind:device.kind});
  });
}
