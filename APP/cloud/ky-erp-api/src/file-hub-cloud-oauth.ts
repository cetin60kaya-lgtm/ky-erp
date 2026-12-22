// @ts-nocheck
import {uniqueDriveChanges} from "./file-hub-drive-changes.ts";
import {DESIGN_PREVIEW_FOLDER,designPreviewName,type ReadyDrivePreview} from "./desen-drive-ready-preview.ts";
import {pngCanvasInfo,psdSha256,PSD_PREVIEW_MAX_BYTES} from "./file-hub-psd-proof.ts";
import {technicalPreviewName} from "./desen-cover-policy.ts";
import {verifiedDesignImageSignature} from "./desen-source-health-core.ts";
import {reconcileExistingScopeXml,selectScopeXmlCandidate,readScopeXmlDriveEvidence,finishScopeXmlEvidence} from "./isnet-scope-xml-link.ts";
import {originalChecks,type ArchiveOriginalChecks} from "./isnet-archive-original-proof.ts";
import {readBoundedGoogleOriginal,verifyPreservedOfficePdf} from "./isnet-archive-pdf-readback.ts";
import { VIEWER_MAX_BYTES, viewerSizeAllowed } from "./desen-viewer-core.ts";
import type { Context, Hono } from "hono";
import { readIkPersonnelBinding } from "./ik-monthly-file-hub.ts";
import { sealIkArchive, openIkArchive, ikArchiveSha256, readIkArchiveBytes } from "./ik-private-archive-core.ts";
import { getAuthenticatedUser } from "./auth-cloud";
import { canManageOwnCompanyStorage, canReadOwnCompanyStorage } from "./file-hub-company-owner-access";
import { syncFileHubDesignModel } from "./file-hub-design-sync";
import { selectCloudModelBinding, canUseModelImageFolder, classifyDesignSourcePath, matchExistingDesignModelNames, normalizeDesignModelKey, normalizeFileHubFolder, isDesignTrainingNotePath, findUniqueMissingDesignImageModel, selectDesignFileModelCandidates, isExactModelSourceCover } from "./file-hub-cloud-model-binding";
import { prioritizeGoogleScanQueue } from "./file-hub-google-priority";
import { cloudRemovalRequiresFullReconciliation } from "./file-hub-delta-removal";
import {stepScopeProof,requireScopeProof,type ScopeSource,SCOPE_PROOF,loadScopeRecord,scopeRefreshDecision,type ScopeProof,queueScopeVerification,expireScopeRepair,repairExpired,refreshReadyScopeProof} from "./isnet-archive-scope.ts";
import {repairScopeIndexStep,type RepairSource,type ScopeRepairRequest} from "./isnet-scope-index-repair.ts";
import type {OfficeFence} from "./isnet-office-coordinator.ts";

import {createMicrosoftFolder,inspectMicrosoftFolder} from "./file-hub-microsoft-folders";
import {mergeFolderReview} from "./file-hub-folder-review";
import {readBoundedFileBody,supportedThumbnailSignature} from "./file-hub-bounded-read";
type Bindings = Cloudflare.Env & {
  GOOGLE_DRIVE_CLIENT_ID?: string;
  GOOGLE_DRIVE_CLIENT_SECRET?: string;
  MICROSOFT_GRAPH_CLIENT_ID?: string;
  MICROSOFT_GRAPH_CLIENT_SECRET?: string;
  FILE_HUB_OAUTH_KEY?: string;
  DROPBOX_CLIENT_ID?: string;
  DROPBOX_CLIENT_SECRET?: string;
};
type AppEnv = { Bindings: Bindings; Variables: { requestId: string } };
type Row = Record<string, any>;

const now = () => new Date().toISOString();
const text = (value: unknown) => value == null ? "" : String(value).trim();
const upper = (value: unknown) => text(value).toLocaleUpperCase("tr-TR").replace(/İ/g, "I");
const json = (value: unknown): Row => {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Row;
  try { const parsed = JSON.parse(text(value) || "{}"); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}; }
  catch { return {}; }
};
const err = (code: string, message: string, details?: unknown) => ({ ok: false, error: { code, message, ...(details === undefined ? {} : { details }) } });
const b64url = (bytes: Uint8Array) => {
  let raw = "";
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
};
const unb64url = (value: string) => {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const raw = atob(normalized);
  return Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
};
const providerFamily = (provider: unknown) => upper(provider) === "GOOGLE_DRIVE" ? "GOOGLE" : ["ONEDRIVE", "SHAREPOINT"].includes(upper(provider)) ? "MICROSOFT" : upper(provider) === "DROPBOX" ? "DROPBOX" : "";
const appBaseUrl = "https://kyerp.net";
const apiBaseUrl = "https://api.kyerp.net";
const sanitizeReturnPath = (value: unknown) => {
  const path = text(value);
  return /^\/depolama\/[a-z0-9-]+(?:\?[^#]*)?$/i.test(path) ? path : "/depolama/depolama-kaynaklar";
};

async function bodyOf(c: Context<AppEnv>): Promise<Row> {
  try { const body = await c.req.json(); return body && typeof body === "object" && !Array.isArray(body) ? body as Row : {}; }
  catch { return {}; }
}
async function currentUser(c: Context<AppEnv>) { return await getAuthenticatedUser(c) as Row | null; }
function companySlug(c: Context<AppEnv>, body: Row = {}) {
  return text(body.mainCompanySlug || body.main_company_slug || c.req.header("X-KYERP-Tenant-Slug") || c.req.query("mainCompanySlug"));
}
async function assertCompanyOwner(c: Context<AppEnv>, body: Row = {}) {
  const user = await currentUser(c);
  if (!user || !["COMPANY_ADMIN", "SUPER_ADMIN", "ADMIN"].includes(upper(user.role))) {
    return { error: c.json(err("COMPANY_OWNER_ONLY", "Bu işlemi yalnız firma sahibi veya kendi firmasında uygulama sahibi yönetebilir."), 403) };
  }
  const slug = companySlug(c, body);
  if (!slug) return { error: c.json(err("TENANT_REQUIRED", "Aktif firma seçimi gerekli."), 422) };
  if (!canManageOwnCompanyStorage(user, slug)) return { error: c.json(err("TENANT_FORBIDDEN", "Başka firmanın depolama bağlantısını yönetemezsiniz."), 403) };
  return { user, slug };
}

async function cryptoKey(c: Context<AppEnv>) {
  const secret = text(c.env.FILE_HUB_OAUTH_KEY);
  if (!secret) throw Object.assign(new Error("FILE_HUB_OAUTH_KEY tanımlı değil."), { code: "OAUTH_KEY_MISSING" });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}
async function encrypt(c: Context<AppEnv>, value: unknown) {
  const plain = text(value);
  if (!plain) return "";
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await cryptoKey(c), new TextEncoder().encode(plain));
  return `${b64url(iv)}.${b64url(new Uint8Array(cipher))}`;
}
async function decrypt(c: Context<AppEnv>, value: unknown) {
  const source = text(value);
  if (!source) return "";
  const [ivPart, cipherPart] = source.split(".");
  if (!ivPart || !cipherPart) throw new Error("Şifreli token biçimi geçersiz.");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64url(ivPart) }, await cryptoKey(c), unb64url(cipherPart));
  return new TextDecoder().decode(plain);
}

function providerConfig(c: Context<AppEnv>, providerType: unknown) {
  const provider = upper(providerType);
  if (provider === "GOOGLE_DRIVE") {
    return {
      provider,
      family: "GOOGLE",
      clientId: text(c.env.GOOGLE_DRIVE_CLIENT_ID),
      clientSecret: text(c.env.GOOGLE_DRIVE_CLIENT_SECRET),
      redirectUri: `${apiBaseUrl}/api/auth/file-hub/oauth/google/callback`,
      scope: "openid email profile https://www.googleapis.com/auth/drive",
    };
  }
  if (["ONEDRIVE", "SHAREPOINT"].includes(provider)) {
    return {
      provider,
      family: "MICROSOFT",
      clientId: text(c.env.MICROSOFT_GRAPH_CLIENT_ID),
      clientSecret: text(c.env.MICROSOFT_GRAPH_CLIENT_SECRET),
      redirectUri: `${apiBaseUrl}/api/auth/file-hub/oauth/microsoft/callback`,
      scope: "openid profile email offline_access User.Read Files.ReadWrite.All"+(provider==="SHAREPOINT"?" Sites.ReadWrite.All":""),
    };
  }
  if (provider === "DROPBOX") return {provider,family:"DROPBOX",clientId:text(c.env.DROPBOX_CLIENT_ID),clientSecret:text(c.env.DROPBOX_CLIENT_SECRET),redirectUri:`${apiBaseUrl}/api/auth/file-hub/oauth/dropbox/callback`,scope:"account_info.read files.metadata.read files.content.read files.content.write"};
  return { provider, family: "", clientId: "", clientSecret: "", redirectUri: "", scope: "" };
}
function providerReady(c: Context<AppEnv>, provider: string) {
  const cfg = providerConfig(c, provider);
  return Boolean(cfg.family && cfg.clientId && cfg.clientSecret && text(c.env.FILE_HUB_OAUTH_KEY));
}
function stateToken() { return b64url(crypto.getRandomValues(new Uint8Array(32))); }

async function tokenPost(url: string, values: Record<string, string>) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(values),
  });
  const payload = await response.json().catch(() => ({})) as Row;
  if (!response.ok || !text(payload.access_token)) {
    // Google/Microsoft/Dropbox'in serbest metin hata aciklamalarini URL, frontend
    // veya audit kaydina tasima. Yalniz sabit, gizli veri icermeyen siniflar.
    const providerError = text(payload.error).toLowerCase();
    const safeCodes: Record<string, string> = {
      invalid_client: "OAUTH_TOKEN_INVALID_CLIENT",
      invalid_grant: "OAUTH_TOKEN_INVALID_GRANT",
      redirect_uri_mismatch: "OAUTH_TOKEN_REDIRECT_MISMATCH",
      unauthorized_client: "OAUTH_TOKEN_UNAUTHORIZED_CLIENT",
      invalid_request: "OAUTH_TOKEN_INVALID_REQUEST",
    };
    const code = safeCodes[providerError] || (response.ok ? "OAUTH_TOKEN_NO_ACCESS" : "OAUTH_TOKEN_FAILED");
    throw Object.assign(new Error("OAuth token alisverisi reddedildi."), { code });
  }
  return payload;
}
async function exchangeCode(c: Context<AppEnv>, providerType: string, code: string) {
  const cfg = providerConfig(c, providerType);
  if (cfg.family === "DROPBOX") return tokenPost("https://api.dropboxapi.com/oauth2/token",{code,client_id:cfg.clientId,client_secret:cfg.clientSecret,redirect_uri:cfg.redirectUri,grant_type:"authorization_code"});
  if (cfg.family === "GOOGLE") {
    return tokenPost("https://oauth2.googleapis.com/token", {
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: cfg.redirectUri,
      grant_type: "authorization_code",
    });
  }
  return tokenPost("https://login.microsoftonline.com/common/oauth2/v2.0/token", {
    code,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: cfg.redirectUri,
    grant_type: "authorization_code",
    scope: cfg.scope,
  });
}
async function refreshProviderToken(c: Context<AppEnv>, account: Row) {
  const refresh = await decrypt(c, account.refresh_token_cipher);
  if (!refresh) throw Object.assign(new Error("Bulut bağlantısının yenileme anahtarı bulunamadı; hesabı yeniden bağlayın."), { code: "REFRESH_TOKEN_MISSING" });
  const cfg = providerConfig(c, account.provider_type);
  const payload = cfg.family === "GOOGLE"
    ? await tokenPost("https://oauth2.googleapis.com/token", { refresh_token: refresh, client_id: cfg.clientId, client_secret: cfg.clientSecret, grant_type: "refresh_token" })
    : cfg.family === "DROPBOX"
    ? await tokenPost("https://api.dropboxapi.com/oauth2/token", { refresh_token: refresh, client_id: cfg.clientId, client_secret: cfg.clientSecret, grant_type: "refresh_token" })
    : await tokenPost("https://login.microsoftonline.com/common/oauth2/v2.0/token", { refresh_token: refresh, client_id: cfg.clientId, client_secret: cfg.clientSecret, grant_type: "refresh_token", scope: cfg.scope });
  const accessCipher = await encrypt(c, payload.access_token);
  const refreshCipher = text(payload.refresh_token) ? await encrypt(c, payload.refresh_token) : text(account.refresh_token_cipher);
  const expiresAt = new Date(Date.now() + Math.max(60, Number(payload.expires_in || 3600)) * 1000).toISOString();
  await c.env.DB.prepare(`UPDATE file_hub_oauth_accounts SET access_token_cipher=?,refresh_token_cipher=?,token_expires_at=?,scopes=?,updated_at=? WHERE id=?`)
    .bind(accessCipher, refreshCipher || null, expiresAt, text(payload.scope || account.scopes) || null, now(), account.id).run();
  return { ...account, access_token_cipher: accessCipher, refresh_token_cipher: refreshCipher, token_expires_at: expiresAt, scopes: text(payload.scope || account.scopes) };
}
async function usableAccount(c: Context<AppEnv>, slug: string, accountId: string, allowRefresh=true) {
  let account = await c.env.DB.prepare(`SELECT * FROM file_hub_oauth_accounts WHERE id=? AND main_company_slug=? LIMIT 1`).bind(accountId, slug).first<Row>();
  if (!account) throw Object.assign(new Error("Bulut hesabı bulunamadı."), { code: "ACCOUNT_NOT_FOUND" });
  const expiry = Date.parse(text(account.token_expires_at));
  if (!Number.isFinite(expiry) || expiry < Date.now() + 120000) {
    if(!allowRefresh)throw Error("DRIVE_SCOPE_DIAGNOSTIC_TOKEN_UNAVAILABLE");
    account = await refreshProviderToken(c, account);
  }
  return { account, accessToken: await decrypt(c, account.access_token_cipher) };
}
async function providerJson(url: string, token: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers || {});
  headers.set("Authorization", `Bearer ${token}`);
  headers.set("Accept", "application/json");
  const response = await fetch(url, { ...init, headers });
  const payload = await response.json().catch(() => ({})) as Row;
  if (!response.ok) throw Object.assign(new Error(text(payload?.error?.message || payload?.error_description || payload?.error) || `Bulut sağlayıcısı HTTP ${response.status} döndürdü.`), { code: "PROVIDER_API_FAILED", status: response.status });
  return payload;
}

async function accountIdentity(c: Context<AppEnv>, providerType: string, accessToken: string) {
  if (providerFamily(providerType) === "DROPBOX") {
    const profile=await dropboxRpc(accessToken,"users/get_current_account",null);
    return {id:text(profile.account_id),email:text(profile.email),name:text(profile.name?.display_name||profile.email),metadata:{accountType:text(profile.account_type?.[".tag"])}};
  }
  if (providerFamily(providerType) === "GOOGLE") {
    const profile = await providerJson("https://www.googleapis.com/oauth2/v3/userinfo", accessToken);
    return { id: text(profile.sub || profile.email), email: text(profile.email), name: text(profile.name || profile.email), metadata: { picture: text(profile.picture) } };
  }
  const profile = await providerJson("https://graph.microsoft.com/v1.0/me?$select=id,displayName,mail,userPrincipalName", accessToken);
  return { id: text(profile.id || profile.userPrincipalName), email: text(profile.mail || profile.userPrincipalName), name: text(profile.displayName || profile.mail || profile.userPrincipalName), metadata: {} };
}

async function listGoogleChildren(token: string, parentId: string, includeFiles = false) {
  const rows: Row[] = [];
  let pageToken = "";
  do {
    const params = new URLSearchParams({
      q: `'${String(parentId || "root").replace(/'/g, "\\'")}' in parents and trashed=false`,
      fields: "nextPageToken,files(id,name,mimeType,parents,createdTime,modifiedTime,size,webViewLink,md5Checksum,sha256Checksum)",
      orderBy: "folder,name",
      pageSize: "1000",
      spaces: "drive",
    });
    if (pageToken) params.set("pageToken", pageToken);
    const payload = await providerJson(`https://www.googleapis.com/drive/v3/files?${params}`, token);
    rows.push(...(Array.isArray(payload.files) ? payload.files : []));
    pageToken = text(payload.nextPageToken);
  } while (pageToken && rows.length < 5000);
  return rows.filter((row) => includeFiles || row.mimeType === "application/vnd.google-apps.folder").map((row) => ({
    id: text(row.id), name: text(row.name), isFolder: row.mimeType === "application/vnd.google-apps.folder", mimeType: text(row.mimeType), size: Number(row.size || 0), modifiedAt: text(row.modifiedTime), createdAt:text(row.createdTime), sha256:text(row.sha256Checksum), webUrl: text(row.webViewLink), checksum: text(row.md5Checksum), raw: row,
  }));
}

// Dropbox, File Hub'un opsiyonel 3. bulut sağlayıcısıdır. Ana servis olarak zorlanmaz.
// Bu adapter yalnız izin verilmiş Dropbox OAuth tokenı ile API v2 RPC/content çağrıları yapar.
async function dropboxRpc(token:string,route:string,payload:Row|null):Promise<Row>{
  const response=await fetch(`https://api.dropboxapi.com/2/${route}`,{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify(payload??null)});
  const result=await response.json().catch(()=>({})) as Row;
  if(!response.ok)throw Object.assign(new Error(text(result.error_summary||result.error_description||result.error)||`Dropbox API HTTP ${response.status}`),{code:"DROPBOX_API_FAILED",status:response.status});
  return result;
}
function dropboxRootPath(value:unknown):string {
  const s=text(value);
  if(!s||s==="root")return "";
  if(s.startsWith("id:")||s.startsWith("/"))return s;
  throw Object.assign(new Error("Dropbox klasör kimliği geçersiz."),{code:"DROPBOX_PATH_INVALID",status:422});
}
async function listDropboxChildren(token:string,parentId:string,includeFiles=false){
  const rows:Row[]=[];
  let response=await dropboxRpc(token,"files/list_folder",{path:dropboxRootPath(parentId),recursive:false,include_deleted:false,limit:1000});
  while(true){
    rows.push(...(Array.isArray(response.entries)?response.entries:[]));
    if(!response.has_more)break;
    if(rows.length>=5000)throw Object.assign(new Error("Dropbox klasöründe 5000+ öğe bulundu. Tarama sınırına ulaşıldı; veri tam değil."),{code:"DROPBOX_LIST_LIMIT"});
    response=await dropboxRpc(token,"files/list_folder/continue",{cursor:text(response.cursor)});
  }
  return rows.filter(row=>includeFiles||row[".tag"]==="folder").map(row=>({
    id:text(row.id),name:text(row.name),isFolder:row[".tag"]==="folder",
    mimeType:"",size:Number(row.size||0),modifiedAt:text(row.server_modified||row.client_modified),
    webUrl:"",checksum:text(row.content_hash),raw:row,
  }));
}
async function dropboxArchivePath(token:string,rootId:string,folders:string[],fileName:string){
  const value=dropboxRootPath(rootId);
  const root=value&&!value.startsWith("/")?text((await dropboxRpc(token,"files/get_metadata",{path:value})).path_display):value;
  let current=root.replace(/\/$/,"");
  for(const part of folders){
    const clean=text(part);
    if(!clean||clean==="."||clean===".."||/[\\/\x00-\x1f]/.test(clean))throw Object.assign(new Error("Dropbox alt klasörü geçersiz."),{code:"DROPBOX_PATH_INVALID"});
    current+="/"+clean;
    try{await dropboxRpc(token,"files/create_folder_v2",{path:current,autorename:false})}
    catch(e:any){
      if(Number(e.status)!==409)throw e;
      const existing=await dropboxRpc(token,"files/get_metadata",{path:current});
      if(existing[".tag"]!=="folder")throw Object.assign(new Error("Dropbox hedef adında klasör yerine dosya var."),{code:"DROPBOX_FOLDER_CONFLICT"});
    }
  }
  if(!fileName||fileName==="."||fileName===".."||/[\\/\x00-\x1f]/.test(fileName))throw Object.assign(new Error("Dropbox dosya adı geçersiz."),{code:"DROPBOX_PATH_INVALID"});
  return current+"/"+fileName;
}
async function dropboxArchiveUpload(token:string,path:string,bytes:ArrayBuffer){
  if(bytes.byteLength>150*1024*1024)throw Object.assign(new Error("Dropbox bu yüklemede 150 MiB üstünü desteklemiyor; büyük dosya için yükleme oturumu gerekir."),{code:"DROPBOX_LARGE_UPLOAD_UNSUPPORTED",status:413});
  const response=await fetch("https://content.dropboxapi.com/2/files/upload",{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/octet-stream","Dropbox-API-Arg":JSON.stringify({path,mode:"add",autorename:true,mute:true})},body:bytes});
  const data=await response.json().catch(()=>({})) as Row;
  if(!response.ok)throw Object.assign(new Error(text(data.error_summary)||`Dropbox yükleme HTTP ${response.status}`),{code:"DROPBOX_UPLOAD_FAILED",status:response.status});
  return {id:text(data.id),name:text(data.name),webUrl:"",provider:"DROPBOX"};
}

async function graphPaged(url: string, token: string) {
  const rows: Row[] = [];
  let next = url;
  while (next && rows.length < 5000) {
    const payload = await providerJson(next, token);
    rows.push(...(Array.isArray(payload.value) ? payload.value : []));
    next = text(payload["@odata.nextLink"]);
  }
  return rows;
}
async function listMicrosoftChildren(token: string, parentId: string, driveId = "", includeFiles = false) {
  const select = "$select=id,name,size,lastModifiedDateTime,webUrl,folder,file,parentReference,eTag,cTag";
  let url = "";
  if (driveId) url = parentId && parentId !== "root"
    ? `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(parentId)}/children?${select}`
    : `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/root/children?${select}`;
  else url = parentId && parentId !== "root"
    ? `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(parentId)}/children?${select}`
    : `https://graph.microsoft.com/v1.0/me/drive/root/children?${select}`;
  const rows = await graphPaged(url, token);
  return rows.filter((row) => includeFiles || Boolean(row.folder)).map((row) => ({
    id: text(row.id), name: text(row.name), isFolder: Boolean(row.folder), mimeType: text(row.file?.mimeType), size: Number(row.size || 0), modifiedAt: text(row.lastModifiedDateTime), webUrl: text(row.webUrl), checksum: text(row.eTag || row.cTag), raw: row,
  }));
}

async function connectionAccount(c: Context<AppEnv>, slug: string, connectionId: string, allowRefresh=true) {
  const link = await c.env.DB.prepare(`SELECT x.*,c.provider_type,c.remote_root_id,c.remote_root_name,c.name connection_name,c.is_active,c.sync_mode,c.metadata connection_metadata,a.account_email,a.display_name,a.provider_type account_provider,a.access_token_cipher,a.refresh_token_cipher,a.token_expires_at,a.scopes FROM file_hub_cloud_connection_accounts x JOIN file_hub_connections c ON c.id=x.connection_id AND c.main_company_slug=x.main_company_slug JOIN file_hub_oauth_accounts a ON a.id=x.oauth_account_id AND a.main_company_slug=x.main_company_slug WHERE x.connection_id=? AND x.main_company_slug=? LIMIT 1`).bind(connectionId, slug).first<Row>();
  if (!link) throw Object.assign(new Error("Bulut depolama bağlantısı bulunamadı."), { code: "CLOUD_CONNECTION_NOT_FOUND" });
  const { account, accessToken } = await usableAccount(c, slug, text(link.oauth_account_id),allowRefresh);
  return { link: { ...link, ...account }, accessToken };
}
// One bounded page lookup replaces up to twelve identical per-file reads.
async function prefetchCloudPathLocations(c:Context<AppEnv>,slug:string,connectionId:string,paths:string[]):Promise<Map<string,Row>|undefined>{
  if(!paths.length||new Set(paths).size!==paths.length)return undefined;
  const result=await c.env.DB.prepare(`SELECT l.*,a.id asset_id,a.file_name asset_file_name,a.mime_type asset_mime_type,a.size_bytes asset_size_bytes,a.status asset_status,a.metadata asset_metadata,EXISTS(SELECT 1 FROM file_hub_relations r JOIN model_records m ON m.id=r.entity_id AND m.main_company_slug=r.main_company_slug WHERE r.main_company_slug=a.main_company_slug AND r.file_asset_id=a.id AND r.entity_type='MODEL') model_relation_count FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug WHERE l.main_company_slug=? AND l.storage_connection_id=? AND l.relative_path IN (${paths.map(()=>"?").join(",")})`).bind(slug,connectionId,...paths).all<Row>();
  return new Map((result.results||[]).map(row=>[text(row.relative_path),row]));
}
async function upsertCloudFile(c: Context<AppEnv>, slug: string, connectionId: string, provider: string, item: Row, relativePath: string, seenAt: string, prefetched?:Map<string,Row>) {
  // Indexed tenant+connection+path lookup first; only reuse it when the
  // provider identity also matches. Rename/collision still uses provider ID.
  const pathLocation = prefetched ? prefetched.get(relativePath) : await c.env.DB.prepare(`SELECT l.*,a.id asset_id,a.file_name asset_file_name,a.mime_type asset_mime_type,a.size_bytes asset_size_bytes,a.status asset_status,a.metadata asset_metadata,EXISTS(SELECT 1 FROM file_hub_relations r JOIN model_records m ON m.id=r.entity_id AND m.main_company_slug=r.main_company_slug WHERE r.main_company_slug=a.main_company_slug AND r.file_asset_id=a.id AND r.entity_type='MODEL') model_relation_count FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug WHERE l.main_company_slug=? AND l.storage_connection_id=? AND l.relative_path=? LIMIT 1`).bind(slug, connectionId, relativePath).first<Row>();
  let location = pathLocation && text(pathLocation.provider_file_id)===text(item.id) ? pathLocation : await c.env.DB.prepare(`SELECT l.*,a.id asset_id,a.file_name asset_file_name,a.mime_type asset_mime_type,a.size_bytes asset_size_bytes,a.status asset_status,a.metadata asset_metadata,EXISTS(SELECT 1 FROM file_hub_relations r JOIN model_records m ON m.id=r.entity_id AND m.main_company_slug=r.main_company_slug WHERE r.main_company_slug=a.main_company_slug AND r.file_asset_id=a.id AND r.entity_type='MODEL') model_relation_count FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug WHERE l.main_company_slug=? AND l.storage_connection_id=? AND l.provider_file_id=? LIMIT 1`).bind(slug, connectionId, text(item.id)).first<Row>();
  // A same-name replacement is a different provider identity, never the existing asset.
  // Stop with an explicit reviewable conflict rather than stealing its model/document links.
  if(pathLocation && text(pathLocation.provider_file_id)!==text(item.id))throw Object.assign(new Error("CLOUD_PATH_IDENTITY_CONFLICT"),{code:"CLOUD_PATH_IDENTITY_CONFLICT",status:409});
  const fileName = text(item.name) || "dosya";
  const extension = fileName.includes(".") ? fileName.split(".").pop()!.toUpperCase() : "";
  if (location) {
    const oldMeta=json(location.asset_metadata);
    const sourceMetadata={...oldMeta,provider,providerFileId:item.id,webUrl:item.webUrl||null,checksum:item.checksum||null,providerCreatedAt:text(item.createdAt)||text(oldMeta.providerCreatedAt)||null,providerSha256:/^[0-9a-f]{64}$/i.test(text(item.sha256))?text(item.sha256).toLowerCase():text(location.provider_modified_at)===text(item.modifiedAt)?text(oldMeta.providerSha256)||null:null};
    const changed =
      text(location.asset_file_name)!==fileName ||
      text(location.asset_mime_type)!==text(item.mimeType) ||
      Number(location.asset_size_bytes||0)!==Number(item.size||0) ||
      text(location.provider_modified_at)!==text(item.modifiedAt) ||
      text(oldMeta.checksum)!==text(item.checksum) ||
      text(oldMeta.providerCreatedAt)!==text(sourceMetadata.providerCreatedAt) ||
      text(oldMeta.providerSha256)!==text(sourceMetadata.providerSha256) ||
      text(location.relative_path)!==relativePath ||
      upper(location.asset_status)!=="AVAILABLE" ||
      Number(location.is_available||0)!==1;
    if (changed) {
      // JPEG değiştiyse eski küçük önizlemeyi bir sonraki görüntülemede yeniden üret.
      const previewChanged = text(location.provider_modified_at) !== text(item.modifiedAt) ||
        text(oldMeta.checksum) !== text(item.checksum) || (Boolean(oldMeta.providerSha256&&sourceMetadata.providerSha256)&&text(oldMeta.providerSha256)!==text(sourceMetadata.providerSha256));
      const contentChanged=Boolean((oldMeta.checksum && item.checksum && text(oldMeta.checksum)!==text(item.checksum)) ||
        (oldMeta.providerSha256 && sourceMetadata.providerSha256 && oldMeta.providerSha256!==sourceMetadata.providerSha256));
      if(contentChanged && oldMeta.accountingImportState==="NEEDS_REVIEW" && ["PDF","XML"].includes(upper(extension))){
        const linked=await c.env.DB.prepare("SELECT 1 FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=? AND entity_type='DOCUMENT' LIMIT 1").bind(slug,location.asset_id).first();
        if(!linked){
          sourceMetadata.previousAccountingReview=oldMeta.accountingImportResult||null;
          sourceMetadata.accountingImportState="RETRY";
          sourceMetadata.accountingImportAttempts=0;
          sourceMetadata.accountingImportRetryAt=seenAt;
          delete sourceMetadata.accountingImportResult;
        }
      }
      const invalidation=previewChanged?[
        c.env.DB.prepare(`UPDATE model_records SET image_url=NULL,raw=json_set(CASE WHEN json_valid(raw) THEN raw ELSE '{}' END,'$.imageUrl','','$.thumbnailUrl','','$.mainImage',NULL,'$.model360ApprovedCoverId',''),updated_at=? WHERE main_company_slug=? AND deleted_at IS NULL AND json_extract(CASE WHEN json_valid(raw) THEN raw ELSE '{}' END,'$.model360CoverManaged')=1 AND json_extract(CASE WHEN json_valid(raw) THEN raw ELSE '{}' END,'$.model360ApprovedCoverId')=? AND EXISTS(SELECT 1 FROM file_hub_relations r WHERE r.main_company_slug=model_records.main_company_slug AND r.entity_type='MODEL' AND r.entity_id=model_records.id AND r.file_asset_id=? AND r.relation_type IN ('MODEL_IMAGE','REVISION_IMAGE') AND json_extract(CASE WHEN json_valid(r.metadata) THEN r.metadata ELSE '{}' END,'$.designRevision.state')='APPROVED')`).bind(seenAt,slug,location.asset_id,location.asset_id),
        c.env.DB.prepare(`UPDATE file_hub_relations SET metadata=json_set(metadata,'$.designRevision.state','CANDIDATE','$.designRevision.invalidatedReason','SOURCE_CHANGED','$.designRevision.changedAt',?,'$.viewerPublished',0),updated_at=? WHERE main_company_slug=? AND file_asset_id=? AND entity_type='MODEL' AND json_extract(CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,'$.designRevision.state')='APPROVED'`).bind(seenAt,seenAt,slug,location.asset_id)
      ]:[];
      await c.env.DB.batch([c.env.DB.prepare(`UPDATE file_hub_assets
          SET file_name=?,extension=?,mime_type=?,size_bytes=?,status='AVAILABLE',source_type='CLOUD_API',
              last_seen_at=?,updated_at=?,metadata=?,
              preview_status=CASE WHEN ?=1 THEN 'NONE' ELSE preview_status END,
              preview_storage_key=CASE WHEN ?=1 THEN NULL ELSE preview_storage_key END
          WHERE id=? AND main_company_slug=?`)
        .bind(fileName, extension || null, text(item.mimeType) || null, Number(item.size || 0), seenAt, seenAt, JSON.stringify(sourceMetadata), previewChanged ? 1 : 0, previewChanged ? 1 : 0, location.asset_id, slug),
      ...invalidation,
      c.env.DB.prepare(`UPDATE file_hub_locations SET provider_file_id=?,relative_path=?,is_available=1,provider_modified_at=?,last_seen_at=?,updated_at=? WHERE id=?`)
        // Six SQL placeholders: provider id, path, modification time, last seen, updated, location id.
        .bind(text(item.id), relativePath, text(item.modifiedAt) || null, seenAt, seenAt, location.id)]);
    }
    return { assetId:text(location.asset_id), changed, needsModelSync:changed || Number(location.model_relation_count||0)===0 };
  }
  const assetId = crypto.randomUUID(), locationId = crypto.randomUUID();
  // Asset and provider location are one atomic D1 batch. A failed insert cannot strand a new asset without its location.
  await c.env.DB.batch([c.env.DB.prepare(`INSERT INTO file_hub_assets(id,main_company_slug,logical_key,file_name,extension,mime_type,size_bytes,status,source_type,preview_status,metadata,first_seen_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'AVAILABLE','CLOUD_API','NONE',?,?,?,?,?)`)
    .bind(assetId, slug, `${provider}:${connectionId}:${text(item.id)}`, fileName, extension || null, text(item.mimeType) || null, Number(item.size || 0), JSON.stringify({ provider, providerFileId: item.id, webUrl: item.webUrl || null, checksum: item.checksum || null,providerCreatedAt:text(item.createdAt)||null,providerSha256:/^[0-9a-f]{64}$/i.test(text(item.sha256))?text(item.sha256).toLowerCase():null }), seenAt, seenAt, seenAt, seenAt),
  c.env.DB.prepare(`INSERT INTO file_hub_locations(id,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,location_role,is_available,provider_modified_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,'PRIMARY',1,?,?,?,?)`)
    .bind(locationId, slug, assetId, connectionId, text(item.id), relativePath, text(item.modifiedAt) || null, seenAt, seenAt, seenAt)]);
  return { assetId, changed:true, needsModelSync:true };
}


/** Keep genuine Google model-image name collisions in the existing D1 File Hub
 * review history. Do not advance a cursor on failure to persist the review. */
async function indexGoogleDesignScanFile(c:Context<AppEnv>,slug:string,connectionId:string,provider:string,item:Row,relativePath:string,seenAt:string,prefetched?:Map<string,Row>){
  try{return await upsertCloudFile(c,slug,connectionId,provider,item,relativePath,seenAt,prefetched);}
  catch(error:any){
    if(provider!=="GOOGLE_DRIVE"||error?.code!=="CLOUD_PATH_IDENTITY_CONFLICT"||!text(item.id))throw error;
    const bindings=await c.env.DB.prepare("SELECT module_code,purpose_code,root_path FROM file_hub_bindings WHERE main_company_slug=? AND storage_connection_id=? AND module_code='DESEN' AND purpose_code IN ('MODEL_IMAGE','MODEL_SOURCE','PLACEMENT','OUTGOING_DESIGN') AND read_enabled=1 AND sync_enabled=1").bind(slug,connectionId).all<Row>();
    const binding=selectCloudModelBinding(bindings.results||[],relativePath,text(item.name));
    const purposeCode=binding?upper(binding.purpose_code):isDesignTrainingNotePath(relativePath)?"DESIGN_TRAINING_NOTE":"";
    if(!["MODEL_IMAGE","MODEL_SOURCE","PLACEMENT","OUTGOING_DESIGN","DESIGN_TRAINING_NOTE"].includes(purposeCode))throw error;
    const key=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([slug,connectionId,text(item.id)])))),n=>n.toString(16).padStart(2,"0")).join("");
    const id="file-hub-design-conflict:"+key;
    const payload={status:"REVIEW_REQUIRED",code:"CLOUD_PATH_IDENTITY_CONFLICT",storageConnectionId:connectionId,purposeCode,providerFileId:text(item.id),relativePath,sourceModifiedAt:text(item.modifiedAt),detectedAt:seenAt};
    const saved=await c.env.DB.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at WHERE json_store.scope=excluded.scope AND json_store.main_company_slug=excluded.main_company_slug")
      .bind(id,"FILE_HUB_DESIGN_PATH_CONFLICT",slug,key,JSON.stringify(payload),seenAt,seenAt).run();
    if(Number(saved.meta?.changes||0)!==1)throw error;
    return null;
  }
}

