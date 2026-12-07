import test from "node:test";
import assert from "node:assert/strict";
import {fullCanvasKey,parsePsdClaim,parsePsdProof,pngCanvasInfo,psdSha256,viewerPsdProof} from "./file-hub-psd-proof.ts";
import {viewerFileView,viewerSourceSizeAllowed} from "./desen-viewer-core.ts";
const claim={version:1 as const,claimId:"d2d510f2-9466-4c92-91c3-8d99b6b207f1",sourceSha256:"a".repeat(64),providerFileId:"drive-file",connectionId:"conn-1",providerModifiedAt:"2026-12-06T01:00:00Z"};
const proof={...claim,previewSha256:"b".repeat(64),bytes:1024,width:800,height:600};
const row={asset_id:"asset-0001",main_company_slug:"tenant",extension:"PSD",file_name:"MODEL.psd",relation_type:"OUTGOING_DESIGN",size_bytes:600_000_000,publication_sha256:claim.sourceSha256,publication_modified_at:claim.providerModifiedAt,provider_modified_at:claim.providerModifiedAt,provider_file_id:claim.providerFileId,storage_connection_id:claim.connectionId,preview_status:"READY",asset_metadata:JSON.stringify({providerSha256:claim.sourceSha256,psdPreviewProof:proof}),preview_storage_key:fullCanvasKey("tenant","asset-0001",claim)};
test("full canvas proof binds exact published asset, source revision and tenant",()=>{
 assert.deepEqual(viewerPsdProof(row),proof);
 for(const change of [{provider_modified_at:"new"},{provider_file_id:"other"},{storage_connection_id:"other"},{publication_sha256:"c".repeat(64)},{main_company_slug:"other"},{asset_id:"asset-0002"},{preview_status:"PENDING"},{preview_storage_key:"file-hub/previews/cloud/tenant/asset-0001"},{asset_metadata:"{}"}])assert.equal(viewerPsdProof({...row,...change}),null);
 assert.equal(parsePsdClaim({...claim,sourceSha256:"fake"}),null);
 assert.equal(parsePsdProof({...proof,bytes:12_000_001}),null);
 assert.equal(parsePsdProof({...proof,width:2401}),null);
});
test("large PSD can expose a bounded PNG only; legacy preview stays unavailable",()=>{
 const file=viewerFileView(row,"")!;
 assert.equal(file.previewAvailable,true);assert.equal(file.servedExtension,"PNG");assert.equal(file.previewBytes,1024);
 assert.equal(file.displayFileName,"MODEL_ONIZLEME.png");
 assert.equal(file.sizeBytes,600_000_000);
 const stale=viewerFileView({...row,asset_metadata:"{}"},"")!;
 assert.equal(stale.previewAvailable,false);assert.equal(stale.previewable,false);
 assert.equal("preview_storage_key" in file,false);
});
test("PNG signature, IHDR and dimensions are checked independently",async()=>{
 const bytes=new Uint8Array(33);bytes.set([137,80,78,71,13,10,26,10]);
 const v=new DataView(bytes.buffer);v.setUint32(8,13);v.setUint32(12,0x49484452);v.setUint32(16,800);v.setUint32(20,600);
 assert.deepEqual(pngCanvasInfo(bytes),{width:800,height:600});
 v.setUint32(20,2401);assert.equal(pngCanvasInfo(bytes),null);
 v.setUint32(20,600);v.setUint32(12,0);assert.equal(pngCanvasInfo(bytes),null);
 assert.equal(pngCanvasInfo(new Uint8Array(5)),null);
 assert.match(await psdSha256(bytes.buffer),/^[a-f0-9]{64}$/);
});

test("reviewed PSD source limit is independent from ordinary file limits",()=>{
 assert.equal(viewerSourceSizeAllowed("PSD",600_000_000),true);
 assert.equal(viewerSourceSizeAllowed("PSB",1024*1024*1024),true);
 assert.equal(viewerSourceSizeAllowed("PSD",1024*1024*1024+1),false);
 assert.equal(viewerSourceSizeAllowed("PDF",600_000_000),false);
});
test("only exact source variants and reviewed public fields enter the DTO",()=>{
 const file=viewerFileView({...row,relation_metadata:JSON.stringify({sha256:claim.sourceSha256,variants:[{boy:"33",printArea:"FRONT",privateData:"hidden"}]}),viewer_review:JSON.stringify({part:"BACK",boy:"43",designRevision:"R2",evidenceNote:"internal"})},"")!;
 assert.deepEqual(file.variants,[{boy:"33",printArea:"FRONT",revision:""},{boy:"43",printArea:"BACK",revision:"R2"}]);
 const stale=viewerFileView({...row,relation_metadata:JSON.stringify({sha256:"c".repeat(64),variants:[{boy:"33"}]})},"")!;
 assert.equal(stale.variants,undefined);
});
