// @ts-nocheck
import { handleMailLiveIngress } from "./mail-live-ingress.ts";
import { consumeMailLiveQueue, mailLiveRuntimeConfigured } from "./mail-live-engine.ts";
import { renewDueMailLiveSubscriptions, setupMailLiveSubscription } from "./mail-live-subscriptions.ts";
import { Hono } from "hono";
import { cors } from "hono/cors";
import base from "./main-entry-mail";
import { getAuthenticatedUser } from "./auth-cloud";
import { registerSecurityCenterRoutes } from "./security-center-cloud";
import { registerSecurityCenterLoginRoutes } from "./security-center-login-cloud";
import { requireOwnerSecurityApp } from "./owner-security-device-guard";
import { registerErpCommandGatewayRoutes } from "./erp-command-gateway";
import { registerAiPlatformAccessRoutes } from "./ai-platform-access";
import { registerUiDialogLayoutRoutes } from "./ui-dialog-layout-cloud";
import { runSecurityWorkspaceReminderSweep } from "./auth-security-mobile-control";
import { runFileHubCloudScheduledSync, runFileHubLiveDelta, loadFileHubLiveSubscription } from "./file-hub-cloud-oauth";
import { handleFileHubLiveIngress, processFileHubWake, setupFileHubLiveSubscription, renewDueFileHubLiveSubscription, fileHubLiveConfigured } from "./file-hub-live-events.ts";
import { runScheduledDesignAiReview } from "./desen-workflow";
import { runMicrosoftMailScheduledSync, loadMicrosoftMailLiveRequest } from "./mail-microsoft-graph";
import { runGmailMailScheduledSync, loadGmailMailLiveRequest } from "./mail-google-gmail";
import { runFileHubAccountingDocumentIntake } from "./file-hub-accounting-intake.ts";
import { retryPhysicalOperations } from "./accounting-physical-journal";

type Env = { Bindings: Cloudflare.Env };

const LIVE_ORIGINS = new Set(["https://kyerp.net", "https://www.kyerp.net", "https://security.kyerp.net"]);
const LOCAL = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{2,5})?$/i;
const PREVIEW = /^https:\/\/(?:[a-z0-9-]+\.)?ky-erp-frontend\.pages\.dev$/i;
const allowedOrigin = (origin: string) => LIVE_ORIGINS.has(origin) || LOCAL.test(origin) || PREVIEW.test(origin) ? origin : undefined;
const roleCode = (value: unknown) => String(value || "").trim().toUpperCase().replace(/İ/g, "I");
const commonCors = cors({
  origin: allowedOrigin,
  allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
  allowHeaders: ["Accept", "Authorization", "Content-Type", "X-KYERP-Tenant-Slug", "X-KYERP-Device", "X-KYERP-AI-Platform"],
  exposeHeaders: ["Content-Length", "Content-Type", "ETag", "X-Request-Id"],
  maxAge: 86400,
  credentials: true,
});

// main.ts disindan calisan AI / UI / Guvenlik rotalarinda da PERSONNEL kapsam kilidi.
const denyPersonnelOutsidePortal = async (c: any, next: any) => {
  if (c.req.method === "OPTIONS") return next();
  const user = await getAuthenticatedUser(c);
  if (!user) return next();
  const direct = roleCode(user.role) === "PERSONNEL";
  let linked = false;
  try {
    const schema = await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ky_employee_portal_accounts' LIMIT 1").first();
    if (schema?.name) linked = Boolean(await c.env.DB.prepare("SELECT id FROM ky_employee_portal_accounts WHERE auth_user_id=? LIMIT 1").bind(user.id).first());
  } catch (error) {
    if (direct) return c.json({ok:false,error:{code:"PERSONNEL_SCOPE_CHECK_FAILED",message:"Personel erisim siniri dogrulanamadi."}},503);
    console.error("PERSONNEL_ENTRY_GUARD",error);
  }
  if (direct || linked) return c.json({ok:false,error:{code:"PERSONNEL_SCOPE_ONLY",message:"Personel hesabi sadece oz servis ekranini kullanabilir."}},403);
  return next();
};

const command = new Hono<Env>();
command.use("/api/*", denyPersonnelOutsidePortal);
command.use("/api/ai/*", commonCors);
command.use("/api/admin/users/*", commonCors);
registerErpCommandGatewayRoutes(command);
registerAiPlatformAccessRoutes(command);

const ui = new Hono<Env>();
ui.use("/api/*", denyPersonnelOutsidePortal);
ui.use("/api/ui/dialog-layouts/*", commonCors);
registerUiDialogLayoutRoutes(ui);
ui.onError((error, c) => {
  const requestId = crypto.randomUUID();
  console.error(JSON.stringify({ code: "UI_DIALOG_LAYOUT_FAILED", requestId, message: error instanceof Error ? error.message : String(error) }));
  return c.json({ ok: false, error: { code: "UI_DIALOG_LAYOUT_FAILED", message: "Pencere ölçüsü işlemi tamamlanamadı.", requestId } }, 500);
});