function designModelIdentity(value: unknown) {
  // Dosya adı aynen model adıdır. Yalnız uzantı kaldırılır; FINAL/SON gibi
  // modelin gerçek adının parçası olabilecek kelimeler silinmez.
  return text(value).replace(/\.[^.]+$/, "").replace(/\s+/g, " ").trim();
}
async function insertCloudDesignRelation(c:Context<AppEnv>,slug:string,fileAssetId:string,entityId:string,relationType:string,metadata:Row={}){
  if(!entityId) return;
  // Tek bir Drive asset + model + rol bağlantısı tekrar taramalarda çoğalmaz.
  const existing=await c.env.DB.prepare("SELECT id FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=? AND entity_type='MODEL' AND entity_id=? AND relation_type=? LIMIT 1")
    .bind(slug,fileAssetId,entityId,relationType).first<Row>();
  if(existing?.id)return;
  const ts=now();
  await c.env.DB.prepare(`INSERT OR IGNORE INTO file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,is_primary,confidence,source,metadata,created_at,updated_at) VALUES(?,?,?,?,?,?,0,1,'CLOUD_RULE',?,?,?)`)
    .bind(crypto.randomUUID(),slug,fileAssetId,"MODEL",entityId,relationType,JSON.stringify(metadata),ts,ts).run();
}
// Tek HTTP/scheduled batch boyunca model adlarını yalnız bir defa oku.
const knownModelsByRequest=new WeakMap<object,Map<string,Promise<string[]>>>();
async function knownDesignModelNames(c:Context<AppEnv>,slug:string){
  let cache=knownModelsByRequest.get(c);
  if(!cache){cache=new Map();knownModelsByRequest.set(c,cache);}
  if(!cache.has(slug))cache.set(slug,(async()=>{
    const rows=await c.env.DB.prepare("SELECT model_name,model_code FROM model_records WHERE main_company_slug=? AND COALESCE(TRIM(deleted_at),'')='' LIMIT 10000")
      .bind(slug).all<Row>();
    return [...new Set((rows.results||[]).flatMap((row:Row)=>[text(row.model_name),text(row.model_code)]).filter(Boolean))];
  })());
  return await cache.get(slug)!;
}
function isGenericStd02CardName(name:unknown){ return /^MODEL\.(?:JPE?G|PNG|WEBP)$/i.test(text(name)); }

async function syncCloudDesignBinding(c:Context<AppEnv>,slug:string,connectionId:string,fileAssetId:string,item:Row,relativePath:string,provider:string,freshDriveDelta=false){
  const result=await c.env.DB.prepare(`SELECT module_code,purpose_code,root_path
      FROM file_hub_bindings
     WHERE main_company_slug=? AND storage_connection_id=? AND read_enabled=1 AND sync_enabled=1
       AND module_code IN ('DESEN','DTF','IMALAT')
     ORDER BY LENGTH(root_path) DESC`).bind(slug,connectionId).all<Row>();
  const binding=selectCloudModelBinding(result.results||[],relativePath,text(item.name));
  if(!binding)return null;
  const extension=upper(text(item.name).split(".").pop());
  const classified=classifyDesignSourcePath(binding,relativePath);
  const purposeCode=classified.isDtf && extension!=="PDF" ? "MODEL_SOURCE" : classified.purposeCode;
  // Provider identity wins on all four DESEN purposes, not just MODEL.jpg.
  // An old relation must not be silently replaced by a filename after rename.
  const existingLinks=await c.env.DB.prepare(
    "SELECT DISTINCT r.entity_id,r.relation_type,r.source,r.metadata,m.id,m.model_name,m.company_id,m.customer_id,m.status,m.deleted_at FROM file_hub_relations r LEFT JOIN model_records m ON m.id=r.entity_id AND m.main_company_slug=r.main_company_slug WHERE r.main_company_slug=? AND r.file_asset_id=? AND r.entity_type='MODEL'"
  ).bind(slug,fileAssetId).all<Row>();
  const linked=existingLinks.results||[];
  const isRgb=purposeCode==="MODEL_IMAGE";
  if(isRgb&&technicalPreviewName(item.name))return null;
  const relationType=classified.isDtf ? (extension==="PDF"?"RIP_PDF":"DTF_SOURCE") : purposeCode;
  if(linked.length){
    const compatible=linked.every(row=>text(row.id)===text(row.entity_id)&&!text(row.deleted_at)&&
      !["ARCHIVE","ARCHIVED","CANCELLED","IPTAL"].includes(upper(row.status))&&
      (text(row.relation_type)===relationType||(isRgb&&text(row.relation_type)==="REVISION_IMAGE")));
    if(!compatible)return null;
    // Reviewed historical archive relations must not drive the legacy cover or operation updater.
    const unique=[...new Map(linked.filter(row=>text(row.source)!=="DESEN_ARCHIVE_REVIEW"&&!["DETACHED","HISTORY"].includes(text(json(row.metadata).designRevision?.state))).map(row=>[text(row.id),row])).values()];
    if(!unique.length)return null;
    // Existing multi-model outgoing PSDs retain every explicit relation.
    // For a non-shared source do not guess which one owns the file.
    if(unique.length>1&&purposeCode!=="OUTGOING_DESIGN")return null;
    let first:Row|null=null,matchedCount=0;
    for(const link of unique){
      const companyId=text(link.company_id||link.customer_id);
      if(!companyId)continue; // unresolved customer stays in the existing index.
      const synced=await syncFileHubDesignModel(c,{slug,fileAssetId,modelName:link.model_name,
        canonicalModelId:link.id,companyId,purposeCode,extension,isDtf:classified.isDtf,
        fileName:text(item.name),mimeType:text(item.mimeType),sizeBytes:Number(item.size||0),
        sha256:text(item.sha256||item.checksum),sourceModifiedAt:text(item.modifiedAt),createdAt:text(item.createdAt),
        relativePath,providerType:provider,storageConnectionId:connectionId,
        freshDriveDelta:freshDriveDelta&&provider==="GOOGLE_DRIVE"&&isRgb});
      if(synced?.modelId){first||=synced;matchedCount++;}
    }
    return first?{...first,matchedCount}:null;
  }
  // A generic STD-02 card never creates a model called MODEL.
  if(isGenericStd02CardName(item.name))return null;
  const names=await knownDesignModelNames(c,slug);
  const sourceStem=designModelIdentity(item.name);
  const candidates=selectDesignFileModelCandidates(names,text(item.name),purposeCode,classified.folderModelName);
  const ambiguousRgb=isRgb&&!candidates.length&&matchExistingDesignModelNames(names,sourceStem,{multi:true}).length>0;
  // Yeni model oluşturabilen tek legacy akış: tam yeni RGB dosya adı.
  // PSD, PDF, AI, DTF ve kalıp dosyası tek başına yeni model oluşturamaz.
  const selected=candidates.length ? candidates
    : isRgb && !classified.folderModelName && !ambiguousRgb && !technicalPreviewName(sourceStem) ? [sourceStem] : [];
  if(!selected.length)return null;
  let first:Row|null=null, matchedCount=0;
  for(const modelName of selected){
    const synced = await syncFileHubDesignModel(c,{
      slug,fileAssetId,modelName,purposeCode,isDtf:classified.isDtf,
      fileName:text(item.name),extension,mimeType:text(item.mimeType),sizeBytes:Number(item.size||0),
      sha256:text(item.sha256||item.checksum),sourceModifiedAt:text(item.modifiedAt),createdAt:text(item.createdAt),relativePath,providerType:provider,storageConnectionId:connectionId,
      freshDriveDelta: freshDriveDelta && provider === "GOOGLE_DRIVE" && isRgb,
    });
    if(!synced?.modelId)continue;
    await insertCloudDesignRelation(c,slug,fileAssetId,synced.modelId,synced.role==="REVISION_IMAGE"?"REVISION_IMAGE":relationType,
      {moduleCode:upper(binding.module_code),purposeCode,relativePath,provider,isDtf:classified.isDtf});
    matchedCount+=1;
    first ||= synced;
  }
  return first ? {...first,matchedCount} : null;
}



/** STD-02: read exactly one provider file and its real ancestors, then reuse the
 * shared index/relationship engine. No archive walk and no filename-created model. */
export async function indexStd02DriveFile(c:Context<AppEnv>,slug:string,input:Row){
  const connectionId=text(input.storageConnectionId),fileId=text(input.providerFileId),modelId=text(input.modelId),companyId=text(input.companyId),folderId=text(input.modelFolderId),purposeCode=upper(input.purposeCode);
  const fail=(code:string)=>Object.assign(Error(code),{code});
  if(!connectionId||!fileId||!modelId||!companyId||!folderId||![ "MODEL_IMAGE","MODEL_SOURCE","PLACEMENT","OUTGOING_DESIGN"].includes(purposeCode))throw fail("STD02_FILE_FIELDS_INVALID");
  const model=await c.env.DB.prepare("SELECT id,model_name,company_id,customer_id,status,image_url FROM model_records WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1").bind(modelId,slug).first<Row>();
  if(!model||text(model.company_id||model.customer_id)!==companyId||upper(model.status)==="ARCHIVE")throw fail("MODEL_ID_CONFLICT");
  const connection=await c.env.DB.prepare("SELECT metadata,remote_root_id,provider_type,is_active,sync_mode FROM file_hub_connections WHERE id=? AND main_company_slug=? LIMIT 1").bind(connectionId,slug).first<Row>();
  if(!connection||Number(connection.is_active)!==1||upper(connection.provider_type)!=="GOOGLE_DRIVE"||upper(connection.sync_mode)!=="CLOUD_API")throw fail("STORAGE_CONNECTION_INVALID");
  const {accessToken}=await connectionAccount(c,slug,connectionId);
  const requestedRoot=text(connection.remote_root_id)||"root";
  const rootId=requestedRoot==="root"?text((await providerJson("https://www.googleapis.com/drive/v3/files/root?fields=id",accessToken)).id):requestedRoot;
  if(!rootId)throw fail("STORAGE_ROOT_UNVERIFIED");
  const meta=await providerJson("https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(fileId)+"?fields=id,name,mimeType,size,createdTime,modifiedTime,md5Checksum,sha256Checksum,parents,trashed,webViewLink&supportsAllDrives=true",accessToken);
  if(text(meta.id)!==fileId||meta.trashed||!text(meta.modifiedTime)||!Number(meta.size)||!Array.isArray(meta.parents)||meta.parents.length!==1)throw fail("PROVIDER_FILE_UNVERIFIED");
  const verifiedHash=text(meta.sha256Checksum).toLowerCase(),expectedHash=text(input.sha256).toLowerCase();
  if(expectedHash&&(!/^[0-9a-f]{64}$/.test(expectedHash)||verifiedHash!==expectedHash))throw fail("HASH_UNVERIFIED_OR_MISMATCH");
  const parent=text(meta.parents[0]),cache=new Map<string,Row|null>();
  const base=await googleRelativeFolderPath(accessToken,parent,rootId,cache);
  const modelFolder=await googleRelativeFolderPath(accessToken,folderId,rootId,cache);
  if(base===null||!modelFolder)throw fail("FILE_OUTSIDE_STORAGE_ROOT");
  const relativePath=base?base+"/"+text(meta.name):text(meta.name);
  const bindings=await c.env.DB.prepare("SELECT module_code,purpose_code,root_path FROM file_hub_bindings WHERE main_company_slug=? AND storage_connection_id=? AND module_code='DESEN' AND read_enabled=1 AND sync_enabled=1").bind(slug,connectionId).all<Row>();
  const binding=selectCloudModelBinding(bindings.results||[],relativePath,text(meta.name));
  const sourceBinding=selectCloudModelBinding(bindings.results||[],modelFolder+"/check.psd","check.psd");
  const oldLinks=await c.env.DB.prepare("SELECT DISTINCT r.entity_id,r.relation_type,l.file_asset_id,l.is_available FROM file_hub_locations l JOIN file_hub_relations r ON r.file_asset_id=l.file_asset_id AND r.main_company_slug=l.main_company_slug WHERE l.main_company_slug=? AND l.storage_connection_id=? AND l.provider_file_id=? AND r.entity_type='MODEL'").bind(slug,connectionId,fileId).all<Row>();
  if((oldLinks.results||[]).some(row=>text(row.entity_id)!==modelId))throw fail("FILE_ALREADY_LINKED_OTHER_MODEL");
  const sameIndexedCover=(oldLinks.results||[]).some(row=>text(row.entity_id)===modelId&&text(row.relation_type)==="MODEL_IMAGE"&&Number(row.is_available)===1&&text(model.image_url)==="/api/file-hub/files/"+encodeURIComponent(text(row.file_asset_id))+"/preview");
  const exactSourceCover=isExactModelSourceCover({purpose:purposeCode,selectedBinding:upper(binding?.purpose_code),sourceBinding:upper(sourceBinding?.purpose_code),fileParentId:parent,modelFolderId:folderId,folderPath:modelFolder,modelName:text(model.model_name),fileName:text(meta.name),hasCover:Boolean(text(model.image_url))&&!sameIndexedCover});
  if(!binding||!sourceBinding||upper(sourceBinding.purpose_code)!=="MODEL_SOURCE"||(upper(binding.purpose_code)!==purposeCode&&!exactSourceCover))throw fail("DESEN_BINDING_MISMATCH");
  const extension=upper(text(meta.name).split(".").pop());
  if(purposeCode==="MODEL_IMAGE"){
    if(!["JPG","JPEG","PNG","WEBP"].includes(extension)||!["image/jpeg","image/png","image/webp"].includes(text(meta.mimeType)))throw fail("CARD_IMAGE_INVALID");
  }else if(purposeCode==="MODEL_SOURCE" && !(base===modelFolder||base.startsWith(modelFolder+"/")))throw fail("MODEL_FOLDER_FILE_MISMATCH");
  const raw=text(connection.metadata),metadata=json(connection.metadata);
  if((Date.parse(text(metadata.cloudSyncLeaseUntil))||0)>Date.now())throw fail("FILE_HUB_BUSY");
  const leaseId=crypto.randomUUID();
  const claimed=await c.env.DB.prepare("UPDATE file_hub_connections SET metadata=? WHERE id=? AND main_company_slug=? AND COALESCE(metadata,'')=? AND is_active=1").bind(JSON.stringify({...metadata,cloudSyncLeaseId:leaseId,cloudSyncLeaseUntil:new Date(Date.now()+180000).toISOString()}),connectionId,slug,raw).run();
  if(Number(claimed.meta?.changes||0)!==1)throw fail("FILE_HUB_BUSY");
  try{
    const item={id:fileId,name:text(meta.name),mimeType:text(meta.mimeType),size:Number(meta.size),modifiedAt:text(meta.modifiedTime),createdAt:text(meta.createdTime),sha256:verifiedHash,checksum:text(meta.md5Checksum),webUrl:text(meta.webViewLink)};
    const indexed=await upsertCloudFile(c,slug,connectionId,"GOOGLE_DRIVE",item,relativePath,now());
    const existingRelations=await c.env.DB.prepare("SELECT entity_id,relation_type FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=? AND entity_type='MODEL'").bind(slug,indexed.assetId).all<Row>();
    if((existingRelations.results||[]).some(row=>text(row.entity_id)!==modelId))throw fail("FILE_ALREADY_LINKED_OTHER_MODEL");
    const synced=await syncFileHubDesignModel(c,{slug,fileAssetId:indexed.assetId,canonicalModelId:modelId,companyId,modelName:model.model_name,purposeCode,extension,
      fileName:item.name,mimeType:item.mimeType,sizeBytes:item.size,sha256:verifiedHash,sourceModifiedAt:item.modifiedAt,relativePath,providerType:"GOOGLE_DRIVE",storageConnectionId:connectionId,freshDriveDelta:(indexed.changed||!(existingRelations.results||[]).length)&&purposeCode==="MODEL_IMAGE"});
    if(!synced||synced.modelId!==modelId)throw fail("MODEL_FILE_WRITE_UNVERIFIED");
    const relationType=synced.role==="REVISION_IMAGE"?"REVISION_IMAGE":purposeCode;
    await insertCloudDesignRelation(c,slug,indexed.assetId,modelId,relationType,{source:"STD02",modelFolderId:folderId,providerFileId:fileId,sha256:verifiedHash||null});
    const proof=await c.env.DB.prepare("SELECT a.id,l.provider_file_id,r.relation_type FROM file_hub_assets a JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1 JOIN file_hub_relations r ON r.file_asset_id=a.id AND r.main_company_slug=a.main_company_slug WHERE a.id=? AND a.main_company_slug=? AND a.status='AVAILABLE' AND l.storage_connection_id=? AND l.provider_file_id=? AND r.entity_type='MODEL' AND r.entity_id=? AND r.relation_type=? LIMIT 1").bind(indexed.assetId,slug,connectionId,fileId,modelId,relationType).first<Row>();
    if(!proof)throw fail("FILE_RELATION_READBACK_FAILED");
    const workflow=await c.env.DB.prepare("SELECT data FROM json_store WHERE scope='DESEN_WORKFLOW_MODEL' AND main_company_slug=? AND file_name=? LIMIT 1").bind(slug,modelId).first<Row>();
    const savedFiles=json(workflow?.data).files;
    if(!Array.isArray(savedFiles)||!savedFiles.some((file:Row)=>text(file.fileHubAssetId||file.id)===indexed.assetId&&text(file.role)===synced.role))throw fail("MODEL_FILE_WRITE_UNVERIFIED");
    if(relationType==="MODEL_IMAGE"){
      const actual=await c.env.DB.prepare("SELECT image_url FROM model_records WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1").bind(modelId,slug).first<Row>();
      if(text(actual?.image_url)!=="/api/file-hub/files/"+encodeURIComponent(indexed.assetId)+"/preview")throw fail("MODEL_IMAGE_READBACK_FAILED");
    }
    // Only a production-checked DESEN caller can explicitly publish this exact revision.
    // Provider modifications revoke the old publication until verified again.
    if(input.publishForViewer===true && relationType!=="REVISION_IMAGE"){
      if(!/^[0-9a-f]{64}$/.test(verifiedHash))throw fail("VIEWER_SHA256_REQUIRED");
      await c.env.DB.prepare("UPDATE file_hub_relations SET metadata=json_set(CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,'$.viewerPublished',1,'$.viewerProviderModifiedAt',?,'$.viewerProviderFileId',?,'$.viewerStorageConnectionId',?,'$.viewerSha256',?),updated_at=? WHERE main_company_slug=? AND file_asset_id=? AND entity_type='MODEL' AND entity_id=? AND relation_type=?").bind(item.modifiedAt,fileId,connectionId,verifiedHash,now(),slug,indexed.assetId,modelId,relationType).run();
      const published=await c.env.DB.prepare("SELECT 1 AS verified FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=? AND entity_type='MODEL' AND entity_id=? AND relation_type=? AND json_extract(metadata,'$.viewerPublished')=1 AND json_extract(metadata,'$.viewerProviderModifiedAt')=? AND json_extract(metadata,'$.viewerProviderFileId')=? AND json_extract(metadata,'$.viewerStorageConnectionId')=? AND json_extract(metadata,'$.viewerSha256')=? LIMIT 1").bind(slug,indexed.assetId,modelId,relationType,item.modifiedAt,fileId,connectionId,verifiedHash).first<Row>();
      if(!published)throw fail("VIEWER_PUBLICATION_UNVERIFIED");
    }
    return {modelFolderId:folderId,providerFileId:fileId,assetId:indexed.assetId,relationType,role:synced.role,sha256:verifiedHash||null,viewerPublished:input.publishForViewer===true&&relationType!=="REVISION_IMAGE"};
  }finally{
    await c.env.DB.prepare("UPDATE file_hub_connections SET metadata=json_set(metadata,'$.cloudSyncLeaseId',NULL,'$.cloudSyncLeaseUntil',NULL) WHERE id=? AND main_company_slug=? AND json_extract(metadata,'$.cloudSyncLeaseId')=?").bind(connectionId,slug,leaseId).run();
  }
}

function archiveParts(relativePath: unknown, fallbackName: unknown) {
  const parts=text(relativePath).replace(/\\/g,"/").split("/").map(text).filter(Boolean);
  const fileName=parts.pop()||text(fallbackName)||"belge";
  return{folders:parts,fileName};
}
function googleQueryValue(value: unknown){return text(value).replace(/\\/g,"\\\\").replace(/'/g,"\\'")}
async function googleChildFolder(token:string,parentId:string,name:string){
  const q=`'${googleQueryValue(parentId||"root")}' in parents and name='${googleQueryValue(name)}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const params=new URLSearchParams({q,fields:"files(id,name)",pageSize:"10",spaces:"drive"});
  const payload=await providerJson(`https://www.googleapis.com/drive/v3/files?${params}`,token);
  const existing=(Array.isArray(payload.files)?payload.files:[]).find((row:Row)=>text(row.name)===name);
  if(existing?.id)return text(existing.id);
  const created=await providerJson("https://www.googleapis.com/drive/v3/files?fields=id,name",token,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name,mimeType:"application/vnd.google-apps.folder",parents:[parentId||"root"]})});
  return text(created.id);
}
async function ensureGooglePath(token:string,rootId:string,folders:string[]){
  let parent=rootId||"root";
  for(const folder of folders)parent=await googleChildFolder(token,parent,folder);
  return parent;
}
async function googleExistingFile(token:string,parentId:string,name:string){
  const q=`'${googleQueryValue(parentId||"root")}' in parents and name='${googleQueryValue(name)}' and trashed=false and mimeType!='application/vnd.google-apps.folder'`;
  const params=new URLSearchParams({q,fields:"files(id,name,webViewLink)",pageSize:"10",spaces:"drive"});
  const payload=await providerJson(`https://www.googleapis.com/drive/v3/files?${params}`,token);
  return(Array.isArray(payload.files)?payload.files:[]).find((row:Row)=>text(row.name)===name)||null;
}
async function googleUpload(token:string,parentId:string,fileName:string,mimeType:string,bytes:ArrayBuffer,noOverwrite=false){
  const existing=await googleExistingFile(token,parentId,fileName);
  if(noOverwrite&&existing)throw Object.assign(new Error("Aynı isimli dosya Drive arşivinde mevcut; orijinalin üzerine yazılmadı."),{code:"ARCHIVE_NAME_COLLISION",status:409});
  const updateId=text(existing?.id),method=updateId?"PATCH":"POST";
  const initUrl=updateId
    ?`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(updateId)}?uploadType=resumable&fields=id,name,mimeType,size,createdTime,modifiedTime,sha256Checksum,webViewLink`
    :"https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,createdTime,modifiedTime,sha256Checksum,webViewLink";
  const metadata=updateId?{name:fileName}:{name:fileName,parents:[parentId||"root"]};
  const init=await fetch(initUrl,{method,headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json; charset=UTF-8","X-Upload-Content-Type":mimeType||"application/octet-stream","X-Upload-Content-Length":String(bytes.byteLength)},body:JSON.stringify(metadata)});
  if(!init.ok)throw Object.assign(new Error(`Google Drive upload oturumu HTTP ${init.status} döndürdü.`),{code:"GOOGLE_UPLOAD_SESSION_FAILED",status:init.status});
  const location=text(init.headers.get("Location"));if(!location)throw Object.assign(new Error("Google Drive upload oturum adresi dönmedi."),{code:"GOOGLE_UPLOAD_LOCATION_MISSING"});
  const upload=await fetch(location,{method:"PUT",headers:{"Content-Type":mimeType||"application/octet-stream","Content-Length":String(bytes.byteLength)},body:bytes});
  const payload=await upload.json().catch(()=>({})) as Row;
  if(!upload.ok)throw Object.assign(new Error(text(payload?.error?.message)||`Google Drive upload HTTP ${upload.status} döndürdü.`),{code:"GOOGLE_UPLOAD_FAILED",status:upload.status});
  return{id:text(payload.id||updateId),name:text(payload.name||fileName),webUrl:text(payload.webViewLink||existing?.webViewLink),provider:"GOOGLE_DRIVE",sha256:text(payload.sha256Checksum),size:Number(payload.size||0),createdAt:text(payload.createdTime),modifiedAt:text(payload.modifiedTime)};
}
function microsoftChildrenUrl(driveId:string,parentId:string){
  if(driveId)return parentId&&parentId!=="root"
    ?`https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(parentId)}/children`
    :`https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/root/children`;
  return parentId&&parentId!=="root"
    ?`https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(parentId)}/children`
    :"https://graph.microsoft.com/v1.0/me/drive/root/children";
}
async function ensureMicrosoftPath(token:string,rootId:string,driveId:string,folders:string[]){
  let parent=rootId||"root";
  for(const name of folders){
    const children=await listMicrosoftChildren(token,parent,driveId,true);
    const existing=children.find(row=>row.isFolder&&text(row.name)===name);
    if(existing?.id){parent=text(existing.id);continue}
    const created=await providerJson(microsoftChildrenUrl(driveId,parent),token,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name,folder:{}, "@microsoft.graph.conflictBehavior":"fail"})});
    parent=text(created.id);
    if(!parent)throw Object.assign(new Error(`${name} bulut klasörü oluşturulamadı.`),{code:"MICROSOFT_FOLDER_CREATE_FAILED"});
  }
  return parent;
}
function microsoftContentUrl(driveId:string,parentId:string,fileName:string){
  const encoded=encodeURIComponent(fileName);
  if(driveId)return parentId&&parentId!=="root"
    ?`https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(parentId)}:/${encoded}:/content`
    :`https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/root:/${encoded}:/content`;
  return parentId&&parentId!=="root"
    ?`https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(parentId)}:/${encoded}:/content`
    :`https://graph.microsoft.com/v1.0/me/drive/root:/${encoded}:/content`;
}
async function microsoftUpload(token:string,driveId:string,parentId:string,fileName:string,mimeType:string,bytes:ArrayBuffer){
  const response=await fetch(microsoftContentUrl(driveId,parentId,fileName),{method:"PUT",headers:{Authorization:`Bearer ${token}`,"Content-Type":mimeType||"application/octet-stream"},body:bytes});
  const payload=await response.json().catch(()=>({})) as Row;
  if(!response.ok)throw Object.assign(new Error(text(payload?.error?.message)||`Microsoft Graph upload HTTP ${response.status} döndürdü.`),{code:"MICROSOFT_UPLOAD_FAILED",status:response.status});
  return{id:text(payload.id),name:text(payload.name||fileName),webUrl:text(payload.webUrl),provider:"MICROSOFT"};
}

