import assert from "node:assert/strict";
import test from "node:test";
import {exactSourceCover} from "./desen-source-cover.ts";
const model={id:"model-no-1",modelName:"MEOPAR"};
const source={entity_id:model.id,file_asset_id:"asset-1-jpg",relation_type:"MODEL_SOURCE",relative_path:"DESEN/Modeller/MEOPAR/MEOPAR.jpg",file_name:"MEOPAR.jpg",mime_type:"image/jpeg",sha_verified:1};
test("same model folder and original JPG create a display cover, not a PSD replacement",()=>{
 const r=exactSourceCover(model,[source]);
 assert.equal(r?.fileName,"MEOPAR.jpg");assert.equal(r?.previewUrl,"/api/file-hub/files/asset-1-jpg/preview");assert.equal(model.modelName,"MEOPAR");
 assert.equal(exactSourceCover({...model,mainImage:{id:"existing"}},[source]),null);
 assert.equal(exactSourceCover({...model,model360CoverManaged:true},[source]),null);
 assert.equal(exactSourceCover(model,[source,{...source,file_asset_id:"different-file"}]),null);
});
test("rejects unlinked, withdrawn, incorrect folder, suffix, PSD, and unverified sources",()=>{
 for(const sample of [
  {...source,entity_id:"wrong-model"},
  {...source,revision_state:"DETACHED"},
  {...source,relative_path:"DESEN/Modeller/OTHER/MEOPAR.jpg"},
  {...source,relative_path:"DESEN/Modeller/MEOPAR DTF/MEOPAR.jpg"},
  {...source,relative_path:"DESEN/Giden Desenler/MEOPAR/MEOPAR.jpg"},
  {...source,file_name:"MEOPAR.psd",relative_path:"DESEN/Modeller/MEOPAR/MEOPAR.psd",mime_type:"image/vnd.adobe.photoshop"},
  {...source,sha_verified:0},
 ])assert.equal(exactSourceCover(model,[sample]),null);
});

test("one verified original named Görsel is allowed; ambiguous alternates and technical notes are not",()=>{
 const g={...source,file_asset_id:"image-source-a",file_name:"Görsel.jpg",relative_path:"DESEN/Modeller/MEOPAR/Görsel.jpg"};
 assert.equal(exactSourceCover(model,[g])?.fileName,"Görsel.jpg");
 assert.equal(exactSourceCover(model,[g,{...g,file_asset_id:"image-source-b"}]),null);
 assert.equal(exactSourceCover(model,[g,source])?.fileName,"MEOPAR.jpg");
 assert.equal(exactSourceCover(model,[{...g,file_name:"MEOPAR MODEL KARTI.jpg",relative_path:"DESEN/Modeller/MEOPAR/MEOPAR MODEL KARTI.jpg"}]),null);
});
