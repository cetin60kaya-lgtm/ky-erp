import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync,writeFileSync,readFileSync,mkdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,dirname} from "node:path";
import {CLOUD_RGB_PREVIEW_SOURCE_SQL,CLOUD_RGB_PREVIEW_PUBLISH_SQL,cloudRgbPreviewSource,cloudRgbPreviewProof,cloudRgbPreviewPublishArgs,providerMatchesRgbSource,verifyCloudRgbPreview} from "./file-hub-preview-revision.ts";
const sha="a".repeat(64),stamp="2026-12-12T00:00:00.000Z",tenant="qa-only",asset="qa-img";
const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=","base64");
function fixture(path=":memory:"){
 const db=new DatabaseSync(path);
 db.exec(`CREATE TABLE file_hub_assets(id TEXT PRIMARY KEY,main_company_slug TEXT,extension TEXT,mime_type TEXT,status TEXT,source_type TEXT,preview_status TEXT,preview_storage_key TEXT,size_bytes INTEGER,metadata TEXT,updated_at TEXT);
 CREATE TABLE file_hub_locations(id TEXT PRIMARY KEY,main_company_slug TEXT,file_asset_id TEXT,storage_connection_id TEXT,provider_file_id TEXT,provider_modified_at TEXT,is_available INTEGER);
 CREATE TABLE file_hub_connections(id TEXT PRIMARY KEY,main_company_slug TEXT,provider_type TEXT,is_active INTEGER);`);
 db.prepare("INSERT INTO file_hub_assets VALUES(?,?,'PNG','image/png','AVAILABLE','CLOUD_API','NONE',NULL,100,?,?)").run(asset,tenant,JSON.stringify({providerSha256:sha}),stamp);
 db.prepare("INSERT INTO file_hub_connections VALUES('conn',?,'GOOGLE_DRIVE',1)").run(tenant);
 db.prepare("INSERT INTO file_hub_locations VALUES('loc',?,?,'conn','provider',?,1)").run(tenant,asset,stamp);
 return db;
}
const read=(db:DatabaseSync,slug=tenant)=>db.prepare(CLOUD_RGB_PREVIEW_SOURCE_SQL).get(slug,asset);
const publish=(db:DatabaseSync,source:NonNullable<ReturnType<typeof cloudRgbPreviewSource>>,key:string)=>Number(db.prepare(CLOUD_RGB_PREVIEW_PUBLISH_SQL).run(...cloudRgbPreviewPublishArgs(source,key,stamp)).changes);
test("real SQLite and on-disk preview bytes survive close/reopen; exact source proof",async()=>{
 const dir=mkdtempSync(join(tmpdir(),"desen-preview-qa-"));let db=fixture(join(dir,"qa.sqlite"));
 try{const source=cloudRgbPreviewSource(read(db))!;assert.ok(source);
 const proof=await cloudRgbPreviewProof(source,png),file=join(dir,proof.key);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,png);writeFileSync(file+".json",JSON.stringify(proof));
 assert.equal(publish(db,source,proof.key),1);db.close();db=new DatabaseSync(join(dir,"qa.sqlite"));
 const row=read(db)!;assert.equal(row.preview_storage_key,proof.key);assert.equal(row.preview_status,"READY");
 assert.equal(await verifyCloudRgbPreview(cloudRgbPreviewSource(row)!,proof.key,JSON.parse(readFileSync(file+".json","utf8")),readFileSync(file)),true);
 assert.equal(cloudRgbPreviewSource(read(db,"another-tenant")),null);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
test("source revision changes after R2 write: stale compare-and-swap fails",async()=>{
 const db=fixture();try{const old=cloudRgbPreviewSource(read(db))!,proof=await cloudRgbPreviewProof(old,png);
 db.prepare("UPDATE file_hub_assets SET metadata=? WHERE id=?").run(JSON.stringify({providerSha256:"b".repeat(64)}),asset);
 const current=cloudRgbPreviewSource(read(db))!;assert.equal(publish(db,old,proof.key),0);assert.equal(await verifyCloudRgbPreview(current,proof.key,proof,png),false);
 const next=await cloudRgbPreviewProof(current,png);assert.notEqual(next.key,proof.key);assert.equal(publish(db,current,next.key),1);
 }finally{db.close();}
});
test("other tenant, corruption, old cache key and provider mismatch reject",async()=>{
 const db=fixture();try{const source=cloudRgbPreviewSource(read(db))!,p=await cloudRgbPreviewProof(source,png),bad=new Uint8Array(png);bad[bad.length-1]^=1;
 assert.equal(await verifyCloudRgbPreview(source,p.key,p,bad),false);assert.equal(await verifyCloudRgbPreview(source,p.key,undefined,png),false);
 assert.equal(await verifyCloudRgbPreview(source,"file-hub/previews/cloud/qa-only/qa-img",p,png),false);
 assert.equal(publish(db,{...source,tenant:"another"},p.key),0);
 const meta={id:"provider",modifiedTime:stamp,sha256Checksum:sha,size:"100",mimeType:"image/png",trashed:false};assert.equal(providerMatchesRgbSource(source,meta),true);assert.equal(providerMatchesRgbSource(source,{...meta,trashed:true}),false);assert.equal(providerMatchesRgbSource(source,{...meta,modifiedTime:"new"}),false);
 }finally{db.close();}
});
test("duplicate location or disconnected connection blocks both read and publication",async()=>{
 const db=fixture();try{const source=cloudRgbPreviewSource(read(db))!,p=await cloudRgbPreviewProof(source,png);
 db.prepare("INSERT INTO file_hub_locations VALUES('other',?,?,'conn','different',?,1)").run(tenant,asset,stamp);assert.equal(read(db),undefined);assert.equal(publish(db,source,p.key),0);
 db.exec("UPDATE file_hub_locations SET is_available=0 WHERE id='other'; UPDATE file_hub_connections SET is_active=0");assert.equal(read(db),undefined);assert.equal(publish(db,source,p.key),0);
 }finally{db.close();}
});
