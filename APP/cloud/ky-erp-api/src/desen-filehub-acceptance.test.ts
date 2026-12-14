import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {technicalPreviewName,isDesignCover} from "./desen-cover-policy.ts";
import {viewerCoverFileSql,viewerCatalogModelsSql} from "./desen-viewer-catalog-scope.ts";
import {PLACEMENT_READ_SQL,placementReadProof,verifyPlacementRead} from "./desen-placement-read-proof.ts";

test("derived Model360 and PSD preview is neither a model cover nor a mobile cover",()=>{
 const d=new DatabaseSync(":memory:");try{
 const q=d.prepare("SELECT "+viewerCoverFileSql("n")+" ok FROM (SELECT ? n)");
 for(const name of ["QA MODEL 360 ONIZLEME.jpg","QA MODEL360 ÖNİZLEME.jpg","QA MODEL 360 PREVIEW.jpg","QA PSD.jpg"]){
 assert.equal(technicalPreviewName(name),true,name);assert.equal(q.get(name)?.ok,0,name);
 assert.equal(isDesignCover({id:"a",role:"MODEL_IMAGE",fileName:name,previewUrl:"/p"}),false);
 }
 assert.equal(q.get("QA MODEL.jpg")?.ok,1);assert.equal(q.get("QA MODEL DTF.jpg")?.ok,0);
 }finally{d.close();}
});
test("mobile catalogue uses opening date even when older record is edited later",()=>{
 const d=new DatabaseSync(":memory:");try{
 d.exec(`CREATE TABLE model_records(id TEXT,main_company_slug TEXT,model_name TEXT,model_code TEXT,customer_name TEXT,company_id TEXT,customer_id TEXT,status TEXT,deleted_at TEXT,created_at TEXT,updated_at TEXT);
 INSERT INTO model_records VALUES('old','qa','OLD MODEL','','','c','c','ACTIVE',NULL,'2026-01-01','2026-12-14'),('new','qa','NEW MODEL','','','c','c','ACTIVE',NULL,'2026-12-13','2026-12-13'),('fake','qa','MODEL 360 ONIZLEME','','','c','c','ACTIVE',NULL,'2026-12-14','2026-12-14');`);
 const published="WITH published_files AS (SELECT NULL id,NULL image_id,NULL first_seen_at,NULL created_at,NULL modified_at,NULL file_modified_at,NULL file_added_order,NULL file_added_at,0 placement_count,0 outgoing_count,'' analysis_text WHERE 0), ";
 const rows=d.prepare(published+viewerCatalogModelsSql(true)+" SELECT id FROM images ORDER BY julianday(model_opened_at) IS NULL,julianday(model_opened_at) DESC,id").all("qa");
 assert.deepEqual(rows.map(r=>r.id),["new","old"]);
 }finally{d.close();}
});
test("cloud placement read requires exact model, active unique source, unchanged revision, bytes and MIME",async()=>{
 const d=new DatabaseSync(":memory:");try{
 const bytes=new TextEncoder().encode("%PDF-1.4\n% synthetic proof fixture\n%%EOF\n"),hash=createHash("sha256").update(bytes).digest("hex");
 d.exec(`CREATE TABLE file_hub_assets(id TEXT,main_company_slug TEXT,extension TEXT,mime_type TEXT,size_bytes INTEGER,status TEXT,source_type TEXT,metadata TEXT);
 CREATE TABLE file_hub_relations(id TEXT,main_company_slug TEXT,file_asset_id TEXT,entity_type TEXT,entity_id TEXT,relation_type TEXT,metadata TEXT);
 CREATE TABLE model_records(id TEXT,main_company_slug TEXT,deleted_at TEXT);
 CREATE TABLE file_hub_locations(id TEXT,main_company_slug TEXT,file_asset_id TEXT,is_available INTEGER,provider_file_id TEXT,provider_modified_at TEXT,storage_connection_id TEXT);
 CREATE TABLE file_hub_connections(id TEXT,main_company_slug TEXT,is_active INTEGER);
 INSERT INTO model_records VALUES('m','qa',NULL);
 INSERT INTO file_hub_relations VALUES('r','qa','a','MODEL','m','PLACEMENT','{}');
 INSERT INTO file_hub_locations VALUES('l','qa','a',1,'p','stamp','c');
 INSERT INTO file_hub_connections VALUES('c','qa',1);`);
 d.prepare("INSERT INTO file_hub_assets VALUES('a','qa','PDF','application/pdf',?,'AVAILABLE','CLOUD_API',?)").run(bytes.length,JSON.stringify({providerSha256:hash,providerFileId:"p"}));
 const read=(slug="qa",model="m")=>placementReadProof(d.prepare(PLACEMENT_READ_SQL).all(slug,model,"a"));
 const before=read();assert.ok(before);assert.equal(await verifyPlacementRead(before,read(),bytes,"application/pdf"),true);
 const corrupt=bytes.slice();corrupt[10]^=1;assert.equal(await verifyPlacementRead(before,read(),corrupt,"application/pdf"),false);assert.equal(await verifyPlacementRead(before,read(),bytes,"image/jpeg"),false);
 assert.equal(read("wrong"),null);assert.equal(read("qa","other"),null);
 d.exec("UPDATE file_hub_locations SET provider_modified_at='new'");assert.equal(await verifyPlacementRead(before,read(),bytes,"application/pdf"),false);
 d.exec("INSERT INTO file_hub_locations VALUES('other','qa','a',1,'p2','stamp','c')");assert.equal(read(),null);
 d.exec("UPDATE file_hub_locations SET is_available=0 WHERE id='other'; UPDATE file_hub_connections SET is_active=0");assert.equal(read(),null);
 }finally{d.close();}
});
