// @ts-nocheck
import { hash } from "bcryptjs";
import { SHARED_DESEN_DEVICE_POLICY, sharedDesenSessionPathAllowed, verifiedSharedDesenPrincipal } from "./desen-shared-access.ts";
import {archiveRequestAuthMemo} from "./isnet-request-auth-memo.ts";

const DEFAULT_COMPANY_SLUG = "mecit-hakan";
const MODULE_KEYS = [
  "DASHBOARD", "MUHASEBE", "FIRMA_CARI", "BELGE_ISLEM", "KDV",
  "CEK_ODEME", "DESEN", "IMALAT", "BOYAHANE", "IK", "PDKS", "GUNLUK_OPERASYON", "MAIL", "STORAGE_ADMIN", "COMPLIANCE",
  "ASISTAN", "ADMIN", "RAPORLAR",
];

type AnyRow = Record<string, any>;

function text(value: unknown) {
  return value === undefined || value === null ? "" : String(value).trim();
}
function upper(value: unknown) {
  return text(value).toUpperCase().replace(/İ/g, "I");
}
function nowIso() {
  return new Date().toISOString();
}
function boolValue(value: unknown, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  return !["0", "FALSE", "NO", "OFF", "HAYIR"].includes(upper(value));
}
function jsonError(code: string, message: string, details?: unknown) {
  return { ok: false as const, error: { code, message, ...(details === undefined ? {} : { details }) } };
}
function clientIp(c: any) {
  return text(c.req.header("CF-Connecting-IP") || c.req.header("X-Forwarded-For")?.split(",")[0]);
}
async function bodyOf(c: any) {
  try {
    const body = await c.req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? body as AnyRow : {};
  } catch {
    return {};
  }
}

