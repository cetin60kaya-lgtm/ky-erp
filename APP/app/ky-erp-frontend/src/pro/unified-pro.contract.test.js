import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const frontend=new URL("../../",import.meta.url);
const read=(p)=>readFileSync(new URL(p,frontend),"utf8");
const host=readFileSync(new URL("../../../../cloud/ky-erp-security-host/worker.js",import.meta.url),"utf8");
const preparer=readFileSync(new URL("../../../../cloud/ky-erp-security-host/prepare-assets.mjs",import.meta.url),"utf8");

test("one existing PWA ID, push channel and trusted-device database own the full PRO ERP",()=>{
 const manifest=JSON.parse(read("public/guvenlik/manifest.webmanifest"));
 const html=read("public/guvenlik/index.html");
 const pro=read("pro.html");
 assert.equal(manifest.id,"/guvenlik/");
 assert.equal(manifest.scope,"/guvenlik/");
 assert.equal(manifest.start_url,"/guvenlik/");
 assert.equal(manifest.short_name,"KY ERP PRO");
 assert.match(html,/href="\/guvenlik\/pro\/"/);
 assert.match(pro,/href="\/guvenlik\/manifest\.webmanifest"/);
 assert.doesNotMatch(pro,/href="\/manifest\.webmanifest"/);
 assert.match(read("public/guvenlik/app.js"),/DB_NAME="kyerp-security-fresh-v3"/);
 assert.match(read("public/guvenlik/app.js"),/CLIENT_VERSION="security-v4\.0"/);
 assert.match(read("public/guvenlik/sw.js"),/const APP_URL="\/guvenlik\/"/);
});

test("full canonical modules are compiled and served on the same Security Worker origin",()=>{
 const main=read("src/pro/main.jsx");
 const registry=read("src/app/moduleRegistry.js");
 const app=read("src/AppV3.jsx");
 assert.match(main,/import\("\.\.\/AppV3\.jsx"\)/);
 assert.match(main,/getModuleTabs/);
 assert.match(main,/module\.key,tab\[0\]/);
 assert.match(main,/useCanonicalModuleNavigation/);
 assert.match(main,/AuthProvider/);
 assert.match(main,/LoginPage/);
 assert.match(registry,/export function getModuleTabs/);
 assert.match(app,/pathForCanonicalModule\(window\.location\.pathname\)/);
 assert.match(app,/PRO_MOBILE_PREFIX="\/guvenlik\/pro"/);
 assert.match(host,/const PRO_PREFIX="\/guvenlik\/pro"/);
 assert.match(host,/PRO_PREFIX\+"\/index\.html"/);
 assert.match(preparer,/dist-security-pro/);
 assert.match(preparer,/join\(destination,"index\.html"\)/);
 assert.doesNotMatch(main,/<iframe/);
});

test("build gets a second ENTRY, not a second installable APP",()=>{
 const vite=read("vite.config.js");
 assert.match(vite,/KYERP_SECURITY_PRO_BUILD/);
 assert.match(vite,/\/guvenlik\/pro\//);
 assert.match(vite,/dist-security-pro/);
 assert.match(vite,/publicDir: unifiedProBuild\?false/);
 assert.match(read("pro.html"),/KY ERP PRO v4\.2\.1/);
 assert.match(read("public/guvenlik/index.html"),/KY ERP PRO v4\.2\.1/);
});

test("owner and restricted company roles use canonical module RBAC and no client-only elevation",()=>{
 const main=read("src/pro/main.jsx");
 assert.match(main,/OWNER_ROLES/);
 assert.match(main,/navigation\.visibleModules/);
 assert.match(main,/<AppV3 navigation=\{navigation\}/);
 assert.match(read("src/app/roleModuleNavigation.js"),/hasModule\(item\.permissionKey\)/);
 assert.doesNotMatch(main,/localStorage\.setItem\("role"|ownerControlAuthorized\s*=\s*true/);
 assert.match(read("src/context/AuthContext.jsx"),/MODULE_KEYS/);
 assert.match(read("src/AppV3.jsx"),/visibleModules/);
});

test("KY ERP PRO signed critical approvals stay on the trusted phone",()=>{
 const client=read("src/pro/SecurityCenter.jsx");
 const signer=read("src/pro/securityDevice.js");
 assert.match(client,/auth\/security-actions\/device\/pending/);
 assert.match(client,/decideTrustedSecurityAction/);
 assert.match(client,/PIN ile Onayla/);
 assert.match(signer,/KYERP-DECISION-V1/);
 assert.match(signer,/SECURITY_ACTION/);
 assert.match(signer,/criticalRoute/);
 assert.doesNotMatch(signer,/localStorage\.setItem/);
});
test("KY ERP PRO shares the company selector with canonical workspace",()=>{
 const main=read("src/pro/main.jsx");
 assert.match(main,/<ActiveCompanyProvider><ProApplicationContent\/><\/ActiveCompanyProvider>/);
 assert.match(main,/getVisibleModuleTabs/);
 assert.match(main,/setActiveCompanySlug/);
 assert.match(main,/history\.pushState/);
});

test("push notifications never navigate away from an in-progress ERP form",()=>{
 const main=read("src/pro/main.jsx");
 const center=read("src/pro/SecurityCenter.jsx");
 assert.match(main,/setSecurityWakePending\(true\)/);
 assert.match(main,/securityPending=\{securityWakePending\}/);
 assert.match(center,/KYERP_SECURITY_PUSH_WAKE/);
 assert.doesNotMatch(main,/const onPush=\(event\)=>\{if\(event\.data\?\.type==="KYERP_SECURITY_PUSH_WAKE"\)setSecurityOpen\(true\)/);
});

test("PRO owner firm center reuses protected company, user, permission and audit services",()=>{
 const main=read("src/pro/main.jsx");
 const center=read("src/pro/ProCompanyCenter.jsx");
 const service=read("src/services/securityCenterApi.js");
 const worker=read("../../cloud/ky-erp-api/src/security-center-cloud.ts");
 assert.match(main,/import ProCompanyCenter from".\/ProCompanyCenter"/);
 assert.match(main,/companyOpen&&owner\?<ProCompanyCenter/);
 assert.match(main,/onOpenModule=\{openCompanyModule\}/);
 assert.match(center,/OWNER_ROLES\.has/);
 assert.match(center,/getMainCompanies/);
 assert.match(center,/listUsers/);
 assert.match(center,/getUserPermissions/);
 assert.match(center,/listSecurityCenterAudit\(100, selectedSlug\)/);
 assert.match(center,/permissionLoading/);
 assert.match(center,/companySelected/);
 assert.match(service,/companySlug \? \{ companySlug \}/);
 assert.match(worker,/const companySlug = text\(c\.req\.query\("companySlug"\)\)/);
 assert.match(worker,/scope\.type !== "SYSTEM" && companySlug !== text\(scope\.companySlug\)/);
 assert.match(worker,/WHERE a\.main_company_slug=\? ORDER BY a\.created_at DESC LIMIT \?/);
});