// Private personnel archive: only called by the authorized IK document routes.
async function ikPrivateGoogleFolder(c:Context<AppEnv>,slug:string){
 const binding=await readIkPersonnelBinding(c.env.DB,slug);
 if(binding.state!=="CONFIGURED_UNVERIFIED")throw Error("IK_ARCHIVE_BINDING_INVALID");
 const {link,accessToken}=await connectionAccount(c,slug,binding.connectionId);
 if(Number(link.is_active)!==1||upper(link.provider_type)!=="GOOGLE_DRIVE"||upper(link.sync_mode)!=="CLOUD_API")throw Error("IK_ARCHIVE_CONNECTION_INVALID");
 let parent=text(link.remote_root_id)||"root";
 for(const name of binding.root){
  const q="'"+googleQueryValue(parent)+"' in parents and name='"+googleQueryValue(name)+"' and trashed=false";
  const listing=await providerJson("https://www.googleapis.com/drive/v3/files?"+new URLSearchParams({q,fields:"nextPageToken,files(id,name,mimeType,capabilities(canAddChildren))",pageSize:"100",spaces:"drive"}),accessToken);
  const found=Array.isArray(listing.files)?listing.files:[];
  if(listing.nextPageToken||found.length!==1||found[0].mimeType!=="application/vnd.google-apps.folder")throw Error("IK_ARCHIVE_ROOT_UNVERIFIED");
  if(found[0].capabilities?.canAddChildren===false)throw Error("IK_ARCHIVE_ROOT_READ_ONLY");
  parent=text(found[0].id);
 }
 if(!parent||!text(c.env.FILE_HUB_OAUTH_KEY))throw Error("IK_ARCHIVE_KEY_OR_ROOT_MISSING");
 return {binding,accessToken,parent};
}
export async function verifyIkPrivateGoogleFolder(c:Context<AppEnv>,slug:string){
 await ikPrivateGoogleFolder(c,slug);
 return {state:"FOLDER_VERIFIED",providerVerified:true,writeVerified:false};
}
export async function archiveIkPrivateDocument(c:Context<AppEnv>,slug:string,employeeId:string,documentId:string,bytes:ArrayBuffer){
 const {binding,accessToken,parent}=await ikPrivateGoogleFolder(c,slug);
 const encrypted=await sealIkArchive(bytes,text(c.env.FILE_HUB_OAUTH_KEY),slug,employeeId,documentId);
 const sha256=await ikArchiveSha256(encrypted);
 // Opaque name and encrypted bytes only. Never put personal metadata into File Hub.
 const uploaded=await googleUpload(accessToken,parent,"ky-private-"+documentId+".kyenc","application/octet-stream",encrypted,true);
 if(!uploaded.id||uploaded.size!==encrypted.byteLength||uploaded.sha256&&uploaded.sha256.toLowerCase()!==sha256)throw Error("IK_ARCHIVE_UPLOAD_UNVERIFIED");
 const readback=await readIkArchiveBytes(uploaded.id,accessToken,encrypted.byteLength);
 if(await ikArchiveSha256(readback)!==sha256)throw Error("IK_ARCHIVE_READBACK_MISMATCH");
 return {connectionId:binding.connectionId,providerId:uploaded.id,size:encrypted.byteLength,sha256};
}
export async function readIkPrivateDocument(c:Context<AppEnv>,slug:string,employeeId:string,documentId:string,ref:{connectionId:string;providerId:string;size:number;sha256:string}){
 const {link,accessToken}=await connectionAccount(c,slug,ref.connectionId);
 if(Number(link.is_active)!==1||upper(link.provider_type)!=="GOOGLE_DRIVE"||upper(link.sync_mode)!=="CLOUD_API")throw Error("IK_ARCHIVE_CONNECTION_INVALID");
 const encrypted=await readIkArchiveBytes(ref.providerId,accessToken,ref.size);
 if(await ikArchiveSha256(encrypted)!==ref.sha256)throw Error("IK_ARCHIVE_READBACK_MISMATCH");
 return openIkArchive(encrypted,text(c.env.FILE_HUB_OAUTH_KEY),slug,employeeId,documentId);
}
// Accounting originals: use the existing folder tree, never overwrite a
// different original, and recover an identical upload after a lost response.
async function uniqueGoogleArchiveChild(token:string,parent:string,name:string,folder:boolean){
 const q="'"+googleQueryValue(parent)+"' in parents and name='"+googleQueryValue(name)+"' and trashed=false";
 const raw=await providerJson("https://www.googleapis.com/drive/v3/files?"+new URLSearchParams({q,fields:"nextPageToken,incompleteSearch,files(id,name,mimeType,size,sha256Checksum,webViewLink)",pageSize:"100",spaces:"drive"}),token);
 const found=Array.isArray(raw.files)?raw.files:[];
 if(raw.nextPageToken||raw.incompleteSearch||found.length>1||found.some((x:Row)=>text(x.name)!==name||(x.mimeType==="application/vnd.google-apps.folder")!==folder))throw Error("ARCHIVE_NAME_COLLISION");
 return found[0]||null;
}
async function verifiedGoogleAccountingOriginal(token:string,rootId:string,parts:{folders:string[];fileName:string},mime:string,bytes:ArrayBuffer){
 let parent=rootId;
 for(const name of parts.folders){
  if(!name||name==="."||name===".."||/[\x00-\x1f]/.test(name))throw Error("ARCHIVE_PATH_INVALID");
  const folder=await uniqueGoogleArchiveChild(token,parent,name,true);
  if(!folder?.id)throw Error("ARCHIVE_FOLDER_UNVERIFIED");
  parent=text(folder.id);
 }
 let found=await uniqueGoogleArchiveChild(token,parent,parts.fileName,false);
 if(!found){await googleUpload(token,parent,parts.fileName,mime,bytes,true);found=await uniqueGoogleArchiveChild(token,parent,parts.fileName,false)}
 if(!found?.id)throw Error("ARCHIVE_ORIGINAL_ID_MISSING");
 const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
 const checks=originalChecks(found,mime,bytes.byteLength,sha);
 if(checks.size!=="MATCH"||checks.mime!=="MATCH"||checks.sha256==="MISMATCH")throw Error("ARCHIVE_ORIGINAL_CONFLICT");
 // Provider SHA-256 is independently re-read after upload; also read back
 // ordinary XML/PDF bytes using the bounded Google-only media reader.
 if(bytes.byteLength>=20&&bytes.byteLength<=8*1024*1024){
  const actual=await readBoundedGoogleOriginal(text(found.id),token,bytes.byteLength);
  const actualSha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",actual)),n=>n.toString(16).padStart(2,"0")).join("");
  if(actualSha!==sha)throw Error("ARCHIVE_ORIGINAL_SHA256_MISMATCH");
 }else if(checks.sha256!=="MATCH")throw Error("ARCHIVE_ORIGINAL_SHA256_UNAVAILABLE");
 return {id:text(found.id),name:text(found.name),webUrl:text(found.webViewLink),sha256:sha,size:bytes.byteLength,parentId:parent};
}
export async function archiveFileToCloudConnection(c:Context<AppEnv>,slug:string,connectionId:string,input:{relativePath:string;fileName:string;mimeType?:string;bytes:ArrayBuffer;noOverwrite?:boolean;verifyOriginal?:boolean}){
  const {link,accessToken}=await connectionAccount(c,slug,connectionId);
  if(Number(link.is_active)===0)throw Object.assign(new Error("Bulut depolama servisi pasif."),{code:"CONNECTION_DISABLED"});
  if(upper(link.sync_mode)!=="CLOUD_API")throw Object.assign(new Error("Seçilen hedef doğrudan bulut API bağlantısı değil."),{code:"NOT_CLOUD_API"});
  const provider=upper(link.provider_type),driveId=text(link.provider_drive_id),rootId=text(link.remote_root_id)||"root",parts=archiveParts(input.relativePath,input.fileName);
  if(input.noOverwrite&&provider!=="GOOGLE_DRIVE")throw Object.assign(new Error("Üzerine yazmama koruması bu işlemde yalnız Google Drive için doğrulanmıştır."),{code:"CREATE_ONLY_PROVIDER_UNSUPPORTED",status:422});
  if(provider==="GOOGLE_DRIVE"){
    if(input.verifyOriginal)return{...(await verifiedGoogleAccountingOriginal(accessToken,rootId,parts,text(input.mimeType)||"application/octet-stream",input.bytes)),providerType:provider,relativePath:text(input.relativePath)};
    const parentId=await ensureGooglePath(accessToken,rootId,parts.folders);
    return{...(await googleUpload(accessToken,parentId,parts.fileName,text(input.mimeType)||"application/octet-stream",input.bytes,input.noOverwrite===true)),providerType:provider,parentId,relativePath:text(input.relativePath)};
  }
  if(provider==="DROPBOX"){
    const path=await dropboxArchivePath(accessToken,rootId,parts.folders,parts.fileName);
    return{...(await dropboxArchiveUpload(accessToken,path,input.bytes)),providerType:provider,relativePath:text(input.relativePath)};
  }
  if(["ONEDRIVE","SHAREPOINT"].includes(provider)){
    const parentId=await ensureMicrosoftPath(accessToken,rootId,driveId,parts.folders);
    return{...(await microsoftUpload(accessToken,driveId,parentId,parts.fileName,text(input.mimeType)||"application/octet-stream",input.bytes)),providerType:provider,parentId,relativePath:text(input.relativePath)};
  }
  throw Object.assign(new Error("Bu File Hub sağlayıcısı doğrudan bulut arşivlemeyi desteklemiyor."),{code:"CLOUD_ARCHIVE_PROVIDER_UNSUPPORTED"});
}


/**
 * Yalnız sunucu-içi güvenli çağrılar içindir. Dış denetçi ve normal ERP izin
 * kontrolleri çağıran route'ta yapılır. Sağlayıcıya özel dosya kimliği istemciye
 * veya açık paylaşıma verilmez.
 */
export async function streamComplianceFileHubAsset(c:Context<AppEnv>,slug:string,assetId:string){
  const row=await c.env.DB.prepare(`SELECT a.file_name,a.mime_type,l.provider_file_id,
    x.oauth_account_id,x.provider_drive_id,c.provider_type
    FROM file_hub_assets a
    JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug
       AND l.location_role='PRIMARY' AND l.is_available=1
    JOIN file_hub_connections c ON c.id=l.storage_connection_id AND c.main_company_slug=l.main_company_slug AND c.is_active=1
    JOIN file_hub_cloud_connection_accounts x ON x.connection_id=c.id AND x.main_company_slug=c.main_company_slug
    WHERE a.id=? AND a.main_company_slug=? LIMIT 1`).bind(assetId,slug).first<Row>();
  if(!row||!text(row.provider_file_id))throw Object.assign(new Error("File Hub orijinal dosya konumu bulunamadı."),{code:"ARCHIVE_FILE_MISSING",status:404});
  const {accessToken}=await usableAccount(c,slug,text(row.oauth_account_id));
  const provider=upper(row.provider_type),id=text(row.provider_file_id),driveId=text(row.provider_drive_id);
  let url="",init:RequestInit={headers:{Authorization:`Bearer ${accessToken}`},redirect:"follow"};
  if(provider==="GOOGLE_DRIVE")url=`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media`;
  else if(["ONEDRIVE","SHAREPOINT"].includes(provider))url=driveId
    ?`https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(id)}/content`
    :`https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(id)}/content`;
  else if(provider==="DROPBOX"){url="https://content.dropboxapi.com/2/files/download";init={method:"POST",headers:{Authorization:`Bearer ${accessToken}`,"Dropbox-API-Arg":JSON.stringify({path:id})}};}
  else throw Object.assign(new Error("Bağlı arşiv sağlayıcısı doğrudan okumayı desteklemiyor."),{code:"ARCHIVE_PROVIDER_UNSUPPORTED",status:422});
  const res=await fetch(url,init);
  if(!res.ok||!res.body)throw Object.assign(new Error(`File Hub orijinaline erişilemedi (HTTP ${res.status}).`),{code:"ARCHIVE_READ_FAILED",status:502});
  const headers=new Headers();
  headers.set("Content-Type",text(row.mime_type)||res.headers.get("Content-Type")||"application/octet-stream");
  headers.set("Content-Disposition",`inline; filename*=UTF-8''${encodeURIComponent(text(row.file_name)||"evrak")}`);
  headers.set("Cache-Control","private, no-store");
  headers.set("X-Content-Type-Options","nosniff");
  return new Response(res.body,{headers});
}

/** Read exactly the published Google Drive revision. No share URL or credential leaves the server. */
export async function streamPublishedDesignViewerFile(c:Context<AppEnv>,slug:string,row:Row){
  const connectionId=text(row.storage_connection_id),fileId=text(row.provider_file_id);
  const {link,accessToken}=await connectionAccount(c,slug,connectionId);
  if(upper(link.provider_type)!=="GOOGLE_DRIVE"||Number(link.is_active)!==1)throw Error("VIEWER_PROVIDER_UNAVAILABLE");
  const limit=VIEWER_MAX_BYTES,expected=text(row.publication_sha256).toLowerCase();
  if(!/^[0-9a-f]{64}$/.test(expected)||!viewerSizeAllowed(row.size_bytes))throw Error("VIEWER_FILE_UNVERIFIED");
  const meta=await providerJson("https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(fileId)+"?fields=id,name,parents,trashed,modifiedTime,sha256Checksum,size&supportsAllDrives=true",accessToken);
  if(text(meta.id)!==fileId||meta.trashed||text(meta.modifiedTime)!==text(row.provider_modified_at)||Number(meta.size)!==Number(row.size_bytes)||text(meta.sha256Checksum).toLowerCase()!==expected)throw Error("VIEWER_REVISION_CHANGED");
  const root=text(link.remote_root_id)||"root";
  const rootId=root==="root"?text((await providerJson("https://www.googleapis.com/drive/v3/files/root?fields=id",accessToken)).id):root;
  if(!rootId||!Array.isArray(meta.parents)||meta.parents.length!==1)throw Error("VIEWER_FILE_LOCATION_UNVERIFIED");
  const folder=await googleRelativeFolderPath(accessToken,text(meta.parents[0]),rootId,new Map<string,Row|null>());
  if(folder===null)throw Error("VIEWER_FILE_LOCATION_UNVERIFIED");
  const path=folder?folder+"/"+text(meta.name):text(meta.name);
  if(path!==text(row.relative_path))throw Error("VIEWER_FILE_LOCATION_CHANGED");
  const bindings=await c.env.DB.prepare("SELECT module_code,purpose_code,root_path FROM file_hub_bindings WHERE main_company_slug=? AND storage_connection_id=? AND module_code='DESEN' AND read_enabled=1 AND sync_enabled=1").bind(slug,connectionId).all<Row>();
  const binding=selectCloudModelBinding(bindings.results||[],path,text(meta.name));
  if(!binding||upper(binding.purpose_code)!==upper(row.relation_type))throw Error("VIEWER_BINDING_CHANGED");
  const response=await fetch("https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(fileId)+"?alt=media&supportsAllDrives=true",{headers:{Authorization:"Bearer "+accessToken},redirect:"follow"});
  if(!response.ok||!response.body)throw Error("VIEWER_FILE_UNAVAILABLE");
  const reader=response.body.getReader(),bytes=new Uint8Array(Number(row.size_bytes));let total=0;
  try{
    while(true){const {done,value}=await reader.read();if(done)break;const next=total+value.byteLength;if(next>limit||next>bytes.byteLength)throw Error("VIEWER_FILE_SIZE_CHANGED");bytes.set(value,total);total=next;}
  }finally{await reader.cancel().catch(()=>{});}
  if(total!==bytes.byteLength)throw Error("VIEWER_FILE_SIZE_CHANGED");
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),byte=>byte.toString(16).padStart(2,"0")).join("");
  if(hash!==expected)throw Error("VIEWER_FILE_HASH_CHANGED");
  return bytes;
}

// Google Drive orijinalini R2'ye kopyalamadan, sağlayıcının küçük JPEG önizlemesini cache'le.
export async function ensureCloudModelImagePreview(c: Context<AppEnv>, slug: string, assetId: string, connectionId=""): Promise<boolean> {
  const row = await c.env.DB.prepare(
    `SELECT a.extension,a.mime_type,a.metadata asset_metadata,l.provider_file_id,l.provider_modified_at,l.storage_connection_id,x.oauth_account_id
       FROM file_hub_assets a
       JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1
       JOIN file_hub_connections sc ON sc.id=l.storage_connection_id AND sc.main_company_slug=l.main_company_slug
       JOIN file_hub_cloud_connection_accounts x ON x.connection_id=sc.id AND x.main_company_slug=sc.main_company_slug
      WHERE a.id=? AND a.main_company_slug=? AND sc.provider_type='GOOGLE_DRIVE' AND sc.is_active=1 AND (?='' OR sc.id=?)
      LIMIT 1`,
  ).bind(assetId,slug,connectionId,connectionId).first<Row>();
  const basicImageExtensions=["JPG","JPEG","PNG","WEBP"];
  const documentPreviewExtensions=["PSD","PSB","AI","PDF","TIF","TIFF"];
  if (!row || ![...basicImageExtensions,...documentPreviewExtensions].includes(upper(row.extension))) return false;
  const { accessToken } = await usableAccount(c,slug,text(row.oauth_account_id));
  const metadata = await providerJson(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(text(row.provider_file_id))}?fields=thumbnailLink,mimeType,modifiedTime,md5Checksum,sha256Checksum,trashed`,
    accessToken,
  );
  const stamp=text(row.provider_modified_at),indexed=json(row.asset_metadata);
  const matchesSource=(m:Row)=>Boolean(stamp&&m.trashed!==true&&text(m.modifiedTime)===stamp&&(!indexed.checksum||text(m.md5Checksum)===text(indexed.checksum))&&(!indexed.providerSha256||text(m.sha256Checksum).toLowerCase()===text(indexed.providerSha256).toLowerCase()));
  if(!matchesSource(metadata))return false;
  const link = text(metadata.thumbnailLink);
  if (!link) return false;
  const thumbnail = new URL(link);
  if (thumbnail.protocol !== "https:" || !(thumbnail.hostname === "googleusercontent.com" ||
      thumbnail.hostname.endsWith(".googleusercontent.com"))) return false;
  const response = await fetch(thumbnail.toString(), { headers: { Authorization:`Bearer ${accessToken}` } });
  if (!response.ok) return false;
  const mime = text(response.headers.get("content-type")).split(";")[0].toLowerCase();
  if (!["image/jpeg","image/png","image/webp"].includes(mime)) return false;
  let bytes:Uint8Array;
  try{bytes=await readBoundedFileBody(response.body,2_000_000,Number(response.headers.get("content-length")||0))}catch{return false}
  if(!supportedThumbnailSignature(bytes,mime))return false;
  // Recheck the provider revision before publishing the small cache object.
  // An immutable revision key and a conditional D1 update prevent a late
  // thumbnail request from overwriting an approved newer/full-canvas preview.
  const current=await providerJson(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(text(row.provider_file_id))}?fields=modifiedTime,md5Checksum,sha256Checksum,trashed`,accessToken);
  if(!matchesSource(current))return false;
  const revision=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([row.storage_connection_id,row.provider_file_id,stamp,text(current.md5Checksum),text(current.sha256Checksum)])))),b=>b.toString(16).padStart(2,"0")).join("");
  const key = `file-hub/previews/cloud/${encodeURIComponent(slug)}/${encodeURIComponent(assetId)}/${revision}`;
  await c.env.FILES.put(key,bytes,{httpMetadata:{contentType:mime}});
  const written=await c.env.DB.prepare(
    `UPDATE file_hub_assets SET preview_storage_key=?,preview_status='READY',updated_at=?
       WHERE id=? AND main_company_slug=? AND status='AVAILABLE'
         AND COALESCE(metadata,'')=COALESCE(?,'')
         AND (preview_storage_key IS NULL OR preview_storage_key='' OR preview_storage_key LIKE 'file-hub/previews/cloud/%')
         AND EXISTS(SELECT 1 FROM file_hub_locations l WHERE l.file_asset_id=file_hub_assets.id AND l.main_company_slug=file_hub_assets.main_company_slug AND l.storage_connection_id=? AND l.provider_file_id=? AND l.provider_modified_at=? AND l.is_available=1)`,
  ).bind(key,now(),assetId,slug,row.asset_metadata??null,row.storage_connection_id,row.provider_file_id,stamp).run();
  return Number(written.meta?.changes||0)===1;
}

/** Stream an authorized PSD/PSB directly from its provider to the existing
 * File Hub Agent. No provider OAuth token, original PSD, or source bytes are
 * persisted in R2/Worker memory. Called only after tenant-scoped agent auth. */
