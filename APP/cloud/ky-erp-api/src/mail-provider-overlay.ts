// @ts-nocheck
import { getAuthenticatedUser } from "./auth-cloud.ts";
import { mailProviderRegistry, normalizeMailProvider } from "./mail-connection-broker.ts";
import { gmailOAuthClientReadiness } from "./mail-google-client-boundary.ts";
import { mailLiveRuntimeConfigured } from "./mail-live-engine.ts";

type AnyRow = Record<string, any>;

const text=(v:unknown)=>v==null?"":String(v).trim();
const upper=(v:unknown)=>text(v).toUpperCase().replace(/İ/g,"I");
const nowIso=()=>new Date().toISOString();
const ownerRole=(v:unknown)=>["SUPER_ADMIN","ADMIN"].includes(upper(v));
const companyAdminRole=(v:unknown)=>upper(v)==="COMPANY_ADMIN";
const err=(code:string,message:string,details?:unknown)=>({ok:false,error:{code,message,...(details===undefined?{}:{details})}});

async function bodyOf(c:any){try{const v=await c.req.json();return v&&typeof v==="object"&&!Array.isArray(v)?v:{};}catch{return{};}}
function permissionRow(current:AnyRow,moduleKey:string){return (Array.isArray(current?.permissions)?current.permissions:[]).find((r:AnyRow)=>upper(r?.moduleKey||r?.module_key)===upper(moduleKey));}
function hasMailPermission(current:AnyRow,flag="canView"){
  if(ownerRole(current?.role)||companyAdminRole(current?.role))return true;
  const row=permissionRow(current,"MAIL");if(!row)return false;
  const legacy:any={canView:"can_view",canCreate:"can_create",canUpdate:"can_update",canDelete:"can_delete",canApprove:"can_approve"};
  return Boolean(row[flag]??row[legacy[flag]]);
}
function ownTenant(current:AnyRow){return text(current?.mainCompanySlug||current?.security?.main_company_slug);}
function requestedTenant(c:any,body:AnyRow,current:AnyRow){
  const requested=text(body?.mainCompanySlug||body?.main_company_slug||c.req.header("X-KYERP-Tenant-Slug")||c.req.query("mainCompanySlug"));
  const own=ownTenant(current);
  if(ownerRole(current?.role))return requested||own;
  if(!own||requested&&requested!==own)return"";
  return own;
}
async function access(c:any,body:AnyRow={}){
  const current=await getAuthenticatedUser(c);if(!current)return{error:c.json(err("UNAUTHORIZED","Oturum gereklidir."),401)};
  const tenant=requestedTenant(c,body,current);if(!tenant)return{error:c.json(err("TENANT_FORBIDDEN","Bu firma Mail Merkezi erişimine izin verilmiyor."),403)};
  return{current,tenant};
}
async function tableExists(c:any,table:string){const row=await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=? LIMIT 1").bind(table).first<AnyRow>();return Boolean(row?.name);}
async function schemaReady(c:any){for(const table of ["mail_accounts","mail_account_members","mail_approval_requests","mail_approval_steps"])if(!(await tableExists(c,table)))return false;return true;}
function runtime(c:any,provider:unknown){
  const p=normalizeMailProvider(provider),vault=Boolean(text(c.env.MAIL_CREDENTIAL_KEY||c.env.FILE_HUB_OAUTH_KEY));
  if(p==="MICROSOFT_365"){
    const id=text(c.env.MICROSOFT_MAIL_CLIENT_ID||c.env.MICROSOFT_GRAPH_CLIENT_ID),secret=text(c.env.MICROSOFT_MAIL_CLIENT_SECRET||c.env.MICROSOFT_GRAPH_CLIENT_SECRET);
    return{configured:Boolean(vault&&id&&secret),adapterReady:true,reason:vault&&id&&secret?"":"Microsoft Graph OAuth production ayarı eksik."};
  }
  if(p==="GMAIL"){
    const gmail=gmailOAuthClientReadiness(c.env),configured=Boolean(vault&&gmail.configured);
    return{configured,adapterReady:true,configurationMode:gmail.configurationMode,
      reason:configured?"":!vault?"Güvenli Mail OAuth kasası yapılandırılmamış.":gmail.reason};
  }
  return{configured:false,adapterReady:false,reason:"Bu sağlayıcının KY ERP bağlantı adapterı henüz aktif değil."};
}
function accountType(v:unknown){const n=upper(v||"PERSONAL");return["PERSONAL","SHARED","DEPARTMENT"].includes(n)?n:"";}
function bool(v:unknown){return v===true||v===1||v==="1"||upper(v)==="TRUE";}

export function registerMailProviderOverlayRoutes(app:any){
  app.get("/api/mail/providers",async(c:any)=>{
    const a:any=await access(c);if(a.error)return a.error;
    if(!hasMailPermission(a.current))return c.json(err("MAIL_FORBIDDEN","Mail Merkezi görüntüleme yetkiniz yok."),403);
    const ready=await schemaReady(c);
    return c.json({ok:true,data:{providers:mailProviderRegistry().map((row:any)=>({...row,...runtime(c,row.provider)})),schemaReady:ready,setupRequired:!ready,credentialVaultReady:Boolean(text(c.env.MAIL_CREDENTIAL_KEY||c.env.FILE_HUB_OAUTH_KEY)),rules:{providerIndependent:true,systemMailSeparate:true,aiMaySendAutomatically:false,plaintextCredentialsAllowed:false}}});
  });

  // Read-only operational view. No subscription or permission is activated here.
  app.get("/api/mail/live/status",async(c:any)=>{
    const a:any=await access(c);if(a.error)return a.error;
    if(!hasMailPermission(a.current))return c.json(err("MAIL_FORBIDDEN","Mail Merkezi görüntüleme yetkiniz yok."),403);
    const {current,tenant}=a;
    const userId=text(current?.id);
    if(!userId)return c.json(err("UNAUTHORIZED","Oturum kimliği doğrulanamadı."),401);
    const elevated=ownerRole(current?.role)||companyAdminRole(current?.role);
    const accounts=(await c.env.DB.prepare(
      "SELECT a.id,a.display_name,a.email_address,a.provider_type,a.status,a.approval_status,a.provider_connected, "+
      "EXISTS(SELECT 1 FROM mail_account_scopes s WHERE s.main_company_slug=a.main_company_slug AND s.account_id=a.id AND s.scope_code='MAIL_LIVE_DOT_NOTIFY') AS notify_enabled "+
      "FROM mail_accounts a WHERE a.main_company_slug=? AND a.provider_type IN ('GMAIL','MICROSOFT_365') "+
      "AND (?=1 OR a.created_by=? OR EXISTS(SELECT 1 FROM mail_account_members m WHERE m.main_company_slug=a.main_company_slug AND m.account_id=a.id AND m.user_id=? AND m.can_view=1)) ORDER BY a.display_name,a.id"
    ).bind(tenant,elevated?1:0,userId,userId).all<AnyRow>()).results||[];
    const outboxReady=await tableExists(c,"mail_live_outbox");
    const aggregates=outboxReady?(await c.env.DB.prepare(
      "SELECT o.account_id,o.state,COUNT(*) AS total,MAX(o.updated_at) AS last_update FROM mail_live_outbox o JOIN mail_accounts a ON a.id=o.account_id AND a.main_company_slug=o.main_company_slug "+
      "WHERE o.main_company_slug=? AND a.provider_type IN ('GMAIL','MICROSOFT_365') AND (?=1 OR a.created_by=? OR EXISTS(SELECT 1 FROM mail_account_members m WHERE m.main_company_slug=a.main_company_slug AND m.account_id=a.id AND m.user_id=? AND m.can_view=1)) GROUP BY o.account_id,o.state"
    ).bind(tenant,elevated?1:0,userId,userId).all<AnyRow>()).results||[]:[];
    const processingReady=await tableExists(c,"mail_live_processing_state"),subscriptionsReady=await tableExists(c,"mail_live_subscriptions"),wakeReady=await tableExists(c,"mail_live_provider_wakes");
    const eventSchemaReady=Boolean(outboxReady&&processingReady&&subscriptionsReady&&wakeReady);
    const runtimeConfigured=mailLiveRuntimeConfigured(c.env);
    const storageSchemaReady=await tableExists(c,"file_hub_live_subscriptions")&&await tableExists(c,"file_hub_live_wakes");
    const storageRuntimeConfigured=c.env.FILE_HUB_LIVE_ENABLED==="1"&&typeof c.env.MAIL_LIVE_WAKE_QUEUE?.send==="function";
    const subscriptions=eventSchemaReady?(await c.env.DB.prepare(
      "SELECT s.account_id,s.provider,s.expires_at,s.state AS subscription_state,p.state AS processing_state,p.last_processed_at,p.last_error,p.graph_delivery_accepted, "+
      "(SELECT COUNT(*) FROM mail_live_provider_wakes w WHERE w.subscription_id=s.id AND w.main_company_slug=s.main_company_slug AND w.account_id=s.account_id AND w.state='PENDING') AS pending_wakes, "+
      "(SELECT COUNT(*) FROM mail_live_provider_wakes w WHERE w.subscription_id=s.id AND w.main_company_slug=s.main_company_slug AND w.account_id=s.account_id AND w.state='REVIEW') AS review_wakes "+
      "FROM mail_live_subscriptions s JOIN mail_live_processing_state p ON p.subscription_id=s.id AND p.main_company_slug=s.main_company_slug AND p.account_id=s.account_id JOIN mail_accounts a ON a.id=s.account_id AND a.main_company_slug=s.main_company_slug "+
      "WHERE s.main_company_slug=? AND (?=1 OR a.created_by=? OR EXISTS(SELECT 1 FROM mail_account_members m WHERE m.main_company_slug=a.main_company_slug AND m.account_id=a.id AND m.user_id=? AND m.can_view=1))"
    ).bind(tenant,elevated?1:0,userId,userId).all<AnyRow>()).results||[]:[];
    return c.json({ok:true,data:{tenant,revision:"R02",outboxReady,eventSchemaReady,runtimeConfigured,storageSchemaReady,storageRuntimeConfigured,storageEventsReady:false,providerEventsReady:false,dotBridgeReady:false,
      accounts:accounts.map((row:AnyRow)=>({id:row.id,label:row.display_name||row.email_address,provider:row.provider_type,connected:Number(row.provider_connected)===1,status:row.status,approved:row.approval_status==="APPROVED",policyEnabled:Number(row.notify_enabled)===1,
        subscription:(()=>{const s=subscriptions.find((item:AnyRow)=>item.account_id===row.id);return s?{state:s.subscription_state,processingState:s.processing_state,expiresAt:s.expires_at,lastProcessedAt:s.last_processed_at,lastError:s.last_error,pendingWakes:Number(s.pending_wakes),reviewWakes:Number(s.review_wakes),graphAcceptanceRecorded:Number(s.graph_delivery_accepted)===1}:null;})(),
        delivery:outboxReady?aggregates.filter((item:AnyRow)=>item.account_id===row.id).map((item:AnyRow)=>({state:item.state,count:Number(item.total),lastUpdate:item.last_update})):null})),
      blockers:["REAL_PROVIDER_ACCEPTANCE_PENDING","DOT_TARGET_ACCEPTANCE_PENDING","STORAGE_PROVIDER_ACCEPTANCE_PENDING",...(!storageSchemaReady?["STORAGE_EVENT_SCHEMA_PENDING"]:[]),...(!runtimeConfigured?["PROVIDER_RUNTIME_CONFIG_PENDING"]:[]),...(!eventSchemaReady?["EVENT_SCHEMA_PENDING"]:[])]}});
  });

  // Gmail request is intercepted here because the legacy core only knew Microsoft readiness.
  app.post("/api/mail/accounts/request",async(c:any,next:any)=>{
    const body=await bodyOf(c),provider=normalizeMailProvider(body.providerType||body.provider);
    if(provider!=="GMAIL")return next();
    const a:any=await access(c,body);if(a.error)return a.error;const{current,tenant}=a;
    if(!hasMailPermission(current,"canCreate"))return c.json(err("MAIL_CREATE_FORBIDDEN","Mail hesabı ekleme talebi oluşturma yetkiniz yok."),403);
    if(!(await schemaReady(c)))return c.json(err("MAIL_SCHEMA_NOT_READY","Mail Core kurulumu tamamlanmadan Gmail hesabı açılamaz."),503);
    const providerState=runtime(c,"GMAIL");if(!providerState.configured)return c.json(err("MAIL_PROVIDER_NOT_READY",providerState.reason,{provider:"GMAIL"}),503);
    const type=accountType(body.accountType),email=text(body.emailAddress||body.email).toLowerCase();
    if(!type)return c.json(err("ACCOUNT_TYPE_INVALID","Mail hesap türü geçersiz."),422);
    if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))return c.json(err("EMAIL_INVALID","Geçerli bir e-posta adresi girin."),422);
    const existing=await c.env.DB.prepare("SELECT id,status,approval_status FROM mail_accounts WHERE main_company_slug=? AND provider_type='GMAIL' AND LOWER(email_address)=LOWER(?) LIMIT 1").bind(tenant,email).first<AnyRow>();
    if(existing?.id)return c.json(err("MAIL_ACCOUNT_EXISTS","Bu Gmail hesabı için mevcut kayıt veya talep bulunuyor.",existing),409);
    const ts=nowIso(),accountId=crypto.randomUUID(),requestId=crypto.randomUUID(),policy="COMPANY_OR_APP_OWNER",elevated=ownerRole(current?.role)||companyAdminRole(current?.role),companyOwner=companyAdminRole(current?.role),appOwner=ownerRole(current?.role),requestStatus=elevated?"APPROVED":"PENDING",accountStatus=elevated?"DISCONNECTED":"PENDING",defaultSend=elevated&&bool(body.isDefaultSend),defaultReceive=elevated&&bool(body.isDefaultReceive);
    const statements:any[]=[];
    if(defaultSend)statements.push(c.env.DB.prepare("UPDATE mail_accounts SET is_default_send=0,updated_at=? WHERE main_company_slug=?").bind(ts,tenant));
    if(defaultReceive)statements.push(c.env.DB.prepare("UPDATE mail_accounts SET is_default_receive=0,updated_at=? WHERE main_company_slug=?").bind(ts,tenant));
    statements.push(
      c.env.DB.prepare("INSERT INTO mail_accounts(id,main_company_slug,provider_type,account_type,email_address,display_name,department_code,provider_account_id,status,approval_status,provider_connected,is_default_send,is_default_receive,created_by,approved_by_company,approved_by_owner,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(accountId,tenant,"GMAIL",type,email,text(body.displayName)||email,text(body.departmentCode)||null,null,accountStatus,requestStatus,0,defaultSend?1:0,defaultReceive?1:0,text(current?.id),elevated&&companyOwner?text(current?.id):null,elevated&&appOwner?text(current?.id):null,ts,ts),
      c.env.DB.prepare("INSERT INTO mail_account_members(id,main_company_slug,account_id,user_id,can_view,can_compose,can_send,can_reply,can_forward,can_attach,can_link_entity,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(crypto.randomUUID(),tenant,accountId,text(current?.id),1,1,type==="PERSONAL"?1:0,type==="PERSONAL"?1:0,type==="PERSONAL"?1:0,1,1,ts,ts),
      c.env.DB.prepare("INSERT INTO mail_approval_requests(id,main_company_slug,request_type,target_type,target_id,status,approval_policy,requested_by,request_payload,decided_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(requestId,tenant,"MAIL_ACCOUNT_CONNECT","MAIL_ACCOUNT",accountId,requestStatus,policy,text(current?.id),JSON.stringify({provider:"GMAIL",accountType:type,emailAddress:email,departmentCode:text(body.departmentCode),isDefaultSend:defaultSend,isDefaultReceive:defaultReceive,privilegedOwnerBypass:elevated}),elevated?ts:null,ts,ts),
      c.env.DB.prepare("INSERT INTO mail_approval_steps(id,main_company_slug,request_id,step_type,step_order,required,status,decided_by,decided_at,note,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(crypto.randomUUID(),tenant,requestId,"COMPANY_OWNER",1,1,requestStatus,elevated?text(current?.id):null,elevated?ts:null,elevated?"PRIVILEGED_OWNER_AUTO_APPROVAL":null,ts,ts)
    );
    await c.env.DB.batch(statements);
    return c.json({ok:true,data:{accountId,requestId,status:requestStatus,approvalPolicy:policy,approvalBypass:elevated,provider:"GMAIL",accountType:type,emailAddress:email,isDefaultSend:defaultSend,isDefaultReceive:defaultReceive}},201);
  });


}
