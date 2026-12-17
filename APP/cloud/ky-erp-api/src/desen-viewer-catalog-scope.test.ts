import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {viewerProofConditionSql,viewerPublicationShaSql,viewerCatalogModelsSql} from "./desen-viewer-catalog-scope.ts";
import {readFileSync} from "node:fs";
const h="a".repeat(64),stamp="2026-12-07T09:00:00Z";
function db(){
 const d=new DatabaseSync(":memory:");
 d.exec(`CREATE TABLE model_records(id TEXT, main_company_slug TEXT, model_name TEXT, model_code TEXT,customer_name TEXT,company_id TEXT,customer_id TEXT,image_url TEXT,updated_at TEXT,deleted_at TEXT,status TEXT,created_at TEXT);
 CREATE TABLE file_hub_assets(id TEXT,main_company_slug TEXT,source_type TEXT,size_bytes INTEGER,metadata TEXT);
 CREATE TABLE file_hub_locations(file_asset_id TEXT,main_company_slug TEXT,provider_file_id TEXT,storage_connection_id TEXT,provider_modified_at TEXT,relative_path TEXT,is_available INTEGER);
 CREATE TABLE file_hub_relations(file_asset_id TEXT,main_company_slug TEXT,entity_id TEXT,relation_type TEXT,source TEXT,metadata TEXT);
 INSERT INTO model_records VALUES ('m','a','PAWAT','','Customer','c','c','/api/file-hub/files/f/preview','2026-12-07',NULL,'ACTIVE','2026-12-01'),('no-file','a','NO FILE','','Customer','c','c',NULL,'2026-12-07',NULL,'ACTIVE','2026-12-01'),('other','b','OTHER','','Other','x','x',NULL,'2026-12-07',NULL,'ACTIVE','2026-12-01'),('archived','a','OLD','','Customer','c','c',NULL,'2026-12-07',NULL,'ARCHIVED','2026-12-01');
 INSERT INTO file_hub_locations VALUES('f','a','provider','connection','${stamp}','folder/PAWAT.jpg',1);
 INSERT INTO file_hub_assets VALUES('f','a','CLOUD_API',100,'{"providerSha256":"${h}","providerFileId":"provider"}');
 INSERT INTO file_hub_relations VALUES('f','a','m','MODEL_IMAGE','CLOUD_RULE','{}');`);
 return d;
}
function eligible(d:DatabaseSync,shared:boolean){
 return d.prepare(`SELECT ${viewerPublicationShaSql} sha FROM file_hub_relations r JOIN model_records m ON m.id=r.entity_id AND m.main_company_slug=r.main_company_slug JOIN file_hub_assets a ON a.id=r.file_asset_id AND a.main_company_slug=r.main_company_slug JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug WHERE ${viewerProofConditionSql(shared)}`).all();
}
test("shared canonical cover becomes readable without a manual publication; other occupations keep explicit publication",()=>{
 const d=db();try{
 assert.equal(eligible(d,true).length,1);assert.equal(eligible(d,false).length,0);
 const explicit={viewerPublished:1,viewerSha256:h,viewerProviderFileId:"provider",viewerStorageConnectionId:"connection",viewerProviderModifiedAt:stamp};
 d.prepare("UPDATE file_hub_relations SET metadata=?").run(JSON.stringify(explicit));
 assert.equal(eligible(d,false).length,1);
 d.prepare("UPDATE file_hub_relations SET metadata=?").run(JSON.stringify({...explicit,viewerProviderModifiedAt:"old"}));
 assert.equal(eligible(d,true).length,0);
 }finally{d.close();}
});
test("no auto fallback for revoked, old, candidate, archive, ambiguous or changed source",()=>{
 const d=db();try{
 for(const metadata of [{viewerPublished:0},{designRevision:{state:"HISTORY"}},{designRevision:{state:"CANDIDATE"}},{designRevision:{state:"DETACHED"}},{designRevision:{state:"APPROVED",sha256:"b".repeat(64),providerModifiedAt:stamp}}]){
 d.prepare("UPDATE file_hub_relations SET metadata=?").run(JSON.stringify(metadata));assert.equal(eligible(d,true).length,0);
 }
 d.exec("UPDATE file_hub_relations SET metadata='{}',source='DESEN_ARCHIVE_REVIEW'");assert.equal(eligible(d,true).length,0);
 d.exec("UPDATE file_hub_relations SET source='CLOUD_RULE'; UPDATE model_records SET image_url=NULL WHERE id='m'");assert.equal(eligible(d,true).length,0);
 d.exec("UPDATE model_records SET image_url='/api/file-hub/files/f/preview' WHERE id='m'; INSERT INTO file_hub_locations SELECT * FROM file_hub_locations");assert.equal(eligible(d,true).length,0);
 }finally{d.close();}
});
test("approved matching revision and STD02 proof can open non-cover, unreviewed legacy cannot",()=>{
 const d=db();try{
 d.exec("UPDATE file_hub_relations SET relation_type='PLACEMENT'");
 assert.equal(eligible(d,true).length,0);
 d.prepare("UPDATE file_hub_relations SET metadata=?").run(JSON.stringify({designRevision:{state:"APPROVED",sha256:h,providerModifiedAt:stamp}}));assert.equal(eligible(d,true).length,1);
 d.prepare("UPDATE file_hub_relations SET metadata=?").run(JSON.stringify({source:"STD02",providerFileId:"provider",sha256:h}));assert.equal(eligible(d,true).length,1);
 }finally{d.close();}
});
test("canonical catalogue lists existing same-tenant active models even without files",()=>{
 const d=db();try{
 const published="WITH published_files AS (SELECT 'm' id,'f' image_id,NULL first_seen_at,NULL created_at,NULL modified_at,NULL file_modified_at,NULL file_added_order,NULL file_added_at,1 placement_count,0 outgoing_count,'' analysis_text), ";
 const query=(shared:boolean)=>d.prepare(published+viewerCatalogModelsSql(shared)+" SELECT id,image_id,placement_count FROM images ORDER BY id").all("a");
 assert.deepEqual(query(true).map(x=>[x.id,x.image_id,x.placement_count]),[["m","f",1],["no-file",null,0]]);
 assert.deepEqual(query(false).map(x=>x.id),["m"]);
 }finally{d.close();}
});
test("production routes retain proof, tenant, shared scope and file-read recheck",()=>{
 const s=readFileSync(new URL("./employee-portal-cloud.ts",import.meta.url),"utf8");
 assert.match(s,/const ctx=await prove\(c,true\)/);
 assert.match(s,/viewerCatalogModelsSql\(scope.sharedCatalog,fastPage\)/);
 assert.match(s,/viewerProofConditionSql\(scope.sharedCatalog\)/);
 assert.match(s,/other.entity_id<>r.entity_id/);
 assert.match(s,/current\[0\].row.publication_sha256!==row.publication_sha256/);
 assert.match(s,/viewerDeviceStillAllowed\(c,scope.ctx\)/);
});

test("page-scoped catalogue never includes models outside the selected page",()=>{const d=db();try{const sql="WITH selected_models AS (SELECT 'no-file' id), published_files AS (SELECT 'm' id,'f' image_id,NULL first_seen_at,NULL created_at,NULL modified_at,NULL file_modified_at,NULL file_added_order,NULL file_added_at,1 placement_count,0 outgoing_count,'' analysis_text), "+viewerCatalogModelsSql(true,true)+" SELECT id,image_id FROM images ORDER BY id";assert.deepEqual(d.prepare(sql).all("a").map(x=>[x.id,x.image_id]),[["no-file",null]]);}finally{d.close();}});
