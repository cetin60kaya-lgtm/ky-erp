import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../..");
const worker = (name: string) => readFileSync(resolve(here, name), "utf8");
const repoFile = (name: string) => readFileSync(resolve(root, name), "utf8");

const push = worker("auth-push-cloud.ts");
const securityCore = worker("auth-security-core.ts");
const securityRuntime = `${push}\n${securityCore}`;
const policy = worker("auth-policy-cloud.ts");
const main = worker("main.ts");
const mailEntry = worker("main-entry-mail.ts");
const login = repoFile("APP/app/ky-erp-frontend/src/pages/LoginPage.jsx");
const authContext = repoFile("APP/app/ky-erp-frontend/src/context/AuthContext.jsx");
const serviceWorker = repoFile("APP/app/ky-erp-frontend/public/kyerp-push-sw.js");
const frontendMain = repoFile("APP/app/ky-erp-frontend/src/main.jsx");
const companySettings = repoFile("APP/app/ky-erp-frontend/src/pages/admin/AdminCompanySettings.jsx");
const phoneSetup = repoFile("APP/app/ky-erp-frontend/src/components/shell/PhoneApprovalSetup.jsx");
const phoneDeviceSetup = repoFile("APP/app/ky-erp-frontend/src/components/shell/PhoneApprovalDeviceSetup.jsx");
const phoneInbox = repoFile("APP/app/ky-erp-frontend/src/components/shell/PhoneApprovalInboxBridge.jsx");
const securityApp = repoFile("APP/app/ky-erp-frontend/public/guvenlik/app.js");
const securityHtml = repoFile("APP/app/ky-erp-frontend/public/guvenlik/index.html");
const securityWorker = repoFile("APP/app/ky-erp-frontend/public/guvenlik/sw.js");
const securityManifest = repoFile("APP/app/ky-erp-frontend/public/guvenlik/manifest.webmanifest");

test("phone approval uses existing tenant json_store and needs no new production migration", () => {
  assert.match(securityRuntime, /AUTH_PUSH_DEVICE/);
  assert.match(securityRuntime, /AUTH_PHONE_LOGIN/);
  assert.match(securityRuntime, /AUTH_COMPANY_LOGIN_APPROVAL/);
  assert.match(securityCore, /FROM json_store/);
  assert.match(securityCore, /INSERT INTO json_store/);
  assert.match(securityCore, /tableExists\(c, "json_store"\)/);
  assert.match(securityCore, /if \(!\(await tableExists\(c, "json_store"\)\)\) return \[\]/);
  assert.doesNotMatch(securityRuntime, /CREATE TABLE|ALTER TABLE|DROP TABLE/i);
});

test("security-app enrollment requires password step-up, stores token hash and retires legacy browser enrollment", () => {
  assert.match(push, /compare\(password, text\(user\.password_hash\)\)/);
  assert.match(push, /deviceTokenHash/);
  assert.match(push, /await sha256\(deviceToken\)/);
  assert.doesNotMatch(push, /device_token\s+TEXT/i);
  assert.doesNotMatch(push, /p256dhKey|authKey/);
  assert.match(push, /PUSH_ENDPOINT_ALREADY_BOUND/);
  assert.match(push, /LEGACY_PHONE_APPROVAL_RETIRED/);
  assert.match(push, /securityAppUrl: "https:\/\/security\.kyerp\.net\/guvenlik\/"/);
});

