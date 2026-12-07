import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyzeDesenStorageTargets } from "./pages/desen/desenStorageReadiness.js";

const bar = readFileSync(new URL("./pages/desen/DesenFolderSettingsBar.jsx", import.meta.url), "utf8");

test("Desen storage status does not call an AGENT registration a direct cloud connection", () => {
  assert.match(bar, /syncMode === "CLOUD_API"/);
  assert.match(bar, /connectionStatus === "CONNECTED"/);
  assert.match(bar, /remoteRootId/);
  assert.match(bar, /Doğrudan bulut kaynağı hazır değil/);
  assert.match(bar, /Agent bağlantısı henüz doğrulanmadı/);
  const agent = {ok:true,exact:true,readEnabled:true,syncEnabled:true,provider:"GOOGLE_DRIVE",syncMode:"AGENT",connectionStatus:"CONNECTED",remoteRootId:"root"};
  assert.equal(analyzeDesenStorageTargets([agent]).directReady,false);
  assert.equal(analyzeDesenStorageTargets([{...agent,syncMode:"CLOUD_API"}]).directReady,true);
  assert.equal(analyzeDesenStorageTargets([{...agent,syncMode:"CLOUD_API",connectionStatus:"ERROR"}]).directReady,false);
  assert.equal(analyzeDesenStorageTargets([{...agent,syncMode:"CLOUD_API",remoteRootId:""}]).directReady,false);
  assert.doesNotMatch(bar, />Google Drive aktif</);
});

test("Desen storage status exposes last sync and provider errors", () => {
  assert.match(bar, /lastSyncAt/);
  assert.match(bar, /lastError/);
  assert.match(bar, /henüz senkron yok/);
});

test("Desen uses explicit tenant scope and confirmed readback; shared index is not restarted",()=>{assert.match(bar,/key=\{key\} companyKey=\{key\}/);assert.match(bar,/resolveFileHubStorage\("DESEN", purposeCode, companyKey\)/);assert.match(bar,/mainCompanySlug:companyKey,allowFullRescan:false/);assert.match(bar,/verifiesDesenBinding\(rows\?/);assert.match(bar,/row\.read_enabled/);});
