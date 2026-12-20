import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {originalEvidence,confirmAdminZeroLinePreview,buildAdminZeroLinePreview} from "./e-belge-zero-line-admin-preview.ts";
const bytes=Buffer.from("%PDF-1.7\n synthetic original");
const expected=createHash("sha256").update(bytes).digest("hex");
const doc={id:"d",main_company_slug:"org",pdf_file_asset_id:"asset"};
const input=()=>({asset:{id:"asset",main_company_slug:"org",extension:"PDF",status:"AVAILABLE",size_bytes:bytes.length,sha256:null,
  logical_key:"GOOGLE_DRIVE:conn:providerId",metadata:JSON.stringify({providerSha256:expected})},
 relation:{file_asset_id:"asset",entity_type:"DOCUMENT",entity_id:"d",relation_type:"PDF",main_company_slug:"org"},
 location:{id:"loc",storage_connection_id:"conn",provider_file_id:"providerId",provider_type:"GOOGLE_DRIVE",provider_modified_at:"2026-11-17T10:00:00Z",main_company_slug:"org",file_asset_id:"asset",is_available:1},
 provider:{id:"providerId",modifiedTime:"2026-11-17T10:00:00Z",sha256Checksum:expected,size:bytes.length,headRevisionId:"rev1",mimeType:"application/pdf",trashed:false},bytes});
test("null asset SHA may use matching durable index metadata, after tying revision and identities to the ERP relation",()=>{
 const p=originalEvidence(doc,input(),"PDF");assert.equal(p.sha,expected);assert.equal(p.proofSource,"INDEXED_PROVIDER_SHA256");assert.equal(p.revisionId,"rev1");
});
test("provider-only checksum and same-name alternate provider file do not become canonical evidence",()=>{
 const noHash=input();noHash.asset.metadata="{}";
 assert.throws(()=>originalEvidence(doc,noHash,"PDF"),/SOURCE_EXPECTED_HASH_MISSING/);
 const mismatched=input();mismatched.provider.id="alternate-Drive-id";
 assert.throws(()=>originalEvidence(doc,mismatched,"PDF"),/ORIGINAL_ASSET_RELATION_OR_REVISION_CONFLICT/);
 const conflict=input();conflict.asset.sha256="c".repeat(64);
 assert.throws(()=>originalEvidence(doc,conflict,"PDF"),/SOURCE_EXPECTED_HASH_CONFLICT/);
 const stale=input();stale.location.provider_modified_at="2026-11-16T10:00:00Z";
 assert.throws(()=>originalEvidence(doc,stale,"PDF"),/ORIGINAL_ASSET_RELATION_OR_REVISION_CONFLICT/);
});
test("admin, exact tenant, zero state and timely explicit consent are mandatory before original selection",async()=>{
 const gate={tenant:"org",actorId:"admin",isCompanyOwner:true,canAccountingEdit:true};
 const s={document:doc,xml:input(),pdf:input(),ownerTaxNos:["1234567890"],lineCount:0};
 const now=Date.now();
 await assert.rejects(buildAdminZeroLinePreview({...gate,tenant:"other"},s,now,now),/OFFICIAL_REPAIR_FORBIDDEN/);
 await assert.rejects(buildAdminZeroLinePreview({...gate,canAccountingEdit:false},s,now,now),/OFFICIAL_REPAIR_FORBIDDEN/);
 await assert.rejects(buildAdminZeroLinePreview(gate,{...s,lineCount:1},now,now),/OFFICIAL_ZERO_LINE_NO_LONGER_EMPTY/);
 await assert.rejects(buildAdminZeroLinePreview(gate,s,now-300000,now),/OFFICIAL_REPAIR_CONFIRM_EXPIRED/);
 await assert.rejects(confirmAdminZeroLinePreview(gate,s,{issuedAt:now,digest:expected},now),/OFFICIAL_REPAIR_CONFIRM_REQUIRED/);
});