function bytesToBase64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function base64UrlToBytes(value: string) {
  const normalized = text(value).replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
function decodeJson(value: string) {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(value)));
}
function randomToken(bytes = 32) {
  const value = new Uint8Array(bytes);
  crypto.getRandomValues(value);
  return bytesToBase64Url(value);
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

function normalizeProvider(value: unknown) {
  const provider = upper(value);
  return ["GOOGLE", "MICROSOFT"].includes(provider) ? provider : "";
}

async function tableExists(c: any, table: string) {
  const row = await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=? LIMIT 1").bind(table).first();
  return Boolean(row?.name);
}
function effectiveRole(user: AnyRow, security: AnyRow = {}) {
  const override = upper(security.role_override || user.roleOverride);
  if (override) return override;
  const legacy = upper(user.role);
  return legacy === "ADMIN" ? "SUPER_ADMIN" : legacy || "VIEWER";
}
function isSuper(role: unknown) {
  return ["SUPER_ADMIN", "ADMIN"].includes(upper(role));
}
function isCompanyAdmin(role: unknown) {
  return upper(role) === "COMPANY_ADMIN";
}
function roleOverride(role: unknown) {
  const normalized = upper(role);
  return ["SUPER_ADMIN", "COMPANY_ADMIN"].includes(normalized) ? normalized : null;
}

async function securityFor(c: any, user: AnyRow) {
  let security = await c.env.DB.prepare("SELECT * FROM auth_user_security WHERE user_id=? LIMIT 1").bind(user.id).first<AnyRow>();
  if (!security) {
    const timestamp = nowIso();
    const approvalRole = effectiveRole(user);
    const approvalRequired = isSuper(approvalRole) || isCompanyAdmin(approvalRole) ? 0 : 1;
    await c.env.DB.prepare(
      `INSERT OR IGNORE INTO auth_user_security
       (user_id,email,main_company_slug,role_override,mfa_enabled,email_verified,approval_required,google_mfa_enabled,microsoft_mfa_enabled,created_at,updated_at)
       VALUES (?,NULL,?,NULL,0,0,?,0,0,?,?)`,
    ).bind(user.id, DEFAULT_COMPANY_SLUG, approvalRequired, timestamp, timestamp).run();
    security = await c.env.DB.prepare("SELECT * FROM auth_user_security WHERE user_id=? LIMIT 1").bind(user.id).first<AnyRow>();
  }
  return security || {};
}
async function permissionRows(c: any, userId: string, role: string) {
  if (isSuper(role)) {
    return MODULE_KEYS.map((moduleKey) => ({ moduleKey, canView: true, canCreate: true, canUpdate: true, canDelete: true, canApprove: true }));
  }
  const rows = (await tableExists(c, "auth_user_module_permissions"))
    ? (await c.env.DB.prepare(
        `SELECT module_key,can_view,can_create,can_update,can_delete,can_approve
           FROM auth_user_module_permissions WHERE user_id=? ORDER BY module_key`,
      ).bind(userId).all()).results || []
    : [];
  const mapped = rows.map((row: AnyRow) => ({
    moduleKey: upper(row.module_key),
    canView: Boolean(row.can_view),
    canCreate: Boolean(row.can_create),
    canUpdate: Boolean(row.can_update),
    canDelete: Boolean(row.can_delete),
    canApprove: Boolean(row.can_approve),
  }));
  if (["MUHASEBE", "ACCOUNTING"].includes(upper(role))) {
    const accounting = mapped.find((row: AnyRow) => row.moduleKey === "MUHASEBE");
    if (accounting) {
      accounting.canView = true;
      accounting.canCreate = true;
      accounting.canUpdate = true;
    } else {
      mapped.push({ moduleKey: "MUHASEBE", canView: true, canCreate: true, canUpdate: true, canDelete: false, canApprove: false });
    }
  }
  if (isCompanyAdmin(role)) {
    if (!mapped.some((row: AnyRow) => row.moduleKey === "ADMIN")) {
      mapped.push({ moduleKey: "ADMIN", canView: true, canCreate: true, canUpdate: true, canDelete: false, canApprove: true });
    }
    if (!mapped.some((row: AnyRow) => row.moduleKey === "STORAGE_ADMIN")) {
      mapped.push({ moduleKey: "STORAGE_ADMIN", canView: true, canCreate: true, canUpdate: true, canDelete: false, canApprove: true });
    }
    if (!mapped.some((row: AnyRow) => row.moduleKey === "COMPLIANCE")) {
      mapped.push({ moduleKey: "COMPLIANCE", canView: true, canCreate: true, canUpdate: true, canDelete: false, canApprove: true });
    }
  }
  return mapped;
}
async function userPayload(c: any, user: AnyRow, validatedSecurity?: AnyRow) {
  const security = validatedSecurity ?? await securityFor(c, user);
  const role = effectiveRole(user, security);
  const googleMfaEnabled = Boolean(security.google_mfa_enabled);
  const microsoftMfaEnabled = Boolean(security.microsoft_mfa_enabled);
  return {
    id: text(user.id),
    username: text(user.username),
    email: text(security.email),
    fullName: text(user.full_name || user.fullName || user.username || "Kullanıcı"),
    role,
    mainCompanySlug: text(security.main_company_slug) || DEFAULT_COMPANY_SLUG,
    mustChangePassword: Boolean(user.must_change_password),
    mfaEnabled: googleMfaEnabled && microsoftMfaEnabled,
    googleMfaEnabled,
    microsoftMfaEnabled,
    legacyMfaEnabled: Boolean(security.mfa_enabled && security.mfa_secret),
    emailVerified: Boolean(security.email_verified),
    approvalRequired: isSuper(role) || isCompanyAdmin(role) ? false : Boolean(security.approval_required),
    permissions: await permissionRows(c, text(user.id), role),
  };
}
async function findUserById(c: any, id: string) {
  if (!(await tableExists(c, "auth_users"))) return null;
  return c.env.DB.prepare(
    `SELECT id,username,password_hash,full_name,role,is_active,must_change_password,last_login_at
       FROM auth_users WHERE id=? LIMIT 1`,
  ).bind(id).first<AnyRow>();
}
async function audit(c: any, action: string, actorUserId = "", targetUserId = "", companySlug = "", sessionId = "", detail: AnyRow = {}) {
  try {
    await c.env.DB.prepare(
      `INSERT INTO auth_security_audit
       (id,actor_user_id,target_user_id,main_company_slug,action,session_id,ip_address,detail,created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    ).bind(crypto.randomUUID(), actorUserId || null, targetUserId || null, companySlug || null, action, sessionId || null, clientIp(c) || null, JSON.stringify(detail || {}), nowIso()).run();
  } catch (error) {
    console.error(JSON.stringify({
      level: "error",
      requestId: text(c.get?.("requestId")) || "unknown",
      phase: "AUTH_AUDIT_WRITE",
      path: c.req.path,
      action,
      targetUserId,
      message: error instanceof Error ? error.message : String(error),
    }));
  }
}

async function sessionSecret(c: any) {
  let row = await c.env.DB.prepare("SELECT secret_value FROM auth_system_secrets WHERE secret_key='SESSION_HMAC' LIMIT 1").first<AnyRow>();
  if (!row?.secret_value) {
    const candidate = randomToken(32);
    const timestamp = nowIso();
    await c.env.DB.prepare(
      `INSERT OR IGNORE INTO auth_system_secrets(secret_key,secret_value,created_at,updated_at)
       VALUES ('SESSION_HMAC',?,?,?)`,
    ).bind(candidate, timestamp, timestamp).run();
    row = await c.env.DB.prepare("SELECT secret_value FROM auth_system_secrets WHERE secret_key='SESSION_HMAC' LIMIT 1").first<AnyRow>();
  }
  return base64UrlToBytes(text(row?.secret_value));
}
async function signToken(c: any, signingInput: string) {
  const key = await crypto.subtle.importKey("raw", await sessionSecret(c), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return bytesToBase64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signingInput))));
}
async function parseSignedToken(c: any, token: string, allowExpired=false) {
  const parts = text(token).split(".");
  if (parts.length !== 3) return null;
  // A temporary signing-secret storage failure is a service error, not proof
  // that the user logged out. Only malformed, expired or invalid signatures are 401.
  let payload: AnyRow;
  try { payload = decodeJson(parts[1]); } catch { return null; }
  if (!payload?.sub || !payload?.sid || (!allowExpired && Number(payload?.exp || 0) <= Math.floor(Date.now() / 1000))) return null;
  const expected = await signToken(c, `${parts[0]}.${parts[1]}`);
  if (!safeEqual(expected, parts[2])) return null;
  return payload;
}
function bearerToken(c: any) {
  const match = text(c.req.header("Authorization")).match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}
// A retired or explicitly revoked session is never resurrected. This helper
// is used only by the signed DESEN device renewal endpoint, not by ERP auth.
export async function expiredDesenDeviceSession(c:any){
 const token=bearerToken(c),p=await parseSignedToken(c,token,true);
 if(!p||p.policy!==SHARED_DESEN_DEVICE_POLICY||p.role!=="PERSONNEL"||!Number.isFinite(Number(p.exp))||Number(p.exp)>Math.floor(Date.now()/1000))return null;
 const oldHash=await sha256(token);
 const session=await c.env.DB.prepare("SELECT * FROM auth_sessions WHERE id=? AND user_id=? AND token_hash=? AND revoked_at IS NULL AND expires_at<=? LIMIT 1").bind(p.sid,p.sub,oldHash,nowIso()).first();
 if(!session)return null;
 const user=await findUserById(c,text(p.sub));if(!user||!user.is_active)return null;
 const security=await securityFor(c,user),principal={...security,...user};
 if(!await verifiedSharedDesenPrincipal(c,principal))return null;
 return {principal,session,p,oldHash,header:token.split(".")[0]};
}
// Atomic CAS: password reset, logout, device revocation and concurrent rotation
// must not create a replacement session. Keep the existing session identity.
export async function renewExpiredDesenDeviceSession(c:any,previous:any,deviceId:string){
 const {principal:p,session,oldHash,header}=previous;
 const timestamp=nowIso(),now=Math.floor(Date.now()/1000),ttl=36000,expiresAt=new Date((now+ttl)*1000).toISOString();
 const payload={sid:session.id,sub:p.id,username:p.username,role:"PERSONNEL",company:p.main_company_slug,policy:SHARED_DESEN_DEVICE_POLICY,iat:now,exp:now+ttl};
 const encoded=bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload))),input=header+"."+encoded,token=input+"."+await signToken(c,input);
 const result=await c.env.DB.prepare(`UPDATE auth_sessions SET token_hash=?,expires_at=?,last_seen_at=? WHERE id=? AND user_id=? AND token_hash=? AND revoked_at IS NULL AND expires_at<=?
 AND EXISTS(SELECT 1 FROM ky_employee_portal_accounts a JOIN ky_employee_portal_devices d ON d.account_user_id=a.auth_user_id AND d.main_company_slug=a.main_company_slug JOIN auth_users u ON u.id=a.auth_user_id AND u.is_active=1 JOIN main_companies m ON m.slug=a.main_company_slug AND COALESCE(m.is_active,1)<>0 WHERE a.auth_user_id=? AND a.main_company_slug=? AND a.occupation='DESEN_VIEWER' AND a.username_local='desen' AND a.is_active=1 AND a.activated_at IS NOT NULL AND d.id=? AND d.status='APPROVED' AND d.revoked_at IS NULL AND ((d.kind='MOBILE' AND a.mobile_enabled=1) OR (d.kind='WORKPLACE' AND a.workplace_enabled=1)))`).bind(await sha256(token),expiresAt,timestamp,session.id,p.id,oldHash,timestamp,p.id,p.main_company_slug,deviceId).run();
 if(Number(result?.meta?.changes||0)!==1)return null;
 return {token,user:{id:p.id,username:p.username,role:"PERSONNEL",mainCompanySlug:p.main_company_slug,fullName:p.full_name||p.username},expiresAt};
}
const archiveAuthMemo=archiveRequestAuthMemo<any>();
export async function getAuthenticatedUser(c: any, explicitToken?: string) {
  return archiveAuthMemo(c.req?.raw,c.env.DB,()=>authenticateUserOnce(c,explicitToken),explicitToken!==undefined);
}
async function authenticateUserOnce(c: any, explicitToken?: string) {
  const token = explicitToken === undefined ? bearerToken(c) : text(explicitToken);
  if (!token) return null;
  const payload = await parseSignedToken(c, token);
  if (!payload) return null;
  const session = await c.env.DB.prepare(
    `SELECT * FROM auth_sessions
      WHERE id=? AND user_id=? AND token_hash=? AND revoked_at IS NULL AND expires_at>? LIMIT 1`,
  ).bind(payload.sid, payload.sub, await sha256(token), nowIso()).first<AnyRow>();
  if (!session) return null;
  const user = await findUserById(c, text(payload.sub));
  if (!user || !Boolean(user.is_active)) return null;
  const security = await securityFor(c, user);
  // The signed policy is issued only for KY DESEN enrollment/viewing. Reject it
  // centrally on every other route, including normal ERP and MFA/refresh routes.
  if(payload.policy===SHARED_DESEN_DEVICE_POLICY){
    if(!sharedDesenSessionPathAllowed(c.req.method,c.req.path)||payload.role!=="PERSONNEL"||
      !await verifiedSharedDesenPrincipal(c,{...security,...user}))return null;
  }
  const responseUser = await userPayload(c, user, security);
  const lastSeen = Date.parse(text(session.last_seen_at) || "0");
  if (!Number.isFinite(lastSeen) || Date.now() - lastSeen > 60_000) {
    c.executionCtx?.waitUntil?.(
      c.env.DB.prepare("UPDATE auth_sessions SET last_seen_at=? WHERE id=? AND revoked_at IS NULL").bind(nowIso(), session.id).run(),
    );
  }
  return { ...responseUser, security, session };
}

async function invalidateRecoveryCodes(c: any, userId: string) {
  await c.env.DB.prepare("UPDATE auth_recovery_codes SET used_at=? WHERE user_id=? AND used_at IS NULL").bind(nowIso(), userId).run();
}
function adminCanManage(current: AnyRow, target: AnyRow) {
  if (isSuper(current.role)) return true;
  if (!isCompanyAdmin(current.role)) return false;
  const sameCompany = text(current.mainCompanySlug) === text(target.mainCompanySlug || target.main_company_slug || DEFAULT_COMPANY_SLUG);
  const targetRole = upper(target.effectiveRole || target.role_override || target.role);
  return sameCompany && !["SUPER_ADMIN", "ADMIN", "COMPANY_ADMIN"].includes(targetRole);
}
async function adminCurrent(c: any) {
  const current = await getAuthenticatedUser(c);
  if (!current || (!isSuper(current.role) && !isCompanyAdmin(current.role))) return null;
  return current;
}
async function targetUserWithSecurity(c: any, id: string) {
  const user = await findUserById(c, id);
  if (!user) return null;
  const security = await securityFor(c, user);
  return { ...user, ...security, effectiveRole: effectiveRole(user, security), mainCompanySlug: text(security.main_company_slug) || DEFAULT_COMPANY_SLUG };
}
async function revokeUserSessions(c: any, userId: string, actorId: string) {
  const timestamp = nowIso();
  await c.env.DB.prepare(
    `UPDATE auth_sessions SET revoked_at=?,revoked_by=?
      WHERE user_id=? AND revoked_at IS NULL AND expires_at>?`,
  ).bind(timestamp, actorId || userId, userId, timestamp).run();
}
async function invalidateUserLoginArtifacts(c: any, userId: string, actorId: string) {
  const timestamp = nowIso();
  await c.env.DB.prepare(
    "UPDATE auth_login_challenges SET consumed_at=? WHERE user_id=? AND consumed_at IS NULL",
  ).bind(timestamp, userId).run();
  await c.env.DB.prepare(
    `UPDATE auth_login_approvals
        SET status='DENIED',decided_at=COALESCE(decided_at,?),decided_by=COALESCE(decided_by,?)
      WHERE user_id=? AND consumed_at IS NULL AND status IN ('PENDING','APPROVED')`,
  ).bind(timestamp, actorId || userId, userId).run();
  if (await tableExists(c, "json_store")) {
    const phoneRows = await c.env.DB.prepare(
      "SELECT id,data FROM json_store WHERE scope='AUTH_PHONE_LOGIN'",
    ).all<AnyRow>();
    for (const row of phoneRows.results || []) {
      let data: AnyRow = {};
      try { data = JSON.parse(text(row.data) || "{}"); } catch { data = {}; }
      if (text(data.userId) !== text(userId) || text(data.consumedAt) || !["PENDING","APPROVED"].includes(upper(data.status))) continue;
      const next = { ...data, status:"DENIED", decidedAt:text(data.decidedAt || timestamp), consumedAt:timestamp, updatedAt:timestamp };
      await c.env.DB.prepare(
        "UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope='AUTH_PHONE_LOGIN'",
      ).bind(JSON.stringify(next), timestamp, row.id).run();
    }
  }
  await revokeUserSessions(c, userId, actorId || userId);
}

// The account state, outstanding login artifacts and actor audit commit together.
// No account can be reported suspended if its audit transaction failed.
async function setAccountActive(c: any, current: AnyRow, target: AnyRow, active: boolean) {
  if (isSuper(target.effectiveRole) || text(target.id) === text(current.id)) {
    return c.json(jsonError("OWNER_SECURITY_ACTION_REQUIRED", "Sistem sahibi hesabı normal kullanıcı yönetiminden değiştirilemez."), 409);
  }
  const db = c.env.DB;
  const timestamp = nowIso();
  const auditId = crypto.randomUUID();
  const action = active ? "USER_ACTIVATED" : "USER_DEACTIVATED";
  const statements = [];
  // Invalidate even expired sessions and pending approvals before reactivation.
  if (!active || !Boolean(target.is_active)) {
    statements.push(
      db.prepare("UPDATE auth_sessions SET revoked_at=?,revoked_by=? WHERE user_id=? AND revoked_at IS NULL").bind(timestamp, current.id, target.id),
      db.prepare("UPDATE auth_login_challenges SET consumed_at=? WHERE user_id=? AND consumed_at IS NULL").bind(timestamp, target.id),
      db.prepare("UPDATE auth_login_approvals SET status='DENIED',decided_at=COALESCE(decided_at,?),decided_by=COALESCE(decided_by,?),consumed_at=COALESCE(consumed_at,?) WHERE user_id=? AND consumed_at IS NULL AND status IN ('PENDING','APPROVED')").bind(timestamp, current.id, timestamp, target.id),
    );
    if (await tableExists(c, "json_store")) {
      statements.push(db.prepare(`UPDATE json_store SET data=json_set(data,'$.status','DENIED','$.decidedAt',?,'$.consumedAt',?,'$.updatedAt',?),updated_at=?
        WHERE scope='AUTH_PHONE_LOGIN' AND CASE WHEN json_valid(data) THEN json_extract(data,'$.userId') END=?
        AND COALESCE(json_extract(data,'$.consumedAt'),'')='' AND UPPER(COALESCE(json_extract(data,'$.status'),'')) IN ('PENDING','APPROVED')`).bind(timestamp,timestamp,timestamp,timestamp,target.id));
    }
  }
  statements.push(
    db.prepare("UPDATE auth_users SET is_active=?,updated_at=? WHERE id=?").bind(active?1:0,timestamp,target.id),
    db.prepare("INSERT INTO auth_security_audit(id,actor_user_id,target_user_id,main_company_slug,action,session_id,ip_address,detail,created_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(auditId,current.id,target.id,target.mainCompanySlug,action,text(current.session?.id)||null,clientIp(c)||null,JSON.stringify({oldActive:Boolean(target.is_active),newActive:active,role:target.effectiveRole}),timestamp)
  );
  await db.batch(statements);
  const actual = await targetUserWithSecurity(c, target.id);
  if (!actual || Boolean(actual.is_active) !== active) return c.json(jsonError("ACCOUNT_STATE_UNVERIFIED","Hesap durumu doğrulanamadı."),409);
  return c.json({ok:true,data:{id:target.id,isActive:active,auditId}});
}

export function registerAuthManagementRoutes(app: any) {
  app.get("/api/auth/me", async (c: any) => {
    const current = await getAuthenticatedUser(c);
    if (!current) return c.json(jsonError("UNAUTHORIZED", "Oturum geçersiz, iptal edilmiş veya 8 saatlik süresi dolmuş."), 401);
    const { security, session, ...user } = current;
    return c.json({ ok: true, user, session: { id: session.id, expiresAt: session.expires_at, lastSeenAt: session.last_seen_at } });
  });

  app.post("/api/auth/logout", async (c: any) => {
    const current = await getAuthenticatedUser(c);
    if (current?.session?.id) {
      await c.env.DB.prepare("UPDATE auth_sessions SET revoked_at=?,revoked_by=? WHERE id=? AND revoked_at IS NULL").bind(nowIso(), current.id, current.session.id).run();
      await audit(c, "SESSION_LOGOUT", current.id, current.id, current.mainCompanySlug, current.session.id);
    }
    return c.json({ ok: true });
  });

  app.get("/api/admin/users", async (c: any) => {
    const current = await adminCurrent(c);
    if (!current) return c.json(jsonError("FORBIDDEN", "Yönetici yetkisi gereklidir."), 403);
    if (!(await tableExists(c, "auth_users"))) return c.json({ ok: true, data: [] });
    const result = await c.env.DB.prepare(
      `SELECT u.id,u.username,u.full_name,u.role,u.is_active,u.must_change_password,u.last_login_at,u.created_at,u.updated_at,
              s.email,s.main_company_slug,s.role_override,s.mfa_enabled,s.mfa_secret,
              s.google_mfa_enabled,s.microsoft_mfa_enabled,s.email_verified,s.approval_required
         FROM auth_users u LEFT JOIN auth_user_security s ON s.user_id=u.id
        ORDER BY u.full_name COLLATE NOCASE,u.username COLLATE NOCASE`,
    ).all<AnyRow>();
    const data = [];
    for (const row of result.results || []) {
      const effective = effectiveRole(row, row);
      const googleMfaEnabled = Boolean(row.google_mfa_enabled);
      const microsoftMfaEnabled = Boolean(row.microsoft_mfa_enabled);
      const item = {
        id: text(row.id), username: text(row.username), fullName: text(row.full_name), email: text(row.email),
        role: effective, mainCompanySlug: text(row.main_company_slug) || DEFAULT_COMPANY_SLUG,
        isActive: Boolean(row.is_active), mustChangePassword: Boolean(row.must_change_password),
        mfaEnabled: googleMfaEnabled && microsoftMfaEnabled,
        googleMfaEnabled, microsoftMfaEnabled,
        legacyMfaEnabled: Boolean(row.mfa_enabled && row.mfa_secret),
        emailVerified: Boolean(row.email_verified), approvalRequired: isSuper(effective) || isCompanyAdmin(effective) ? false : Boolean(row.approval_required),
        lastLoginAt: row.last_login_at, createdAt: row.created_at, updatedAt: row.updated_at,
      };
      if (isSuper(current.role) || adminCanManage(current, { ...item, effectiveRole: effective })) data.push(item);
    }
    return c.json({ ok: true, data });
  });

  app.post("/api/admin/users", async (c: any) => {
    const current = await adminCurrent(c);
    if (!current) return c.json(jsonError("FORBIDDEN", "Yönetici yetkisi gereklidir."), 403);
    const body = await bodyOf(c);
    const username = text(body.username).toLocaleLowerCase("tr-TR");
    const password = String(body.password || "");
    const fullName = text(body.fullName || body.full_name || username);
    const email = text(body.email).toLocaleLowerCase("tr-TR");
    const requestedRole = upper(body.role || "VIEWER");
    const companySlug = isSuper(current.role)
      ? text(body.mainCompanySlug || DEFAULT_COMPANY_SLUG)
      : text(current.mainCompanySlug);
    if (!username || password.length < 6 || !fullName) {
      return c.json(jsonError("USER_FIELDS_REQUIRED", "Kullanıcı adı, ad soyad ve en az 6 karakter parola zorunludur."), 400);
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json(jsonError("EMAIL_INVALID", "Geçerli bir e-posta adresi girin."), 400);
    if (!isSuper(current.role) && ["SUPER_ADMIN", "COMPANY_ADMIN", "ADMIN"].includes(requestedRole)) {
      return c.json(jsonError("FORBIDDEN", "Firma yöneticisi yeni yönetici atayamaz."), 403);
    }
    const duplicate = await c.env.DB.prepare(
      `SELECT u.id FROM auth_users u LEFT JOIN auth_user_security s ON s.user_id=u.id
        WHERE LOWER(u.username)=LOWER(?) OR (?<>'' AND LOWER(COALESCE(s.email,''))=LOWER(?)) LIMIT 1`,
    ).bind(username, email, email).first<AnyRow>();
    if (duplicate) return c.json(jsonError("USER_EXISTS", "Kullanıcı adı veya e-posta zaten kullanılıyor."), 409);
    const id = crypto.randomUUID();
    const timestamp = nowIso();
    const override = roleOverride(requestedRole);
    const storedRole = requestedRole === "SUPER_ADMIN" ? "ADMIN" : requestedRole === "COMPANY_ADMIN" ? "VIEWER" : requestedRole;
    await c.env.DB.prepare(
      `INSERT INTO auth_users(id,username,password_hash,full_name,role,is_active,must_change_password,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    ).bind(id, username, await hash(password, 10), fullName, storedRole, boolValue(body.isActive, true) ? 1 : 0, boolValue(body.mustChangePassword, false) ? 1 : 0, timestamp, timestamp).run();
    await c.env.DB.prepare(
      `INSERT INTO auth_user_security
       (user_id,email,main_company_slug,role_override,mfa_enabled,email_verified,approval_required,google_mfa_enabled,microsoft_mfa_enabled,created_at,updated_at)
       VALUES (?,?,?,?,0,?,?,0,0,?,?)`,
    ).bind(id, email || null, companySlug || DEFAULT_COMPANY_SLUG, override, boolValue(body.emailVerified, false) ? 1 : 0,
      ["SUPER_ADMIN", "COMPANY_ADMIN"].includes(requestedRole) ? 0 : (boolValue(body.approvalRequired, true) ? 1 : 0), timestamp, timestamp).run();
    await audit(c, "USER_CREATED", current.id, id, companySlug, "", { role: requestedRole, username, email });
    const created = await targetUserWithSecurity(c, id);
    return c.json({ ok: true, data: { id, username, fullName, email, role: created.effectiveRole, mainCompanySlug: created.mainCompanySlug, isActive: Boolean(created.is_active), mfaEnabled: false, googleMfaEnabled: false, microsoftMfaEnabled: false, approvalRequired: Boolean(created.approval_required) } }, 201);
  });

  app.patch("/api/admin/users/:id", async (c: any) => {
    const current = await adminCurrent(c);
    if (!current) return c.json(jsonError("FORBIDDEN", "Yönetici yetkisi gereklidir."), 403);
    const target = await targetUserWithSecurity(c, c.req.param("id"));
    if (!target) return c.json(jsonError("USER_NOT_FOUND", "Kullanıcı bulunamadı."), 404);
    if (!isSuper(current.role) && !adminCanManage(current, target)) return c.json(jsonError("FORBIDDEN", "Bu kullanıcıyı yönetemezsiniz."), 403);
    const body = await bodyOf(c);
    const requestedRole = upper(body.role || target.effectiveRole);
    if (!isSuper(current.role) && ["SUPER_ADMIN", "COMPANY_ADMIN", "ADMIN"].includes(requestedRole)) return c.json(jsonError("FORBIDDEN", "Yönetici rolü yalnız uygulama yöneticisi tarafından atanabilir."), 403);
    const companySlug = isSuper(current.role) ? text(body.mainCompanySlug || target.mainCompanySlug) : text(current.mainCompanySlug);
    const email = body.email === undefined ? text(target.email) : text(body.email).toLocaleLowerCase("tr-TR");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json(jsonError("EMAIL_INVALID", "Geçerli bir e-posta adresi girin."), 400);
    const timestamp = nowIso();
    const storedRole = requestedRole === "SUPER_ADMIN" ? "ADMIN" : requestedRole === "COMPANY_ADMIN" ? "VIEWER" : requestedRole;
    await c.env.DB.prepare(
      `UPDATE auth_users SET username=?,full_name=?,role=?,is_active=?,must_change_password=?,updated_at=? WHERE id=?`,
    ).bind(text(body.username || target.username).toLocaleLowerCase("tr-TR"), text(body.fullName || target.full_name), storedRole,
      boolValue(body.isActive, Boolean(target.is_active)) ? 1 : 0, boolValue(body.mustChangePassword, Boolean(target.must_change_password)) ? 1 : 0, timestamp, target.id).run();
    await c.env.DB.prepare(
      `UPDATE auth_user_security SET email=?,main_company_slug=?,role_override=?,email_verified=?,approval_required=?,updated_at=? WHERE user_id=?`,
    ).bind(email || null, companySlug || DEFAULT_COMPANY_SLUG, roleOverride(requestedRole), boolValue(body.emailVerified, Boolean(target.email_verified)) ? 1 : 0,
      ["SUPER_ADMIN", "COMPANY_ADMIN"].includes(requestedRole) ? 0 : (boolValue(body.approvalRequired, Boolean(target.approval_required)) ? 1 : 0), timestamp, target.id).run();
    const nextActive = boolValue(body.isActive, Boolean(target.is_active));
    if (!nextActive || !Boolean(target.is_active) || requestedRole !== upper(target.effectiveRole) || companySlug !== target.mainCompanySlug) await invalidateUserLoginArtifacts(c, target.id, current.id);
    await audit(c, "USER_UPDATED", current.id, target.id, companySlug, text(current.session?.id), { oldRole: target.effectiveRole, newRole: requestedRole, oldCompany: target.mainCompanySlug, newCompany: companySlug, oldActive: Boolean(target.is_active), newActive: nextActive, emailChanged: email !== text(target.email) });
    const updated = await targetUserWithSecurity(c, target.id);
    return c.json({ ok: true, data: {
      id: updated.id, username: updated.username, fullName: updated.full_name, email: updated.email,
      role: updated.effectiveRole, mainCompanySlug: updated.mainCompanySlug, isActive: Boolean(updated.is_active),
      mfaEnabled: Boolean(updated.google_mfa_enabled) && Boolean(updated.microsoft_mfa_enabled),
      googleMfaEnabled: Boolean(updated.google_mfa_enabled), microsoftMfaEnabled: Boolean(updated.microsoft_mfa_enabled),
      legacyMfaEnabled: Boolean(updated.mfa_enabled && updated.mfa_secret),
      emailVerified: Boolean(updated.email_verified), approvalRequired: Boolean(updated.approval_required),
    } });
  });

  app.post("/api/admin/users/:id/reset-password", async (c: any) => {
    const current = await adminCurrent(c);
    const target = current ? await targetUserWithSecurity(c, c.req.param("id")) : null;
    if (!current || !target || (!isSuper(current.role) && !adminCanManage(current, target))) return c.json(jsonError("FORBIDDEN", "Bu işlem için yetkiniz bulunmuyor."), 403);
    const body = await bodyOf(c);
    const password = String(body.password || "");
    if (password.length < 6) return c.json(jsonError("PASSWORD_TOO_SHORT", "Parola en az 6 karakter olmalıdır."), 400);
    await c.env.DB.prepare("UPDATE auth_users SET password_hash=?,must_change_password=0,updated_at=? WHERE id=?").bind(await hash(password, 10), nowIso(), target.id).run();
    await invalidateUserLoginArtifacts(c, target.id, current.id);
    await audit(c, "PASSWORD_RESET", current.id, target.id, target.mainCompanySlug);
    return c.json({ ok: true });
  });

  app.post("/api/admin/users/:id/activate", async (c: any) => {
    const current = await adminCurrent(c);
    const target = current ? await targetUserWithSecurity(c, c.req.param("id")) : null;
    if (!current || !target || (!isSuper(current.role) && !adminCanManage(current, target))) return c.json(jsonError("FORBIDDEN", "Bu işlem için yetkiniz bulunmuyor."), 403);
    return setAccountActive(c, current, target, true);
  });

  app.post("/api/admin/users/:id/deactivate", async (c: any) => {
    const current = await adminCurrent(c);
    const target = current ? await targetUserWithSecurity(c, c.req.param("id")) : null;
    if (!current || !target || (!isSuper(current.role) && !adminCanManage(current, target))) return c.json(jsonError("FORBIDDEN", "Bu işlem için yetkiniz bulunmuyor."), 403);
    return setAccountActive(c, current, target, false);
  });

  app.get("/api/admin/users/:id/permissions", async (c: any) => {
    const current = await adminCurrent(c);
    const target = current ? await targetUserWithSecurity(c, c.req.param("id")) : null;
    if (!current || !target || (!isSuper(current.role) && !adminCanManage(current, target))) return c.json(jsonError("FORBIDDEN", "Bu kullanıcıyı görüntüleyemezsiniz."), 403);
    return c.json({ ok: true, data: await permissionRows(c, target.id, target.effectiveRole) });
  });

  app.put("/api/admin/users/:id/permissions", async (c: any) => {
    const current = await adminCurrent(c);
    const target = current ? await targetUserWithSecurity(c, c.req.param("id")) : null;
    if (!current || !target || (!isSuper(current.role) && !adminCanManage(current, target))) return c.json(jsonError("FORBIDDEN", "Bu kullanıcıyı yönetemezsiniz."), 403);
    const body = await bodyOf(c);
    const rows = Array.isArray(body.permissions) ? body.permissions : [];
    if (isSuper(target.effectiveRole)) return c.json(jsonError("OWNER_SECURITY_ACTION_REQUIRED", "Sistem sahibi modül yetkileri normal kullanıcı ekranından değiştirilemez."), 409);
    const oldPermissions = await permissionRows(c, target.id, target.effectiveRole);
    const timestamp = nowIso();
    const db = c.env.DB;
    const normalized = new Map();
    for (const row of rows) {
      const moduleKey = upper(row.moduleKey || row.module_key);
      if (!MODULE_KEYS.includes(moduleKey)) continue;
      normalized.set(moduleKey,{moduleKey,canView:boolValue(row.canView),canCreate:boolValue(row.canCreate),canUpdate:boolValue(row.canUpdate),canDelete:boolValue(row.canDelete),canApprove:boolValue(row.canApprove)});
    }
    const nextPermissions = [...normalized.values()];
    const statements = [db.prepare("DELETE FROM auth_user_module_permissions WHERE user_id=?").bind(target.id)];
    for (const row of nextPermissions) {
      statements.push(db.prepare(
        `INSERT INTO auth_user_module_permissions(id,user_id,module_key,can_view,can_create,can_update,can_delete,can_approve,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`
      ).bind(crypto.randomUUID(),target.id,row.moduleKey,+row.canView,+row.canCreate,+row.canUpdate,+row.canDelete,+row.canApprove,timestamp,timestamp));
    }
    statements.push(db.prepare("UPDATE auth_sessions SET revoked_at=?,revoked_by=? WHERE user_id=? AND revoked_at IS NULL").bind(timestamp,current.id,target.id));
    statements.push(db.prepare("INSERT INTO auth_security_audit(id,actor_user_id,target_user_id,main_company_slug,action,session_id,ip_address,detail,created_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(),current.id,target.id,target.mainCompanySlug,"PERMISSIONS_UPDATED",text(current.session?.id)||null,clientIp(c)||null,JSON.stringify({oldPermissions,newPermissions:nextPermissions}),timestamp));
    await db.batch(statements);
    return c.json({ ok: true, data: await permissionRows(c, target.id, target.effectiveRole) });
  });

  app.get("/api/admin/security/sessions", async (c: any) => {
    const current = await adminCurrent(c);
    if (!current) return c.json(jsonError("FORBIDDEN", "Yönetici yetkisi gereklidir."), 403);
    const timestamp = nowIso();
    const result = await c.env.DB.prepare(
      `SELECT s.*,u.username,u.full_name,us.email,us.role_override
         FROM auth_sessions s
         JOIN auth_users u ON u.id=s.user_id
         LEFT JOIN auth_user_security us ON us.user_id=u.id
        WHERE s.revoked_at IS NULL AND s.expires_at>?
        ORDER BY s.created_at DESC`,
    ).bind(timestamp).all<AnyRow>();
    const data = (result.results || []).filter((row: AnyRow) => isSuper(current.role) || (text(row.main_company_slug) === text(current.mainCompanySlug) && !["SUPER_ADMIN", "ADMIN"].includes(effectiveRole(row, row)))).map((row: AnyRow) => ({
      id: row.id, userId: row.user_id, username: row.username, fullName: row.full_name, email: row.email,
      role: effectiveRole(row, row), mainCompanySlug: row.main_company_slug, deviceLabel: row.device_label,
      ipAddress: row.ip_address, createdAt: row.created_at, lastSeenAt: row.last_seen_at, expiresAt: row.expires_at,
      remainingSeconds: Math.max(0, Math.floor((Date.parse(row.expires_at) - Date.now()) / 1000)),
    }));
    return c.json({ ok: true, data });
  });

  app.post("/api/admin/security/sessions/:id/revoke", async (c: any) => {
    const current = await adminCurrent(c);
    if (!current) return c.json(jsonError("FORBIDDEN", "Yönetici yetkisi gereklidir."), 403);
    const session = await c.env.DB.prepare("SELECT * FROM auth_sessions WHERE id=? LIMIT 1").bind(c.req.param("id")).first<AnyRow>();
    if (!session) return c.json(jsonError("SESSION_NOT_FOUND", "Oturum bulunamadı."), 404);
    const target = await targetUserWithSecurity(c, text(session.user_id));
    if (!target || (!isSuper(current.role) && !adminCanManage(current, target))) return c.json(jsonError("FORBIDDEN", "Bu oturumu kapatamazsınız."), 403);
    await c.env.DB.prepare("UPDATE auth_sessions SET revoked_at=?,revoked_by=? WHERE id=? AND revoked_at IS NULL").bind(nowIso(), current.id, session.id).run();
    await audit(c, "SESSION_REVOKED", current.id, target.id, target.mainCompanySlug, session.id);
    return c.json({ ok: true });
  });

  app.post("/api/admin/security/users/:id/revoke-all", async (c: any) => {
    const current = await adminCurrent(c);
    const target = current ? await targetUserWithSecurity(c, c.req.param("id")) : null;
    if (!current || !target || (!isSuper(current.role) && !adminCanManage(current, target))) return c.json(jsonError("FORBIDDEN", "Bu kullanıcının oturumlarını kapatamazsınız."), 403);
    await revokeUserSessions(c, target.id, current.id);
    await audit(c, "ALL_SESSIONS_REVOKED", current.id, target.id, target.mainCompanySlug);
    return c.json({ ok: true });
  });

  app.get("/api/admin/security/approvals", async (c: any) => {
    const current = await adminCurrent(c);
    if (!current) return c.json(jsonError("FORBIDDEN", "Yönetici yetkisi gereklidir."), 403);
    await c.env.DB.prepare("UPDATE auth_login_approvals SET status='EXPIRED' WHERE status='PENDING' AND expires_at<=?").bind(nowIso()).run();
    const result = await c.env.DB.prepare(
      `SELECT a.*,u.username,u.full_name,s.email,s.role_override
         FROM auth_login_approvals a
         JOIN auth_users u ON u.id=a.user_id
         LEFT JOIN auth_user_security s ON s.user_id=u.id
        WHERE a.status='PENDING' AND a.expires_at>?
        ORDER BY a.requested_at ASC`,
    ).bind(nowIso()).all<AnyRow>();
    const data = (result.results || []).filter((row: AnyRow) => isSuper(current.role) || (text(row.main_company_slug) === text(current.mainCompanySlug) && !["SUPER_ADMIN", "ADMIN", "COMPANY_ADMIN"].includes(effectiveRole(row, row)))).map((row: AnyRow) => ({
      id: row.id, userId: row.user_id, username: row.username, fullName: row.full_name, email: row.email,
      mainCompanySlug: row.main_company_slug, deviceLabel: row.device_label, ipAddress: row.ip_address,
      requestedAt: row.requested_at, expiresAt: row.expires_at,
    }));
    return c.json({ ok: true, data });
  });

  app.post("/api/admin/security/approvals/:id/approve", async (c: any) => {
    const current = await adminCurrent(c);
    if (!current) return c.json(jsonError("FORBIDDEN", "Yönetici yetkisi gereklidir."), 403);
    const approval = await c.env.DB.prepare("SELECT * FROM auth_login_approvals WHERE id=? AND status='PENDING' AND expires_at>? LIMIT 1").bind(c.req.param("id"), nowIso()).first<AnyRow>();
    if (!approval) return c.json(jsonError("APPROVAL_NOT_FOUND", "Bekleyen giriş isteği bulunamadı veya süresi doldu."), 404);
    const target = await targetUserWithSecurity(c, text(approval.user_id));
    if (!target || (!isSuper(current.role) && !adminCanManage(current, target))) return c.json(jsonError("FORBIDDEN", "Bu girişi onaylayamazsınız."), 403);
    await c.env.DB.prepare("UPDATE auth_login_approvals SET status='APPROVED',decided_at=?,decided_by=? WHERE id=? AND status='PENDING'").bind(nowIso(), current.id, approval.id).run();
    await audit(c, "LOGIN_APPROVED", current.id, target.id, target.mainCompanySlug, "", { approvalId: approval.id });
    return c.json({ ok: true });
  });

  app.post("/api/admin/security/approvals/:id/deny", async (c: any) => {
    const current = await adminCurrent(c);
    if (!current) return c.json(jsonError("FORBIDDEN", "Yönetici yetkisi gereklidir."), 403);
    const approval = await c.env.DB.prepare("SELECT * FROM auth_login_approvals WHERE id=? AND status='PENDING' LIMIT 1").bind(c.req.param("id")).first<AnyRow>();
    if (!approval) return c.json(jsonError("APPROVAL_NOT_FOUND", "Bekleyen giriş isteği bulunamadı."), 404);
    const target = await targetUserWithSecurity(c, text(approval.user_id));
    if (!target || (!isSuper(current.role) && !adminCanManage(current, target))) return c.json(jsonError("FORBIDDEN", "Bu girişi reddedemezsiniz."), 403);
    await c.env.DB.prepare("UPDATE auth_login_approvals SET status='DENIED',decided_at=?,decided_by=? WHERE id=? AND status='PENDING'").bind(nowIso(), current.id, approval.id).run();
    await audit(c, "LOGIN_DENIED", current.id, target.id, target.mainCompanySlug, "", { approvalId: approval.id });
    return c.json({ ok: true });
  });

  app.post("/api/admin/security/users/:id/reset-mfa/:provider", async (c: any) => {
    const current = await adminCurrent(c);
    const target = current ? await targetUserWithSecurity(c, c.req.param("id")) : null;
    if (!current || !target || (!isSuper(current.role) && !adminCanManage(current, target))) return c.json(jsonError("FORBIDDEN", "Bu kullanıcının Authenticator kaydını sıfırlayamazsınız."), 403);
    const provider = normalizeProvider(c.req.param("provider"));
    if (!provider) return c.json(jsonError("MFA_PROVIDER_INVALID", "Google veya Microsoft Authenticator seçilmelidir."), 400);
    if (provider === "MICROSOFT") {
      await c.env.DB.prepare("UPDATE auth_user_security SET microsoft_mfa_secret=NULL,microsoft_mfa_enabled=0,updated_at=? WHERE user_id=?").bind(nowIso(), target.id).run();
    } else {
      await c.env.DB.prepare("UPDATE auth_user_security SET google_mfa_secret=NULL,google_mfa_enabled=0,updated_at=? WHERE user_id=?").bind(nowIso(), target.id).run();
    }
    await invalidateUserLoginArtifacts(c, target.id, current.id);
    await audit(c, "MFA_PROVIDER_RESET", current.id, target.id, target.mainCompanySlug, "", { provider });
    return c.json({ ok: true, provider });
  });

  app.post("/api/admin/security/users/:id/reset-mfa", async (c: any) => {
    const current = await adminCurrent(c);
    const target = current ? await targetUserWithSecurity(c, c.req.param("id")) : null;
    if (!current || !target || (!isSuper(current.role) && !adminCanManage(current, target))) return c.json(jsonError("FORBIDDEN", "Bu kullanıcının Authenticator kaydını sıfırlayamazsınız."), 403);
    await c.env.DB.prepare(
      `UPDATE auth_user_security
          SET mfa_secret=NULL,mfa_enabled=0,
              google_mfa_secret=NULL,google_mfa_enabled=0,
              microsoft_mfa_secret=NULL,microsoft_mfa_enabled=0,
              updated_at=? WHERE user_id=?`,
    ).bind(nowIso(), target.id).run();
    await invalidateRecoveryCodes(c, target.id);
    await c.env.DB.prepare("UPDATE auth_user_security SET recovery_codes_acknowledged=0,updated_at=? WHERE user_id=?").bind(nowIso(), target.id).run();
    await invalidateUserLoginArtifacts(c, target.id, current.id);
    await audit(c, "MFA_RESET", current.id, target.id, target.mainCompanySlug, "", { scope: "ALL" });
    return c.json({ ok: true });
  });
}
