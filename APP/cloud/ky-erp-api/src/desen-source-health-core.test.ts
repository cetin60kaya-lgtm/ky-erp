import test from "node:test";import assert from "node:assert/strict";
import {verifiedDesignImageSignature,sourceModelFolder} from "./desen-source-health-core.ts";
test("valid image bytes only, not PDF or HTML masquerading as JPG",()=>{
 assert.equal(verifiedDesignImageSignature(Uint8Array.from([255,216,255,224]),"image/jpeg"),true);
 assert.equal(verifiedDesignImageSignature(new TextEncoder().encode("%PDF-1.4"),"image/jpeg"),false);
 assert.equal(verifiedDesignImageSignature(Uint8Array.from([137,80,78,71,13,10,26,10]),"image/png"),true);
});
test("model name from exact configured source folder, never general or DTF",()=>{
 assert.equal(sourceModelFolder("DESEN/Modeller/YEVITY/ref.pdf","DESEN/Modeller"),"YEVITY");
 assert.equal(sourceModelFolder("DESEN/Modeller/MEOPAR DTF/ref.pdf","DESEN/Modeller"),"");
 assert.equal(sourceModelFolder("DESEN/Modeller/YAPILACAK MODELLER/ref.pdf","DESEN/Modeller"),"");
 assert.equal(sourceModelFolder("DESEN/Modeller/ref.pdf","DESEN/Modeller"),"");
 assert.equal(sourceModelFolder("OTHER/Modeller/YEVITY/ref.pdf","DESEN/Modeller"),"");
});

import {placementEvidenceState,modelTechnicalEvidence} from "./desen-source-health-core.ts";
test("default imported operation is technical review, not verified placement waiting or ready",()=>{
 const op={id:"front",moldType:"UNDEFINED",placementStatus:"WAITING",channels:[],productionReady:false};
 assert.equal(placementEvidenceState(op,[]),"REVIEW");
 assert.equal(placementEvidenceState({...op,placementStatus:"READY"},[]),"REVIEW");
 assert.equal(modelTechnicalEvidence([op],[]).productionPrepared,false);
 assert.equal(modelTechnicalEvidence([],[]).placement,"REVIEW");
});
test("placement requires dimensions and explicitly associated actual file; no active production inferred",()=>{
 const op={id:"front",moldType:"K_BOY",moldWidth:50,moldHeight:60,placementStatus:"READY",placementFileId:"pdf",channels:[{}],totals:{activeChannelCount:1,uniqueColorCount:1,unresolvedColorCount:0},dyehouseStatus:"READY",productionReady:true};
 assert.equal(placementEvidenceState(op,[{id:"pdf",role:"MODEL_SOURCE"}]),"REVIEW");
 assert.equal(placementEvidenceState(op,[{id:"pdf",role:"PLACEMENT_PDF",operationId:"back"}]),"REVIEW");
 assert.equal(placementEvidenceState(op,[{id:"pdf",role:"PLACEMENT_PDF",operationId:"front"}]),"READY");
 assert.equal(modelTechnicalEvidence([op],[{id:"pdf",role:"PLACEMENT_PDF",operationId:"front"}]).productionPrepared,true);
});

import {DatabaseSync} from "node:sqlite";
import {DESEN_ROLE_INDEX_SQL} from "./desen-source-health-core.ts";
test("source overview runs real SQLite role query and counts only matching tenant and active model links",()=>{
 const db=new DatabaseSync(":memory:");
 try {
 db.exec(`
 CREATE TABLE file_hub_locations(file_asset_id TEXT,main_company_slug TEXT,storage_connection_id TEXT,relative_path TEXT,is_available INTEGER);
 CREATE TABLE file_hub_assets(id TEXT,main_company_slug TEXT,preview_status TEXT,status TEXT);
 CREATE TABLE model_records(id TEXT,main_company_slug TEXT,deleted_at TEXT);
 CREATE TABLE file_hub_relations(main_company_slug TEXT,file_asset_id TEXT,entity_id TEXT,entity_type TEXT,relation_type TEXT);
 INSERT INTO file_hub_locations VALUES ('a','hkn','drive','DESEN/Yerlesim/a.pdf',1),('a','hkn','drive','DESEN/Yerlesim/a-copy.pdf',1),('b','hkn','drive','DESEN/Yerlesim/b.pdf',1),('c','other','drive','DESEN/Yerlesim/c.pdf',1),('d','hkn','drive','DESEN/Diger/d.pdf',1),('e','hkn','drive','DESEN/Yerlesim/e.pdf',0);
 INSERT INTO file_hub_assets VALUES ('a','hkn','READY','AVAILABLE'),('b','hkn','NONE','AVAILABLE'),('c','other','READY','AVAILABLE'),('d','hkn','READY','AVAILABLE'),('e','hkn','READY','AVAILABLE');
 INSERT INTO model_records VALUES ('m','hkn',NULL),('deleted','hkn','2026-01-01'),('other','other',NULL);
 INSERT INTO file_hub_relations VALUES ('hkn','a','m','MODEL','PLACEMENT'),('hkn','b','deleted','MODEL','PLACEMENT'),('other','b','other','MODEL','PLACEMENT');
 `);
 const stmt=db.prepare(DESEN_ROLE_INDEX_SQL);
 const result=stmt.get('hkn','drive','DESEN/Yerlesim/','DESEN/Yerlesim0','hkn','hkn','PLACEMENT','PLACEMENT');
 assert.equal(result?.indexed,2);
 assert.equal(result?.linked,1);
 assert.equal(result?.preview_pending,1);
 assert.equal(result?.sampled,3);
 const empty=stmt.get('hkn','drive','DESEN/Bos/','DESEN/Bos0','hkn','hkn','PLACEMENT','PLACEMENT');
 assert.equal(empty?.indexed,0);
 }finally{db.close();}
});
