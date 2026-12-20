const fs=require('fs'),assert=require('assert/strict'),{DatabaseSync}=require('node:sqlite');
const base='./node_modules';
const code=require("esbuild").buildSync({stdin:{contents:fs.readFileSync('src/file-hub-cloud-oauth.ts','utf8')+'\nexport function fixtures(f){connectionAccount=f.account;providerJson=f.provider;googleChildrenPage=f.page;syncCloudDesignBinding=async()=>null;runCloudDesignRecoveryBatch=syncRecentBoundGoogleImages=backfillIndexedCloudModelImages=async()=>0;backfillIndexedCloudDesignFiles=async()=>({matched:0});} export {runGoogleSyncBatch,upsertCloudFile, uniqueDriveChanges, syncFileHubDesignModel, insertCloudDesignRelation};',resolveDir:process.cwd()+'/src',loader:'ts'},bundle:true,write:false,platform:'node',format:'cjs',nodePaths:[require('path').resolve(base)],external:['cloudflare:*']}).outputFiles[0].text;
const mod={exports:{}};new Function('module','exports','require',code)(mod,mod.exports,require);
const sql=new DatabaseSync(':memory:');
sql.exec('CREATE TABLE file_hub_assets(id PRIMARY KEY,main_company_slug,logical_key UNIQUE,file_name,extension,mime_type,size_bytes,status,source_type,preview_storage_key,preview_status,metadata,first_seen_at,last_seen_at,created_at,updated_at); CREATE TABLE file_hub_locations(id PRIMARY KEY,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,location_role,is_available,provider_modified_at,last_seen_at,created_at,updated_at); CREATE TABLE file_hub_relations(id,relation_type,is_primary,confidence,source,metadata,created_at,updated_at,file_asset_id,entity_type,entity_id,main_company_slug); CREATE TABLE model_records(id,main_company_slug,model_name,model_code,company_id,customer_id,customer_name,status,raw,created_at,image_url,deleted_at,updated_at);CREATE TABLE json_store(id PRIMARY KEY,scope,main_company_slug,file_name,data,created_at,updated_at)');
const DB={prepare:q=>({all:async()=>({results:sql.prepare(q).all()}),bind:(...p)=>({all:async()=>({results:sql.prepare(q).all(...p)}),first:async()=>sql.prepare(q).get(...p)||null,run:()=>({meta:sql.prepare(q).run(...p)})})}),batch:async arr=>arr.map(x=>x.run())};
(async()=>{const page=['invoice.xml','invoice.pdf','model.jpg','layout.png','plate.psd'].map((name,i)=>({fileId:String(i),file:{id:String(i),name,size:123,mimeType:'application/octet-stream',modifiedAt:'2026-12-20T00:00:00Z'}}));
const ids=new Set();for(const pass of [1,2]){let changes=0;for(const {file} of mod.exports.uniqueDriveChanges([...page,...page])){const out=await mod.exports.upsertCloudFile({env:{DB}},'test','drive','GOOGLE_DRIVE',file,file.name,new Date().toISOString());ids.add(out.assetId);changes+=Number(out.changed)}console.log({pass,changes,ids:ids.size});assert.equal(changes,pass===1?5:0);assert.equal(ids.size,5)}assert.equal(sql.prepare('SELECT COUNT(*) n FROM file_hub_locations').get().n,5);await checkModels();await revisions();await delta()})()

async function checkModels(){
 const c={env:{DB}};
 for(const id of ['A','B'])sql.prepare("INSERT INTO model_records(id,main_company_slug,model_name,model_code,company_id,status,raw) VALUES(?,'test',?,?,'firm','ACTIVE','{}')").run(id,id,id);
 for(let pass=0;pass<2;pass++){
  for(const [canonicalModelId,fileName,purposeCode,expected] of [
    ['A','model.jpg','MODEL_IMAGE','MODEL_IMAGE'],
    ['A','layout.png','PLACEMENT','PLACEMENT_IMAGE'],
    ['A','plate.psd','MODEL_SOURCE','SOURCE_PSD'],
    ['B','plate.psd','MODEL_SOURCE','SOURCE_PSD']]){
   const fileAssetId=sql.prepare('SELECT id FROM file_hub_assets WHERE file_name=?').get(fileName).id;
   const result=await mod.exports.syncFileHubDesignModel(c,{slug:'test',companyId:'firm',canonicalModelId,modelName:canonicalModelId,fileAssetId,fileName,purposeCode,extension:fileName.split('.')[1],providerType:'GOOGLE_DRIVE',relativePath:fileName});
   assert.equal(result?.role,expected);
   await mod.exports.insertCloudDesignRelation(c,'test',fileAssetId,result.modelId,result.role);
  }
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM file_hub_relations').get().n,4);
  assert.equal(sql.prepare("SELECT COUNT(DISTINCT file_asset_id) n FROM file_hub_relations WHERE relation_type='SOURCE_PSD'").get().n,1);
  for(const {file_name,data} of sql.prepare('SELECT file_name,data FROM json_store').all())assert.equal(JSON.parse(data).files.length,file_name==='A'?3:1);
  console.log({pass,models:2,relations:4,sharedPsd:1});
 }
}

