// @ts-nocheck
import { getAuthenticatedUser } from "./auth-cloud.ts";
import { openMailCredential, sealMailCredential } from "./mail-communication-core.ts";
import { readFileHubAssetForMail } from "./file-hub-cloud-oauth.ts";
import { mailReplyContext, gmailReplyHeaders } from "./mail-reply-context.ts";
import { gmailCanonicalLabel, gmailReadPageToken, gmailSyncPageState, GMAIL_PAGE_SIZE, GMAIL_FOLDERS_PER_PASS } from "./mail-gmail-sync-cursor.ts";
import { gmailOAuthClientReadiness } from "./mail-google-client-boundary.ts";
import { gmailHistoryCursor, gmailHistoryQueuePage, gmailHistoryAdvance } from "./mail-gmail-history-cursor.ts";
import { gmailSafeStage, gmailSafeFailure } from "./mail-gmail-diagnostics.ts";

import { liveProviderRequest } from "./mail-live-provider-events.ts";
type AnyRow = Record<string, any>;

const AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const USERINFO = "https://www.googleapis.com/oauth2/v3/userinfo";
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const CALLBACK = "https://api.kyerp.net/api/auth/mail/oauth/google/callback";
const APP_RETURN = "https://kyerp.net/depolama/depolama-mail";
const SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.send",
].join(" ");

const text=(v:unknown)=>v==null?"":String(v).trim();
const upper=(v:unknown)=>text(v).toUpperCase().replace(/İ/g,"I");
const nowIso=()=>new Date().toISOString();
const ownerRole=(v:unknown)=>["SUPER_ADMIN","ADMIN"].includes(upper(v));
const companyAdminRole=(v:unknown)=>upper(v)==="COMPANY_ADMIN";
const err=(code:string,message:string,details?:unknown)=>({ok:false,error:{code,message,...(details===undefined?{}:{details})}});

