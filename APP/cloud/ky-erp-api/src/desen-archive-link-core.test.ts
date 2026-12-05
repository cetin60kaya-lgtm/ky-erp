import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {archiveReviewFields,equalArchiveProof,INSERT_ARCHIVE_REVIEW_RELATIONS,PUBLISH_ARCHIVE_REVIEW_RELATIONS} from "./desen-archive-link-core.ts";
import {readFileSync} from "node:fs";
test("review is separate, requires content confirmation, part, revision and outgoing BOY",()=>{
 const valid={confirmedContent:true,part:"FRONT",designRevision:"R1",evidenceNote:"Verified customer source",boy:"33"};
 assert.equal(archiveReviewFields(valid,"OUTGOING_DESIGN").part,"FRONT");
 assert.throws(()=>archiveReviewFields({...valid,part:"MODEL"},"OUTGOING_DESIGN"));
 assert.throws(()=>archiveReviewFields({...valid,confirmedContent:false},"MODEL_SOURCE"));
 assert.equal(equalArchiveProof({providerRevision:"1"},{providerRevision:"2"}),false);
});
function fixture(){
 const db=new DatabaseSync(":memory:");
 db.exec(readFileSync(new URL("../migrations/0030_file_hub_multistorage.sql",import.meta.url),"utf8"));
 db.exec("CREATE TABLE model_records(id TEXT,main_company_slug TEXT,company_id TEXT,customer_id TEXT,status TEXT,deleted_at TEXT,image_url TEXT); CREATE TABLE companies(id TEXT,main_company_slug TEXT,is_active INTEGER,deleted_at TEXT); CREATE TABLE file_hub_cloud_connection_accounts(connection_id TEXT,main_company_slug TEXT,oauth_account_id TEXT); INSERT INTO file_hub_cloud_connection_accounts VALUES('conn','tenant','oauth'); INSERT INTO companies VALUES('customer','tenant',1,NULL); INSERT INTO model_records VALUES('model','tenant','customer','customer','ACTIVE',NULL,'old-cover'); INSERT INTO file_hub_connections(id,main_company_slug,provider_type,name,sync_mode,created_at,updated_at) VALUES('conn','tenant','GOOGLE_DRIVE','Drive','CLOUD_API','t','t');");
 const roles=["MODEL_SOURCE","MODEL_IMAGE","PLACEMENT","OUTGOING_DESIGN"],items=roles.map((role,i)=>({relationId:"r"+i,assetId:"a"+i,locationId:"l"+i,connectionId:"conn",providerFileId:"f"+i,relativePath:"role"+i+"/file"+i,fileName:"file"+i,providerModifiedAt:"rev",sha256:"a".repeat(64),sizeBytes:10,assetUpdatedAt:"t",locationUpdatedAt:"t",bindingId:"b"+i,rootPath:"role"+i,connectionRootSetting:"root",oauthAccountId:"oauth",reviewId:"review"+i,role,metadata:JSON.stringify({archiveReviewId:"review"+i})}));
 for(const p of items){
  db.prepare("INSERT INTO file_hub_bindings(id,main_company_slug,module_code,purpose_code,storage_connection_id,root_path,created_at,updated_at) VALUES(?,'tenant','DESEN',?,'conn',?,'t','t')").run(p.bindingId,p.role,p.rootPath);
  db.prepare("INSERT INTO file_hub_assets(id,main_company_slug,file_name,size_bytes,metadata,first_seen_at,last_seen_at,created_at,updated_at) VALUES(?,'tenant',?,10,?,'t','t','t','t')").run(p.assetId,p.fileName,JSON.stringify({providerSha256:p.sha256}));
  db.prepare("INSERT INTO file_hub_locations(id,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,provider_modified_at,last_seen_at,created_at,updated_at) VALUES(?,'tenant',?,'conn',?,?,'rev','t','t','t')").run(p.locationId,p.assetId,p.providerFileId,p.relativePath);
  db.prepare("INSERT INTO file_hub_events(id,main_company_slug,file_asset_id,event_type,actor_type,actor_id,details,created_at) VALUES(?,'tenant',?,'DESEN_ARCHIVE_OPERATOR_REVIEW','USER','operator',?,'t')").run(p.reviewId,p.assetId,JSON.stringify({proof:{...p,modelId:"model",companyId:"customer"}}));
 }
 const link=(tenant="tenant")=>db.prepare(INSERT_ARCHIVE_REVIEW_RELATIONS).run(JSON.stringify(items),tenant,"model","customer","t");
 return {db,link,items};
}
test("four exact roles attach once, no cover or provider mutation, other tenant cannot attach",()=>{
 const {db,link}=fixture();
 assert.equal(Number(link("other").changes),0);
 assert.equal(Number(link().changes),4);
 assert.equal(Number(link().changes),0);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM file_hub_relations WHERE is_primary=0").get()!.n,4);
 assert.equal(db.prepare("SELECT image_url FROM model_records").get()!.image_url,"old-cover");
 assert.equal(db.prepare("SELECT COUNT(*) n FROM file_hub_locations").get()!.n,4);
 db.close();
});
test("one stale revision aborts the whole model group",()=>{
 const {db,link}=fixture();
 db.exec("UPDATE file_hub_locations SET provider_modified_at='changed' WHERE id='l2'");
 assert.equal(Number(link().changes),0);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM file_hub_relations").get()!.n,0);
 db.close();
});

test("mobile publication is separate; non-cover image cannot replace existing cover",()=>{
 const {db,link,items}=fixture();assert.equal(Number(link().changes),4);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM file_hub_relations WHERE json_extract(metadata,'$.viewerPublished')=1").get()!.n,0);
 const publish=(rows:typeof items)=>db.prepare(PUBLISH_ARCHIVE_REVIEW_RELATIONS).run(JSON.stringify(rows),"tenant","model","customer","t");
 assert.equal(Number(publish(items).changes),0);
 assert.equal(Number(publish(items.filter(p=>p.role!=="MODEL_IMAGE")).changes),3);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM file_hub_relations WHERE json_extract(metadata,'$.viewerPublished')=1").get()!.n,3);
 assert.equal(db.prepare("SELECT image_url FROM model_records").get()!.image_url,"old-cover");db.close();
});

test("existing non-archive link can publish only via fresh actual review event and remains non-destructively linked",()=>{
 const {db,link,items}=fixture();assert.equal(Number(link().changes),4);
 const p=items[0];db.exec("UPDATE file_hub_relations SET source='MANUAL',metadata='{\"legacy\":1}' WHERE file_asset_id='a0'");
 const publish=(rows:typeof items)=>db.prepare(PUBLISH_ARCHIVE_REVIEW_RELATIONS).run(JSON.stringify(rows),"tenant","model","customer","t");
 assert.equal(Number(publish([{...p,reviewId:"forged"}]).changes),0);
 assert.equal(Number(publish([p]).changes),1);
 const row=db.prepare("SELECT source,metadata FROM file_hub_relations WHERE file_asset_id='a0'").get()!;
 assert.equal(row.source,"MANUAL");assert.equal(JSON.parse(String(row.metadata)).legacy,1);
 db.close();
});
