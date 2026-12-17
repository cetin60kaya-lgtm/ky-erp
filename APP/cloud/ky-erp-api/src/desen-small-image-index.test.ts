import test from "node:test";import assert from "node:assert/strict";import {DatabaseSync} from "node:sqlite";import {smallImageEncode,smallImageData,smallImageVersion,SMALL_IMAGE_LIMIT} from "./desen-small-image-index.ts";import {viewerRealModelSql,viewerCoverFileSql} from "./desen-viewer-catalog-scope.ts";
test("small image is bounded and versioned",()=>{const bytes=new Uint8Array([255,216,255,224,0,16,74,70,73,70,0,1,0,0,0,0,0,0,0,0]);const v=smallImageVersion({provider_file_id:"f",provider_modified_at:"t",source_sha:"a",storage_connection_id:"s"});const data=smallImageEncode(bytes,"image/jpeg",v);assert.ok(data);assert.deepEqual(smallImageData(data,v)?.bytes,bytes);assert.equal(smallImageData(data,v+"changed"),null);assert.equal(smallImageEncode(new Uint8Array(SMALL_IMAGE_LIMIT+1),"image/jpeg",v),null);assert.equal(smallImageEncode(bytes,"application/pdf",v),null);});
test("technical pseudo-models not in the catalogue",()=>{const d=new DatabaseSync(":memory:");try{const sql=d.prepare("SELECT "+viewerRealModelSql("x")+" ok FROM (SELECT ? x)");for(const n of ["SCOOTER CEP K-B_BOY","GIRL KIT KÜÇÜK BOY","LOKI B-BOY.jpg","MODEL PSD"])assert.equal(sql.get(n)?.ok,0,n);assert.equal(sql.get("PAWAT")?.ok,1);}finally{d.close();}});
import {readSmallImages,currentSmallImageSource,SMALL_IMAGE_SCOPE} from "./desen-small-image-index.ts";
test("cached D1 thumbnails follow current DESEN read binding and tenant",async()=>{
 const d=new DatabaseSync(":memory:");try{
 d.exec(`CREATE TABLE file_hub_assets(id TEXT,main_company_slug TEXT,status TEXT,source_type TEXT,extension TEXT,file_name TEXT,metadata TEXT);
 CREATE TABLE file_hub_locations(id TEXT,file_asset_id TEXT,main_company_slug TEXT,is_available INTEGER,provider_file_id TEXT,provider_modified_at TEXT,storage_connection_id TEXT,relative_path TEXT);
 CREATE TABLE file_hub_connections(id TEXT,main_company_slug TEXT,is_active INTEGER,provider_type TEXT);
 CREATE TABLE file_hub_relations(file_asset_id TEXT,main_company_slug TEXT,entity_type TEXT,relation_type TEXT,entity_id TEXT,metadata TEXT);
 CREATE TABLE model_records(id TEXT,main_company_slug TEXT,deleted_at TEXT,image_url TEXT,status TEXT,company_id TEXT,customer_id TEXT);
 CREATE TABLE file_hub_bindings(storage_connection_id TEXT,main_company_slug TEXT,module_code TEXT,purpose_code TEXT,root_path TEXT,read_enabled INTEGER,sync_enabled INTEGER);
 CREATE TABLE json_store(scope TEXT,main_company_slug TEXT,file_name TEXT,data TEXT);
 INSERT INTO file_hub_assets VALUES('asset','tenant','AVAILABLE','CLOUD_API','JPG','PAWAT.jpg','{"providerSha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}');
 INSERT INTO file_hub_locations VALUES('loc','asset','tenant',1,'provider','stamp','conn','DESEN/MODELLER/PAWAT.jpg');
 INSERT INTO file_hub_connections VALUES('conn','tenant',1,'GOOGLE_DRIVE');
 INSERT INTO file_hub_relations VALUES('asset','tenant','MODEL','MODEL_IMAGE','model','{}');
 INSERT INTO model_records VALUES('model','tenant',NULL,'/api/file-hub/files/asset/preview','ACTIVE','customer','customer');
 INSERT INTO file_hub_bindings VALUES('conn','tenant','DESEN','MODEL_IMAGE','DESEN/MODELLER',1,1);`);
 const db={prepare:(sql:string)=>({bind:(...args:any[])=>({all:async()=>({results:d.prepare(sql).all(...args)})})})};
 const source=await currentSmallImageSource(db,"tenant","asset");assert.ok(source);
 const bytes=new Uint8Array([255,216,255,224,0,16,74,70,73,70,0,1]),data=smallImageEncode(bytes,"image/jpeg",smallImageVersion(source));
 d.prepare("INSERT INTO json_store VALUES(?,?,?,?)").run(SMALL_IMAGE_SCOPE,"tenant","asset",JSON.stringify(data));
 assert.equal((await readSmallImages(db,"tenant",["asset"])).size,1);
 // Private DTF uses the same scope and cache reader, not a published cover.
 d.exec("UPDATE file_hub_assets SET file_name='PAWAT DTF.jpg'; UPDATE file_hub_locations SET relative_path='DESEN/MODELLER/PAWAT DTF.jpg'; UPDATE file_hub_relations SET relation_type='DTF_IMAGE',metadata=json_object('isDtf',1,'viewerPublished',0)");
 assert.equal((await readSmallImages(db,"tenant",["asset"])).size,1);
 d.exec("UPDATE file_hub_relations SET metadata=json_object('isDtf',1,'designRevision',json_object('state','HISTORY'))");
 assert.equal((await readSmallImages(db,"tenant",["asset"])).size,0);
 d.exec("UPDATE file_hub_relations SET metadata=json_object('isDtf',1,'viewerPublished',0); UPDATE model_records SET customer_id='other'");
 assert.equal((await readSmallImages(db,"tenant",["asset"])).size,0);
 d.exec("UPDATE model_records SET customer_id='customer'");
 assert.equal((await readSmallImages(db,"other",["asset"])).size,0);
 d.exec("UPDATE file_hub_bindings SET read_enabled=0");
 assert.equal((await readSmallImages(db,"tenant",["asset"])).size,0);assert.equal(await currentSmallImageSource(db,"tenant","asset"),null);
 d.exec("UPDATE file_hub_bindings SET read_enabled=1,root_path='OTHER'");
 assert.equal((await readSmallImages(db,"tenant",["asset"])).size,0);
 }finally{d.close();}
});
test("DTF and technical covers are excluded from warm index and catalogue SQL",()=>{const d=new DatabaseSync(":memory:");try{const sql=d.prepare("SELECT "+viewerCoverFileSql("x")+" ok FROM (SELECT ? x)");for(const n of ["PAWAT DTF.jpg","PAWAT_DTF.jpg","PAWAT-DTF.jpeg","PAWAT DTF  .png","DTF.webp","GIRL KIT KÜÇÜK BOY.jpg","model-EMP-REV1-PANTONE-ONIZLEME.jpg"])assert.equal(sql.get(n)?.ok,0,n);assert.equal(sql.get("PAWAT.jpg")?.ok,1);assert.equal(sql.get("DTF STYLE.jpg")?.ok,1);}finally{d.close();}});

import {readFileSync} from "node:fs";
test("agent preview compatibility stays on existing private R2 route; cloud small route never fetches original",()=>{const s=readFileSync(new URL("file-hub-preview.ts",import.meta.url),"utf8");assert.match(s,/if\(smallOnly&&upper\(asset.source_type\)==="CLOUD_API"\)\{/);const branch=s.slice(s.indexOf('if(smallOnly&&upper(asset.source_type)'),s.indexOf('if (["PDF","XML"].includes(ext))'));assert.match(branch,/readOrBuildDesenSmallImage/);assert.match(branch,/SMALL_PREVIEW_PENDING/);assert.doesNotMatch(branch,/readVerifiedCloudDesignImage|FILES.get/);assert.match(s,/let object = key && status==="READY" \? await c.env.FILES.get\(key\) : null/);});
