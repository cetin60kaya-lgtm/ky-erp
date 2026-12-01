import {
  AUTH_SECURITY_SCOPES,
  securityStoreGet as storeGet,
  securityStoreList as storeList,
  securityStorePut as storePut,
  securityDevicesForUser,
  sendSecurityWakeMany,
  tableExists,
} from "./auth-security-core";

import { buildSecurityReview } from "./security-review-core";
import { runSecurityAiReview } from "./security-review-ai-cloud";

type AnyRow = Record<string, any>;
type ActorResolver = (c: any) => Promise<AnyRow | null>;

const TRUST_SCOPE = AUTH_SECURITY_SCOPES.SESSION_TRUST;
const TRUSTED_DEVICE_SCOPE = AUTH_SECURITY_SCOPES.TRUSTED_LOGIN_DEVICE;
const ENROLL_SCOPE = AUTH_SECURITY_SCOPES.SECURITY_ENROLLMENT;
const NOTE_SCOPE = "KY_SECURITY_PERSONAL_NOTE_V1";
const CHAT_SCOPE = "KY_SECURITY_CHAT_DM_V1";
const NOTE_LIMIT = 250;
const CHAT_MESSAGE_LIMIT = 120;

function text(value: unknown) { return value === undefined || value === null ? "" : String(value).trim(); }
function upper(value: unknown) { return text(value).toUpperCase().replace(/İ/g, "I"); }
function nowIso() { return new Date().toISOString(); }
function jsonError(code: string, message: string) { return { ok: false, error: { code, message } }; }
function isSuper(role: unknown) { return ["SUPER_ADMIN", "ADMIN"].includes(upper(role)); }
function isCompanyAdmin(role: unknown) { return upper(role) === "COMPANY_ADMIN"; }
function hasOwnerControl(actor: AnyRow) { return isSuper(actor.role) && actor.ownerControlAuthorized === true; }
function hasCap(actor: AnyRow, cap: string) { return hasOwnerControl(actor) || (actor.securityCapabilities || []).includes(cap); }
function clientIp(c: any) { return text(c.req.header("CF-Connecting-IP") || c.req.header("X-Forwarded-For")?.split(",")[0]); }
function browserDeviceId(label: unknown) { const value = text(label); return value.startsWith("BROWSER:") ? value.slice(8) : ""; }
function trustedDeviceKey(userId: unknown, deviceId: unknown) { return `${text(userId)}:${text(deviceId)}`; }
function activeTrustedDevice(row: AnyRow | undefined) { return Boolean(row && row.isTrusted !== false && !text(row.revokedAt)); }
function effectiveRole(row: AnyRow) { const role = upper(row?.role_override || row?.platform_role || row?.role || "VIEWER"); return role === "ADMIN" ? "SUPER_ADMIN" : role; }
function objectOf(value: unknown): AnyRow {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as AnyRow;
  if (typeof value !== "string" || !value.trim()) return {};
  try { const parsed = JSON.parse(value); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}; } catch { return {}; }
}
function base64UrlToBytes(value: unknown) {
  const normalized = text(value).replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function safeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return diff === 0;
}
async function enrollmentBody(c: any) {
  try {
    const body = await c.req.raw.clone().json();
    return body && typeof body === "object" && !Array.isArray(body) ? body as AnyRow : {};
  } catch {
    return {};
  }
}
async function verifyRequiredEnrollmentCode(c: any, body: AnyRow): Promise<{ ok: true } | { ok: false; status: 400 | 401; code: string; message: string }> {
  const code = upper(body.enrollmentCode).replace(/[^A-Z0-9]/g, "");
  if (!/^[A-Z0-9]{8}$/.test(code)) {
    return { ok: false, status: 400, code: "SECURITY_ENROLLMENT_CODE_REQUIRED", message: "8 karakter KY Güvenlik yedek bağlantı kodu zorunludur." };
  }
  const enrollmentId = text(body.enrollmentId);
  if (!enrollmentId) return { ok: true };
  const enrollment = await storeGet(c, ENROLL_SCOPE, enrollmentId);
  if (!enrollment || upper(enrollment.status) !== "PENDING" || text(enrollment.consumedAt)) {
    return { ok: false, status: 401, code: "SECURITY_ENROLLMENT_INVALID", message: "KY Güvenlik bağlantı isteği geçersiz veya daha önce kullanılmış." };
  }
  const expected = text(enrollment.codeHash);
  const actual = await sha256(code);
  if (!expected || !safeEqual(expected, actual)) {
    return { ok: false, status: 401, code: "SECURITY_ENROLLMENT_CODE_INVALID", message: "Yedek bağlantı kodu doğrulanamadı." };
  }
  return { ok: true };
}
async function verifyControlProof(actor: AnyRow, operation: string, targetId: string, timestampValue: unknown, signatureValue: unknown) {
  const jwk = objectOf(actor?.device?.decisionPublicKeyJwk);
  const timestamp = Number(timestampValue);
  const signature = text(signatureValue);
  if (upper(jwk.kty) !== "EC" || upper(jwk.crv) !== "P-256" || !text(jwk.x) || !text(jwk.y) || !Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 120_000 || !signature) return false;
  try {
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const message = new TextEncoder().encode(`KYERP-MOBILE-CONTROL-V1|${text(actor.device.id)}|${upper(operation)}|${text(targetId)}|${timestamp}`);
    return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, base64UrlToBytes(signature), message);
  } catch { return false; }
}
async function listCompanies(c: any, actor: AnyRow) {
  if (hasOwnerControl(actor) && await tableExists(c, "main_companies")) {
    const result = await c.env.DB.prepare("SELECT slug,name FROM main_companies WHERE is_active<>0 ORDER BY name COLLATE NOCASE ASC").all();
    return (result.results || []).map((row: AnyRow) => ({ slug: text(row.slug), name: text(row.name || row.slug) })).filter((row: AnyRow) => row.slug);
  }
  const slug = text(actor.companySlug);
  if (!slug) return [];
  let name = slug;
  if (await tableExists(c, "main_companies")) {
    const row = await c.env.DB.prepare("SELECT name FROM main_companies WHERE slug=? LIMIT 1").bind(slug).first();
    name = text(row?.name || slug);
  }
  return [{ slug, name }];
}
function scopeType(actor: AnyRow) {
  if (hasOwnerControl(actor)) return "SYSTEM";
  if (isCompanyAdmin(actor.role) && actor.companyApprover === true) return "COMPANY";
  return "USER";
}
function normalizeCompanyFilter(actor: AnyRow, requested: unknown, companies: AnyRow[]) {
  const value = text(requested);
  if (hasOwnerControl(actor)) return value && companies.some((row) => row.slug === value) ? value : "";
  return text(actor.companySlug);
}
async function sessionRows(c: any, actor: AnyRow, companySlug: string, limit: number) {
  const select = `SELECT s.*,u.username,u.full_name,u.role,u.platform_role,us.role_override,CASE WHEN s.revoked_at IS NULL AND julianday(s.expires_at)>julianday('now') THEN 1 ELSE 0 END AS active_sql FROM auth_sessions s JOIN auth_users u ON u.id=s.user_id LEFT JOIN auth_user_security us ON us.user_id=u.id`;
  if (hasOwnerControl(actor)) {
    return companySlug
      ? c.env.DB.prepare(`${select} WHERE s.main_company_slug=? ORDER BY s.created_at DESC LIMIT ?`).bind(companySlug, limit).all()
      : c.env.DB.prepare(`${select} ORDER BY s.created_at DESC LIMIT ?`).bind(limit).all();
  }
  if (isCompanyAdmin(actor.role) && actor.companyApprover === true && hasCap(actor, "SESSION_VIEW")) {
    return c.env.DB.prepare(`${select} WHERE s.main_company_slug=? AND (UPPER(COALESCE(NULLIF(TRIM(us.role_override),''),NULLIF(TRIM(u.platform_role),''),NULLIF(TRIM(u.role),''),'VIEWER')) NOT IN ('SUPER_ADMIN','ADMIN','COMPANY_ADMIN') OR (UPPER(COALESCE(NULLIF(TRIM(us.role_override),''),NULLIF(TRIM(u.platform_role),''),NULLIF(TRIM(u.role),''),'VIEWER'))='COMPANY_ADMIN' AND s.user_id=?)) ORDER BY s.created_at DESC LIMIT ?`).bind(text(actor.companySlug), text(actor.userId), limit).all();
  }
  return c.env.DB.prepare(`${select} WHERE s.user_id=? ORDER BY s.created_at DESC LIMIT ?`).bind(text(actor.userId), limit).all();
}

