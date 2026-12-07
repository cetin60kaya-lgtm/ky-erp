import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("./AdminBuildCenter.jsx", import.meta.url), "utf8");
const admin = readFileSync(new URL("../modules/AdminPage.jsx", import.meta.url), "utf8");
import { findAdminPanel, getAdminHiddenTabs } from "../../app/adminNavigation.js";
const hub = readFileSync(new URL("./AdminPlatformHub.jsx", import.meta.url), "utf8");
const shell = readFileSync(new URL("../../layouts/AppShellV3.jsx", import.meta.url), "utf8");

test("owner release center exposes one-time agent enrollment, build, R2 and Setup actions", () => {
  assert.match(page, /Windows Build & Sürüm Merkezi/);
  assert.match(page, /Tek Kullanımlık Kurulum Kodu Üret/);
  assert.match(page, /10 dakikalık tek kullanımlık/);
  assert.match(page, /Eski PDKS 1\.9\.0 otomatik seçilmez/);
  assert.match(page, /jobVersion,setJobVersion\]=useState\(""\)/);
  assert.match(page, /jobBranch,setJobBranch\]=useState\(""\)/);
  assert.match(page, /window\.confirm\(/);
  assert.match(page, /createBuildJob\(\{product,version,branch\}\)/);
  assert.match(page, /Setup İndir/);
  assert.match(page, /Cloudflare R2/);
  assert.doesNotMatch(page, /\$Token='\+token/);
});

test("release center is owner-only in route and shell navigation", () => {
  assert.match(admin, /activeTab === "surum-merkezi"/);
  assert.match(admin, /owner \? <AdminBuildCenter/);
  assert.equal(findAdminPanel("surum-merkezi").section.key,"system");
  assert.ok(getAdminHiddenTabs().some(([route])=>route==="surum-merkezi"));
  assert.match(hub,/if\(!owner\)return <AdminCompanyOverview/);
  assert.match(hub,/case "surum-merkezi":return <AdminBuildCenter/);
  assert.match(shell, /OWNER_ONLY_ADMIN_TABS[^\n]+surum-merkezi/);
});