test("VAPID signing key stays server-side and push uses standard VAPID authorization", () => {
  assert.match(securityCore, /VAPID_P256_KEYPAIR_V1/);
  assert.match(securityCore, /auth_system_secrets/);
  assert.match(securityCore, /ECDSA/);
  assert.match(securityCore, /namedCurve: "P-256"/);
  assert.match(securityCore, /Authorization: `vapid t=/);
  assert.match(securityCore, /vapid t=/);
});

test("phone approval is primary while Authenticator remains an explicit fallback", () => {
  assert.match(policy, /startPhoneApprovalChallenge/);
  assert.match(policy, /PHONE_APPROVAL_PENDING/);
  assert.match(push, /matchNumber/);
  assert.match(login, /auth-match-number/);
  assert.match(policy, /phone-approval\/:id\/fallback/);
  assert.match(policy, /skipPhone: true/);
  assert.match(login, /Telefonunuza bildirim gönderildi/);
  assert.match(login, /Authenticator yalnız isteğe bağlı yedek yöntemdir/);
  assert.match(login, /switchToAuthenticator\("AUTHENTICATOR"\)/);
  assert.match(login, /<small>Google \/ Microsoft<\/small>/);
  assert.match(authContext, /useAuthenticatorFallback/);
});

test("company owner approvals stay company-scoped while system approvals require the verified application-owner phone", () => {
  assert.match(push, /ownerControlAuthorized/);
  assert.match(push, /companyApprover/);
  assert.match(push, /isSuper\(actor\.role\).*ownerControlAuthorized/);
  assert.match(push, /isCompanyAdmin\(actor\.role\)/);
  assert.match(push, /managerApprovalEnabled: ownerControlAuthorized \|\| isCompanyAdmin\(role\)/);
  assert.match(push, /activeDevicesForUser/);
  assert.match(push, /SESSION_MANAGER_PUSH_DISPATCHED/);
  assert.match(push, /SECURITY_APPROVAL_KINDS\.SESSION/);
  assert.match(policy, /notifySessionApproval/);
  assert.match(policy, /SESSION_TRUST_PENDING_WRITE/);
  assert.match(policy, /status: "PENDING"/);
});
test("dedicated Security app owns signed API calls while the service worker is push transport only", () => {
  assert.match(main, /X-KYERP-Push-Device/);
  assert.match(main, /X-KYERP-Push-Token/);
  assert.match(mailEntry, /X-KYERP-Push-Device/);
  assert.match(mailEntry, /X-KYERP-Push-Token/);
  assert.match(mailEntry, /X-KYERP-Security-Timestamp/);
  assert.match(mailEntry, /X-KYERP-Security-Signature/);
  assert.match(frontendMain, /retireLegacyPhoneApprovalWorker/);
  assert.doesNotMatch(frontendMain, /PhoneApprovalInboxBridge/);
  assert.match(serviceWorker, /registration\.unregister/);
  assert.doesNotMatch(serviceWorker, /auth\/push\/device\/decision/);
  assert.doesNotMatch(securityWorker, /API_BASE|deviceFetch|signDeviceAuth|X-KYERP-Push-Device|X-KYERP-Push-Token/);
  assert.match(securityApp, /X-KYERP-Push-Device/);
  assert.match(securityApp, /X-KYERP-Push-Token/);
  assert.match(securityWorker, /const TAG="kyerp-security-approval"/);
  assert.match(securityWorker, /tag:TAG/);
  assert.match(securityWorker, /renotify:true/);
  assert.doesNotMatch(securityWorker, /action:"approve"/);
  assert.doesNotMatch(securityWorker, /action:"deny"/);
});

test("authenticated shell creates one-time security-app enrollment while password step-up happens on the phone", () => {
  assert.match(phoneSetup, /PhoneApprovalDeviceSetup/);
  assert.match(phoneDeviceSetup, /security-enrollment\/start/);
  assert.match(phoneDeviceSetup, /KY G\u00fcvenlik A\u00e7/);
  assert.match(phoneDeviceSetup, /security\.kyerp\.net\/guvenlik/);
  assert.match(push, /security-enrollment\/complete/);
  assert.match(push, /compare\(password, text\(user\.password_hash\)\)/);
  assert.match(securityRuntime, /AUTH_PUSH_SECURITY_ENROLLMENT/);
  assert.match(securityApp, /security-enrollment\/complete/);
  assert.match(securityHtml, /autocomplete="current-password"/);
});

test("dedicated iPhone and Android security app opens the app for approval instead of relying on notification action buttons", () => {
  assert.match(securityManifest, /"name": "KY ERP PRO/);
  assert.match(securityManifest, /"id": "\/guvenlik\/"/);
  assert.match(securityManifest, /"start_url": "\/guvenlik\/"/);
  assert.match(securityManifest, /"scope": "\/guvenlik\/"/);
  assert.match(securityWorker, /notificationclick/);
  assert.match(securityWorker, /focusOrOpen/);
  assert.doesNotMatch(securityWorker, /action:"approve"/);
  assert.doesNotMatch(securityWorker, /action:"deny"/);
  assert.match(securityApp, /navigator\.credentials\.create/);
  assert.match(securityApp, /navigator\.credentials\.get/);
  assert.match(securityApp, /userVerification:"required"/);
  assert.match(phoneDeviceSetup, /Ana Ekrana Ekle/);
});

test("json_store phone challenge uses camelCase while legacy manager approval stays SQL snake_case", () => {
  assert.match(policy, /phoneApprovalExpiresAt: approval\.expiresAt/);
  assert.match(policy, /approval\.consumedAt/);
  assert.match(policy, /approval\.userId/);
  assert.match(policy, /deviceLabel: approval\.deviceLabel/);
  assert.match(policy, /userAgent: approval\.userAgent/);
  assert.match(policy, /ipAddress: approval\.ipAddress/);
  assert.doesNotMatch(policy, /phoneApprovalExpiresAt: approval\.expires_at/);
  assert.match(policy, /approvalExpiresAt: approval\.expires_at/);
  assert.match(policy, /approval\.consumed_at/);
  assert.match(policy, /approval\.user_id/);
});

test("legacy direct MFA reset remains fail-closed", () => {
  assert.match(main, /MFA_REAUTH_REQUIRED/);
  assert.match(main, /reset-mfa/);
});

test("push approval hides raw browser ids and uses Android friendly device labels", () => {
  assert.match(push, /function friendlyDeviceLabel/);
  assert.match(push, /Android telefon/);
  assert.match(push, /Android tablet/);
  assert.match(push, /friendlyDeviceLabel\(current\.deviceLabel, current\.userAgent\)/);
  assert.match(push, /friendlyDeviceLabel\(row\.device_label, row\.user_agent\)/);
  assert.match(securityWorker, /vibrate:\[220,90,220\]/);
  assert.match(push, /supersedeOlderSelfChallenges/);
  assert.match(push, /SUPERSEDED/);
  assert.match(policy, /PHONE_APPROVAL_SUPERSEDED/);
});

test("phone approval keeps one latest self request, one visible notification and serialized status checks", () => {
  assert.match(push, /latestSelfPendingByUser = new Map/);
  assert.match(push, /dedupeKey: `self:/);
  assert.match(push, /idempotent: true/);
  assert.match(serviceWorker, /registration\.unregister/);
  assert.match(securityWorker, /const TAG="kyerp-security-approval"/);
  assert.match(securityWorker, /tag:TAG/);
  assert.match(securityWorker, /renotify:true/);
  assert.doesNotMatch(securityWorker, /kyerp-result-/);
  assert.match(securityApp, /createSigningKey/);
  assert.match(securityApp, /signDecision/);
  assert.match(securityApp, /navigator\.credentials\.get/);
  assert.match(login, /phoneApprovalCheckRef/);
  assert.match(login, /state\.busy \|\| state\.settled/);
});

