import { registerBrowserSessionRoutes } from "./auth-browser-session";
import { Hono } from "hono";
import { isPlatformHealthOwner } from "./platform-health-control";
import { readCanonicalPlatformHealth } from "./platform-health-live";
import {readPlatformReleaseEvidence} from "./platform-release-evidence";
import { cors } from "hono/cors";
import app from "./index";
import { getAuthenticatedUser } from "./auth-cloud";
import { registerAdminManagementRoutes } from "./admin-management-cloud";
import { registerOwnerSecurityRoutes } from "./owner-security-cloud";
import { registerAdminCoreRoutes } from "./admin-core-cloud";
import { registerAdminMappingRoutes } from "./admin-mappings-cloud";
import { registerAdminStorageRoutes } from "./admin-storage-cloud";
import { registerAdminBackupRoutes } from "./admin-backup-cloud";
import { registerAdminBackupSqlRoutes } from "./admin-backup-sql";
import { registerAdminBuildCenterRoutes } from "./admin-build-center-cloud";
import { registerSystemSentinelRoutes } from "./system-sentinel-cloud";
import { registerAuthAdminHistoryRoutes } from "./auth-admin-history";
import { registerAuthRecoveryCodeFallbackRoutes } from "./auth-policy-recovery-code";
import { registerAuthOwnerGuardRoutes } from "./auth-policy-owner-guard";
import { registerAuthPolicyRoutes } from "./auth-policy-cloud";
import { registerAuthSessionRefreshRoutes } from "./auth-session-refresh";
import { registerAuthPushRoutes } from "./auth-push-cloud";
import { registerSecurityActionRoutes } from "./security-action-cloud";
import { registerAccountingCompanyDirectoryRoutes } from "./accounting-company-directory";
import { registerAccountingInvoiceMailRoutes } from "./accounting-invoice-mail-routes";
import { registerWeeklyCariPreviewRoutes } from "./accounting-weekly-cari-preview";
import { registerAccountingCompanySafeDeleteRoutes } from "./accounting-company-safe-delete";
import { registerAccountingCompanyProfileRoutes } from "./accounting-company-profile";
import { registerAccountingDocumentArchiveRoutes } from "./accounting-document-archive";
import { registerAccountingOperationRoutes } from "./accounting-operations";
import { registerCanonicalDispatchControlRoutes } from "./accounting-dispatch-control-canonical";
import { registerEBelgeCenterRoutes } from "./e-belge-center-cloud";
import { registerEBelgeAccountingPrintRoutes } from "./e-belge-accounting-print-routes";
import { registerEBelgeVisualProfileRoutes } from "./e-belge-visual-profile-routes";
import { registerEBelgeAdapterCompanyRoutes } from "./e-belge-adapter-company-routes";
import { registerEBelgeAdapterProfileRoutes } from "./e-belge-adapter-profile-routes";
import { registerIsnetReadOnlyPreviewRoutes } from "./isnet-read-only-preview";
import { registerIsnetDocumentTestRoutes } from "./isnet-document-test-routes";
import { registerIsnetReadOnlyXmlDownloadRoutes } from "./isnet-read-only-xml-download";
import { registerModelFileTransferRoutes } from "./model-file-transfer.ts";
import { registerModelDocumentCenterRoutes } from "./model-document-center";
import { registerModel360IdentityRoutes } from "./model-360-identity";
import { registerEBelgeLineToolRoutes } from "./e-belge-line-tools";
import { enforceAccountingTenant } from "./accounting-tenant-guard";
import { enforceFileHubTenant } from "./file-hub-tenant-guard";
import { enforceIsnetAdapterActivation } from "./isnet-adapter-activation-guard";
import { registerAiCloudRoutes } from "./ai-cloud";
import { registerComplianceCenterRoutes } from "./compliance-center-cloud";
import { registerComplianceConfigRoutes } from "./compliance-config-cloud";
import { registerComplianceSharedEvidenceRoutes } from "./compliance-shared-evidence";
import { registerComplianceOperationsRoutes } from "./compliance-operations-cloud";
import { registerComplianceChemicalRoutes } from "./compliance-chemical-links";
import { registerComplianceFileHubBridgeRoutes } from "./compliance-file-hub-bridge";
import { registerBoyahaneColorAssistantRoutes } from "./boyahane-color-assistant";
import { registerBoyahaneColorIdentityRoutes } from "./boyahane-color-identity";
import { registerBoyahaneColorJobRoutes } from "./boyahane-color-job";
import { registerBoyahaneColorResolveRoutes } from "./boyahane-color-resolve";
import { registerBoyahaneExcelImportRoutes } from "./boyahane-excel-import-runtime";
import { registerBoyahaneInventoryRoutes } from "./boyahane-inventory";
import {registerBoyahaneLotMovementV2Routes} from "./boyahane-lot-movement-v2";
import { registerBoyahaneJobIntegrityRoutes } from "./boyahane-job-integrity";
import { registerBoyahaneManualJobV2Routes } from "./boyahane-manual-job-v2";
import { registerBoyahaneSampleRoutes } from "./boyahane-sample";
import { registerBoyahaneWorkflowRoutes } from "./boyahane-workflow";
import { registerDesenBridgeRoutes } from "./desen-bridge";
import { registerDesenOperationRoutes } from "./desen-operations";
import { registerDesenStorageRoutes } from "./desen-storage";
import { registerDesenWorkflowRoutes } from "./desen-workflow";
import { registerDesenPlateRoutes } from "./desen-plate-routes";
import { enforceDesenTenant } from "./desen-tenant-guard";
import {enforceBoyahaneTenant} from "./operation-tenant-guard";
import { registerDesenVisualSearchRoutes } from "./desen-visual-search";
import { registerIkAuditReadonlyRoutes } from "./ik-audit-readonly";
import { registerIkPdksGuardRoutes } from "./ik-pdks-guard";
import { registerIkPersonnelControlRoutes } from "./ik-personnel-control";
import { registerIkPdksMasterRoutes } from "./ik-pdks-master";
import { registerGunlukOperasyonRoutes } from "./gunluk-operasyon-cloud";
import { enforceDailyOperationsTenant } from "./gunluk-operasyon-access";
import { registerIkRelationalCloudRoutes } from "./ik-relational-cloud";
import { registerEmployeePortalRoutes } from "./employee-portal-cloud";
import { registerIkAdminCloudRoutes } from "./ik-admin-cloud";
import { registerIsnetBusinessSettingsCloudRoutes } from "./isnet-business-settings-cloud";
import { registerIsnetFileRuntimeRoutes } from "./isnet-file-runtime";
import { registerIsnetInvoiceRuntimeRoutes } from "./isnet-invoice-runtime";
import { registerIsnetLiveSyncRoutes } from "./isnet-live-sync";
import { registerIsnetLocalPortalRoutes } from "./isnet-local-portal-routes";
import { registerIsnetOfficeRoutes, isOfficeNativeRequest } from "./isnet-office-routes";
import { registerIsnetOutgoingRecoveryRoutes } from "./isnet-outgoing-recovery";
import { registerIsnetRuntimeV2Routes } from "./isnet-runtime-v2";
import { registerIsnetCloudRoutes } from "./isnet-cloud";
import { enforceIsnetTenant } from "./isnet-tenant-guard";
import { retiredIsnetMutation, retiredIsnetResponse } from "./isnet-retired-mutations";
import { registerProductionCenterRoutes } from "./production-center";
import { enforceProductionTenant } from "./production-tenant-guard";
import { registerProductionRuntimeV2Routes } from "./production-runtime-v2";
import { registerNotificationRoutes } from "./notifications-cloud";
import { registerMailCommunicationRoutes } from "./mail-communication-core";
import { registerGoogleMailRoutes } from "./mail-google-gmail";
import { registerMicrosoftMailRoutes } from "./mail-microsoft-graph";
import { ensureMailCommunicationCore0050 } from "./runtime-migration-0050";