async function bodyOf(c:any){try{const v=await c.req.json();return v&&typeof v==="object"&&!Array.isArray(v)?v:{};}catch{return{};}}
function ownTenant(current:AnyRow){return text(current?.mainCompanySlug||current?.security?.main_company_slug);}
function tenantOf(c:any,body:AnyRow,current:AnyRow){
  const requested=text(body?.mainCompanySlug||body?.main_company_slug||c.req.header("X-KYERP-Tenant-Slug")||c.req.query("mainCompanySlug"));
  const own=ownTenant(current);
  if(ownerRole(current?.role))return requested||own;
  if(!own||requested&&requested!==own)return"";
  return own;
}
function perm(current:AnyRow,flag="canView"){
  if(ownerRole(current?.role)||companyAdminRole(current?.role))return true;
  const row=(Array.isArray(current?.permissions)?current.permissions:[]).find((r:AnyRow)=>upper(r?.moduleKey||r?.module_key)==="MAIL");
  if(!row)return false;
  const legacy:any={canView:"can_view",canCreate:"can_create",canUpdate:"can_update",canApprove:"can_approve"};
  return Boolean(row[flag]??row[legacy[flag]]);
}
async function currentAccess(c:any,body:AnyRow={}){
  const current=await getAuthenticatedUser(c);
  if(!current)return{error:c.json(err("UNAUTHORIZED","Oturum gereklidir."),401)};
  const tenant=tenantOf(c,body,current);
  if(!tenant)return{error:c.json(err("TENANT_FORBIDDEN","Bu firma mail hesabına erişim yok."),403)};
  return{current,tenant};
}
function randomToken(bytes=48){const a=new Uint8Array(bytes);crypto.getRandomValues(a);let raw="";for(const b of a)raw+=String.fromCharCode(b);return btoa(raw).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");}
async function sha256Bytes(value:string){return new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)));}
function b64url(bytes:Uint8Array){let raw="";for(const b of bytes)raw+=String.fromCharCode(b);return btoa(raw).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");}
function unb64url(value:string){const normalized=value.replace(/-/g,"+").replace(/_/g,"/")+"===".slice((value.length+3)%4);const raw=atob(normalized);return Uint8Array.from(raw,(ch)=>ch.charCodeAt(0));}
async function sha256Hex(value:string){const bytes=await sha256Bytes(value);return Array.from(bytes).map(b=>b.toString(16).padStart(2,"0")).join("");}
function headerSafe(value:unknown){return text(value).replace(/[\r\n]+/g," ").trim();}

function clientConfig(c:any){
  const status=gmailOAuthClientReadiness(c.env);
  if(!status.configured)throw Object.assign(new Error(status.reason),{code:"GOOGLE_MAIL_CONFIG_MISSING",configurationMode:status.configurationMode});
  return{clientId:text(c.env.GOOGLE_MAIL_CLIENT_ID),clientSecret:text(c.env.GOOGLE_MAIL_CLIENT_SECRET)};
}
async function tokenPost(c:any,values:Record<string,string>){
  const cfg=clientConfig(c);
  const response=await fetch(TOKEN,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded","Accept":"application/json"},body:new URLSearchParams({...values,client_id:cfg.clientId,client_secret:cfg.clientSecret})});
  const payload=await response.json().catch(()=>({})) as AnyRow;
  if(!response.ok||!text(payload.access_token)){
    // Only bounded Google error codes may leave the adapter; provider descriptions
    // and OAuth secrets are never written to logs or error responses.
    const reason=text(payload.error);
    const providerCode=["invalid_grant","invalid_client","unauthorized_client","invalid_request","temporarily_unavailable"].includes(reason)?reason:"unknown";
    throw Object.assign(new Error("Google OAuth token yanıtı doğrulanamadı."),{code:"GOOGLE_TOKEN_FAILED",status:response.status,providerCode});
  }
  return payload;
}
async function googleJson(url:string,accessToken:string,init:RequestInit={}){
  const headers=new Headers(init.headers||{});headers.set("Authorization","Bearer "+accessToken);headers.set("Accept","application/json");
  if(init.body&&!headers.has("Content-Type"))headers.set("Content-Type","application/json");
  const response=await fetch(url,{...init,headers});
  const payload=await response.json().catch(()=>({})) as AnyRow;
  if(!response.ok){
    const reasons=[
      ...(Array.isArray(payload?.error?.details)?payload.error.details:[]),
      ...(Array.isArray(payload?.error?.errors)?payload.error.errors:[])
    ].map((entry:any)=>text(entry?.reason));
    const disabled=reasons.some((reason:string)=>["SERVICE_DISABLED","accessNotConfigured"].includes(reason));
    throw Object.assign(new Error("Google API erişimi reddedildi."),{code:disabled?"GOOGLE_GMAIL_API_DISABLED":"GOOGLE_GMAIL_FAILED",status:response.status});
  }
  return{payload,response};
}
async function accountForUser(c:any,current:AnyRow,tenant:string,accountId:string){
  const account=await c.env.DB.prepare("SELECT * FROM mail_accounts WHERE id=? AND main_company_slug=? LIMIT 1").bind(accountId,tenant).first<AnyRow>();
  if(!account)return null;
  if(ownerRole(current?.role)||companyAdminRole(current?.role)||text(account.created_by)===text(current?.id))return account;
  const member=await c.env.DB.prepare("SELECT * FROM mail_account_members WHERE main_company_slug=? AND account_id=? AND user_id=? AND can_view=1 LIMIT 1").bind(tenant,accountId,text(current?.id)).first<AnyRow>();
  return member?account:null;
}
async function memberCanSend(c:any,current:AnyRow,tenant:string,accountId:string){
  if(ownerRole(current?.role)||companyAdminRole(current?.role))return true;
  const row=await c.env.DB.prepare("SELECT can_send FROM mail_account_members WHERE main_company_slug=? AND account_id=? AND user_id=? LIMIT 1").bind(tenant,accountId,text(current?.id)).first<AnyRow>();
  return Boolean(row?.can_send);
}
async function credentialRow(c:any,tenant:string,accountId:string){
  const row=await c.env.DB.prepare("SELECT * FROM mail_account_credentials WHERE main_company_slug=? AND account_id=? LIMIT 1").bind(tenant,accountId).first<AnyRow>();
  if(!row)return null;
  const decoded=JSON.parse(await openMailCredential(c,{ciphertext:text(row.ciphertext),nonce:text(row.nonce)})||"{}");
  return{row,credential:decoded};
}
async function saveCredential(c:any,tenant:string,accountId:string,value:AnyRow,metadata:AnyRow={}){
  const sealed=await sealMailCredential(c,value),ts=nowIso();
  await c.env.DB.prepare("INSERT INTO mail_account_credentials(account_id,main_company_slug,ciphertext,nonce,key_version,provider_metadata,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET main_company_slug=excluded.main_company_slug,ciphertext=excluded.ciphertext,nonce=excluded.nonce,key_version=excluded.key_version,provider_metadata=excluded.provider_metadata,updated_at=excluded.updated_at")
    .bind(accountId,tenant,sealed.ciphertext,sealed.nonce,sealed.keyVersion,JSON.stringify(metadata||{}),ts).run();
}
async function markGmailReconnectRequired(c:any,tenant:string,accountId:string,reason:string){
  // The account and encrypted credential row are retained. Do not revoke or
  // delete the mailbox, attachments, sent history or company approval.
  await c.env.DB.prepare("UPDATE mail_accounts SET status='REAUTH_REQUIRED',provider_connected=0,updated_at=? WHERE id=? AND main_company_slug=?")
    .bind(nowIso(),accountId,tenant).run();
  await audit(c,tenant,"",accountId,"MAIL_GOOGLE_REAUTH_REQUIRED",{reason});
}
async function usableToken(c:any,tenant:string,account:AnyRow){
  const packed=await credentialRow(c,tenant,text(account.id));
  if(!packed){
    await markGmailReconnectRequired(c,tenant,text(account.id),"CREDENTIAL_MISSING");
    throw Object.assign(new Error("Gmail yetkisinin tekrar onaylanması gerekiyor."),{code:"MAIL_REAUTH_REQUIRED"});
  }
  let cred=packed.credential;
  const expires=Date.parse(text(cred.expiresAt));
  if(text(cred.accessToken)&&Number.isFinite(expires)&&expires>Date.now()+120000)return{text:cred.accessToken,credential:cred};
  if(!text(cred.refreshToken)){
    await markGmailReconnectRequired(c,tenant,text(account.id),"REFRESH_TOKEN_MISSING");
    throw Object.assign(new Error("Gmail yenileme izni bulunamadı."),{code:"MAIL_REAUTH_REQUIRED"});
  }
  let payload:AnyRow;
  try{
    payload=await tokenPost(c,{grant_type:"refresh_token",refresh_token:text(cred.refreshToken)});
  }catch(error:any){
    if(text(error?.providerCode)==="invalid_grant"){
      await markGmailReconnectRequired(c,tenant,text(account.id),"REFRESH_GRANT_INVALID");
      throw Object.assign(new Error("Google yenileme izni geçersiz; aynı Gmail hesabının yeniden yetkilendirilmesi gerekiyor."),{code:"MAIL_REAUTH_REQUIRED"});
    }
    // invalid_client, Google 5xx and transient network errors must not erase
    // a potentially valid account or be misclassified as a revoked grant.
    throw error;
  }
  cred={...cred,accessToken:text(payload.access_token),refreshToken:text(payload.refresh_token)||text(cred.refreshToken),expiresAt:new Date(Date.now()+Math.max(60,Number(payload.expires_in||3600))*1000).toISOString(),scope:text(payload.scope)||text(cred.scope),tokenType:text(payload.token_type)||"Bearer"};
  await saveCredential(c,tenant,text(account.id),cred,{provider:"GMAIL",refreshedAt:nowIso()});
  return{text:cred.accessToken,credential:cred};
}
async function audit(c:any,tenant:string,currentId:string,accountId:string,action:string,detail:AnyRow={}){
  await c.env.DB.prepare("INSERT INTO mail_audit_log(id,main_company_slug,actor_user_id,account_id,message_id,action,detail,ip_address,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
    .bind(crypto.randomUUID(),tenant,currentId||null,accountId||null,null,action,JSON.stringify(detail||{}),text(c.req.header("CF-Connecting-IP"))||null,nowIso()).run().catch(()=>{});
}
async function ensureFolder(c:any,tenant:string,accountId:string,providerId:string,name:string,type:string){
  const ts=nowIso();
  let row=await c.env.DB.prepare("SELECT * FROM mail_folders WHERE main_company_slug=? AND account_id=? AND provider_folder_id=? LIMIT 1").bind(tenant,accountId,providerId).first<AnyRow>();
  if(!row){
    const id=crypto.randomUUID();
    await c.env.DB.prepare("INSERT INTO mail_folders(id,main_company_slug,account_id,provider_folder_id,parent_folder_id,folder_type,name,sync_enabled,provider_metadata,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
      .bind(id,tenant,accountId,providerId,null,type,name,1,JSON.stringify({provider:"GMAIL"}),ts,ts).run();
    row={id,main_company_slug:tenant,account_id:accountId,provider_folder_id:providerId,folder_type:type,name};
  }else{
    await c.env.DB.prepare("UPDATE mail_folders SET name=?,folder_type=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(name,type,ts,row.id,tenant).run();
  }
  return row;
}
async function ensureThread(c:any,tenant:string,accountId:string,providerThreadId:string,subject:string,stamp:string){
  if(!providerThreadId)return"";
  const ts=nowIso();
  let row=await c.env.DB.prepare("SELECT id FROM mail_threads WHERE main_company_slug=? AND account_id=? AND provider_thread_id=? LIMIT 1").bind(tenant,accountId,providerThreadId).first<AnyRow>();
  if(!row){
    const id=crypto.randomUUID();
    await c.env.DB.prepare("INSERT INTO mail_threads(id,main_company_slug,account_id,provider_thread_id,subject,last_message_at,message_count,is_archived,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .bind(id,tenant,accountId,providerThreadId,subject||null,stamp||null,1,0,ts,ts).run();
    return id;
  }
  await c.env.DB.prepare("UPDATE mail_threads SET subject=COALESCE(NULLIF(?,''),subject),last_message_at=CASE WHEN COALESCE(last_message_at,'')<? THEN ? ELSE last_message_at END,updated_at=? WHERE id=?")
    .bind(subject||"",stamp||"",stamp||null,ts,row.id).run();
  return text(row.id);
}
function gmailHeaders(payload:AnyRow){
  const result:Record<string,string>={};
  for(const row of Array.isArray(payload?.headers)?payload.headers:[]){const key=upper(row?.name);if(key&&!result[key])result[key]=text(row?.value);}
  return result;
}
function decodeGmailPart(value:unknown){
  const source=text(value);if(!source)return"";
  try{return new TextDecoder().decode(unb64url(source));}catch{return"";}
}
function messageBodies(part:AnyRow,result:{plain:string;html:string}){
  const mime=text(part?.mimeType).toLowerCase(),data=text(part?.body?.data);
  if(data&&mime==="text/plain"&&!result.plain)result.plain=decodeGmailPart(data);
  if(data&&mime==="text/html"&&!result.html)result.html=decodeGmailPart(data);
  for(const child of Array.isArray(part?.parts)?part.parts:[])messageBodies(child,result);
}
function splitAddresses(value:unknown){
  const source=text(value);if(!source)return[];
  return source.split(",").map((part)=>part.trim()).filter(Boolean).map((part)=>{
    const match=part.match(/^(.*)<([^>]+)>$/);return match?{name:text(match[1]).replace(/^"|"$/g,""),email:text(match[2]).toLowerCase()}:{name:"",email:part.toLowerCase()};
  }).filter((row)=>row.email.includes("@"));
}
async function persistMessage(c:any,tenant:string,account:AnyRow,folder:AnyRow,item:AnyRow,direction:string){
  const providerMessageId=text(item.id);if(!providerMessageId)return;
  const headers=gmailHeaders(item.payload||{}),bodies={plain:"",html:""};messageBodies(item.payload||{},bodies);
  if(!bodies.plain&&!bodies.html&&text(item?.payload?.body?.data)){
    const root=decodeGmailPart(item.payload.body.data);if(text(item?.payload?.mimeType).toLowerCase()==="text/html")bodies.html=root;else bodies.plain=root;
  }
  const from=splitAddresses(headers.FROM)[0]||{name:"",email:""};
  const actualDirection=direction==="AUTO"?(from.email.toLowerCase()===text(account.email_address).toLowerCase()?"OUTGOING":"INCOMING"):direction;
  const stamp=Number(item.internalDate)>0?new Date(Number(item.internalDate)).toISOString():nowIso();
  const threadId=await ensureThread(c,tenant,text(account.id),text(item.threadId),headers.SUBJECT,stamp),ts=nowIso();
  const existing=await c.env.DB.prepare("SELECT id FROM mail_messages WHERE main_company_slug=? AND account_id=? AND provider_message_id=? LIMIT 1").bind(tenant,account.id,providerMessageId).first<AnyRow>();
  const id=text(existing?.id)||crypto.randomUUID();
  const hasAttachments=Number(item?.payload?.parts?.length||0)>0&&JSON.stringify(item.payload.parts).includes("attachmentId");
  const values=[threadId||null,folder.id||null,headers["MESSAGE-ID"]||null,actualDirection,from.email||null,from.name||null,headers.SUBJECT||null,bodies.plain||text(item.snippet)||null,bodies.html||null,actualDirection==="OUTGOING"?stamp:null,actualDirection==="INCOMING"?stamp:null,(Array.isArray(item.labelIds)&&item.labelIds.includes("UNREAD"))?0:1,(Array.isArray(item.labelIds)&&item.labelIds.includes("STARRED"))?1:0,hasAttachments?1:0,JSON.stringify({provider:"GMAIL",labelIds:item.labelIds||[],historyId:text(item.historyId)}),ts,id,tenant];
  if(existing?.id){
    await c.env.DB.prepare("UPDATE mail_messages SET thread_id=?,folder_id=?,internet_message_id=?,direction=?,sender_email=?,sender_name=?,subject=?,body_text=?,body_html=?,sent_at=?,received_at=?,is_read=?,is_flagged=?,has_attachments=?,provider_metadata=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(...values).run();
  }else{
    await c.env.DB.prepare("INSERT INTO mail_messages(id,main_company_slug,account_id,thread_id,folder_id,provider_message_id,internet_message_id,direction,sender_email,sender_name,subject,body_text,body_html,sent_at,received_at,is_read,is_flagged,has_attachments,provider_metadata,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(id,tenant,account.id,threadId||null,folder.id||null,providerMessageId,headers["MESSAGE-ID"]||null,actualDirection,from.email||null,from.name||null,headers.SUBJECT||null,bodies.plain||text(item.snippet)||null,bodies.html||null,actualDirection==="OUTGOING"?stamp:null,actualDirection==="INCOMING"?stamp:null,(Array.isArray(item.labelIds)&&item.labelIds.includes("UNREAD"))?0:1,(Array.isArray(item.labelIds)&&item.labelIds.includes("STARRED"))?1:0,hasAttachments?1:0,JSON.stringify({provider:"GMAIL",labelIds:item.labelIds||[],historyId:text(item.historyId)}),ts,ts).run();
  }
  const recipientWrites:any[]=[c.env.DB.prepare("DELETE FROM mail_recipients WHERE main_company_slug=? AND message_id=?").bind(tenant,id)];
  for(const [kind,value] of [["TO",headers.TO],["CC",headers.CC],["BCC",headers.BCC]] as any){
    for(const recipient of splitAddresses(value))recipientWrites.push(c.env.DB.prepare("INSERT INTO mail_recipients(id,main_company_slug,message_id,recipient_type,email_address,display_name,created_at) VALUES(?,?,?,?,?,?,?)")
      .bind(crypto.randomUUID(),tenant,id,kind,recipient.email,recipient.name||null,ts));
  }
  await c.env.DB.batch(recipientWrites);
  // The same message may appear under multiple Gmail labels. Keep existing proof.
  const previous=(await c.env.DB.prepare("SELECT * FROM mail_attachments WHERE main_company_slug=? AND message_id=?")
    .bind(tenant,id).all<AnyRow>()).results||[];
  const oldByProvider=new Map(previous.map((row:any)=>[text(row.provider_attachment_id),row]));
  const seen=new Set<string>();
  const attachmentWrites:any[]=[];
  const attachmentParts:any[]=[];
  const partHeader=(part:any,name:string)=>{
    const wanted=upper(name);
    const row=(Array.isArray(part?.headers)?part.headers:[]).find((header:any)=>upper(header?.name)===wanted);
    return text(row?.value);
  };
  const collect=(part:any)=>{
    if(!part||typeof part!=="object")return;
    const attachmentId=text(part?.body?.attachmentId),inlineData=text(part?.body?.data),partId=text(part?.partId),contentId=partHeader(part,"Content-ID").replace(/^<|>$/g,""),disposition=partHeader(part,"Content-Disposition").toLowerCase();
    if((attachmentId||(inlineData&&partId))&&(text(part.filename)||contentId))attachmentParts.push({...part,_contentId:contentId,_isInline:disposition.includes("inline")||Boolean(contentId),_providerAttachmentId:attachmentId||(inlineData&&partId?`INLINE_PART:${partId}`:"")});
    for(const child of Array.isArray(part.parts)?part.parts:[])collect(child);
  };
  collect(item.payload||{});
  for(const part of attachmentParts){
    const providerId=text(part._providerAttachmentId),mime=text(part.mimeType)||"application/octet-stream",fallbackName=part._contentId?"inline-"+(text(part.partId)||providerId):"ek";
    const name=text(part.filename)||fallbackName,size=Number(part?.body?.size||0)||null,old=oldByProvider.get(providerId);
    seen.add(providerId);
    const metadata:any={provider:"GMAIL",partId:text(part.partId),inlineBodyData:Boolean(text(part?.body?.data))};
    if(old){
      let prior:any={};try{prior=JSON.parse(text(old.provider_metadata)||"{}");}catch{}
      const same=text(old.file_name)===name&&text(old.mime_type)===mime&&Number(old.size_bytes||0)===Number(size||0);
      metadata.reviewRequired=!same&&Boolean(old.file_asset_id);
      attachmentWrites.push(c.env.DB.prepare("UPDATE mail_attachments SET file_name=?,mime_type=?,size_bytes=?,is_inline=?,content_id=?,file_asset_id=?,provider_metadata=? WHERE id=? AND main_company_slug=?")
        .bind(name,mime,size,part._isInline?1:0,text(part._contentId)||null,same?old.file_asset_id:null,
          JSON.stringify({...prior,...metadata,removed:false}),old.id,tenant));
    }else{
      attachmentWrites.push(c.env.DB.prepare("INSERT INTO mail_attachments(id,main_company_slug,message_id,provider_attachment_id,file_asset_id,file_name,mime_type,size_bytes,is_inline,content_id,provider_metadata,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(crypto.randomUUID(),tenant,id,providerId,null,name,mime,size,part._isInline?1:0,text(part._contentId)||null,JSON.stringify(metadata),ts));
    }
  }
  for(const old of previous){
    if(seen.has(text(old.provider_attachment_id)))continue;
    let metadata:any={};try{metadata=JSON.parse(text(old.provider_metadata)||"{}");}catch{}
    attachmentWrites.push(c.env.DB.prepare("UPDATE mail_attachments SET provider_metadata=? WHERE id=? AND main_company_slug=?")
      .bind(JSON.stringify({...metadata,removed:true}),old.id,tenant));
  }
  if(attachmentWrites.length)await c.env.DB.batch(attachmentWrites);
}
function parseRecipients(raw:unknown){try{const v=typeof raw==="string"?JSON.parse(raw):raw;return v&&typeof v==="object"?v:{};}catch{return{};}}
function parseAttachments(raw:unknown){try{const v=typeof raw==="string"?JSON.parse(raw):raw;return Array.isArray(v)?v:[];}catch{return[];}}
function recipientEmails(value:any){return (Array.isArray(value)?value:[]).map((item:any)=>typeof item==="string"?item:text(item?.email||item?.address)).map(headerSafe).filter((email:string)=>email.includes("@"));}
function attachmentAssetId(value:any){return text(typeof value==="string"?value:value?.fileAssetId||value?.file_asset_id||value?.assetId||value?.id);}
function mimeBase64(bytes:Uint8Array){
  let raw="";
  for(let offset=0;offset<bytes.length;offset+=0x8000){
    const part=bytes.subarray(offset,Math.min(bytes.length,offset+0x8000));
    raw+=String.fromCharCode(...part);
  }
  return btoa(raw).replace(/.{1,76}/g,(chunk)=>chunk+"\r\n").trimEnd();
}
async function resolveDraftAttachments(c:any,tenant:string,refs:any[]){
  if(refs.length>10)throw Object.assign(new Error("Bir mailde en fazla 10 File Hub eki kullanılabilir."),{code:"MAIL_ATTACHMENT_COUNT_LIMIT",status:413});
  const resolved:any[]=[];let total=0;
  for(const ref of refs){
    const assetId=attachmentAssetId(ref);
    if(!assetId)throw Object.assign(new Error("Mail eki File Hub kimliği eksik."),{code:"MAIL_ATTACHMENT_REF_INVALID",status:422});
    const asset=await readFileHubAssetForMail(c,tenant,assetId,25*1024*1024);
    total+=Number(asset.sizeBytes||asset.bytes?.byteLength||0);
    if(total>25*1024*1024)throw Object.assign(new Error("Mail eklerinin toplamı 25 MB sınırını aşıyor."),{code:"MAIL_ATTACHMENTS_TOO_LARGE",status:413,totalBytes:total});
    resolved.push(asset);
  }
  return resolved;
}
function mimeMessage(account:AnyRow,draft:AnyRow,attachments:any[]=[],replyHeaders:string[]=[]){
  const recipients=parseRecipients(draft.recipients_json),to=recipientEmails(recipients.to),cc=recipientEmails(recipients.cc),bcc=recipientEmails(recipients.bcc);
  if(!to.length&&!cc.length&&!bcc.length)throw Object.assign(new Error("En az bir alıcı gereklidir."),{code:"RECIPIENT_REQUIRED"});
  const subject=headerSafe(draft.subject),content=text(draft.body_html||draft.body_text),isHtml=Boolean(text(draft.body_html));
  const lines=[`From: ${headerSafe(account.email_address)}`,`To: ${to.join(", ")}`];
  if(cc.length)lines.push(`Cc: ${cc.join(", ")}`);if(bcc.length)lines.push(`Bcc: ${bcc.join(", ")}`);
  lines.push(`Subject: ${subject}`,"MIME-Version: 1.0",...replyHeaders);
  if(!attachments.length){
    lines.push(`Content-Type: ${isHtml?"text/html":"text/plain"}; charset=UTF-8`,"Content-Transfer-Encoding: 8bit","",content);
    return b64url(new TextEncoder().encode(lines.join("\r\n")));
  }
  const boundary="=_KYERP_"+crypto.randomUUID().replace(/-/g,"");
  lines.push(`Content-Type: multipart/mixed; boundary="${boundary}"`,"",`--${boundary}`,`Content-Type: ${isHtml?"text/html":"text/plain"}; charset=UTF-8`,"Content-Transfer-Encoding: 8bit","",content);
  for(const asset of attachments){
    const encoded=encodeURIComponent(text(asset.fileName)||"ek");
    lines.push("",`--${boundary}`,`Content-Type: ${text(asset.mimeType)||"application/octet-stream"}; name*=UTF-8''${encoded}`,"Content-Transfer-Encoding: base64",`Content-Disposition: attachment; filename*=UTF-8''${encoded}`,"",mimeBase64(asset.bytes));
  }
  lines.push("",`--${boundary}--`,"");
  return b64url(new TextEncoder().encode(lines.join("\r\n")));
}



async function writeGmailHistoryCursor(c:any,tenant:string,accountId:string,folderId:string,state:any){
  const ts=nowIso();
  await c.env.DB.prepare(
    "INSERT INTO mail_sync_cursors(id,main_company_slug,account_id,folder_id,cursor_type,cursor_value,last_sync_at,last_success_at,last_error,updated_at) "+
    "VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(main_company_slug,account_id,folder_id,cursor_type) "+
    "DO UPDATE SET cursor_value=excluded.cursor_value,last_sync_at=excluded.last_sync_at,last_success_at=excluded.last_success_at,last_error=excluded.last_error,updated_at=excluded.updated_at"
  ).bind(crypto.randomUUID(),tenant,accountId,folderId,"GMAIL_HISTORY",JSON.stringify(state),ts,ts,"",ts).run();
}
async function ensureGmailHistoryBaseline(c:any,tenant:string,account:AnyRow,folderId:string,token:string){
  const row=await c.env.DB.prepare(
    "SELECT * FROM mail_sync_cursors WHERE main_company_slug=? AND account_id=? AND cursor_type='GMAIL_HISTORY' LIMIT 1"
  ).bind(tenant,account.id).first<AnyRow>();
  if(row){
    const state=gmailHistoryCursor(row.cursor_value);
    if(!state.historyId)throw Object.assign(new Error("Geçmiş senkron imleci doğrulanamadı."),{code:"GMAIL_HISTORY_CURSOR_INVALID"});
    return {row,state};
  }
  // Capture the mailbox history point BEFORE the remaining pages are read.
  // New mail arriving mid-backfill will be replayed after the archive completes.
  const profile=(await googleJson(GMAIL+"/profile",token)).payload;
  const historyId=text(profile.historyId);
  if(!/^[0-9]+$/.test(historyId))throw Object.assign(new Error("Gmail historyId alınamadı."),{code:"GMAIL_HISTORY_BASELINE_MISSING"});
  const state=gmailHistoryCursor({historyId});
  await writeGmailHistoryCursor(c,tenant,text(account.id),folderId,state);
  return {row:{folder_id:folderId},state};
}
async function syncGmailHistoryChanges(c:any,tenant:string,account:AnyRow,token:string,
  history:any,folderMap:Map<string,AnyRow>){
  const folderId=text(history.row?.folder_id);
  if(!folderId)return {count:0,pending:false,mode:"NO_FOLDERS"};
  let state=history.state;
  if(!state.pending.length){
    const url=new URL(GMAIL+"/history");
    url.searchParams.set("startHistoryId",state.historyId);
    url.searchParams.set("maxResults","3");
    if(state.pageToken)url.searchParams.set("pageToken",state.pageToken);
    let payload:any;
    try{payload=(await googleJson(url.toString(),token)).payload;}
    catch(error:any){
      if(Number(error?.status)!==404)throw error;
      // Gmail discards old history. Rebuild from actual provider pages without
      // deleting old message or attachment records, as Google recommends.
      const profile=(await googleJson(GMAIL+"/profile",token)).payload;
      const newHistoryId=text(profile.historyId);
      if(!/^[0-9]+$/.test(newHistoryId))throw error;
      const newState=gmailHistoryCursor({historyId:newHistoryId});
      const ts=nowIso();
      await c.env.DB.prepare(
        "UPDATE mail_sync_cursors SET cursor_value='',last_success_at=NULL,last_error='',updated_at=? "+
        "WHERE main_company_slug=? AND account_id=? AND cursor_type='GMAIL_PAGE'"
      ).bind(ts,tenant,account.id).run();
      await writeGmailHistoryCursor(c,tenant,text(account.id),folderId,newState);
      return {count:0,pending:true,mode:"FULL_RESCAN_HISTORY_EXPIRED"};
    }
    state=gmailHistoryQueuePage(state,payload);
    await writeGmailHistoryCursor(c,tenant,text(account.id),folderId,state);
  }
  if(!state.pending.length){
    const final=gmailHistoryAdvance(state,0);
    await writeGmailHistoryCursor(c,tenant,text(account.id),folderId,final);
    return {count:0,pending:Boolean(final.pageToken),mode:"HISTORY_NO_NEW_MESSAGES"};
  }
  let count=0,processed=0;
  for(const id of state.pending.slice(0,3)){
    let message:any;
    try{message=(await googleJson(GMAIL+"/messages/"+encodeURIComponent(id)+"?format=full",token)).payload;}
    catch(error:any){
      // A message may be permanently deleted after the history event.
      if(Number(error?.status)===404){processed++;continue;}
      throw error;
    }
    const labels=Array.isArray(message.labelIds)?message.labelIds:[];
    const primary=gmailCanonicalLabel(labels,"INBOX",folderMap.keys());
    const folder=folderMap.get(primary)||folderMap.get("INBOX")||folderMap.values().next().value;
    if(!folder)throw Object.assign(new Error("Gmail klasörü bulunamadı."),{code:"GMAIL_FOLDER_MISSING"});
    await persistMessage(c,tenant,account,folder,message,"AUTO");
    processed++;count++;
  }
  state=gmailHistoryAdvance(state,processed);
  await writeGmailHistoryCursor(c,tenant,text(account.id),folderId,state);
  return {count,pending:Boolean(state.pending.length||state.pageToken),mode:"HISTORY_DELTA"};
}

// One canonical page engine for manual clicks and the existing Worker cron.
// The account is already tenant-scoped and authorized by its caller.
async function syncGmailAccountStep(c:any,tenant:string,account:AnyRow,actorId="",onStage:((stage:string)=>void)=()=>{}){
    onStage("GMAIL_TOKEN");
    const token=(await usableToken(c,tenant,account)).text;
    onStage("GMAIL_LABELS");
    const labelPayload=(await googleJson(GMAIL+"/labels",token)).payload;
    const labels=Array.isArray(labelPayload.labels)?labelPayload.labels:[];
    const folderMap=new Map<string,AnyRow>();
    const typeOf=(id:string)=>({INBOX:"INBOX",SENT:"SENT",DRAFT:"DRAFTS",SPAM:"JUNK",TRASH:"TRASH",STARRED:"STARRED",IMPORTANT:"IMPORTANT"}[id]||"CUSTOM");
    onStage("FOLDER_DISCOVERY");
    const saved=(await c.env.DB.prepare("SELECT * FROM mail_folders WHERE main_company_slug=? AND account_id=?").bind(tenant,account.id).all<AnyRow>()).results||[];
    const savedByProvider=new Map(saved.map((row:any)=>[text(row.provider_folder_id),row]));
    const folderWrites:any[]=[];
    for(const label of labels){
      const id=text(label.id);if(!id)continue;
      const name=text(label.name)||id,type=typeOf(id),old=savedByProvider.get(id);
      if(old){
        folderMap.set(id,{...old,name,folder_type:type});
        if(text(old.name)!==name||text(old.folder_type)!==type)
          folderWrites.push(c.env.DB.prepare("UPDATE mail_folders SET name=?,folder_type=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(name,type,nowIso(),old.id,tenant));
      }else{
        const newId=crypto.randomUUID(),ts=nowIso();
        folderWrites.push(c.env.DB.prepare("INSERT INTO mail_folders(id,main_company_slug,account_id,provider_folder_id,parent_folder_id,folder_type,name,sync_enabled,provider_metadata,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
          .bind(newId,tenant,account.id,id,null,type,name,1,JSON.stringify({provider:"GMAIL"}),ts,ts));
        folderMap.set(id,{id:newId,provider_folder_id:id,name,folder_type:type,sync_enabled:1});
      }
    }
    // D1.batch uses one invocation subrequest rather than one per label.
    if(folderWrites.length)await c.env.DB.batch(folderWrites);
    // Only rows belonging to an enabled, currently discoverable Gmail label are scanned.
    // Previously linked folders are never deleted or relabeled without explicit consent.
    const folderRows=await c.env.DB.prepare(
      "SELECT f.*,s.cursor_value page_cursor,s.last_success_at page_success,s.last_error page_error,s.last_sync_at page_last_sync "+
      "FROM mail_folders f LEFT JOIN mail_sync_cursors s ON s.main_company_slug=f.main_company_slug AND s.account_id=f.account_id "+
      "AND s.folder_id=f.id AND s.cursor_type='GMAIL_PAGE' WHERE f.main_company_slug=? AND f.account_id=? AND f.sync_enabled=1"
    ).bind(tenant,account.id).all<AnyRow>();
    const enabled=(folderRows.results||[]).filter((row:any)=>folderMap.has(text(row.provider_folder_id)));
    // Baseline is tenant-bound and never obtained from the Google Drive account.
    const gmailHistory=enabled.length
      ?await ensureGmailHistoryBaseline(c,tenant,account,text(enabled[0].id),token)
      :null;
    const rank=(row:any)=>({INBOX:0,SENT:1,DRAFTS:2,CUSTOM:3,STARRED:4,IMPORTANT:5,JUNK:6,TRASH:7}[upper(row.folder_type)]??8);
    const todo=enabled.filter((row:any)=>text(row.page_cursor)!=="DONE")
      .sort((a:any,b:any)=>{
        // Finish new folders early without starving partially paginated folders.
        const aFirst=text(a.page_last_sync)?1:0,bFirst=text(b.page_last_sync)?1:0;
        return aFirst-bFirst||rank(a)-rank(b)||text(a.page_last_sync).localeCompare(text(b.page_last_sync));
      }).slice(0,GMAIL_FOLDERS_PER_PASS);
    onStage("GMAIL_PAGES");
    const summary:any[]=[];let total=0,successfulFolders=0;
    for(const folder of todo){
      const labelId=text(folder.provider_folder_id),previous=text(folder.page_cursor);
      const pageToken=gmailReadPageToken(previous);
      const url=new URL(GMAIL+"/messages");
      url.searchParams.set("maxResults",String(GMAIL_PAGE_SIZE));
      url.searchParams.set("labelIds",labelId);
      if(["SPAM","TRASH"].includes(labelId))url.searchParams.set("includeSpamTrash","true");
      if(pageToken)url.searchParams.set("pageToken",pageToken);
      let count=0,failed=0,nextPageToken="",errorText="",safeErrorCode="";const failures:any[]=[];
      try{
        const list=(await googleJson(url.toString(),token)).payload;
        nextPageToken=text(list.nextPageToken);
        for(const item of Array.isArray(list.messages)?list.messages:[]){
          try{
            const full=(await googleJson(GMAIL+"/messages/"+encodeURIComponent(text(item.id))+"?format=full",token)).payload;
            const primary=gmailCanonicalLabel(full.labelIds,labelId,folderMap.keys());
            await persistMessage(c,tenant,account,folderMap.get(primary)||folder,full,"AUTO");
            count++;
          }catch(error:any){
            failed++;safeErrorCode=gmailSafeFailure(error);
            if(failures.length<5)failures.push({code:safeErrorCode});
          }
        }
      }catch(error:any){
        failed++;safeErrorCode=gmailSafeFailure(error);errorText="Gmail sağlayıcı sayfası okunamadı.";
      }
      const pageState=gmailSyncPageState(previous,nextPageToken,failed);
      const done=pageState.complete,checkpoint=pageState.cursor;
      const ts=nowIso(),lastError=failed?(errorText?"GMAIL_PAGE_REQUEST_FAILED":"GMAIL_MESSAGE_PERSIST_FAILED"):"";
      onStage("CURSOR_CHECKPOINT");
      await c.env.DB.prepare("INSERT INTO mail_sync_cursors(id,main_company_slug,account_id,folder_id,cursor_type,cursor_value,last_sync_at,last_success_at,last_error,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(main_company_slug,account_id,folder_id,cursor_type) DO UPDATE SET cursor_value=excluded.cursor_value,last_sync_at=excluded.last_sync_at,last_success_at=excluded.last_success_at,last_error=excluded.last_error,updated_at=excluded.updated_at")
        .bind(crypto.randomUUID(),tenant,account.id,folder.id,"GMAIL_PAGE",checkpoint,ts,done?ts:null,done?"":lastError,ts).run();
      if(done)successfulFolders++;
      total+=count;
      onStage("GMAIL_PAGES");
      summary.push({folder:folder.folder_type||typeOf(labelId),name:folder.name,count,failed,ok:failed===0,completed:done,pending:Boolean(nextPageToken)||!done,failures,...(failed?{errorCode:safeErrorCode||"GMAIL_MESSAGE_PERSIST_FAILED"}:{})});
    }
    onStage("SYNC_SUMMARY");
    // A 200/207 result is based on *all enabled provider labels*, not only the first INBOX/SENT page.
    const finished=(await c.env.DB.prepare(
      "SELECT COUNT(*) n FROM mail_folders f JOIN mail_sync_cursors s ON s.main_company_slug=f.main_company_slug AND s.account_id=f.account_id "+
      "AND s.folder_id=f.id AND s.cursor_type='GMAIL_PAGE' WHERE f.main_company_slug=? AND f.account_id=? AND f.sync_enabled=1 "+
      "AND s.cursor_value='DONE' AND s.last_success_at IS NOT NULL AND TRIM(COALESCE(s.last_error,''))=''"
    ).bind(tenant,account.id).first<AnyRow>())?.n;
    let completedFolders=Number(finished||0),totalFolders=enabled.length;
    let partial=completedFolders!==totalFolders||summary.some(r=>!r.ok);
    // Only when all initial folder pages are complete do we consume Gmail
    // changes made since the pre-backfill history baseline.
    let historyMode="INITIAL_ARCHIVE";
    if(!partial&&gmailHistory){
      onStage("GMAIL_HISTORY");
      const delta=await syncGmailHistoryChanges(c,tenant,account,token,gmailHistory,folderMap);
      historyMode=delta.mode;total+=delta.count;
      if(delta.mode==="FULL_RESCAN_HISTORY_EXPIRED"){
        completedFolders=0;partial=true;
      }else if(delta.pending)partial=true;
    }
    await audit(c,tenant,actorId,text(account.id),"MAIL_GOOGLE_SYNC",{summary,partial,total,successfulFolders,discoveredLabels:labels.length,completedFolders,totalFolders,historyMode});
    const fatal=partial&&successfulFolders===0&&total===0&&summary.some(r=>!r.ok);
    return {accountId:account.id,partial,total,folders:summary,completedFolders,totalFolders,historyMode,
      discoveredFolders:labels.length,fatal,
      warning:partial?"Gmail arşivi kaldığı yerden otomatik taranıyor.":"Gmail arşiv taraması tamamlandı."};

}

export async function runGmailMailScheduledSync(env:Cloudflare.Env){
  // Existing */5 cron; no additional scheduled service. Each tick scans
  // at most one approved Gmail account and ONE bounded 3-message page.
  // The free-tier D1 limit is 50 queries per Worker invocation.
  const ready=gmailOAuthClientReadiness(env);
  if(!ready.configured)return {processed:0,accountCount:0,reason:"GMAIL_CONFIG_UNAVAILABLE"};
  const cutoff=new Date(Date.now()-15*60*1000).toISOString();
  const account=await env.DB.prepare(
    "SELECT a.* FROM mail_accounts a WHERE a.provider_type='GMAIL' AND a.status='ACTIVE' "+
    "AND a.approval_status='APPROVED' AND a.provider_connected=1 "+
    "AND NOT EXISTS (SELECT 1 FROM mail_sync_cursors s WHERE s.main_company_slug=a.main_company_slug "+
    "AND s.account_id=a.id AND s.cursor_type='GMAIL_CRON' AND s.last_sync_at>? "+
    "AND COALESCE(s.last_error,'')<>'') "+
    "ORDER BY COALESCE((SELECT s.last_sync_at FROM mail_sync_cursors s "+
    "WHERE s.main_company_slug=a.main_company_slug AND s.account_id=a.id "+
    "AND s.cursor_type='GMAIL_CRON' LIMIT 1),'') ASC LIMIT 1"
  ).bind(cutoff).first<AnyRow>();
  if(!account)return {processed:0,accountCount:0};
  const tenant=text(account.main_company_slug);
  // No user credential, mail, email address or OAuth token is logged or returned.
  const c={env,req:{header:()=>""}};
  const firstFolder=await env.DB.prepare(
    "SELECT id FROM mail_folders WHERE main_company_slug=? AND account_id=? AND sync_enabled=1 ORDER BY id LIMIT 1"
  ).bind(tenant,account.id).first<AnyRow>();
  const record=async(code:string,progress:AnyRow={})=>{
    // First OAuth sync may discover its folders only inside syncGmailAccountStep.
    const folderId=text(firstFolder?.id)||text((await env.DB.prepare(
      "SELECT id FROM mail_folders WHERE main_company_slug=? AND account_id=? AND sync_enabled=1 ORDER BY id LIMIT 1"
    ).bind(tenant,account.id).first<AnyRow>())?.id);
    if(!folderId)return;
    const ts=nowIso();
    await env.DB.prepare(
      "INSERT INTO mail_sync_cursors(id,main_company_slug,account_id,folder_id,cursor_type,cursor_value,last_sync_at,last_success_at,last_error,updated_at) "+
      "VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(main_company_slug,account_id,folder_id,cursor_type) "+
      "DO UPDATE SET cursor_value=excluded.cursor_value,last_sync_at=excluded.last_sync_at,last_error=excluded.last_error,updated_at=excluded.updated_at"
    ).bind(crypto.randomUUID(),tenant,account.id,folderId,"GMAIL_CRON",JSON.stringify({state:code?"ERROR":"OK",reason:code||"",...progress}),ts,code?null:ts,code,ts).run();
  };
  let stage="GMAIL_TOKEN";
  try{
    let processed=0,completed=0,total=0,steps=0,partial=true,lastFolder="";
    for(let i=0;i<1;i++){
      const result=await syncGmailAccountStep(c,tenant,account,"",(value)=>{stage=gmailSafeStage(value);});
      steps++;processed+=Number(result.total||0);
      completed=result.completedFolders;total=result.totalFolders;partial=result.partial;
      lastFolder=text(result.folders?.[0]?.name)||lastFolder;
      if(result.folders.some((folder:any)=>!folder.ok)){
        const reason=text(result.folders.find((folder:any)=>!folder.ok)?.errorCode)||"GMAIL_PAGE_FAILED";
        await record(reason,{processed,completed,total,lastFolder,stage});
        return {accountCount:1,processed,steps,completed,total,partial:true,failed:true,reason};
      }
      if(!partial||!result.folders.length)break;
      if(Number(result.total||0)===0&&!result.folders.some((folder:any)=>folder.completed))break;
    }
    await record("",{processed,completed,total,lastFolder,stage});
    return {accountCount:1,processed,steps,completed,total,partial};
  }catch(error:any){
    // Secure failure classification; no provider messages, credentials, IDs or
    // email addresses leak to the company mail account status.
    const reason=gmailSafeFailure(error);
    await record(reason,{stage:gmailSafeStage(stage)}).catch(()=>{});
    return {accountCount:1,processed:0,failed:true,reason};
  }
}

export function registerGoogleMailRoutes(app:any){
  app.post("/api/mail/accounts/:id/oauth/google/start",async(c:any)=>{
    const body=await bodyOf(c),a:any=await currentAccess(c,body);if(a.error)return a.error;const{current,tenant}=a;
    if(!perm(current,"canCreate"))return c.json(err("MAIL_CONNECT_FORBIDDEN","Mail hesabı bağlama yetkiniz yok."),403);
    const account=await accountForUser(c,current,tenant,text(c.req.param("id")));
    if(!account)return c.json(err("MAIL_ACCOUNT_FORBIDDEN","Mail hesabı bulunamadı veya erişim yok."),404);
    if(upper(account.provider_type)!=="GMAIL")return c.json(err("PROVIDER_MISMATCH","Bu hesap Gmail sağlayıcısına ait değil."),409);
    const cfg=clientConfig(c),state=randomToken(40),verifier=randomToken(64),challenge=b64url(await sha256Bytes(verifier)),sealed=await sealMailCredential(c,verifier),ts=nowIso();
    await c.env.DB.prepare("DELETE FROM mail_oauth_states WHERE expires_at<?").bind(ts).run();
    await c.env.DB.prepare("INSERT INTO mail_oauth_states(state_hash,main_company_slug,account_id,user_id,provider_type,code_verifier_ciphertext,code_verifier_nonce,return_path,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .bind(await sha256Hex(state),tenant,account.id,text(current.id),"GMAIL",sealed.ciphertext,sealed.nonce,APP_RETURN,new Date(Date.now()+10*60*1000).toISOString(),ts).run();
    const qs=new URLSearchParams({client_id:cfg.clientId,response_type:"code",redirect_uri:CALLBACK,scope:SCOPES,state,code_challenge:challenge,code_challenge_method:"S256",access_type:"offline",include_granted_scopes:"true",prompt:"consent"});
    await audit(c,tenant,text(current.id),text(account.id),"MAIL_GOOGLE_OAUTH_STARTED",{});
    return c.json({ok:true,data:{authorizeUrl:AUTHORIZE+"?"+qs.toString(),expiresAt:new Date(Date.now()+10*60*1000).toISOString()}});
  });

  app.get("/api/auth/mail/oauth/google/callback",async(c:any)=>{
    const state=text(c.req.query("state")),code=text(c.req.query("code")),providerError=text(c.req.query("error")),providerDescription=text(c.req.query("error_description"));
    const fail=(_message:string,codeValue="GOOGLE_OAUTH_FAILED")=>{
      // Only a finite error code goes into the browser redirect URL. Provider
      // error descriptions, token payloads and user data must never be exposed.
      const approved=new Set(["GOOGLE_OAUTH_DENIED","GOOGLE_OAUTH_FAILED","GOOGLE_OAUTH_STATE_INVALID","GOOGLE_OAUTH_CODE_INVALID",
        "GOOGLE_ACCOUNT_MISMATCH","GOOGLE_REFRESH_TOKEN_MISSING","GOOGLE_TOKEN_FAILED","GOOGLE_OAUTH_CLIENT_INVALID",
        "GOOGLE_IDENTITY_FAILED","GOOGLE_GMAIL_API_DISABLED","GOOGLE_GMAIL_FAILED","GMAIL_CREDENTIAL_SAVE_FAILED",
        "GMAIL_ACCOUNT_UPDATE_FAILED","GOOGLE_MAIL_CONFIG_MISSING"]);
      const safe=approved.has(codeValue)?codeValue:"GOOGLE_OAUTH_FAILED";
      return c.redirect(APP_RETURN+"?mailProvider=GMAIL&mailError="+encodeURIComponent(safe),302);
    };
    if(providerError)return fail(providerDescription||providerError,"GOOGLE_OAUTH_DENIED");
    if(!state||!code)return fail("OAuth state veya code eksik.");
    const stateHash=await sha256Hex(state),row=await c.env.DB.prepare("SELECT s.*,a.email_address,a.account_type,a.approval_status,a.provider_type FROM mail_oauth_states s JOIN mail_accounts a ON a.id=s.account_id AND a.main_company_slug=s.main_company_slug WHERE s.state_hash=? AND s.provider_type=? AND a.provider_type=? LIMIT 1").bind(stateHash,"GMAIL","GMAIL").first<AnyRow>();
    if(!row||Date.parse(text(row.expires_at))<=Date.now())return fail("OAuth state geçersiz veya süresi dolmuş.","GOOGLE_OAUTH_STATE_INVALID");
    const consumed=await c.env.DB.prepare("DELETE FROM mail_oauth_states WHERE state_hash=? AND provider_type=? AND expires_at>?").bind(stateHash,"GMAIL",nowIso()).run();
    if(Number(consumed.meta?.changes||0)!==1)return fail("OAuth state kullanılmış veya süresi dolmuş.","GOOGLE_OAUTH_STATE_INVALID");
    let stage="CODE_EXCHANGE";
    try{
      const verifier=await openMailCredential(c,{ciphertext:text(row.code_verifier_ciphertext),nonce:text(row.code_verifier_nonce)}),cfg=clientConfig(c);
      const payload=await tokenPost(c,{grant_type:"authorization_code",code,redirect_uri:CALLBACK,code_verifier:verifier});
      stage="GOOGLE_IDENTITY";
      const accessToken=text(payload.access_token),profile=(await googleJson(USERINFO,accessToken)).payload,connectedEmail=text(profile.email).toLowerCase(),mailbox=text(row.email_address).toLowerCase();
      if(!connectedEmail||connectedEmail!==mailbox)return fail("Seçilen Google hesabı talep edilen posta kutusuyla eşleşmiyor.","GOOGLE_ACCOUNT_MISMATCH");
      // Consent alone is insufficient: without an offline refresh grant the
      // next scheduled token expiry would immediately break this connection.
      // Reject before overwriting any existing encrypted working credential.
      if(!text(payload.refresh_token))return fail("Google kalıcı yenileme izni vermedi. Hesap yetkisini Google ekranından tekrar onaylayın.","GOOGLE_REFRESH_TOKEN_MISSING");
      stage="GMAIL_PROFILE";
      await googleJson(GMAIL+"/profile",accessToken);
      const cred={accessToken,refreshToken:text(payload.refresh_token),expiresAt:new Date(Date.now()+Math.max(60,Number(payload.expires_in||3600))*1000).toISOString(),scope:text(payload.scope)||SCOPES,tokenType:text(payload.token_type)||"Bearer",connectedUserId:text(profile.sub)||connectedEmail,connectedEmail,mailboxAddress:mailbox};
      stage="CREDENTIAL_SAVE";
      await saveCredential(c,text(row.main_company_slug),text(row.account_id),cred,{provider:"GMAIL",connectedEmail,mailboxAddress:mailbox});
      stage="ACCOUNT_UPDATE";
      const ts=nowIso(),active=upper(row.approval_status)==="APPROVED";
      await c.env.DB.prepare("UPDATE mail_accounts SET provider_connected=1,provider_account_id=?,status=?,updated_at=? WHERE id=? AND main_company_slug=?")
        .bind(text(profile.sub)||connectedEmail,active?"ACTIVE":"PENDING",ts,row.account_id,row.main_company_slug).run();
      return c.redirect(APP_RETURN+"?mailProvider=GMAIL&mailConnected=1&accountId="+encodeURIComponent(text(row.account_id)),302);
    }catch(error:any){
      const providerCode=text(error?.code);
      const oauthReason=text(error?.providerCode);
      const safeCode=stage==="CODE_EXCHANGE"&&["invalid_client","unauthorized_client"].includes(oauthReason)
        ?"GOOGLE_OAUTH_CLIENT_INVALID"
        :stage==="CODE_EXCHANGE"&&oauthReason==="invalid_grant"?"GOOGLE_OAUTH_CODE_INVALID"
        :stage==="GOOGLE_IDENTITY"?"GOOGLE_IDENTITY_FAILED"
        :stage==="GMAIL_PROFILE"?(providerCode==="GOOGLE_GMAIL_API_DISABLED"?"GOOGLE_GMAIL_API_DISABLED":"GOOGLE_GMAIL_FAILED")
        :stage==="CREDENTIAL_SAVE"?"GMAIL_CREDENTIAL_SAVE_FAILED"
        :stage==="ACCOUNT_UPDATE"?"GMAIL_ACCOUNT_UPDATE_FAILED"
        :providerCode||"GOOGLE_OAUTH_FAILED";
      console.error(JSON.stringify({code:"GMAIL_OAUTH_CALLBACK_FAILURE",stage,reason:safeCode}));
      return fail("",safeCode);
    }
  });

  app.post("/api/mail/accounts/:id/sync/google",async(c:any)=>{
    let stage="AUTHORIZATION";
    try{
    const body=await bodyOf(c),a:any=await currentAccess(c,body);if(a.error)return a.error;const{current,tenant}=a;
    if(!perm(current,"canView"))return c.json(err("MAIL_SYNC_FORBIDDEN","Mail senkronizasyon yetkiniz yok."),403);
    const account=await accountForUser(c,current,tenant,text(c.req.param("id")));
    if(!account)return c.json(err("MAIL_ACCOUNT_FORBIDDEN","Mail hesabı bulunamadı veya erişim yok."),404);
    if(upper(account.provider_type)!=="GMAIL"||!account.provider_connected)return c.json(err("MAIL_REAUTH_REQUIRED","Gmail hesabı bağlı değil."),409);

    const result=await syncGmailAccountStep(c,tenant,account,text(current.id),(value)=>{stage=value;});
    if(result.fatal)return c.json(err("MAIL_SYNC_FAILED","Gmail posta kutusu senkronize edilemedi.",{folders:result.folders}),502);
    return c.json({ok:true,data:result},result.partial?207:200);
    }catch(error:any){
      const providerCode=text(error?.code)||"UNEXPECTED",upstreamStatus=Number(error?.status||0);
      const reauth=providerCode==="MAIL_REAUTH_REQUIRED";
      const providerSetup=providerCode==="GOOGLE_MAIL_CONFIG_MISSING"||
        (providerCode==="GOOGLE_TOKEN_FAILED"&&["invalid_client","unauthorized_client"].includes(text(error?.providerCode)));
      const rateLimited=upstreamStatus===429;
      // No OAuth secrets, raw Gmail payloads, addresses, or message bodies in logs.
      console.error(JSON.stringify({code:"GMAIL_SYNC_STAGE_FAILURE",stage,providerCode}));
      const code=reauth?"GMAIL_REAUTH_REQUIRED":providerSetup?"GMAIL_PROVIDER_CONFIG_REQUIRED":rateLimited?"GMAIL_RATE_LIMITED":"GMAIL_SYNC_STEP_FAILED";
      const message=reauth?"Gmail bağlantısının yenileme izni geçersiz. Aynı hesaptaki Yeniden Bağla düğmesiyle Google iznini tekrar onaylayın.":providerSetup?"Gmail sağlayıcısının OAuth uygulama ayarları kontrol edilmeli; hesabı silmeyin."
        :rateLimited?"Gmail istek limiti doldu; ilerleme korunuyor."
        :"Gmail senkronizasyonu "+stage+" aşamasında durdu; mevcut hesap ve ilerleme korunuyor.";
      return c.json(err(code,message,{stage}),reauth?409:rateLimited?429:503);
    }
  });

  app.post("/api/mail/accounts/:id/folders/:folderId/sync/google",async(c:any)=>{
    const body=await bodyOf(c),a:any=await currentAccess(c,body);if(a.error)return a.error;const{current,tenant}=a;
    const account=await accountForUser(c,current,tenant,text(c.req.param("id")));if(!account)return c.json(err("MAIL_ACCOUNT_FORBIDDEN","Mail hesabı bulunamadı veya erişim yok."),404);
    if(upper(account.provider_type)!=="GMAIL"||!account.provider_connected)return c.json(err("MAIL_REAUTH_REQUIRED","Gmail hesabı bağlı değil."),409);
    const folder=await c.env.DB.prepare("SELECT * FROM mail_folders WHERE id=? AND account_id=? AND main_company_slug=? LIMIT 1").bind(text(c.req.param("folderId")),account.id,tenant).first<AnyRow>();
    if(!folder)return c.json(err("MAIL_FOLDER_NOT_FOUND","Posta klasörü bulunamadı."),404);
    const quick=body.quick===true||body.quick===1||body.quick==="1",maxResults=quick?20:100;
    const token=(await usableToken(c,tenant,account)).text,labelId=text(folder.provider_folder_id),list=(await googleJson(GMAIL+"/messages?maxResults="+maxResults+"&labelIds="+encodeURIComponent(labelId),token)).payload;
    let count=0,failed=0;const failures:any[]=[];
    for(const item of Array.isArray(list.messages)?list.messages:[]){
      try{
        const full=(await googleJson(GMAIL+"/messages/"+encodeURIComponent(text(item.id))+"?format=full",token)).payload;
        const known=Array.isArray(full.labelIds)?full.labelIds:[];
        const canonical=gmailCanonicalLabel(known,labelId,known);
        const kind=({INBOX:"INBOX",SENT:"SENT",DRAFT:"DRAFTS",SPAM:"JUNK",TRASH:"TRASH"} as any)[canonical]||"CUSTOM";
        const destination=canonical===labelId?folder:await ensureFolder(c,tenant,text(account.id),canonical,canonical,kind);
        await persistMessage(c,tenant,account,destination,full,canonical==="SENT"?"OUTGOING":"AUTO");count++;
      }catch(error:any){
        failed++;
        if(failures.length<5)failures.push({providerMessageId:text(item?.id),error:text(error?.message)||"Mesaj işlenemedi."});
      }
    }
    return c.json({ok:true,data:{accountId:account.id,folderId:folder.id,count,failed,partial:failed>0,quick,maxResults,failures,warning:failed?String(failed)+" mesaj atlandı; diğer kayıtlar güncellendi.":""}},failed?207:200);
  });

  app.post("/api/mail/messages/:id/action/google",async(c:any)=>{
    const body=await bodyOf(c),a:any=await currentAccess(c,body);if(a.error)return a.error;const{current,tenant}=a,messageId=text(c.req.param("id"));
    if(!perm(current,"canView"))return c.json(err("MAIL_UPDATE_FORBIDDEN","Mail işlemi yetkiniz yok."),403);
    const row=await c.env.DB.prepare("SELECT m.*,a.provider_type,a.provider_connected,a.email_address,f.folder_type current_folder_type,f.provider_folder_id current_provider_folder_id FROM mail_messages m JOIN mail_accounts a ON a.id=m.account_id AND a.main_company_slug=m.main_company_slug LEFT JOIN mail_folders f ON f.id=m.folder_id AND f.main_company_slug=m.main_company_slug WHERE m.id=? AND m.main_company_slug=? LIMIT 1").bind(messageId,tenant).first<AnyRow>();
    if(!row)return c.json(err("MAIL_MESSAGE_NOT_FOUND","Mail bulunamadı."),404);
    const account=await accountForUser(c,current,tenant,text(row.account_id));if(!account)return c.json(err("MAIL_ACCOUNT_FORBIDDEN","Bu posta kutusuna erişim yok."),403);
    if(upper(row.provider_type)!=="GMAIL"||!row.provider_connected)return c.json(err("MAIL_REAUTH_REQUIRED","Gmail hesabı bağlı değil."),409);
    const token=(await usableToken(c,tenant,account)).text,providerMessageId=text(row.provider_message_id),action=upper(body.action),ts=nowIso();
    if(!providerMessageId)return c.json(err("MAIL_PROVIDER_MESSAGE_ID_MISSING","Mail sağlayıcı kimliği bulunamadı; posta kutusunu yeniden senkronize edin."),409);
    const url=GMAIL+"/messages/"+encodeURIComponent(providerMessageId);
    const modify=async(addLabelIds:string[]=[],removeLabelIds:string[]=[])=>googleJson(url+"/modify",token,{method:"POST",body:JSON.stringify({addLabelIds,removeLabelIds})});
    if(action==="MARK_READ"||action==="MARK_UNREAD"){
      const isRead=action==="MARK_READ";await modify(isRead?[]:["UNREAD"],isRead?["UNREAD"]:[]);
      await c.env.DB.prepare("UPDATE mail_messages SET is_read=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(isRead?1:0,ts,messageId,tenant).run();
      return c.json({ok:true,data:{messageId,action,isRead}});
    }
    if(action==="FLAG"||action==="UNFLAG"){
      const flagged=action==="FLAG";await modify(flagged?["STARRED"]:[],flagged?[]:["STARRED"]);
      await c.env.DB.prepare("UPDATE mail_messages SET is_flagged=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(flagged?1:0,ts,messageId,tenant).run();
      return c.json({ok:true,data:{messageId,action,flagged}});
    }
    if(action==="ARCHIVE"){
      await modify([],["INBOX"]);
      await c.env.DB.prepare("UPDATE mail_messages SET folder_id=NULL,updated_at=? WHERE id=? AND main_company_slug=?").bind(ts,messageId,tenant).run();
      return c.json({ok:true,data:{messageId,action}});
    }
    if(action==="DELETE"){
      const target=await ensureFolder(c,tenant,text(row.account_id),"TRASH","Çöp Kutusu","TRASH");
      let providerLabels:string[]=[];
      try{const meta=JSON.parse(text(row.provider_metadata)||"{}");providerLabels=Array.isArray(meta?.labelIds)?meta.labelIds.map((value:any)=>upper(value)):[];}catch{}
      const alreadyInTrash=upper(row.current_folder_type)==="TRASH"||upper(row.current_provider_folder_id)==="TRASH"||providerLabels.includes("TRASH");
      if(alreadyInTrash){
        await c.env.DB.prepare("UPDATE mail_messages SET folder_id=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(text(target?.id)||null,ts,messageId,tenant).run();
        return c.json({ok:true,data:{messageId,action,folderId:text(target?.id)||null,alreadyInTrash:true}});
      }
      try{
        await googleJson(url+"/trash",token,{method:"POST",body:"{}"});
      }catch(error:any){
        const detail=text(error?.message)||"Gmail maili çöp kutusuna taşıyamadı.";
        return c.json(err("GOOGLE_TRASH_FAILED","Mail Gmail Çöp Kutusu'na taşınamadı. Tekrar deneyin.",{providerMessageId,detail}),502);
      }
      await c.env.DB.prepare("UPDATE mail_messages SET folder_id=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(text(target?.id)||null,ts,messageId,tenant).run();
      return c.json({ok:true,data:{messageId,action,folderId:text(target?.id)||null,alreadyInTrash:false}});
    }
    if(action==="MOVE"){
      const folderId=text(body.folderId),target=await c.env.DB.prepare("SELECT * FROM mail_folders WHERE id=? AND account_id=? AND main_company_slug=? LIMIT 1").bind(folderId,row.account_id,tenant).first<AnyRow>();
      if(!target)return c.json(err("MAIL_FOLDER_NOT_FOUND","Hedef posta klasörü bulunamadı."),404);
      const labelId=text(target.provider_folder_id);await modify([labelId],labelId==="INBOX"?[]:["INBOX"]);
      await c.env.DB.prepare("UPDATE mail_messages SET folder_id=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(target.id,ts,messageId,tenant).run();
      return c.json({ok:true,data:{messageId,action,folderId:target.id}});
    }
    return c.json(err("MAIL_ACTION_INVALID","Desteklenmeyen mail işlemi."),422);
  });

  app.get("/api/mail/messages/:messageId/attachments/:attachmentId/download/google",async(c:any)=>{
    const a:any=await currentAccess(c);if(a.error)return a.error;const{current,tenant}=a,messageId=text(c.req.param("messageId")),attachmentId=text(c.req.param("attachmentId"));
    const row=await c.env.DB.prepare("SELECT ma.*,m.account_id,m.provider_message_id,a.provider_type,a.provider_connected FROM mail_attachments ma JOIN mail_messages m ON m.id=ma.message_id AND m.main_company_slug=ma.main_company_slug JOIN mail_accounts a ON a.id=m.account_id AND a.main_company_slug=m.main_company_slug WHERE ma.id=? AND ma.message_id=? AND ma.main_company_slug=? LIMIT 1").bind(attachmentId,messageId,tenant).first<AnyRow>();
    if(!row)return c.json(err("MAIL_ATTACHMENT_NOT_FOUND","Mail eki bulunamadı."),404);
    const account=await accountForUser(c,current,tenant,text(row.account_id));if(!account)return c.json(err("MAIL_ACCOUNT_FORBIDDEN","Bu posta kutusuna erişim yok."),403);
    if(upper(row.provider_type)!=="GMAIL"||!row.provider_connected)return c.json(err("MAIL_REAUTH_REQUIRED","Gmail hesabı bağlı değil."),409);
    const token=(await usableToken(c,tenant,account)).text,providerAttachmentId=text(row.provider_attachment_id);
    let data="";
    if(providerAttachmentId.startsWith("INLINE_PART:")){
      const partId=providerAttachmentId.slice("INLINE_PART:".length);
      const full=(await googleJson(GMAIL+"/messages/"+encodeURIComponent(text(row.provider_message_id))+"?format=full",token)).payload;
      const findPart=(part:any):any=>{
        if(!part||typeof part!=="object")return null;
        if(text(part.partId)===partId)return part;
        for(const child of Array.isArray(part.parts)?part.parts:[]){const found=findPart(child);if(found)return found;}
        return null;
      };
      data=text(findPart(full?.payload||{})?.body?.data);
    }else{
      const payload=(await googleJson(GMAIL+"/messages/"+encodeURIComponent(text(row.provider_message_id))+"/attachments/"+encodeURIComponent(providerAttachmentId),token)).payload;
      data=text(payload.data);
    }
    if(!data)return c.json(err("MAIL_ATTACHMENT_CONTENT_UNAVAILABLE","Gmail ek içeriği alınamadı."),409);
    const bytes=unb64url(data);
    if(bytes.byteLength>25*1024*1024)return c.json(err("MAIL_ATTACHMENT_TOO_LARGE","25 MB üzerindeki ekler KY ERP içinden indirilemez."),413);
    const headers=new Headers({"Content-Type":text(row.mime_type)||"application/octet-stream","Cache-Control":"private, no-store"});
    headers.set("Content-Disposition",`attachment; filename*=UTF-8''${encodeURIComponent(text(row.file_name)||"ek")}`);
    return new Response(bytes,{status:200,headers});
  });

  app.post("/api/mail/drafts/:id/send/google",async(c:any)=>{
    const body=await bodyOf(c),a:any=await currentAccess(c,body);if(a.error)return a.error;const{current,tenant}=a,draftId=text(c.req.param("id"));
    const draft=await c.env.DB.prepare("SELECT d.*,a.provider_type,a.status account_status,a.provider_connected,a.email_address,a.account_type FROM mail_drafts d JOIN mail_accounts a ON a.id=d.account_id AND a.main_company_slug=d.main_company_slug WHERE d.id=? AND d.main_company_slug=? LIMIT 1").bind(draftId,tenant).first<AnyRow>();
    if(!draft)return c.json(err("DRAFT_NOT_FOUND","Mail taslağı bulunamadı."),404);
    if(!(await memberCanSend(c,current,tenant,text(draft.account_id))))return c.json(err("MAIL_SEND_FORBIDDEN","Bu posta kutusundan gönderim yetkiniz yok."),403);
    if(upper(draft.provider_type)!=="GMAIL"||upper(draft.account_status)!=="ACTIVE"||!draft.provider_connected)return c.json(err("MAIL_ACCOUNT_NOT_ACTIVE","Gmail posta kutusu aktif ve onaylı değil."),409);
    let original=null,replyHeaders:string[]=[];
    try { original=await mailReplyContext(c.env.DB,tenant,text(draft.account_id),text(draft.reply_to_message_id)); replyHeaders=gmailReplyHeaders(original); }
    catch(error:any){return c.json(err(error.code,error.message),error.status||422);}
    if(upper(draft.status)==="SENT")return c.json({ok:true,data:{idempotent:true,status:"PROVIDER_ACCEPTED",delivered:false}});
    const attachments=parseAttachments(draft.attachment_refs_json);
    let resolvedAttachments:any[]=[];
    try{resolvedAttachments=await resolveDraftAttachments(c,tenant,attachments);}
    catch(error:any){return c.json(err(text(error?.code)||"MAIL_ATTACHMENT_LOAD_FAILED",text(error?.message)||"Mail eki File Hub'dan alınamadı."),Number(error?.status)||502);}
    const logicalEventId=text(body.logicalEventId)||"MAIL_DRAFT_SEND:"+draftId,existingJob=await c.env.DB.prepare("SELECT * FROM mail_send_jobs WHERE main_company_slug=? AND logical_event_id=? LIMIT 1").bind(tenant,logicalEventId).first<AnyRow>();
    if(existingJob){
      if(upper(existingJob.status)==="ACCEPTED")return c.json({ok:true,data:{idempotent:true,status:"ACCEPTED",sendJobId:existingJob.id,providerMessageId:existingJob.provider_message_id}});
      if(["SENDING","UNKNOWN_REVIEW_REQUIRED"].includes(upper(existingJob.status)))return c.json(err("UNKNOWN_REVIEW_REQUIRED","Önceki gönderimin sonucu belirsiz. Çift mail riskine karşı otomatik tekrar gönderim kapalıdır.",{sendJobId:existingJob.id}),409);
    }
    const account=await c.env.DB.prepare("SELECT * FROM mail_accounts WHERE id=? AND main_company_slug=? LIMIT 1").bind(draft.account_id,tenant).first<AnyRow>(),token=(await usableToken(c,tenant,account)).text,jobId=text(existingJob?.id)||crypto.randomUUID(),ts=nowIso();
    if(existingJob){const claim=await c.env.DB.prepare("UPDATE mail_send_jobs SET status='SENDING',attempt_count=attempt_count+1,last_error=NULL,updated_at=? WHERE id=? AND main_company_slug=? AND status='FAILED'").bind(ts,jobId,tenant).run();if(!claim.meta?.changes)return c.json(err("SEND_IN_PROGRESS","Gönderim zaten işleniyor; tekrar gönderilmedi."),409);}
    else await c.env.DB.prepare("INSERT INTO mail_send_jobs(id,main_company_slug,account_id,draft_id,logical_event_id,status,provider_message_id,provider_acceptance_id,attempt_count,last_error,requested_by,approved_request_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(jobId,tenant,draft.account_id,draftId,logicalEventId,"SENDING",null,null,1,null,text(current.id),null,ts,ts).run();
    try{
      const raw=mimeMessage(account,draft,resolvedAttachments,replyHeaders),sent=(await googleJson(GMAIL+"/messages/send",token,{method:"POST",body:JSON.stringify({raw,...(original?{threadId:original.provider_thread_id}:{})})})).payload,done=nowIso(),providerMessageId=text(sent.id),acceptance=text(sent.threadId||sent.historyId);
      if(!providerMessageId)throw new Error("Gmail gönderim kimliği doğrulanamadı.");
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE mail_send_jobs SET status='ACCEPTED',provider_message_id=?,provider_acceptance_id=?,last_error=NULL,updated_at=? WHERE id=? AND main_company_slug=?").bind(providerMessageId||null,acceptance||null,done,jobId,tenant),
        c.env.DB.prepare("UPDATE mail_drafts SET status='SENT',updated_at=? WHERE id=? AND main_company_slug=?").bind(done,draftId,tenant)
      ]);
      await audit(c,tenant,text(current.id),text(draft.account_id),"MAIL_PROVIDER_ACCEPTED",{provider:"GMAIL",draftId,sendJobId:jobId,providerMessageId,acceptance});
      return c.json({ok:true,data:{status:"PROVIDER_ACCEPTED",provider:"GMAIL",sendJobId:jobId,providerMessageId:providerMessageId||null,providerAcceptanceId:acceptance||null,delivered:false}});
    }catch(error:any){
      const detail=text(error?.message)||"Gmail gönderim sonucu doğrulanamadı.",failedAt=nowIso();
      if(Number(error?.status)>=400&&Number(error?.status)<500){
        await c.env.DB.prepare("UPDATE mail_send_jobs SET status='FAILED',last_error=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(detail,failedAt,jobId,tenant).run();
        return c.json(err("GOOGLE_SEND_FAILED",detail,{sendJobId:jobId}),502);
      }
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE mail_send_jobs SET status='UNKNOWN_REVIEW_REQUIRED',last_error=?,updated_at=? WHERE id=? AND main_company_slug=?").bind(detail,failedAt,jobId,tenant),
        c.env.DB.prepare("UPDATE mail_drafts SET status='SEND_REVIEW_REQUIRED',updated_at=? WHERE id=? AND main_company_slug=?").bind(failedAt,draftId,tenant)
      ]);
      await audit(c,tenant,text(current.id),text(draft.account_id),"MAIL_SEND_UNKNOWN_REVIEW_REQUIRED",{provider:"GMAIL",draftId,sendJobId:jobId,error:detail});
      return c.json(err("UNKNOWN_REVIEW_REQUIRED","Gmail gönderim sonucu belirsiz. Çift gönderimi önlemek için otomatik retry yapılmadı.",{sendJobId:jobId}),409);
    }
  });
}

// Internal event worker only. No user-facing token endpoint.
export async function loadGmailMailLiveRequest(env:Cloudflare.Env,account:AnyRow){
  const tenant=text(account.main_company_slug),ctx={env,req:{header:()=>""}};
  if(account.provider_type!=="GMAIL"||account.account_type!=="PERSONAL"||!tenant||!text(account.provider_account_id))throw Error("LIVE_MAILBOX_MISMATCH");
  const token=(await usableToken(ctx,tenant,account)).text;
  const profile=(await googleJson(USERINFO,token,{redirect:"manual"})).payload;
  if(text(profile.sub)!==text(account.provider_account_id)||text(profile.email).toLowerCase()!==text(account.email_address).toLowerCase()||profile.email_verified!==true)throw Error("LIVE_MAILBOX_MISMATCH");
  return liveProviderRequest("GMAIL",token);
}
