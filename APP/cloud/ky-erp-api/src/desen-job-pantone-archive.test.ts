import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {pantoneArchiveFileName,pantoneRootPath,jpegCanvasSize,executePantoneArchive,preparePantoneArchive} from "./desen-job-pantone-archive.ts";
import {technicalPreviewName,isDesignCover} from "./desen-cover-policy.ts";
import {allowedEvidence} from "./desen-print-jobs-core.ts";
const jobId="desen-job:"+"a".repeat(64),model={id:"qa-model-001",model_name:"QA MODEL",company_id:"qa-customer"};
const jpeg=new Uint8Array([255,216,255,192,0,17,8,6,94,7,8,3,1,17,0,2,17,0,3,17,0,255,217]);
function fixture(){const db=new DatabaseSync(":memory:");db.exec("CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,file_name TEXT,data TEXT,created_at TEXT,updated_at TEXT)");return {db,api:{prepare:(s:string)=>({bind:(...a:any[])=>({run:async()=>({meta:{changes:Number(db.prepare(s).run(...a).changes)}}),first:async()=>db.prepare(s).get(...a)})})} as any};}
test("Pantone derived filename never becomes a model; only the existing Görseller target",()=>{
 const name=pantoneArchiveFileName(model.model_name,model.id,jobId,"DTF",1);
 assert.equal(technicalPreviewName(name),true);assert.equal(isDesignCover({role:"MODEL_IMAGE",fileName:name,id:"a",previewUrl:"/p"}),false);
 assert.equal(pantoneRootPath("DESEN/Görseller"),"DESEN/Görseller");
 for(const x of ["DESEN","DESEN/Modeller","DESEN/../Görseller",""])assert.throws(()=>pantoneRootPath(x));
 assert.deepEqual(jpegCanvasSize(jpeg),{width:1800,height:1630});assert.equal(jpegCanvasSize(jpeg.slice(0,-1)),null);
 assert.equal(allowedEvidence("DTF","LAYOUT",{role:"PLACEMENT",extension:"PDF",isDtf:false}),true);
 assert.equal(allowedEvidence("DTF","LAYOUT",{role:"RIP_PDF",extension:"PDF",isDtf:true}),false);
 assert.equal(allowedEvidence("DTF","LAYOUT",{role:"PLACEMENT",extension:"PDF",confirmedPrintType:"EMP"}),false);
});
test("one receipt per immutable revision; a second caller cannot write or resend an uncertain archive",async()=>{
 const {db,api}=fixture();try{
 const p={relationId:"rel",assetId:"asset",kind:"JPEG",mime:"image/jpeg",role:"DTF_IMAGE",sha256:"a".repeat(64),locationId:"loc",providerFileId:"p",connectionId:"c",modifiedAt:"stamp"};
 const revision={modelId:model.id,companyId:model.company_id,jobId,revision:1,fields:{type:"DTF"},evidence:[p],pantone:{status:"PENDING",codes:[]}};
 const input=await preparePantoneArchive("qa",model,revision,[p],{connectionId:"c",rootPath:"DESEN/Görseller"},jpeg);
 let writes=0;const write=async()=>{writes++;return {assetId:"archived",sha256:input.sha256,size:input.size}};
 const first=await executePantoneArchive(api,input,write),again=await executePantoneArchive(api,input,write);
 assert.equal(first.status,"VERIFIED");assert.equal(again.assetId,first.assetId);assert.equal(writes,1);
 await assert.rejects(()=>executePantoneArchive(api,{...input,sha256:"b".repeat(64)},write),/REVIEW_REQUIRED/);
 const next={...input,id:input.id+"-2",revision:2};
 await assert.rejects(()=>executePantoneArchive(api,next,async()=>{writes++;throw Error("lost response");}),/lost response/);
 await assert.rejects(()=>executePantoneArchive(api,next,write),/REVIEW_REQUIRED/);assert.equal(writes,2);
 await assert.rejects(()=>preparePantoneArchive("qa",model,revision,[{...p,sha256:"b".repeat(64)}],{connectionId:"c",rootPath:"DESEN/Görseller"},jpeg),/SOURCE_CHANGED/);
 }finally{db.close();}
});