type ShellEnv = {
  Bindings: Cloudflare.Env;
  Variables: { requestId: string };
};

type AnyRow = Record<string, any>;

const AUTH_VERSION = "canonical-v3";
const PASSWORD_SESSION_SECONDS = 0;
const MFA_SESSION_SECONDS = 36_000;
const OWNER_ROLLING_SESSION_SECONDS = 0;

const LIVE_ORIGINS = new Set([
  "https://kyerp.net",
  "https://www.kyerp.net",
  "https://security.kyerp.net",
]);

const LOCAL_DEV_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{2,5})?$/i;
const PAGES_PREVIEW_ORIGIN = /^https:\/\/(?:[a-z0-9-]+\.)?ky-erp-frontend\.pages\.dev$/i;

function allowedOrigin(origin: string) {
  if (LIVE_ORIGINS.has(origin)) return origin;
  if (LOCAL_DEV_ORIGIN.test(origin)) return origin;
  if (PAGES_PREVIEW_ORIGIN.test(origin)) return origin;
  return undefined;
}

function ownerRole(role: unknown) {
  const value = String(role || "").trim().toUpperCase().replace(/İ/g, "I");
  return value === "SUPER_ADMIN" || value === "ADMIN";
}

function auditRole(role: unknown) {
  return String(role || "").trim().toUpperCase().replace(/İ/g, "I") === "DENETIM";
}