async function buildSessions(c: any, actor: AnyRow, companySlug: string, limit: number) {
  const result = await sessionRows(c, actor, companySlug, limit);
  const trusts = new Map<string, AnyRow>((await storeList(c, TRUST_SCOPE)).map((row: AnyRow) => [text(row.sessionId || row.fileName), row] as [string, AnyRow]));
  const trustedDevices = new Map<string, AnyRow>((await storeList(c, TRUSTED_DEVICE_SCOPE)).map((row: AnyRow) => [trustedDeviceKey(row.userId, row.deviceId), row] as [string, AnyRow]));
  return (result.results || []).map((row: AnyRow) => {
    const role = effectiveRole(row); const trust = trusts.get(text(row.id)); const deviceId = browserDeviceId(row.device_label); const persistent = deviceId ? trustedDevices.get(trustedDeviceKey(row.user_id, deviceId)) : undefined;
    const explicit = upper(trust?.status || ""); const persistentTrusted = activeTrustedDevice(persistent) && !["REJECTED","SUSPICIOUS"].includes(explicit); const trustStatus = persistentTrusted ? "TRUSTED" : (explicit || (Number(row.active_sql || 0) === 1 ? "PENDING" : "EXPIRED"));
    const active = Number(row.active_sql || 0) === 1; const own = text(row.user_id) === text(actor.userId);
    return { id:text(row.id),userId:text(row.user_id),username:text(row.username),fullName:text(row.full_name||row.username),role,mainCompanySlug:text(row.main_company_slug),deviceId,deviceLabel:text(row.device_label||"Tarayıcı"),userAgent:text(row.user_agent),ipAddress:text(row.ip_address),createdAt:row.created_at,approvedAt:row.approved_at,lastSeenAt:row.last_seen_at,expiresAt:row.expires_at,revokedAt:row.revoked_at||null,active,trustStatus,own,canClose:active&&canCloseSession(actor,row,role)};
  });
}
function canCloseSession(actor: AnyRow, row: AnyRow, targetRole = effectiveRole(row)) {
  if (hasOwnerControl(actor)) return true;
  if (!isCompanyAdmin(actor.role) || actor.companyApprover !== true || !hasCap(actor, "SESSION_CLOSE")) return false;
  if (text(row.main_company_slug) !== text(actor.companySlug)) return false;
  const own = text(row.user_id) === text(actor.userId);
  if (own) return true;
  return !["SUPER_ADMIN", "ADMIN", "COMPANY_ADMIN"].includes(upper(targetRole));
}
async function buildTrustedDevices(c: any, actor: AnyRow, companySlug: string) {
  const rows = (await storeList(c, TRUSTED_DEVICE_SCOPE)).filter((row: AnyRow) => activeTrustedDevice(row));
  const result: AnyRow[] = [];
  for (const row of rows) {
    if (hasOwnerControl(actor)) {
      if (companySlug && text(row.mainCompanySlug) !== companySlug) continue;
    } else if (isCompanyAdmin(actor.role) && actor.companyApprover === true && hasCap(actor, "SESSION_VIEW")) {
      if (text(row.mainCompanySlug) !== text(actor.companySlug)) continue;
    } else continue;
    const user = await c.env.DB.prepare("SELECT u.username,u.full_name,u.role,u.platform_role,s.role_override FROM auth_users u LEFT JOIN auth_user_security s ON s.user_id=u.id WHERE u.id=? LIMIT 1").bind(text(row.userId)).first();
    if (!user) continue; const role = effectiveRole(user); if (!isSuper(actor.role) && ["SUPER_ADMIN","ADMIN","COMPANY_ADMIN"].includes(role) && text(row.userId)!==text(actor.userId)) continue;
    result.push({deviceId:text(row.deviceId),userId:text(row.userId),username:text(user.username),fullName:text(user.full_name||user.username),role,mainCompanySlug:text(row.mainCompanySlug),deviceLabel:text(row.deviceLabel||"Güvenilir bilgisayar"),userAgent:text(row.userAgent),ipAddress:text(row.ipAddress),firstTrustedAt:row.firstTrustedAt||row.createdAt||null,lastTrustedAt:row.lastTrustedAt||row.updatedAt||null,own:text(row.userId)===text(actor.userId)});
  }
  return result.sort((a,b)=>String(b.lastTrustedAt||"").localeCompare(String(a.lastTrustedAt||"")));
}
async function buildAudit(c: any, actor: AnyRow, companySlug: string, limit: number) {
  const select = `SELECT a.*,au.full_name AS actor_name,tu.full_name AS target_name FROM auth_security_audit a LEFT JOIN auth_users au ON au.id=a.actor_user_id LEFT JOIN auth_users tu ON tu.id=a.target_user_id`;
  let result;
  if (hasOwnerControl(actor)) result = companySlug
    ? await c.env.DB.prepare(`${select} WHERE a.main_company_slug=? ORDER BY a.created_at DESC LIMIT ?`).bind(companySlug,limit).all()
    : await c.env.DB.prepare(`${select} ORDER BY a.created_at DESC LIMIT ?`).bind(limit).all();
  else if (hasCap(actor,"AUDIT_VIEW")) result = await c.env.DB.prepare(`${select} WHERE a.main_company_slug=? ORDER BY a.created_at DESC LIMIT ?`).bind(text(actor.companySlug),limit).all();
  else result = await c.env.DB.prepare(`${select} WHERE a.actor_user_id=? OR a.target_user_id=? ORDER BY a.created_at DESC LIMIT ?`).bind(text(actor.userId),text(actor.userId),limit).all();
  return (result.results||[]).map((row:AnyRow)=>{const detail=objectOf(row.detail);return{id:text(row.id),createdAt:row.created_at,action:text(row.action),actorUserId:text(row.actor_user_id),actorName:text(row.actor_name),targetUserId:text(row.target_user_id),targetName:text(row.target_name),mainCompanySlug:text(row.main_company_slug),sessionId:text(row.session_id),ipAddress:text(row.ip_address),deviceId:text(detail.deviceId),deviceLabel:text(detail.deviceLabel),result:text(detail.result),detail};});
}