test("phone approval can resend the same challenge without creating a second request", () => {
  assert.match(push, /resendPhoneApprovalChallenge/);
  assert.match(policy, /phone-approval\/:id\/resend/);
  assert.match(policy, /PHONE_APPROVAL_DEVICE_OFFLINE/);
});

test("KY Security short code stays tied to the same pending phone challenge", () => {
  assert.match(push, /auth\/push\/device\/login-code/);
  assert.match(policy, /phone-approval\/:id\/code/);
  assert.match(policy, /SECURITY_LOGIN_CODE_EXPIRED/);
  assert.match(authContext, /verifyPhoneApprovalCode/);
  assert.doesNotMatch(login, /KY Güvenlik Giriş Kodu/);
  assert.match(securityApp, /generateLoginCode/);
});

test("trusted Security device keeps phone approval pending when push delivery is temporarily unavailable", () => {
  assert.match(push, /PHONE_LOGIN_APPROVAL_PUSH_DEFERRED/);
  assert.match(push, /pushDelivered: sent > 0/);
  assert.match(push, /Bildirim kanalı geçici olarak yanıt vermedi/);
});


test("KY Security background refresh keeps the rendered account stable and queues a trailing refresh",()=>{
  assert.match(securityApp,/queueTrailingRefresh/);
  assert.match(securityApp,/refreshState\(\{background:true,trailing:true\}\)/);
  assert.match(securityApp,/if\(refreshState\.running\)\{if\(background\)queueTrailingRefresh\(\);return;\}/);
  assert.doesNotMatch(securityApp,/renderAccount\(null,device\)/);
  assert.match(securityHtml,/data-tab="approvals"[^>]*>Onaylar/);
  assert.doesNotMatch(securityHtml,/data-tab="approvals" data-system-only/);
});

