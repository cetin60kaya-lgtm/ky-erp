import test from "node:test";import assert from "node:assert/strict";import {compactDesenModel} from "./desen-list-summary.ts";
test("catalog preserves card facts but excludes details and original source data",()=>{
 const row={id:"m",modelName:"TEST",modelSourceCreatedAt:"2026-01-01",logs:[{huge:"x".repeat(10000)}],metadata:{secret:"not-for-card",analysis:{pantoneCodes:["P1"],raw:"x".repeat(10000)}},files:[{id:"f",role:"PLACEMENT",original:"x".repeat(10000)}],operations:[{id:"op",printAreaName:"Ön",channels:[{color:"red"}],placementEvidence:"READY"}],mainImage:{id:"i",previewUrl:"/preview",original:"large"},totals:{totalMoldCount:2}};
 const out=compactDesenModel(row);
 assert.equal(out.modelName,"TEST");assert.equal(out.modelSourceCreatedAt,"2026-01-01");assert.equal(out.mainImage.previewUrl,"/preview");assert.deepEqual(out.files,[{role:"PLACEMENT"}]);assert.equal(out.operations[0].placementEvidence,"READY");assert.equal(out.operations[0].channels,undefined);assert.equal(out.logs,undefined);assert.equal(out.metadata.secret,undefined);assert.equal(out.metadata.analysis.raw,undefined);assert.ok(JSON.stringify(out).length<JSON.stringify(row).length/10);
});
