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
 assert.match(office,/archiveDirectionFolder\(binding.root,entry.source\)/);
 assert.match(office,/\.bind\(prefix.length\+1,tenant,connectionId,prefix.length,prefix,\.\.\.acceptedArchiveDirectionFolders\)/);
 assert.match(office,/\.bind\(tenant,connectionId,prefix.length,prefix,prefix.length\+1,prefix.length\+1,\.\.\.acceptedArchiveDirectionFolders\)/);
});