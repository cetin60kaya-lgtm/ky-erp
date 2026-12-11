import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const overview=readFileSync("src/pages/admin/AdminSystemOverview.jsx","utf8");
const panel=readFileSync("src/pages/admin/PlatformMcpReleasePanel.jsx","utf8");
test("one platform overview integrates MCP status and existing release history",()=>{
  assert.match(overview,/Bölüm ve Yayın Sağlığı · R007/);
  assert.match(overview,/<PlatformMcpReleasePanel mcp=\{health\?\.mcp\} \/>/);
  assert.match(panel,/\/admin\/guncelleme-gecmisi/);
  assert.match(panel,/\/admin\/kullanicilar/);
});
test("manual bounded evidence, no automatic publish or MCP activation buttons",()=>{
  assert.match(panel,/apiGet\("\/platform-health\/release-evidence"/);
  assert.match(panel,/onClick=\{loadEvidence\}/);
  assert.match(panel,/Canlı istemci teyitsiz/);
  assert.match(panel,/setEvidence\(null\)/);
  assert.doesNotMatch(panel,/apiPost|apiPut|apiPatch|workflow_dispatch|setInterval/);
});
test("unavailable company storage never displays retained previous company data",()=>{
  assert.match(overview,/storage: jobs\[6\].status === "fulfilled" \? jobs\[6\].value : null/);
  assert.match(overview,/sourceReady.storage\?storage.storageRoot/);
});
