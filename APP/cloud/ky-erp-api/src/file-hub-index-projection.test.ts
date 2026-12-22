import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { currentIndexAssetPredicate, preferredIndexLocationJoin } from "./file-hub-index-projection.ts";

test("one active index hides retired same-root aliases, preserves other tenants, unrelated archives and explicit entity identity",()=>{
 const db=new DatabaseSync(":memory:");
 try{
  db.exec(`CREATE TABLE file_hub_connections(id TEXT,main_company_slug TEXT,provider_type TEXT,remote_root_id TEXT,sync_mode TEXT,is_active INT);
  CREATE TABLE file_hub_assets(id TEXT,main_company_slug TEXT);
  CREATE TABLE file_hub_locations(id TEXT,main_company_slug TEXT,file_asset_id TEXT,storage_connection_id TEXT,is_available INT,location_role TEXT);
  INSERT INTO file_hub_connections VALUES ('old','a','GOOGLE_DRIVE','root1','CLOUD_API',0),('live','a','GOOGLE_DRIVE','root1','CLOUD_API',1),('archive','a','GOOGLE_DRIVE','different','CLOUD_API',0),('foreign','b','GOOGLE_DRIVE','different','CLOUD_API',1);
  INSERT INTO file_hub_assets VALUES ('duplicate','a'),('active','a'),('pending','a'),('historical','a'),('noloc','a'),('foreign-file','b');
  INSERT INTO file_hub_locations VALUES ('l1','a','duplicate','old',0,'PRIMARY'),('l2','a','active','live',1,'PRIMARY'),('l3','a','active','old',0,'PRIMARY'),('l4','a','pending','live',0,'PRIMARY'),('l5','a','historical','archive',0,'PRIMARY'),('l6','b','foreign-file','foreign',1,'PRIMARY');`);
  const rows=db.prepare(`SELECT a.id,l.storage_connection_id FROM file_hub_assets a ${preferredIndexLocationJoin} WHERE a.main_company_slug=? AND ${currentIndexAssetPredicate} ORDER BY a.id`).all("a");
  assert.deepEqual(rows.map(row=>[row.id,row.storage_connection_id]),[["active","live"],["historical","archive"],["noloc",null],["pending","live"]]);
  assert.equal(db.prepare(`SELECT COUNT(DISTINCT a.id) n FROM file_hub_assets a ${preferredIndexLocationJoin} WHERE a.main_company_slug=? AND ${currentIndexAssetPredicate}`).get("a")?.n,4);
  assert.equal(db.prepare("SELECT count(*) n FROM file_hub_assets WHERE id='duplicate'").get()?.n,1);
 }finally{db.close();}
});
test("all generic readers use the common current index; download requires available active storage",()=>{
 for(const file of ["file-hub.ts","admin-storage-cloud.ts","ai-cloud.ts"]){
  const source=readFileSync(new URL("./"+file,import.meta.url),"utf8");
  assert.match(source,/currentIndexAssetPredicate/);
  assert.match(source,/preferredIndexLocationJoin/);
 }
 const source=readFileSync(new URL("./file-hub-cloud-oauth.ts",import.meta.url),"utf8");
 assert.match(source,/CLOUD_ROOT_ALREADY_CONNECTED/);
 assert.match(source,/CLOUD_PATH_IDENTITY_CONFLICT/);
 assert.match(source,/c\.is_active=1 AND l\.is_available=1 ORDER BY c\.is_primary DESC/);
 assert.match(source,/prefetchCloudPathLocations\(c,slug,connectionId,paths\)/);
});

test("canonical count without location projection equals count with projection",()=>{const db=new DatabaseSync(":memory:");try{db.exec(`CREATE TABLE file_hub_connections(id TEXT,main_company_slug TEXT,provider_type TEXT,remote_root_id TEXT,sync_mode TEXT,is_active INT);CREATE TABLE file_hub_assets(id TEXT,main_company_slug TEXT);CREATE TABLE file_hub_locations(id TEXT,main_company_slug TEXT,file_asset_id TEXT,storage_connection_id TEXT,is_available INT,location_role TEXT);INSERT INTO file_hub_assets VALUES ('a','t'),('b','t'),('c','other');INSERT INTO file_hub_connections VALUES ('s','t','GOOGLE_DRIVE','r','CLOUD_API',1);INSERT INTO file_hub_locations VALUES ('1','t','a','s',1,'PRIMARY'),('2','t','a','s',1,'PRIMARY');`);const count=(join:string)=>db.prepare(`SELECT COUNT(DISTINCT a.id) n FROM file_hub_assets a ${join} WHERE a.main_company_slug=? AND ${currentIndexAssetPredicate}`).get("t")?.n;assert.equal(count(""),2);assert.equal(count(""),count(preferredIndexLocationJoin))}finally{db.close()}});
