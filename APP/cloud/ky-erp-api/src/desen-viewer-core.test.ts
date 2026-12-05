import test from "node:test";
import assert from "node:assert/strict";
import {viewerFileView,viewerFileGroup,viewerId,viewerOccupations,viewerContentType,viewerSizeAllowed,VIEWER_MAX_BYTES} from "./desen-viewer-core.ts";
const row={asset_id:"asset-0001",file_name:"MODEL.jpg",extension:"JPG",relation_type:"MODEL_IMAGE",provider_modified_at:"2026-12-01T00:00:00Z",publication_modified_at:"2026-12-01T00:00:00Z",publication_sha256:"a".repeat(64),size_bytes:1000};
const canonical="/api/file-hub/files/asset-0001/preview";
test("canonical image, placement and design only",()=>{
 assert.equal(viewerFileView(row,canonical)?.group,"IMAGE");
 assert.equal(viewerFileGroup("PLACEMENT","PDF"),"PLACEMENT");
 assert.equal(viewerFileGroup("MODEL_SOURCE","PSD"),"DESIGN");
 assert.equal(viewerFileGroup("OUTGOING_DESIGN","AI"),"DESIGN");
 for(const role of ["INVOICE","PAYROLL","RECIPE","REVISION_IMAGE","ATTACHMENT"])assert.equal(viewerFileGroup(role,"PDF"),"");
});
test("unpublished or modified revision cannot be shown",()=>{
 assert.equal(viewerFileView({...row,publication_modified_at:""},canonical),null);
 assert.equal(viewerFileView({...row,provider_modified_at:"later"},canonical),null);
 assert.equal(viewerFileView({...row,publication_sha256:"invalid"},canonical),null);
 assert.equal(viewerFileView(row,"/api/file-hub/files/other-0001/preview"),null);
});
test("generic JPG source copy is not duplicated",()=>{
 assert.equal(viewerFileView({...row,relation_type:"MODEL_SOURCE"},canonical),null);
 assert.equal(viewerFileView({...row,relation_type:"MODEL_SOURCE",file_name:"SOURCE.jpg"},canonical)?.group,"DESIGN");
});
test("no active document formats and no arbitrary path",()=>{
 assert.equal(viewerFileGroup("MODEL_SOURCE","HTML"),"");
 assert.equal(viewerFileGroup("MODEL_SOURCE","SVG"),"");
 assert.equal(viewerContentType("PSD"),"application/octet-stream");
 assert.equal(viewerContentType("PDF"),"application/pdf");
 assert.equal(viewerId("../asset-0001"),false);
});
test("staff allowlist is narrow and returned payload has no provider credentials",()=>{
 assert.equal(viewerOccupations.has("MAKINACI"),true);
 assert.equal(viewerOccupations.has("NUMUNECI"),true);
 assert.equal(viewerOccupations.has("PERSONEL"),false);
 const v=viewerFileView({...row,provider_file_id:"hidden",storage_connection_id:"hidden",access_token:"hidden"},canonical);
 assert.deepEqual(Object.keys(v||{}).sort(),["extension","group","id","name","previewable","sizeBytes","role","modifiedAt"].sort());
});

test("50 MB ortak sınır ve geçersiz boyutlar",()=>{
 assert.equal(VIEWER_MAX_BYTES,50_000_000);
 for(const v of [1,25_000_001,50_000_000])assert.equal(viewerSizeAllowed(v),true);
 for(const v of [0,-1,50_000_001,Infinity,NaN,1.1])assert.equal(viewerSizeAllowed(v),false);
});

test("source and outgoing files retain separate roles without breaking legacy groups",()=>{
 for(const role of ["MODEL_SOURCE","OUTGOING_DESIGN"]){
  const v=viewerFileView({...row,relation_type:role,file_name:"MEOPAR.psd",extension:"PSD"},canonical);
  assert.equal(v?.group,"DESIGN");
  assert.equal(v?.role,role);
  assert.equal(v?.modifiedAt,row.publication_modified_at);
 }
});

test("audited non-cover image is separate and stale proof still fails",()=>{
 const old="/api/file-hub/files/other-0001/preview";
 assert.equal(viewerFileView(row,old),null);
 assert.equal(viewerFileView({...row,archive_image_reviewed:"1"},old),null);
 assert.equal(viewerFileView({...row,archive_image_reviewed:1},old)?.group,"ARCHIVE_IMAGE");
 assert.equal(viewerFileView({...row,archive_image_reviewed:1},canonical)?.group,"IMAGE");
 assert.equal(viewerFileView({...row,archive_image_reviewed:1,provider_modified_at:"changed"},old),null);
});