export async function streamCloudPsdPreviewSource(c:Context<AppEnv>,slug:string,assetId:string,claim?:{connectionId:string,providerFileId:string,providerModifiedAt:string,sourceSha256:string}):Promise<Response>{
  const row=await c.env.DB.prepare(
    "SELECT a.extension,a.size_bytes,a.status,a.preview_status,l.provider_file_id,sc.provider_type,x.oauth_account_id,x.provider_drive_id FROM file_hub_assets a JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1 JOIN file_hub_connections sc ON sc.id=l.storage_connection_id AND sc.main_company_slug=l.main_company_slug AND sc.is_active=1 JOIN file_hub_cloud_connection_accounts x ON x.connection_id=sc.id AND x.main_company_slug=sc.main_company_slug WHERE a.id=? AND a.main_company_slug=? AND a.source_type='CLOUD_API' AND (?='' OR (sc.provider_type='GOOGLE_DRIVE' AND l.storage_connection_id=? AND l.provider_file_id=? AND l.provider_modified_at=? AND json_extract(CASE WHEN json_valid(a.metadata) THEN a.metadata ELSE '{}' END,'$.providerSha256')=?)) LIMIT 1"
  ).bind(assetId,slug,claim?.connectionId||"",claim?.connectionId||"",claim?.providerFileId||"",claim?.providerModifiedAt||"",claim?.sourceSha256||"").first<Row>();
  if(!row || !["PSD","PSB"].includes(upper(row.extension)) || upper(row.status)!=="AVAILABLE" || upper(row.preview_status)!=="PROCESSING"){
    throw Object.assign(new Error("PSD görevi bulunamadı."),{code:"SOURCE_NOT_READY",status:409});
  }
  const maxBytes=1024*1024*1024;
  if(Number(row.size_bytes)>maxBytes)throw Object.assign(new Error("PSD boyut sınırı."),{code:"SOURCE_TOO_LARGE",status:413});
  const {accessToken}=await usableAccount(c,slug,text(row.oauth_account_id));
  const provider=upper(row.provider_type),fileId=text(row.provider_file_id),driveId=text(row.provider_drive_id);
  if(!fileId)throw Object.assign(new Error("Dosya bağlantısı yok."),{code:"SOURCE_LOCATION_MISSING",status:404});
  let response:Response;
  if(provider==="GOOGLE_DRIVE"){
    response=await fetch("https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(fileId)+"?alt=media",{headers:{Authorization:"Bearer "+accessToken},redirect:"follow"});
  }else if(provider==="ONEDRIVE"||provider==="SHAREPOINT"){
    const itemUrl=driveId
      ? "https://graph.microsoft.com/v1.0/drives/"+encodeURIComponent(driveId)+"/items/"+encodeURIComponent(fileId)+"/content"
      : "https://graph.microsoft.com/v1.0/me/drive/items/"+encodeURIComponent(fileId)+"/content";
    response=await fetch(itemUrl,{headers:{Authorization:"Bearer "+accessToken},redirect:"follow"});
  }else if(provider==="DROPBOX"){
    response=await fetch("https://content.dropboxapi.com/2/files/download",{method:"POST",headers:{Authorization:"Bearer "+accessToken,"Dropbox-API-Arg":JSON.stringify({path:fileId})}});
  }else throw Object.assign(new Error("Sağlayıcı desteklenmiyor."),{code:"SOURCE_PROVIDER_UNSUPPORTED",status:422});
  if(!response.ok || !response.body)throw Object.assign(new Error("PSD sağlayıcı yanıtı başarısız."),{code:"SOURCE_PROVIDER_FAILED",status:502});
  if(Number(response.headers.get("content-length")||0)>maxBytes) {
    await response.body.cancel();
    throw Object.assign(new Error("PSD boyut sınırı."),{code:"SOURCE_TOO_LARGE",status:413});
  }
  return new Response(response.body,{status:200,headers:{"content-type":"application/octet-stream","cache-control":"private, no-store","x-content-type-options":"nosniff"}});
}

// Read only an already bound, exact Google Drive revision. Never follow a browser URL,
 // use a filename search, or rely on an indexed checksum instead of fresh source bytes.
type PinnedDriveOriginal={providerId:string;fileName:string;mime:string;modifiedAt:string;size:number;sha:string};
export async function readPinnedDriveOriginal(c:Context<AppEnv>,slug:string,connectionId:string,pin:PinnedDriveOriginal){
 const row=await c.env.DB.prepare(`SELECT x.oauth_account_id FROM file_hub_cloud_connection_accounts x JOIN file_hub_connections f
   ON f.id=x.connection_id AND f.main_company_slug=x.main_company_slug
   WHERE x.main_company_slug=? AND x.connection_id=? AND f.provider_type='GOOGLE_DRIVE' AND f.is_active=1 LIMIT 1`).bind(slug,connectionId).first<Row>();
 if(!row?.oauth_account_id)throw Error("PINNED_DRIVE_CONNECTION_UNAVAILABLE");
 const {accessToken}=await usableAccount(c,slug,text(row.oauth_account_id));
 return downloadPinnedDriveOriginal(accessToken,pin);
}
export async function downloadPinnedDriveOriginal(accessToken:string,pin:PinnedDriveOriginal){
 const path="https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(pin.providerId);
 const metaUrl=path+"?fields=id,name,mimeType,modifiedTime,size,sha256Checksum,headRevisionId,trashed&supportsAllDrives=true";
 const requirePin=(m:Row)=>{
  if(m.trashed!==false||m.id!==pin.providerId||m.name!==pin.fileName||m.mimeType!==pin.mime||
     m.modifiedTime!==pin.modifiedAt||Number(m.size)!==pin.size||text(m.sha256Checksum).toLowerCase()!==pin.sha||!text(m.headRevisionId))throw Error("PINNED_DRIVE_REVISION_MISMATCH");
 };
 const readMeta=()=>providerJson(metaUrl,accessToken,{redirect:"manual",signal:AbortSignal.timeout(12000)});
 const before=await readMeta();requirePin(before);
 // The Workers runtime does not support redirect:"error". The shared bounded
 // reader checks each HTTPS Google hop and strips the bearer outside the API origin.
 const bytes=await readBoundedGoogleOriginal(pin.providerId,accessToken,pin.size);
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),v=>v.toString(16).padStart(2,"0")).join("");
 const after=await readMeta();requirePin(after);
 if(hash!==pin.sha||before.headRevisionId!==after.headRevisionId)throw Error("PINNED_DRIVE_BYTES_MISMATCH");
 return {bytes,revision:text(after.headRevisionId)};
}

export async function readFileHubAssetForMail(c:any,slug:string,assetId:string,maxBytes=25*1024*1024){
  const asset=await c.env.DB.prepare(`SELECT id,file_name,mime_type,size_bytes,status,source_type,preview_storage_key,metadata
    FROM file_hub_assets WHERE id=? AND main_company_slug=? LIMIT 1`).bind(assetId,slug).first<Row>();
  if(!asset)throw Object.assign(new Error("File Hub dosyası bulunamadı."),{code:"MAIL_ATTACHMENT_NOT_FOUND",status:404});
  if(upper(asset.status)!=="AVAILABLE")throw Object.assign(new Error("File Hub dosyası şu anda kullanılamıyor."),{code:"MAIL_ATTACHMENT_UNAVAILABLE",status:409});
  const declared=Math.max(0,Number(asset.size_bytes||0));
  if(declared>maxBytes)throw Object.assign(new Error("Mail eki 25 MB sınırını aşıyor."),{code:"MAIL_ATTACHMENT_TOO_LARGE",status:413,sizeBytes:declared,maxBytes});
  const fileName=text(asset.file_name)||"ek";
  const mimeType=text(asset.mime_type)||"application/octet-stream";

  if(upper(asset.source_type)==="ACCOUNTING_STAGING"&&text(asset.preview_storage_key)){
    const object=await c.env.FILES.get(text(asset.preview_storage_key));
    if(!object)throw Object.assign(new Error("Muhasebe belge eki R2 intake alanında bulunamadı."),{code:"MAIL_ATTACHMENT_R2_MISSING",status:404});
    const bytes=await readBoundedFileBody(object.body,maxBytes,Number(object.size||0));
    return{fileAssetId:assetId,fileName,mimeType,sizeBytes:bytes.byteLength,bytes,source:"R2_INTAKE"};
  }

  const row=await c.env.DB.prepare(`SELECT l.provider_file_id,l.storage_connection_id,x.oauth_account_id,x.provider_drive_id,c.provider_type
    FROM file_hub_locations l
    JOIN file_hub_connections c ON c.id=l.storage_connection_id AND c.main_company_slug=l.main_company_slug
    JOIN file_hub_cloud_connection_accounts x ON x.connection_id=c.id AND x.main_company_slug=c.main_company_slug
    WHERE l.file_asset_id=? AND l.main_company_slug=? AND l.is_available=1 AND c.is_active=1
    ORDER BY CASE WHEN l.location_role='PRIMARY' THEN 0 ELSE 1 END,l.updated_at DESC LIMIT 1`).bind(assetId,slug).first<Row>();
  if(!row)throw Object.assign(new Error("Bu File Hub dosyasının Worker tarafından okunabilir bulut kaynağı yok. Yerel/NAS dosyasını önce bağlı bulut arşivine veya belge yükleme alanına alın."),{code:"MAIL_ATTACHMENT_SOURCE_OFFLINE",status:409});
  const {accessToken}=await usableAccount(c,slug,text(row.oauth_account_id));
  const provider=upper(row.provider_type),fileId=text(row.provider_file_id),driveId=text(row.provider_drive_id);
  const url=provider==="GOOGLE_DRIVE"
    ?`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`
    :driveId
      ?`https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(fileId)}/content`
      :`https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(fileId)}/content`;
  const response=provider==="DROPBOX"?await fetch("https://content.dropboxapi.com/2/files/download",{method:"POST",headers:{Authorization:`Bearer ${accessToken}`,"Dropbox-API-Arg":JSON.stringify({path:fileId})}}):await fetch(url,{headers:{Authorization:`Bearer ${accessToken}`},redirect:"follow"});
  if(!response.ok)throw Object.assign(new Error(`File Hub eki sağlayıcıdan alınamadı (HTTP ${response.status}).`),{code:"MAIL_ATTACHMENT_DOWNLOAD_FAILED",status:502});
  const bytes=await readBoundedFileBody(response.body,maxBytes,Number(response.headers.get("Content-Length")||0));
  return{fileAssetId:assetId,fileName,mimeType:provider==="DROPBOX"?mimeType:text(response.headers.get("Content-Type"))||mimeType,sizeBytes:bytes.byteLength,bytes,source:provider};
}



/** Google Drive taraması: sayfa imleci ve klasör kuyruğu tenant bağlantı metadata'sında tutulur.
 * Dosyalar fiziksel olarak taşınmaz; kesilen sayfa tekrar işlendiğinde upsert idempotent kalır. */
