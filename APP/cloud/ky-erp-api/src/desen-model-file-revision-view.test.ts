import test from "node:test";
import assert from "node:assert/strict";
import {projectRevisionFiles,revisionInfo,revisionRole} from "./desen-model-file-revision-view.ts";
import {selectDesignCover} from "./desen-cover-policy.ts";
const image=(id:string,role="MODEL_IMAGE")=>({id,fileHubAssetId:id,role,fileName:id+".jpg",previewUrl:"/api/file-hub/files/"+id+"/preview",contentType:"image/jpeg"});
const rel=(id:string,role:string,state:string,groupId:string,extra:Record<string,unknown>={})=>({file_asset_id:id,relation_type:role,metadata:JSON.stringify({designRevision:{state,groupId,...extra}})});
test("approved cover wins over stale workflow, previous cover and candidate",()=>{
 const model={files:[image("old"),image("new","REVISION_IMAGE"),image("candidate")],operations:[]};
 const projected=projectRevisionFiles(model,[rel("old","MODEL_IMAGE","HISTORY","COVER"),rel("new","REVISION_IMAGE","APPROVED","COVER",{coverSelectionManaged:true})]);
 assert.equal(selectDesignCover(projected)?.id,"new");assert.equal(projected.files.find((f:any)=>f.id==="old").role,"REVISION_IMAGE");
 assert.equal(projected.files.length,3);
});
test("detaching a non-approved candidate preserves an unmanaged existing cover",()=>{
 const model={files:[image("old"),image("wrong","REVISION_IMAGE")]};
 const projected=projectRevisionFiles(model,[rel("wrong","REVISION_IMAGE","DETACHED","COVER")]);
 assert.equal(selectDesignCover(projected)?.id,"old");assert.equal(projected.files.length,1);
});
test("explicit removal of last cover does not resurrect it via fallback",()=>{
 const old=image("old"),model={files:[old,image("candidate")],mainImage:old};
 const projected=projectRevisionFiles(model,[rel("old","MODEL_IMAGE","DETACHED","COVER",{coverSelectionManaged:true})]);
 assert.equal(selectDesignCover(projected),null);assert.equal(projected.files.length,1);
});
test("detached or historical placement reference is corrected only in its group",()=>{
 const model={files:[{id:"old"},{id:"new"},{id:"other"}],operations:[{id:"front",placementFileId:"old",placementStatus:"READY",productionReady:true},{id:"back",placementFileId:"other",placementStatus:"READY",productionReady:true}]};
 const result=projectRevisionFiles(model,[rel("old","PLACEMENT","HISTORY","front"),rel("new","PLACEMENT","APPROVED","front"),rel("other","PLACEMENT","APPROVED","back")]);
 assert.equal(result.operations[0].placementFileId,"new");assert.equal(result.operations[0].productionReady,false);assert.equal(result.operations[1].placementFileId,"other");assert.equal(result.operations[1].productionReady,true);
});
test("image placement keeps its technical role and cannot become a model cover",()=>{
 const model={files:[],operations:[]};
 const projected=projectRevisionFiles(model,[{...rel("placement","PLACEMENT_IMAGE","APPROVED","front"),file_name:"front.png",mime_type:"image/png"}]);
 assert.equal(revisionRole("PLACEMENT_IMAGE"),"PLACEMENT");
 assert.equal(projected.files[0].role,"PLACEMENT_IMAGE");assert.equal(selectDesignCover(projected),null);
});
test("legacy metadata does not approve unrelated source files",()=>{
 const record={image_url:"/api/file-hub/files/img/preview"};
 assert.equal(revisionInfo({id:"r",file_asset_id:"img",relation_type:"MODEL_IMAGE"},record).state,"APPROVED");
 assert.equal(revisionInfo({id:"r",file_asset_id:"p",relation_type:"PLACEMENT"},record).state,"CANDIDATE");
});
