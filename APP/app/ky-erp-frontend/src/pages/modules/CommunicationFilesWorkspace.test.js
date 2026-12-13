import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  FILE_TABS, fileName, filePreviewType, fileProvider, fileScope, fileSize, fileViewTitle,
  recentFileIds, recordRecentFile, visibleCommunicationFiles,
} from "./communicationFiles.js";

import { findModule, findTab, getInitialRoute, getVisibleModuleTabs, MODULES } from "../../app/moduleRegistry.js";
import { canonicalVisibleModules } from "../../app/roleModuleNavigation.js";
import { evaluateModule, plain } from "./behaviorTestHarness.js";
const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
test("File Hub six daily routes preserve old views and remain separate from storage administration", async () => {
  const expected = [
    ["drive-dosyalar","Tüm Dosyalar","Dosya Gezgini","all","","drive"],
    ["drive-google","Google Drive","Google Drive","all","GOOGLE_DRIVE","google"],
    ["drive-onedrive","OneDrive","OneDrive","all","ONEDRIVE","onedrive"],
    ["drive-sharepoint","SharePoint","SharePoint","all","SHAREPOINT","sharepoint"],
    ["drive-son-kullanilanlar","Son Kullanılanlar","Son Açılan Dosyalar","all","","son-kullanilanlar"],
    ["drive-firma-dosyalari","Firma Dosyaları","ERP ile İlişkili Firma Dosyaları","related","","firma-dosyalari"],
  ];
  assert.deepEqual([...FILE_TABS].sort(), expected.map(x=>x[0]).sort());
  const mail=findModule("iletisim"), storage=findModule("depolama");
  assert.equal(mail.permissionKey,"MAIL");
  assert.deepEqual(getVisibleModuleTabs(mail).filter(t=>FILE_TABS.has(t[0])).map(t=>t.slice(0,2)),expected.map(x=>x.slice(0,2)));
  const allowed=canonicalVisibleModules(MODULES,{user:{role:"VIEWER"},hasModule:k=>k==="MAIL",sentinelAccess:false});
  assert.ok(allowed.some(m=>m.key==="iletisim")); assert.ok(!allowed.some(m=>m.key==="depolama"));
  assert.ok(!canonicalVisibleModules(MODULES,{user:{role:"VIEWER"},hasModule:()=>false,sentinelAccess:false}).some(m=>m.key==="iletisim"));
  assert.ok(findTab(storage,"depolama-mail")); assert.ok(!findTab(mail,"depolama-mail"));
  const calls=[], service=evaluateModule(read("../../services/mailApi.js"),{"../utils/api":{apiGet:async(...a)=>{calls.push(a);return {ok:true,data:[]}},apiFetch:async(...a)=>{calls.push(a);return "synthetic"},apiPost:()=>{throw Error("unexpected write")},apiPut:()=>{throw Error("unexpected write")}}});
  for(const [key,label,title,scope,provider,alias] of expected){
    assert.equal(findTab(mail,key)[1],label);
    assert.deepEqual(getInitialRoute("/iletisim/"+key),{moduleKey:"iletisim",tabKey:key});
    assert.deepEqual(getInitialRoute("/iletisim/"+alias),{moduleKey:"iletisim",tabKey:key});
    assert.equal(fileViewTitle(key),title);assert.equal(fileScope(key),scope);assert.equal(fileProvider(key),provider);
    const params={mainCompanySlug:"synthetic-tenant",scope,provider:provider||undefined,take:200};
    await service.listCommunicationFiles(params);
    assert.deepEqual(plain(calls.pop()),["/mail/files",plain(params)]);
  }
  await service.getCommunicationFileBlob("asset/a","synthetic-tenant");
  assert.deepEqual(plain(calls.pop()),["/mail/files/asset%2Fa/content",{method:"GET",params:{mainCompanySlug:"synthetic-tenant"},responseType:"blob",timeoutMs:60000}]);
  const rows=[{id:"a"},{id:"b"},{id:"c"}];assert.deepEqual(visibleCommunicationFiles(rows,"drive-dosyalar"),rows);assert.deepEqual(visibleCommunicationFiles(rows,"drive-firma-dosyalari"),rows);assert.deepEqual(visibleCommunicationFiles(rows,"drive-son-kullanilanlar",["b","missing","a"]),[rows[1],rows[0]]);
  const page=read("./CommunicationHubPage.jsx"),files=read("./CommunicationFilesWorkspace.jsx");
  assert.match(page, /<CommunicationFilesWorkspace activeTab=/);assert.match(page,/tabKey: "depolama-mail"/);assert.doesNotMatch(page,/requestMailAccount/);
  assert.match(files,/listCommunicationFiles/);assert.doesNotMatch(files,/cloud\/authorize|\/file-hub\/bindings/);
});
test("File Hub source files retain their IDs and their types are recognized", () => {
  assert.equal(fileName({ file_name: "AKS.psd" }), "AKS.psd");
  assert.equal(filePreviewType({ file_name: "desen.pdf" }), "pdf");
  assert.equal(filePreviewType({ file_name: "görsel.jpg" }), "image");
  assert.equal(filePreviewType({ file_name: "model.psb" }), "download");
  assert.equal(fileSize(1024 * 1024), "1.0 MB");
});
test("recent files are per-context and do not duplicate records", () => {
  const map = new Map();
  const storage = { getItem: (key) => map.get(key), setItem: (key, value) => map.set(key, value) };
  const key = "test-tenant:user";
  assert.deepEqual(recordRecentFile(storage, key, "a"), ["a"]);
  assert.deepEqual(recordRecentFile(storage, key, "b"), ["b", "a"]);
  assert.deepEqual(recordRecentFile(storage, key, "a"), ["a", "b"]);
  assert.deepEqual(recentFileIds(storage, key), ["a", "b"]);
  assert.deepEqual(visibleCommunicationFiles([{id:"a"},{id:"b"},{id:"c"}], "drive-son-kullanilanlar", ["b","a"]), [{id:"b"},{id:"a"}]);
  assert.deepEqual(visibleCommunicationFiles([{id:"a"}], "drive-firma-dosyalari", []), [{id:"a"}]);
});
test("draft attachments are real File Hub refs and API enforces tenant/module permission", () => {
  const page = read("./CommunicationHubPage.jsx");
  const api = read("../../services/mailApi.js");
  assert.match(page, /attachmentRefs: draftFiles\.map/);
  assert.match(page, /current\.length >= 10/);
  assert.match(page, /25 \* 1024 \* 1024/);
  assert.match(api, /\/mail\/files\/\$\{encodeURIComponent\(assetId\)\}\/content/);
  const worker = read("../../../../../cloud/ky-erp-api/src/mail-communication-core.ts");
  assert.match(worker, /app\.get\("\/api\/mail\/files\/:id\/content"/);
  assert.match(worker, /fileEntityTypesForUser\(current\)/);
  assert.match(worker, /X-Content-Type-Options/);
  assert.match(worker, /scope"\)\)=== "RELATED"|scope"\)\)==="RELATED"/);
});
