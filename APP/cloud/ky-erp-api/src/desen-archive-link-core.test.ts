import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {archiveReviewFields,equalArchiveProof,INSERT_ARCHIVE_REVIEW_RELATIONS,PUBLISH_ARCHIVE_REVIEW_RELATIONS,CORRECT_ARCHIVE_PLACEMENT_RELATION} from "./desen-archive-link-core.ts";
import {reviewedArchiveImageSql} from "./desen-viewer-core.ts";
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
 const roles=["MODEL_SOURCE","MODEL_IMAGE","PLACEMENT","OUTGOING_DESIGN"],items=roles.map((role,i)=>({relationId:"r"+i,assetId:"a"+i,locationId:"l"+i,connectionId:"conn",providerFileId:"f"+i,relativePath:"role"+i+"/file"+i,fileName:"file"+i,providerModifiedAt:"rev",sha256:String(i+1).repeat(64),sizeBytes:10,assetUpdatedAt:"t",locationUpdatedAt:"t",bindingId:"b"+i,rootPath:"role"+i,connectionRootSetting:"root",oauthAccountId:"oauth",reviewId:"review"+i,role,metadata:JSON.stringify({archiveReviewId:"review"+i})}));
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

test("reviewed non-cover image publishes separately without replacing the cover",()=>{
 const {db,link,items}=fixture();assert.equal(Number(link().changes),4);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM file_hub_relations WHERE json_extract(metadata,'$.viewerPublished')=1").get()!.n,0);
 const publish=(rows:typeof items)=>db.prepare(PUBLISH_ARCHIVE_REVIEW_RELATIONS).run(JSON.stringify(rows),"tenant","model","customer","t");
 assert.equal(Number(publish(items.map(p=>p.role==="MODEL_IMAGE"?{...p,reviewId:"forged"}:p)).changes),0);
 assert.equal(Number(publish(items).changes),4);
 assert.equal(db.prepare("SELECT json_extract(metadata, '$.viewerArchiveReviewId') AS review_id FROM file_hub_relations WHERE relation_type='MODEL_IMAGE'").get()!.review_id,"review1");
 assert.equal(db.prepare("SELECT COUNT(*) n FROM file_hub_relations WHERE json_extract(metadata,'$.viewerPublished')=1").get()!.n,4);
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

test("viewer checks the linked audit event for the exact non-cover model and revision",()=>{
 const {db,link,items}=fixture(); link();
 const query=db.prepare(`SELECT CASE WHEN ${reviewedArchiveImageSql} THEN 1 ELSE 0 END ok FROM file_hub_relations r JOIN file_hub_assets a ON a.id=r.file_asset_id JOIN file_hub_locations l ON l.file_asset_id=a.id WHERE r.file_asset_id='a1'`);
 assert.equal(query.get()!.ok,0);
 assert.equal(Number(db.prepare(PUBLISH_ARCHIVE_REVIEW_RELATIONS).run(JSON.stringify([items[1]]),"tenant","model","customer","t").changes),1);
 assert.equal(query.get()!.ok,1);
 db.exec("UPDATE model_records SET company_id='other', customer_id='other' WHERE id='model'");
 assert.equal(query.get()!.ok,0);
 db.exec("UPDATE model_records SET company_id='customer', customer_id='customer' WHERE id='model'");
 db.exec("UPDATE file_hub_locations SET provider_modified_at='new' WHERE id='l1'");
 assert.equal(query.get()!.ok,0);
 db.close();
});

function correctionFixture(){
 const {db,link,items}=fixture();assert.equal(Number(link().changes),4);
 db.exec("UPDATE file_hub_relations SET relation_type='MODEL_PDF',source='MANUAL',metadata='{\"legacy\":1}' WHERE id='r2'");
 const candidate={...items[2],correction:{id:"r2",role:"MODEL_PDF",updatedAt:"t"}};
 db.prepare("UPDATE file_hub_events SET details=? WHERE id='review2'").run(
  JSON.stringify({proof:{...candidate,modelId:"model",companyId:"customer"}}));
 const correct=(actor="operator",company="customer")=>Number(db.prepare(CORRECT_ARCHIVE_PLACEMENT_RELATION).run(JSON.stringify([candidate]),"tenant","model",company,"changed",actor).changes);
 return {db,correct,candidate};
}
test("approved exact PDF changes role in place, preserves metadata and no automatic publication",()=>{
 const {db,correct}=correctionFixture();
 assert.equal(correct("another-actor"),0);assert.equal(correct("operator","wrong"),0);
 assert.equal(correct(),1);assert.equal(correct(),0);
 const row=db.prepare("SELECT id,relation_type,source,metadata FROM file_hub_relations WHERE id='r2'").get()!;
 assert.equal(row.relation_type,"PLACEMENT");assert.equal(row.source,"MANUAL");
 assert.deepEqual(JSON.parse(String(row.metadata)),{legacy:1,archivePlacementCorrection:{previousRole:"MODEL_PDF",reviewId:"review2"}});
 assert.equal(db.prepare("SELECT COUNT(*) n FROM file_hub_relations").get()!.n,4);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM file_hub_locations").get()!.n,4);
 assert.equal(db.prepare("SELECT image_url FROM model_records").get()!.image_url,"old-cover");db.close();
});
test("placement correction refuses changed revision, changed relation, published or another asset",()=>{
 const changes=[
  "UPDATE file_hub_locations SET provider_modified_at='changed' WHERE id='l2'",
  "UPDATE file_hub_relations SET updated_at='other' WHERE id='r2'",
  "UPDATE file_hub_relations SET metadata='{\"viewerPublished\":1}' WHERE id='r2'",
  "UPDATE file_hub_assets SET file_name='file2' WHERE id='a0'",
 ];
 for(const change of changes){
  const {db,correct}=correctionFixture();db.exec(change);
  assert.equal(correct(),0,change);
  assert.equal(db.prepare("SELECT relation_type FROM file_hub_relations WHERE id='r2'").get()!.relation_type,"MODEL_PDF");db.close();
 }
});
