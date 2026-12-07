import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const read=path=>readFileSync(path,"utf8");
const staff=read("src/mobile/MobilePersonnel.jsx");
const mobile=read("src/mobile/MobileApp.jsx");
const login=read("src/mobile/MobileLogin.jsx");
const api=read("src/services/employeePortalApi.js");
const admin=read("src/pages/admin/AdminCompanyUsersPanel.jsx");
const panel=read("src/pages/admin/AdminCompanyPersonnelPanel.jsx");

test("mobile staff never renders manager navigation",()=>{
  assert.match(mobile,/if \(page === "personnel"\) \{\s*return personnel \? <MobilePersonnel \/> : <MobileLogin[^>]*personnelOnly/);
  assert.match(mobile,/if \(personnel && page !== "login"\) return <MobilePersonnel \/>/);
  assert.ok(mobile.indexOf('if (personnel && page !== "login")') < mobile.indexOf("const renderContent"));
  assert.match(mobile,/isPersonnelSession/);
  assert.match(login,/personnelMode/);
  assert.match(login,/turnstileToken/);
  assert.match(login,/employee-portal\/companies/);
});
test("staff only views own PDKS and leave; occupation form separated",()=>{
  assert.match(staff,/employee-portal\/me/);
  assert.match(staff,/employee-portal\/work/);
  assert.match(staff,/Kendi Bilgilerim/);
  assert.match(staff,/İş Formum/);
  assert.match(staff,/usedPreviousYear/);
  assert.doesNotMatch(staff,/mobileApiGet\(["']ik\/monthly/);
});
test("device public key registered while private key never exported",()=>{
  assert.match(api,/indexedDB\.open/);
  assert.match(api,/exportKey\("jwk",pair\.publicKey\)/);
  assert.doesNotMatch(api,/exportKey\("jwk",pair\.privateKey\)/);
  assert.match(api,/KYERP-EMP-DEVICE-V1/);
  assert.match(api,/X-KYERP-Employee-Signature/);
});
test("separate staff/account approval and safe production retries",()=>{
  assert.match(panel,/decideAccount/);
  assert.match(panel,/Hesabı Onayla/);
  assert.match(panel,/Cihazı Onayla/);
  assert.match(staff,/kyerp-personnel-production-pending/);
  assert.match(staff,/requestId/);
});
test("admin can revoke delegated device approvers and assign listed machines",()=>{
  assert.match(panel,/revokeApprover/);
  assert.match(panel,/Yetkiyi Geri Al/);
  assert.match(panel,/machines\.map/);
  assert.match(staff,/plannedDays/);
});
test("company users are separated from employee access",()=>{
  assert.match(admin,/AdminCompanyPersonnelPanel/);
  assert.match(panel,/employeeId:selected/);
  assert.match(panel,/workplaceEnabled/);
  assert.match(panel,/devices\/.*\/decision/);
});

const entry=read("src/main.jsx");
const staffSessions=read("src/mobile/personnelSession.js");
test("mobile path routes to real MobileApp instead of canonical desktop login",()=>{
  assert.ok(entry.includes("if (isMobileRoute) renderMobileHost().catch(renderFailure)"));
  assert.ok(entry.includes('import("./mobile/MobileApp.jsx")'));
  assert.ok(mobile.includes('clean === "/mobile/personel"'));
  assert.ok(mobile.includes("personnelOnly"));
});
test("personnel session stays separate from a logged-in administrator browser",()=>{
  assert.ok(login.includes("saveStaffSession(token,userObj)"));
  assert.ok(login.includes("personnelOnly"));
  assert.ok(api.includes("getStaffSession()?.token"));
  assert.ok(api.includes("getStaffSession()?.user"));
  assert.ok(staffSessions.includes("kyerp_personnel_auth_token"));
  assert.ok(staffSessions.includes("kyerp_personnel_auth_user"));
  assert.ok(staff.includes("clearStaffSession()"));
  assert.ok(login.includes("payload?.data?.token"));
});

test("manager decisions use the canonical ERP session and staff approval polling remains read-only",()=>{
 const viewer=read("src/mobile/DesignViewer.jsx");
 const manager=api.slice(api.indexOf("export async function managerPersonnelRequest"));
 assert.match(manager,/apiFetch\("\/employee-portal\/admin\//);
 assert.doesNotMatch(manager,/return personnelRequest\(/);
 assert.match(viewer,/personnelRequest\("employee-portal\/account",\{signal:controller.signal\}\)/);
 assert.match(viewer,/document.addEventListener\("visibilitychange",focus\)/);
 assert.match(panel,/managerPersonnelRequest\("pending"/);
});

test("DESEN device key survives retry and permission loss closes cached views",()=>{
 const viewer=read("src/mobile/DesignViewer.jsx");
 assert.match(api,/await storeKey\(keyOf\(account\),pending\)/);
 assert.match(api,/publicKeyJwk:pending.publicKeyJwk/);
 assert.match(viewer,/authorized&&!accessBlocked/);
 assert.match(viewer,/addEventListener\("offline",focus\)/);
 assert.match(panel,/Bağlantıyı Kaldır/);
});
