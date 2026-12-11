import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");
const cloud=read("./file-hub-cloud-oauth.ts");
const hub=read("./file-hub.ts");
const route=cloud.slice(cloud.indexOf('app.post("/api/file-hub/cloud/connections/:id/folders"'),cloud.indexOf('app.get("/api/file-hub/cloud/sharepoint/sites"'));
const verification=cloud.slice(cloud.indexOf("export async function verifySelectedGoogleBindingFolder("),cloud.indexOf("async function runGoogleDeltaBatch("));
const preview=cloud.slice(cloud.indexOf("export async function ensureCloudModelImagePreview("),cloud.indexOf("/** Stream an authorized PSD"));
test("folder create is tenant-owner scoped with Google and Microsoft guards",()=>{
 assert.ok(route.includes("assertCompanyOwner(c,b)"));
 assert.ok(route.includes("connectionAccount(c,slug,connectionId)"));
 assert.ok(route.includes("googleRelativeFolderPath(accessToken,actualParent,rootId"));
 assert.ok(route.includes("parent.capabilities?.canAddChildren!==true"));
 assert.ok(route.includes("FOLDER_OUTSIDE_ROOT"));
 assert.ok(route.includes("FOLDER_NAME_CONFLICT"));
 assert.ok(route.includes("const before=await lookup()"));
 assert.ok(route.includes("const after=await lookup()"));
 assert.ok(!route.includes("UPDATE file_hub_bindings"));
 assert.ok(!route.includes("DELETE"));
});
test("selected folder path and identity must agree before existing binding write",()=>{
 assert.ok(verification.includes("path!==expectedPath"));
 assert.ok(verification.includes("result.files.length!==1"));
 assert.ok(verification.includes("parent!==actualId"));
 const save=hub.slice(hub.indexOf('app.put("/api/file-hub/bindings"'),hub.indexOf('app.get("/api/file-hub/resolve-storage"'));
 assert.ok(save.indexOf("await verifySelectedGoogleBindingFolder")<save.indexOf("await c.env.DB.batch"));
 assert.ok(save.includes("FOLDER_SELECTION_CHANGED"));
 assert.ok(save.includes("verifiedFolderId"));
});
test("thumbnail publication is revision-scoped and cannot overwrite full canvas",()=>{
 assert.ok(preview.includes("if(!matchesSource(metadata))return false"));
 assert.ok(preview.includes("if(!matchesSource(current))return false"));
 assert.ok(preview.includes("crypto.subtle.digest"));
 assert.ok(preview.includes("/${revision}"));
 assert.ok(preview.includes("AND COALESCE(metadata,'')=COALESCE(?,'')"));
 assert.ok(preview.includes("preview_storage_key LIKE 'file-hub/previews/cloud/%'"));
 assert.ok(preview.includes("l.provider_modified_at=?"));
 assert.ok(preview.includes("return Number(written.meta?.changes||0)===1"));
});

 test("binding updates reject stale versions and record proof only for a committed write",()=>{
 assert.ok(hub.includes("text(b.expectedUpdatedAt)!==text(old?.updated_at)"));
 assert.ok(hub.includes("AND updated_at=? AND"));
 assert.ok(hub.includes("ON CONFLICT(main_company_slug,module_code,purpose_code) DO NOTHING"));
 assert.ok(hub.includes("WHERE changes()=1"));
 assert.ok(hub.includes("created_at=? AND json_extract"));
 assert.ok(hub.includes("proof.rootPath===row.root_path"));
 assert.ok(hub.includes("FOLDER_SELECTION_REQUIRED"));
});
test("folder identity status is on demand and never silently changes an assignment",()=>{
 const status=hub.slice(hub.indexOf('app.get("/api/file-hub/cloud/bindings/:id/folder-status"'),hub.indexOf('app.get("/api/file-hub/resolve-storage"'));
 assert.ok(status.includes("requireCompanyOwner(c)"));
 assert.ok(status.includes("currentBindingFolderProof(c,slug,row)"));
 assert.ok(status.includes("MOVED_OR_RENAMED"));
 assert.ok(status.includes("FOLDER_IDENTITY_NOT_VERIFIED"));
 assert.ok(!status.includes("UPDATE file_hub_bindings"));
});

test("Microsoft folder creation and verification share the tenant connection",()=>{assert.ok(route.includes("createMicrosoftFolder"));assert.ok(route.includes("SHAREPOINT"));assert.ok(hub.includes("inspectSelectedMicrosoftBindingFolder"));assert.ok(route.includes("connectionAccount(c,slug,connectionId)"))});