async function buildActivity(c:any, actor:AnyRow, companySlug:string, limit:number) {
  const companyControl = isCompanyAdmin(actor.role) && actor.companyApprover === true && (hasCap(actor, "LOGIN_APPROVE") || hasCap(actor, "SESSION_VIEW"));
  if (!hasOwnerControl(actor) && !companyControl) return { items: [], companies: [] };
  if (!hasOwnerControl(actor)) companySlug = text(actor.companySlug);
  const approvalSql = `SELECT a.id,a.user_id,a.main_company_slug,a.device_label,a.user_agent,a.ip_address,a.status,a.requested_at,a.decided_at,a.expires_at,
                              u.username,u.full_name,d.full_name AS decided_by_name
                         FROM auth_login_approvals a
                         JOIN auth_users u ON u.id=a.user_id
                         LEFT JOIN auth_users d ON d.id=a.decided_by
                         LEFT JOIN auth_user_security us ON us.user_id=u.id`;
  const sessionSql = `SELECT s.id,s.user_id,s.main_company_slug,s.device_label,s.user_agent,s.ip_address,s.created_at,s.last_seen_at,s.revoked_at,s.expires_at,
                             u.username,u.full_name,u.role,u.platform_role,us.role_override
                        FROM auth_sessions s
                        JOIN auth_users u ON u.id=s.user_id
                        LEFT JOIN auth_user_security us ON us.user_id=u.id`;
  const owner = hasOwnerControl(actor);
  const approvals = owner ? (companySlug
    ? await c.env.DB.prepare(`${approvalSql} WHERE a.main_company_slug=? ORDER BY a.requested_at DESC LIMIT ?`).bind(companySlug,limit).all()
    : await c.env.DB.prepare(`${approvalSql} ORDER BY a.requested_at DESC LIMIT ?`).bind(limit).all())
    : hasCap(actor,"LOGIN_APPROVE") ? await c.env.DB.prepare(`${approvalSql} WHERE a.main_company_slug=? AND UPPER(COALESCE(NULLIF(TRIM(us.role_override),''),NULLIF(TRIM(u.platform_role),''),NULLIF(TRIM(u.role),''),'VIEWER')) NOT IN ('SUPER_ADMIN','ADMIN','COMPANY_ADMIN') ORDER BY a.requested_at DESC LIMIT ?`).bind(text(actor.companySlug),limit).all() : {results:[]};
  const sessions = owner ? (companySlug
    ? await c.env.DB.prepare(`${sessionSql} WHERE s.main_company_slug=? ORDER BY s.created_at DESC LIMIT ?`).bind(companySlug,limit).all()
    : await c.env.DB.prepare(`${sessionSql} ORDER BY s.created_at DESC LIMIT ?`).bind(limit).all())
    : hasCap(actor,"SESSION_VIEW") ? await c.env.DB.prepare(`${sessionSql} WHERE s.main_company_slug=? AND (UPPER(COALESCE(NULLIF(TRIM(us.role_override),''),NULLIF(TRIM(u.platform_role),''),NULLIF(TRIM(u.role),''),'VIEWER')) NOT IN ('SUPER_ADMIN','ADMIN','COMPANY_ADMIN') OR (UPPER(COALESCE(NULLIF(TRIM(us.role_override),''),NULLIF(TRIM(u.platform_role),''),NULLIF(TRIM(u.role),''),'VIEWER'))='COMPANY_ADMIN' AND s.user_id=?)) ORDER BY s.created_at DESC LIMIT ?`).bind(text(actor.companySlug),text(actor.userId),limit).all() : {results:[]};

  const items:AnyRow[]=[];
  for(const row of approvals.results||[]) {
    items.push({
      id:`approval:${text(row.id)}`,type:"LOGIN_REQUEST",status:upper(row.status||"PENDING"),
      userId:text(row.user_id),username:text(row.username),fullName:text(row.full_name||row.username),
      mainCompanySlug:text(row.main_company_slug),deviceLabel:text(row.device_label||"Tarayıcı"),ipAddress:text(row.ip_address),
      createdAt:row.requested_at,decidedAt:row.decided_at||null,decidedByName:text(row.decided_by_name),expiresAt:row.expires_at,
    });
  }
  for(const row of sessions.results||[]) {
    items.push({
      id:`session-open:${text(row.id)}`,type:"SESSION_OPENED",status:"OPENED",
      sessionId:text(row.id),userId:text(row.user_id),username:text(row.username),fullName:text(row.full_name||row.username),
      role:effectiveRole(row),mainCompanySlug:text(row.main_company_slug),deviceLabel:text(row.device_label||"Tarayıcı"),ipAddress:text(row.ip_address),
      createdAt:row.created_at,lastSeenAt:row.last_seen_at,expiresAt:row.expires_at,
    });
    if(row.revoked_at) items.push({
      id:`session-close:${text(row.id)}`,type:"SESSION_CLOSED",status:"CLOSED",
      sessionId:text(row.id),userId:text(row.user_id),username:text(row.username),fullName:text(row.full_name||row.username),
      role:effectiveRole(row),mainCompanySlug:text(row.main_company_slug),deviceLabel:text(row.device_label||"Tarayıcı"),ipAddress:text(row.ip_address),
      createdAt:row.revoked_at,
    });
  }
  items.sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||"")));
  const limited=items.slice(0,Math.min(500,Math.max(limit,150)));
  const stats=new Map<string,AnyRow>();
  const ensure=(slug:string)=>{if(!stats.has(slug))stats.set(slug,{mainCompanySlug:slug,loginRequests:0,approved:0,denied:0,activeSessions:0,closedSessions:0,lastActivityAt:""});return stats.get(slug)!;};
  for(const row of approvals.results||[]) {
    const stat=ensure(text(row.main_company_slug)||"Sistem"); stat.loginRequests+=1;
    if(upper(row.status)==="APPROVED")stat.approved+=1;
    if(["DENIED","REJECTED"].includes(upper(row.status)))stat.denied+=1;
    if(String(row.requested_at||"")>String(stat.lastActivityAt||""))stat.lastActivityAt=row.requested_at;
  }
  const now=Date.now();
  for(const row of sessions.results||[]) {
    const stat=ensure(text(row.main_company_slug)||"Sistem");
    const active=!row.revoked_at&&Date.parse(text(row.expires_at))>now;
    if(active)stat.activeSessions+=1;
    if(row.revoked_at)stat.closedSessions+=1;
    const last=row.revoked_at||row.last_seen_at||row.created_at;
    if(String(last||"")>String(stat.lastActivityAt||""))stat.lastActivityAt=last;
  }
  return {items:limited,companies:Array.from(stats.values()).sort((a,b)=>String(b.lastActivityAt||"").localeCompare(String(a.lastActivityAt||"")))};
}

