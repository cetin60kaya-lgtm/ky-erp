import test from "node:test";
import assert from "node:assert/strict";
import {gunzipSync} from "node:zlib";
import {currentSmallImageSource,readSmallImage,readSmallImages,writeSmallImage,SMALL_IMAGE_SCOPE} from "./desen-small-image-index.ts";
import {viewerProofConditionSql} from "./desen-viewer-catalog-scope.ts";
import {preparePantoneArchive,executePantoneArchive,PANTONE_RECEIPT_SCOPE} from "./desen-job-pantone-archive.ts";
import {getPlatformProxy} from "wrangler";
import {fileURLToPath} from "node:url";
import {model360PublicIdentity} from "./model-360-identity-core.ts";
import {JOB_SCOPE,SOURCE_SQL,INSERT_REVISION_SQL,sourceOptions,printJobFields,printJobId,selectJobEvidence,prepareJobRevision,revisionInsertArgs,revisionStatus,LATEST_TYPES_SQL} from "./desen-print-jobs-core.ts";
import {CLOUD_RGB_PREVIEW_SOURCE_SQL,CLOUD_RGB_PREVIEW_PUBLISH_SQL,cloudRgbPreviewSource,cloudRgbPreviewProof,cloudRgbPreviewPublishArgs,verifyCloudRgbPreview,previewDigest} from "./file-hub-preview-revision.ts";

