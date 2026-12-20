import test from "node:test";
import assert from "node:assert/strict";
import {isExactModelSourceCover as check} from "./file-hub-cloud-model-binding.ts";
const base={purpose:"MODEL_IMAGE",selectedBinding:"MODEL_SOURCE",sourceBinding:"MODEL_SOURCE",fileParentId:"folder-a",modelFolderId:"folder-a",folderPath:"DESEN/Modeller/EXAMPLE",modelName:"EXAMPLE",fileName:"EXAMPLE.jpg",hasCover:false};
test("exact original can be selected under the verified model folder",()=>assert.equal(check(base),true));
test("reject existing cover, neighboring or nested folders, aliases, technical and DTF files",()=>{for(const patch of [{hasCover:true},{fileParentId:"other"},{selectedBinding:"OUTGOING_DESIGN"},{sourceBinding:"MODEL_IMAGE"},{fileName:"EXAMPLE K BOY.jpg"},{fileName:"EXAMPLE.psd"},{fileName:"EXAMPLE 1.jpg"},{folderPath:"DESEN/Modeller/OTHER"},{folderPath:"DESEN/Modeller/EXAMPLE DTF",modelName:"EXAMPLE DTF",fileName:"EXAMPLE DTF.jpg"},{purpose:"PLACEMENT"}])assert.equal(check({...base,...patch}),false,JSON.stringify(patch));});