async function buildTodaySummary(c:any, companySlug:string, actor:AnyRow) {
  const start=new Date(); start.setUTCHours(0,0,0,0);
  const end=new Date(start.getTime()+24*60*60*1000);
  const from=start.toISOString(), to=end.toISOString();
  async function count(sql:string, binds:unknown[]) {
    const row=await c.env.DB.prepare(sql).bind(...binds).first();
    return Number(row?.total||0);
  }
  if (!hasOwnerControl(actor)) {
    const slug=text(actor.companySlug), own=text(actor.userId);
    if (!slug || !own) return {loginRequestsToday:0,successfulLoginsToday:0,closedSessionsToday:0};
    const sessionFrom=" FROM auth_sessions s JOIN auth_users u ON u.id=s.user_id LEFT JOIN auth_user_security us ON us.user_id=u.id ";
    const sessionScope=" AND s.main_company_slug=? AND (UPPER(COALESCE(NULLIF(TRIM(us.role_override),''),NULLIF(TRIM(u.platform_role),''),NULLIF(TRIM(u.role),''),'VIEWER')) NOT IN ('SUPER_ADMIN','ADMIN','COMPANY_ADMIN') OR (UPPER(COALESCE(NULLIF(TRIM(us.role_override),''),NULLIF(TRIM(u.platform_role),''),NULLIF(TRIM(u.role),''),'VIEWER'))='COMPANY_ADMIN' AND s.user_id=?))";
    const loginRequestsToday=hasCap(actor,"LOGIN_APPROVE") ? await count("SELECT COUNT(*) AS total FROM auth_login_approvals a JOIN auth_users u ON u.id=a.user_id LEFT JOIN auth_user_security us ON us.user_id=u.id WHERE a.requested_at>=? AND a.requested_at<? AND a.main_company_slug=? AND UPPER(COALESCE(NULLIF(TRIM(us.role_override),''),NULLIF(TRIM(u.platform_role),''),NULLIF(TRIM(u.role),''),'VIEWER')) NOT IN ('SUPER_ADMIN','ADMIN','COMPANY_ADMIN')",[from,to,slug]) : 0;
    const successfulLoginsToday=hasCap(actor,"SESSION_VIEW") ? await count("SELECT COUNT(*) AS total"+sessionFrom+"WHERE s.created_at>=? AND s.created_at<?"+sessionScope,[from,to,slug,own]) : 0;
    const closedSessionsToday=hasCap(actor,"SESSION_VIEW") ? await count("SELECT COUNT(*) AS total"+sessionFrom+"WHERE s.revoked_at IS NOT NULL AND s.revoked_at>=? AND s.revoked_at<?"+sessionScope,[from,to,slug,own]) : 0;
    return {loginRequestsToday,successfulLoginsToday,closedSessionsToday};
  }
  const companyClause=companySlug?" AND main_company_slug=?":"";
  const companyBind=companySlug?[companySlug]:[];
  const loginRequestsToday=await count(
    `SELECT COUNT(*) AS total FROM auth_login_approvals WHERE requested_at>=? AND requested_at<?${companyClause}`,
    [from,to,...companyBind],
  );
  const successfulLoginsToday=await count(
    `SELECT COUNT(*) AS total FROM auth_sessions WHERE created_at>=? AND created_at<?${companyClause}`,
    [from,to,...companyBind],
  );
  const closedSessionsToday=await count(
    `SELECT COUNT(*) AS total FROM auth_sessions WHERE revoked_at IS NOT NULL AND revoked_at>=? AND revoked_at<?${companyClause}`,
    [from,to,...companyBind],
  );
  return { loginRequestsToday, successfulLoginsToday, closedSessionsToday };
}