async function revisions(){
 const file={id:"1",name:"invoice.pdf",mimeType:"application/pdf",size:123,modifiedAt:"2026-12-20T00:00:00Z",checksum:"old"};
 const save=()=>mod.exports.upsertCloudFile({env:{DB}},"test","drive","GOOGLE_DRIVE",file,file.name,new Date().toISOString());
 const {assetId}=await save();
 const read=()=>sql.prepare("SELECT * FROM file_hub_assets WHERE id=?").get(assetId);
 sql.prepare("UPDATE file_hub_assets SET metadata=json_set(metadata,'$.accountingImportState','NEEDS_REVIEW'),preview_status='READY',preview_storage_key='old' WHERE id=?").run(assetId);
 file.webUrl="other";await save();assert.equal(JSON.parse(read().metadata).accountingImportState,"NEEDS_REVIEW");
 file.checksum="fixed";await save();assert.equal(JSON.parse(read().metadata).accountingImportState,"RETRY");assert.equal(read().preview_storage_key,null);
 sql.prepare("UPDATE file_hub_assets SET metadata=json_set(metadata,'$.accountingImportState','ATTACHED') WHERE id=?").run(assetId);
 file.checksum="new";await save();assert.equal(JSON.parse(read().metadata).accountingImportState,"ATTACHED");
 console.log("Corrected PDF eligible once, stale preview cleared, ATTACHED preserved");
}

async function delta(){
 const {fixtures,runGoogleSyncBatch,runFileHubCloudScheduledSync}=mod.exports;
 sql.exec("CREATE TABLE file_hub_connections(id,main_company_slug,metadata,connection_status,last_error,last_sync_at,updated_at,is_active,sync_mode,provider_type);CREATE TABLE file_hub_bindings(id,main_company_slug,storage_connection_id,sync_enabled,read_enabled,module_code,purpose_code,root_path);CREATE TABLE file_hub_cloud_connection_accounts(connection_id,main_company_slug)");
 function seed(id,meta){
  sql.prepare("INSERT INTO file_hub_connections VALUES(?,?,?,'CONNECTED',NULL,NULL,?,1,'CLOUD_API','GOOGLE_DRIVE')").run(id,id,JSON.stringify(meta),id);
  sql.prepare("INSERT INTO file_hub_bindings VALUES(?,?,?,1,1,'E_BELGE','E_DOCUMENT','')").run(id,id,id);
 }
 seed("a",{});
 const row=id=>sql.prepare("SELECT * FROM file_hub_connections WHERE id=?").get(id);
 let baseline=0,scans=0,elapsed=0;
 const calls=[];
 fixtures({
  account:async(c,slug,id)=>({link:{...row(id),connection_metadata:row(id).metadata,remote_root_id:"rootID"},accessToken:id}),
  page:async()=>{scans++;return {children:[],nextPageToken:scans===1?"page2":""}},
  provider:async(url,id)=>{
   if(url.includes("startPageToken")){if(!baseline++)throw Error("offline");return {startPageToken:"1"}}
   const n=Number(new URL(url).searchParams.get("pageToken"));
   calls.push([id,n,elapsed]);
   const file={id:"late",name:"late.xml",parents:["rootID"],mimeType:"application/xml",modifiedTime:"2026-12-20"};
   return {changes:id==="a"?Array.from({length:n===4?1:25},(_,i)=>{const key=n===1&&i<2?"late":"change-"+n+"-"+i;return {fileId:key,file:{...file,id:key,name:key+".xml"}}}):[],...(id==="a"&&n<4?{nextPageToken:String(n+1)}:{newStartPageToken:"5"})};
  }
 });
 const step=()=>runGoogleSyncBatch({env:{DB}},"a","a",1,true);
 await assert.rejects(step(),/offline/);assert.equal(scans,0);assert.equal(row("a").last_sync_at,null);
 assert.equal((await step()).inProgress,true);
 assert.equal((await step()).completed,true);
 assert.equal(baseline,2);
 assert.equal(scans,2);
 seed("b",{cloudSyncProgress:{completedAt:new Date().toISOString()},cloudDeltaToken:"1"});
 const timer=global.setTimeout;
 global.setTimeout=(fn,ms)=>{elapsed+=ms;fn()};
 try{await runFileHubCloudScheduledSync({DB});elapsed=300000;await runFileHubCloudScheduledSync({DB})}finally{global.setTimeout=timer}
 console.log({calls,errors:[row("a").last_error,row("b").last_error]});
 assert.deepEqual(calls.filter(c=>c[0]==="a").map(c=>c[1]),[1,2,3,4]);
 assert.ok(calls.some(c=>c[0]==="b"&&c[2]<300000));
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM file_hub_locations WHERE provider_file_id='late'").get().n,1);
 assert.equal(JSON.parse(row("a").metadata).cloudDeltaToken,"5");
 seed("legacy",{cloudSyncCursor:{rootId:"rootID",pages:1,files:1,queue:[{id:"old",path:"old"}]}});
 await assert.rejects(runGoogleSyncBatch({env:{DB}},"legacy","legacy",1,true),/GOOGLE_BASELINE_REVIEW_REQUIRED/);
 assert.equal(row("legacy").last_sync_at,null);
 assert.equal(baseline,2);
 assert.equal(scans,2);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM file_hub_locations WHERE main_company_slug='a'").get().n,75);
}