async function googleChildrenPage(token: string, parentId: string, pageToken = "") {
  const params = new URLSearchParams({
    q: "'" + String(parentId || "root").replace(/'/g, "\\'") + "' in parents and trashed=false",
    fields: "nextPageToken,files(id,name,mimeType,createdTime,modifiedTime,size,webViewLink,md5Checksum,sha256Checksum)",
    pageSize: "30", spaces: "drive",
  });
  if (pageToken) params.set("pageToken", pageToken);
  const response = await providerJson("https://www.googleapis.com/drive/v3/files?" + params, token);
  const children = (Array.isArray(response.files) ? response.files : []).map((row: Row) => ({
    id: text(row.id), name: text(row.name), isFolder: row.mimeType === "application/vnd.google-apps.folder",
    mimeType: text(row.mimeType), size: Number(row.size || 0), modifiedAt: text(row.modifiedTime), createdAt:text(row.createdTime), sha256:text(row.sha256Checksum),
    webUrl: text(row.webViewLink), checksum: text(row.md5Checksum),
  })).filter((row: Row) => row.id && row.name);
  return { children, nextPageToken: text(response.nextPageToken) };
}

// Microsoft Graph tek sayfa okunur. nextLink yalniz Graph hostunda kabul edilir.
async function microsoftChildrenPage(token:string,parentId:string,driveId="",nextLink="") {
  const select="$select=id,name,size,lastModifiedDateTime,webUrl,folder,file,parentReference,eTag,cTag&$top=15";
  const base=driveId
    ? (parentId && parentId!=="root"
      ? `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(parentId)}/children?${select}`
      : `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/root/children?${select}`)
    : (parentId && parentId!=="root"
      ? `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(parentId)}/children?${select}`
      : `https://graph.microsoft.com/v1.0/me/drive/root/children?${select}`);
  const link=nextLink||base;
  const url=new URL(link);
  if(url.origin!=="https://graph.microsoft.com"||!url.pathname.startsWith("/v1.0/"))
    throw Object.assign(new Error("Microsoft Graph sayfa adresi geçersiz."),{code:"INVALID_GRAPH_PAGE"});
  const payload=await providerJson(url.toString(),token);
  const children=(Array.isArray(payload.value)?payload.value:[]).map((row:Row)=>({
    id:text(row.id), name:text(row.name), isFolder:Boolean(row.folder),
    mimeType:text(row.file?.mimeType), size:Number(row.size||0),
    modifiedAt:text(row.lastModifiedDateTime),webUrl:text(row.webUrl),
    checksum:text(row.eTag||row.cTag),
  })).filter((row:Row)=>row.id&&row.name);
  return {children,nextPageToken:text(payload["@odata.nextLink"])};
}

/**
 * Eksik model RGB'lerini bütün Drive ağacı taramasını beklemeden indeksler.
 * Yalnız mevcut, görseli boş ve tekil UUID'ye bağlar; fiziksel dosya değişmez.
 */
async function syncRecentBoundGoogleImages(
  c: Context<AppEnv>, slug: string, connectionId: string, link: Row, accessToken: string, force = false,
): Promise<{ ran: boolean; scanned: number; linked: number; hasMore: boolean; scannedTotal: number; linkedTotal: number }> {
  const skip = {ran:false,scanned:0,linked:0,hasMore:false,scannedTotal:0,linkedTotal:0};
  if (upper(link.provider_type)!=="GOOGLE_DRIVE") return skip;
  const binding=await c.env.DB.prepare(
    "SELECT root_path FROM file_hub_bindings WHERE main_company_slug=? AND storage_connection_id=? AND module_code='DESEN' AND purpose_code='MODEL_IMAGE' AND read_enabled=1 AND sync_enabled=1 LIMIT 1",
  ).bind(slug,connectionId).first<Row>();
  const rootPath=text(binding?.root_path).replace(/\\/g,"/").replace(/^\/+|\/+$/g,"");
  // Only an explicitly assigned image folder may open new model cards.
  if(!rootPath||!canUseModelImageFolder(rootPath))return skip;

  const raw=text(link.connection_metadata),meta=json(raw),progress=json(meta.modelImageFastProgress);
  const resume=text(progress.rootPath)===rootPath&&Array.isArray(progress.queue)&&progress.queue.length>0;
  const lastCompletedAt=Date.parse(text(progress.completedAt||meta.modelImageFastAt))||0;
  if(!force&&!resume&&lastCompletedAt&&Date.now()-lastCompletedAt<30*60000)return skip;

  const stamp=now(),leaseId=crypto.randomUUID();
  const claim=await c.env.DB.prepare(
    "UPDATE file_hub_connections SET metadata=? WHERE id=? AND main_company_slug=? AND COALESCE(metadata,'')=? AND COALESCE(json_extract(metadata,'$.cloudSyncLeaseUntil'),'')<=? AND is_active=1",
  ).bind(JSON.stringify({...meta,cloudSyncLeaseId:leaseId,cloudSyncLeaseUntil:new Date(Date.now()+180000).toISOString()}),connectionId,slug,raw,stamp).run();
  if(Number(claim.meta?.changes||0)!==1)return skip;

  const priorScanned=resume?Number(progress.scannedTotal||0):0;
  const priorLinked=resume?Number(progress.linkedTotal||0):0;
  // One provider page per pass: large historical libraries resume automatically
  // without a browser tab, an open desktop or repeated manual clicks.
  let queue:Row[]=resume?progress.queue.map((f:Row)=>({id:text(f.id),path:text(f.path),pageToken:text(f.pageToken)})):[];
  const checkpoint=queue.map(f=>({...f}));
  let scanned=0,linked=0,conflicts=0,completed=false,problem="";
  try {
    if(!queue.length){
      let parent=text(link.remote_root_id)||"root";
      for(const part of rootPath.split("/").filter(Boolean)){
        const params=new URLSearchParams({
          q:"'"+googleQueryValue(parent)+"' in parents and name='"+googleQueryValue(part)+"' and mimeType='application/vnd.google-apps.folder' and trashed=false",
          fields:"files(id,name)",pageSize:"10",spaces:"drive",
        });
        const result=await providerJson("https://www.googleapis.com/drive/v3/files?"+params,accessToken);
        const matches=(Array.isArray(result.files)?result.files:[]).filter((f:Row)=>text(f.name)===part&&text(f.id));
        if(matches.length!==1)throw new Error("MODEL_IMAGE_ROOT_AMBIGUOUS_OR_MISSING");
        parent=text(matches[0].id);
      }
      queue=[{id:parent,path:rootPath,pageToken:""}];
    }
    prioritizeGoogleScanQueue(queue);
    const current=queue.shift()!;
    if(!text(current.id)||!text(current.path))throw new Error("MODEL_IMAGE_CURSOR_INVALID");
    const page=await googleChildrenPage(accessToken,text(current.id),text(current.pageToken));
    const discovered:Row[]=[];
    for(const item of page.children){
      const relativePath=text(current.path)+"/"+text(item.name);
      if(item.isFolder){
        discovered.push({id:text(item.id),path:relativePath,pageToken:""});
        continue;
      }
      const extension=upper(text(item.name).split(".").pop());
      if(!["JPG","JPEG","PNG","WEBP"].includes(extension) ||
          !["image/jpeg","image/png","image/webp"].includes(text(item.mimeType).toLowerCase()))continue;
      scanned+=1;
      const indexed=await indexGoogleDesignScanFile(c,slug,connectionId,"GOOGLE_DRIVE",item,relativePath,now());
      if(!indexed){conflicts++;continue;}
      if(!indexed.needsModelSync)continue;
      // New JPEG names create canonical model cards. Existing model IDs are
      // reused; source PSD/PDF cannot create ghost models.
      const model=await syncCloudDesignBinding(c,slug,connectionId,indexed.assetId,item,relativePath,"GOOGLE_DRIVE");
      if(model?.modelId)linked+=1;
    }
    if(page.nextPageToken)queue.push({...current,pageToken:page.nextPageToken});
    queue.push(...discovered);
    prioritizeGoogleScanQueue(queue);
    completed=queue.length===0;
  }catch(error:any){
    problem=text(error?.code||error?.message||"MODEL_IMAGE_SCAN_FAILED").slice(0,160);
    // A partially written page is retried from its previous cursor.
    queue=checkpoint;
  }finally{
    const finishedAt=now();
    const state={
      rootPath,queue:completed&&!problem?[]:queue,
      scannedTotal:priorScanned+(problem?0:scanned),
      linkedTotal:priorLinked+(problem?0:linked),
      conflictCount:(resume?Number(progress.conflictCount||0):0)+(problem?0:conflicts),
      pendingFolders:queue.length,
      completedAt:completed&&!problem?finishedAt:null,
      lastRunAt:finishedAt,error:problem||null,
    };
    const released=await c.env.DB.prepare(
      "UPDATE file_hub_connections SET metadata=json_set(COALESCE(NULLIF(metadata,''),'{}'),'$.cloudSyncLeaseId',NULL,'$.cloudSyncLeaseUntil',NULL,'$.modelImageFastProgress',json(?),'$.modelImageFastAt',?,'$.modelImageFastError',?),updated_at=? WHERE id=? AND main_company_slug=? AND json_extract(metadata,'$.cloudSyncLeaseId')=?",
    ).bind(JSON.stringify(state),completed&&!problem?finishedAt:"",problem||null,finishedAt,connectionId,slug,leaseId).run();
    if(Number(released.meta?.changes||0)!==1)throw Object.assign(new Error("MODEL_IMAGE_LEASE_CONFLICT"),{code:"MODEL_IMAGE_LEASE_CONFLICT",status:409});
  }
  if(problem)throw Object.assign(new Error("DESEN görsel taraması tamamlanamadı; sonraki turda aynı klasör/sayfadan devam edilir."),{code:"MODEL_IMAGE_SCAN_FAILED"});
  return{ran:true,scanned,linked,hasMore:!completed,scannedTotal:priorScanned+scanned,linkedTotal:priorLinked+linked};
}

// Dosyalar klasor atamasi oncesinde indekslendiyse root taramasini beklemeden
// yalniz atanan MODEL_IMAGE altindaki iliskisiz resimleri kucuk partilerle eslestir.
async function backfillIndexedCloudModelImages(c: Context<AppEnv>, slug: string, connectionId: string, provider: string) {
  const binding = await c.env.DB.prepare(
    "SELECT root_path FROM file_hub_bindings WHERE main_company_slug=? AND storage_connection_id=? AND module_code='DESEN' AND purpose_code='MODEL_IMAGE' AND sync_enabled=1 LIMIT 1",
  ).bind(slug, connectionId).first<Row>();
  if (!binding || !canUseModelImageFolder(binding.root_path)) return 0;
  const root = text(binding.root_path).replace(/^\/+|\/+$/g, "");
  const candidates = await c.env.DB.prepare(
    "SELECT a.id asset_id,a.file_name,a.mime_type,a.size_bytes,l.provider_file_id,l.relative_path " +
    "FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug " +
    "WHERE l.main_company_slug=? AND l.storage_connection_id=? AND l.is_available=1 " +
    "AND substr(l.relative_path,1,length(?))=? AND substr(l.relative_path,length(?)+1,1)='/' " +
    "AND l.provider_file_id IS NOT NULL AND lower(a.extension) IN ('jpg','jpeg','png','webp') " +
    "AND NOT EXISTS(SELECT 1 FROM file_hub_relations r WHERE r.main_company_slug=l.main_company_slug " +
    "AND r.file_asset_id=l.file_asset_id AND r.entity_type='MODEL' AND r.relation_type='MODEL_IMAGE') " +
    "ORDER BY l.relative_path LIMIT 5",
  ).bind(slug, connectionId, root, root, root).all<Row>();
  let linked = 0;
  for (const row of candidates.results || []) {
    const item = { id: text(row.provider_file_id), name: text(row.file_name), mimeType: text(row.mime_type), size: Number(row.size_bytes || 0) };
    const model = await syncCloudDesignBinding(c, slug, connectionId, text(row.asset_id), item, text(row.relative_path), provider);
    if (model?.modelId) linked += 1;
  }
  return linked;
}

// Eski bağ atamasından önce indekslenmiş dosyaları tekrar Drive'dan indirmeden
// küçük, devam edebilir parçalarda tek model kimliğine bağla. Dosya taşıma yok.
async function backfillIndexedCloudDesignFiles(c:Context<AppEnv>,slug:string,connectionId:string,provider:string,afterPath:string){
  const query=async(after:string)=>await c.env.DB.prepare(
    "SELECT a.id asset_id,a.file_name,a.extension,a.mime_type,a.size_bytes,l.relative_path,l.provider_file_id " +
    "FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug " +
    "WHERE l.main_company_slug=? AND l.storage_connection_id=? AND l.is_available=1 " +
    "AND l.relative_path>? AND lower(a.extension) IN ('jpg','jpeg','png','webp','pdf','psd','psb','ai','tif','tiff','svg','eps') " +
    "ORDER BY l.relative_path LIMIT 3"
  ).bind(slug,connectionId,after).all<Row>();
  let rows=(await query(afterPath)).results||[];
  if(!rows.length && afterPath)rows=(await query("")).results||[];
  let matched=0;
  for(const row of rows){
    const item={id:text(row.provider_file_id),name:text(row.file_name),mimeType:text(row.mime_type),size:Number(row.size_bytes||0)};
    const result=await syncCloudDesignBinding(c,slug,connectionId,text(row.asset_id),item,text(row.relative_path),provider);
    if(result?.modelId)matched+=Number(result.matchedCount||1);
  }
  return {matched,lastPath:rows.length?text(rows[rows.length-1].relative_path):""};
}

// The index and model recovery use the same connection lease, but recovery
// has its own resumable path after the provider index moves to delta mode.
// A failed recovery never changes the canonical index's health or cursor.
async function runCloudDesignRecoveryBatch(c:Context<AppEnv>,slug:string,connectionId:string,provider:string){
  const assigned=await c.env.DB.prepare("SELECT 1 n FROM file_hub_bindings WHERE main_company_slug=? AND storage_connection_id=? AND module_code IN ('DESEN','DTF','IMALAT') AND sync_enabled=1 LIMIT 1").bind(slug,connectionId).first<Row>();
  if(!assigned)return;
  const row=await c.env.DB.prepare("SELECT metadata FROM file_hub_connections WHERE id=? AND main_company_slug=? AND is_active=1").bind(connectionId,slug).first<Row>();
  if(!row)return;
  const raw=text(row.metadata),meta=json(raw);
  if(meta.cloudSyncCursor || (Date.parse(text(meta.cloudSyncLeaseUntil))||0)>Date.now())return;
  const leaseId=crypto.randomUUID(),stamp=now();
  const claim=await c.env.DB.prepare("UPDATE file_hub_connections SET metadata=? WHERE id=? AND main_company_slug=? AND COALESCE(metadata,'')=? AND is_active=1")
    .bind(JSON.stringify({...meta,cloudSyncLeaseId:leaseId,cloudSyncLeaseUntil:new Date(Date.now()+180000).toISOString()}),connectionId,slug,raw).run();
  if(Number(claim.meta?.changes||0)!==1)return;
  let path=text(meta.designBackfillPath),problem=false;
  try{
    const recovery=await backfillIndexedCloudDesignFiles(c,slug,connectionId,provider,path);
    path=recovery.lastPath;
    // The source-file cursor has priority; the independent image scan handles RGB too.
    if(Date.now()-Date.parse(stamp)<1500)await backfillIndexedCloudModelImages(c,slug,connectionId,provider);
  }catch{problem=true;}
  finally{
    await c.env.DB.prepare("UPDATE file_hub_connections SET metadata=json_set(COALESCE(NULLIF(metadata,''),'{}'),'$.cloudSyncLeaseId',NULL,'$.cloudSyncLeaseUntil',NULL,'$.designBackfillPath',?,'$.designBackfillLastAt',?,'$.designBackfillError',?),updated_at=? WHERE id=? AND main_company_slug=? AND json_extract(metadata,'$.cloudSyncLeaseId')=?")
      .bind(path,problem?text(meta.designBackfillLastAt):now(),problem?"MODEL_RECOVERY_RETRY":null,now(),connectionId,slug,leaseId).run();
  }
  if(problem)throw Error("MODEL_RECOVERY_RETRY");
}

/** One company/one D1 index: after the initial tree walk, Google changes are
 * queried once centrally. Desktop clients never walk the Drive provider tree.
 * Changes only update D1 metadata; original provider files are never moved. */
async function googleChangeStartToken(token: string): Promise<string> {
  const result = await providerJson("https://www.googleapis.com/drive/v3/changes/startPageToken?fields=startPageToken", token);
  return text(result.startPageToken);
}
async function googleRelativeFolderPath(
  token: string, parentId: string, rootId: string, cache: Map<string, Row | null>,
): Promise<string | null> {
  const segments: string[] = [];
  let id = parentId;
  const visited = new Set<string>();
  for (let depth = 0; depth < 40; depth++) {
    if (id === rootId) return segments.reverse().join("/");
    if (!id || visited.has(id) || id === "root") return null;
    visited.add(id);
    if (!cache.has(id)) {
      const meta = await providerJson("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(id) +
        "?fields=id,name,mimeType,parents,trashed", token);
      cache.set(id, meta && !meta.trashed ? meta : null);
    }
    const folder = cache.get(id);
    if (!folder || text(folder.mimeType) !== "application/vnd.google-apps.folder") return null;
    segments.push(text(folder.name));
    id = text(Array.isArray(folder.parents) ? folder.parents[0] : "");
  }
  return null;
}
// A newly selected folder is checked against the server-owned connection root.
// Path-based legacy bindings remain readable; a new selection cannot silently
// target a renamed folder or a duplicate sibling path.
export async function inspectSelectedMicrosoftBindingFolder(c:Context<AppEnv>,slug:string,connectionId:string,folderId:string,expectedPath?:string){
 const {link,accessToken}=await connectionAccount(c,slug,connectionId);
 const provider=upper(link.provider_type);
 if(!["ONEDRIVE","SHAREPOINT"].includes(provider)||Number(link.is_active)!==1||upper(link.sync_mode)!=="CLOUD_API"||provider==="SHAREPOINT"&&!text(link.provider_drive_id))throw Error("FOLDER_CONNECTION_INVALID");
 return inspectMicrosoftFolder((url,init)=>providerJson(url,accessToken,init),text(link.provider_drive_id),text(link.remote_root_id)||"root",folderId,expectedPath);
}
export async function verifySelectedGoogleBindingFolder(c:Context<AppEnv>,slug:string,connectionId:string,folderId:string,expectedPath:string){
  const result=await inspectSelectedGoogleBindingFolder(c,slug,connectionId,folderId,expectedPath);
  return result.folderId;
}
export async function inspectSelectedGoogleBindingFolder(c:Context<AppEnv>,slug:string,connectionId:string,folderId:string,expectedPath?:string){
  const {link,accessToken}=await connectionAccount(c,slug,connectionId);
  if(upper(link.provider_type)!=="GOOGLE_DRIVE"||Number(link.is_active)!==1||upper(link.sync_mode)!=="CLOUD_API")throw Error("FOLDER_CONNECTION_INVALID");
  const configured=text(link.remote_root_id)||"root";
  const rootId=configured==="root"?text((await providerJson("https://www.googleapis.com/drive/v3/files/root?fields=id",accessToken)).id):configured;
  if(!rootId||(folderId==="root"&&configured!=="root"))throw Error("FOLDER_OUTSIDE_ROOT");
  const actualId=folderId==="root"?rootId:folderId;
  const path=await googleRelativeFolderPath(accessToken,actualId,rootId,new Map());
  if(path===null)throw Error("FOLDER_OUTSIDE_ROOT");
  if(expectedPath!==undefined&&path!==expectedPath)throw Error("FOLDER_PATH_CHANGED");
  const target=await providerJson("https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(actualId)+"?fields=id,mimeType,trashed&supportsAllDrives=true",accessToken);
  if(target.id!==actualId||target.trashed||target.mimeType!=="application/vnd.google-apps.folder")throw Error("FOLDER_NOT_AVAILABLE");
  let parent=rootId;
  for(const part of path?path.split("/"):[]){
    if(!part||part==="."||part==="..")throw Error("FOLDER_PATH_INVALID");
    const q="'"+googleQueryValue(parent)+"' in parents and name='"+googleQueryValue(part)+"' and mimeType='application/vnd.google-apps.folder' and trashed=false";
    const params=new URLSearchParams({q,fields:"nextPageToken,incompleteSearch,files(id,name)",pageSize:"100",spaces:"drive",supportsAllDrives:"true",includeItemsFromAllDrives:"true"});
    const result=await providerJson("https://www.googleapis.com/drive/v3/files?"+params,accessToken);
    if(result.nextPageToken||result.incompleteSearch||!Array.isArray(result.files)||result.files.length!==1||result.files[0].name!==part)throw Error("FOLDER_PATH_AMBIGUOUS");
    parent=text(result.files[0].id);
  }
  if(parent!==actualId)throw Error("FOLDER_IDENTITY_CHANGED");
  return {folderId:actualId,path};
}
// Only a current version-bound audit proof can identify a bound folder outside the selected root.
async function isRecordedBindingFolder(c:Context<AppEnv>,slug:string,connectionId:string,folderId:string){
 return Boolean(await c.env.DB.prepare(`SELECT 1 AS known FROM file_hub_bindings b JOIN file_hub_events e
  ON e.main_company_slug=b.main_company_slug AND e.storage_connection_id=b.storage_connection_id AND e.created_at=b.updated_at
  AND e.event_type='BINDING_SAVED'
  WHERE b.main_company_slug=? AND b.storage_connection_id=?
  AND json_extract(CASE WHEN json_valid(e.details) THEN e.details ELSE '{}' END,'$.bindingId')=b.id
  AND json_extract(CASE WHEN json_valid(e.details) THEN e.details ELSE '{}' END,'$.rootPath')=b.root_path
  AND json_extract(CASE WHEN json_valid(e.details) THEN e.details ELSE '{}' END,'$.verifiedFolderId')=? LIMIT 1`).bind(slug,connectionId,folderId).first<Row>());
}
async function runGoogleDeltaBatch(
  c: Context<AppEnv>, slug: string, connectionId: string, link: Row, accessToken: string,
  raw: string, metadata: Row,
) {
  const rootId = text(link.remote_root_id) || "root";
  const firstToken = text(metadata.cloudDeltaPageToken || metadata.cloudDeltaToken);
  if (!firstToken) return {skipped:true,reason:"GOOGLE_DELTA_TOKEN_NOT_READY"};
  if ((Date.parse(text(metadata.cloudSyncLeaseUntil)) || 0) > Date.now())
    return {inProgress:true,busy:true};
  const leaseId = crypto.randomUUID(), stamp = now();
  const claim = await c.env.DB.prepare(
    "UPDATE file_hub_connections SET metadata=? WHERE id=? AND main_company_slug=? " +
    "AND COALESCE(metadata,'')=? AND is_active=1"
  ).bind(JSON.stringify({...metadata,cloudSyncLeaseId:leaseId,
    cloudSyncLeaseUntil:new Date(Date.now()+180000).toISOString()}),connectionId,slug,raw).run();
  if(Number(claim.meta?.changes||0)!==1)return {inProgress:true,busy:true};

  let changed=0, unlinked=0, conflicts=0, folderChanges=false;
  const reviewSignals:Array<{id:string;path:string|null;state:"OBSERVED"|"UNAVAILABLE"}>=[];
  try {
    const scopedRootId=rootId==="root"
      ? text((await providerJson("https://www.googleapis.com/drive/v3/files/root?fields=id",accessToken)).id)||rootId
      : rootId;
    const params=new URLSearchParams({
      pageToken:firstToken,pageSize:"25",spaces:"drive",
      fields:"nextPageToken,newStartPageToken,changes(fileId,removed,file(id,name,mimeType,createdTime,modifiedTime,size,webViewLink,md5Checksum,sha256Checksum,parents,trashed))"
    });
    const response=await providerJson("https://www.googleapis.com/drive/v3/changes?"+params,accessToken);
    const folderCache=new Map<string,Row|null>();
    for(const change of uniqueDriveChanges((Array.isArray(response.changes)?response.changes:[]) as Row[])){
      const fileId=text(change.fileId || change.file?.id),file=change.file as Row|undefined;
      if(!fileId)continue;
      const remove=async()=>{
        const updated=await c.env.DB.prepare(
          "UPDATE file_hub_locations SET is_available=0,updated_at=? " +
          "WHERE main_company_slug=? AND storage_connection_id=? AND provider_file_id=? AND is_available=1"
        ).bind(now(),slug,connectionId,fileId).run();
        unlinked+=Number(updated.meta?.changes||0);
      };
      if(change.removed || file?.trashed || !file){
        // Deleting an already indexed FILE is handled by marking its location
        // unavailable. Only a folder/unknown ID needs a tree reconciliation.
        const wasIndexedFile=Boolean(await c.env.DB.prepare(
          "SELECT 1 AS known FROM file_hub_locations WHERE main_company_slug=? " +
          "AND storage_connection_id=? AND provider_file_id=? LIMIT 1"
        ).bind(slug,connectionId,fileId).first<Row>());
        await remove();
        if(cloudRemovalRequiresFullReconciliation(
          wasIndexedFile,text(file?.mimeType)==="application/vnd.google-apps.folder"
        )){folderChanges=true;reviewSignals.push({id:fileId,path:null,state:"UNAVAILABLE"});}
        continue;
      }
      const parents=Array.isArray(file.parents)?file.parents:[];
      const parentId=text(parents[0]);
      if(fileId===scopedRootId&&text(file.mimeType)==="application/vnd.google-apps.folder"){folderChanges=true;reviewSignals.push({id:fileId,path:"",state:"OBSERVED"});continue;}
      if(!parentId){folderChanges=true;reviewSignals.push({id:fileId,path:null,state:"UNAVAILABLE"});continue;}
      const base=await googleRelativeFolderPath(accessToken,parentId,scopedRootId,folderCache);
      if(base===null){
        if(text(file.mimeType)==="application/vnd.google-apps.folder"&&await isRecordedBindingFolder(c,slug,connectionId,fileId)){folderChanges=true;reviewSignals.push({id:fileId,path:null,state:"UNAVAILABLE"});}
        await remove();continue;
      }
      if(text(file.mimeType)==="application/vnd.google-apps.folder"){
        // A changed folder can rename descendants. Schedule a safe full
        // reconciliation rather than silently treating their old paths as new.
        folderChanges=true;reviewSignals.push({id:fileId,path:base?base+"/"+text(file.name):text(file.name),state:"OBSERVED"});continue;
      }
      const relativePath=base?base+"/"+text(file.name):text(file.name);
      const item={id:fileId,name:text(file.name),mimeType:text(file.mimeType),
        size:Number(file.size||0),modifiedAt:text(file.modifiedTime),createdAt:text(file.createdTime),sha256:text(file.sha256Checksum),
        webUrl:text(file.webViewLink),checksum:text(file.md5Checksum)};
      const indexed=await indexGoogleDesignScanFile(c,slug,connectionId,"GOOGLE_DRIVE",item,relativePath,now());
      if(!indexed){conflicts++;continue;}
      if(indexed.changed)changed++;
      if(indexed.needsModelSync)await syncCloudDesignBinding(c,slug,connectionId,indexed.assetId,item,relativePath,"GOOGLE_DRIVE",true);
    }
    const nextPage=text(response.nextPageToken),newToken=text(response.newStartPageToken);
    if(!nextPage&&!newToken)throw Object.assign(new Error("Google delta sayfasında sonraki token alınamadı."),{code:"GOOGLE_DELTA_CURSOR_MISSING"});
    const finished=now();
    const update={
      ...metadata,cloudSyncLeaseId:null,cloudSyncLeaseUntil:null,
      cloudDeltaPageToken:nextPage||null,
      cloudDeltaToken:nextPage?text(metadata.cloudDeltaToken):newToken,
      cloudDeltaCheckedAt:finished,cloudDeltaChanges:Number(metadata.cloudDeltaChanges||0)+changed,
      cloudDeltaUnavailable:Number(metadata.cloudDeltaUnavailable||0)+unlinked,
      cloudDesignPathConflicts:Number(metadata.cloudDesignPathConflicts||0)+conflicts,
      cloudNeedsFullRescan:Boolean(metadata.cloudNeedsFullRescan||folderChanges),
      cloudFolderReview:mergeFolderReview(metadata.cloudFolderReview,reviewSignals,finished),
      cloudDeltaError:null
    };
    const saved=await c.env.DB.prepare(
      "UPDATE file_hub_connections SET metadata=?,connection_status='CONNECTED',last_error=NULL,last_sync_at=?,updated_at=? " +
      "WHERE id=? AND main_company_slug=? AND json_extract(metadata,'$.cloudSyncLeaseId')=?"
    ).bind(JSON.stringify(update),finished,finished,connectionId,slug,leaseId).run();
    if(Number(saved.meta?.changes||0)!==1)throw Object.assign(new Error("Google delta kilidi değişti."),{code:"GOOGLE_DELTA_LEASE_CONFLICT"});
    return {delta:true,changedFiles:changed,unavailableFiles:unlinked,
      pages:1,hasMore:!!nextPage,requiresFullReconciliation:folderChanges};
  }catch(error:any){
    const expired=Number(error?.status)===410;
    const message=expired?"GOOGLE_DELTA_TOKEN_EXPIRED":text(error?.code||"GOOGLE_DELTA_FAILED").slice(0,80);
    const recovered={...metadata,cloudSyncLeaseId:null,cloudSyncLeaseUntil:null,cloudDeltaError:message,
      ...(expired?{cloudNeedsFullRescan:true,cloudDeltaToken:null,cloudDeltaPageToken:null}:{})};
    // Provider 410 invalidates the token; only then request one reconciliation.
    // Transient failures preserve the last successful change cursor unchanged.
    await c.env.DB.prepare(
      "UPDATE file_hub_connections SET metadata=?,updated_at=? " +
      "WHERE id=? AND main_company_slug=? AND json_extract(metadata,'$.cloudSyncLeaseId')=?"
    ).bind(JSON.stringify(recovered),now(),connectionId,slug,leaseId).run().catch(()=>{});
    throw error;
  }
}

/** OneDrive/SharePoint use the same tenant-scoped D1 index and Graph delta.
 * Graph does not reliably provide parentReference.path in delta responses,
 * so the provider folder ID hierarchy is checked before changing D1 paths.
 */
function graphDeltaBaseUrl(driveId: string, rootId: string): string {
  const base=driveId
    ? "https://graph.microsoft.com/v1.0/drives/"+encodeURIComponent(driveId)+"/"
    : "https://graph.microsoft.com/v1.0/me/drive/";
  return base+(rootId&&rootId!=="root"?"items/"+encodeURIComponent(rootId):"root")+"/delta";
}
function validateGraphDeltaUrl(value: string): string {
  const parsed=new URL(value);
  if(parsed.origin!=="https://graph.microsoft.com"||!parsed.pathname.startsWith("/v1.0/"))
    throw Object.assign(new Error("Microsoft Graph değişiklik adresi geçersiz."),{code:"INVALID_GRAPH_DELTA_URL"});
  return parsed.toString();
}
async function graphLatestDeltaUrl(token: string, driveId: string, rootId: string) {
  const url=graphDeltaBaseUrl(driveId,rootId)+"?token=latest";
  const response=await providerJson(url,token);
  const delta=text(response["@odata.deltaLink"]);
  return delta?validateGraphDeltaUrl(delta):"";
}
async function graphRelativeFolderPath(
  token:string,parentId:string,rootId:string,driveId:string,cache:Map<string,Row|null>,
):Promise<string|null> {
  const segments:string[]=[];
  const visited=new Set<string>();
  let id=parentId;
  for(let depth=0;depth<40;depth++){
    if(id===rootId)return segments.reverse().join("/");
    if(!id||id==="root"||visited.has(id))return null;
    visited.add(id);
    if(!cache.has(id)){
      const base=driveId
        ? "https://graph.microsoft.com/v1.0/drives/"+encodeURIComponent(driveId)+"/items/"
        : "https://graph.microsoft.com/v1.0/me/drive/items/";
      const info=await providerJson(base+encodeURIComponent(id)+"?$select=id,name,parentReference,folder,deleted",token);
      cache.set(id,info?.folder&&!info?.deleted?info:null);
    }
    const folder=cache.get(id);
    if(!folder)return null;
    segments.push(text(folder.name));
    id=text(folder.parentReference?.id);
  }
  return null;
}
async function runMicrosoftDeltaBatch(
  c:Context<AppEnv>,slug:string,connectionId:string,link:Row,accessToken:string,raw:string,meta:Row,
) {
  const driveId=text(link.provider_drive_id),rootId=text(link.remote_root_id)||"root";
  const target=text(meta.cloudGraphDeltaNextLink||meta.cloudGraphDeltaLink);
  if(!target)return {skipped:true,reason:"GRAPH_DELTA_NOT_READY"};
  if((Date.parse(text(meta.cloudSyncLeaseUntil))||0)>Date.now())return{busy:true,inProgress:true};
  const leaseId=crypto.randomUUID(),leaseUntil=new Date(Date.now()+180000).toISOString();
  const claim=await c.env.DB.prepare(
    "UPDATE file_hub_connections SET metadata=? WHERE id=? AND main_company_slug=? AND COALESCE(metadata,'')=? AND is_active=1"
  ).bind(JSON.stringify({...meta,cloudSyncLeaseId:leaseId,cloudSyncLeaseUntil:leaseUntil}),connectionId,slug,raw).run();
  if(Number(claim.meta?.changes||0)!==1)return{busy:true,inProgress:true};
  let changed=0,unlinked=0,folderChanges=false;
  const reviewSignals:Array<{id:string;path:string|null;state:"OBSERVED"|"UNAVAILABLE"}>=[];
  try{
    const scopedRootId=rootId==="root"
      ? text((await providerJson(driveId
          ? "https://graph.microsoft.com/v1.0/drives/"+encodeURIComponent(driveId)+"/root?$select=id"
          : "https://graph.microsoft.com/v1.0/me/drive/root?$select=id",accessToken)).id)||rootId
      : rootId;
    const page=await providerJson(validateGraphDeltaUrl(target),accessToken,
      {headers:{"Prefer":"odata.maxpagesize=25"}});
    const folders=new Map<string,Row|null>();
    for(const item of (Array.isArray(page.value)?page.value:[]) as Row[]){
      const fileId=text(item.id);
      if(!fileId)continue;
      const remove=async()=>{
        const update=await c.env.DB.prepare(
          "UPDATE file_hub_locations SET is_available=0,updated_at=? WHERE main_company_slug=? " +
          "AND storage_connection_id=? AND provider_file_id=? AND is_available=1"
        ).bind(now(),slug,connectionId,fileId).run();
        unlinked+=Number(update.meta?.changes||0);
      };
      if(item.deleted){
        const wasIndexedFile=Boolean(await c.env.DB.prepare(
          "SELECT 1 AS known FROM file_hub_locations WHERE main_company_slug=? " +
          "AND storage_connection_id=? AND provider_file_id=? LIMIT 1"
        ).bind(slug,connectionId,fileId).first<Row>());
        await remove();
        if(cloudRemovalRequiresFullReconciliation(wasIndexedFile,Boolean(item.folder))){folderChanges=true;reviewSignals.push({id:fileId,path:null,state:"UNAVAILABLE"});}
        continue;
      }
      const parentId=text(item.parentReference?.id);
      if(fileId===scopedRootId&&item.folder){folderChanges=true;reviewSignals.push({id:fileId,path:"",state:"OBSERVED"});continue;}
      if(!parentId){folderChanges=true;reviewSignals.push({id:fileId,path:null,state:"UNAVAILABLE"});continue;}
      const base=await graphRelativeFolderPath(accessToken,parentId,scopedRootId,driveId,folders);
      if(base===null){if(item.folder&&await isRecordedBindingFolder(c,slug,connectionId,fileId)){folderChanges=true;reviewSignals.push({id:fileId,path:null,state:"UNAVAILABLE"});}await remove();continue;}
      if(item.folder){folderChanges=true;reviewSignals.push({id:fileId,path:base?base+"/"+text(item.name):text(item.name),state:"OBSERVED"});continue;}
      if(!item.file)continue;
      const relativePath=base?base+"/"+text(item.name):text(item.name);
      const file={id:fileId,name:text(item.name),mimeType:text(item.file.mimeType),
        size:Number(item.size||0),modifiedAt:text(item.lastModifiedDateTime),
        webUrl:text(item.webUrl),checksum:text(item.eTag||item.cTag)};
      const indexed=await upsertCloudFile(c,slug,connectionId,upper(link.provider_type),file,relativePath,now());
      if(indexed.changed)changed++;
      if(indexed.needsModelSync)await syncCloudDesignBinding(c,slug,connectionId,indexed.assetId,file,relativePath,upper(link.provider_type));
    }
    const next=text(page["@odata.nextLink"]),last=text(page["@odata.deltaLink"]);
    if(!next&&!last)throw Object.assign(new Error("Graph delta sayfası imleç döndürmedi."),{code:"GRAPH_DELTA_CURSOR_MISSING"});
    const updated=now(),data={...meta,cloudSyncLeaseId:null,cloudSyncLeaseUntil:null,
      cloudGraphDeltaNextLink:next?validateGraphDeltaUrl(next):null,
      cloudGraphDeltaLink:last?validateGraphDeltaUrl(last):text(meta.cloudGraphDeltaLink),
      cloudDeltaCheckedAt:updated,cloudDeltaChanges:Number(meta.cloudDeltaChanges||0)+changed,
      cloudDeltaUnavailable:Number(meta.cloudDeltaUnavailable||0)+unlinked,
      cloudNeedsFullRescan:Boolean(meta.cloudNeedsFullRescan||folderChanges),cloudFolderReview:mergeFolderReview(meta.cloudFolderReview,reviewSignals,updated),cloudDeltaError:null};
    const saved=await c.env.DB.prepare(
      "UPDATE file_hub_connections SET metadata=?,connection_status='CONNECTED',last_error=NULL,last_sync_at=?,updated_at=? " +
      "WHERE id=? AND main_company_slug=? AND json_extract(metadata,'$.cloudSyncLeaseId')=?"
    ).bind(JSON.stringify(data),updated,updated,connectionId,slug,leaseId).run();
    if(Number(saved.meta?.changes||0)!==1)throw Object.assign(new Error("Graph delta kilidi değişti."),{code:"GRAPH_DELTA_LEASE_CONFLICT"});
    return {delta:true,changedFiles:changed,unavailableFiles:unlinked,
      pages:1,hasMore:!!next,requiresFullReconciliation:folderChanges};
  }catch(error:any){
    const expired=Number(error?.status)===410;
    const reset={...meta,cloudSyncLeaseId:null,cloudSyncLeaseUntil:null,
      cloudDeltaError:expired?"GRAPH_DELTA_TOKEN_EXPIRED":text(error?.code||"GRAPH_DELTA_FAILED").slice(0,80),
      ...(expired?{cloudNeedsFullRescan:true,cloudGraphDeltaLink:null,cloudGraphDeltaNextLink:null}:{})};
    await c.env.DB.prepare(
      "UPDATE file_hub_connections SET metadata=?,updated_at=? WHERE id=? AND main_company_slug=? " +
      "AND json_extract(metadata,'$.cloudSyncLeaseId')=?"
    ).bind(JSON.stringify(reset),now(),connectionId,slug,leaseId).run().catch(()=>{});
    throw error;
  }
}

async function runGoogleSyncBatch(c: Context<AppEnv>, slug: string, connectionId: string, pageLimit = 1, scheduled = false, resumeOnly = false, allowFullRescan = true) {
  const { link, accessToken } = await connectionAccount(c, slug, connectionId);
  const providerType=upper(link.provider_type);
  if (!["GOOGLE_DRIVE","ONEDRIVE","SHAREPOINT"].includes(providerType)) throw Object.assign(new Error("Google Drive veya Microsoft depolama servisi bekleniyor."), { code: "INVALID_PROVIDER" });
  if (Number(link.is_active) === 0) throw Object.assign(new Error("Depolama servisi pasif."), { code: "CONNECTION_DISABLED", status: 409 });
  const rootId = text(link.remote_root_id) || "root";
  const raw = text(link.connection_metadata), meta = json(raw);
  // Tenant-owned D1 binding drives priority; never use a computer-specific path.
  const selected = await c.env.DB.prepare(
    "SELECT root_path FROM file_hub_bindings WHERE main_company_slug=? AND storage_connection_id=? " +
    "AND module_code='E_BELGE' AND purpose_code='E_DOCUMENT' AND read_enabled=1 AND sync_enabled=1"
  ).bind(slug, connectionId).all<Row>();
  const preferredPaths = (selected.results || []).map((r:Row)=>text(r.root_path)).filter(Boolean);
  const designBound = await c.env.DB.prepare(
    "SELECT root_path,module_code,purpose_code FROM file_hub_bindings WHERE main_company_slug=? AND storage_connection_id=? " +
    "AND module_code IN ('DESEN','DTF','IMALAT') AND read_enabled=1 AND sync_enabled=1"
  ).bind(slug,connectionId).all<Row>();
  const imagePaths=(designBound.results||[]).filter((r:Row)=>r.module_code==="DESEN"&&r.purpose_code==="MODEL_IMAGE").map((r:Row)=>text(r.root_path)).filter(Boolean);
  const designRoots=(designBound.results||[]).map((r:Row)=>text(r.root_path).replace(/\\/g,"/").replace(/^\/+|\/+$/g,"").toLocaleLowerCase("en-US"));
  const isDesignCandidate=(relativePath:string)=>{
    const path=relativePath.toLocaleLowerCase("en-US");
    return designRoots.some((root:string)=>!root||path.startsWith(root+"/"));
  };
  const resumed = meta.cloudSyncCursor && meta.cloudSyncCursor.rootId === rootId && Array.isArray(meta.cloudSyncCursor.queue);
  const previousComplete = Date.parse(text(meta.cloudSyncProgress?.completedAt)) || 0;
  if ((Date.parse(text(meta.cloudSyncLeaseUntil)) || 0) > Date.now()) return { ...json(meta.cloudSyncProgress), inProgress: true, busy: true };
  resumeOnly=resumeOnly||Boolean(!scheduled&&!allowFullRescan&&previousComplete&&!meta.cloudNeedsFullRescan);
  if (scheduled && resumeOnly && !resumed && providerType==="GOOGLE_DRIVE" && previousComplete &&
      !meta.cloudNeedsFullRescan && text(meta.cloudDeltaToken) && text(meta.cloudDeltaPageToken))
    return await runGoogleDeltaBatch(c,slug,connectionId,link,accessToken,raw,meta);
  if(resumeOnly&&!resumed)return {completed:!!previousComplete&&!meta.cloudNeedsFullRescan,inProgress:false,stopped:true,totalFiles:Number(meta.cloudSyncProgress?.files||0),totalFolders:Number(meta.cloudSyncProgress?.folders||0)};
  // The initial tree walk is shared in D1. All subsequent routine Google
  // checks use provider change tokens, not another 22,000-file tree walk.
  if (scheduled && !resumed && previousComplete && !meta.cloudNeedsFullRescan) {
    if(providerType==="GOOGLE_DRIVE" && text(meta.cloudDeltaToken))
      return await runGoogleDeltaBatch(c,slug,connectionId,link,accessToken,raw,meta);
    if(["ONEDRIVE","SHAREPOINT"].includes(providerType) && text(meta.cloudGraphDeltaLink))
      return await runMicrosoftDeltaBatch(c,slug,connectionId,link,accessToken,raw,meta);
  }
  if (scheduled && !resumed && !meta.cloudNeedsFullRescan && previousComplete && Date.now() - previousComplete < 24 * 3600000) return { skipped: true };

  const leaseId = crypto.randomUUID();
  const leaseUntil = new Date(Date.now() + 180000).toISOString();
  const acquired = await c.env.DB.prepare("UPDATE file_hub_connections SET metadata=? WHERE id=? AND main_company_slug=? AND COALESCE(metadata,'')=? AND is_active=1")
    .bind(JSON.stringify({ ...meta, cloudSyncLeaseId: leaseId, cloudSyncLeaseUntil: leaseUntil }), connectionId, slug, raw).run();
  if (Number(acquired.meta?.changes || 0) !== 1) return { inProgress: true, busy: true };

  let cursor: Row = resumed
    ? { ...meta.cloudSyncCursor, queue: meta.cloudSyncCursor.queue.map((f: Row) => ({ id: text(f.id), path: text(f.path), pageToken: text(f.pageToken) })) }
    : { rootId, startedAt: now(), queue: [{ id: rootId, path: "", pageToken: "" }], pages: 0, files: 0, folders: 0, changedFiles: 0, modelSyncs: 0, designBackfillPath:text(meta.designBackfillPath) };
  if(["ONEDRIVE","SHAREPOINT"].includes(providerType) && !text(cursor.graphDeltaBaselineUrl)){
    try { cursor.graphDeltaBaselineUrl=await graphLatestDeltaUrl(accessToken,text(link.provider_drive_id),rootId); }
    catch { cursor.graphDeltaBaselineUrl=""; }
  }
  // Eski checkpoint korunur; yillar onceki klasorler 2026 islerini bloklamaz.
  if (!cursor.pendingPage) prioritizeGoogleScanQueue(cursor.queue, preferredPaths, imagePaths);
  let checkpoint = JSON.parse(JSON.stringify(cursor));
  let files = 0, folders = 0, modelSyncs = 0, linkedImages: number | null = null, linkedModels: number | null = null;
  let phase="PAGE_FETCH";
  let stepFolderPath:string|null=null;
  const stepStarted=Date.now(),baseFiles=Number(cursor.files||0),baseFolders=Number(cursor.folders||0);
  const priorLimit=Number(meta.cloudSyncProgress?.chunkLimit||3);
  const chunkLimit=[3,6,12].includes(priorLimit)?priorLimit:3;
  const persist = async (state: Row, complete = false, error = "", release = false) => {
    const stamp = now();
    const progress = { files: Number(state.files || 0), folders: Number(state.folders || 0),
      changedFiles: Number(state.changedFiles || 0), modelSyncs: Number(state.modelSyncs || 0),
      startedAt: state.startedAt, updatedAt: stamp, completedAt: complete ? stamp : null,
      pages: Number(state.pages || 0), pendingFolders: Array.isArray(state.queue) ? state.queue.length : 0,
      state: error ? "ERROR" : complete ? "COMPLETED" : release ? "WAITING" : "RUNNING",
      phase, stepFolderPath, nextFolderPath:state.queue?.length?(text(state.queue[0]?.path).slice(0,500)||"Ana klasör"):null, stepFiles:Math.max(0,Number(state.files||0)-baseFiles),stepFolders:Math.max(0,Number(state.folders||0)-baseFolders),stepDurationMs:Date.now()-stepStarted,
      pageOffset:Number(state.pendingPage?.offset||0),pageSize:Array.isArray(state.pendingPage?.children)?state.pendingPage.children.length:0,
      chunkLimit:error?3:release&&Date.now()-stepStarted<1800&&Number(state.files||0)-baseFiles+Number(state.folders||0)-baseFolders>=chunkLimit?Math.min(12,chunkLimit*2):chunkLimit };
    const data = { ...meta, cloudDirect: true, cloudSyncCursor: complete ? null : state,
      cloudSyncProgress: progress, syncTruncated: !complete,
      lastSyncFiles: progress.files, lastSyncFolders: progress.folders,
      lastChangedFiles: progress.changedFiles, lastModelSyncs: progress.modelSyncs,
      ...(complete ? { lastLinkedImages: linkedImages, lastLinkedModels: linkedModels } : {}),
      designBackfillPath:text(state.designBackfillPath || ""),
      cloudSyncLeaseId: complete || error || release ? null : leaseId,
      cloudSyncLeaseUntil: complete || error || release ? null : leaseUntil };
    if (JSON.stringify(data).length > 240000) throw Object.assign(new Error("Dosya tarama kuyruğu metadata sınırını aştı."), { code: "SYNC_CURSOR_TOO_LARGE" });
    const saved = await c.env.DB.prepare("UPDATE file_hub_connections SET metadata=?,connection_status=?,last_error=?,last_sync_at=CASE WHEN ?=1 THEN ? ELSE last_sync_at END,updated_at=? WHERE id=? AND main_company_slug=? AND json_extract(metadata,'$.cloudSyncLeaseId')=?")
      .bind(JSON.stringify(data), error ? "ERROR" : "CONNECTED", error || null,
        complete ? 1 : 0, stamp, stamp, connectionId, slug, leaseId).run();
    if (Number(saved.meta?.changes || 0) !== 1) throw Object.assign(new Error("Senkronizasyon kilidi değişti, indeks korundu."), { code: "SYNC_LEASE_CONFLICT", status: 409 });
  };
  try {
    if (providerType==="GOOGLE_DRIVE" && !text(cursor.deltaBaselineToken)) {
      // Never bless an older, partially traversed tree with a later token.
      if(cursor.pages || cursor.files || cursor.folders || cursor.pendingPage ||
         cursor.queue.length!==1 || cursor.queue[0]?.id!==rootId || cursor.queue[0]?.pageToken)
        throw Error("GOOGLE_BASELINE_REVIEW_REQUIRED");
      cursor.deltaBaselineToken=await googleChangeStartToken(accessToken);
      if(!text(cursor.deltaBaselineToken))throw Error("GOOGLE_BASELINE_UNAVAILABLE");
      checkpoint=JSON.parse(JSON.stringify(cursor));
      await persist(checkpoint);
    }
    for (let p = 0; p < Math.min(4, Math.max(1, Number(pageLimit) || 1)) && cursor.queue.length; p++) {
      const folder = cursor.queue[0];
      stepFolderPath=text(folder.path).slice(0,500)||"Ana klasör";
      // Persist a provider page snapshot before consuming it in bounded chunks.
      // Keep the provider token and queue head unchanged until ALL its entries are indexed.
      let pending=cursor.pendingPage;
      if(pending && (pending.folderId!==folder.id || pending.pageToken!==folder.pageToken || !Array.isArray(pending.children) || !Array.isArray(pending.discoveredFolders) || !Number.isInteger(pending.offset) || pending.offset<0 || pending.offset>pending.children.length))throw Error("SYNC_PAGE_CHECKPOINT_INVALID");
      if(!pending){
        phase="PAGE_FETCH";
        const page = providerType==="GOOGLE_DRIVE"
          ? await googleChildrenPage(accessToken, folder.id, folder.pageToken)
          : await microsoftChildrenPage(accessToken, folder.id, text(link.provider_drive_id), folder.pageToken);
        pending=cursor.pendingPage={folderId:folder.id,pageToken:folder.pageToken,children:page.children,nextPageToken:page.nextPageToken,offset:0,discoveredFolders:[]};
        phase="PAGE_CHECKPOINT";
        await persist(cursor);
        checkpoint=JSON.parse(JSON.stringify(cursor));
      }
      const discoveredFolders: Row[] = pending.discoveredFolders;
      const chunkStart=Date.now();
      const end=Math.min(pending.children.length,pending.offset+chunkLimit);
      const paths=pending.children.slice(pending.offset,end).filter((child:Row)=>!child.isFolder).map((child:Row)=>folder.path?folder.path+"/"+child.name:child.name);
      const prefetched=await prefetchCloudPathLocations(c,slug,connectionId,paths);
      for (;pending.offset<end;pending.offset++) {
        const child=pending.children[pending.offset];
        const relativePath = folder.path ? folder.path + "/" + child.name : child.name;
        if (child.isFolder) {
          folders += 1; cursor.folders += 1;
          discoveredFolders.push({ id: child.id, path: relativePath, pageToken: "" });
        } else {
          phase="FILE_INDEX";
          const indexed = await indexGoogleDesignScanFile(c, slug, connectionId, providerType, child, relativePath, now(),prefetched);
          files += 1; cursor.files += 1;
          if(!indexed)cursor.designPathConflicts=Number(cursor.designPathConflicts||0)+1;
          if (indexed?.changed) cursor.changedFiles += 1;
          if (indexed?.needsModelSync && isDesignCandidate(relativePath)) {
            phase="MODEL_RELATION";
            const model = await syncCloudDesignBinding(c, slug, connectionId, indexed.assetId, child, relativePath, providerType);
            if (model?.modelId) { modelSyncs += 1; cursor.modelSyncs += 1; }
          }
        }
        // A slow model operation must not trigger the next expensive file in the same slice.
        pending.offset++;
        checkpoint=JSON.parse(JSON.stringify(cursor));
        if(Date.now()-chunkStart>=2500)break;
        pending.offset--; // loop increment advances exactly once
      }
      phase="PAGE_CHECKPOINT";
      if(pending.offset<pending.children.length){
        await persist(cursor,false,"",true);
        return {files,folders,totalFiles:cursor.files,totalFolders:cursor.folders,modelSyncs,inProgress:true,completed:false,lastSyncAt:null};
      }
      const page={nextPageToken:pending.nextPageToken};
      delete cursor.pendingPage;
      if (page.nextPageToken) folder.pageToken = page.nextPageToken;
      else cursor.queue.shift();
      // Derinlik öncelikli: kökte binlerce klasör olsa bile bekleyen kuyruk büyümez.
      cursor.queue.unshift(...discoveredFolders);
      prioritizeGoogleScanQueue(cursor.queue, preferredPaths, imagePaths);
      cursor.pages = Number(cursor.pages || 0) + 1;
      if (cursor.queue.length > 4000) throw Object.assign(new Error("Klasör kuyruğu sınırı aşıldı."), { code: "SYNC_QUEUE_TOO_LARGE" });
      await persist(cursor);
      checkpoint = JSON.parse(JSON.stringify(cursor));
    }
    const complete = cursor.queue.length === 0;
    phase="MODEL_RECOVERY";
    if(complete){
      const recoveredModelLinks = await backfillIndexedCloudModelImages(c, slug, connectionId, providerType);
      const priorDesignFiles = await backfillIndexedCloudDesignFiles(c, slug, connectionId, providerType, text(cursor.designBackfillPath || meta.designBackfillPath));
      cursor.designBackfillPath = priorDesignFiles.lastPath;
      modelSyncs += recoveredModelLinks;
      cursor.modelSyncs += recoveredModelLinks;
      modelSyncs += priorDesignFiles.matched;
      cursor.modelSyncs += priorDesignFiles.matched;
    }
    // Snapshot the provider's change cursor when the one-time full index ends.
    // Any later additions/renames are fetched by runGoogleDeltaBatch.
    if (complete && providerType==="GOOGLE_DRIVE") {
      let deltaToken=text(cursor.deltaBaselineToken);
      if(!deltaToken)throw Error("GOOGLE_BASELINE_UNAVAILABLE");
      if (deltaToken) {
        meta.cloudDeltaToken=deltaToken;
        meta.cloudDeltaPageToken=null;
        meta.cloudDeltaCheckedAt=now();
        meta.cloudNeedsFullRescan=false;
      }
    }
    if(complete&&["ONEDRIVE","SHAREPOINT"].includes(providerType)){
      let graphUrl=text(cursor.graphDeltaBaselineUrl);
      if(!graphUrl){try{graphUrl=await graphLatestDeltaUrl(accessToken,text(link.provider_drive_id),rootId)}catch{graphUrl=""}}
      if(graphUrl){
        meta.cloudGraphDeltaLink=graphUrl;
        meta.cloudGraphDeltaNextLink=null;
        meta.cloudDeltaCheckedAt=now();
        meta.cloudNeedsFullRescan=false;
      }
    }
    if (complete) {
      const result = await c.env.DB.prepare("SELECT COUNT(DISTINCT l.file_asset_id) linked_images,COUNT(DISTINCT r.entity_id) linked_models FROM file_hub_locations l JOIN file_hub_relations r ON r.file_asset_id=l.file_asset_id AND r.main_company_slug=l.main_company_slug AND r.entity_type='MODEL' AND r.relation_type='MODEL_IMAGE' JOIN model_records m ON m.id=r.entity_id AND m.main_company_slug=r.main_company_slug WHERE l.main_company_slug=? AND l.storage_connection_id=? AND l.is_available=1")
        .bind(slug, connectionId).first<Row>();
      linkedImages = Number(result?.linked_images || 0);
      linkedModels = Number(result?.linked_models || 0);
    }
    phase="FINAL_CHECKPOINT";
    await persist(cursor, complete, "", true); // Kilidi bırak; tamamlanmamış kuyruk saklanır.
    const design = await c.env.DB.prepare("SELECT root_path FROM file_hub_bindings WHERE main_company_slug=? AND storage_connection_id=? AND module_code='DESEN' AND purpose_code='MODEL_IMAGE' AND sync_enabled=1 LIMIT 1")
      .bind(slug, connectionId).first<Row>();
    return { files, folders, totalFiles: cursor.files, totalFolders: cursor.folders, modelSyncs,
      linkedImages, linkedModels, truncated: !complete, inProgress: !complete, completed: complete,
      lastSyncAt: complete ? now() : null, designImageBindingPresent: Boolean(design && canUseModelImageFolder(design.root_path)),
      designImageRootPath: text(design?.root_path) };
  } catch (error: any) {
    // Checkpoint sonrası yarım sayfa yeniden okunabilir; eski kayıtlar silinmez.
    const message=text(error?.message);
    const cpu=/D1.*(?:CPU time limit|overload|too many resources)/i.test(message);
    const safe=cpu?`D1_RESOURCE_LIMIT [${phase}]`:message.slice(0,300);
    await persist(checkpoint, false, safe).catch(() => {});
    if(cpu)throw Object.assign(new Error(safe),{code:"D1_RESOURCE_LIMIT",status:503});
    throw error;
  }
}

export async function runFileHubCloudScheduledSync(env: Cloudflare.Env) {
  const c = { env } as Context<AppEnv>;
  const result = await env.DB.prepare(
    `SELECT DISTINCT c.id,c.main_company_slug
       FROM file_hub_connections c
       LEFT JOIN file_hub_bindings b
         ON b.main_company_slug=c.main_company_slug
        AND b.storage_connection_id=c.id
        AND b.sync_enabled=1
      WHERE c.is_active=1
        AND c.sync_mode='CLOUD_API'
        AND (b.id IS NOT NULL OR json_extract(c.metadata,'$.cloudSyncCursor') IS NOT NULL
          OR (c.provider_type IN ('GOOGLE_DRIVE','ONEDRIVE','SHAREPOINT')
            AND json_extract(c.metadata,'$.cloudIndexAutoStart')=1
            AND EXISTS(SELECT 1 FROM file_hub_cloud_connection_accounts a
              WHERE a.connection_id=c.id AND a.main_company_slug=c.main_company_slug)))
      ORDER BY CASE WHEN json_extract(c.metadata,'$.cloudSyncCursor') IS NOT NULL THEN 0 ELSE 1 END, c.updated_at ASC
      LIMIT 4`,
  ).all<Row>();

  let extraSlices=2; // Global cap across tenants; no new cron or parallel writer.
  for (const row of result.results || []) {
    const slug=text(row.main_company_slug), connectionId=text(row.id);
    if(!slug || !connectionId) continue;
    try {
      const { link, accessToken } = await connectionAccount(c, slug, connectionId);
      const provider=upper(link.provider_type), driveId=text(link.provider_drive_id);
      if (["GOOGLE_DRIVE","ONEDRIVE","SHAREPOINT"].includes(provider)) {
        // Central metadata index ALWAYS gets the first turn. Even a very
        // large design image archive must not block fresh e-Belge metadata.
        let central = await runGoogleSyncBatch(c, slug, connectionId, 1, true);
        // Continue only a known partial checkpoint. A successful, bounded slice
        // is not a retry of an uncertain write. Existing CAS prevents a second writer.
        while(extraSlices>0 && (("inProgress" in central && central.inProgress) || (provider==="GOOGLE_DRIVE" && central.hasMore && !central.requiresFullReconciliation)) && !("busy" in central && central.busy)){
          extraSlices--;
          await new Promise<void>(resolve=>setTimeout(resolve,10000));
          central=await runGoogleSyncBatch(c,slug,connectionId,1,true,true);
        }
        if (provider === "GOOGLE_DRIVE" && !("inProgress" in central && central.inProgress) && !("busy" in central && central.busy) && !central.hasMore) {
          // Existing model image workflow remains an independent small page.
          // Its failure never rolls back the shared File Hub index cursor.
          try {
            // The central scan may have changed metadata. Re-read before the secondary lease CAS.
            // Alternate optional recovery work rather than stack both workloads.
            if(Math.floor(Date.now()/300000)%2===0){
              await runCloudDesignRecoveryBatch(c,slug,connectionId,provider);
            }else{
              const fresh = await connectionAccount(c,slug,connectionId);
              await syncRecentBoundGoogleImages(c,slug,connectionId,fresh.link,fresh.accessToken);
            }
          }
          catch { console.warn("FILE_HUB_MODEL_FAST_SCAN_WARNING"); }
        }else if(provider!=="GOOGLE_DRIVE" && !("inProgress" in central && central.inProgress) && !("busy" in central && central.busy)){
          try{await runCloudDesignRecoveryBatch(c,slug,connectionId,provider)}
          catch{console.warn("FILE_HUB_MODEL_RECOVERY_WARNING")}
        }
        continue;
      }
      const rootId=text(link.remote_root_id)||"root", rootName=text(link.remote_root_name)||"Ana Klasör", seenAt=now();
      const queue:Row[]=[{id:rootId,path:""}];
      let files=0,folders=0,truncated=false,changedFiles=0,modelSyncs=0;
      const limit=1200;
      while(queue.length && files+folders<limit){
        const current=queue.shift()!;
        const children=provider==="GOOGLE_DRIVE"
          ? await listGoogleChildren(accessToken,current.id,true)
          : await listMicrosoftChildren(accessToken,current.id,driveId,true);
        for(const child of children){
          const relativePath=current.path?`${current.path}/${child.name}`:child.name;
          if(child.isFolder){
            folders+=1;
            if(files+folders<limit) queue.push({id:child.id,path:relativePath});
            else truncated=true;
          } else {
            const indexed=await upsertCloudFile(c,slug,connectionId,provider,child,relativePath,seenAt);
            if(indexed.changed) changedFiles+=1;
            if(indexed.needsModelSync){
              const synced=await syncCloudDesignBinding(c,slug,connectionId,indexed.assetId,child,relativePath,provider);
              if(synced) modelSyncs+=1;
            }
            files+=1;
          }
          if(files+folders>=limit){truncated=true;break;}
        }
      }
      await env.DB.prepare(`UPDATE file_hub_connections
        SET connection_status='CONNECTED',last_sync_at=?,last_error=NULL,metadata=?,updated_at=?
        WHERE id=? AND main_company_slug=?`)
        .bind(seenAt,JSON.stringify({...json(link.connection_metadata),cloudDirect:true,driveId:driveId||null,lastSyncFiles:files,lastSyncFolders:folders,lastChangedFiles:changedFiles,lastModelSyncs:modelSyncs,syncTruncated:truncated,rootName}),seenAt,connectionId,slug).run();
    } catch(error:any) {
      await env.DB.prepare(`UPDATE file_hub_connections
        SET connection_status='ERROR',last_error=?,updated_at=?
        WHERE id=? AND main_company_slug=?`)
        .bind(/D1.*(?:CPU time limit|overload|too many resources)/i.test(text(error?.message))?"D1_RESOURCE_LIMIT [PREFLIGHT]":text(error?.message)||"Bulut senkronizasyonu başarısız.",now(),connectionId,slug).run().catch(()=>{});
    }
  }
}

export function registerFileHubCloudOauthRoutes(app: Hono<AppEnv>) {
  app.get("/api/file-hub/cloud/providers", async (c) => {
    const user = await currentUser(c); if (!user) return c.json(err("UNAUTHORIZED", "Oturum gerekli."), 401);
    return c.json({ ok: true, data: [
      { providerType: "GOOGLE_DRIVE", label: "Google Drive", authFamily: "GOOGLE", configured: providerReady(c, "GOOGLE_DRIVE"), redirectUri: providerConfig(c, "GOOGLE_DRIVE").redirectUri, registrationVerified: false, mode: "CLOUD_API" },
      { providerType: "ONEDRIVE", label: "Microsoft OneDrive", authFamily: "MICROSOFT", configured: providerReady(c, "ONEDRIVE"), redirectUri: providerConfig(c, "ONEDRIVE").redirectUri, registrationVerified: false, mode: "CLOUD_API" },
      { providerType: "DROPBOX", label: "Dropbox (alternatif)", authFamily: "DROPBOX", configured: providerReady(c, "DROPBOX"), redirectUri: providerConfig(c, "DROPBOX").redirectUri, registrationVerified: false, mode: "CLOUD_API", optional: true },
      { providerType: "SHAREPOINT", label: "Microsoft SharePoint", authFamily: "MICROSOFT", configured: providerReady(c, "SHAREPOINT"), redirectUri: providerConfig(c, "SHAREPOINT").redirectUri, registrationVerified: false, mode: "CLOUD_API" },
      { providerType: "LOCAL_FOLDER", label: "Yerel Klasör", configured: true, mode: "AGENT" },
      { providerType: "NAS", label: "NAS / Ağ Klasörü", configured: true, mode: "AGENT" },
    ] });
  });

  app.get("/api/file-hub/cloud/accounts", async (c) => {
    const user = await currentUser(c); if (!user) return c.json(err("UNAUTHORIZED", "Oturum gerekli."), 401);
    const slug = companySlug(c); if (!slug) return c.json(err("TENANT_REQUIRED", "Aktif firma seçimi gerekli."), 422);
    if (!canReadOwnCompanyStorage(user,slug)) return c.json(err("TENANT_FORBIDDEN","Başka firmanın bulut hesabı veya klasörleri görüntülenemez."),403);
    const result = await c.env.DB.prepare(`SELECT id,provider_type,provider_account_id,account_email,display_name,token_expires_at,scopes,metadata,created_at,updated_at FROM file_hub_oauth_accounts WHERE main_company_slug=? ORDER BY updated_at DESC`).bind(slug).all<Row>();
    return c.json({ ok: true, data: (result.results || []).map((row) => ({ ...row, metadata: json(row.metadata) })) });
  });

  // OAuth hesabi silme islemi yalniz bu ana firma tenant'ini etkiler.
  // Etkin servis varsa engellenir; fiziksel Drive/OneDrive dosyasi ve D1 indeks silinmez.
  app.delete("/api/file-hub/cloud/accounts/:id", async (c) => {
    const gate = await assertCompanyOwner(c); if (gate.error) return gate.error;
    const id = text(c.req.param("id"));
    const account = await c.env.DB.prepare(
      "SELECT id FROM file_hub_oauth_accounts WHERE id=? AND main_company_slug=? LIMIT 1",
    ).bind(id, gate.slug).first<Row>();
    if (!account) return c.json(err("ACCOUNT_NOT_FOUND", "Bu firmaya ait bulut hesabı bulunamadı."), 404);
    const active = await c.env.DB.prepare(
      `SELECT COUNT(*) n FROM file_hub_cloud_connection_accounts a
       JOIN file_hub_connections co ON co.id=a.connection_id AND co.main_company_slug=a.main_company_slug
       WHERE a.main_company_slug=? AND a.oauth_account_id=? AND co.is_active=1`,
    ).bind(gate.slug, id).first<Row>();
    if (Number(active?.n || 0) > 0) return c.json(err(
      "ACCOUNT_HAS_ACTIVE_SERVICES",
      "Hesabı kaldırmadan önce bu firmanın bağlı dosya servislerini pasifleştirin. Drive dosyaları ve indeks korunur.",
    ), 409);
    // Geçmişte pasif edilen servis kartları ve File Hub belge kayıtları korunur.
    // Sadece OAuth hesabına ait bağlantı haritaları ve şifreli token kaydı kaldırılır.
    await c.env.DB.prepare(
      "DELETE FROM file_hub_cloud_connection_accounts WHERE main_company_slug=? AND oauth_account_id=?",
    ).bind(gate.slug, id).run();
    await c.env.DB.prepare(
      "DELETE FROM file_hub_oauth_accounts WHERE main_company_slug=? AND id=?",
    ).bind(gate.slug, id).run();
    return c.json({ ok: true, data: { accountRemoved: true, indexedFilesPreserved: true } });
  });

  // Salt-okunur, şirket kapsamlı anlık durum. Büyük indeks sorgusu veya tarama başlatmaz.
  app.get("/api/file-hub/cloud/connections/:id/status", async (c) => {
    const gate = await assertCompanyOwner(c); if (gate.error) return gate.error;
    const connectionId = text(c.req.param("id"));
    const row = await c.env.DB.prepare(
      "SELECT id,provider_type,connection_status,last_sync_at,last_error,metadata FROM file_hub_connections WHERE id=? AND main_company_slug=? LIMIT 1",
    ).bind(connectionId,gate.slug).first<Row>();
    if (!row) return c.json(err("CONNECTION_NOT_FOUND", "Bu firmaya ait dosya servisi bulunamadı."), 404);
    const metadata=json(row.metadata);
    const until=Date.parse(text(metadata.cloudSyncLeaseUntil))||0;
    const progress=json(metadata.cloudSyncProgress);
    const inProgress=Boolean(metadata.cloudSyncCursor);
    const leaseActive=until>Date.now();
    return c.json({ok:true,data:{
      id:row.id,providerType:row.provider_type,connectionStatus:row.connection_status,
      lastSyncAt:row.last_sync_at,lastError:row.last_error,
      sync:{...progress, state:progress.state==="ERROR"?"ERROR":inProgress?(leaseActive?"RUNNING":"WAITING"):progress.state||"NOT_STARTED",
        inProgress, leaseActive, pendingFolders:Number(progress.pendingFolders||metadata.cloudSyncCursor?.queue?.length||0)},
      changeTracking:{checkedAt:text(metadata.cloudDeltaCheckedAt)||null,changes:Number(metadata.cloudDeltaChanges||0),unavailable:Number(metadata.cloudDeltaUnavailable||0),needsFullRescan:Boolean(metadata.cloudNeedsFullRescan),enabled:Boolean(metadata.cloudDeltaToken||metadata.cloudGraphDeltaLink)},
      folderReview:{observedAt:text(metadata.cloudFolderReview?.observedAt)||null,signalCount:Array.isArray(metadata.cloudFolderReview?.signals)?metadata.cloudFolderReview.signals.length:0,truncated:Boolean(metadata.cloudFolderReview?.truncated)},
      autoIndexEnabled:metadata.cloudIndexAutoStart===true||metadata.cloudIndexAutoStart===1,
      modelImageSync:json(metadata.modelImageFastProgress)
    }});
  });

  app.post("/api/file-hub/cloud/authorize", async (c) => {
    const body = await bodyOf(c); const gate = await assertCompanyOwner(c, body); if (gate.error) return gate.error;
    const providerType = upper(body.providerType), cfg = providerConfig(c, providerType);
    if (!cfg.family) return c.json(err("INVALID_PROVIDER", "Bu servis doğrudan bulut bağlantısını desteklemiyor."), 422);
    if (!providerReady(c, providerType)) return c.json(err("OAUTH_NOT_CONFIGURED", `${providerType === "GOOGLE_DRIVE" ? "Google Drive" : providerType === "DROPBOX" ? "Dropbox" : "Microsoft"} OAuth uygulama bilgileri henüz production ortamında tanımlı değil.`), 503);
    const state = stateToken(), createdAt = now(), expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString(), returnPath = sanitizeReturnPath(body.returnPath);
    await c.env.DB.prepare(`DELETE FROM file_hub_oauth_states WHERE expires_at<?`).bind(createdAt).run();
    await c.env.DB.prepare(`INSERT INTO file_hub_oauth_states(state,main_company_slug,provider_type,user_id,return_path,expires_at,created_at) VALUES(?,?,?,?,?,?,?)`).bind(state, gate.slug, providerType, gate.user.id, returnPath, expiresAt, createdAt).run();
    let authorizeUrl = "";
    if (cfg.family === "DROPBOX") {
      const params=new URLSearchParams({client_id:cfg.clientId,redirect_uri:cfg.redirectUri,response_type:"code",token_access_type:"offline",scope:cfg.scope,state});
      authorizeUrl=`https://www.dropbox.com/oauth2/authorize?${params}`;
    } else if (cfg.family === "GOOGLE") {
      const params = new URLSearchParams({ client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: "code", scope: cfg.scope, access_type: "offline", include_granted_scopes: "true", prompt: "consent", state });
      authorizeUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
    } else {
      const params = new URLSearchParams({ client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: "code", response_mode: "query", scope: cfg.scope, state });
      authorizeUrl = `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${params}`;
    }
    return c.json({ ok: true, data: { authorizeUrl } });
  });

  async function oauthCallback(c: Context<AppEnv>, family: string) {
    const state = text(c.req.query("state")), code = text(c.req.query("code")), providerError = text(c.req.query("error_description") || c.req.query("error"));
    if (!state) return c.redirect(`${appBaseUrl}/depolama/depolama-kaynaklar?storageError=oauth_state_missing`);
    const row = await c.env.DB.prepare(`SELECT * FROM file_hub_oauth_states WHERE state=? LIMIT 1`).bind(state).first<Row>();
    if (!row || Date.parse(text(row.expires_at)) < Date.now() || providerFamily(row.provider_type) !== family) {
      if (row) await c.env.DB.prepare(`DELETE FROM file_hub_oauth_states WHERE state=?`).bind(state).run();
      return c.redirect(`${appBaseUrl}/depolama/depolama-kaynaklar?storageError=oauth_state_invalid`);
    }
    const returnPath = sanitizeReturnPath(row.return_path);
    if (providerError || !code) {
      await c.env.DB.prepare(`DELETE FROM file_hub_oauth_states WHERE state=?`).bind(state).run();
      return c.redirect(`${appBaseUrl}${returnPath}${returnPath.includes("?") ? "&" : "?"}storageError=${encodeURIComponent(providerError || "oauth_cancelled")}`);
    }
    try {
      const token = await exchangeCode(c, text(row.provider_type), code);
      const identity = await accountIdentity(c, text(row.provider_type), text(token.access_token));
      const existing = await c.env.DB.prepare(`SELECT * FROM file_hub_oauth_accounts WHERE main_company_slug=? AND provider_type=? AND provider_account_id=? LIMIT 1`).bind(row.main_company_slug, row.provider_type, identity.id).first<Row>();
      const accountId = text(existing?.id) || crypto.randomUUID(), accessCipher = await encrypt(c, token.access_token), refreshCipher = text(token.refresh_token) ? await encrypt(c, token.refresh_token) : text(existing?.refresh_token_cipher), expiresAt = new Date(Date.now() + Math.max(60, Number(token.expires_in || 3600)) * 1000).toISOString(), ts = now();
      if (existing) {
        await c.env.DB.prepare(`UPDATE file_hub_oauth_accounts SET account_email=?,display_name=?,access_token_cipher=?,refresh_token_cipher=?,token_expires_at=?,scopes=?,metadata=?,updated_at=? WHERE id=?`).bind(identity.email || null, identity.name || null, accessCipher, refreshCipher || null, expiresAt, text(token.scope) || text(existing.scopes) || null, JSON.stringify(identity.metadata || {}), ts, accountId).run();
      } else {
        await c.env.DB.prepare(`INSERT INTO file_hub_oauth_accounts(id,main_company_slug,provider_type,provider_account_id,account_email,display_name,access_token_cipher,refresh_token_cipher,token_expires_at,scopes,created_by_user_id,metadata,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(accountId, row.main_company_slug, row.provider_type, identity.id, identity.email || null, identity.name || null, accessCipher, refreshCipher || null, expiresAt, text(token.scope) || null, row.user_id, JSON.stringify(identity.metadata || {}), ts, ts).run();
      }
      await c.env.DB.prepare(`DELETE FROM file_hub_oauth_states WHERE state=?`).bind(state).run();
      const separator = returnPath.includes("?") ? "&" : "?";
      return c.redirect(`${appBaseUrl}${returnPath}${separator}storageConnected=1&storageAccount=${encodeURIComponent(accountId)}&storageProvider=${encodeURIComponent(text(row.provider_type))}`);
    } catch (error: any) {
      await c.env.DB.prepare(`DELETE FROM file_hub_oauth_states WHERE state=?`).bind(state).run();
      const separator = returnPath.includes("?") ? "&" : "?";
      return c.redirect(`${appBaseUrl}${returnPath}${separator}storageError=${encodeURIComponent(text(error?.code || error?.message || "oauth_failed"))}`);
    }
  }
  app.get("/api/auth/file-hub/oauth/google/callback", (c) => oauthCallback(c, "GOOGLE"));
  app.get("/api/auth/file-hub/oauth/microsoft/callback", (c) => oauthCallback(c, "MICROSOFT"));
  app.get("/api/auth/file-hub/oauth/dropbox/callback", (c) => oauthCallback(c, "DROPBOX"));

  app.get("/api/file-hub/cloud/folders", async (c) => {
    const user = await currentUser(c); if (!user) return c.json(err("UNAUTHORIZED", "Oturum gerekli."), 401);
    const slug = companySlug(c), accountId = text(c.req.query("accountId")), parentId = text(c.req.query("parentId")) || "root", driveId = text(c.req.query("driveId"));
    if (!canReadOwnCompanyStorage(user,slug)) return c.json(err("TENANT_FORBIDDEN","Başka firmanın bulut hesabı veya klasörleri görüntülenemez."),403);
    if (!slug || !accountId) return c.json(err("REQUIRED", "Aktif firma ve bulut hesabı zorunludur."), 422);
    try {
      const { account, accessToken } = await usableAccount(c, slug, accountId);
      const provider = upper(account.provider_type);
      const rows = provider === "GOOGLE_DRIVE" ? await listGoogleChildren(accessToken, parentId, false) : provider==="DROPBOX"?await listDropboxChildren(accessToken,parentId,false):await listMicrosoftChildren(accessToken, parentId, driveId, false);
      return c.json({ ok: true, data: rows.map(({ raw, ...row }) => row) });
    } catch (error: any) { return c.json(err(text(error?.code) || "FOLDER_LIST_FAILED", text(error?.message) || "Klasörler alınamadı."), Number(error?.status) || 502); }
  });

  // Explicit owner action within the existing approved Google Drive connection.
  // This creates only a folder; it never changes a binding, index, file or permission.
  app.post("/api/file-hub/cloud/connections/:id/folders", async (c) => {
    const b=await bodyOf(c),gate=await assertCompanyOwner(c,b); if(gate.error)return gate.error;
    const slug=gate.slug!,connectionId=c.req.param("id"),parentId=text(b.parentId),name=text(b.name);
    if(!parentId||!name||name.length>120||name==="."||name===".."||name.includes("/")||name.includes("\\")||/[\x00-\x1f\x7f]/.test(name))
      return c.json(err("FOLDER_NAME_INVALID","Tek bir geçerli alt klasör adı girin."),422);
    try {
      const {link,accessToken}=await connectionAccount(c,slug,connectionId);
      const provider=upper(link.provider_type);
      if(!["GOOGLE_DRIVE","ONEDRIVE","SHAREPOINT"].includes(provider)||Number(link.is_active)!==1||upper(link.sync_mode)!=="CLOUD_API")
        return c.json(err("FOLDER_CREATE_UNSUPPORTED","Aktif Google Drive, OneDrive veya SharePoint servisi gerekli."),409);
      if(provider!=="GOOGLE_DRIVE"){
        if(provider==="SHAREPOINT"&&!text(link.provider_drive_id))return c.json(err("FOLDER_DRIVE_UNVERIFIED","SharePoint belge kitaplığı doğrulanmadı."),409);
        const made=await createMicrosoftFolder((url,init)=>providerJson(url,accessToken,init),text(link.provider_drive_id),text(link.remote_root_id)||"root",parentId,name);
        return c.json({ok:true,data:made},made.reused?200:201);
      }
      const configuredRoot=text(link.remote_root_id)||"root";
      const rootId=configuredRoot==="root"?text((await providerJson("https://www.googleapis.com/drive/v3/files/root?fields=id",accessToken)).id):configuredRoot;
      const actualParent=parentId==="root"?rootId:parentId;
      if(parentId==="root"&&configuredRoot!=="root")return c.json(err("FOLDER_OUTSIDE_ROOT","Servis dışı klasör."),403);
      const parentPath=await googleRelativeFolderPath(accessToken,actualParent,rootId,new Map());
      if(parentPath===null)return c.json(err("FOLDER_OUTSIDE_ROOT","Servis dışı klasör."),403);
      const parent=await providerJson("https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(actualParent)+"?fields=id,mimeType,trashed,capabilities(canAddChildren)&supportsAllDrives=true",accessToken);
      if(text(parent.id)!==actualParent||parent.trashed||parent.mimeType!=="application/vnd.google-apps.folder"||parent.capabilities?.canAddChildren!==true)
        return c.json(err("FOLDER_WRITE_FORBIDDEN","Sağlayıcı klasör oluşturma iznini doğrulamadı."),403);
      const lookup=async()=>{
        const q="'"+googleQueryValue(actualParent)+"' in parents and name='"+googleQueryValue(name)+"' and trashed=false";
        const params=new URLSearchParams({q,fields:"nextPageToken,incompleteSearch,files(id,name,mimeType,parents,trashed)",pageSize:"100",spaces:"drive",supportsAllDrives:"true",includeItemsFromAllDrives:"true"});
        const data=await providerJson("https://www.googleapis.com/drive/v3/files?"+params,accessToken);
        if(data.nextPageToken||data.incompleteSearch||!Array.isArray(data.files))throw Error("FOLDER_LOOKUP_UNVERIFIED");
        return data.files;
      };
      const before=await lookup();
      const valid=(rows)=>rows.length===1&&rows[0].mimeType==="application/vnd.google-apps.folder"&&Array.isArray(rows[0].parents)&&rows[0].parents.length===1&&rows[0].parents[0]===actualParent&&rows[0].name===name&&!rows[0].trashed;
      if(before.length&&!valid(before))return c.json(err("FOLDER_NAME_CONFLICT","Aynı isimde dosya veya birden fazla klasör var; otomatik işlem yapılmadı."),409);
      if(valid(before))return c.json({ok:true,data:{id:before[0].id,name,path:parentPath?parentPath+"/"+name:name,reused:true}});
      // No automatic retry of a potentially committed provider write.
      const made=await providerJson("https://www.googleapis.com/drive/v3/files?fields=id,name&supportsAllDrives=true",accessToken,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name,mimeType:"application/vnd.google-apps.folder",parents:[actualParent]})});
      const after=await lookup();
      if(!valid(after)||text(after[0].id)!==text(made.id))return c.json(err("FOLDER_CREATE_UNVERIFIED","Klasör oluşturma sonucu kesinleşmedi. Listeyi yenileyin; tekrar oluşturmayın."),409);
      return c.json({ok:true,data:{id:made.id,name,path:parentPath?parentPath+"/"+name:name,reused:false}},201);
    }catch{return c.json(err("FOLDER_CREATE_UNVERIFIED","Klasör işlemi doğrulanamadı. Klasör listesini yenileyin; körlemesine tekrar oluşturmayın."),502)}
  });

  app.get("/api/file-hub/cloud/sharepoint/sites", async (c) => {
    const user = await currentUser(c); if (!user) return c.json(err("UNAUTHORIZED", "Oturum gerekli."), 401);
    const slug = companySlug(c), accountId = text(c.req.query("accountId")), q = text(c.req.query("q"));
    if (!canReadOwnCompanyStorage(user,slug)) return c.json(err("TENANT_FORBIDDEN","Başka firmanın bulut hesabı veya klasörleri görüntülenemez."),403);
    if (!slug || !accountId || q.length < 2) return c.json(err("REQUIRED", "SharePoint site araması için en az 2 karakter yazın."), 422);
    try {
      const { account, accessToken } = await usableAccount(c, slug, accountId); if (upper(account.provider_type) !== "SHAREPOINT") return c.json(err("INVALID_PROVIDER", "Bu hesap SharePoint hesabı değil."), 422);
      const payload = await providerJson(`https://graph.microsoft.com/v1.0/sites?search=${encodeURIComponent(q)}&$select=id,displayName,name,webUrl`, accessToken);
      return c.json({ ok: true, data: Array.isArray(payload.value) ? payload.value : [] });
    } catch (error: any) { return c.json(err(text(error?.code) || "SITE_LIST_FAILED", text(error?.message) || "SharePoint siteleri alınamadı."), Number(error?.status) || 502); }
  });

  app.get("/api/file-hub/cloud/sharepoint/drives", async (c) => {
    const user = await currentUser(c); if (!user) return c.json(err("UNAUTHORIZED", "Oturum gerekli."), 401);
    const slug = companySlug(c), accountId = text(c.req.query("accountId")), siteId = text(c.req.query("siteId"));
    if (!canReadOwnCompanyStorage(user,slug)) return c.json(err("TENANT_FORBIDDEN","Başka firmanın bulut hesabı veya klasörleri görüntülenemez."),403);
    if (!slug || !accountId || !siteId) return c.json(err("REQUIRED", "SharePoint site seçimi zorunludur."), 422);
    try {
      const { accessToken } = await usableAccount(c, slug, accountId);
      const rows = await graphPaged(`https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(siteId)}/drives?$select=id,name,webUrl,driveType`, accessToken);
      return c.json({ ok: true, data: rows });
    } catch (error: any) { return c.json(err(text(error?.code) || "DRIVE_LIST_FAILED", text(error?.message) || "SharePoint kitaplıkları alınamadı."), Number(error?.status) || 502); }
  });

  app.post("/api/file-hub/cloud/connections", async (c) => {
    const body = await bodyOf(c); const gate = await assertCompanyOwner(c, body); if (gate.error) return gate.error;
    const accountId = text(body.accountId), rootFolderId = text(body.rootFolderId) || "root", rootFolderName = text(body.rootFolderName) || "Ana Klasör", driveId = text(body.driveId), isPrimary = Boolean(body.isPrimary);
    if (!accountId) return c.json(err("ACCOUNT_REQUIRED", "Bağlanacak bulut hesabını seçin."), 422);
    const account = await c.env.DB.prepare(`SELECT * FROM file_hub_oauth_accounts WHERE id=? AND main_company_slug=? LIMIT 1`).bind(accountId, gate.slug).first<Row>();
    if (!account) return c.json(err("ACCOUNT_NOT_FOUND", "Bulut hesabı bulunamadı."), 404);
    const provider = upper(account.provider_type); if (!["GOOGLE_DRIVE", "ONEDRIVE", "SHAREPOINT", "DROPBOX"].includes(provider)) return c.json(err("INVALID_PROVIDER", "Bulut hesabı sağlayıcısı geçersiz."), 422);
    if (provider === "SHAREPOINT" && !driveId) return c.json(err("DRIVE_REQUIRED", "SharePoint belge kitaplığı seçimi zorunludur."), 422);
    // Same company + provider account + remote root = ONE D1 index. A second
    // Windows machine or repeated wizard cannot create another scan queue.
    const existing = await c.env.DB.prepare(
      "SELECT c.id,c.is_primary FROM file_hub_connections c JOIN file_hub_cloud_connection_accounts a " +
      "ON a.connection_id=c.id AND a.main_company_slug=c.main_company_slug " +
      "WHERE c.main_company_slug=? AND c.provider_type=? AND c.sync_mode='CLOUD_API' AND c.is_active=1 " +
      "AND a.oauth_account_id=? AND c.remote_root_id=? AND COALESCE(a.provider_drive_id,'')=? LIMIT 1"
    ).bind(gate.slug, provider, accountId, rootFolderId, driveId).first<Row>();
    if (existing?.id) return c.json({ok:true,data:{id:existing.id,reused:true,
      message:"Bu firmaya ait aynı Drive/OneDrive kökü zaten bağlı; mevcut ortak indeks kullanılıyor."}});
    // A real Google folder ID identifies the same tree even when another OAuth
    // account can access it. Do not create a second active index for that tree.
    if(provider==="GOOGLE_DRIVE" && rootFolderId!=="root"){
      const sameRoot=await c.env.DB.prepare("SELECT id FROM file_hub_connections WHERE main_company_slug=? AND provider_type='GOOGLE_DRIVE' AND sync_mode='CLOUD_API' AND remote_root_id=? AND is_active=1 LIMIT 1").bind(gate.slug,rootFolderId).first<Row>();
      if(sameRoot)return c.json(err("CLOUD_ROOT_ALREADY_CONNECTED","Bu Drive klasörü zaten aktif bir ortak indekse bağlı. Mevcut bağlantıyı kullanın."),409);
    }
    const id = crypto.randomUUID(), ts = now(), name = text(body.name) || `${text(account.display_name || account.account_email) || provider} · ${rootFolderName}`;
    if (isPrimary) await c.env.DB.prepare(`UPDATE file_hub_connections SET is_primary=0,updated_at=? WHERE main_company_slug=?`).bind(ts, gate.slug).run();
    await c.env.DB.prepare(`INSERT INTO file_hub_connections(id,main_company_slug,provider_type,name,is_active,is_primary,local_root_path,remote_root_id,remote_root_name,sync_mode,connection_status,last_sync_at,last_error,metadata,created_at,updated_at) VALUES(?,?,?,?,1,?,NULL,?,?,'CLOUD_API','CONNECTED',NULL,NULL,?,?,?)`)
      .bind(id, gate.slug, provider, name, isPrimary ? 1 : 0, rootFolderId, rootFolderName, JSON.stringify({ cloudDirect: true, cloudIndexAutoStart:["GOOGLE_DRIVE","ONEDRIVE","SHAREPOINT"].includes(provider), oauthAccountId: accountId, accountEmail: text(account.account_email), accountName: text(account.display_name), driveId: driveId || null }), ts, ts).run();
    await c.env.DB.prepare(`INSERT INTO file_hub_cloud_connection_accounts(connection_id,main_company_slug,oauth_account_id,provider_drive_id,created_at,updated_at) VALUES(?,?,?,?,?,?)`).bind(id, gate.slug, accountId, driveId || null, ts, ts).run();
    return c.json({ ok: true, data: { id } }, 201);
  });

  app.delete("/api/file-hub/cloud/connections/:id", async (c) => {
    const gate = await assertCompanyOwner(c); if (gate.error) return gate.error; const id = c.req.param("id"), ts = now();
    const row = await c.env.DB.prepare(`SELECT id FROM file_hub_connections WHERE id=? AND main_company_slug=? LIMIT 1`).bind(id, gate.slug).first<Row>();
    if (!row) return c.json(err("NOT_FOUND", "Depolama servisi bulunamadı."), 404);
    await c.env.DB.prepare(`UPDATE file_hub_connections SET is_active=0,connection_status='DISCONNECTED',updated_at=? WHERE id=? AND main_company_slug=?`).bind(ts, id, gate.slug).run();
    return c.json({ ok: true });
  });

  app.post("/api/file-hub/cloud/connections/:id/sync", async (c) => {
    const body = await bodyOf(c); const gate = await assertCompanyOwner(c, body); if (gate.error) return gate.error; const connectionId = c.req.param("id"), limit = Math.min(2500, Math.max(50, Number(body.limit || 1200)));
    try {
      const { link, accessToken } = await connectionAccount(c, gate.slug, connectionId); if (Number(link.is_active) === 0) return c.json(err("CONNECTION_DISABLED", "Bu depolama servisi pasif."), 409);
      const provider = upper(link.provider_type), driveId = text(link.provider_drive_id), rootId = text(link.remote_root_id) || "root", rootName = text(link.remote_root_name) || "Ana Klasör", seenAt = now();
      if (["GOOGLE_DRIVE","ONEDRIVE","SHAREPOINT"].includes(provider)) {
        // Manual "Taramaya Devam Et" must advance the same tenant-scoped D1
        // checkpoint as the scheduled shared index. A large DESEN image
        // archive must never consume this click and delay E_BELGE/E_DOCUMENT.
        // The independent image fast scan remains in the 5-minute cron.
        const progress = body.resumeOnly===true
          ? await runGoogleSyncBatch(c, gate.slug, connectionId, 1, false, true)
          : await runGoogleSyncBatch(c, gate.slug, connectionId, 1, false, false, body.allowFullRescan!==false);
        return c.json({ ok: true, data: progress });
      }
      const queue: Row[] = [{ id: rootId, path: "" }]; let files = 0, folders = 0, truncated = false, modelSyncs = 0;
      const designBinding = await c.env.DB.prepare(`SELECT root_path FROM file_hub_bindings WHERE main_company_slug=? AND storage_connection_id=? AND module_code='DESEN' AND purpose_code='MODEL_IMAGE' AND sync_enabled=1 LIMIT 1`).bind(gate.slug, connectionId).first<Row>();
      while (queue.length && files + folders < limit) {
        const current = queue.shift()!;
        const children = provider === "GOOGLE_DRIVE" ? await listGoogleChildren(accessToken, current.id, true) : provider==="DROPBOX"?await listDropboxChildren(accessToken,current.id,true):await listMicrosoftChildren(accessToken, current.id, driveId, true);
        for (const child of children) {
          const relativePath = current.path ? `${current.path}/${child.name}` : child.name;
          if (child.isFolder) { folders += 1; if (files + folders < limit) queue.push({ id: child.id, path: relativePath }); else truncated = true; }
          else {
            const indexed = await upsertCloudFile(c, gate.slug, connectionId, provider, child, relativePath, seenAt);
            if (indexed.needsModelSync) {
              const synced = await syncCloudDesignBinding(c, gate.slug, connectionId, indexed.assetId, child, relativePath, provider);
              if (synced?.modelId) modelSyncs += 1;
            }
            files += 1;
          }
          if (files + folders >= limit) { truncated = true; break; }
        }
      }
      // Bu rakamlar dosya tarama sayısı değil, D1'de gerçekten bulunan model ilişkileridir.
      const linked = await c.env.DB.prepare(`SELECT COUNT(DISTINCT l.file_asset_id) AS linked_images, COUNT(DISTINCT r.entity_id) AS linked_models
          FROM file_hub_locations l
          JOIN file_hub_relations r ON r.file_asset_id=l.file_asset_id AND r.main_company_slug=l.main_company_slug AND r.entity_type='MODEL' AND r.relation_type='MODEL_IMAGE'
          JOIN model_records m ON m.id=r.entity_id AND m.main_company_slug=r.main_company_slug
          WHERE l.main_company_slug=? AND l.storage_connection_id=? AND l.is_available=1`).bind(gate.slug, connectionId).first<Row>();
      const linkedImages = Number(linked?.linked_images || 0);
      const linkedModels = Number(linked?.linked_models || 0);
      await c.env.DB.prepare(`UPDATE file_hub_connections SET connection_status='CONNECTED',last_sync_at=?,last_error=NULL,metadata=?,updated_at=? WHERE id=? AND main_company_slug=?`).bind(seenAt, JSON.stringify({ ...json(link.connection_metadata), cloudDirect: true, accountEmail: text(link.account_email), accountName: text(link.display_name), driveId: driveId || null, lastSyncFiles: files, lastSyncFolders: folders, lastModelSyncs: modelSyncs, lastLinkedImages: linkedImages, lastLinkedModels: linkedModels, syncTruncated: truncated, rootName }), seenAt, connectionId, gate.slug).run();
      return c.json({ ok: true, data: { files, folders, truncated, lastSyncAt: seenAt, modelSyncs, linkedImages, linkedModels, designImageBindingPresent: Boolean(designBinding), designImageRootPath: text(designBinding?.root_path) } });
    } catch (error: any) {
      await c.env.DB.prepare(`UPDATE file_hub_connections SET connection_status='ERROR',last_error=?,updated_at=? WHERE id=? AND main_company_slug=?`).bind(text(error?.message) || "Bulut senkronizasyonu başarısız.", now(), connectionId, gate.slug).run().catch(() => {});
      return c.json(err(text(error?.code) || "CLOUD_SYNC_FAILED", text(error?.message) || "Bulut senkronizasyonu başarısız."), Number(error?.status) || 502);
    }
  });

  app.get("/api/file-hub/cloud/files/:assetId/download", async (c) => {
    const gate = await assertCompanyOwner(c); if (gate.error) return gate.error; const slug = gate.slug!, assetId = c.req.param("assetId");
    const row = await c.env.DB.prepare(`SELECT a.file_name,a.mime_type,l.provider_file_id,l.storage_connection_id,x.oauth_account_id,x.provider_drive_id,c.provider_type FROM file_hub_assets a JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug JOIN file_hub_connections c ON c.id=l.storage_connection_id AND c.main_company_slug=l.main_company_slug JOIN file_hub_cloud_connection_accounts x ON x.connection_id=c.id AND x.main_company_slug=c.main_company_slug WHERE a.id=? AND a.main_company_slug=? AND c.is_active=1 AND l.is_available=1 ORDER BY c.is_primary DESC,l.id ASC LIMIT 1`).bind(assetId, slug).first<Row>();
    if (!row) return c.json(err("NOT_FOUND", "Bulut dosyası bulunamadı."), 404);
    try {
      const { accessToken } = await usableAccount(c, slug, text(row.oauth_account_id)); const provider = upper(row.provider_type), fileId = text(row.provider_file_id), driveId = text(row.provider_drive_id);
      const url = provider === "GOOGLE_DRIVE" ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media` : driveId ? `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(fileId)}/content` : `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(fileId)}/content`;
      const response = provider==="DROPBOX"
        ? await fetch("https://content.dropboxapi.com/2/files/download",{method:"POST",headers:{Authorization:`Bearer ${accessToken}`,"Dropbox-API-Arg":JSON.stringify({path:fileId})}})
        : await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` }, redirect: "follow" }); if (!response.ok || !response.body) return c.json(err("DOWNLOAD_FAILED", `Bulut dosyası HTTP ${response.status} ile alınamadı.`), 502);
      const headers = new Headers(); headers.set("Content-Type", text(row.mime_type) || response.headers.get("Content-Type") || "application/octet-stream"); headers.set("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(text(row.file_name) || "dosya")}`); headers.set("Cache-Control", "private, no-store");
      return new Response(response.body, { status: 200, headers });
    } catch (error: any) { return c.json(err(text(error?.code) || "DOWNLOAD_FAILED", text(error?.message) || "Bulut dosyası indirilemedi."), 502); }
  });
}

