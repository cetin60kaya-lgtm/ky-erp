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