function auditPermissionRows(rows: unknown) {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((row: AnyRow) => String(row?.moduleKey || row?.module_key || "").trim().toUpperCase().replace(/İ/g, "I") === "PDKS")
    .map((row: AnyRow) => ({ ...row, moduleKey: "PDKS", canView: Boolean(row.canView ?? row.can_view), canCreate: false, canUpdate: false, canDelete: false, canApprove: false }));
}

function stripSystemAdminPermission(rows: unknown) {
  if (!Array.isArray(rows)) return rows;
  return rows.filter((row: AnyRow) => String(row?.moduleKey || row?.module_key || "").trim().toUpperCase().replace(/İ/g, "I") !== "ADMIN");
}

function sanitizeNonOwnerUser(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const user = value as AnyRow;
  if (ownerRole(user.role)) return user;
  if (auditRole(user.role)) return { ...user, permissions: auditPermissionRows(user.permissions) };
  return { ...user, permissions: stripSystemAdminPermission(user.permissions) };
}

function sanitizeAuthPayload(payload: unknown) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return payload;
  const result = { ...(payload as AnyRow) };
  if (result.user) result.user = sanitizeNonOwnerUser(result.user);
  const responseRole = result.user?.role || result.data?.user?.role;
  if (Array.isArray(result.permissions)) {
    result.permissions = auditRole(responseRole)
      ? auditPermissionRows(result.permissions)
      : ownerRole(responseRole)
        ? result.permissions
        : stripSystemAdminPermission(result.permissions);
  }
  if (result.data && typeof result.data === "object" && !Array.isArray(result.data) && result.data.user) {
    result.data = { ...result.data, user: sanitizeNonOwnerUser(result.data.user) };
  }
  return result;
}