async function writeAudit(c:any, actor:AnyRow, action:string, targetUserId:string, companySlug:string, sessionId:string, detail:AnyRow={}) {
  try { await c.env.DB.prepare(`INSERT INTO auth_security_audit(id,actor_user_id,target_user_id,main_company_slug,action,session_id,ip_address,detail,created_at) VALUES (?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),text(actor.userId)||null,targetUserId||null,companySlug||null,action,sessionId||null,clientIp(c)||null,JSON.stringify(detail||{}),nowIso()).run(); } catch {}
}
export async function runSecurityWorkspaceReminderSweep(env:any) {
  const c:any={env};
  if(!(await tableExists(c,"json_store"))) return {checked:0,notified:0};
  const timestamp=nowIso();
  const result=await env.DB.prepare(`SELECT id,main_company_slug,file_name,data FROM json_store WHERE scope=? AND COALESCE(json_extract(data,'$.deletedAt'),'')='' AND COALESCE(json_extract(data,'$.done'),0)=0 AND COALESCE(json_extract(data,'$.remindAt'),'')<>'' AND json_extract(data,'$.remindAt')<=? AND COALESCE(json_extract(data,'$.notifiedAt'),'')='' ORDER BY json_extract(data,'$.remindAt') ASC LIMIT 50`).bind(NOTE_SCOPE,timestamp).all();
  let notified=0;
  for(const row of result.results||[]){
    const note=objectOf(row.data); const userId=text(note.userId); if(!userId)continue;
    const devices=await securityDevicesForUser(c,userId,"CONTROL"); if(!devices.length)continue;
    const sent=await sendSecurityWakeMany(c,devices); if(sent<1)continue;
    await storePut(c,NOTE_SCOPE,text(note.id||row.file_name),text(row.main_company_slug),{...note,notifiedAt:timestamp});
    notified+=1;
  }
  return {checked:Number(result.results?.length||0),notified};
}

export function registerSecurityMobileControlRoutes(app:any, resolveActor:ActorResolver, serverVersion:string) {
  app.use("/api/auth/push/security-enrollment/complete", async (c:any, next:any) => {
    const body = await enrollmentBody(c);
    const verified = await verifyRequiredEnrollmentCode(c, body);
    if (!verified.ok) return c.json(jsonError(verified.code, verified.message), verified.status);
    await next();
  });

  app.use("/api/auth/push/security-relink/by-subscription", async (c:any) => {
    return c.json(jsonError(
      "SECURITY_ENROLLMENT_CODE_REQUIRED",
      "Güvenilir cihaz yeniden bağlantısı için KY ERP'de üretilen 8 karakter yedek bağlantı kodu ve mevcut ADMIN/KY ERP şifresi zorunludur.",
    ), 409);
  });

  app.get("/api/auth/push/device/control-center", async (c:any) => {
    const actor=await resolveActor(c); if(!actor) return c.json(jsonError("PUSH_DEVICE_UNAUTHORIZED","KY Güvenlik cihazı doğrulanamadı."),401);
    const companyControl=isCompanyAdmin(actor.role)&&actor.companyApprover===true&&(hasCap(actor,"LOGIN_APPROVE")||hasCap(actor,"SESSION_VIEW")||hasCap(actor,"AUDIT_VIEW"));
    if(!hasOwnerControl(actor)&&!companyControl) return c.json(jsonError("SECURITY_SCOPE_FORBIDDEN","Bu hesapta firma güvenlik merkezi yetkisi bulunmuyor."),403);
    const companies=await listCompanies(c,actor); const requestedCompany=text(c.req.query("companySlug")); const companySlug=normalizeCompanyFilter(actor,requestedCompany,companies);
    if(requestedCompany && requestedCompany!==companySlug) return c.json(jsonError("SECURITY_COMPANY_FORBIDDEN","Seçilen firma bu cihazın yetki kapsamında değil."),403);
    const limit=Math.max(25,Math.min(300,Number(c.req.query("limit")||150)));
    const sessions=await buildSessions(c,actor,companySlug,limit); const devices=await buildTrustedDevices(c,actor,companySlug); const audit=await buildAudit(c,actor,companySlug,limit); const activity=await buildActivity(c,actor,companySlug,limit); const todaySummary=await buildTodaySummary(c,companySlug,actor);
    const review=hasCap(actor,"AUDIT_VIEW") ? await buildSecurityReview(c.env.DB,{type:hasOwnerControl(actor)?"SYSTEM":"COMPANY",companySlug}).catch(()=>null) : null;
    const activeSessions=sessions.filter((row:AnyRow)=>row.active); const activeComputers=new Set(activeSessions.map((row:AnyRow)=>row.deviceId||`${row.deviceLabel}|${row.ipAddress}`).filter(Boolean));
    return c.json({ok:true,data:{serverVersion,scopeType:scopeType(actor),ownerControlAuthorized:hasOwnerControl(actor),companyApprover:companyControl,role:upper(actor.role),companySlug,companies,capabilities:actor.securityCapabilities||[],review,summary:{activeSessions:activeSessions.length,connectedComputers:activeComputers.size,trustedDevices:devices.length,recentEvents:audit.length,...todaySummary},sessions,devices,audit,activity:activity.items,companyStats:activity.companies,checkedAt:nowIso()}});
  });

  app.post("/api/auth/push/device/control-center/review/ai", async (c:any) => {
    const actor=await resolveActor(c); if(!actor) return c.json(jsonError("PUSH_DEVICE_UNAUTHORIZED","KY Güvenlik cihazı doğrulanamadı."),401);
    const owner=hasOwnerControl(actor);
    const manager=isCompanyAdmin(actor.role)&&actor.companyApprover===true&&hasCap(actor,"AUDIT_VIEW");
    if(!owner&&!manager)return c.json(jsonError("SECURITY_REVIEW_FORBIDDEN","AI değerlendirme yetkiniz yok."),403);
    const body=await c.req.json().catch(()=>({}));
    const slug=text(body.companySlug);
    const companies=await listCompanies(c,actor);
    if(!slug||!companies.some((row:AnyRow)=>row.slug===slug)||(!owner&&slug!==text(actor.companySlug)))return c.json(jsonError("SECURITY_COMPANY_FORBIDDEN","Yetkili firma seçin."),403);
    return runSecurityAiReview(c,{type:owner?"SYSTEM":"COMPANY",companySlug:slug},slug,text(actor.userId));
  });

  app.post("/api/auth/push/device/control-center/session/close", async (c:any) => {
    const actor=await resolveActor(c); if(!actor) return c.json(jsonError("PUSH_DEVICE_UNAUTHORIZED","KY Güvenlik cihazı doğrulanamadı."),401);
    const companyControl=isCompanyAdmin(actor.role)&&actor.companyApprover===true&&hasCap(actor,"SESSION_CLOSE");
    if(!hasOwnerControl(actor)&&!companyControl) return c.json(jsonError("SESSION_CLOSE_FORBIDDEN","Bu hesapta oturum kapatma yetkisi bulunmuyor."),403);
    const body=await c.req.json().catch(()=>({})); const sessionId=text(body.sessionId); if(!sessionId) return c.json(jsonError("SESSION_ID_REQUIRED","Oturum seçilmelidir."),400);
    const row=await c.env.DB.prepare(`SELECT s.*,u.role,u.platform_role,us.role_override FROM auth_sessions s JOIN auth_users u ON u.id=s.user_id LEFT JOIN auth_user_security us ON us.user_id=u.id WHERE s.id=? LIMIT 1`).bind(sessionId).first();
    if(!row) return c.json(jsonError("SESSION_NOT_FOUND","Oturum bulunamadı."),404); const targetRole=effectiveRole(row);
    if(!canCloseSession(actor,row,targetRole)) return c.json(jsonError("FORBIDDEN","Bu oturumu kapatma yetkiniz yok."),403);
    if(!(await verifyControlProof(actor,"SESSION_CLOSE",sessionId,body.timestamp,body.signature))) return c.json(jsonError("SECURITY_DEVICE_SIGNATURE_INVALID","Telefon güvenlik imzası doğrulanamadı."),401);
    if(text(row.revoked_at)||Date.parse(text(row.expires_at))<=Date.now()) return c.json({ok:true,data:{sessionId,closed:true,alreadyClosed:true}});
    const timestamp=nowIso(); await c.env.DB.prepare("UPDATE auth_sessions SET revoked_at=?,revoked_by=? WHERE id=? AND revoked_at IS NULL").bind(timestamp,text(actor.userId),sessionId).run();
    await writeAudit(c,actor,"SESSION_CLOSED_FROM_KY_SECURITY_MOBILE",text(row.user_id),text(row.main_company_slug),sessionId,{deviceId:text(actor.device?.id),deviceLabel:text(actor.device?.deviceLabel),targetRole,scopeType:scopeType(actor)});
    return c.json({ok:true,data:{sessionId,closed:true,revokedAt:timestamp}});
  });

  app.get("/api/auth/push/device/workspace/notes", async (c:any) => {
    const actor=await resolveActor(c); if(!actor) return c.json(jsonError("PUSH_DEVICE_UNAUTHORIZED","KY Güvenlik cihazı doğrulanamadı."),401);
    const rows=(await storeList(c,NOTE_SCOPE)).filter((row:AnyRow)=>text(row.userId)===text(actor.userId)&&!text(row.deletedAt)).slice(0,NOTE_LIMIT);
    const now=Date.now();
    return c.json({ok:true,data:{items:rows.map((row:AnyRow)=>({...row,due:Boolean(row.remindAt)&&!row.done&&Date.parse(text(row.remindAt))<=now})),checkedAt:nowIso()}});
  });

  app.post("/api/auth/push/device/workspace/notes", async (c:any) => {
    const actor=await resolveActor(c); if(!actor) return c.json(jsonError("PUSH_DEVICE_UNAUTHORIZED","KY Güvenlik cihazı doğrulanamadı."),401);
    const body=await c.req.json().catch(()=>({})); const title=text(body.title).slice(0,120); const note=text(body.body).slice(0,4000);
    if(!title&&!note) return c.json(jsonError("NOTE_EMPTY","Not başlığı veya içeriği girilmelidir."),400);
    const remindAt=text(body.remindAt); if(remindAt&&Number.isNaN(Date.parse(remindAt))) return c.json(jsonError("NOTE_REMINDER_INVALID","Hatırlatma tarihi geçerli değil."),400);
    const id=crypto.randomUUID(); const saved=await storePut(c,NOTE_SCOPE,id,text(actor.companySlug),{id,userId:text(actor.userId),title,body:note,remindAt:remindAt?new Date(remindAt).toISOString():"",done:false,notifiedAt:"",deletedAt:""});
    return c.json({ok:true,data:saved},201);
  });

  app.patch("/api/auth/push/device/workspace/notes/:id", async (c:any) => {
    const actor=await resolveActor(c); if(!actor) return c.json(jsonError("PUSH_DEVICE_UNAUTHORIZED","KY Güvenlik cihazı doğrulanamadı."),401);
    const id=text(c.req.param("id")); const current=await storeGet(c,NOTE_SCOPE,id);
    if(!current||text(current.userId)!==text(actor.userId)||text(current.deletedAt)) return c.json(jsonError("NOTE_NOT_FOUND","Not bulunamadı."),404);
    const body=await c.req.json().catch(()=>({})); const remindAt=body.remindAt===undefined?text(current.remindAt):text(body.remindAt);
    if(remindAt&&Number.isNaN(Date.parse(remindAt))) return c.json(jsonError("NOTE_REMINDER_INVALID","Hatırlatma tarihi geçerli değil."),400);
    const next:AnyRow={...current,title:body.title===undefined?text(current.title):text(body.title).slice(0,120),body:body.body===undefined?text(current.body):text(body.body).slice(0,4000),remindAt:remindAt?new Date(remindAt).toISOString():"",done:body.done===undefined?Boolean(current.done):Boolean(body.done)};
    if(next.remindAt!==text(current.remindAt)||next.done!==Boolean(current.done)) next.notifiedAt="";
    const saved=await storePut(c,NOTE_SCOPE,id,text(actor.companySlug),next); return c.json({ok:true,data:saved});
  });

  app.delete("/api/auth/push/device/workspace/notes/:id", async (c:any) => {
    const actor=await resolveActor(c); if(!actor) return c.json(jsonError("PUSH_DEVICE_UNAUTHORIZED","KY Güvenlik cihazı doğrulanamadı."),401);
    const id=text(c.req.param("id")); const current=await storeGet(c,NOTE_SCOPE,id);
    if(!current||text(current.userId)!==text(actor.userId)||text(current.deletedAt)) return c.json(jsonError("NOTE_NOT_FOUND","Not bulunamadı."),404);
    const saved=await storePut(c,NOTE_SCOPE,id,text(actor.companySlug),{...current,deletedAt:nowIso()}); return c.json({ok:true,data:{id:saved.id,deleted:true}});
  });

  app.get("/api/auth/push/device/workspace/chat/users", async (c:any) => {
    const actor=await resolveActor(c); if(!actor) return c.json(jsonError("PUSH_DEVICE_UNAUTHORIZED","KY Güvenlik cihazı doğrulanamadı."),401);
    const chatCompany=text(actor.companySlug); const chatGlobal=hasOwnerControl(actor);
    if(!chatGlobal&&!chatCompany)return c.json(jsonError("CHAT_COMPANY_REQUIRED","Mesajlaşma için firma kapsamı gerekli."),403);
    const result=await c.env.DB.prepare(`SELECT u.id,u.username,u.full_name,u.role,u.platform_role,s.role_override,s.main_company_slug FROM auth_users u LEFT JOIN auth_user_security s ON s.user_id=u.id WHERE u.is_active=1 AND u.id<>?${chatGlobal?"":" AND s.main_company_slug=?"} ORDER BY u.full_name COLLATE NOCASE,u.username COLLATE NOCASE LIMIT 500`).bind(text(actor.userId),...(chatGlobal?[]:[chatCompany])).all();
    const recent=await c.env.DB.prepare(`SELECT data,created_at FROM json_store WHERE scope=? AND (json_extract(data,'$.senderUserId')=? OR json_extract(data,'$.recipientUserId')=?) ORDER BY created_at DESC LIMIT 500`).bind(CHAT_SCOPE,text(actor.userId),text(actor.userId)).all();
    const meta=new Map<string,AnyRow>();
    for(const row of recent.results||[]){
      const msg=objectOf(row.data); const sender=text(msg.senderUserId),recipient=text(msg.recipientUserId); const peer=sender===text(actor.userId)?recipient:sender; if(!peer)continue;
      const current=meta.get(peer)||{unread:0,lastMessage:"",lastMessageAt:""};
      if(!current.lastMessage){current.lastMessage=text(msg.message).slice(0,120);current.lastMessageAt=text(msg.createdAt||row.created_at);}
      if(recipient===text(actor.userId)&&!text(msg.readAt))current.unread+=1;
      meta.set(peer,current);
    }
    const items=(result.results||[]).map((row:AnyRow)=>{const extra=meta.get(text(row.id))||{};return{id:text(row.id),username:text(row.username),fullName:text(row.full_name||row.username),role:effectiveRole(row),mainCompanySlug:text(row.main_company_slug),unread:Number(extra.unread||0),lastMessage:text(extra.lastMessage),lastMessageAt:text(extra.lastMessageAt)};}).sort((a:AnyRow,b:AnyRow)=>String(b.lastMessageAt||"").localeCompare(String(a.lastMessageAt||""))||String(a.fullName||"").localeCompare(String(b.fullName||""),"tr"));
    return c.json({ok:true,data:{items}});
  });

  app.get("/api/auth/push/device/workspace/chat/messages", async (c:any) => {
    const actor=await resolveActor(c); if(!actor) return c.json(jsonError("PUSH_DEVICE_UNAUTHORIZED","KY Güvenlik cihazı doğrulanamadı."),401);
    const peerId=text(c.req.query("with")); if(!peerId) return c.json(jsonError("CHAT_PEER_REQUIRED","Sohbet kullanıcısı seçilmelidir."),400);
    const peer=await c.env.DB.prepare("SELECT u.id,s.main_company_slug FROM auth_users u LEFT JOIN auth_user_security s ON s.user_id=u.id WHERE u.id=? AND u.is_active=1 LIMIT 1").bind(peerId).first(); if(!peer||(!hasOwnerControl(actor)&&(!text(actor.companySlug)||text(peer.main_company_slug)!==text(actor.companySlug)))) return c.json(jsonError("CHAT_PEER_NOT_FOUND","Kullanıcı bulunamadı."),404);
    const limit=Math.max(20,Math.min(CHAT_MESSAGE_LIMIT,Number(c.req.query("limit")||80)));
    const result=await c.env.DB.prepare(`SELECT id,data,created_at,updated_at FROM json_store WHERE scope=? AND ((json_extract(data,'$.senderUserId')=? AND json_extract(data,'$.recipientUserId')=?) OR (json_extract(data,'$.senderUserId')=? AND json_extract(data,'$.recipientUserId')=?)) ORDER BY created_at DESC LIMIT ?`).bind(CHAT_SCOPE,text(actor.userId),peerId,peerId,text(actor.userId),limit).all();
    const timestamp=nowIso();
    await c.env.DB.prepare(`UPDATE json_store SET data=json_set(data,'$.readAt',?),updated_at=? WHERE scope=? AND json_extract(data,'$.recipientUserId')=? AND json_extract(data,'$.senderUserId')=? AND COALESCE(json_extract(data,'$.readAt'),'')=''`).bind(timestamp,timestamp,CHAT_SCOPE,text(actor.userId),peerId).run();
    const items=(result.results||[]).map((row:AnyRow)=>objectOf(row.data)).reverse();
    return c.json({ok:true,data:{items,peerId,checkedAt:timestamp}});
  });

  app.post("/api/auth/push/device/workspace/chat/messages", async (c:any) => {
    const actor=await resolveActor(c); if(!actor) return c.json(jsonError("PUSH_DEVICE_UNAUTHORIZED","KY Güvenlik cihazı doğrulanamadı."),401);
    const body=await c.req.json().catch(()=>({})); const recipientUserId=text(body.toUserId); const message=text(body.message).slice(0,2000);
    if(!recipientUserId||!message) return c.json(jsonError("CHAT_MESSAGE_REQUIRED","Alıcı ve mesaj zorunludur."),400);
    if(recipientUserId===text(actor.userId)) return c.json(jsonError("CHAT_SELF_NOT_ALLOWED","Kendinize mesaj gönderemezsiniz."),400);
    const recipient=await c.env.DB.prepare(`SELECT u.id,u.username,u.full_name,s.main_company_slug FROM auth_users u LEFT JOIN auth_user_security s ON s.user_id=u.id WHERE u.id=? AND u.is_active=1 LIMIT 1`).bind(recipientUserId).first();
    if(!recipient||(!hasOwnerControl(actor)&&(!text(actor.companySlug)||text(recipient.main_company_slug)!==text(actor.companySlug)))) return c.json(jsonError("CHAT_PEER_NOT_FOUND","Alıcı kullanıcı bulunamadı veya yetki kapsamı dışında."),404);
    const id=crypto.randomUUID(); const createdAt=nowIso();
    const saved=await storePut(c,CHAT_SCOPE,id,text(actor.companySlug),{id,senderUserId:text(actor.userId),senderName:text(actor.fullName||actor.username),senderUsername:text(actor.username),senderCompanySlug:text(actor.companySlug),recipientUserId,recipientName:text(recipient.full_name||recipient.username),recipientCompanySlug:text(recipient.main_company_slug),message,readAt:"",createdAt});
    const devices=await securityDevicesForUser(c,recipientUserId,"CONTROL"); if(devices.length){const wake=sendSecurityWakeMany(c,devices);if(c.executionCtx?.waitUntil)c.executionCtx.waitUntil(wake);else await wake;}
    return c.json({ok:true,data:saved},201);
  });
}
