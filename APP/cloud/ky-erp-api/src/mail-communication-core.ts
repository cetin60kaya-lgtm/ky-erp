// @ts-nocheck
import { getAuthenticatedUser } from "./auth-cloud.ts";
import { accountingAccess, accountingTenantReadAllowed } from "./accounting-access-policy.ts";
import { extractPricingMailTables } from "./pricing-mail-tables.ts";
import { stagePricingTable } from "./pricing-table-intake.ts";
import {selectPricingMailCell,matchPricingMailCases,pricingMailCandidateDigest} from "./pricing-mail-candidate.ts";
import {directory} from "./company-contact-routes";
import {writtenDecisionScope,writtenAuthority,writtenSourceHash} from "./pricing-written-decision.ts";
import {projectCompanyContacts} from "./company-contact-directory.ts";
import {pricingMailWindow,pricingMailFolderAllowed,pricingMailCursor,pricingMailReviewKind} from "./pricing-mail-worklist.ts";
import {PRICING_CACHE_SCOPE,PRICING_CACHE_CURSOR} from "./pricing-mail-cache-review.ts";
import { mailProviderRegistry, normalizeMailProvider } from "./mail-connection-broker.ts";
import { gmailOAuthClientReadiness } from "./mail-google-client-boundary.ts";
import { readFileHubAssetForMail } from "./file-hub-cloud-oauth.ts";

type AnyRow = Record<string, any>;

const text = (v: unknown) => v == null ? "" : String(v).trim();
const upper = (v: unknown) => text(v).toUpperCase().replace(/İ/g, "I");
const nowIso = () => new Date().toISOString();
const ownerRole = (v: unknown) => ["SUPER_ADMIN", "ADMIN"].includes(upper(v));
const companyAdminRole = (v: unknown) => upper(v) === "COMPANY_ADMIN";
const jsonError = (code: string, message: string, details?: unknown) => ({ ok:false, error:{ code, message, ...(details===undefined?{}:{details}) } });

async function bodyOf(c:any) {
  try { const v=await c.req.json(); return v && typeof v==="object" && !Array.isArray(v) ? v : {}; }
  catch { return {}; }
}
function permissionRow(current:AnyRow,moduleKey:string) {
  return (Array.isArray(current?.permissions)?current.permissions:[]).find((r:AnyRow)=>upper(r?.moduleKey||r?.module_key)===upper(moduleKey));
}
function hasMailPermission(current:AnyRow,flag="canView") {
  if(ownerRole(current?.role)||companyAdminRole(current?.role)) return true;
  const r=permissionRow(current,"MAIL"); if(!r) return false;
  const map:any={canCreate:"can_create",canUpdate:"can_update",canDelete:"can_delete",canApprove:"can_approve",canView:"can_view"};
  return Boolean(r[flag] ?? r[map[flag]]);
}
function ownTenant(current:AnyRow) { return text(current?.mainCompanySlug||current?.security?.main_company_slug); }
function requestedTenant(c:any,body:AnyRow,current:AnyRow) {
  const requested=text(body?.mainCompanySlug||body?.main_company_slug||c.req.header("X-KYERP-Tenant-Slug")||c.req.query("mainCompanySlug"));
  const own=ownTenant(current);
  if(ownerRole(current?.role)) return requested||own;
  if(!own) return "";
  if(requested && requested!==own) return "";
  return own;
}
function clientIp(c:any) { return text(c.req.header("CF-Connecting-IP")||c.req.header("X-Forwarded-For")?.split(",")[0]); }
async function tableExists(c:any,table:string) {
  const r=await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=? LIMIT 1").bind(table).first<AnyRow>();
  return Boolean(r?.name);
}
async function mailSchemaReady(c:any) {
  for (const table of ["mail_accounts","mail_account_members","mail_messages","mail_drafts","mail_approval_requests","mail_send_jobs"]) {
    if (!(await tableExists(c, table))) return false;
  }
  return true;
}
function schemaPendingData(extra:AnyRow={}) {
  return { schemaReady:false, setupRequired:true, ...extra };
}
async function audit(c:any,tenant:string,current:AnyRow,action:string,detail:AnyRow={},accountId="",messageId="") {
  if(!(await tableExists(c,"mail_audit_log"))) return;
  await c.env.DB.prepare("INSERT INTO mail_audit_log (id,main_company_slug,actor_user_id,account_id,message_id,action,detail,ip_address,created_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .bind(crypto.randomUUID(),tenant,text(current?.id)||null,accountId||null,messageId||null,action,JSON.stringify(detail||{}),clientIp(c)||null,nowIso()).run();
}

function b64url(bytes:Uint8Array){let raw="";for(const b of bytes)raw+=String.fromCharCode(b);return btoa(raw).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");}
function unb64url(value:string){const n=value.replace(/-/g,"+").replace(/_/g,"/")+"===".slice((value.length+3)%4);const raw=atob(n);return Uint8Array.from(raw,ch=>ch.charCodeAt(0));}
async function credentialKey(c:any){
  const secret=text(c.env.MAIL_CREDENTIAL_KEY || c.env.FILE_HUB_OAUTH_KEY);
  if(!secret) throw Object.assign(new Error("MAIL_CREDENTIAL_KEY veya FILE_HUB_OAUTH_KEY tanımlı değil."),{code:"MAIL_CREDENTIAL_KEY_MISSING"});
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw",digest,{name:"AES-GCM"},false,["encrypt","decrypt"]);
}
export async function sealMailCredential(c:any,value:unknown){
  const plain=typeof value==="string"?value:JSON.stringify(value??{});
  const nonce=crypto.getRandomValues(new Uint8Array(12));
  const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv:nonce},await credentialKey(c),new TextEncoder().encode(plain));
  return {ciphertext:b64url(new Uint8Array(cipher)),nonce:b64url(nonce),keyVersion:"v1"};
}
export async function openMailCredential(c:any,payload:{ciphertext:string;nonce:string}){
  const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:unb64url(payload.nonce)},await credentialKey(c),unb64url(payload.ciphertext));
  return new TextDecoder().decode(plain);
}

function providerRuntimeReady(c:any, provider:unknown){
  const normalized=normalizeMailProvider(provider);
  const vaultReady=Boolean(text(c.env.MAIL_CREDENTIAL_KEY || c.env.FILE_HUB_OAUTH_KEY));
  if(normalized==="MICROSOFT_365"){
    const clientId=text(c.env.MICROSOFT_MAIL_CLIENT_ID || c.env.MICROSOFT_GRAPH_CLIENT_ID);
    const clientSecret=text(c.env.MICROSOFT_MAIL_CLIENT_SECRET || c.env.MICROSOFT_GRAPH_CLIENT_SECRET);
    return {configured:Boolean(vaultReady&&clientId&&clientSecret),adapterReady:true,reason:vaultReady&&clientId&&clientSecret?"":"Microsoft Graph OAuth production ayarı eksik."};
  }
  if(normalized==="GMAIL"){
    const gmail=gmailOAuthClientReadiness(c.env),configured=Boolean(vaultReady&&gmail.configured);
    return {configured,adapterReady:true,configurationMode:gmail.configurationMode,
      reason:configured?"":!vaultReady?"Güvenli Mail OAuth kasası yapılandırılmamış.":gmail.reason};
  }
  return {configured:false,adapterReady:false,reason:"Bu sağlayıcının KY ERP bağlantı adapterı henüz aktif değil."};
}

function accountType(v:unknown){const n=upper(v||"PERSONAL");return ["PERSONAL","SHARED","DEPARTMENT"].includes(n)?n:"";}
async function normalizeSingleDecisionApprovals(c:any,tenant:string){
  const ts=nowIso();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE mail_approval_requests SET approval_policy='COMPANY_OR_APP_OWNER',updated_at=? WHERE main_company_slug=? AND status='PENDING' AND approval_policy<>'COMPANY_OR_APP_OWNER'").bind(ts,tenant),
    c.env.DB.prepare("UPDATE mail_approval_steps SET required=0,status=CASE WHEN status='PENDING' THEN 'SKIPPED' ELSE status END,updated_at=? WHERE main_company_slug=? AND step_type='APP_OWNER' AND required=1").bind(ts,tenant),
  ]);
}
function privilegedInternalApproval(current:AnyRow){return ownerRole(current?.role)||companyAdminRole(current?.role);}
async function autoApprovePrivilegedRequesterMailRequests(c:any,tenant:string){
  const rows=await c.env.DB.prepare(`SELECT r.id request_id,r.target_id,r.requested_by,u.role requester_role,s.role_override requester_role_override
    FROM mail_approval_requests r
    LEFT JOIN auth_users u ON u.id=r.requested_by
    LEFT JOIN auth_user_security s ON s.user_id=r.requested_by
    WHERE r.main_company_slug=? AND r.status='PENDING' AND r.request_type='MAIL_ACCOUNT_CONNECT' AND r.target_type='MAIL_ACCOUNT'
    ORDER BY r.created_at`).bind(tenant).all<AnyRow>();
  let changed=0;
  for(const row of rows.results||[]){
    const requesterRole=upper(row.requester_role_override||row.requester_role),requesterId=text(row.requested_by);
    const companyOwner=companyAdminRole(requesterRole),appOwner=ownerRole(requesterRole);
    if(!(companyOwner||appOwner)||!requesterId)continue;
    const step=await c.env.DB.prepare("SELECT id FROM mail_approval_steps WHERE main_company_slug=? AND request_id=? AND step_type='COMPANY_OWNER' AND required=1 AND status='PENDING' LIMIT 1").bind(tenant,row.request_id).first<AnyRow>();
    if(!step?.id)continue;
    const ts=nowIso();
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE mail_approval_steps SET status='APPROVED',decided_by=?,decided_at=?,note='PRIVILEGED_REQUESTER_AUTO_APPROVAL',updated_at=? WHERE id=? AND main_company_slug=? AND status='PENDING'").bind(requesterId,ts,ts,step.id,tenant),
      c.env.DB.prepare("UPDATE mail_approval_requests SET status='APPROVED',decided_at=?,updated_at=? WHERE id=? AND main_company_slug=? AND status='PENDING'").bind(ts,ts,row.request_id,tenant),
      c.env.DB.prepare("UPDATE mail_accounts SET approval_status='APPROVED',approved_by_company=CASE WHEN ?=1 THEN COALESCE(approved_by_company,?) ELSE approved_by_company END,approved_by_owner=CASE WHEN ?=1 THEN COALESCE(approved_by_owner,?) ELSE approved_by_owner END,status=CASE WHEN provider_connected=1 THEN 'ACTIVE' ELSE 'DISCONNECTED' END,updated_at=? WHERE id=? AND main_company_slug=?").bind(companyOwner?1:0,requesterId,appOwner?1:0,requesterId,ts,row.target_id,tenant)
    ]);
    await audit(c,tenant,{id:requesterId},"MAIL_ACCOUNT_AUTO_APPROVED_PRIVILEGED_REQUESTER",{requestId:text(row.request_id),requesterRole,decisionAuthority:appOwner?"SUPER_ADMIN":"COMPANY_ADMIN",reason:"PRIVILEGED_REQUESTER_BYPASS"},text(row.target_id));
    changed+=1;
  }
  return changed;
}
async function currentAndTenant(c:any,body:AnyRow={}){
  const current=await getAuthenticatedUser(c);
  if(!current)return{error:c.json(jsonError("UNAUTHORIZED","Oturum gereklidir."),401)};
  const tenant=requestedTenant(c,body,current);
  if(!tenant)return{error:c.json(jsonError("TENANT_FORBIDDEN","Bu firma Mail Merkezi erişimine izin verilmiyor."),403)};
  return{current,tenant};
}
function fileEntityTypesForUser(current:AnyRow){
  if(ownerRole(current?.role)||companyAdminRole(current?.role)) return null;
  const modules=new Set(
    (Array.isArray(current?.permissions)?current.permissions:[])
      .filter((row:AnyRow)=>Boolean(row?.canView ?? row?.can_view))
      .map((row:AnyRow)=>upper(row?.moduleKey||row?.module_key)),
  );
  const map:Record<string,string[]>={
    DESEN:["MODEL","MODEL_TEAMMATE","OUTGOING_PACKAGE"],
    IMALAT:["PRODUCTION_ORDER","PRODUCTION"],
    BOYAHANE:["DYE_RECIPE","DYE_BATCH","LOT","STOCK_ITEM"],
    MUHASEBE:["DOCUMENT","INVOICE"],
    ISNET:["DOCUMENT","INVOICE"],
    IK:["PERSONNEL","EMPLOYEE"],
  };
  return [...new Set([...modules].flatMap((module)=>map[module]||[]))];
}

async function canAccessAccount(c:any,current:AnyRow,tenant:string,accountId:string,flag="can_view"){
  if(ownerRole(current?.role)||companyAdminRole(current?.role)){
    const r=await c.env.DB.prepare("SELECT id FROM mail_accounts WHERE id=? AND main_company_slug=? LIMIT 1").bind(accountId,tenant).first<AnyRow>();
    return Boolean(r?.id);
  }
  const allowed=new Set(["can_view","can_compose","can_send","can_reply","can_forward","can_attach","can_link_entity"]);
  const column=allowed.has(flag)?flag:"can_view";
  const sql="SELECT m.id FROM mail_account_members m JOIN mail_accounts a ON a.id=m.account_id AND a.main_company_slug=m.main_company_slug WHERE m.account_id=? AND m.main_company_slug=? AND m.user_id=? AND m."+column+"=1 LIMIT 1";
  const r=await c.env.DB.prepare(sql).bind(accountId,tenant,text(current?.id)).first<AnyRow>();
  return Boolean(r?.id);
}