// Server-owned binding only. No Drive write or shared-index mutation path.
async function isnetScopeBinding(c:Context<AppEnv>,slug:string){
 const rows=(await c.env.DB.prepare("SELECT b.storage_connection_id,b.root_path,c.remote_root_id,x.oauth_account_id FROM file_hub_bindings b JOIN file_hub_connections c ON c.id=b.storage_connection_id AND c.main_company_slug=b.main_company_slug JOIN file_hub_cloud_connection_accounts x ON x.connection_id=c.id AND x.main_company_slug=c.main_company_slug WHERE b.main_company_slug=? AND b.module_code IN ('E_BELGE','EBELGE') AND b.purpose_code='E_DOCUMENT' AND b.read_enabled=1 AND b.write_enabled=1 AND b.sync_enabled=1 AND c.is_active=1 AND c.provider_type='GOOGLE_DRIVE' AND c.sync_mode='CLOUD_API' LIMIT 2").bind(slug).all<Row>()).results;
 if(rows.length!==1)throw Error("DRIVE_BINDING_REQUIRED");
 const row=rows[0],root=text(row.root_path).replace(/\\/g,"/").replace(/^\/+|\/+$/g,""),parts=root.split("/");
 if(!root||parts.length>12||parts.some(p=>!p||p==="."||p===".."||/[\x00-\x1f]/.test(p)))throw Error("DRIVE_SCOPE_ROOT_UNVERIFIED");
 return {connectionId:text(row.storage_connection_id),root,remoteRootId:text(row.remote_root_id)||"root",accountId:text(row.oauth_account_id)};
}
async function isnetScopeSource(c:Context<AppEnv>,slug:string,diagnosticSignal?:AbortSignal):Promise<RepairSource>{
 const selected=await isnetScopeBinding(c,slug),parts=selected.root.split("/");
 const {link,accessToken}=await connectionAccount(c,slug,selected.connectionId,!diagnosticSignal);
 if(text(link.oauth_account_id)!==selected.accountId||(text(link.remote_root_id)||"root")!==selected.remoteRootId||upper(link.provider_type)!=="GOOGLE_DRIVE"||Number(link.is_active)!==1)throw Error("DRIVE_SCOPE_NOT_READY");
 const get=(path:string,params:Record<string,string>)=>providerJson("https://www.googleapis.com/drive/v3/"+path+"?"+new URLSearchParams(params),accessToken,{method:"GET",redirect:"manual",signal:diagnosticSignal?AbortSignal.any([diagnosticSignal,AbortSignal.timeout(5000)]):AbortSignal.timeout(5000)});
 const base=await get("files/"+encodeURIComponent(selected.remoteRootId),{fields:"id,mimeType,trashed,driveId",supportsAllDrives:"true"});
 if(!base.id||base.trashed||base.mimeType!=="application/vnd.google-apps.folder")throw Error("DRIVE_SCOPE_ROOT_UNVERIFIED");
 const driveId=text(base.driveId),config={...selected,baseId:text(base.id),driveId};
 const driveParams=driveId?{driveId,corpora:"drive",includeItemsFromAllDrives:"true",supportsAllDrives:"true"}:{supportsAllDrives:"true",includeItemsFromAllDrives:"true",corpora:"user"};
 const changeParams={supportsAllDrives:"true",includeItemsFromAllDrives:"true",includeRemoved:"true",...(driveId?{driveId}:{})};
 return {config,file:async(id)=>get("files/"+encodeURIComponent(id),{fields:"id,name,mimeType,parents,trashed,size,sha256Checksum,md5Checksum,modifiedTime,createdTime,headRevisionId,webViewLink",supportsAllDrives:"true"}),bytes:(id,size)=>readBoundedGoogleOriginal(id,accessToken,size,diagnosticSignal?(url,init)=>fetch(url,{...init,signal:AbortSignal.any([diagnosticSignal,init!.signal!])}):undefined),resolve:async()=>{
  const baseline=await get("changes/startPageToken",{fields:"startPageToken",supportsAllDrives:"true",...(driveId?{driveId}:{})});
  const chain=[];let parent=config.baseId;
  for(const name of parts){
   const q="'"+googleQueryValue(parent)+"' in parents and name='"+googleQueryValue(name)+"' and trashed=false";
   const result=await get("files",{...driveParams,q,fields:"nextPageToken,incompleteSearch,files(id,name,mimeType,parents,trashed)",pageSize:"100",spaces:"drive"});
   if(result.incompleteSearch||result.nextPageToken||!Array.isArray(result.files)||result.files.length!==1)throw Error("DRIVE_SCOPE_ROOT_UNVERIFIED");
   const match=result.files[0];if(match.name!==name||match.mimeType!=="application/vnd.google-apps.folder"||!match.id||match.trashed||match.parents?.length!==1||match.parents[0]!==parent)throw Error("DRIVE_SCOPE_ROOT_UNVERIFIED");
   chain.push({id:text(match.id),parentId:parent,name});parent=text(match.id);
  }
  return {chain,token:text(baseline.startPageToken)};
 },children:async(id,token)=>get("files",{...driveParams,q:"'"+googleQueryValue(id)+"' in parents and trashed=false",fields:"nextPageToken,incompleteSearch,files(id,name,mimeType,parents,trashed)",pageSize:"500",spaces:"drive",...(token?{pageToken:token}:{})}),
 changes:async(token)=>get("changes",{...changeParams,pageToken:token,pageSize:"200",spaces:"drive",fields:"nextPageToken,newStartPageToken,changes(fileId,removed,file(id,name,parents,trashed))"})};
}
export function isnetScopeConflictEvidenceSource(c:Context<AppEnv>,slug:string){
 return isnetScopeSource(c,slug,AbortSignal.timeout(12000));
}
export function isnetScopeXmlReadSteps(c:Context<AppEnv>,slug:string,actor:string){
 return {
  select:(proofId:string)=>selectScopeXmlCandidate(c.env.DB,slug,proofId),
  drive:async(proofId:string,sel:Awaited<ReturnType<typeof selectScopeXmlCandidate>>)=>readScopeXmlDriveEvidence(c.env.DB,slug,await isnetScopeSource(c,slug),proofId,sel),
  finish:async(proofId:string,sel:Awaited<ReturnType<typeof selectScopeXmlCandidate>>,candidate:Awaited<ReturnType<typeof readScopeXmlDriveEvidence>>)=>{
   const {d,evidence,proofDigest}=await finishScopeXmlEvidence(c.env.DB,c.env.FILES,slug,actor,await isnetScopeSource(c,slug),proofId,sel,candidate);
   return {documentNo:String(d.document_no),...evidence,proofDigest};
  },
 };
}
export async function reconcileIsnetScopeXml(c:Context<AppEnv>,slug:string,actor:string,input:{proofId:string;confirmDigest?:string}){
 return reconcileExistingScopeXml(c.env.DB,c.env.FILES,slug,actor,await isnetScopeSource(c,slug),input);
}
export async function repairIsnetDriveScopeStep(c:Context<AppEnv>,slug:string,input:ScopeRepairRequest){return repairScopeIndexStep(c.env.DB,slug,()=>isnetScopeSource(c,slug),input)}
export async function maintainIsnetDriveScope(c:Context<AppEnv>,slug:string,archiveCompletedAt=0,lease?:OfficeFence){
 const record=await loadScopeRecord(c.env.DB,slug);if(!record)return;
 const p=JSON.parse(record.data) as ScopeProof;
 if(p.repair?.state==="ACTIVE"){
  if(repairExpired(p)){await expireScopeRepair(c.env.DB,slug);return}
  if(lease&&p.state==="REVIEW_REQUIRED")return repairScopeIndexStep(c.env.DB,slug,()=>isnetScopeSource(c,slug),{proofId:p.id,resumeOnly:true,lease});
  return;
 }
 const decision=scopeRefreshDecision(p,Date.now(),archiveCompletedAt);
 if(decision==="NONE")return;
 if(decision==="REFRESH"){
  const source=await isnetScopeSource(c,slug);
  await refreshReadyScopeProof(c.env.DB,slug,source); // Unsafe delta remains REVIEW_REQUIRED; never restart implicitly.
  return;
 }
 return verifyIsnetDriveScopeStep(c,slug,decision==="RESTART");
}
export async function requestIsnetDriveScope(c:Context<AppEnv>,slug:string,input:{requestId:string;expectedProofId:string|null;restart:boolean}){
 return queueScopeVerification(c.env.DB,slug,await isnetScopeBinding(c,slug),input);
}
export async function verifyIsnetDriveScopeStep(c:Context<AppEnv>,slug:string,restart:boolean){
 let source:RepairSource;
 try{source=await isnetScopeSource(c,slug)}catch(e){const v=e as {name?:string;status?:number;message?:string};console.info(JSON.stringify({event:"ISNET_SCOPE_STEP",phase:"SOURCE_PREPARE_FAILED",httpStatus:Number.isInteger(v?.status)?v.status:null,kind:v?.name==="TimeoutError"||v?.name==="AbortError"?"TIMEOUT":"PROVIDER_OR_BINDING"}));throw Error("DRIVE_SCOPE_PROVIDER_UNAVAILABLE")}
 return stepScopeProof(c.env.DB,slug,source,restart);
}
export async function requireIsnetDriveScope(c:Context<AppEnv>,slug:string,binding:{connectionId:string;root:string},globalReady:boolean){
 // Healthy legacy readiness is retained only if no independent attempt exists.
 const existing=await c.env.DB.prepare("SELECT 1 present FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(SCOPE_PROOF+":"+slug,SCOPE_PROOF,slug).first();
 if(!existing){if(globalReady&&binding.root!=="MUHASEBE/e-Belgeler")return null;throw Error("DRIVE_INDEX_NOT_READY")}
 let source:ScopeSource;try{source=await isnetScopeSource(c,slug)}catch(e){if(/^DRIVE_SCOPE_[A-Z_]+$/.test(String(e?.message)))throw e;throw Error("DRIVE_SCOPE_PROVIDER_UNAVAILABLE")}
 if(source.config.connectionId!==binding.connectionId||source.config.root!==binding.root)throw Error("DRIVE_SCOPE_NOT_READY");
 return requireScopeProof(c.env.DB,slug,source,globalReady);
}

// Office-agent originals are written only to the caller's validated existing Drive
// binding; no R2 duplicate. Exact names and bytes are checked, never overwritten.
// Only server-owned caller paths, not an exposed generic upload endpoint.
export async function archiveVerifiedIsnetGoogleOriginal(c:Context<AppEnv>,slug:string,connectionId:string,boundRoot:string,relativePath:string,mimeType:string,bytes:ArrayBuffer,existingOriginal?:{assetId:string;providerFileId:string},options?:{priorVerifiedPdf?:boolean;report?:(checks:ArchiveOriginalChecks)=>void;stage?:(stage:string)=>void}){
  if(existingOriginal&&(!existingOriginal.assetId||!existingOriginal.providerFileId))throw Error("ARCHIVE_ORIGINAL_ID_REQUIRED");
  if(!["application/xml","application/pdf"].includes(mimeType)||bytes.byteLength<20||bytes.byteLength>8*1024*1024)throw Error("ARCHIVE_FILE_INVALID");
  const {link,accessToken}=await connectionAccount(c,slug,connectionId);
  if(Number(link.is_active)!==1||upper(link.provider_type)!=="GOOGLE_DRIVE"||upper(link.sync_mode)!=="CLOUD_API")throw Error("DRIVE_CONNECTION_INVALID");
  const binding=(await c.env.DB.prepare("SELECT root_path FROM file_hub_bindings WHERE main_company_slug=? AND storage_connection_id=? AND module_code IN ('E_BELGE','EBELGE') AND purpose_code='E_DOCUMENT' AND read_enabled=1 AND write_enabled=1 AND sync_enabled=1 LIMIT 2").bind(slug,connectionId).all<Row>()).results;
  if(binding.length!==1||text(binding[0]?.root_path).replace(/\\/g,"/").replace(/^\/+|\/+$/g,"")!==boundRoot||boundRoot&&!relativePath.startsWith(boundRoot+"/"))throw Error("DRIVE_BINDING_CHANGED");
  const parts=archiveParts(relativePath,""),all=[...parts.folders,parts.fileName];if(all.some(p=>!p||p==="."||p===".."||/[\x00-\x1f/\\]/.test(p)))throw Error("ARCHIVE_PATH_INVALID");
  const unique=async(parent:string,name:string,folder:boolean)=>{
    const q="'"+googleQueryValue(parent)+"' in parents and name='"+googleQueryValue(name)+"' and trashed=false";
    const raw=await providerJson("https://www.googleapis.com/drive/v3/files?"+new URLSearchParams({q,fields:"nextPageToken,files(id,name,mimeType,webViewLink,size,createdTime,modifiedTime,headRevisionId,md5Checksum,sha256Checksum)",pageSize:"100",spaces:"drive"}),accessToken);
    const found=Array.isArray(raw.files)?raw.files.filter((x:Row)=>text(x.name)===name):[];
    if(raw.nextPageToken||found.length>1||found.some((x:Row)=>(x.mimeType==="application/vnd.google-apps.folder")!==folder))throw Error("ARCHIVE_NAME_COLLISION");
    return found[0]||null;
  };
  let parent=text(link.remote_root_id)||"root";
  for(const [i,p] of parts.folders.entries()){
    let found=await unique(parent,p,true);
    if(!found&&i<(boundRoot?boundRoot.split('/').length:0))throw Error("DRIVE_ROOT_MISSING");
    if(!found&&existingOriginal)throw Error("ARCHIVE_EXISTING_XML_MISSING");
    if(!found){await providerJson("https://www.googleapis.com/drive/v3/files?fields=id,name",accessToken,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:p,mimeType:"application/vnd.google-apps.folder",parents:[parent]})});found=await unique(parent,p,true)}
    if(!found?.id)throw Error("ARCHIVE_FOLDER_UNVERIFIED");parent=text(found.id);
  }
  let found=await unique(parent,parts.fileName,false);
  if(existingOriginal&&(!found||text(found.id)!==existingOriginal.providerFileId))throw Error("ARCHIVE_EXISTING_XML_ID_MISMATCH");
  if(!found){await googleUpload(accessToken,parent,parts.fileName,mimeType,bytes,true);found=await unique(parent,parts.fileName,false)}
  const id=text(found?.id);if(!id)throw Error("ARCHIVE_ORIGINAL_ID_MISSING");
  const h=async(v:ArrayBuffer)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",v)),n=>n.toString(16).padStart(2,"0")).join("");
  const providerSha=text(found?.sha256Checksum).toLowerCase();
  const expectedSha=await h(bytes);
  const checks=originalChecks(found,mimeType,bytes.byteLength,expectedSha);
  options?.report?.({...checks});
  if(checks.mime!=="MATCH")throw Error("ARCHIVE_ORIGINAL_MIME_MISMATCH");
  // The only exception to equality with a freshly generated provider PDF
  // is a previously verified, already indexed original from this recovery.
  // The exact original XML and tenant/ETTN have been verified by the caller.
  if(existingOriginal&&options?.priorVerifiedPdf===true&&mimeType==="application/pdf"&&(checks.size==="MISMATCH"||checks.sha256==="MISMATCH")){
    const loadIndex=async()=>(await c.env.DB.prepare(`SELECT a.id asset_id,a.logical_key,a.status,a.extension,a.mime_type,a.size_bytes,a.created_at,a.updated_at,l.created_at location_created_at,l.provider_modified_at,l.provider_file_id,
      json_extract(CASE WHEN json_valid(a.metadata) THEN a.metadata ELSE '{}' END,'$.checksum') checksum,
      json_extract(CASE WHEN json_valid(a.metadata) THEN a.metadata ELSE '{}' END,'$.providerSha256') provider_sha256
      FROM file_hub_assets a JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug
      WHERE a.main_company_slug=? AND a.id=? AND l.storage_connection_id=? AND l.relative_path=? AND l.provider_file_id=? AND l.is_available=1 LIMIT 2`).bind(slug,existingOriginal.assetId,connectionId,relativePath,id).all<Row>()).results;
    // Revision list stays on the authenticated Google API origin. The media
    // reader handles legitimate redirects without leaking bearer credentials.
    const result=await verifyPreservedOfficePdf({
      drive:found,sourceBytes:bytes,connectionId,assetId:existingOriginal.assetId,providerId:id,loadIndex,
      listRevisions:async()=>{const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);try{return await providerJson("https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(id)+"/revisions?"+new URLSearchParams({fields:"nextPageToken,revisions(id,mimeType,modifiedTime,md5Checksum,size)",pageSize:"100"}),accessToken,{signal:controller.signal,redirect:"manual"})}finally{clearTimeout(timer)}},
      readBytes:()=>readBoundedGoogleOriginal(id,accessToken,Number(found.size)),
      recheck:()=>unique(parent,parts.fileName,false),stage:options?.stage,
    });
    options?.report?.(result);
    return existingOriginal.assetId;
  }
  if(checks.size!=="MATCH")throw Error("ARCHIVE_ORIGINAL_SIZE_MISMATCH");
  let size=bytes.byteLength;
  if(/^[a-f0-9]{64}$/.test(providerSha)){
    if(providerSha!==expectedSha)throw Error("ARCHIVE_ORIGINAL_SHA256_MISMATCH");
  }else{
  const response=await fetch("https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(id)+"?alt=media",{headers:{Authorization:"Bearer "+accessToken},redirect:"manual",signal:AbortSignal.timeout(20000)});
  if(!response.ok||!response.body)throw Error("ARCHIVE_READBACK_FAILED");
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];size=0;
  try{while(true){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>bytes.byteLength){await reader.cancel();throw Error("ARCHIVE_ORIGINAL_CONFLICT")}chunks.push(r.value)}}finally{reader.releaseLock()}
  if(size!==bytes.byteLength)throw Error("ARCHIVE_ORIGINAL_CONFLICT");
  const actual=new Uint8Array(size);let offset=0;for(const chunk of chunks){actual.set(chunk,offset);offset+=chunk.length}
  if(await h(actual.buffer)!==await h(bytes)){options?.report?.({...checks,sha256:"MISMATCH"});throw Error("ARCHIVE_ORIGINAL_SHA256_MISMATCH")}
  }
  options?.report?.({...checks,sha256:"MATCH",proof:"EXACT"});
  options?.stage?.(mimeType==="application/pdf"?"PDF_ARCHIVE_INDEX":"XML_ARCHIVE_INDEX");
  let indexStage="ARCHIVE_INDEX_LOOKUP_FAILED";
  try{
  const indexed=(await c.env.DB.prepare("SELECT provider_file_id,file_asset_id FROM file_hub_locations WHERE main_company_slug=? AND storage_connection_id=? AND relative_path=? AND is_available=1 LIMIT 2").bind(slug,connectionId,relativePath).all<Row>()).results;
  if(indexed.some(x=>text(x.provider_file_id)!==id)||indexed.length>1)throw Error("ARCHIVE_INDEX_CONFLICT");
  // Existing ERP XML: exact provider ID and bytes, then exact index identity. Read-only.
  if(existingOriginal){
    if(indexed.length!==1||text(indexed[0]?.file_asset_id)!==existingOriginal.assetId)throw Error("ARCHIVE_EXISTING_XML_INDEX_MISMATCH");
    return existingOriginal.assetId;
  }
  indexStage="ARCHIVE_INDEX_WRITE_FAILED";
  const asset=await upsertCloudFile(c,slug,connectionId,"GOOGLE_DRIVE",{id,name:parts.fileName,mimeType,size,modifiedAt:text(found.modifiedTime),webUrl:text(found.webViewLink),checksum:text(found.md5Checksum),sha256:expectedSha,createdAt:text(found.createdTime)},relativePath,now());
  if(!asset.assetId)throw Error("ARCHIVE_INDEX_UNVERIFIED");return asset.assetId;
  }catch(e){const code=String((e as Error).message||"");if(/^ARCHIVE_[A-Z0-9_]+$/.test(code))throw e;throw Error(indexStage)}
}