const security = new Hono<Env>();
security.use("/api/*", denyPersonnelOutsidePortal);
security.use("/api/security-center/*", cors({
  origin: allowedOrigin,
  allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
  allowHeaders: [
    "Accept", "Authorization", "Content-Type", "X-KYERP-Tenant-Slug", "X-KYERP-Device",
    "X-KYERP-Owner-App", "X-KYERP-Push-Device", "X-KYERP-Push-Token",
    "X-KYERP-Security-Timestamp", "X-KYERP-Security-Signature", "X-KYERP-Security-App-Version",
  ],
  exposeHeaders: ["Content-Length", "Content-Type", "ETag", "X-Request-Id"],
  maxAge: 86400,
  credentials: true,
}));

// Owner Security PWA, normal Security Center'dan farklı olarak iki bağımsız kanıt ister:
// 1) asıl Süper Yönetici bearer oturumu, 2) aynı hesaba bağlı KY Güvenlik cihazının P-256 imzası.
security.use("/api/security-center/*", async (c, next) => {
  if (c.req.method === "OPTIONS") return next();
  if (String(c.req.header("X-KYERP-Owner-App") || "") !== "1") return next();
  const gate = await requireOwnerSecurityApp(c);
  if (!gate.ok) return gate.response;
  return next();
});

// main.ts içindeki DENETIM fail-closed sınırı security wrapper tarafından bypass edilmemeli.
// DENETIM yalnız İK audit/PDKS read-only rotalarını görebilir; Güvenlik Merkezi görünmez.
security.use("/api/security-center/*", async (c, next) => {
  if (c.req.method === "OPTIONS") return next();
  const current = await getAuthenticatedUser(c);
  if (current && roleCode(current.role) === "DENETIM") {
    return c.json({ ok: false, error: { code: "NOT_FOUND", message: "Endpoint bulunamadı." } }, 404);
  }
  return next();
});

// Explicit owner-device setup only; this route never grants account scope.
security.post("/api/security-center/mail-live/setup",async c=>{
  if(c.env.MAIL_LIVE_SETUP_ENABLED!=="1"||!mailLiveRuntimeConfigured(c.env))return c.json({ok:false,error:{code:"LIVE_SETUP_DISABLED",message:"Mail Live kurulum kapısı kapalı."}},503);
  const gate=await requireOwnerSecurityApp(c);if(!gate.ok)return gate.response;
  const body=await c.req.json().catch(()=>null);
  if(!body||typeof body!=="object"||body.confirmation!=="APPROVED_ACCOUNT_LIVE_SUBSCRIPTION"||typeof body.mainCompanySlug!=="string"||typeof body.accountId!=="string"||typeof body.accountLabel!=="string"||body.mainCompanySlug.length>128||body.accountId.length>128)return c.json({ok:false,error:{code:"LIVE_SETUP_INPUT_INVALID",message:"Firma, hesap ve açık kurulum onayı gereklidir."}},422);
  try{
    const result=await setupMailLiveSubscription(c.env,body.mainCompanySlug,body.accountId,body.accountLabel,loadMailLiveProvider);
    return c.json({ok:true,data:result},201);
  }catch{
    return c.json({ok:false,error:{code:"LIVE_SETUP_REVIEW",message:"Kurulum doğrulanamadı. Abonelik kaydını inceleyin; otomatik tekrar oluşturulmadı."}},409);
  }
});
security.post("/api/security-center/file-hub-live/setup",async c=>{
  if(c.env.FILE_HUB_LIVE_SETUP_ENABLED!=="1"||!fileHubLiveConfigured(c.env))return c.json({ok:false,error:{code:"FILE_LIVE_SETUP_DISABLED"}},503);
  const gate=await requireOwnerSecurityApp(c);if(!gate.ok)return gate.response;
  const body=await c.req.json().catch(()=>null);
  if(!body||body.confirmation!=="APPROVED_STORAGE_LIVE_SUBSCRIPTION"||typeof body.mainCompanySlug!=="string"||typeof body.connectionId!=="string")return c.json({ok:false,error:{code:"FILE_LIVE_SETUP_INPUT_INVALID"}},422);
  try{return c.json({ok:true,data:await setupFileHubLiveSubscription(c.env,body.mainCompanySlug,body.connectionId,loadFileHubLiveSubscription)},201);}
  catch{return c.json({ok:false,error:{code:"FILE_LIVE_SETUP_REVIEW"}},409);}
});
registerSecurityCenterRoutes(security);
registerSecurityCenterLoginRoutes(security);
security.onError((error, c) => {
  const requestId = crypto.randomUUID();
  console.error(JSON.stringify({ code: "SECURITY_CENTER_REQUEST_FAILED", requestId, message: error instanceof Error ? error.message : String(error) }));
  return c.json({ ok: false, error: { code: "SECURITY_CENTER_REQUEST_FAILED", message: "Güvenlik Merkezi işlemi tamamlanamadı.", requestId } }, 500);
});

const loadMailLiveProvider=(env,account)=>account.provider==="GMAIL"||account.provider_type==="GMAIL"?loadGmailMailLiveRequest(env,account):loadMicrosoftMailLiveRequest(env,account);