function draftAttachmentAssetId(value:any){return text(typeof value==="string"?value:value?.fileAssetId||value?.file_asset_id||value?.assetId||value?.id);}
async function validateDraftAttachments(c:any,current:AnyRow,tenant:string,accountId:string,raw:any){
  const refs=Array.isArray(raw)?raw:[];
  if(!refs.length)return[];
  if(refs.length>10)throw Object.assign(new Error("Bir mailde en fazla 10 File Hub eki kullanılabilir."),{code:"MAIL_ATTACHMENT_COUNT_LIMIT",status:413});
  if(!(await canAccessAccount(c,current,tenant,accountId,"can_attach")))throw Object.assign(new Error("Bu posta kutusuna ek dosya ekleme yetkiniz yok."),{code:"MAIL_ATTACH_FORBIDDEN",status:403});
  const ids=[...new Set(refs.map(draftAttachmentAssetId).filter(Boolean))];
  if(ids.length!==refs.length)throw Object.assign(new Error("Mail eki File Hub kimliği geçersiz veya tekrarlı."),{code:"MAIL_ATTACHMENT_REF_INVALID",status:422});
  const allowed=fileEntityTypesForUser(current),resolved:any[]=[];let total=0;
  for(const id of ids){
    const args:any[]=[id,tenant];let relationSql="";
    if(Array.isArray(allowed)){
      if(!allowed.length)throw Object.assign(new Error("Bu kullanıcı için File Hub ek erişimi bulunmuyor."),{code:"MAIL_ATTACHMENT_FORBIDDEN",status:403});
      relationSql=" AND EXISTS (SELECT 1 FROM file_hub_relations r WHERE r.file_asset_id=a.id AND r.main_company_slug=a.main_company_slug AND r.entity_type IN ("+allowed.map(()=>"?").join(",")+"))";
      args.push(...allowed);
    }
    const asset=await c.env.DB.prepare("SELECT a.id,a.file_name,a.mime_type,a.size_bytes,a.status FROM file_hub_assets a WHERE a.id=? AND a.main_company_slug=?"+relationSql+" LIMIT 1").bind(...args).first<AnyRow>();
    if(!asset?.id)throw Object.assign(new Error("File Hub eki bulunamadı veya bu modül için erişim yetkiniz yok."),{code:"MAIL_ATTACHMENT_FORBIDDEN",status:403,fileAssetId:id});
    if(upper(asset.status)!=="AVAILABLE")throw Object.assign(new Error("Seçilen File Hub eki şu anda kullanılamıyor."),{code:"MAIL_ATTACHMENT_UNAVAILABLE",status:409,fileAssetId:id});
    const size=Math.max(0,Number(asset.size_bytes||0));total+=size;
    if(size>25*1024*1024||total>25*1024*1024)throw Object.assign(new Error("Mail eklerinin toplamı 25 MB sınırını aşıyor."),{code:"MAIL_ATTACHMENTS_TOO_LARGE",status:413,totalBytes:total});
    resolved.push({fileAssetId:id,fileName:text(asset.file_name),mimeType:text(asset.mime_type),sizeBytes:size});
  }
  return resolved;
}