// Historical archive proof: only Google reads, no upsert, no design sync, no cover or publication write.
export async function readDesenArchiveDriveProof(c:Context<AppEnv>,slug:string,row:Row,role:string,verifyPlacementBytes=false,allowMissingIndexedHash=false,onVerifiedPlacementBytes?: (bytes:Uint8Array)=>void){
  const connectionId=text(row.storage_connection_id),fileId=text(row.provider_file_id);
  const {link,accessToken}=await connectionAccount(c,slug,connectionId);
  if(upper(link.provider_type)!=="GOOGLE_DRIVE"||Number(link.is_active)!==1||upper(link.sync_mode)!=="CLOUD_API")throw Error("ARCHIVE_CONNECTION_CHANGED");
  const root=text(link.remote_root_id)||"root";
  const rootId=root==="root"?text((await providerJson("https://www.googleapis.com/drive/v3/files/root?fields=id",accessToken)).id):root;
  const meta=await providerJson("https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(fileId)+"?fields=id,name,parents,trashed,modifiedTime,sha256Checksum,version,headRevisionId,size&supportsAllDrives=true",accessToken);
  const hash=text(meta.sha256Checksum).toLowerCase(),version=text(meta.version),headRevisionId=text(meta.headRevisionId);
  if(!rootId||text(meta.id)!==fileId||meta.trashed!==false||text(meta.name)!==text(row.file_name)||text(meta.modifiedTime)!==text(row.provider_modified_at)||
     !/^[a-f0-9]{64}$/.test(hash)||((!allowMissingIndexedHash||text(row.provider_sha256))&&hash!==text(row.provider_sha256).toLowerCase())||!/^\d+$/.test(version)||!headRevisionId||
     !Number.isSafeInteger(Number(meta.size))||Number(meta.size)<=0||Number(meta.size)!==Number(row.size_bytes)||!Array.isArray(meta.parents)||meta.parents.length!==1)
    throw Error("ARCHIVE_PROVIDER_REVISION_CHANGED");
  let parent=text(meta.parents[0]);const ancestors:{id:string;name:string}[]=[],visited=new Set<string>();
  for(let i=0;parent!==rootId&&i<40;i++){
    if(!parent||visited.has(parent))throw Error("ARCHIVE_ROOT_UNVERIFIED");
    visited.add(parent);
    const f=await providerJson("https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(parent)+"?fields=id,name,parents,trashed,mimeType&supportsAllDrives=true",accessToken);
    const name=text(f.name);
    if(text(f.id)!==parent||f.trashed!==false||f.mimeType!=="application/vnd.google-apps.folder"||!name||name==="."||name===".."||/[\\/\x00-\x1f]/.test(name)||!Array.isArray(f.parents)||f.parents.length!==1)throw Error("ARCHIVE_ROOT_UNVERIFIED");
    ancestors.unshift({id:parent,name});parent=text(f.parents[0]);
  }
  if(parent!==rootId)throw Error("ARCHIVE_ROOT_UNVERIFIED");
  const path=[...ancestors.map(a=>a.name),text(meta.name)].join("/");
  if(path!==text(row.relative_path))throw Error("ARCHIVE_PROVIDER_PATH_CHANGED");
  const bindings=(await c.env.DB.prepare("SELECT id,module_code,purpose_code,root_path FROM file_hub_bindings WHERE main_company_slug=? AND storage_connection_id=? AND module_code='DESEN' AND read_enabled=1 AND sync_enabled=1").bind(slug,connectionId).all<Row>()).results||[];
  const valid=bindings.filter(b=>normalizeFileHubFolder(b.root_path)&&normalizeFileHubFolder(path).startsWith(normalizeFileHubFolder(b.root_path)+"/"));
  const depth=Math.max(0,...valid.map(b=>normalizeFileHubFolder(b.root_path).length)),nearest=valid.filter(b=>normalizeFileHubFolder(b.root_path).length===depth);
  const chosen=nearest[0];
  if(nearest.length!==1||!chosen||upper(chosen.purpose_code)!==role||!selectCloudModelBinding([chosen as any],path,text(meta.name))||classifyDesignSourcePath(chosen as any,path).isDtf)
    throw Error("ARCHIVE_BINDING_CHANGED");
  const boundFolder=ancestors.find((_,i)=>normalizeFileHubFolder(ancestors.slice(0,i+1).map(a=>a.name).join("/"))===normalizeFileHubFolder(chosen.root_path));
  if(!boundFolder)throw Error("ARCHIVE_ROOT_UNVERIFIED");
  if(verifyPlacementBytes) {
    const size=Number(meta.size);
    if(role!=="PLACEMENT"||size<5||size>12*1024*1024)throw Error("ARCHIVE_PLACEMENT_BYTES_LIMIT");
    const media=await fetch("https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(fileId)+"?alt=media&supportsAllDrives=true",{
      headers:{Authorization:"Bearer "+accessToken},redirect:"manual",signal:AbortSignal.timeout(12000),
    });
    if(media.status!==200||!media.body)throw Error("ARCHIVE_PLACEMENT_BYTES_UNAVAILABLE");
    const bytes=new Uint8Array(size), reader=media.body.getReader();let consumed=0;
    try {
      for (;;) {
        const {done,value}=await reader.read();
        if(done)break;
        if(consumed+value.byteLength>size)throw Error("ARCHIVE_PLACEMENT_BYTES_CHANGED");
        bytes.set(value,consumed);consumed+=value.byteLength;
      }
    } finally { await reader.cancel().catch(()=>{}); }
    if(consumed!==size||new TextDecoder().decode(bytes.slice(0,5))!=="%PDF-")throw Error("ARCHIVE_PLACEMENT_BYTES_CHANGED");
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),v=>v.toString(16).padStart(2,"0")).join("");
    if(digest!==hash)throw Error("ARCHIVE_PLACEMENT_BYTES_CHANGED");
    const current=await providerJson("https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(fileId)+"?fields=id,parents,trashed,modifiedTime,sha256Checksum,version,headRevisionId&supportsAllDrives=true",accessToken);
    if(text(current.id)!==fileId||current.trashed!==false||text(current.version)!==version||text(current.headRevisionId)!==headRevisionId||
      text(current.modifiedTime)!==text(meta.modifiedTime)||text(current.sha256Checksum).toLowerCase()!==hash||!Array.isArray(current.parents)||
      current.parents.length!==1||text(current.parents[0])!==text(meta.parents[0]))throw Error("ARCHIVE_PROVIDER_REVISION_CHANGED");
    onVerifiedPlacementBytes?.(bytes);
  }
  return {rootId,connectionRootSetting:root,oauthAccountId:text(link.oauth_account_id),roleRootId:boundFolder.id,bindingId:text(chosen.id),rootPath:text(chosen.root_path),providerFileId:fileId,providerVersion:version,providerRevision:headRevisionId,providerModifiedAt:text(meta.modifiedTime),sha256:hash,relativePath:path,sizeBytes:Number(meta.size)};
}