async function rewriteJsonResponse(c: any, transform: (payload: unknown) => unknown) {
  const response = c.res;
  const contentType = String(response.headers.get("Content-Type") || "").toLowerCase();
  if (!contentType.includes("application/json")) return;
  let payload: unknown;
  try { payload = await response.clone().json(); }
  catch { return; }
  const nextPayload = transform(payload);
  if (nextPayload === payload) return;
  const headers = new Headers(response.headers);
  headers.delete("Content-Length");
  c.res = new Response(JSON.stringify(nextPayload), {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function targetRole(c: any, userId: string): Promise<AnyRow | null> {
  const row = await c.env.DB.prepare(
    `SELECT COALESCE(NULLIF(TRIM(s.role_override),''),u.role,'VIEWER') AS role
       FROM auth_users u
       LEFT JOIN auth_user_security s ON s.user_id=u.id
      WHERE u.id=? LIMIT 1`,
  ).bind(userId).first();
  return (row as AnyRow | null) || null;
}

registerAccountingCompanyDirectoryRoutes(app);
registerAccountingInvoiceMailRoutes(app);
registerWeeklyCariPreviewRoutes(app);
registerAccountingCompanySafeDeleteRoutes(app);
registerAccountingCompanyProfileRoutes(app);
registerAccountingDocumentArchiveRoutes(app);
registerAccountingOperationRoutes(app);
registerEBelgeCenterRoutes(app);
registerEBelgeAccountingPrintRoutes(app);
registerEBelgeVisualProfileRoutes(app);
registerEBelgeAdapterCompanyRoutes(app);
registerEBelgeAdapterProfileRoutes(app);
registerIsnetReadOnlyPreviewRoutes(app);
registerIsnetDocumentTestRoutes(app);
registerIsnetReadOnlyXmlDownloadRoutes(app);
registerModelFileTransferRoutes(app);
registerModelDocumentCenterRoutes(app);
registerModel360IdentityRoutes(app);
registerEBelgeLineToolRoutes(app);
registerAiCloudRoutes(app);
registerComplianceCenterRoutes(app);
registerComplianceConfigRoutes(app);
registerComplianceSharedEvidenceRoutes(app);
registerComplianceOperationsRoutes(app);
registerComplianceChemicalRoutes(app);
registerComplianceFileHubBridgeRoutes(app);
// Canonical production-center routes must be registered FIRST. Hono runs the first
// matching handler; the legacy runtime responds without poolContract/appliedPool
// and incorrectly returns all models to all four İmalat screens.
registerProductionCenterRoutes(app);
registerProductionRuntimeV2Routes(app);
registerNotificationRoutes(app);
registerMailCommunicationRoutes(app);
registerGoogleMailRoutes(app);
registerMicrosoftMailRoutes(app);
registerBoyahaneLotMovementV2Routes(app);
registerBoyahaneInventoryRoutes(app);
registerBoyahaneExcelImportRoutes(app);
registerBoyahaneManualJobV2Routes(app);
registerBoyahaneSampleRoutes(app);
registerBoyahaneColorResolveRoutes(app);
registerBoyahaneColorIdentityRoutes(app);
registerBoyahaneColorAssistantRoutes(app);
registerBoyahaneColorJobRoutes(app);
registerBoyahaneJobIntegrityRoutes(app);
registerBoyahaneWorkflowRoutes(app);
registerDesenStorageRoutes(app);
registerDesenBridgeRoutes(app);
registerDesenVisualSearchRoutes(app);
registerDesenWorkflowRoutes(app);
registerDesenPlateRoutes(app);
registerDesenOperationRoutes(app);
registerIsnetBusinessSettingsCloudRoutes(app);
// Keep the audited, password-free two-stage settings handler FIRST.
registerIsnetRuntimeV2Routes(app);
registerIsnetLiveSyncRoutes(app);
registerIsnetLocalPortalRoutes(app);
registerIsnetOfficeRoutes(app);
registerIsnetOutgoingRecoveryRoutes(app);
registerIsnetFileRuntimeRoutes(app);
registerIsnetInvoiceRuntimeRoutes(app);
registerIsnetCloudRoutes(app);
registerIkAuditReadonlyRoutes(app);
registerIkPdksGuardRoutes(app);
registerIkPersonnelControlRoutes(app);
registerIkPdksMasterRoutes(app);
registerGunlukOperasyonRoutes(app);
registerIkRelationalCloudRoutes(app);
registerEmployeePortalRoutes(app);
registerAuthAdminHistoryRoutes(app);
registerAdminManagementRoutes(app);
registerOwnerSecurityRoutes(app);
registerAdminCoreRoutes(app);
registerAdminMappingRoutes(app);
registerAdminStorageRoutes(app);
registerAdminBackupRoutes(app);
registerAdminBackupSqlRoutes(app);
registerAdminBuildCenterRoutes(app);
registerSystemSentinelRoutes(app);
// ik-admin-cloud contains the legacy /api/admin/* fallback. Hono resolves
// matching handlers in registration order, so this fallback must stay after
// every canonical admin route or it will shadow them with JSON-store records.
registerIkAdminCloudRoutes(app);

const shell = new Hono<ShellEnv>();

shell.use("/api/*", async (c, next) => {
  c.set("requestId", c.get("requestId") || crypto.randomUUID());
  c.header("X-Request-Id", c.get("requestId"));
  const recoveryQueue=c.req.path==="/api/isnet/office/archive-job"&&c.req.method==="POST";
  const queueStarted=Date.now();
  if(recoveryQueue){c.header("X-KYERP-ISNET-Queue","recovery-intent-v4");console.info(JSON.stringify({event:"ISNET_RECOVERY_QUEUE",requestId:c.get("requestId"),phase:"INGRESS"}))}
  try{await next()}finally{if(recoveryQueue)console.info(JSON.stringify({event:"ISNET_RECOVERY_QUEUE",requestId:c.get("requestId"),phase:"RESPONSE",status:c.res.status,elapsedMs:Date.now()-queueStarted}))}
});

shell.use(
  "/api/*",
  cors({
    origin: allowedOrigin,
    allowMethods: ["GET", "POST", "PATCH", "PUT", "DELETE", "HEAD", "OPTIONS"],
    allowHeaders: ["Accept", "Authorization", "Content-Type", "X-KYERP-Tenant-Slug", "X-KYERP-Device", "X-KYERP-Push-Device", "X-KYERP-Push-Token", "X-KYERP-Employee-Device", "X-KYERP-Employee-Timestamp", "X-KYERP-Employee-Nonce", "X-KYERP-Employee-Signature", "X-KYERP-Security-Timestamp", "X-KYERP-Security-Signature", "X-KYERP-Security-App-Version", "X-KYERP-Build-Agent-Token", "X-KYERP-Build-Agent-Id", "X-KYERP-Build-Agent", "X-KYERP-Agent-Id", "X-KYERP-Agent-Token"],
    exposeHeaders: ["Content-Length", "Content-Type", "ETag", "X-Request-Id", "X-KYERP-Auth-Version"],
    maxAge: 86400,
    credentials: true,
  }),
);

shell.use("/api/*", async (c, next) => {
  if (c.req.method === "OPTIONS") return next();

  const url = new URL(c.req.url);
  const path = url.pathname;
  const isLocal = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  const isPublic = isOfficeNativeRequest(path, c.req.method) || path === "/api/health" || path === "/api/health/isnet-egress" || path.startsWith("/api/auth/") || path.startsWith("/api/build-agent/") || path.startsWith("/api/system-agent/") || path.startsWith("/api/compliance-public/") || path === "/api/employee-portal/companies";
  if (isLocal || isPublic) return next();

  const authStarted=Date.now();
  const authenticated = await getAuthenticatedUser(c);
  if(c.req.path==="/api/isnet/office/archive-job"&&c.req.method==="POST")console.info(JSON.stringify({event:"ISNET_RECOVERY_QUEUE",requestId:c.get("requestId"),phase:authenticated?"AUTH_OK":"AUTH_DENIED",elapsedMs:Date.now()-authStarted}));
  if (!authenticated) {
    return c.json({ ok: false, error: { code: "UNAUTHORIZED", message: "Oturum geçersiz, iptal edilmiş veya güvenlik politikasındaki süresi dolmuş. Yeniden giriş yapın." } }, 401);
  }

  // Firma personeli yetki listesi sonradan degisse de ERP muhasebe/IK/yonetim API'sine cikamaz.
  // Kimlik PROFIL tablosundan da kilitlenir; sadece frontend menusu gizlemek yeterli degildir.
  let portalAccount = false;
  try {
    const schema = await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ky_employee_portal_accounts' LIMIT 1").first();
    if (schema?.name) portalAccount = Boolean(await c.env.DB.prepare("SELECT id FROM ky_employee_portal_accounts WHERE auth_user_id=? LIMIT 1").bind(authenticated.id).first());
  } catch (error) {
    if (String(authenticated.role || "").toUpperCase() === "PERSONNEL") return c.json({ok:false,error:{code:"PERSONNEL_SCOPE_CHECK_FAILED",message:"Personel erisim siniri dogrulanamadi."}},503);
    console.error("PERSONNEL_SCOPE_CHECK",error);
  }
  if (String(authenticated.role || "").toUpperCase() === "PERSONNEL" || portalAccount) {
    const selfRoutes = path.startsWith("/api/employee-portal/") && !path.startsWith("/api/employee-portal/admin/");
    const authRoutes = ["/api/auth/me","/api/auth/logout","/api/auth/refresh","/api/auth/refresh/commit"].includes(path);
    if (!selfRoutes && !authRoutes) return c.json({ok:false,error:{code:"PERSONNEL_SCOPE_ONLY",message:"Personel hesabi sadece kendi bilgileri ve gorev formlarina erisebilir."}},403);
  }

  if (auditRole(authenticated.role)) {
    const method = String(c.req.method || "GET").toUpperCase();
    const pdksRead = path.startsWith("/api/ik/personnel-control/") && ["GET", "HEAD"].includes(method);
    if (!path.startsWith("/api/ik/audit/") && !pdksRead) {
      return c.json({ ok: false, error: { code: "NOT_FOUND", message: "Endpoint bulunamadı." } }, 404);
    }
    if (!["GET", "HEAD"].includes(method)) {
      return c.json({ ok: false, error: { code: "READ_ONLY", message: "Denetim hesabı yalnız SGK'lı kart personelinin PDKS görünümünü okuyabilir." } }, 403);
    }
  }

  await next();
});

// Mail Core şeması request sırasında yazılmaz. 0050/0051 yalnız yedekli ve hedefli
// production migration kapısından uygulanır; eksik şema burada fail-closed 503 döner.
shell.use("/api/mail/*", async (c, next) => {
  try {
    await ensureMailCommunicationCore0050(c.env.DB);
  } catch (error) {
    return c.json({ ok:false, error:{ code:"MAIL_SCHEMA_NOT_READY", message:"Mail veritabanı şeması hazır değil. 0050/0051 migrationları yedekli ve hedefli olarak uygulanmalıdır.", details:error instanceof Error ? error.message : String(error) } }, 503);
  }
  await next();
});

// İşNet tek bir sağlayıcı modülü olabilir ancak tenant verisi global değildir.
// Her İşNet isteği açık ana firma bağlamı taşır; non-owner kullanıcı başka tenant'a geçemez.
// Desen API tenant ve modül yetkisi dışında erişilemez.
// Günlük Operasyon reads and writes require canonical tenant + IK action permission.
shell.use("/api/gunluk-operasyon/*", enforceDailyOperationsTenant);

shell.use("/api/desen/*", enforceDesenTenant);
shell.use("/api/boyahane/*", enforceBoyahaneTenant);

// İmalat raporları/fişleri dahil tüm kanonik ve legacy uyumluluk uçları
// tenant+yetki kontrolünden aynı şekilde geçer; yalnız oturum kontrolü yeterli değildir.
for (const productionRoute of [
  "/api/production-center", "/api/production-center/*",
  "/api/model-flow/*", "/api/production/*",
  "/api/imalat/kayitlar", "/api/uretim/seri/*",
]) {
  shell.use(productionRoute, enforceProductionTenant);
}



// File Hub authenticated routes cannot cross tenant boundaries.
shell.use("/api/file-hub/*", enforceFileHubTenant);

shell.use("/api/isnet/*", enforceIsnetTenant);
shell.use("/api/isnet/*", async (c,next)=>retiredIsnetMutation(c.req.path,c.req.method)?c.json(retiredIsnetResponse,410):next());
shell.use("/api/isnet/*", enforceIsnetAdapterActivation);

// e-Belge Merkezi, Muhasebe yetkisi ve oturumun tenant bağlamı dışında erişilemez.
shell.use("/api/e-belge/*", enforceAccountingTenant);

// Tüm Muhasebe endpointleri aynı tenant/yetki kilidine tabidir; tenant yoksa fail-closed çalışır.
shell.use("/api/muhasebe/*", enforceAccountingTenant);
registerCanonicalDispatchControlRoutes(shell);

// Sistem Yönetimi yalnız uygulama sahibidir. Eski bir kullanıcı kaydında ADMIN
// izni kalmış olsa bile auth cevabından normal/firma yöneticisine taşınmaz.
// DENETIM salt okunurdur; yalnız firma sahibinin verdiği Gör yetkileri auth cevabında korunur.
shell.use("/api/auth/*", async (c, next) => {
  c.header("X-KYERP-Auth-Version", AUTH_VERSION);
  c.header("Cache-Control", "no-store, no-cache, must-revalidate");
  const started = Date.now();
  const path = c.req.path;
  // Fixed route labels only: no raw paths containing challenge identifiers,
  // query parameters, account identifiers, authorization headers or bodies.
  const operation = path === "/api/auth/login" ? "login"
    : path === "/api/auth/mfa/verify" ? "mfa"
    : /^\/api\/auth\/phone-approval\/[^/]+\/(status|code|resend|fallback)$/.test(path) ? "phone_" + path.split("/").pop()
    : /^\/api\/auth\/approval\/[^/]+\/status$/.test(path) ? "manager_status"
    : path === "/api/auth/refresh" || path === "/api/auth/refresh/commit" ? "refresh"
    : path.startsWith("/api/auth/browser-session/") ? "browser_session" : "";
  await next();
  await rewriteJsonResponse(c, sanitizeAuthPayload);
  const elapsedMs = Date.now() - started;
  if (operation && c.req.method !== "OPTIONS" && (c.res.status >= 400 || elapsedMs >= 1500 || operation === "login")) {
    console.info(JSON.stringify({ event: "ky_auth_transport", operation, requestId: c.get("requestId"), status: c.res.status, elapsedMs }));
  }
});

// Kullanıcı yetki ekranında owner olmayan hesaba ADMIN izni kalıcılaştırılmaz.
// DENETIM hedefinde yazma hakları temizlenir; Gör hakları firma sahibinin seçimine bırakılır.
shell.use("/api/admin/users/*", async (c, next) => {
  await next();
  const path = new URL(c.req.url).pathname;
  const match = path.match(/^\/api\/admin\/users\/([^/]+)\/permissions$/i);
  if (!match) return;
  const userId = decodeURIComponent(match[1]);
  const row = await targetRole(c, userId);
  if (!row || ownerRole(row.role)) return;

  const isAuditTarget = auditRole(row.role);
  if (c.req.method.toUpperCase() === "PUT" && c.res.status >= 200 && c.res.status < 300) {
    try {
      const timestamp = new Date().toISOString();
      if (isAuditTarget) {
        await c.env.DB.prepare(`UPDATE auth_user_module_permissions SET can_create=0,can_update=0,can_delete=0,can_approve=0,updated_at=? WHERE user_id=?`).bind(timestamp, userId).run();
        await c.env.DB.prepare(`UPDATE auth_user_module_permissions SET can_view=CASE WHEN UPPER(module_key)='PDKS' THEN can_view ELSE 0 END,can_create=0,can_update=0,can_delete=0,can_approve=0,updated_at=? WHERE user_id=?`).bind(timestamp, userId).run();
      } else {
        await c.env.DB.prepare(
          `UPDATE auth_user_module_permissions
              SET can_view=0,can_create=0,can_update=0,can_delete=0,can_approve=0,updated_at=?
            WHERE user_id=? AND UPPER(module_key)='ADMIN'`,
        ).bind(timestamp, userId).run();
      }
    } catch {
      // Auth cevabi yine rol bazli filtrelidir; cleanup hatasi ana islemi bozmaz.
    }
  }

  await rewriteJsonResponse(c, (payload) => {
    if (isAuditTarget) {
      const sourceRows = Array.isArray(payload) ? payload : Array.isArray((payload as AnyRow)?.data) ? (payload as AnyRow).data : Array.isArray((payload as AnyRow)?.permissions) ? (payload as AnyRow).permissions : [];
      const fixed = auditPermissionRows(sourceRows);
      if (Array.isArray(payload)) return fixed;
      if (!payload || typeof payload !== "object") return payload;
      const nextPayload = { ...(payload as AnyRow) };
      if (Array.isArray(nextPayload.data)) nextPayload.data = fixed;
      if (Array.isArray(nextPayload.permissions)) nextPayload.permissions = fixed;
      return nextPayload;
    }
    if (Array.isArray(payload)) return stripSystemAdminPermission(payload);
    if (!payload || typeof payload !== "object") return payload;
    const nextPayload = { ...(payload as AnyRow) };
    if (Array.isArray(nextPayload.data)) nextPayload.data = stripSystemAdminPermission(nextPayload.data);
    if (Array.isArray(nextPayload.permissions)) nextPayload.permissions = stripSystemAdminPermission(nextPayload.permissions);
    return nextPayload;
  });
});

// Legacy direct MFA reset is intentionally disabled. A valid application session
// is not sufficient to replace an Authenticator secret. The secure flow requires
// password or verified-email step-up, then a new QR and a valid TOTP confirmation.
shell.use("/api/admin/security/users/*", async (c, next) => {
  const path = new URL(c.req.url).pathname;
  const legacyReset = c.req.method.toUpperCase() === "POST" && /^\/api\/admin\/security\/users\/[^/]+\/reset-mfa(?:\/[^/]+)?$/i.test(path);
  if (legacyReset) {
    return c.json({ ok: false, error: { code: "MFA_REAUTH_REQUIRED", message: "Authenticator yenileme için önce şifre veya doğrulanmış e-posta ile yeniden kimlik doğrulaması gerekir." } }, 409);
  }
  await next();
});

shell.get("/api/auth/status", (c) => c.json({
  ok: true,
  authVersion: AUTH_VERSION,
  transport: "canonical",
  endpoints: {
    login: "/api/auth/login",
    mfaVerify: "/api/auth/mfa/verify",
    phoneApprovalStatus: "/api/auth/phone-approval/:id/status",
    phoneApprovalFallback: "/api/auth/phone-approval/:id/fallback",
    pushConfig: "/api/auth/push/config",
    me: "/api/auth/me",
    refresh: "/api/auth/refresh",
    logout: "/api/auth/logout",
  },
  sessionPolicy: {
    passwordOnlyEnabled: false,
    passwordOnlySeconds: PASSWORD_SESSION_SECONDS,
    mfaSeconds: MFA_SESSION_SECONDS,
    ownerRollingSeconds: OWNER_ROLLING_SESSION_SECONDS,
    ownerPersistentBrowserSession: false,
    browserResumeWithinSession: true,
    browserResumeTransport: "HTTP_ONLY_ORIGIN_SCOPED",
    ownerAutomaticRefresh: false,
  },
}));

shell.get("/api/auth/me", async (c) => {
  const current = await getAuthenticatedUser(c);
  if (!current) {
    return c.json({ ok: false, error: { code: "UNAUTHORIZED", message: "Oturum geçersiz, iptal edilmiş veya süresi dolmuş. Yeniden giriş yapın." } }, 401);
  }
  const { security, session, ...user } = current as any;
  void security;
  return c.json({ ok: true, authVersion: AUTH_VERSION, user: sanitizeNonOwnerUser(user), session: { id: session.id, expiresAt: session.expires_at, lastSeenAt: session.last_seen_at } });
});

registerAuthRecoveryCodeFallbackRoutes(shell);
registerAuthOwnerGuardRoutes(shell);
registerAuthSessionRefreshRoutes(shell);
registerBrowserSessionRoutes(shell, sanitizeNonOwnerUser);
registerAuthPushRoutes(shell);
registerAuthPolicyRoutes(shell);
registerSecurityActionRoutes(shell);
// Existing owner-only platform overview; no MCP bearer accepted here.
shell.get("/api/platform-health/overview", async (c) => {
  c.header("Cache-Control", "no-store");
  const user = await getAuthenticatedUser(c);
  if (!user) return c.json({ok:false,error:{code:"UNAUTHORIZED"}},401);
  if (!isPlatformHealthOwner(user.role)) return c.json({ok:false,error:{code:"FORBIDDEN"}},403);
  const tenant = String(user.security?.main_company_slug || "").trim(); // signed stored company only; never fallback to a client/default company
  const data=await readCanonicalPlatformHealth(c.env,{role:user.role,tenant});
  return c.json({ok:true,data});
});
shell.get("/api/platform-health/release-evidence",async(c)=>{
  c.header("Cache-Control","no-store");
  const user=await getAuthenticatedUser(c);
  if(!user)return c.json({ok:false,error:{code:"UNAUTHORIZED"}},401);
  if(!isPlatformHealthOwner(user.role))return c.json({ok:false,error:{code:"FORBIDDEN"}},403);
  try{return c.json({ok:true,data:await readPlatformReleaseEvidence()});}
  catch{return c.json({ok:false,error:{code:"RELEASE_EVIDENCE_UNAVAILABLE"}},503);}
});
shell.route("/", app);

shell.onError((error, c) => {
  const requestId = c.get("requestId") || crypto.randomUUID();
  console.error(JSON.stringify({ level: "error", requestId, method: c.req.method, path: c.req.path, message: error instanceof Error ? error.message : String(error) }));
  return c.json({ ok: false, error: { code: "INTERNAL_ERROR", message: "Beklenmeyen bir sunucu hatası oluştu.", requestId } }, 500);
});

export default shell;