export function registerMailCommunicationRoutes(app:any){
  app.get("/api/mail/providers",async(c:any)=>{
    const a:any=await currentAndTenant(c);if(a.error)return a.error;
    if(!hasMailPermission(a.current))return c.json(jsonError("MAIL_FORBIDDEN","Mail Merkezi görüntüleme yetkiniz yok."),403);
    const schemaReady=await mailSchemaReady(c);
    return c.json({ok:true,data:{providers:mailProviderRegistry().map((row:any)=>({...row,...providerRuntimeReady(c,row.provider)})),schemaReady,setupRequired:!schemaReady,credentialVaultReady:Boolean(text(c.env.MAIL_CREDENTIAL_KEY || c.env.FILE_HUB_OAUTH_KEY)),rules:{providerIndependent:true,systemMailSeparate:true,aiMaySendAutomatically:false,plaintextCredentialsAllowed:false}}});
  });

  app.get("/api/mail/overview",async(c:any)=>{
    const a:any=await currentAndTenant(c);if(a.error)return a.error;const{current,tenant}=a;
    if(!hasMailPermission(current))return c.json(jsonError("MAIL_FORBIDDEN","Mail Merkezi görüntüleme yetkiniz yok."),403);
    if(!(await mailSchemaReady(c))) return c.json({ok:true,data:schemaPendingData({accountCount:0,activeAccountCount:0,pendingAccountCount:0,messageCount:0,unreadCount:0,draftCount:0,tenant})});
    await normalizeSingleDecisionApprovals(c,tenant);
    await autoApprovePrivilegedRequesterMailRequests(c,tenant);
    const elevated=ownerRole(current?.role)||companyAdminRole(current?.role),userId=text(current?.id);
    const accountWhere=elevated?"a.main_company_slug=?":"a.main_company_slug=? AND EXISTS (SELECT 1 FROM mail_account_members mm WHERE mm.main_company_slug=a.main_company_slug AND mm.account_id=a.id AND mm.user_id=? AND mm.can_view=1)";
    const args=elevated?[tenant]:[tenant,userId];
    const accounts=await c.env.DB.prepare("SELECT COUNT(*) n,SUM(CASE WHEN a.status='ACTIVE' THEN 1 ELSE 0 END) active_n,SUM(CASE WHEN a.approval_status='PENDING' THEN 1 ELSE 0 END) pending_n FROM mail_accounts a WHERE "+accountWhere).bind(...args).first<AnyRow>();
    const messages=await c.env.DB.prepare("SELECT COUNT(*) n,SUM(CASE WHEN m.direction='INCOMING' AND m.is_read=0 AND (UPPER(COALESCE(f.folder_type,''))='INBOX' OR UPPER(COALESCE(f.provider_folder_id,''))='INBOX') THEN 1 ELSE 0 END) unread_n FROM mail_messages m JOIN mail_accounts a ON a.id=m.account_id AND a.main_company_slug=m.main_company_slug LEFT JOIN mail_folders f ON f.id=m.folder_id AND f.main_company_slug=m.main_company_slug WHERE "+accountWhere).bind(...args).first<AnyRow>();
    const drafts=await c.env.DB.prepare("SELECT COUNT(*) n FROM mail_drafts d JOIN mail_accounts a ON a.id=d.account_id AND a.main_company_slug=d.main_company_slug WHERE d.status='DRAFT' AND "+accountWhere).bind(...args).first<AnyRow>();
    return c.json({ok:true,data:{accountCount:Number(accounts?.n||0),activeAccountCount:Number(accounts?.active_n||0),pendingAccountCount:Number(accounts?.pending_n||0),messageCount:Number(messages?.n||0),unreadCount:Number(messages?.unread_n||0),draftCount:Number(drafts?.n||0),tenant}});
  });

  app.get("/api/mail/accounts",async(c:any)=>{
    const a:any=await currentAndTenant(c);if(a.error)return a.error;const{current,tenant}=a;
    if(!hasMailPermission(current))return c.json(jsonError("MAIL_FORBIDDEN","Mail hesabı görüntüleme yetkiniz yok."),403);
    if(!(await mailSchemaReady(c)))return c.json({ok:true,data:[]});
    await normalizeSingleDecisionApprovals(c,tenant);
    await autoApprovePrivilegedRequesterMailRequests(c,tenant);
    const elevated=ownerRole(current?.role)||companyAdminRole(current?.role);
    const readiness=`,(SELECT MAX(s.last_success_at) FROM mail_sync_cursors s WHERE s.main_company_slug=a.main_company_slug AND s.account_id=a.id) last_sync_success_at
      ,(SELECT COUNT(*) FROM mail_sync_cursors s WHERE s.main_company_slug=a.main_company_slug AND s.account_id=a.id AND s.last_success_at IS NOT NULL) sync_success_count
      ,(SELECT COUNT(*) FROM mail_sync_cursors s WHERE s.main_company_slug=a.main_company_slug AND s.account_id=a.id AND TRIM(COALESCE(s.last_error,'')) NOT IN ('','SYNC_PENDING_PAGINATION') AND ((a.provider_type='MICROSOFT_365' AND s.cursor_type='MICROSOFT_DELTA') OR (a.provider_type='GMAIL' AND s.cursor_type='GMAIL_PAGE'))) sync_error_count
      ,(SELECT COUNT(*) FROM mail_folders f WHERE f.main_company_slug=a.main_company_slug AND f.account_id=a.id AND f.sync_enabled=1) sync_enabled_folder_count
      ,(SELECT COUNT(*) FROM mail_folders f JOIN mail_sync_cursors s ON s.main_company_slug=f.main_company_slug AND s.account_id=f.account_id AND s.folder_id=f.id AND s.cursor_type='MICROSOFT_DELTA' WHERE f.main_company_slug=a.main_company_slug AND f.account_id=a.id AND f.sync_enabled=1 AND s.last_success_at IS NOT NULL AND s.cursor_value IS NOT NULL AND TRIM(COALESCE(s.last_error,''))='') sync_completed_folder_count
      ,(SELECT COUNT(*) FROM mail_folders f JOIN mail_sync_cursors s ON s.main_company_slug=f.main_company_slug AND s.account_id=f.account_id AND s.folder_id=f.id AND s.cursor_type='GMAIL_PAGE' WHERE f.main_company_slug=a.main_company_slug AND f.account_id=a.id AND f.sync_enabled=1 AND s.last_success_at IS NOT NULL AND s.cursor_value='DONE' AND TRIM(COALESCE(s.last_error,''))='') gmail_completed_folder_count
      ,(SELECT s.cursor_value FROM mail_sync_cursors s WHERE s.main_company_slug=a.main_company_slug AND s.account_id=a.id AND s.cursor_type='GMAIL_HISTORY' LIMIT 1) gmail_history_cursor
      ,(SELECT s.cursor_value FROM mail_sync_cursors s WHERE s.main_company_slug=a.main_company_slug AND s.account_id=a.id AND s.cursor_type='GMAIL_CRON' LIMIT 1) gmail_cron_state
      ,(SELECT s.last_error FROM mail_sync_cursors s WHERE s.main_company_slug=a.main_company_slug AND s.account_id=a.id AND s.cursor_type='GMAIL_PAGE' AND TRIM(COALESCE(s.last_error,'')) NOT IN ('','SYNC_PENDING_PAGINATION') ORDER BY s.updated_at DESC LIMIT 1) gmail_page_error
      ,(SELECT s.last_sync_at FROM mail_sync_cursors s WHERE s.main_company_slug=a.main_company_slug AND s.account_id=a.id AND s.cursor_type='GMAIL_CRON' LIMIT 1) gmail_cron_last_at
      ,CASE WHEN EXISTS(SELECT 1 FROM mail_account_credentials mc WHERE mc.main_company_slug=a.main_company_slug AND mc.account_id=a.id) THEN 1 ELSE 0 END credential_present`;
    const result=elevated
      ?await c.env.DB.prepare("SELECT a.*"+readiness+" FROM mail_accounts a WHERE a.main_company_slug=? ORDER BY CASE a.status WHEN 'ACTIVE' THEN 0 WHEN 'PENDING' THEN 1 ELSE 2 END,a.email_address").bind(tenant).all<AnyRow>()
      :await c.env.DB.prepare("SELECT a.*,m.can_view,m.can_compose,m.can_send,m.can_reply,m.can_forward,m.can_attach,m.can_link_entity"+readiness+" FROM mail_account_members m JOIN mail_accounts a ON a.id=m.account_id AND a.main_company_slug=m.main_company_slug WHERE m.main_company_slug=? AND m.user_id=? AND m.can_view=1 ORDER BY CASE a.status WHEN 'ACTIVE' THEN 0 WHEN 'PENDING' THEN 1 ELSE 2 END,a.email_address").bind(tenant,text(current?.id)).all<AnyRow>();
    const rows=(result.results||[]).map((row:AnyRow)=>{
      const companyApproved=upper(row.approval_status)==="APPROVED";
      const oauthConnected=Number(row.provider_connected||0)===1&&Number(row.credential_present||0)===1;
      const microsoft=upper(row.provider_type)==="MICROSOFT_365";
      const enabled=Number(row.sync_enabled_folder_count||0);
      const completed=Number(microsoft?row.sync_completed_folder_count:row.gmail_completed_folder_count||0);
      // Gmail initial archive and ongoing History delta must BOTH have
      // a complete persisted checkpoint before the account is "ready".
      let gmailHistoryLive=false;
      if(!microsoft){
        try{
          const state=JSON.parse(text(row.gmail_history_cursor)||"{}");
          gmailHistoryLive=/^[0-9]+$/.test(text(state?.historyId))
            &&!text(state?.pageToken)
            &&(!Array.isArray(state?.pending)||state.pending.length===0)
            &&!text(state?.finalHistoryId);
        }catch{}
      }
      let cronState:any={};
      if(!microsoft){try{cronState=JSON.parse(text(row.gmail_cron_state)||"{}");}catch{}}
      const safeCode=(input:unknown)=>/^GMAIL_[A-Z0-9_]{1,65}$/.test(text(input))?text(input):"";
      const safeStage=(input:unknown)=>["GMAIL_TOKEN","GMAIL_LABELS","FOLDER_DISCOVERY","GMAIL_PAGES","CURSOR_CHECKPOINT","SYNC_SUMMARY","GMAIL_HISTORY"].includes(text(input))?text(input):"UNKNOWN";
      const syncHealthy=enabled>0&&completed===enabled&&Number(row.sync_error_count||0)===0
        &&(microsoft||gmailHistoryLive);
      return{...row,gmail_history_cursor:undefined,gmail_cron_state:undefined,gmail_page_error:undefined,
        readiness:{companyApproved,oauthConnected,syncHealthy,enabledFolders:enabled,
          completedFolders:completed,gmailHistoryLive:microsoft?null:gmailHistoryLive,
          gmailAutoLastAt:microsoft?null:text(row.gmail_cron_last_at)||null,
          gmailAutoProcessed:microsoft?null:Math.max(0,Number(cronState.processed||0)),
          gmailAutoLastFolder:microsoft?null:text(cronState.lastFolder)||null,
          gmailAutoStatus:microsoft?null:(cronState.state==="ERROR"?"ERROR":cronState.state==="OK"?"OK":"UNKNOWN"),
          gmailAutoFailureReason:microsoft?null:safeCode(cronState.reason),
          gmailAutoStage:microsoft?null:safeStage(cronState.stage),
          gmailPageFailureReason:microsoft?null:safeCode(row.gmail_page_error),
          syncErrorCount:Math.max(0,Number(row.sync_error_count||0)),
          lastSyncSuccessAt:text(row.last_sync_success_at)||null,
          complete:companyApproved&&oauthConnected&&syncHealthy}};
    });
    return c.json({ok:true,data:rows});
  });

  // Salt okunur kayıt denetimi: sadece uygulama sahibi; hiçbir kayıt değişmez.
  app.get("/api/mail/accounts/diagnostics",async(c:any)=>{
    const a:any=await currentAndTenant(c);if(a.error)return a.error;const{current,tenant}=a;
    if(!ownerRole(current?.role))return c.json(jsonError("MAIL_DIAGNOSTICS_FORBIDDEN","Bu denetim yalnız uygulama sahibi içindir."),403);
    if(!(await mailSchemaReady(c)))return c.json(jsonError("MAIL_SCHEMA_NOT_READY","Mail Core veritabanı hazır değil."),503);
    const local=await c.env.DB.prepare(
      "SELECT COUNT(*) n,SUM(CASE WHEN provider_type='GMAIL' THEN 1 ELSE 0 END) gmail_n,"+
      "SUM(CASE WHEN status='REAUTH_REQUIRED' THEN 1 ELSE 0 END) reauth_n FROM mail_accounts WHERE main_company_slug=?"
    ).bind(tenant).first<AnyRow>();
    const elsewhere=(await c.env.DB.prepare(
      "SELECT main_company_slug tenant,COUNT(*) gmail_n,SUM(CASE WHEN status='REAUTH_REQUIRED' THEN 1 ELSE 0 END) reauth_n "+
      "FROM mail_accounts WHERE provider_type='GMAIL' GROUP BY main_company_slug ORDER BY gmail_n DESC LIMIT 50"
    ).all<AnyRow>()).results||[];
    return c.json({ok:true,data:{requestedTenant:tenant,currentTenantCount:Number(local?.n||0),
      currentTenantGmailCount:Number(local?.gmail_n||0),currentTenantReconnectCount:Number(local?.reauth_n||0),
      gmailTenants:elsewhere.map((r:any)=>({tenant:text(r.tenant),count:Number(r.gmail_n||0),reconnectCount:Number(r.reauth_n||0)})),
      readOnly:true}});
  });

  app.post("/api/mail/accounts/request",async(c:any)=>{
    const body=await bodyOf(c),a:any=await currentAndTenant(c,body);if(a.error)return a.error;const{current,tenant}=a;
    if(!hasMailPermission(current,"canCreate"))return c.json(jsonError("MAIL_CREATE_FORBIDDEN","Mail hesabı ekleme talebi oluşturma yetkiniz yok."),403);
    if(!(await mailSchemaReady(c)))return c.json(jsonError("MAIL_SCHEMA_NOT_READY","Mail Core veritabanı kurulumu henüz tamamlanmadı. 0050 migration uygulanmadan mail bağlantısı açılamaz."),503);
    const provider=normalizeMailProvider(body.providerType||body.provider),type=accountType(body.accountType),email=text(body.emailAddress||body.email).toLowerCase();
    if(!provider)return c.json(jsonError("PROVIDER_INVALID","Desteklenen bir mail sağlayıcısı seçin."),422);
    const runtime=providerRuntimeReady(c,provider);
    if(!runtime.adapterReady||!runtime.configured)return c.json(jsonError("MAIL_PROVIDER_NOT_READY",runtime.reason||"Bu mail sağlayıcısı henüz bağlantıya hazır değil.",{provider,configured:runtime.configured,adapterReady:runtime.adapterReady}),503);
    if(!type)return c.json(jsonError("ACCOUNT_TYPE_INVALID","Mail hesap türü geçersiz."),422);
    if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))return c.json(jsonError("EMAIL_INVALID","Geçerli bir iş e-posta adresi girin."),422);
    const existing=await c.env.DB.prepare("SELECT id,status,approval_status FROM mail_accounts WHERE main_company_slug=? AND provider_type=? AND LOWER(email_address)=LOWER(?) LIMIT 1").bind(tenant,provider,email).first<AnyRow>();
    if(existing?.id)return c.json(jsonError("MAIL_ACCOUNT_EXISTS","Bu mail hesabı için mevcut bir kayıt veya talep bulunuyor.",existing),409);

    const ts=nowIso(),accountId=crypto.randomUUID(),requestId=crypto.randomUUID(),policy="COMPANY_OR_APP_OWNER",privileged=privilegedInternalApproval(current),companyOwner=companyAdminRole(current?.role),appOwner=ownerRole(current?.role),requestStatus=privileged?"APPROVED":"PENDING",accountStatus=privileged?"DISCONNECTED":"PENDING";
    const statements=[
      c.env.DB.prepare("INSERT INTO mail_accounts (id,main_company_slug,provider_type,account_type,email_address,display_name,department_code,provider_account_id,status,approval_status,provider_connected,is_default_send,is_default_receive,created_by,approved_by_company,approved_by_owner,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(accountId,tenant,provider,type,email,text(body.displayName)||email,text(body.departmentCode)||null,null,accountStatus,requestStatus,0,0,0,text(current?.id),privileged&&companyOwner?text(current?.id):null,privileged&&appOwner?text(current?.id):null,ts,ts),
      c.env.DB.prepare("INSERT INTO mail_account_members (id,main_company_slug,account_id,user_id,can_view,can_compose,can_send,can_reply,can_forward,can_attach,can_link_entity,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(crypto.randomUUID(),tenant,accountId,text(current?.id),1,1,type==="PERSONAL"?1:0,type==="PERSONAL"?1:0,type==="PERSONAL"?1:0,1,1,ts,ts), // MAIL_REQUESTER_INITIAL_MEMBER
      c.env.DB.prepare("INSERT INTO mail_approval_requests (id,main_company_slug,request_type,target_type,target_id,status,approval_policy,requested_by,request_payload,decided_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(requestId,tenant,"MAIL_ACCOUNT_CONNECT","MAIL_ACCOUNT",accountId,requestStatus,policy,text(current?.id),JSON.stringify({provider,accountType:type,emailAddress:email,departmentCode:text(body.departmentCode),privilegedOwnerBypass:privileged}),privileged?ts:null,ts,ts),
      c.env.DB.prepare("INSERT INTO mail_approval_steps (id,main_company_slug,request_id,step_type,step_order,required,status,decided_by,decided_at,note,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(crypto.randomUUID(),tenant,requestId,"COMPANY_OWNER",1,1,requestStatus,privileged?text(current?.id):null,privileged?ts:null,privileged?"PRIVILEGED_OWNER_AUTO_APPROVAL":null,ts,ts)
    ];
    await c.env.DB.batch(statements);
    await audit(c,tenant,current,privileged?"MAIL_ACCOUNT_REQUESTED_AUTO_APPROVED":"MAIL_ACCOUNT_REQUESTED",{requestId,provider,type,email,policy,privilegedOwnerBypass:privileged,decisionAuthority:privileged?(appOwner?"SUPER_ADMIN":"COMPANY_ADMIN"):null},accountId);
    return c.json({ok:true,data:{accountId,requestId,status:requestStatus,approvalPolicy:policy,approvalBypass:privileged,provider,accountType:type,emailAddress:email}},201);
  });


  // Firma bazlı posta kutusu düzenleme; provider kimliği ve yetki kapsamı değişmez.
  app.put("/api/mail/accounts/:id/profile",async(c:any)=>{
    const body=await bodyOf(c),a:any=await currentAndTenant(c,body);if(a.error)return a.error;const{current,tenant}=a;
    if(!(ownerRole(current?.role)||companyAdminRole(current?.role)))return c.json(jsonError("MAIL_ACCOUNT_ADMIN_FORBIDDEN","Posta kutusu bilgilerini yalnız firma sahibi veya Süper Yönetici düzenleyebilir."),403);
    const id=text(c.req.param("id"));
    const account=await c.env.DB.prepare("SELECT id,display_name,department_code FROM mail_accounts WHERE id=? AND main_company_slug=? LIMIT 1").bind(id,tenant).first<AnyRow>();
    if(!account)return c.json(jsonError("MAIL_ACCOUNT_NOT_FOUND","Bu firmada posta kutusu bulunamadı."),404);
    if(!Object.prototype.hasOwnProperty.call(body,"displayName")&&!Object.prototype.hasOwnProperty.call(body,"departmentCode"))return c.json(jsonError("MAIL_PROFILE_EMPTY","Düzenlenecek bir alan girin."),422);
    const name=Object.prototype.hasOwnProperty.call(body,"displayName")?text(body.displayName):text(account.display_name);
    const dept=Object.prototype.hasOwnProperty.call(body,"departmentCode")?upper(body.departmentCode):text(account.department_code);
    if(!name||name.length>120)return c.json(jsonError("MAIL_DISPLAY_NAME_INVALID","Hesap adı 1–120 karakter olmalıdır."),422);
    if(dept.length>40||dept&&!/^[A-Z0-9_-]+$/.test(dept))return c.json(jsonError("MAIL_DEPARTMENT_INVALID","Bölüm kodu 40 karakteri aşamaz; yalnız harf, rakam, - ve _ kullanılabilir."),422);
    const ts=nowIso();
    await c.env.DB.prepare("UPDATE mail_accounts SET display_name=?,department_code=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(name,dept||null,ts,id,tenant).run();
    await audit(c,tenant,current,"MAIL_ACCOUNT_PROFILE_UPDATED",{displayName:name,departmentCode:dept},id);
    return c.json({ok:true,data:{id,displayName:name,departmentCode:dept,updatedAt:ts}});
  });

  // Varsayılan hesap yalnız seçili tenant içinde güncellenir; OAuth ve onay zorunludur.
  app.put("/api/mail/accounts/:id/defaults",async(c:any)=>{
    const body=await bodyOf(c),a:any=await currentAndTenant(c,body);if(a.error)return a.error;const{current,tenant}=a;
    if(!(ownerRole(current?.role)||companyAdminRole(current?.role)))return c.json(jsonError("MAIL_DEFAULT_ADMIN_FORBIDDEN","Varsayılan hesapları yalnız firma sahibi veya Süper Yönetici değiştirebilir."),403);
    const id=text(c.req.param("id"));
    const account=await c.env.DB.prepare("SELECT id,provider_type,status,approval_status,provider_connected FROM mail_accounts WHERE id=? AND main_company_slug=? LIMIT 1").bind(id,tenant).first<AnyRow>();
    if(!account)return c.json(jsonError("MAIL_ACCOUNT_NOT_FOUND","Bu firmada posta kutusu bulunamadı."),404);
    const hasSend=Object.prototype.hasOwnProperty.call(body,"isDefaultSend"),hasReceive=Object.prototype.hasOwnProperty.call(body,"isDefaultReceive");
    if(!hasSend&&!hasReceive)return c.json(jsonError("MAIL_DEFAULT_EMPTY","Gönderim veya alım tercihi girin."),422);
    if((hasSend&&typeof body.isDefaultSend!=="boolean")||(hasReceive&&typeof body.isDefaultReceive!=="boolean"))return c.json(jsonError("MAIL_DEFAULT_INVALID","Varsayılan seçimleri true/false olmalıdır."),422);
    if(body.isDefaultSend===true||body.isDefaultReceive===true){
      const runtime=providerRuntimeReady(c,account.provider_type);
      if(upper(account.status)!=="ACTIVE"||upper(account.approval_status)!=="APPROVED"||Number(account.provider_connected)!==1||!runtime.adapterReady||!runtime.configured)
        return c.json(jsonError("MAIL_DEFAULT_NOT_READY","Varsayılan yapılacak posta kutusu onaylı, aktif ve desteklenen bir OAuth bağlantısı olmalıdır."),409);
    }
    const ts=nowIso(),operations:any[]=[];
    if(hasSend){
      if(body.isDefaultSend)operations.push(c.env.DB.prepare("UPDATE mail_accounts SET is_default_send=0,updated_at=? WHERE main_company_slug=? AND is_default_send=1").bind(ts,tenant));
      operations.push(c.env.DB.prepare("UPDATE mail_accounts SET is_default_send=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(body.isDefaultSend?1:0,ts,id,tenant));
    }
    if(hasReceive){
      if(body.isDefaultReceive)operations.push(c.env.DB.prepare("UPDATE mail_accounts SET is_default_receive=0,updated_at=? WHERE main_company_slug=? AND is_default_receive=1").bind(ts,tenant));
      operations.push(c.env.DB.prepare("UPDATE mail_accounts SET is_default_receive=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(body.isDefaultReceive?1:0,ts,id,tenant));
    }
    await c.env.DB.batch(operations);
    await audit(c,tenant,current,"MAIL_ACCOUNT_DEFAULTS_UPDATED",{isDefaultSend:hasSend?body.isDefaultSend:null,isDefaultReceive:hasReceive?body.isDefaultReceive:null},id);
    return c.json({ok:true,data:{id,isDefaultSend:hasSend?body.isDefaultSend:null,isDefaultReceive:hasReceive?body.isDefaultReceive:null,updatedAt:ts}});
  });

  app.get("/api/mail/accounts/:id/members",async(c:any)=>{
    const a:any=await currentAndTenant(c);if(a.error)return a.error;const{current,tenant}=a,accountId=text(c.req.param("id"));
    if(!(ownerRole(current?.role)||companyAdminRole(current?.role)))return c.json(jsonError("MAIL_MEMBER_ADMIN_FORBIDDEN","Posta kutusu kullanıcı yetkilerini yalnız firma sahibi veya uygulama sahibi yönetebilir."),403);
    if(!(await canAccessAccount(c,current,tenant,accountId)))return c.json(jsonError("MAIL_ACCOUNT_FORBIDDEN","Bu posta kutusu bu firmaya ait değil."),403);
    const r=await c.env.DB.prepare("SELECT m.*,u.username,u.full_name,s.email FROM mail_account_members m LEFT JOIN auth_users u ON u.id=m.user_id LEFT JOIN auth_user_security s ON s.user_id=m.user_id WHERE m.main_company_slug=? AND m.account_id=? ORDER BY COALESCE(u.full_name,u.username,m.user_id)").bind(tenant,accountId).all<AnyRow>();
    return c.json({ok:true,data:r.results||[]});
  });

  app.put("/api/mail/accounts/:id/members",async(c:any)=>{
    const body=await bodyOf(c),a:any=await currentAndTenant(c,body);if(a.error)return a.error;const{current,tenant}=a,accountId=text(c.req.param("id")),userId=text(body.userId);
    if(!(ownerRole(current?.role)||companyAdminRole(current?.role)))return c.json(jsonError("MAIL_MEMBER_ADMIN_FORBIDDEN","Posta kutusu kullanıcı yetkilerini yalnız firma sahibi veya uygulama sahibi yönetebilir."),403);
    if(!userId)return c.json(jsonError("USER_REQUIRED","Kullanıcı seçilmelidir."),422);
    if(!(await canAccessAccount(c,current,tenant,accountId)))return c.json(jsonError("MAIL_ACCOUNT_FORBIDDEN","Bu posta kutusu bu firmaya ait değil."),403);
    const target=await c.env.DB.prepare("SELECT u.id,s.main_company_slug FROM auth_users u LEFT JOIN auth_user_security s ON s.user_id=u.id WHERE u.id=? LIMIT 1").bind(userId).first<AnyRow>();
    if(!target?.id||text(target.main_company_slug)!==tenant)return c.json(jsonError("USER_TENANT_FORBIDDEN","Kullanıcı bu firmaya ait değil."),403);
    const ts=nowIso(),bool=(v:any)=>v===true||v===1||v==="1";
    await c.env.DB.prepare("INSERT INTO mail_account_members (id,main_company_slug,account_id,user_id,can_view,can_compose,can_send,can_reply,can_forward,can_attach,can_link_entity,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(main_company_slug,account_id,user_id) DO UPDATE SET can_view=excluded.can_view,can_compose=excluded.can_compose,can_send=excluded.can_send,can_reply=excluded.can_reply,can_forward=excluded.can_forward,can_attach=excluded.can_attach,can_link_entity=excluded.can_link_entity,updated_at=excluded.updated_at")
      .bind(crypto.randomUUID(),tenant,accountId,userId,bool(body.canView)?1:0,bool(body.canCompose)?1:0,bool(body.canSend)?1:0,bool(body.canReply)?1:0,bool(body.canForward)?1:0,bool(body.canAttach)?1:0,bool(body.canLinkEntity)?1:0,ts,ts).run();
    await audit(c,tenant,current,"MAIL_ACCOUNT_MEMBER_UPDATED",{userId,permissions:{canView:bool(body.canView),canCompose:bool(body.canCompose),canSend:bool(body.canSend),canReply:bool(body.canReply),canForward:bool(body.canForward),canAttach:bool(body.canAttach),canLinkEntity:bool(body.canLinkEntity)}},accountId);
    return c.json({ok:true,data:{accountId,userId,updatedAt:ts}});
  });

  app.get("/api/mail/approvals",async(c:any)=>{
    const a:any=await currentAndTenant(c);if(a.error)return a.error;const{current,tenant}=a;
    if(!(ownerRole(current?.role)||companyAdminRole(current?.role)||hasMailPermission(current,"canApprove")))return c.json(jsonError("MAIL_APPROVAL_FORBIDDEN","Mail bağlantı onaylarını görme yetkiniz yok."),403);
    if(!(await mailSchemaReady(c)))return c.json({ok:true,data:[]});
    await normalizeSingleDecisionApprovals(c,tenant);
    await autoApprovePrivilegedRequesterMailRequests(c,tenant);
    const r=await c.env.DB.prepare(`SELECT r.*,a.email_address,a.display_name,a.provider_type,a.account_type,a.department_code,
      (SELECT COUNT(*) FROM mail_approval_steps s WHERE s.request_id=r.id AND s.required=1 AND s.status='PENDING') pending_steps,
      (SELECT s.decided_by FROM mail_approval_steps s WHERE s.request_id=r.id AND s.status IN ('APPROVED','REJECTED') ORDER BY s.decided_at DESC LIMIT 1) decision_actor_id,
      (SELECT COALESCE(u.full_name,u.username,s.decided_by) FROM mail_approval_steps s LEFT JOIN auth_users u ON u.id=s.decided_by WHERE s.request_id=r.id AND s.status IN ('APPROVED','REJECTED') ORDER BY s.decided_at DESC LIMIT 1) decision_actor_name,
      (SELECT s.decided_at FROM mail_approval_steps s WHERE s.request_id=r.id AND s.status IN ('APPROVED','REJECTED') ORDER BY s.decided_at DESC LIMIT 1) decision_at,
      COALESCE((SELECT COALESCE(u.full_name,u.username) FROM auth_users u WHERE u.id=r.requested_by LIMIT 1),r.requested_by) requested_by_name
      FROM mail_approval_requests r
      JOIN mail_accounts a ON a.id=r.target_id AND a.main_company_slug=r.main_company_slug
      WHERE r.main_company_slug=?
      ORDER BY CASE r.status WHEN 'PENDING' THEN 0 ELSE 1 END,r.created_at DESC LIMIT 200`).bind(tenant).all<AnyRow>();
    return c.json({ok:true,data:r.results||[]});
  });

  app.post("/api/mail/approvals/:id/decision",async(c:any)=>{
    const body=await bodyOf(c),a:any=await currentAndTenant(c,body);if(a.error)return a.error;const{current,tenant}=a;
    const requestId=text(c.req.param("id")),decision=upper(body.decision);
    if(!["APPROVE","REJECT"].includes(decision))return c.json(jsonError("DECISION_INVALID","Karar APPROVE veya REJECT olmalıdır."),422);
    await normalizeSingleDecisionApprovals(c,tenant);
    const request=await c.env.DB.prepare("SELECT * FROM mail_approval_requests WHERE id=? AND main_company_slug=? LIMIT 1").bind(requestId,tenant).first<AnyRow>();
    if(!request)return c.json(jsonError("NOT_FOUND","Mail onay talebi bulunamadı."),404);
    if(upper(request.status)!=="PENDING")return c.json(jsonError("REQUEST_ALREADY_DECIDED","Bu mail onay talebi daha önce sonuçlandırılmış."),409);
    const companyOwner=companyAdminRole(current?.role),appOwner=ownerRole(current?.role);
    if(!(companyOwner||appOwner))return c.json(jsonError("MAIL_APPROVAL_OWNER_REQUIRED","Mail hesabı bağlantısını yalnız firma sahibi / işveren veya Süper Yönetici onaylayabilir."),403);
    const stepType=appOwner?"SUPER_ADMIN":"COMPANY_OWNER";
    const step=await c.env.DB.prepare("SELECT * FROM mail_approval_steps WHERE request_id=? AND main_company_slug=? AND step_type='COMPANY_OWNER' AND required=1 LIMIT 1").bind(requestId,tenant).first<AnyRow>();
    if(!step)return c.json(jsonError("APPROVAL_STEP_NOT_FOUND","Firma sahibi için bekleyen onay adımı yok."),409);
    if(upper(step.status)!=="PENDING")return c.json(jsonError("APPROVAL_STEP_ALREADY_DECIDED","Bu onay adımı daha önce sonuçlandırılmış."),409);
    const ts=nowIso(),next=decision==="APPROVE"?"APPROVED":"REJECTED";
    await c.env.DB.prepare("UPDATE mail_approval_steps SET status=?,decided_by=?,decided_at=?,note=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(next,text(current?.id),ts,text(body.note)||null,ts,step.id,tenant).run();

    if(decision==="REJECT"){
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE mail_approval_requests SET status='REJECTED',decided_at=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(ts,ts,requestId,tenant),
        c.env.DB.prepare("UPDATE mail_accounts SET approval_status='REJECTED',status='DISCONNECTED',updated_at=? WHERE id=? AND main_company_slug=?").bind(ts,request.target_id,tenant)
      ]);
      await audit(c,tenant,current,"MAIL_ACCOUNT_APPROVAL_REJECTED",{requestId,stepType,decisionAuthority:appOwner?"SUPER_ADMIN":"COMPANY_ADMIN",note:text(body.note)},text(request.target_id));
      return c.json({ok:true,data:{requestId,status:"REJECTED"}});
    }

    const pending=await c.env.DB.prepare("SELECT COUNT(*) n FROM mail_approval_steps WHERE request_id=? AND main_company_slug=? AND required=1 AND status<>'APPROVED'").bind(requestId,tenant).first<AnyRow>();
    if(Number(pending?.n||0)===0){
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE mail_approval_requests SET status='APPROVED',decided_at=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(ts,ts,requestId,tenant),
        c.env.DB.prepare("UPDATE mail_accounts SET approval_status='APPROVED',approved_by_company=CASE WHEN ?=1 THEN COALESCE(approved_by_company,?) ELSE approved_by_company END,approved_by_owner=CASE WHEN ?=1 THEN COALESCE(approved_by_owner,?) ELSE approved_by_owner END,status=CASE WHEN provider_connected=1 THEN 'ACTIVE' ELSE 'DISCONNECTED' END,updated_at=? WHERE id=? AND main_company_slug=?").bind(companyOwner?1:0,text(current?.id),appOwner?1:0,text(current?.id),ts,request.target_id,tenant)
      ]);
      await audit(c,tenant,current,"MAIL_ACCOUNT_APPROVED",{requestId,stepType,decisionAuthority:appOwner?"SUPER_ADMIN":"COMPANY_ADMIN"},text(request.target_id));
      return c.json({ok:true,data:{requestId,status:"APPROVED",connectionStatus:"DISCONNECTED"}});
    }
    await audit(c,tenant,current,"MAIL_ACCOUNT_APPROVAL_STEP_APPROVED",{requestId,stepType,decisionAuthority:appOwner?"SUPER_ADMIN":"COMPANY_ADMIN"},text(request.target_id));
    return c.json({ok:true,data:{requestId,status:"PENDING",approvedStep:stepType}});
  });

  app.get("/api/mail/files",async(c:any)=>{
    const a:any=await currentAndTenant(c);if(a.error)return a.error;const{current,tenant}=a;
    if(!hasMailPermission(current))return c.json(jsonError("MAIL_FORBIDDEN","Mail & Dosyalar görüntüleme yetkiniz yok."),403);
    for(const table of ["file_hub_assets","file_hub_locations","file_hub_connections","file_hub_relations"]){
      if(!(await tableExists(c,table)))return c.json({ok:true,data:[]});
    }
    const q=text(c.req.query("q")),take=Math.min(200,Math.max(1,Number(c.req.query("take")||150)));
    const allowed=fileEntityTypesForUser(current);
    if(Array.isArray(allowed)&&allowed.length===0)return c.json({ok:true,data:[]});
    const where=["a.main_company_slug=?"];const args:any[]=[tenant];
    let join="LEFT JOIN file_hub_relations r ON r.file_asset_id=a.id AND r.main_company_slug=a.main_company_slug";
    if(Array.isArray(allowed)){
      join="JOIN file_hub_relations r ON r.file_asset_id=a.id AND r.main_company_slug=a.main_company_slug";
      where.push("r.entity_type IN ("+allowed.map(()=>"?").join(",")+")");
      args.push(...allowed);
    }
    if(upper(c.req.query("scope"))==="RELATED") where.push("EXISTS (SELECT 1 FROM file_hub_relations related WHERE related.main_company_slug=a.main_company_slug AND related.file_asset_id=a.id)");
    const storageProvider=upper(c.req.query("provider"));
    if(storageProvider){
      if(!["GOOGLE_DRIVE","ONEDRIVE","SHAREPOINT"].includes(storageProvider))return c.json(jsonError("FILE_PROVIDER_INVALID","Depolama sağlayıcısı geçersiz."),400);
      where.push("UPPER(c.provider_type)=?");args.push(storageProvider);
    }
    if(q){
      const like="%"+q+"%";
      where.push("(a.file_name LIKE ? OR a.logical_key LIKE ? OR l.relative_path LIKE ? OR r.entity_id LIKE ?)");
      args.push(like,like,like,like);
    }
    args.push(take);
    const sql="SELECT DISTINCT a.id,a.file_name,a.extension,a.mime_type,a.size_bytes,a.status,a.logical_key,a.updated_at,l.relative_path,l.storage_connection_id,c.provider_type,c.name connection_name,(SELECT COUNT(*) FROM file_hub_relations related WHERE related.main_company_slug=a.main_company_slug AND related.file_asset_id=a.id) relation_count FROM file_hub_assets a LEFT JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.location_role='PRIMARY' LEFT JOIN file_hub_connections c ON c.id=l.storage_connection_id AND c.main_company_slug=a.main_company_slug "+join+" WHERE "+where.join(" AND ")+" ORDER BY a.updated_at DESC LIMIT ?";
    const r=await c.env.DB.prepare(sql).bind(...args).all<AnyRow>();
    return c.json({ok:true,data:r.results||[]});
  });

  // Same tenant and module permissions as /api/mail/files, with an independent
  // item-level permission check. Never expose the unscoped storage download route.
  app.get("/api/mail/files/:id/content",async(c:any)=>{
    const a:any=await currentAndTenant(c);if(a.error)return a.error;const{current,tenant}=a;
    if(!hasMailPermission(current))return c.json(jsonError("MAIL_FORBIDDEN","Dosyayı görüntüleme yetkiniz yok."),403);
    const id=text(c.req.param("id")),allowed=fileEntityTypesForUser(current);
    if(Array.isArray(allowed)&&!allowed.length)return c.json(jsonError("FILE_FORBIDDEN","Dosya erişim izni bulunmuyor."),403);
    const where=["a.id=?","a.main_company_slug=?"];const args:any[]=[id,tenant];
    if(Array.isArray(allowed)){
      where.push("EXISTS (SELECT 1 FROM file_hub_relations r WHERE r.file_asset_id=a.id AND r.main_company_slug=a.main_company_slug AND r.entity_type IN ("+allowed.map(()=>"?").join(",")+"))");
      args.push(...allowed);
    }
    const asset=await c.env.DB.prepare("SELECT a.id,a.status,a.file_name FROM file_hub_assets a WHERE "+where.join(" AND ")+" LIMIT 1").bind(...args).first<AnyRow>();
    if(!asset?.id)return c.json(jsonError("FILE_FORBIDDEN","Dosya bulunamadı veya yetki yok."),403);
    if(upper(asset.status)!=="AVAILABLE")return c.json(jsonError("FILE_UNAVAILABLE","Dosya kaynakta kullanılabilir değil."),409);
    try{
      const file=await readFileHubAssetForMail(c,tenant,id,25*1024*1024);
      const headers=new Headers();
      headers.set("Content-Type",text(file.mimeType)||"application/octet-stream");
      headers.set("Content-Disposition","inline; filename*=UTF-8''"+encodeURIComponent(text(file.fileName)||"dosya"));
      headers.set("Cache-Control","private, no-store");
      headers.set("X-Content-Type-Options","nosniff");
      return new Response(file.bytes,{status:200,headers});
    }catch(error:any){
      return c.json(jsonError(text(error?.code)||"FILE_READ_FAILED",text(error?.message)||"File Hub dosyası alınamadı."),Number(error?.status)||502);
    }
  });

  app.get("/api/mail/folders",async(c:any)=>{
    const a:any=await currentAndTenant(c);if(a.error)return a.error;const{current,tenant}=a;
    if(!hasMailPermission(current))return c.json(jsonError("MAIL_FORBIDDEN","Mail klasörlerini görüntüleme yetkiniz yok."),403);
    const accountId=text(c.req.query("accountId"));if(!accountId)return c.json(jsonError("ACCOUNT_REQUIRED","Mail hesabı seçilmelidir."),422);
    if(!(await canAccessAccount(c,current,tenant,accountId,"can_view")))return c.json(jsonError("MAIL_ACCOUNT_FORBIDDEN","Bu posta kutusunu görüntüleme yetkiniz yok."),403);
    const r=await c.env.DB.prepare(`SELECT f.*,
      (SELECT COUNT(*) FROM mail_messages m WHERE m.main_company_slug=f.main_company_slug AND m.account_id=f.account_id AND m.folder_id=f.id) message_count,
      CASE WHEN UPPER(COALESCE(f.folder_type,'')) IN ('TRASH','JUNK') THEN 0 ELSE
        (SELECT COUNT(*) FROM mail_messages m WHERE m.main_company_slug=f.main_company_slug AND m.account_id=f.account_id AND m.folder_id=f.id AND m.direction='INCOMING' AND m.is_read=0)
      END unread_count
      FROM mail_folders f
      WHERE f.main_company_slug=? AND f.account_id=?
      ORDER BY CASE UPPER(COALESCE(f.folder_type,'')) WHEN 'INBOX' THEN 0 WHEN 'DRAFTS' THEN 1 WHEN 'SENT' THEN 2 WHEN 'ARCHIVE' THEN 3 WHEN 'JUNK' THEN 4 WHEN 'TRASH' THEN 5 ELSE 10 END,
      LOWER(f.name)`).bind(tenant,accountId).all<AnyRow>();
    return c.json({ok:true,data:r.results||[]});
  });

  app.get("/api/mail/messages",async(c:any)=>{
    const a:any=await currentAndTenant(c);if(a.error)return a.error;const{current,tenant}=a;
    if(!hasMailPermission(current))return c.json(jsonError("MAIL_FORBIDDEN","Mail görüntüleme yetkiniz yok."),403);
    const accountId=text(c.req.query("accountId"));if(!accountId)return c.json(jsonError("ACCOUNT_REQUIRED","Mail hesabı seçilmelidir."),422);
    if(!(await canAccessAccount(c,current,tenant,accountId,"can_view")))return c.json(jsonError("MAIL_ACCOUNT_FORBIDDEN","Bu posta kutusunu görüntüleme yetkiniz yok."),403);
    const take=Math.min(200,Math.max(1,Number(c.req.query("take")||100))),folderId=text(c.req.query("folderId")),direction=upper(c.req.query("direction")),awaitingReply=["1","TRUE","YES"].includes(upper(c.req.query("awaitingReply"))),pinnedOnly=["1","TRUE","YES"].includes(upper(c.req.query("pinned"))),where=["m.main_company_slug=?","m.account_id=?"],args:any[]=[text(current?.id),tenant,accountId];
    if(folderId){where.push("m.folder_id=?");args.push(folderId)}
    if(pinnedOnly)where.push("COALESCE(us.is_pinned,0)=1");
    if(awaitingReply){
      where.push("m.direction='OUTGOING'");
      where.push("m.thread_id IS NOT NULL");
      where.push("NOT EXISTS (SELECT 1 FROM mail_messages newer WHERE newer.main_company_slug=m.main_company_slug AND newer.account_id=m.account_id AND newer.thread_id=m.thread_id AND (COALESCE(newer.received_at,newer.sent_at,newer.created_at)>COALESCE(m.received_at,m.sent_at,m.created_at) OR (COALESCE(newer.received_at,newer.sent_at,newer.created_at)=COALESCE(m.received_at,m.sent_at,m.created_at) AND newer.id<>m.id)))");
    }else if(["INCOMING","OUTGOING"].includes(direction)){where.push("m.direction=?");args.push(direction)}
    args.push(take);
    const r=await c.env.DB.prepare("SELECT m.*,COALESCE(us.is_pinned,0) is_pinned,us.pinned_at FROM mail_messages m LEFT JOIN mail_message_user_state us ON us.main_company_slug=m.main_company_slug AND us.message_id=m.id AND us.user_id=? WHERE "+where.join(" AND ")+" ORDER BY COALESCE(us.is_pinned,0) DESC,COALESCE(us.pinned_at,'') DESC,COALESCE(m.received_at,m.sent_at,m.created_at) DESC LIMIT ?").bind(...args).all<AnyRow>();
    return c.json({ok:true,data:r.results||[]});
  });

  async function pricingCacheAccess(c:any,write:boolean){
    const b=write?await bodyOf(c):{},a=await currentAndTenant(c,b);if(a.error)return {failure:a.error};
    const {current,tenant}=a,accountId=text(c.req.param("accountId"));
    const candidates=[text(c.req.query("mainCompanySlug")),text(c.req.header("X-KYERP-Tenant-Slug")),text(b.mainCompanySlug)].filter(Boolean);
    c.header("Cache-Control","private, no-store");
    if(!candidates.length||candidates.some(x=>x!==tenant)||["DENETIM","PERSONNEL"].includes(upper(current.role))||!hasMailPermission(current)||!accountingAccess(current,c.req.method,c.req.path)||!accountingTenantReadAllowed(current,tenant)||!await canAccessAccount(c,current,tenant,accountId,"can_view"))return {failure:c.json(jsonError("PRICING_CACHE_FORBIDDEN","Mail ve muhasebe yetkisi gerekli."),403)};
    const owner=(ownerRole(current.role)||companyAdminRole(current.role))&&ownTenant(current)===tenant;
    if(write&&!owner)return {failure:c.json(jsonError("PRICING_CACHE_OWNER_REQUIRED","Firma sahibi onayı gerekli."),403)};
    const account=await c.env.DB.prepare("SELECT id FROM mail_accounts WHERE main_company_slug=? AND id=? AND provider_type='MICROSOFT_365' AND account_type='PERSONAL' AND status='ACTIVE' AND approval_status='APPROVED' AND provider_connected=1").bind(tenant,accountId).first();
    if(!account)return {failure:c.json(jsonError("PRICING_CACHE_ACCOUNT_INVALID","Onaylı kişisel Outlook hesabı gerekli."),409)};
    if(!await tableExists(c,"pricing_mail_cache_reviews"))return {failure:c.json(jsonError("PRICING_CACHE_SCHEMA_NOT_READY","Fiyat inceleme şeması hazır değil."),503)};
    return {b,current,tenant,accountId,owner};
  }
  app.get("/api/mail/accounts/:accountId/pricing-cache-review",async(c:any)=>{
    const a=await pricingCacheAccess(c,false);if(a.failure)return a.failure;
    const enabled=Boolean(await c.env.DB.prepare("SELECT id FROM mail_account_scopes WHERE main_company_slug=? AND account_id=? AND scope_code=?").bind(a.tenant,a.accountId,PRICING_CACHE_SCOPE).first());
    const folders=await c.env.DB.prepare("SELECT f.id,f.name,f.folder_type,f.sync_enabled,s.last_sync_at,s.last_error FROM mail_folders f LEFT JOIN mail_sync_cursors s ON s.main_company_slug=f.main_company_slug AND s.account_id=f.account_id AND s.folder_id=f.id AND s.cursor_type=? WHERE f.main_company_slug=? AND f.account_id=? LIMIT 1001").bind(PRICING_CACHE_CURSOR,a.tenant,a.accountId).all();
    if(folders.results.length>1000)return c.json(jsonError("PRICING_CACHE_SCOPE_REVIEW","Klasör kapsamı sınırı aşıldı."),409);
    const allowed=folders.results.filter(f=>pricingMailFolderAllowed(f.folder_type,f.name));
    if(["INBOX","SENT","CUSTOM"].some(t=>allowed.filter(f=>upper(f.folder_type)===t).length>1))return c.json(jsonError("PRICING_CACHE_SCOPE_REVIEW","Aynı fiyat klasörü birden fazla bulundu."),409);
    const ids=allowed.filter(f=>Number(f.sync_enabled)===1).map(f=>f.id);
    const rows=enabled&&ids.length?await c.env.DB.prepare("SELECT q.message_id id,q.review_kind,q.row_count,q.reviewed_at,m.subject,m.direction,m.sender_email,m.has_attachments FROM pricing_mail_cache_reviews q JOIN mail_messages m ON m.main_company_slug=q.main_company_slug AND m.account_id=q.account_id AND m.id=q.message_id AND m.folder_id=q.folder_id AND m.updated_at=q.source_updated_at WHERE q.main_company_slug=? AND q.account_id=? AND q.folder_id IN ("+ids.map(()=>"?").join(",")+") AND q.review_kind<>'NO_SIGNAL_REVIEW' ORDER BY q.reviewed_at DESC,q.message_id DESC LIMIT 101").bind(a.tenant,a.accountId,...ids).all():{results:[]};
    return c.json({ok:true,data:{accountId:a.accountId,enabled,canManage:a.owner,source:"LOCAL_CACHE",complete:false,folders:allowed.map(f=>({id:f.id,name:f.name,enabled:Number(f.sync_enabled)===1,lastScanAt:f.last_sync_at||null,error:f.last_error||null})),rows:rows.results.slice(0,100),truncated:rows.results.length>100}});
  });
  app.post("/api/mail/accounts/:accountId/pricing-cache-review/approve",async(c:any)=>{
    const a=await pricingCacheAccess(c,true);if(a.failure)return a.failure;
    if(Object.keys(a.b).some(k=>!["mainCompanySlug","enabled"].includes(k))||typeof a.b.enabled!=="boolean")return c.json(jsonError("PRICING_CACHE_INPUT_INVALID","Etkinlik durumu gerekli."),422);
    const ts=nowIso();
    if(a.b.enabled)await c.env.DB.prepare("INSERT INTO mail_account_scopes(id,main_company_slug,account_id,scope_code,created_at) VALUES(?,?,?,?,?) ON CONFLICT(main_company_slug,account_id,scope_code) DO NOTHING").bind(crypto.randomUUID(),a.tenant,a.accountId,PRICING_CACHE_SCOPE,ts).run();
    else await c.env.DB.prepare("DELETE FROM mail_account_scopes WHERE main_company_slug=? AND account_id=? AND scope_code=?").bind(a.tenant,a.accountId,PRICING_CACHE_SCOPE).run();
    await audit(c,a.tenant,a.current,"PRICING_CACHE_REVIEW_SCOPE",{enabled:a.b.enabled},a.accountId);
    const enabled=Boolean(await c.env.DB.prepare("SELECT id FROM mail_account_scopes WHERE main_company_slug=? AND account_id=? AND scope_code=?").bind(a.tenant,a.accountId,PRICING_CACHE_SCOPE).first());
    if(enabled!==a.b.enabled)return c.json(jsonError("PRICING_CACHE_SCOPE_CONFLICT","Ayar değişmiş; yenileyin."),409);
    return c.json({ok:true,data:{accountId:a.accountId,enabled}});
  });

  // Bounded multi-folder worklist; cached source only, not evidence of complete provider sync.
  app.get("/api/mail/pricing-worklist",async(c:any)=>{
    const a:any=await currentAndTenant(c);if(a.error)return a.error;const{current,tenant}=a;
    c.header("Cache-Control","private, no-store");
    const candidates=[text(c.req.query("mainCompanySlug")),text(c.req.header("X-KYERP-Tenant-Slug"))].filter(Boolean);
    if(!candidates.length||candidates.some(x=>x!==tenant)||["DENETIM","PERSONNEL"].includes(upper(current?.role))||!hasMailPermission(current)||!accountingAccess(current,"GET",c.req.path)||!accountingTenantReadAllowed(current,tenant))return c.json(jsonError("PRICING_MAIL_FORBIDDEN","Mail ve muhasebe yetkisi gerekli."),403);
    const accountId=text(c.req.query("accountId"));
    if(!accountId||!(await canAccessAccount(c,current,tenant,accountId,"can_view")))return c.json(jsonError("PRICING_MAIL_FORBIDDEN","Posta kutusuna erişim yok."),403);
    const account=await c.env.DB.prepare("SELECT id FROM mail_accounts WHERE id=? AND main_company_slug=? AND provider_type='MICROSOFT_365' AND account_type='PERSONAL' AND status='ACTIVE' AND approval_status='APPROVED' AND provider_connected=1").bind(accountId,tenant).first();
    if(!account)return c.json(jsonError("PRICING_MAIL_SCOPE_INVALID","Onaylı kişisel Outlook hesabı gerekli."),409);
    let window,cursor;
    try{window=pricingMailWindow(Date.now(),c.req.query("from"),c.req.query("to"));cursor=pricingMailCursor(c.req.query("beforeAt"),c.req.query("beforeId"));}catch{return c.json(jsonError("PRICING_MAIL_WINDOW_INVALID","Tarih aralığı veya sayfa işareti geçersiz."),400);}
    const folders=await c.env.DB.prepare("SELECT f.id,f.name,f.folder_type,f.sync_enabled,s.last_success_at,s.last_error FROM mail_folders f LEFT JOIN mail_sync_cursors s ON s.main_company_slug=f.main_company_slug AND s.account_id=f.account_id AND s.folder_id=f.id AND s.cursor_type='MICROSOFT_DELTA' WHERE f.main_company_slug=? AND f.account_id=? LIMIT 1001").bind(tenant,accountId).all();
    if(folders.results.length>1000)return c.json(jsonError("PRICING_MAIL_SCOPE_REVIEW","Klasör kapsamı sınırı aşıldı."),409);
    const allowed=folders.results.filter(f=>pricingMailFolderAllowed(f.folder_type,f.name));
    const standard=["INBOX","SENT"].map(type=>allowed.filter(f=>upper(f.folder_type)===type));
    const special=allowed.filter(f=>upper(f.folder_type)==="CUSTOM");
    if(standard.some(list=>list.length>1)||special.length>1)return c.json(jsonError("PRICING_MAIL_SCOPE_REVIEW","Aynı fiyat klasörü birden fazla bulundu."),409);
    if(!allowed.length)return c.json({ok:true,data:{accountId,window,folders:[],items:[],next:null,source:"LOCAL_CACHE",complete:false,missingFolders:["INBOX","SENT","SPECIAL"]}});
    const placeholders=allowed.map(()=>"?").join(",");
    // ISO UTC conversion uses actual message timestamps, never import time.
    const at="strftime('%Y-%m-%dT%H:%M:%fZ',CASE WHEN m.direction='OUTGOING' THEN COALESCE(NULLIF(m.sent_at,''),NULLIF(m.received_at,'')) ELSE COALESCE(NULLIF(m.received_at,''),NULLIF(m.sent_at,'')) END)";
    const args=[tenant,accountId,...allowed.map(f=>f.id),window.start,window.end];
    const filter=cursor?" AND ("+at+"<? OR ("+at+"=? AND m.id<?))":"";
    if(cursor)args.push(cursor.at,cursor.at,cursor.id);
    const result=await c.env.DB.prepare("SELECT m.id,m.direction,m.subject,m.sender_email,m.has_attachments,"+at+" occurred_at,substr(COALESCE(m.body_html,''),1,350001) body_html,substr(COALESCE(m.body_text,''),1,4000) body_text FROM mail_messages m WHERE m.main_company_slug=? AND m.account_id=? AND m.folder_id IN ("+placeholders+") AND "+at+">=? AND "+at+"<?"+filter+" ORDER BY occurred_at DESC,m.id DESC LIMIT 11").bind(...args).all();
    const unknown=await c.env.DB.prepare("SELECT COUNT(*) n FROM mail_messages m WHERE m.main_company_slug=? AND m.account_id=? AND m.folder_id IN ("+placeholders+") AND "+at+" IS NULL").bind(tenant,accountId,...allowed.map(f=>f.id)).first();
    const page=result.results.slice(0,10),items=page.map(row=>{
      const x=extractPricingMailTables(row.body_html),tables=x.tables.map(t=>stagePricingTable(t.header,t.rows,"UNKNOWN")),rowCount=tables.reduce((n,t)=>n+t.rows.length,0),issues=[...x.issues,...tables.flatMap(t=>t.issues)];
      return {id:row.id,direction:row.direction,subject:row.subject,sender_email:row.sender_email,occurredAt:row.occurred_at,has_attachments:Number(row.has_attachments||0),rowCount,reviewKind:pricingMailReviewKind(rowCount,Boolean(row.has_attachments),text(row.subject),text(row.body_text),issues),issues:[...new Set(issues)].slice(0,20),authoritative:false};
    });
    const last=page[page.length-1],next=result.results.length>10&&last?{at:last.occurred_at,id:last.id}:null;
    const missingFolders=[...standard.flatMap((list,i)=>list.length?[]:[["INBOX","SENT"][i]]),...(special.length?[]:["SPECIAL"])];
    return c.json({ok:true,data:{accountId,window,folders:allowed.map(f=>({id:f.id,name:f.name,type:f.folder_type,enabled:Number(f.sync_enabled)===1,lastSuccessAt:f.last_success_at||null,pending:Boolean(f.last_error)})),items,next,source:"LOCAL_CACHE",complete:false,missingFolders,unknownDateCount:Number(unknown?.n||0)}});
  });

  // Reuse canonical mail_relations: immutable-at-this-API candidate link, not a price event.
  async function pricingLinkContext(c:any,writing:boolean){
    const b=writing?await bodyOf(c):{},a=await currentAndTenant(c,b);if(a.error)return {failure:a.error};
    const {current,tenant}=a;
    const candidates=[text(c.req.query("mainCompanySlug")),text(c.req.header("X-KYERP-Tenant-Slug")),text(b.mainCompanySlug)].filter(Boolean);
    const fail=(code:string,message:string,status:number)=>({failure:c.json(jsonError(code,message),status)});
    c.header("Cache-Control","private, no-store");
    if(!candidates.length||candidates.some(x=>x!==tenant)||["DENETIM","PERSONNEL"].includes(upper(current?.role))||!hasMailPermission(current)||!accountingAccess(current,c.req.method,c.req.path)||!accountingTenantReadAllowed(current,tenant))return fail("PRICING_MAIL_FORBIDDEN","Mail ve muhasebe yetkisi gerekli.",403);
    const accountId=text(writing?b.accountId:c.req.query("accountId")),messageId=text(c.req.param("id"));
    if(!accountId||!messageId||!await canAccessAccount(c,current,tenant,accountId,"can_view")||writing&&(!hasMailPermission(current,"canUpdate")||!await canAccessAccount(c,current,tenant,accountId,"can_link_entity")))return fail("PRICING_MAIL_FORBIDDEN","Posta kutusu bağlantı yetkisi gerekli.",403);
    const m=await c.env.DB.prepare("SELECT m.id,m.body_html,m.sender_email,m.direction,m.internet_message_id,m.sent_at,m.received_at,m.updated_at,f.folder_type,f.name folder_name FROM mail_messages m JOIN mail_accounts a ON a.main_company_slug=m.main_company_slug AND a.id=m.account_id JOIN mail_folders f ON f.main_company_slug=m.main_company_slug AND f.account_id=m.account_id AND f.id=m.folder_id WHERE m.main_company_slug=? AND m.account_id=? AND m.id=? AND a.provider_type='MICROSOFT_365' AND a.account_type='PERSONAL' AND a.status='ACTIVE' AND a.approval_status='APPROVED' AND a.provider_connected=1").bind(tenant,accountId,messageId).first();
    if(!m||!pricingMailFolderAllowed(m.folder_type,m.folder_name))return fail("PRICING_MAIL_SCOPE_INVALID","Kaynak izinli klasörde bulunamadı.",404);
    const integer=(v:unknown)=>typeof v==="number"?v:typeof v==="string"&&/^\d{1,4}$/.test(v)?Number(v):NaN;
    let candidate;
    try{candidate=selectPricingMailCell(m.body_html,integer(writing?b.table:c.req.query("table")),integer(writing?b.row:c.req.query("row")),integer(writing?b.column:c.req.query("column")));}catch{return fail("PRICING_MAIL_SCOPE_UNRESOLVED","Model, varyant, adet ve operasyonu kesinleştirin.",422);}
    const d=await directory(c,tenant);if(!d)return fail("PRICING_DIRECTORY_LIMIT","Firma rehberi inceleme gerekli.",409);
    const contacts=projectCompanyContacts(tenant,d.companies,d.aliases,d.records).contacts;
    const addresses=m.direction==="INCOMING"?[text(m.sender_email).toLowerCase()]:m.direction==="OUTGOING"?(await c.env.DB.prepare("SELECT email_address FROM mail_recipients WHERE main_company_slug=? AND message_id=? AND recipient_type IN ('TO','CC') LIMIT 101").bind(tenant,messageId).all()).results.map(x=>text(x.email_address).toLowerCase()):[];
    if(addresses.length>100)return fail("PRICING_MAIL_SCOPE_UNRESOLVED","Alıcı kapsamı inceleme gerekli.",409);
    const customerIds=contacts.filter(p=>addresses.includes(p.email)).map(p=>p.companyId);
    const result=await c.env.DB.prepare("SELECT p.id,p.customer_id,p.model_id,p.variant_key,p.work_key,p.operation_key,m.model_name,m.model_code FROM pricing_cases p JOIN model_records m ON m.main_company_slug=p.main_company_slug AND m.id=p.model_id AND m.deleted_at IS NULL JOIN companies co ON co.main_company_slug=p.main_company_slug AND co.id=p.customer_id AND co.deleted_at IS NULL AND co.is_active=1 WHERE p.main_company_slug=? AND COALESCE(NULLIF(TRIM(m.company_id),''),NULLIF(TRIM(m.customer_id),''))=p.customer_id AND (NULLIF(TRIM(m.company_id),'') IS NULL OR NULLIF(TRIM(m.customer_id),'') IS NULL OR m.company_id=m.customer_id) AND (m.model_name=? COLLATE NOCASE OR (?<>'' AND m.model_code=? COLLATE NOCASE)) LIMIT 201").bind(tenant,candidate.model,candidate.plm||"",candidate.plm||"").all();
    if(result.results.length>200)return fail("PRICING_MAIL_SCOPE_UNRESOLVED","Model eşleşme sınırı aşıldı.",409);
    const jobs=matchPricingMailCases(candidate,result.results,customerIds),digest=await pricingMailCandidateDigest(tenant,accountId,messageId,candidate);
    return {b,current,tenant,accountId,messageId,m,candidate,jobs,digest,contacts};
  }
  app.get("/api/mail/messages/:id/pricing-candidate",async(c:any)=>{
    const a=await pricingLinkContext(c,false);if(a.failure)return a.failure;
    return c.json({ok:true,data:{messageId:a.messageId,accountId:a.accountId,digest:a.digest,jobs:a.jobs,authoritative:false}});
  });
  app.post("/api/mail/messages/:id/pricing-candidate",async(c:any)=>{
    const a=await pricingLinkContext(c,true);if(a.failure)return a.failure;
    if(Object.keys(a.b).some(k=>!["mainCompanySlug","accountId","table","row","column","caseId","expectedDigest"].includes(k))||a.b.expectedDigest!==a.digest||!a.jobs.some(j=>j.id===a.b.caseId))return c.json(jsonError("PRICING_MAIL_LINK_REVIEW","Kaynak veya fiyat işi değişmiş; yeniden inceleyin."),409);
    const relation="PRICING_CELL:"+a.candidate.table+":"+a.candidate.row+":"+a.candidate.column,caseId=text(a.b.caseId);
    const metadata=JSON.stringify({accountId:a.accountId,sourceDigest:a.digest,table:a.candidate.table,row:a.candidate.row,column:a.candidate.column,authoritative:false,linkedBy:text(a.current.id)});
    // One source cell may not be assigned to multiple cases without an explicit correction workflow.
    const id=crypto.randomUUID();
    await c.env.DB.prepare("INSERT INTO mail_relations(id,main_company_slug,message_id,entity_type,entity_id,relation_type,confidence,source,metadata,created_at) SELECT ?,?,?,'PRICING_CASE',?,?,NULL,'PRICING_REVIEW',?,? WHERE EXISTS(SELECT 1 FROM mail_messages WHERE main_company_slug=? AND account_id=? AND id=? AND updated_at=? AND body_html=?) AND NOT EXISTS(SELECT 1 FROM mail_relations WHERE main_company_slug=? AND message_id=? AND entity_type='PRICING_CASE' AND relation_type=?)").bind(id,a.tenant,a.messageId,caseId,relation,metadata,nowIso(),a.tenant,a.accountId,a.messageId,a.m.updated_at,a.m.body_html,a.tenant,a.messageId,relation).run();
    const existing=await c.env.DB.prepare("SELECT id,entity_id,metadata FROM mail_relations WHERE main_company_slug=? AND message_id=? AND entity_type='PRICING_CASE' AND relation_type=? AND source='PRICING_REVIEW' LIMIT 2").bind(a.tenant,a.messageId,relation).all();
    const e=existing.results[0];let saved;try{saved=JSON.parse(text(e?.metadata));}catch{}
    if(existing.results.length!==1||e.entity_id!==caseId||saved?.sourceDigest!==a.digest)return c.json(jsonError("PRICING_MAIL_LINK_CONFLICT","Kaynak daha önce bağlanmış veya değişmiş."),409);
    return c.json({ok:true,data:{id:e.id,caseId,messageId:a.messageId,authoritative:false}});
  });
  app.get("/api/mail/messages/:id/pricing-decision-options",async(c:any)=>{
    const a=await pricingLinkContext(c,false);if(a.failure)return a.failure;
    const caseId=text(c.req.query("caseId")),job=a.jobs.find(j=>j.id===caseId);
    if(!job||a.m.direction!=="INCOMING")return c.json(jsonError("WRITTEN_SOURCE_REVIEW","Gelen mail ve kesin fiyat işi gerekli."),409);
    const senders=a.contacts.filter(p=>p.email===text(a.m.sender_email).toLowerCase());
    if(senders.length!==1||senders[0].companyId!==job.customer_id)return c.json(jsonError("WRITTEN_SENDER_REVIEW","Gönderen kişi kesinleşmedi."),409);
    const drafts=await c.env.DB.prepare("SELECT * FROM pricing_events WHERE main_company_slug=? AND case_id=? AND source_kind='USER' AND kind='DRAFT' ORDER BY occurred_at DESC,id DESC LIMIT 201").bind(a.tenant,caseId).all();
    if(drafts.results.length>200)return c.json(jsonError("WRITTEN_SCOPE_REVIEW","Taslak kapsamı sınırı aşıldı."),409);
    const options=drafts.results.flatMap(d=>{try{const p=writtenDecisionScope({...job,main_company_slug:a.tenant},a.candidate,d,"PRICE_APPROVED");return [{id:d.id,scope:p.scope,round:p.round,amount:p.amount}];}catch{return [];}});
    const internal=await c.env.DB.prepare("SELECT u.id,u.full_name name FROM auth_users u JOIN auth_user_security s ON s.user_id=u.id WHERE s.main_company_slug=? AND u.is_active=1 AND TRIM(COALESCE(u.full_name,''))<>'' ORDER BY u.full_name,u.id LIMIT 1001").bind(a.tenant).all();
    if(internal.results.length>1000)return c.json(jsonError("WRITTEN_SCOPE_REVIEW","İç kişi rehberi inceleme gerekli."),409);
    return c.json({ok:true,data:{caseId,digest:a.digest,sender:{id:senders[0].id,name:senders[0].firstName+" "+senders[0].lastName,department:senders[0].departmentCode},internal:internal.results,drafts:options,unpriced:!a.candidate.cell.raw.trim()&&a.candidate.cell.amount===null,canApprove:accountingAccess(a.current,"POST","/approve")&&hasMailPermission(a.current,"canUpdate"),authoritative:false}});
  });
  app.post("/api/mail/messages/:id/pricing-decision/approve",async(c:any)=>{
    const a=await pricingLinkContext(c,true);if(a.failure)return a.failure;
    const b=a.b,caseId=text(b.caseId),job=a.jobs.find(j=>j.id===caseId),outcome=text(b.outcome),note=text(b.sourceNote);
    const allowed=["mainCompanySlug","accountId","table","row","column","caseId","expectedDigest","outcome","draftId","ourPersonId","sourceNote","confirmed"];
    if(!job||Object.keys(b).some(k=>!allowed.includes(k))||b.expectedDigest!==a.digest||b.confirmed!==true||note.length<10||note.length>4000||a.m.direction!=="INCOMING"||!text(a.m.internet_message_id))return c.json(jsonError("WRITTEN_SOURCE_REVIEW","Kaynak, karar ve açık teyit gerekli."),409);
    if(!await tableExists(c,"pricing_mail_decision_sources"))return c.json(jsonError("WRITTEN_SCHEMA_NOT_READY","Yazılı karar şeması hazır değil."),503);
    const sender=a.contacts.filter(p=>p.email===text(a.m.sender_email).toLowerCase());
    if(sender.length!==1||sender[0].companyId!==job.customer_id)return c.json(jsonError("WRITTEN_SENDER_REVIEW","Gönderen kişi kesinleşmedi."),409);
    const p=sender[0],actor=text(a.current.id),our=text(b.ourPersonId),now=nowIso();
    if(!await c.env.DB.prepare("SELECT u.id FROM auth_users u JOIN auth_user_security s ON s.user_id=u.id WHERE s.main_company_slug=? AND u.id=? AND u.is_active=1").bind(a.tenant,our).first())return c.json(jsonError("WRITTEN_PARTY_REVIEW","Bizden muhatap olan kişiyi seçin."),422);
    const date=Date.parse(text(a.m.sent_at||a.m.received_at));
    if(!Number.isFinite(date)||date>Date.now())return c.json(jsonError("WRITTEN_DATE_REVIEW","Mail tarihi doğrulanamadı."),422);
    const occurredAt=new Date(date).toISOString(),draftId=text(b.draftId);
    const draft=draftId?await c.env.DB.prepare("SELECT * FROM pricing_events WHERE main_company_slug=? AND case_id=? AND id=?").bind(a.tenant,caseId,draftId).first():null;
    let commercial;
    try{commercial=writtenDecisionScope({...job,main_company_slug:a.tenant},a.candidate,draft,outcome);}catch{return c.json(jsonError("WRITTEN_SCOPE_REVIEW","Fiyat, tur, adet ve seçilen kapsam uyuşmuyor."),422);}
    const roles=await c.env.DB.prepare("SELECT * FROM company_contact_authority_events WHERE main_company_slug=? AND company_id=? AND contact_id=? LIMIT 501").bind(a.tenant,job.customer_id,p.id).all();
    let authority=null;
    try{if(roles.results.length<=500)authority=writtenAuthority({main_company_slug:a.tenant,customer_id:job.customer_id,customer_person_id:p.id,department_code:p.departmentCode,sender_email:p.email,outcome,occurred_at:occurredAt},roles.results,now);}catch{}
    if(!authority)return c.json(jsonError("WRITTEN_AUTHORITY_REVIEW","Mail tarihinde gönderenin ilgili karar yetkisi teyit edilmedi."),409);
    const rowKey=[a.candidate.table,a.candidate.row,a.candidate.column].join(":"),sourceKey=await writtenSourceHash(text(a.m.internet_message_id));
    const id="pm_"+await writtenSourceHash([a.tenant,a.accountId,sourceKey,rowKey]);
    const snapshot={candidate:a.candidate,mailDigest:a.digest,caseId,outcome,draftId: draftId||null,scope:commercial.scope,sender:p.id,department:p.departmentCode,authority,our,actor,note,occurredAt};
    const digest=await writtenSourceHash(snapshot),scopeKey=commercial.scopeKey,amount=commercial.amount,kind=commercial.kind;
    const relation="PRICING_CELL:"+rowKey;
    const receipt=c.env.DB.prepare("INSERT INTO pricing_mail_decision_sources(main_company_slug,id,case_id,account_id,message_id,source_key,source_digest,source_row_key,outcome,amount_scaled,scope_key,round_number,quantity,customer_person_id,department_code,sender_email,authority_event_id,our_person_id,occurred_at,recorded_at,recorded_by,source_note,snapshot_json) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM mail_messages m JOIN mail_accounts a ON a.main_company_slug=m.main_company_slug AND a.id=m.account_id WHERE m.main_company_slug=? AND m.account_id=? AND m.id=? AND m.updated_at=? AND m.body_html=? AND m.sender_email=? AND m.direction='INCOMING' AND a.status='ACTIVE' AND a.approval_status='APPROVED' AND a.provider_connected=1) AND EXISTS(SELECT 1 FROM company_contact_authority_events g JOIN pricing_cases p ON p.main_company_slug=g.main_company_slug AND p.customer_id=g.company_id WHERE g.main_company_slug=? AND g.id=? AND p.id=? AND g.contact_id=? AND g.department_code=? AND LOWER(g.contact_email)=? AND g.action='GRANT' AND NOT EXISTS(SELECT 1 FROM company_contact_authority_events x WHERE x.main_company_slug=g.main_company_slug AND x.company_id=g.company_id AND x.contact_id=g.contact_id AND x.department_code=g.department_code AND x.role=g.role AND julianday(x.effective_at)<=julianday(?) AND (julianday(x.effective_at)>julianday(g.effective_at) OR (julianday(x.effective_at)=julianday(g.effective_at) AND x.action='REVOKE')))) AND NOT EXISTS(SELECT 1 FROM mail_relations WHERE main_company_slug=? AND message_id=? AND entity_type='PRICING_CASE' AND relation_type=? AND entity_id<>?) ON CONFLICT(main_company_slug,id) DO NOTHING").bind(a.tenant,id,caseId,a.accountId,a.messageId,sourceKey,digest,rowKey,outcome,amount,scopeKey,commercial.round,a.candidate.quantity,p.id,p.departmentCode,p.email,authority,our,occurredAt,now,actor,note,JSON.stringify(snapshot),a.tenant,a.accountId,a.messageId,a.m.updated_at,a.m.body_html,a.m.sender_email,a.tenant,authority,caseId,p.id,p.departmentCode,p.email,occurredAt,a.tenant,a.messageId,relation,caseId);
    const statements=[receipt];
    if(kind&&commercial.scope){
      const s=commercial.scope;
      statements.push(c.env.DB.prepare("INSERT INTO pricing_events(main_company_slug,id,case_id,kind,round_number,amount_scaled,currency,unit,tax,min_qty,max_qty,scope_key,source_kind,source_account_key,source_id,source_row_key,evidence_digest,actor_id,occurred_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,'MAIL',?,?,?,?,?,? FROM pricing_mail_decision_sources WHERE main_company_slug=? AND id=? AND source_digest=? ON CONFLICT(main_company_slug,id) DO NOTHING").bind(a.tenant,id,caseId,kind,commercial.round,amount,s.currency,s.unit,s.tax,s.minQty,s.maxQty,scopeKey,a.accountId,sourceKey,rowKey,digest,actor,occurredAt,a.tenant,id,digest));
      statements.push(c.env.DB.prepare("INSERT INTO pricing_decision_evidence(main_company_slug,event_id,evidence_id,channel,outcome,our_person_id,customer_person_id,customer_department_id,giver_side,giver_person_id,decider_person_id,decider_department_id,authority_status,authority_evidence_id,recorded_by,recorded_at,source_note) SELECT ?,?,?,'MAIL',?,?,?,?,NULL,NULL,?,?,'CONFIRMED',?,?,?,? FROM pricing_events WHERE main_company_slug=? AND id=? AND evidence_digest=? ON CONFLICT(main_company_slug,event_id) DO NOTHING").bind(a.tenant,id,id+"_evidence",outcome,our,p.id,p.departmentCode,p.id,p.departmentCode,authority,actor,now,note,a.tenant,id,digest));
    }
    try{await c.env.DB.batch(statements);}catch{return c.json(jsonError("WRITTEN_SOURCE_CONFLICT","Kaynak veya karar kaydı çakıştı."),409);}
    const stored=await c.env.DB.prepare("SELECT id,case_id,outcome,amount_scaled,source_digest FROM pricing_mail_decision_sources WHERE main_company_slug=? AND id=?").bind(a.tenant,id).first();
    if(!stored||stored.case_id!==caseId||stored.source_digest!==digest)return c.json(jsonError("WRITTEN_SOURCE_CONFLICT","Bu kaynak başka karar veya işe kaydedilmiş ya da değişmiş."),409);
    if(kind&&!await c.env.DB.prepare("SELECT e.id FROM pricing_events e JOIN pricing_decision_evidence d ON d.main_company_slug=e.main_company_slug AND d.event_id=e.id WHERE e.main_company_slug=? AND e.id=? AND e.evidence_digest=?").bind(a.tenant,id,digest).first())return c.json(jsonError("WRITTEN_SOURCE_CONFLICT","Fiyat olayı doğrulanamadı."),409);
    return c.json({ok:true,data:{id,caseId,outcome,amount,source:"REVIEWED_WRITTEN_MAIL"}});
  });

  app.get("/api/mail/pricing-case-sources",async(c:any)=>{
    const a=await currentAndTenant(c);if(a.error)return a.error;const {current,tenant}=a;
    c.header("Cache-Control","private, no-store");
    const caseId=text(c.req.query("caseId")),scope=[text(c.req.query("mainCompanySlug")),text(c.req.header("X-KYERP-Tenant-Slug"))].filter(Boolean);
    if(!caseId||!scope.length||scope.some(x=>x!==tenant)||["DENETIM","PERSONNEL"].includes(upper(current?.role))||!hasMailPermission(current)||!accountingAccess(current,"GET",c.req.path)||!accountingTenantReadAllowed(current,tenant))return c.json(jsonError("PRICING_MAIL_FORBIDDEN","Mail ve muhasebe yetkisi gerekli."),403);
    if(!await c.env.DB.prepare("SELECT id FROM pricing_cases WHERE main_company_slug=? AND id=?").bind(tenant,caseId).first())return c.json(jsonError("PRICING_CASE_NOT_FOUND","Fiyat işi bulunamadı."),404);
    const elevated=ownerRole(current.role)||companyAdminRole(current.role);
    const member=elevated?"":" AND EXISTS(SELECT 1 FROM mail_account_members mm WHERE mm.main_company_slug=a.main_company_slug AND mm.account_id=a.id AND mm.user_id=? AND mm.can_view=1)";
    const result=await c.env.DB.prepare("SELECT l.id,l.message_id,l.relation_type,l.created_at,m.subject,m.account_id FROM mail_relations l JOIN mail_messages m ON m.main_company_slug=l.main_company_slug AND m.id=l.message_id JOIN mail_accounts a ON a.main_company_slug=m.main_company_slug AND a.id=m.account_id WHERE l.main_company_slug=? AND l.entity_type='PRICING_CASE' AND l.entity_id=? AND l.source='PRICING_REVIEW' AND a.provider_type='MICROSOFT_365' AND a.status='ACTIVE' AND a.approval_status='APPROVED' AND a.provider_connected=1"+member+" ORDER BY l.created_at DESC,l.id DESC LIMIT 101").bind(tenant,caseId,...(elevated?[]:[text(current.id)])).all();
    return c.json({ok:true,data:{caseId,rows:result.results.slice(0,100),truncated:result.results.length>100,authoritative:false}});
  });

  // Pricing reads the existing local mailbox only. No sync, mark-read or provider action.
  app.get("/api/mail/messages/:id/pricing-preview",async(c:any)=>{
    const a:any=await currentAndTenant(c);if(a.error)return a.error;const{current,tenant}=a;
    const candidates=[text(c.req.query("mainCompanySlug")),text(c.req.header("X-KYERP-Tenant-Slug"))].filter(Boolean);
    if(!candidates.length||candidates.some(x=>x!==tenant)||["DENETIM","PERSONNEL"].includes(upper(current?.role))||!hasMailPermission(current)||!accountingAccess(current,"GET",c.req.path)||!accountingTenantReadAllowed(current,tenant))return c.json(jsonError("PRICING_MAIL_FORBIDDEN","Mail ve muhasebe yetkisi gerekli."),403);
    const id=text(c.req.param("id")),accountId=text(c.req.query("accountId"));
    if(!id||!accountId||!(await canAccessAccount(c,current,tenant,accountId,"can_view")))return c.json(jsonError("PRICING_MAIL_FORBIDDEN","Posta kutusuna erişim yok."),403);
    const row=await c.env.DB.prepare("SELECT m.id,m.direction,m.body_html,m.sent_at,m.received_at,m.has_attachments,f.folder_type,f.name folder_name FROM mail_messages m JOIN mail_accounts a ON a.main_company_slug=m.main_company_slug AND a.id=m.account_id JOIN mail_folders f ON f.main_company_slug=m.main_company_slug AND f.account_id=m.account_id AND f.id=m.folder_id WHERE m.main_company_slug=? AND m.account_id=? AND m.id=? AND a.provider_type='MICROSOFT_365' AND a.account_type='PERSONAL' AND a.status='ACTIVE' AND a.approval_status='APPROVED' AND a.provider_connected=1").bind(tenant,accountId,id).first();
    if(!row||!pricingMailFolderAllowed(row.folder_type,row.folder_name))return c.json(jsonError("PRICING_MAIL_SCOPE_INVALID","Kaynak izinli Outlook klasöründe değil."),404);
    const extracted=extractPricingMailTables(row.body_html);
    // Source segment cannot be inferred from direction or flattened HTML.
    // Even a recognized table remains a candidate until independently reviewed.
    const tables=extracted.tables.map(t=>({index:t.index,header:t.header,...stagePricingTable(t.header,t.rows,"UNKNOWN")}));
    c.header("Cache-Control","private, no-store");
    return c.json({ok:true,data:{messageId:id,accountId,direction:row.direction,occurredAt:row.received_at||row.sent_at,segment:"UNVERIFIED",authoritative:false,hasAttachments:Boolean(row.has_attachments),issues:extracted.issues,tables}});
  });

  app.put("/api/mail/messages/:id/pin",async(c:any)=>{
    const body=await bodyOf(c),a:any=await currentAndTenant(c,body);if(a.error)return a.error;const{current,tenant}=a,messageId=text(c.req.param("id"));
    if(!hasMailPermission(current))return c.json(jsonError("MAIL_UPDATE_FORBIDDEN","Mail sabitleme yetkiniz yok."),403);
    const row=await c.env.DB.prepare("SELECT id,account_id FROM mail_messages WHERE id=? AND main_company_slug=? LIMIT 1").bind(messageId,tenant).first<AnyRow>();
    if(!row?.id)return c.json(jsonError("MAIL_MESSAGE_NOT_FOUND","Mail bulunamadı."),404);
    if(!(await canAccessAccount(c,current,tenant,text(row.account_id),"can_view")))return c.json(jsonError("MAIL_ACCOUNT_FORBIDDEN","Bu posta kutusuna erişim yok."),403);
    const pinned=body.pinned===true||body.pinned===1||body.pinned==="1"||upper(body.pinned)==="TRUE",ts=nowIso();
    await c.env.DB.prepare("INSERT INTO mail_message_user_state(id,main_company_slug,user_id,message_id,is_pinned,pinned_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(main_company_slug,user_id,message_id) DO UPDATE SET is_pinned=excluded.is_pinned,pinned_at=excluded.pinned_at,updated_at=excluded.updated_at")
      .bind(crypto.randomUUID(),tenant,text(current?.id),messageId,pinned?1:0,pinned?ts:null,ts).run();
    await audit(c,tenant,current,pinned?"MAIL_MESSAGE_PINNED":"MAIL_MESSAGE_UNPINNED",{},text(row.account_id),messageId);
    return c.json({ok:true,data:{messageId,pinned,pinnedAt:pinned?ts:null}});
  });

  app.get("/api/mail/messages/:id/attachments",async(c:any)=>{
    const a:any=await currentAndTenant(c);if(a.error)return a.error;const{current,tenant}=a,messageId=text(c.req.param("id"));
    if(!hasMailPermission(current))return c.json(jsonError("MAIL_FORBIDDEN","Mail eklerini görüntüleme yetkiniz yok."),403);
    const message=await c.env.DB.prepare("SELECT id,account_id FROM mail_messages WHERE id=? AND main_company_slug=? LIMIT 1").bind(messageId,tenant).first<AnyRow>();
    if(!message?.id)return c.json(jsonError("MAIL_MESSAGE_NOT_FOUND","Mail bulunamadı."),404);
    if(!(await canAccessAccount(c,current,tenant,text(message.account_id),"can_view")))return c.json(jsonError("MAIL_ACCOUNT_FORBIDDEN","Bu posta kutusuna erişim yok."),403);
    const r=await c.env.DB.prepare("SELECT id,file_name,mime_type,size_bytes,is_inline,content_id FROM mail_attachments WHERE main_company_slug=? AND message_id=? ORDER BY is_inline ASC,file_name").bind(tenant,messageId).all<AnyRow>();
    return c.json({ok:true,data:r.results||[]});
  });

  // Native mail templates share the existing mail_templates table, no parallel store.
  app.get("/api/mail/templates",async(c:any)=>{
    const a:any=await currentAndTenant(c);if(a.error)return a.error;const{current,tenant}=a;
    if(!hasMailPermission(current))return c.json(jsonError("MAIL_FORBIDDEN","Şablonları görüntüleme yetkiniz yok."),403);
    if(!(await tableExists(c,"mail_templates")))return c.json({ok:true,data:[]});
    const r=await c.env.DB.prepare("SELECT id,template_code,name,subject_template,body_template,category,is_active,created_at,updated_at FROM mail_templates WHERE main_company_slug=? ORDER BY is_active DESC,updated_at DESC LIMIT 200").bind(tenant).all<AnyRow>();
    return c.json({ok:true,data:r.results||[]});
  });

  app.post("/api/mail/templates",async(c:any)=>{
    const body=await bodyOf(c),a:any=await currentAndTenant(c,body);if(a.error)return a.error;const{current,tenant}=a;
    if(!hasMailPermission(current,"canCreate"))return c.json(jsonError("MAIL_TEMPLATE_FORBIDDEN","Şablon oluşturma yetkiniz yok."),403);
    if(!(await tableExists(c,"mail_templates")))return c.json(jsonError("MAIL_TEMPLATE_SCHEMA_NOT_READY","Şablon veritabanı hazır değil."),409);
    const name=text(body.name).slice(0,120),subject=text(body.subject).slice(0,250),bodyText=text(body.bodyText).slice(0,20000),category=text(body.category).slice(0,60);
    if(!name||!bodyText)return c.json(jsonError("MAIL_TEMPLATE_REQUIRED","Şablon adı ve gövdesi zorunlu."),422);
    const id=crypto.randomUUID(),code="MAIL_"+id.replace(/-/g,"").slice(0,20),ts=nowIso();
    await c.env.DB.prepare("INSERT INTO mail_templates (id,main_company_slug,template_code,name,subject_template,body_template,category,is_active,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(id,tenant,code,name,subject,bodyText,category,1,text(current?.id),ts,ts).run();
    await audit(c,tenant,current,"MAIL_TEMPLATE_CREATED",{id});
    return c.json({ok:true,data:{id,template_code:code,name,subject_template:subject,body_template:bodyText,category,is_active:1}},201);
  });

  app.put("/api/mail/templates/:id",async(c:any)=>{
    const body=await bodyOf(c),a:any=await currentAndTenant(c,body);if(a.error)return a.error;const{current,tenant}=a;
    if(!hasMailPermission(current,"canUpdate"))return c.json(jsonError("MAIL_TEMPLATE_FORBIDDEN","Şablon düzenleme yetkiniz yok."),403);
    if(!(await tableExists(c,"mail_templates")))return c.json(jsonError("MAIL_TEMPLATE_SCHEMA_NOT_READY","Şablon veritabanı hazır değil."),409);
    const id=text(c.req.param("id")),name=text(body.name).slice(0,120),subject=text(body.subject).slice(0,250),bodyText=text(body.bodyText).slice(0,20000),category=text(body.category).slice(0,60),active=body.isActive===false?0:1;
    if(!name||!bodyText)return c.json(jsonError("MAIL_TEMPLATE_REQUIRED","Şablon adı ve gövdesi zorunlu."),422);
    const updated=await c.env.DB.prepare("UPDATE mail_templates SET name=?,subject_template=?,body_template=?,category=?,is_active=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(name,subject,bodyText,category,active,nowIso(),id,tenant).run();
    if(Number(updated?.meta?.changes||0)===0)return c.json(jsonError("MAIL_TEMPLATE_NOT_FOUND","Şablon bulunamadı."),404);
    await audit(c,tenant,current,"MAIL_TEMPLATE_UPDATED",{id,active});
    return c.json({ok:true,data:{id,name,subject_template:subject,body_template:bodyText,category,is_active:active}});
  });

  app.get("/api/mail/drafts",async(c:any)=>{
    const a:any=await currentAndTenant(c);if(a.error)return a.error;const{current,tenant}=a;
    if(!hasMailPermission(current))return c.json(jsonError("MAIL_FORBIDDEN","Mail taslaklarını görüntüleme yetkiniz yok."),403);
    const r=ownerRole(current?.role)||companyAdminRole(current?.role)
      ?await c.env.DB.prepare("SELECT d.* FROM mail_drafts d WHERE d.main_company_slug=? AND d.status IN ('DRAFT','PROVIDER_DRAFT','PROVIDER_DRAFT_REVIEW_REQUIRED') ORDER BY d.updated_at DESC LIMIT 200").bind(tenant).all<AnyRow>()
      :await c.env.DB.prepare("SELECT d.* FROM mail_drafts d JOIN mail_account_members m ON m.account_id=d.account_id AND m.main_company_slug=d.main_company_slug WHERE d.main_company_slug=? AND d.status IN ('DRAFT','PROVIDER_DRAFT','PROVIDER_DRAFT_REVIEW_REQUIRED') AND m.user_id=? AND m.can_view=1 ORDER BY d.updated_at DESC LIMIT 200").bind(tenant,text(current?.id)).all<AnyRow>();
    return c.json({ok:true,data:r.results||[]});
  });

  app.post("/api/mail/drafts",async(c:any)=>{
    const body=await bodyOf(c),a:any=await currentAndTenant(c,body);if(a.error)return a.error;const{current,tenant}=a;
    if(!hasMailPermission(current,"canCreate"))return c.json(jsonError("MAIL_COMPOSE_FORBIDDEN","Mail taslağı oluşturma yetkiniz yok."),403);
    const accountId=text(body.accountId);
    if(!accountId||!(await canAccessAccount(c,current,tenant,accountId,"can_compose")))return c.json(jsonError("MAIL_ACCOUNT_COMPOSE_FORBIDDEN","Bu posta kutusundan taslak oluşturma yetkiniz yok."),403);
    if(text(body.replyToMessageId)) {
      const original=await c.env.DB.prepare("SELECT id FROM mail_messages WHERE id=? AND main_company_slug=? AND account_id=? LIMIT 1").bind(text(body.replyToMessageId),tenant,accountId).first<AnyRow>();
      if(!original || !(await canAccessAccount(c,current,tenant,accountId,"can_reply")))return c.json(jsonError("MAIL_REPLY_FORBIDDEN","Bu posta kutusundaki maile yanıt verme yetkiniz yok."),403);
    }
    let attachmentRefs:any[]=[];
    try{attachmentRefs=await validateDraftAttachments(c,current,tenant,accountId,body.attachmentRefs);}
    catch(error:any){return c.json(jsonError(text(error?.code)||"MAIL_ATTACHMENT_INVALID",text(error?.message)||"Mail eki doğrulanamadı."),Number(error?.status)||422);}
    const ts=nowIso(),id=crypto.randomUUID();
    await c.env.DB.prepare("INSERT INTO mail_drafts (id,main_company_slug,account_id,provider_draft_id,reply_to_message_id,subject,body_text,body_html,recipients_json,attachment_refs_json,status,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(id,tenant,accountId,null,text(body.replyToMessageId)||null,text(body.subject),text(body.bodyText)||null,text(body.bodyHtml)||null,JSON.stringify(body.recipients||{}),JSON.stringify(attachmentRefs),"DRAFT",text(current?.id),ts,ts).run();
    await audit(c,tenant,current,"MAIL_DRAFT_CREATED",{subject:text(body.subject),attachmentCount:attachmentRefs.length},accountId);
    return c.json({ok:true,data:{id,status:"DRAFT",accountId}},201);
  });
}
