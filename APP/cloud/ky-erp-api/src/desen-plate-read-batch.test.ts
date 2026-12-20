import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import {readPlateViewsInBatches} from "./desen-plate-read-batch.ts";

test("125 plates are delivered with 4 batches, preserving tenant, revision, order and primary path",async()=>{
 const sql=new DatabaseSync(":memory:");
 sql.exec("CREATE TABLE file_hub_assets(id TEXT,main_company_slug TEXT,file_name TEXT,size_bytes INTEGER,metadata TEXT,source_type TEXT,preview_status TEXT,status TEXT,extension TEXT); CREATE TABLE file_hub_locations(id TEXT,main_company_slug TEXT,file_asset_id TEXT,relative_path TEXT,provider_modified_at TEXT,is_available INTEGER,location_role TEXT); CREATE TABLE json_store(id TEXT,scope TEXT,main_company_slug TEXT,file_name TEXT,data TEXT,updated_at TEXT); CREATE TABLE file_hub_relations(main_company_slug TEXT,file_asset_id TEXT,entity_id TEXT,source TEXT,entity_type TEXT); CREATE TABLE model_records(id TEXT,main_company_slug TEXT,model_name TEXT,deleted_at TEXT);");
 const put=sql.prepare("INSERT INTO file_hub_assets VALUES(?,'h',?,9000,'{}','CLOUD_API','READY','AVAILABLE','PSD')");
 const ids=Array.from({length:125},(_,i)=>"asset-"+i);
 for(const k of ids)put.run(k,k+".psd");
 sql.exec("INSERT INTO file_hub_assets VALUES('foreign','other','foreign.psd',1,'{}','CLOUD_API','READY','AVAILABLE','PSD'); INSERT INTO file_hub_locations VALUES('b','h','asset-0','backup',NULL,1,'BACKUP'),('a','h','asset-0','primary',NULL,1,'PRIMARY'); INSERT INTO json_store VALUES('prev','DESEN_PLATE_MAP','h','asset-0','old','2026-12-04'),('now','DESEN_PLATE_MAP','h','asset-0','new','2026-12-19'),('foreign','DESEN_PLATE_MAP','other','asset-0','wrong','2026-12-20'); INSERT INTO model_records VALUES('model','h','EVCO',NULL),('old','h','OLD','2026-01-01'),('x','other','FOREIGN',NULL); INSERT INTO file_hub_relations VALUES('h','asset-0','model','USER','MODEL'),('h','asset-0','old','USER','MODEL'),('h','asset-0','model','SUPERSEDED_MANUAL','MODEL'),('other','asset-0','x','USER','MODEL');");
 let batches=0,statements=0;
 const db={prepare(q:string){return {bind(...v:string[]){return {q,v}}}},async batch(ss:any[]){batches++;statements+=ss.length;return ss.map(({q,v})=>({success:true,results:sql.prepare(q).all(...v)}));}} as unknown as D1Database;
 const result=await readPlateViewsInBatches(db,"h",["asset-0","foreign",...ids]);
 assert.equal(result.length,125);assert.equal(batches,4);assert.equal(statements,12);assert.equal(result[0].asset.relative_path,"primary");assert.equal(result[0].stored,"new");assert.equal(result[0].relations.length,1);assert.equal(result[0].relations[0].modelId,"model");assert.equal(result.at(-1)?.asset.id,"asset-124");
 sql.close();
});
