import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ADMIN_SECTIONS, ADMIN_PRIMARY_ROUTES, getAdminPrimaryTabs, getAdminHiddenTabs, findAdminPanel } from "./app/adminNavigation.js";

const here=dirname(fileURLToPath(import.meta.url));
const read=(path)=>readFileSync(resolve(here,path),"utf8");

const registry=read("app/moduleRegistryBase.js");
const registryPatch=read("app/moduleRegistry.js");
const page=read("pages/modules/AdminPage.jsx");
const hub=read("pages/admin/AdminPlatformHub.jsx");

test("platform management sidebar is reduced to management security and system",()=>{
  assert.deepEqual(ADMIN_SECTIONS.map(s=>s.label), ["Yönetim","Güvenlik","Sistem"]);
  assert.deepEqual(getAdminPrimaryTabs().map(([route])=>route), ADMIN_PRIMARY_ROUTES);
  assert.deepEqual(ADMIN_PRIMARY_ROUTES, ["admin-yonetim-ozeti","admin-guvenlik","admin-sistem"]);
  assert.ok(getAdminHiddenTabs().every(([route])=>!ADMIN_PRIMARY_ROUTES.includes(route)));
  assert.equal(findAdminPanel("giris-onaylari").panel.route,"admin-guvenlik");
  assert.match(registry,/tabs:getAdminPrimaryTabs\(\)/);
  assert.match(registry,/hiddenTabs: getAdminHiddenTabs\(\)/);
  assert.match(registryPatch,/"giris-onaylari": "admin-guvenlik"/);
});

test("owner admin routes render one unified panel at a time",()=>{
  assert.match(page,/AdminPlatformHub/);
  assert.match(page,/if \(owner\) return <AdminPlatformHub/);
  assert.match(hub,/ADMIN_SECTIONS\.map/);
  assert.match(hub,/if\(!owner\)return <AdminCompanyOverview/);
  assert.match(hub,/switch\(route\)/);
  assert.match(hub,/key=\{`\$\{panel\.route\}:\$\{activeMainCompany/);
  assert.match(hub,/<PanelContent route=\{panel\.route\}/);
  assert.doesNotMatch(hub,/<><AdminOwnerSecurity \/><SecurityCenterPanel/);
});