export default {
  async queue(batch,env){
    if(batch.queue==="ky-mail-live-wakes-dlq"){
      // Preserve exhausted work for operator review instead of silently dropping
      // it or automatically replaying a potentially ambiguous provider result.
      for(const item of batch.messages){
        try{
          const fileId=item.body?.fileWakeId,mailId=item.body?.wakeId;
          if(typeof fileId==="string"&&/^[a-f0-9]{64}$/.test(fileId)){
            await env.DB.prepare("UPDATE file_hub_live_wakes SET state='REVIEW' WHERE wake_id=? AND state='PENDING'").bind(fileId).run();
          }else if(typeof mailId==="string"&&/^[a-f0-9]{64}$/.test(mailId)){
            await env.DB.prepare("UPDATE mail_live_provider_wakes SET state='REVIEW' WHERE wake_id=? AND state='PENDING'").bind(mailId).run();
          }
          item.ack();
        }catch{item.retry({delaySeconds:60});}
      }
      return;
    }
    if(batch.queue!=="ky-mail-live-wakes")throw Error("LIVE_QUEUE_UNEXPECTED");
    for(const [i,item] of batch.messages.entries()){
      if(i>0){item.retry({delaySeconds:10});continue;}
      if(item.body?.fileWakeId){
        try{const state=await processFileHubWake(env,item.body.fileWakeId,runFileHubLiveDelta);if(state==="CONTINUE")await env.MAIL_LIVE_WAKE_QUEUE.send(item.body);item.ack();}catch{item.retry({delaySeconds:30});}
      }else await consumeMailLiveQueue({queue:batch.queue,messages:[item]},env,loadMailLiveProvider);
    }
  },
  async scheduled(_controller: ScheduledController, env: Cloudflare.Env, ctx: ExecutionContext) {
    // Single D1 resource window: never launch six competing maintenance jobs.
    // Each task still runs every existing cron tick and catches its own error.
    ctx.waitUntil((async()=>{
      await runFileHubCloudScheduledSync(env).catch(()=>console.error("FILE_HUB_CLOUD_CRON_FAILED"));
      await runFileHubAccountingDocumentIntake(env).catch(()=>console.error("ACCOUNTING_FILE_HUB_INTAKE_FAILED"));
      await retryPhysicalOperations(env).then(result=>{
        if(result.processed || result.status!=="OK")console.log(JSON.stringify({
          code:"ACCOUNTING_PHYSICAL_RECOVERY",status:result.status,
          processed:result.processed,recovered:result.recovered||0,
          errors:result.errors||0,review:result.review||0,
        }));
      }).catch(()=>console.error("ACCOUNTING_PHYSICAL_RECOVERY_FAILED"));
      await runSecurityWorkspaceReminderSweep(env).catch(()=>console.error("SECURITY_REMINDER_CRON_FAILED"));
      await runMicrosoftMailScheduledSync(env).catch(()=>console.error("MICROSOFT_MAIL_SCHEDULED_SYNC_FAILED"));
      await runGmailMailScheduledSync(env).catch(()=>console.error("GMAIL_MAIL_SCHEDULED_SYNC_FAILED"));
      // Subscription expiry maintenance only; no new mailbox polling.
      await renewDueMailLiveSubscriptions(env,loadMailLiveProvider).catch(()=>console.error("MAIL_LIVE_RENEW_FAILED"));
      await renewDueFileHubLiveSubscription(env,loadFileHubLiveSubscription).catch(()=>console.error("FILE_HUB_LIVE_RENEW_FAILED"));
      // Existing cron; accounting/mail get their turn first. Bounded advisory AI only.
      await runScheduledDesignAiReview(env,_controller.scheduledTime).catch(()=>console.error("DESEN_AI_REVIEW_FAILED"));
    })());
  },
  async fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext) {
    const path = new URL(request.url).pathname;
    if(path==="/api/file-hub-live/webhooks/google"||path==="/api/file-hub-live/webhooks/microsoft")return handleFileHubLiveIngress(request,env);
    if(path==="/api/mail-live/webhooks/gmail"||path==="/api/mail-live/webhooks/microsoft"){
      if(!mailLiveRuntimeConfigured(env))return new Response(null,{status:404,headers:{"Cache-Control":"no-store"}});
      return handleMailLiveIngress(request,env,Date.now(),fetch,wakeId=>env.MAIL_LIVE_WAKE_QUEUE.send({wakeId}));
    }
    if (path === "/api/ai/command" || path.startsWith("/api/ai/command/") || path === "/api/ai/platform-access" || path.startsWith("/api/ai/platform-access/") || /^\/api\/admin\/users\/[^/]+\/ai-platform-access$/.test(path)) return command.fetch(request, env, ctx);
    if (path.startsWith("/api/ui/dialog-layouts/")) return ui.fetch(request, env, ctx);
    if (path === "/api/security-center" || path.startsWith("/api/security-center/")) {
      return security.fetch(request, env, ctx);
    }
    return base.fetch(request, env, ctx);
  },
};
