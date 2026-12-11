import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {archiveDirectionFolder,acceptedArchiveDirectionFolders} from "./e-belge-archive-folders.ts";
const accounting=readFileSync(new URL("./accounting-document-archive.ts",import.meta.url),"utf8");
const office=readFileSync(new URL("./isnet-office-archive-jobs.ts",import.meta.url),"utf8");
test("explicit E_BELGE binding wins over a field-dispatch target; foreign tenants and disabled bindings cannot fall back",()=>{
 const sql=accounting.match(/prepare\(`(SELECT b.storage_connection_id[\s\S]*?LIMIT 1)`\)/)?.[1];assert.ok(sql);
 const db=new DatabaseSync(":memory:");
 try{
  db.exec("CREATE TABLE file_hub_connections(id TEXT,main_company_slug TEXT,is_active INT,name TEXT,provider_type TEXT,local_root_path TEXT,remote_root_id TEXT,remote_root_name TEXT,sync_mode TEXT);CREATE TABLE file_hub_bindings(storage_connection_id TEXT,root_path TEXT,write_enabled INT,sync_enabled INT,main_company_slug TEXT,module_code TEXT,purpose_code TEXT);INSERT INTO file_hub_connections VALUES('active','a',1,'Drive','GOOGLE_DRIVE',NULL,'root','root','CLOUD_API'),('foreign','b',1,'Other','GOOGLE_DRIVE',NULL,'foreign','foreign','CLOUD_API');INSERT INTO file_hub_bindings VALUES('active','MUHASEBE/e-Belgeler',0,1,'a','E_BELGE','E_DOCUMENT'),('active','field-dispatch',1,1,'a','MUHASEBE','DELIVERY_NOTE'),('foreign','other',1,1,'b','E_BELGE','E_DOCUMENT')");
  const row=db.prepare(sql).get("a","DELIVERY_NOTE");assert.equal(row?.root_path,"MUHASEBE/e-Belgeler");assert.equal(row?.write_enabled,0);
  assert.equal(db.prepare(sql).get("unknown","INVOICE"),undefined);
  assert.match(accounting,/Number\(row.write_enabled\)===1/);
  assert.doesNotMatch(accounting,/SELECT c.id storage_connection_id,'' root_path/);
 }finally{db.close();}
});
test("office job recognizes legacy and corporate directions, writes only selected root layout",()=>{
 assert.equal(archiveDirectionFolder("MUHASEBE/e-Belgeler","ARCHIVE_OUT"),"Giden e-Arşiv");
 assert.equal(archiveDirectionFolder("custom","ARCHIVE_OUT"),"GIDEN-EARSIV");
 assert.equal(new Set(acceptedArchiveDirectionFolders).size,10);
 assert.match(office,/flatArchiveOriginalPath\(binding.root,entry.source,identity.no,entry.ettn,ext,verifiedModelNames\)/);
 assert.match(office,/\.bind\(prefix.length\+1,tenant,connectionId,prefix.length,prefix,\.\.\.acceptedArchiveDirectionFolders\)/);
 assert.match(office,/\.bind\(tenant,connectionId,prefix.length,prefix,prefix.length\+1,prefix.length\+1,\.\.\.acceptedArchiveDirectionFolders\)/);
});
test("cloud archive confirms exact original, retains staging until the fenced atomic receipt and waits for the pair",()=>{
 const cloud=readFileSync(new URL("./file-hub-cloud-oauth.ts",import.meta.url),"utf8");
 assert.match(accounting,/verifyOriginal:upper\(target\.provider_type\)==="GOOGLE_DRIVE"/);
 assert.match(cloud,/if\(raw\.nextPageToken\|\|raw\.incompleteSearch\|\|found\.length>1/);
 assert.match(cloud,/if\(!found\)\{await assertGoogleOutgoingArchiveStem\([^;]+\);await googleUpload\(token,parent,parts\.fileName,mime,bytes,true\);found=await uniqueGoogleArchiveChild/);
 assert.match(cloud,/actualSha!==sha/);
 assert.match(accounting,/await c\.env\.DB\.batch\(\[loc,asset,receipt\]\)/);
 assert.match(accounting,/claimed_by='CLOUD_API' AND j\.claimed_at=\?/);
 assert.match(accounting,/j\.status<>'COMPLETED'/);
 const completion=accounting.slice(accounting.indexOf("async function completeCloudLocation"),accounting.indexOf("export async function processCloudArchiveJobs"));
 assert.ok(completion.indexOf("DB.batch([loc,asset,receipt])")<completion.indexOf("FILES.delete(stagingKey)"));
 assert.match(completion,/ARCHIVE_INDEX_IDENTITY_CONFLICT/);
});
