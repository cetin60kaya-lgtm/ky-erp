import test from "node:test";
import assert from "node:assert/strict";
import {designPreviewName,isDesignPreviewPath,readyDrivePreview} from "./desen-drive-ready-preview.ts";
import {viewerFileView} from "./desen-viewer-core.ts";
import {selectCloudModelBinding} from "./file-hub-cloud-model-binding.ts";
const p={version:1,sourceSha256:"a".repeat(64),sourceFileId:"drive-psd",sourceModifiedAt:"2026-12-06T00:00:00Z",connectionId:"conn",previewFileId:"drive-png",previewFolderId:"folder",previewSha256:"b".repeat(64),previewModifiedAt:"2026-12-07T00:00:00Z",bytes:1000,name:"KANNE REVİZE.png"};
const row={asset_id:"asset-0001",file_name:"KANNE REVİZE.psd",extension:"PSD",relation_type:"OUTGOING_DESIGN",size_bytes:100000000,provider_file_id:p.sourceFileId,provider_modified_at:p.sourceModifiedAt,publication_modified_at:p.sourceModifiedAt,publication_sha256:p.sourceSha256,storage_connection_id:p.connectionId,relation_metadata:JSON.stringify({viewerReadyPng:p})};
test("exact saved sidecar name, no source name guessing or extra model",()=>{
 assert.equal(designPreviewName(row.file_name),p.name);assert.equal(designPreviewName("../KANNE.psd"),"");
 assert.equal(isDesignPreviewPath("DESEN/Giden Desenler/PSD Önizleme/KANNE.png"),true);
 assert.equal(selectCloudModelBinding([{module_code:"DESEN",purpose_code:"OUTGOING_DESIGN",root_path:"DESEN/Giden Desenler"}],"DESEN/Giden Desenler/PSD Önizleme/KANNE.png","KANNE.png"),null);
});
test("saved PNG proof is source, location and revision scoped",()=>{
 assert.deepEqual(readyDrivePreview(row),p);
 for(const patch of [{file_name:"OTHER.psd"},{publication_sha256:"c".repeat(64)},{provider_file_id:"other"},{storage_connection_id:"other"},{provider_modified_at:"2026-12-08T00:00:00Z"}])assert.equal(readyDrivePreview({...row,...patch}),null);
 assert.equal(readyDrivePreview({...row,relation_metadata:JSON.stringify({viewerReadyPng:{...p,previewModifiedAt:"2026-12-05T00:00:00Z"}})}),null);
 const view=viewerFileView(row,"")!;
 assert.equal(view.previewAvailable,true);assert.equal(view.servedExtension,"PNG");assert.equal(view.previewBytes,1000);assert.equal("previewFileId" in view,false);
 assert.equal(viewerFileView({...row,relation_metadata:"{}"},"")!.previewAvailable,false);
});