// Existing Wrangler dependency; isolated local workerd bindings, not a mock
// R2 object, production data, remote binding, provider write or new index.
test("local Cloudflare D1 and R2: canonical Model360, EMP and DTF, shared index, archive receipt simulation and stale-source rejection",{timeout:90000},async()=>{
 const proxy=await getPlatformProxy({configPath:fileURLToPath(new URL("../wrangler.production-local.jsonc",import.meta.url)),persist:false,remoteBindings:false});
 try{
  const db=proxy.env.DB as D1Database,bucket=proxy.env.FILES as R2Bucket;
  assert.ok(db&&bucket);
  const tenant="qa-desene2e",model="qa-model-e2e-01",customer="qa-customer",stamp="2026-12-12T00:00:00.000Z";
  await db.batch([
   db.prepare("CREATE TABLE model_records(id TEXT PRIMARY KEY,main_company_slug TEXT NOT NULL,model_name TEXT,model_code TEXT,company_id TEXT,customer_id TEXT,status TEXT,deleted_at TEXT,raw TEXT,image_url TEXT)"),
   db.prepare("CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT NOT NULL,main_company_slug TEXT NOT NULL,file_name TEXT NOT NULL,data TEXT,created_at TEXT,updated_at TEXT)"),
   db.prepare("CREATE TABLE file_hub_connections(id TEXT PRIMARY KEY,main_company_slug TEXT NOT NULL,provider_type TEXT NOT NULL,is_active INTEGER NOT NULL)"),
   db.prepare("CREATE TABLE file_hub_assets(id TEXT PRIMARY KEY,main_company_slug TEXT NOT NULL,file_name TEXT,extension TEXT,mime_type TEXT,sha256 TEXT,size_bytes INTEGER,status TEXT,source_type TEXT,preview_status TEXT,preview_storage_key TEXT,metadata TEXT,updated_at TEXT)"),
   db.prepare("CREATE TABLE file_hub_locations(id TEXT PRIMARY KEY,main_company_slug TEXT NOT NULL,file_asset_id TEXT NOT NULL,storage_connection_id TEXT NOT NULL,provider_file_id TEXT,provider_modified_at TEXT,is_available INTEGER NOT NULL,relative_path TEXT NOT NULL)"),
   db.prepare("CREATE TABLE file_hub_relations(id TEXT PRIMARY KEY,main_company_slug TEXT NOT NULL,file_asset_id TEXT NOT NULL,entity_type TEXT NOT NULL,entity_id TEXT NOT NULL,relation_type TEXT NOT NULL,metadata TEXT,source TEXT,UNIQUE(main_company_slug,file_asset_id,entity_type,entity_id,relation_type))"),
   db.prepare("CREATE TABLE file_hub_bindings(main_company_slug TEXT,storage_connection_id TEXT,module_code TEXT,purpose_code TEXT,root_path TEXT,read_enabled INTEGER,sync_enabled INTEGER)"),
   db.prepare("INSERT INTO file_hub_bindings VALUES(?,'qa-conn','DESEN','MODEL_IMAGE','DESEN/Görseller',1,1)").bind(tenant),
   db.prepare("INSERT INTO model_records VALUES(?,?,?,?,?,?,'ACTIVE',NULL,'{}','/api/file-hub/files/empimg/preview')").bind(model,tenant,"QA MODEL","QA MODEL",customer,customer),
   db.prepare("INSERT INTO file_hub_connections VALUES('qa-conn',?,'GOOGLE_DRIVE',1)").bind(tenant)
  ]);
  const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=","base64");
  const sha=await previewDigest(png);
  const docs=[["empimg","MODEL_IMAGE","JPG","image/jpeg"],["empsheet","MODEL_SOURCE","PNG","image/png"],["dtflayout","PLACEMENT","PDF","application/pdf"],["img","DTF_IMAGE","JPG","image/jpeg"],["pdf","RIP_PDF","PDF","application/pdf"],["prt","DTF_SOURCE","PRT","application/octet-stream"],["psd","MODEL_SOURCE","PSD","image/vnd.adobe.photoshop"],["mold","PLACEMENT","PDF","application/pdf"],["pantone","DTF_SOURCE","PNG","image/png"]];
  for(const [id,role,ext,mime] of docs){
   const hash=id==="pantone"||id==="empsheet"?sha:await previewDigest(new TextEncoder().encode(id));
   const filename=id==="empimg"?"QA MODEL.jpg":id==="img"?"QA MODEL DTF.jpg":id+"."+ext.toLowerCase();
   const folder=id==="empimg"||id==="img"?"Görseller":id==="mold"||id==="dtflayout"?"Yerleşim Dosyaları":id==="pdf"?"DTF PDF":"Modeller";
   await db.batch([
    db.prepare("INSERT INTO file_hub_assets VALUES(?,?,?,?,?,NULL,?,'AVAILABLE','CLOUD_API','NONE',NULL,?,?)").bind(id,tenant,filename,ext,mime,id==="pantone"?png.length:100,JSON.stringify({providerSha256:hash,providerFileId:"provider-"+id}),stamp),
    db.prepare("INSERT INTO file_hub_locations VALUES(?,?,?,'qa-conn',?,?,1,?)").bind("loc-"+id,tenant,id,"provider-"+id,stamp,"DESEN/"+folder+"/"+filename),
    db.prepare("INSERT INTO file_hub_relations VALUES(?,?,?,'MODEL',?,?,?,'CLOUD_RULE')").bind("rel-"+id,tenant,id,model,role,id==="img"?JSON.stringify({isDtf:true,viewerPublished:0}):"{}")
   ]);
  }
  const options=async()=>sourceOptions((await db.prepare(SOURCE_SQL).bind(tenant,model).all()).results);
  const sources=await options();
  const pick=(kind:string,id:string)=>({kind,relationId:"rel-"+id,sha256:sources.find(x=>x.assetId===id)!.sha256});
  const revision=async(type:string,stage:string,evidence:any[],extra:Record<string,any>={})=>{
   const fields=printJobFields({type,stage,part:"FRONT",size:"43",variant:"V1"}),jobId=await printJobId(tenant,model,fields);
   return {...prepareJobRevision(fields,selectJobEvidence(type,evidence,sources),{confirmed:true,...extra},"qa-operator",stamp),modelId:model,companyId:customer,jobId,revision:1};
  };
  const dtf=await revision("DTF","COLLECTION",[pick("JPEG","img"),pick("PDF","pdf"),pick("PRT","prt"),pick("LAYOUT","dtflayout"),pick("PANTONE_SHEET","pantone")],{whiteSpot:true,ripSettings:true,ripPdfSha256:pick("PDF","pdf").sha256,pantone:[{slot:"Renk 1",code:"17-1463 TCX",sample:[0,0,1,1]}]});
  const emp=await revision("EMP","PRODUCTION",[pick("JPEG","empimg"),pick("PSD","psd"),pick("MOLD","mold"),pick("PANTONE_SHEET","empsheet")],{pantone:[{slot:"Renk 1",code:"17-1463 TCX",sample:[0,0,1,1]}]});
  const insert=async(r:any)=>Number((await db.prepare(INSERT_REVISION_SQL).bind(...revisionInsertArgs(tenant,model,customer,r,0)).run()).meta.changes);
  assert.equal(await insert(dtf),1);assert.equal(await insert(emp),1);assert.equal(await insert(dtf),0);
  const records=(await db.prepare("SELECT data FROM json_store WHERE scope=? AND main_company_slug=?").bind(JOB_SCOPE,tenant).all()).results.map(x=>JSON.parse(String(x.data)));
  assert.equal(records.length,2);assert.equal(records.every(x=>x.modelId===model),true);
  assert.deepEqual((await db.prepare(LATEST_TYPES_SQL).bind(JOB_SCOPE,tenant).all()).results.map(r=>r.type).sort(),["DTF","EMP"]);
  const identity=model360PublicIdentity((await db.prepare("SELECT * FROM model_records WHERE id=? AND main_company_slug=?").bind(model,tenant).first())!);
  assert.equal(identity.qrUrl,"https://kyerp.net/mobile/desen/"+model);
  assert.equal(identity.model360Url,"https://kyerp.net/?modelId="+model);
  assert.equal(Number((await db.prepare("SELECT COUNT(*) n FROM model_records").first())!.n),1);
  for(const id of ["empimg","img"]){
   const src=await currentSmallImageSource(db,tenant,id);assert.ok(src);
   assert.ok(await writeSmallImage(db,tenant,id,src,png,"image/png"));
   assert.ok(await writeSmallImage(db,tenant,id,src,png,"image/png"));
  }
  assert.equal(Number((await db.prepare("SELECT COUNT(*) n FROM json_store WHERE scope=? AND main_company_slug=?").bind(SMALL_IMAGE_SCOPE,tenant).first())!.n),2);
  const published=await db.prepare("SELECT a.id FROM file_hub_assets a JOIN file_hub_relations r ON r.file_asset_id=a.id AND r.main_company_slug=a.main_company_slug JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug JOIN model_records m ON m.id=r.entity_id AND m.main_company_slug=r.main_company_slug WHERE m.id=? AND m.main_company_slug=? AND "+viewerProofConditionSql(true)).bind(model,tenant).all();
  assert.deepEqual(published.results.map(r=>r.id),["empimg"]);
  const mobile=await readSmallImages(db,tenant,published.results.map(r=>String(r.id)));
  assert.equal(mobile.size,1);assert.deepEqual(mobile.get("empimg").bytes,(await readSmallImage(db,tenant,"empimg")).bytes);
  assert.ok(await readSmallImage(db,tenant,"img"));assert.equal(await readSmallImage(db,"other-tenant","empimg"),null);
  await db.prepare("UPDATE file_hub_bindings SET read_enabled=0 WHERE main_company_slug=?").bind(tenant).run();
  assert.equal((await readSmallImages(db,tenant,["empimg","img"])).size,0);
  await db.prepare("UPDATE file_hub_bindings SET read_enabled=1 WHERE main_company_slug=?").bind(tenant).run();
  // Real JPEG fixture, NOT rendered Pantone art. R2 is a local byte-store
  // substitute for the Drive provider in this receipt test; no Google write.
  const jpeg=gunzipSync(Buffer.from("H4sIAAAAAAAC/+3OS07DMBCA4Rkcx64aNZ0mfahqHRH1HiyQKsEhuAp34gRdcAhoN9zEuOx4bNj/30he/JLHzm/5Q+aPx4ejqIpoGckXuRfvqqpyvhze+zo0MRTtdDpprF0srDXrVrt112+XZpvbzXa/H4ahW4+HMR12aUjXJVquhjrMYpyl3vr0b/kkFuunEJ2OcmPqTPOrLL+++k0suZ//rHKt+me13/UsjdPyijO5k5eTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJDn/P4JMYufW6VEAAA=","base64"));
  let writes=0;
  const modelRow=(await db.prepare("SELECT * FROM model_records WHERE id=?").bind(model).first())!;
  for(const rev of records){
   const input=await preparePantoneArchive(tenant,modelRow,rev,await options(),{rootPath:"DESEN/Görseller",connectionId:"qa-conn"},jpeg);
   const perform=async()=>{writes++;const key="qa-provider-simulation/"+input.fileName;await bucket.put(key,new Uint8Array(jpeg));const bytes=new Uint8Array(await (await bucket.get(key))!.arrayBuffer());return {assetId:"sim-"+input.jobId,sha256:await previewDigest(bytes),size:bytes.length};};
   const saved=await executePantoneArchive(db,input,perform);
   assert.equal(saved.status,"VERIFIED");assert.equal((await executePantoneArchive(db,input,perform)).assetId,saved.assetId);
  }
  assert.equal(writes,2);
  assert.equal(Number((await db.prepare("SELECT COUNT(*) n FROM json_store WHERE scope=?").bind(PANTONE_RECEIPT_SCOPE).first())!.n),2);
  assert.equal(Number((await db.prepare("SELECT COUNT(*) n FROM model_records").first())!.n),1);
  const getSource=async(slug=tenant)=>cloudRgbPreviewSource(await db.prepare(CLOUD_RGB_PREVIEW_SOURCE_SQL).bind(slug,"pantone").first());
  const src=(await getSource())!,proof=await cloudRgbPreviewProof(src,png);
  assert.equal(src.sourceSha256,sha);
  await bucket.put(proof.key,png,{httpMetadata:{contentType:"image/png"},customMetadata:{sourceVersion:proof.sourceVersion,previewSha256:proof.previewSha256}});
  const object=await bucket.get(proof.key);assert.ok(object);
  assert.equal(await verifyCloudRgbPreview(src,proof.key,object.customMetadata,new Uint8Array(await object.arrayBuffer())),true);
  assert.equal(Number((await db.prepare(CLOUD_RGB_PREVIEW_PUBLISH_SQL).bind(...cloudRgbPreviewPublishArgs(src,proof.key,stamp)).run()).meta.changes),1);
  assert.equal((await db.prepare(CLOUD_RGB_PREVIEW_SOURCE_SQL).bind(tenant,"pantone").first())!.preview_storage_key,proof.key);
  assert.equal(await getSource("other-tenant"),null);
  await db.prepare("UPDATE file_hub_assets SET metadata=? WHERE main_company_slug=? AND id='pantone'").bind(JSON.stringify({providerSha256:"b".repeat(64)}),tenant).run();
  assert.equal(Number((await db.prepare(CLOUD_RGB_PREVIEW_PUBLISH_SQL).bind(...cloudRgbPreviewPublishArgs(src,proof.key,stamp)).run()).meta.changes),0);
  assert.equal(await verifyCloudRgbPreview((await getSource())!,proof.key,object.customMetadata,png),false);
  assert.equal(revisionStatus(dtf,await options()),"SOURCE_CHANGED_REVIEW");
  assert.equal(revisionStatus(emp,await options()),"EMP_PSD_MOLD_LINKED");
  await db.prepare("UPDATE file_hub_assets SET metadata=? WHERE main_company_slug=? AND id='empimg'").bind(JSON.stringify({providerSha256:"c".repeat(64),providerFileId:"provider-empimg"}),tenant).run();
  assert.equal(await readSmallImage(db,tenant,"empimg"),null);assert.ok(await readSmallImage(db,tenant,"img"));
  assert.equal(await bucket.get(proof.key)!==null,true); // no deletion or overwrite of old cache bytes
 }finally{await proxy.dispose();}
});
