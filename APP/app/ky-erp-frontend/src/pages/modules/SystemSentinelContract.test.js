import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { evaluateModule, settle } from "./behaviorTestHarness.js";
import { MODULES, findModule } from "../../app/moduleRegistry.js";
import { canonicalVisibleModules, isAuditNavigationAccount } from "../../app/roleModuleNavigation.js";
const page = readFileSync(new URL("./SystemSentinelPage.jsx", import.meta.url), "utf8");
const app = readFileSync(new URL("../../AppV3.jsx", import.meta.url), "utf8");
const shell = readFileSync(new URL("../../layouts/AppShellV3.jsx", import.meta.url), "utf8");

test("System Center is a responsive standalone module with Wake and remote control actions", () => {
  assert.match(page, /KY ERP Sistem Merkezi/);
  assert.match(page, /Aç \/ Uyandır/);
  assert.match(page, /Aç ve Bağlan/);
  assert.match(page, /Uzak Masaüstü/);
  assert.match(page, /REMOTE_CONTROL/);
  assert.match(page, /WAKE/);
});

test("delegated Sentinel access is independent from ADMIN and follows verified, current hook scope", async () => {
  const source=readFileSync(new URL("../../hooks/useCanonicalModuleNavigation.js",import.meta.url),"utf8");
  const pending=[];let auth={user:null,isAuthenticated:false,hasModule:()=>false},stored=null,deps,cleanup;
  const react={useState:()=>[stored,v=>{stored=v}],useMemo:fn=>fn(),useEffect:(fn,next)=>{if(!deps||next.some((v,i)=>v!==deps[i])){cleanup?.();deps=next;cleanup=fn()}}};
  const {useCanonicalModuleNavigation:hook}=evaluateModule(source,{"react":react,"../context/AuthContext":{useAuth:()=>auth},"../app/moduleRegistry":{MODULES},"../app/roleModuleNavigation":{canonicalVisibleModules,isAuditNavigationAccount},"../services/systemSentinelApi":{getSystemSentinelAccess:()=>new Promise((resolve,reject)=>pending.push({resolve,reject}))}});
  const keys=(enabled=true)=>Array.from(hook({enabled}).visibleModules,m=>m.key);
  assert.equal(findModule("sistem-merkezi").permissionKey,"SYSTEM_SENTINEL");assert.deepEqual(keys(),[]);assert.equal(pending.length,0);
  auth={user:{id:"admin-a",role:"ADMIN"},isAuthenticated:true,hasModule:k=>k==="ADMIN"};assert.ok(!keys().includes("sistem-merkezi"));assert.equal(pending.length,1);pending[0].resolve({hasAccess:false});await settle();assert.ok(keys().includes("admin"));assert.ok(!keys().includes("sistem-merkezi"));
  auth={user:{id:"delegate",role:"VIEWER"},isAuthenticated:true,hasModule:()=>false};assert.ok(!keys().includes("sistem-merkezi"));pending[1].resolve({hasAccess:true});await settle();assert.ok(keys().includes("sistem-merkezi"));assert.ok(!keys().includes("admin"));
  auth={user:{id:"stale",role:"VIEWER"},isAuthenticated:true,hasModule:()=>false};assert.ok(!keys().includes("sistem-merkezi"));auth={user:{id:"other",role:"VIEWER"},isAuthenticated:true,hasModule:()=>false};assert.ok(!keys().includes("sistem-merkezi"));pending[2].resolve({hasAccess:true});pending[3].reject(Error("denied"));await settle();assert.ok(!keys().includes("sistem-merkezi"));
  assert.deepEqual(keys(false),[]);assert.equal(pending.length,4);auth={user:{id:"owner",role:"SUPER_ADMIN"},isAuthenticated:true,hasModule:()=>false};assert.ok(keys().includes("sistem-merkezi"));pending[4].resolve({hasAccess:true});await settle();
  auth={user:null,isAuthenticated:false,hasModule:()=>false};assert.deepEqual(keys(),[]);
  assert.match(app,/useCanonicalModuleNavigation/);assert.match(app,/activeModule\?\.key === "sistem-merkezi"/);assert.match(shell,/"sistem-merkezi"/);
});

test("mobile remote launch opens synchronously before async API result", () => {
  assert.match(page, /window\.open\("about:blank", "_blank"\)/);
  assert.match(page, /placeholder\.location\.replace/);
});

test("owner grant UI supports temporary one-time and permanent access", () => {
  assert.match(page, /TEMPORARY/);
  assert.match(page, /ONE_TIME/);
  assert.match(page, /PERMANENT/);
  assert.match(page, /Yetki Ver/);
});