// On-demand image fallback only: no new asset, model, relation or source upload.
// A missing Google thumbnail must not make a valid original JPG disappear.
export async function readVerifiedCloudDesignImage(c:Context<AppEnv>,slug:string,assetId:string){
  const rows=(await c.env.DB.prepare(`SELECT a.extension,a.size_bytes,a.status,a.metadata,l.provider_file_id,l.provider_modified_at,l.storage_connection_id
    FROM file_hub_assets a JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1
    JOIN file_hub_connections s ON s.id=l.storage_connection_id AND s.main_company_slug=l.main_company_slug AND s.provider_type='GOOGLE_DRIVE' AND s.is_active=1 AND s.sync_mode='CLOUD_API'
    WHERE a.id=? AND a.main_company_slug=? AND a.status='AVAILABLE' AND EXISTS(SELECT 1 FROM file_hub_relations r WHERE r.main_company_slug=a.main_company_slug AND r.file_asset_id=a.id AND r.entity_type='MODEL') LIMIT 2`).bind(assetId,slug).all<Row>()).results||[];
  if(rows.length!==1)return null;
  const row=rows[0],size=Number(row.size_bytes),ext=upper(row.extension);
  if(!["JPG","JPEG","PNG","WEBP"].includes(ext)||!Number.isSafeInteger(size)||size<20||size>8*1024*1024)return null;
  const {accessToken}=await connectionAccount(c,slug,text(row.storage_connection_id));
  const fileId=text(row.provider_file_id),url="https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(fileId)+"?fields=id,trashed,size,modifiedTime,sha256Checksum,version,mimeType&supportsAllDrives=true";
  const meta=await providerJson(url,accessToken);
  const sha=text(meta.sha256Checksum).toLowerCase(),indexedSha=text(json(row.metadata).providerSha256).toLowerCase();
  const mime=ext==="PNG"?"image/png":ext==="WEBP"?"image/webp":"image/jpeg";
  if(text(meta.id)!==fileId||meta.trashed!==false||text(meta.modifiedTime)!==text(row.provider_modified_at)||Number(meta.size)!==size||
    text(meta.mimeType)!==mime||!/^[a-f0-9]{64}$/.test(sha)||indexedSha&&indexedSha!==sha||!text(meta.version))return null;
  const buffer=await readBoundedGoogleOriginal(fileId,accessToken,size),bytes=new Uint8Array(buffer);
  if(!verifiedDesignImageSignature(bytes,mime))return null;
  const actual=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",buffer)),n=>n.toString(16).padStart(2,"0")).join("");
  if(actual!==sha)return null;
  const after=await providerJson(url,accessToken);
  if(text(after.id)!==fileId||after.trashed!==false||text(after.version)!==text(meta.version)||text(after.modifiedTime)!==text(meta.modifiedTime)||text(after.sha256Checksum).toLowerCase()!==sha)return null;
  const current=await c.env.DB.prepare("SELECT 1 ok FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug WHERE l.main_company_slug=? AND l.file_asset_id=? AND l.storage_connection_id=? AND l.provider_file_id=? AND l.provider_modified_at=? AND l.is_available=1 AND a.status='AVAILABLE'").bind(slug,assetId,row.storage_connection_id,fileId,row.provider_modified_at).first();
  if(!current)return null;
  return {bytes,mime};
}

// Authorized existing sidecar; no conversion, agent, public sharing or PSD download.
export async function readReadyDesignDrivePng(c:Context<AppEnv>,slug:string,row:Row,expected?:ReadyDrivePreview){
 const name=designPreviewName(row.file_name);
 if(!name||text(row.relation_type)!=="OUTGOING_DESIGN")throw Error("READY_PNG_SOURCE_INVALID");
 const source=await readDesenArchiveDriveProof(c,slug,{...row,provider_sha256:row.publication_sha256},"OUTGOING_DESIGN");
 const {accessToken}=await connectionAccount(c,slug,text(row.storage_connection_id));
 const fields="id,name,parents,trashed,mimeType,modifiedTime,sha256Checksum,size";
 const fileMeta=async(id:string)=>providerJson("https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(id)+"?fields="+fields+"&supportsAllDrives=true",accessToken);
 const sourceMeta=await fileMeta(source.providerFileId);
 if(sourceMeta.trashed!==false||text(sourceMeta.sha256Checksum).toLowerCase()!==source.sha256||text(sourceMeta.modifiedTime)!==source.providerModifiedAt||!Array.isArray(sourceMeta.parents)||sourceMeta.parents.length!==1||text(sourceMeta.name)!==text(row.file_name))throw Error("READY_PNG_SOURCE_CHANGED");
 const quote=(v:string)=>v.replace(/\\/g,"\\\\").replace(/'/g,"\\'");
 async function uniqueChild(parent:string,name:string,mime:string){
   const params=new URLSearchParams({q:"'"+quote(parent)+"' in parents and trashed=false and name='"+quote(name)+"'",fields:"nextPageToken,files("+fields+")",pageSize:"100",supportsAllDrives:"true",includeItemsFromAllDrives:"true"});
   const data=await providerJson("https://www.googleapis.com/drive/v3/files?"+params,accessToken);
   const items=Array.isArray(data.files)?data.files:[];
   if(items.length!==1||data.nextPageToken)throw Error("READY_PNG_MISSING_OR_AMBIGUOUS");
   const item=items[0];if(item.name!==name||item.mimeType!==mime||item.trashed!==false||!Array.isArray(item.parents)||item.parents.length!==1||item.parents[0]!==parent)throw Error("READY_PNG_LOCATION_INVALID");
   return item;
 }
 const folder=await uniqueChild(text(sourceMeta.parents[0]),DESIGN_PREVIEW_FOLDER,"application/vnd.google-apps.folder");
 const png=await uniqueChild(text(folder.id),name,"image/png");
 const proof:ReadyDrivePreview={version:1,sourceSha256:source.sha256,sourceFileId:source.providerFileId,sourceModifiedAt:source.providerModifiedAt,connectionId:text(row.storage_connection_id),previewFileId:text(png.id),previewFolderId:text(folder.id),previewSha256:text(png.sha256Checksum).toLowerCase(),previewModifiedAt:text(png.modifiedTime),bytes:Number(png.size),name};
 if(!/^[a-f0-9]{64}$/.test(proof.previewSha256)||!Number.isSafeInteger(proof.bytes)||proof.bytes<33||proof.bytes>PSD_PREVIEW_MAX_BYTES||!Number.isFinite(Date.parse(proof.previewModifiedAt))||Date.parse(proof.previewModifiedAt)<Date.parse(proof.sourceModifiedAt))throw Error("READY_PNG_REVISION_INVALID");
 if(expected&&JSON.stringify(proof)!==JSON.stringify(expected))throw Error("READY_PNG_CHANGED");
 const response=await fetch("https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(proof.previewFileId)+"?alt=media&supportsAllDrives=true",{headers:{Authorization:"Bearer "+accessToken},signal:AbortSignal.timeout(20000)});
 if(!response.ok||!response.body)throw Error("READY_PNG_READ_FAILED");
 const reader=response.body.getReader(),bytes=new Uint8Array(proof.bytes);let offset=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;if(offset+value.byteLength>bytes.length)throw Error("READY_PNG_SIZE_CHANGED");bytes.set(value,offset);offset+=value.byteLength;}}finally{await reader.cancel().catch(()=>{});}
 if(offset!==bytes.length||!pngCanvasInfo(bytes)||await psdSha256(bytes.buffer)!==proof.previewSha256)throw Error("READY_PNG_BYTES_INVALID");
 const [finalSource,finalPng]=await Promise.all([fileMeta(proof.sourceFileId),fileMeta(proof.previewFileId)]);
 if(finalSource.trashed!==false||text(finalSource.sha256Checksum).toLowerCase()!==proof.sourceSha256||text(finalSource.modifiedTime)!==proof.sourceModifiedAt||JSON.stringify(finalSource.parents)!==JSON.stringify(sourceMeta.parents)||finalSource.name!==sourceMeta.name||finalPng.trashed!==false||text(finalPng.sha256Checksum).toLowerCase()!==proof.previewSha256||text(finalPng.modifiedTime)!==proof.previewModifiedAt||Number(finalPng.size)!==proof.bytes||finalPng.name!==name||JSON.stringify(finalPng.parents)!==JSON.stringify(png.parents))throw Error("READY_PNG_CHANGED");
 return {proof,bytes};
}

// Original-only, read-only adapter for the authorized e-Belge source repair.
// It never searches Drive by name or falls back to a different asset/location.
export async function readEBelgeRepairDriveRevision(c:Context<AppEnv>,slug:string,storageId:string,fileId:string,size:number){
 if(!/^[a-zA-Z0-9_-]{8,180}$/.test(fileId)||!Number.isSafeInteger(size)||size<20||size>8*1024*1024)throw Error("SOURCE_ORIGINAL_FILE_INVALID");
 const {link,accessToken}=await connectionAccount(c,slug,storageId,false);
 if(Number(link.is_active)!==1||upper(link.provider_type)!=="GOOGLE_DRIVE"||upper(link.sync_mode)!=="CLOUD_API")throw Error("SOURCE_ORIGINAL_CONNECTION_INVALID");
 const base="https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(fileId);
 const headers={redirect:"manual",signal:AbortSignal.timeout(12000)} as const;
 const readMeta=()=>providerJson(base+"?"+new URLSearchParams({fields:"id,name,trashed,size,modifiedTime,sha256Checksum,mimeType,headRevisionId,version",supportsAllDrives:"true"}),accessToken,headers);
 const provider=await readMeta();
 if(provider?.id!==fileId||provider.trashed!==false||Number(provider.size)!==size||!text(provider.modifiedTime)||
    !text(provider.headRevisionId)||!/^[a-f0-9]{64}$/.test(text(provider.sha256Checksum).toLowerCase()))throw Error("SOURCE_ORIGINAL_REVISION_UNVERIFIED");
 const [history,bytes]=await Promise.all([
   providerJson(base+"/revisions?"+new URLSearchParams({fields:"nextPageToken,revisions(id,mimeType,modifiedTime,md5Checksum,size)",pageSize:"20"}),accessToken,headers),
   readBoundedGoogleOriginal(fileId,accessToken,size),
 ]);
 const after=await readMeta();
 for(const field of ["id","trashed","size","modifiedTime","sha256Checksum","headRevisionId","version","mimeType","name"]){
   if(after[field]!==provider[field])throw Error("SOURCE_ORIGINAL_REVISION_CHANGED");
 }
 return {provider,history,bytes:new Uint8Array(bytes)};
}