test("approved Security phone never re-enrolls just because Web Push rotates",()=>{
  assert.match(securityApp,/Onaylı cihaz · Telefon onayı hazır/);
  assert.match(securityApp,/Sessizce yenileniyor/);
  assert.match(securityApp,/repairConnection\(\{automatic:true\}\)/);
  assert.match(securityApp,/if\(repaired\)await refreshState\(\{skipAutoRepair:true\}\)/);
});
test("phone approval is attempted before legacy Authenticator migration",()=>{
  const phoneIndex=policy.indexOf("startPhoneApprovalChallenge(c, refreshed || user, source)");
  const legacyIndex=policy.indexOf("POLICY_MFA_LEGACY_REQUIRED");
  assert.ok(phoneIndex >= 0);
  assert.ok(legacyIndex >= 0);
  assert.ok(phoneIndex < legacyIndex);
});


test("Security PWA is push/foreground driven and critical actions share the signed approval queue", () => {
  assert.doesNotMatch(securityApp, /setInterval\(\(\)=>\{if\(document\.visibilityState===?"visible".*15000/);
  assert.match(securityApp, /refreshPending\(health\.items\)/);
  assert.match(push, /SECURITY_APPROVAL_KINDS\.CRITICAL_ACTION/);
  assert.match(push, /ACTION_SCOPE/);
  assert.match(push, /SECURITY_ACTION_APPROVED/);
  assert.match(push, /SECURITY_ACTION_DENIED/);
});


test("phone-approved sessions are verified without permanently trusting the browser",()=>{
  assert.match(policy,/SESSION_VERIFIED_BY_PHONE_LOGIN/);
  assert.match(policy,/status: "VERIFIED"/);
  assert.match(policy,/phoneApprovalId: approval\.id/);
  assert.match(policy,/securityDeviceId: approval\.decidedByDeviceId/);
});


test("approved phone decision clears the Android notification immediately",()=>{
  assert.match(securityApp,/async function closeApprovalNotifications/);
  assert.match(securityApp,/getRegistrations/);
  assert.match(securityApp,/getNotifications\(\)/);
  assert.match(securityApp,/openApproval/);
  assert.match(securityApp,/await finalizeApprovalNotification\(decision\);const kind=/);
});


test("Security PWA opens approvals first and foregrounds only newly arriving requests",()=>{
  assert.match(securityApp,/renderInstall\(\);showTab\("approvals"\)/);
  assert.match(securityApp,/manualTabSelection/);
  assert.match(securityApp,/pendingSignature/);
  assert.match(securityApp,/hasNewPending/);
  assert.match(securityApp,/showTab\("approvals"\)/);
  assert.match(securityApp,/showTab\(button\.dataset\.tab,\{user:true\}\)/);
  assert.match(securityHtml,/data-tab="approvals" class="active"/);
  assert.match(securityHtml,/id="approvalsTab" class="security-tab-panel"/);
});

test("phone approval polling never clears a partially typed KY Security code",()=>{
  assert.match(login,/function applyResponse\(response, options = \{\}\)/);
  assert.match(login,/if \(!options\.preserveCode\) setCode\(""\)/);
  assert.match(login,/if \(nextStage === "PHONE_APPROVAL_PENDING"\) \{[\s\S]*?return;/);
  assert.match(login,/aria-label="KY Güvenlik 6 haneli giriş kodu"/);
});


test("system and company observer phones receive both initial and resend phone approval wake attempts",()=>{
  assert.match(push,/observerCandidates = await approvalObserverDevices/);
  assert.match(push,/observerNotifiedDevices/);
  assert.match(push,/selfNotifiedDevices/);
  assert.match(push,/PHONE_LOGIN_APPROVAL_RESENT/);
  assert.match(push,/const targetUser = await userRow\(c, text\(approval\.userId\)\)/);
  assert.match(push,/observerSent = await sendWakeMany\(c, observerDevices\)/);
});

test("Security PWA continuously foreground-syncs pending approvals and repairs rotated push subscriptions",()=>{
  assert.match(push,/\/api\/auth\/push\/device\/subscription/);
  assert.match(push,/SECURITY_PUSH_SUBSCRIPTION_SYNCED/);
  assert.match(securityApp,/async function syncPushChannel/);
  assert.match(securityApp,/pushEndpoint:String\(subscription\.endpoint/);
  assert.match(securityApp,/refreshPending\(\)\.catch/);
  assert.match(securityApp,/pendingPollTimer=setInterval/);
  assert.match(securityApp,/2500/);
  assert.match(securityWorker,/broadcast\("KYERP_SECURITY_PUSH_WAKE"\).*showNotification/s);
  assert.match(securityWorker,/renotify:true/);
  assert.match(securityWorker,/silent:false/);
});

test("slow Web Push is detached only after the same phone challenge is persisted", () => {
  const section = push.slice(push.indexOf("export async function startPhoneApprovalChallenge"), push.indexOf("export async function phoneApprovalFromRequest"));
  assert.ok(section.indexOf("await storePut(c, PHONE_SCOPE") < section.indexOf("executionCtx.waitUntil"));
  assert.match(section, /pushDeliveryPending: true/);
  assert.match(section, /pushDelivered: sent > 0/);
  assert.match(securityCore, /signal: AbortSignal\.timeout\(5000\)/);
  assert.match(login, /flow\.pushDeliveryPending \? "Telefon onayı hazır"/);
});
test("phone status, code, resend and fallback share an exclusive approval action", () => {
  const reliability = repoFile("APP/app/ky-erp-frontend/src/lib/authApprovalReliability.js");
  assert.match(authContext, /runAuthOnce\(`PHONE-STATUS:\$\{phoneApprovalId\}`/);
  assert.match(login, /state\.busy \|\| state\.settled \|\| state\.actionBusy/);
  assert.match(login, /state\.pollDone = new Promise/);
  assert.match(login, /state\.pollDone = null;\s*finishPoll\(\);/);
  assert.match(reliability, /state\.actionBusy = true/);
  assert.match(reliability, /if \(state\.pollDone\) await state\.pollDone/);
  assert.match(reliability, /if \(isCurrent\(\)\) return true/);
  for (const [start,end] of [["resendPhoneApprovalNotification","handleSecurityLoginCode"],["handleSecurityLoginCode","switchToAuthenticator"],["switchToAuthenticator","refreshApproval"]]) {
    const action = login.slice(login.indexOf("async function "+start),login.indexOf("async function "+end));
    assert.match(action,/await beginPhoneAction\(state, isCurrent\)/);
    assert.match(action,/state\.actionBusy = false/);
  }
  assert.match(login, /await refreshPhoneApproval\(\);/);
  assert.match(login, /if \(!isCurrent\(\) \|\| !response\) return;/);
  assert.match(policy, /approval\.status === "APPROVED" && !approval\.consumedAt/);
});

test("late push delivery cannot restore an old device or overwrite a rotated endpoint", () => {
  const outcome = securityCore.slice(securityCore.indexOf("async function recordSecurityPushOutcome"), securityCore.indexOf("export async function sendSecurityWake(c"));
  assert.match(outcome, /trustedDeviceIsRetired\(current\) \|\| current\.isActive === false/);
  assert.match(outcome, /text\(current\.deviceTokenHash\) !== text\(sentDevice\.deviceTokenHash\)/);
  assert.match(outcome, /pushEndpointOf\(current\) !== pushEndpointOf\(sentDevice\)/);
  assert.match(outcome, /WHERE id=\? AND scope=\? AND data=\?/);
  assert.doesNotMatch(outcome, /saveSecurityDevice\(/);
});
test("phone push delivery changes advisory fields only, not the decision or factor expiry", () => {
  const outcome = push.slice(push.indexOf("async function recordPhonePushDelivery"), push.indexOf("export async function startPhoneApprovalChallenge"));
  assert.match(outcome, /json_set\(data,'\$\.pushDeliveryState',\?,'\$\.pushDeliveryUpdatedAt',\?\)/);
  assert.match(outcome, /json_extract\(data,'\$\.status'\)='PENDING'/);
  assert.match(policy, /const pushDeliveryPending = delivery === "PENDING"/);
  assert.match(policy, /if \(!\(await cancelPhoneApproval\(c, approval\.id\)\)\)/);
});
