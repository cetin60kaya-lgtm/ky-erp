import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FILE_TABS, fileProvider, fileScope } from "../pages/modules/communicationFiles.js";
const registry=readFileSync(new URL("./moduleRegistry.js",import.meta.url),"utf8");
const workspace=readFileSync(new URL("../pages/modules/CommunicationHubPage.jsx",import.meta.url),"utf8");
test("canonical Mail Live and Dot tabs are linked to the same workspace",()=>{
 for(const key of ["mail-live","mail-dot-isler"]){assert.ok(registry.includes('"'+key+'"'));assert.ok(workspace.includes('"'+key+'"'));}
 assert.ok(workspace.includes("<MailLiveWorkspace key={tenant}"));
});
test("storage provider views use server-facing allowlisted provider names",()=>{
 for(const [key,provider] of [["drive-google","GOOGLE_DRIVE"],["drive-onedrive","ONEDRIVE"],["drive-sharepoint","SHAREPOINT"]]){
  assert.ok(FILE_TABS.has(key));assert.equal(fileProvider(key),provider);assert.ok(registry.includes('"'+key+'"'));
 }
 assert.equal(fileProvider("drive-dosyalar"),"");assert.equal(fileScope("drive-firma-dosyalari"),"related");
});
test("selecting a mail does not implicitly write its read state",()=>{
 const selection=workspace.split("function selectMessage(row) {")[1]?.split("function applyMessageActionLocally")[0];
 assert.ok(selection);assert.match(selection,/setSelectedMessage\(row\)/);assert.doesNotMatch(selection,/runMailMessageAction\(/);
 assert.doesNotMatch(workspace,/runMailMessageAction\(messageId, "MARK_READ", \{\}\)/);
 assert.match(workspace,/Okundu Yap/);
});
