import test from "node:test";
import assert from "node:assert/strict";
import {mergeVerifiedProductionUnitsV2} from "./production-unit-evidence-projection.ts";
import {productionUnitId,verifiedProductionUnitSql} from "./production-unit-evidence-core.ts";

const fixture=(receipts:any[],match=true)=>{
 const queries:{s:string,args:any[]}[]=[];
 const db={prepare(s:string){return {bind(...args:any[]){queries.push({s,args});return this},async all(){return {results:queries.length===1?receipts:match?[{documentId:"doc",lineId:"line",verified:"ADET"}]:[]}}}}} as unknown as D1Database;
 return {db,queries};
};
test("no v2 receipt never executes the expensive original asset/v2 snapshot projection",async()=>{
 const row={document_id:"doc",id:"line",unit_code:"NIU"},f=fixture([]);
 assert.equal(await mergeVerifiedProductionUnitsV2(f.db,"tenant",[row]),0);
 assert.equal(f.queries.length,1);assert.doesNotMatch(f.queries[0].s,/file_hub_/);
 assert.doesNotMatch(verifiedProductionUnitSql(),/file_hub_locations|file_hub_connections/);
 assert.deepEqual(row,{document_id:"doc",id:"line",unit_code:"NIU"});
});
test("an authentic v2 receipt is checked only against its selected tenant/document/line and v1 stays intact",async()=>{
 const match={id:productionUnitId("tenant","doc","line"),documentId:"doc",lineId:"line"};
 const f=fixture([match,{...match,id:productionUnitId("other","doc","line")},{id:productionUnitId("tenant","other","x"),documentId:"other",lineId:"x"}]);
 const rows=[{document_id:"doc",id:"line",unit_code:"NIU",verified_production_unit:null},{document_id:"doc",id:"proven",unit_code:"NIU",verified_production_unit:"ADET"},{document_id:"hidden",id:"line",unit_code:"NIU",verified_production_unit:null}];
 assert.equal(await mergeVerifiedProductionUnitsV2(f.db,"tenant",rows),1);
 assert.deepEqual(f.queries[1].args,[JSON.stringify([{documentId:"doc",lineId:"line"}]),"tenant"]);
 assert.match(f.queries[1].s,/file_hub_locations/);
 assert.deepEqual(rows.map(r=>[r.unit_code,r.verified_production_unit]),[["NIU","ADET"],["NIU","ADET"],["NIU",null]]);
 const stale=fixture([match],false);rows[0].verified_production_unit=null;
 assert.equal(await mergeVerifiedProductionUnitsV2(stale.db,"tenant",rows),0);
 assert.equal(rows[0].verified_production_unit,null);
});
