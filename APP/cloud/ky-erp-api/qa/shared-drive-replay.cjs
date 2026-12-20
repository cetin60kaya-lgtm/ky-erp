const fs=require('fs'),assert=require('assert/strict'),{DatabaseSync}=require('node:sqlite');
const base='./node_modules';
const code=require("esbuild").buildSync({stdin:{contents:fs.readFileSync('src/file-hub-cloud-oauth.ts','utf8')+'\nexport {upsertCloudFile, uniqueDriveChanges, syncFileHubDesignModel, insertCloudDesignRelation};',resolveDir:process.cwd()+'/src',loader:'ts'},bundle:true,write:false,platform:'node',format:'cjs',nodePaths:[require('path').resolve(base)],external:['cloudflare:*']}).outputFiles[0].text;
const mod={exports:{}};new Function('module','exports','require',code)(mod,mod.exports,require);
const sql=new DatabaseSync(':memory:');
sql.exec('CREATE TABLE file_hub_assets(id PRIMARY KEY,main_company_slug,logical_key UNIQUE,file_name,extension,mime_type,size_bytes,status,source_type,preview_status,metadata,first_seen_at,last_seen_at,created_at,updated_at); CREATE TABLE file_hub_locations(id PRIMARY KEY,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,location_role,is_available,provider_modified_at,last_seen_at,created_at,updated_at); CREATE TABLE file_hub_relations(id,relation_type,is_primary,confidence,source,metadata,created_at,updated_at,file_asset_id,entity_type,entity_id,main_company_slug); CREATE TABLE model_records(id,main_company_slug,model_name,model_code,company_id,customer_id,customer_name,status,raw,created_at,image_url,deleted_at,updated_at);CREATE TABLE json_store(id PRIMARY KEY,scope,main_company_slug,file_name,data,created_at,updated_at)');
const DB={prepare:q=>({all:async()=>({results:sql.prepare(q).all()}),bind:(...p)=>({all:async()=>({results:sql.prepare(q).all(...p)}),first:async()=>sql.prepare(q).get(...p)||null,run:()=>({meta:sql.prepare(q).run(...p)})})}),batch:async arr=>arr.map(x=>x.run())};
(async()=>{const page=['invoice.xml','invoice.pdf','model.jpg','layout.png','plate.psd'].map((name,i)=>({fileId:String(i),file:{id:String(i),name,size:123,mimeType:'application/octet-stream',modifiedAt:'2026-12-20T00:00:00Z'}}));
const ids=new Set();for(const pass of [1,2]){let changes=0;for(const {file} of mod.exports.uniqueDriveChanges([...page,...page])){const out=await mod.exports.upsertCloudFile({env:{DB}},'test','drive','GOOGLE_DRIVE',file,file.name,new Date().toISOString());ids.add(out.assetId);changes+=Number(out.changed)}console.log({pass,changes,ids:ids.size});assert.equal(changes,pass===1?5:0);assert.equal(ids.size,5)}assert.equal(sql.prepare('SELECT COUNT(*) n FROM file_hub_locations').get().n,5);await checkModels()})()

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
