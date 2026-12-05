import test from "node:test";
import assert from "node:assert/strict";
import { planDesenArchivePreflight, type ArchivePreflightEvidence } from "./desen-archive-preflight.ts";

const companyId = "company-01", modelId = "model-0001", tenant = "tenant-one";
const providerModifiedAt = "2026-12-01T10:15:00.000Z", sha256 = "a".repeat(64);
const rootRoles = ["MODEL_IMAGE","MODEL_SOURCE","PLACEMENT","OUTGOING_DESIGN"] as const;
const fixture = () => {
  const assets = rootRoles.map((role, i) => ({ role, storageConnectionId:"storage-001", providerFileId:"provider-00" + i, sha256, providerModifiedAt }));
  const evidence: ArchivePreflightEvidence = { tenant, authorized:true, canonical:{ tenant, companyId, modelId, active:true },
    roots: rootRoles.map((role,i) => ({ role, tenant, storageConnectionId:"storage-001", rootPath:"parent/root" + i, verified:true })),
    index: assets.map((a,i) => ({ tenant, storageConnectionId:a.storageConnectionId, providerFileId:a.providerFileId, providerModifiedAt,
      providerSha256:sha256, relativePath:"parent/root"+i+"/private-label."+["jpg","psd","ai","pdf"][i], fileName:"private-label."+["jpg","psd","ai","pdf"][i],
      provider:"GOOGLE_DRIVE",activeCloudConnection:true,activeIndexedLocation:true,associations:[{modelId,companyId,role:a.role,confirmed:true}] }))
  };
  return { evidence, request: { companyId, modelId, assets } };
};
test("four synthetic exact roles are index ready; result has no filenames, Drive IDs, paths or hashes", () => {
  const { request,evidence }=fixture();
  const result=planDesenArchivePreflight(request,evidence);
  assert.equal(result.status,"READY");
  assert.equal(result.code,"EXISTING_ASSIGNMENT_INDEX_ONLY");
  assert.deepEqual(result.items.map(i=>i.status),["READY","READY","READY","READY"]);
  assert.doesNotMatch(JSON.stringify(result),/private-label|provider-00|parent\/root|storage-001|aaa|company-01/);
});
test("forbidden tenant, cross-company, archived/missing model all fail before file output", () => {
  const { request,evidence }=fixture(), canonical=evidence.canonical!;
  assert.deepEqual(planDesenArchivePreflight(request,{...evidence,authorized:false}).items,[]);
  for(const bad of [{...canonical,companyId:"another-company"},{...canonical,tenant:"tenant-other"},{...canonical,active:false},null]){
    const result=planDesenArchivePreflight(request,{...evidence,canonical:bad});assert.equal(result.code,"CANONICAL_MODEL_UNVERIFIED");assert.deepEqual(result.items,[]);
  }
});
test("filename, another tenant's exact Drive identity, and duplicates never qualify", () => {
  const { request,evidence }=fixture();
  const list=evidence.index;
  const result=planDesenArchivePreflight(request,{...evidence,index:[{...list[0],tenant:"tenant-other"},{...list[1],providerFileId:"different-provider"},list[2],list[2],list[3]]});
  assert.deepEqual(result.items.map(i=>i.status),["MISSING","MISSING","AMBIGUOUS","READY"]);
  const dup=planDesenArchivePreflight({...request,assets:[request.assets[0],request.assets[0]]},evidence);
  assert.ok(dup.items.every(i=>i.code==="DUPLICATE_PROPOSAL"));
});
test("inactive and MD5-only, stale revision or changed SHA do not pass", () => {
  const { request,evidence }=fixture(), idx=evidence.index;
  const result=planDesenArchivePreflight(request,{...evidence,index:[{...idx[0],activeIndexedLocation:false},{...idx[1],providerSha256:"a".repeat(32)},{...idx[2],providerModifiedAt:"2026-12-02T10:15:00.000Z"},{...idx[3],providerSha256:"b".repeat(64)}]});
  assert.deepEqual(result.items.map(i=>i.status),Array(4).fill("UNVERIFIED"));
});
test("purpose does not derive from string resemblance, nested overlap, wrong extension or DTF RIP PDF", () => {
  const {request,evidence}=fixture(), idx=evidence.index, roots=evidence.roots;
  const result=planDesenArchivePreflight(request,{...evidence,
    roots:[...roots,{...roots[2],role:"MODEL_SOURCE"}],
    index:[{...idx[0],relativePath:"parent/root0-lookalike/private-label.jpg"},{...idx[1],relativePath:"parent/root1/Test DTF/private-label.pdf",fileName:"private-label.pdf"},idx[2],{...idx[3],relativePath:"parent/root3/private-label.exe",fileName:"private-label.exe"}]});
  assert.deepEqual(result.items.map(i=>i.code),["SOURCE_PURPOSE_UNVERIFIED","SOURCE_PURPOSE_UNVERIFIED","SOURCE_ROOT_AMBIGUOUS","SOURCE_PURPOSE_UNVERIFIED"]);
});
test("unlinked file and other same-tenant company are respectively unverified and ambiguous", () => {
  const {request,evidence}=fixture(), idx=evidence.index;
  const result=planDesenArchivePreflight(request,{...evidence,index:[{...idx[0],associations:[]},{...idx[1],associations:[{...idx[1].associations[0],companyId:"other-company"}]},idx[2],idx[3]]});
  assert.deepEqual(result.items.map(i=>i.code),["MODEL_ASSET_ASSOCIATION_UNVERIFIED","EXISTING_MODEL_ASSOCIATION_CONFLICT","EXACT_INDEX_EVIDENCE","EXACT_INDEX_EVIDENCE"]);
});
test("malformed model IDs, unknown roles and 21 assets do not qualify", () => {
  const {request,evidence}=fixture();
  assert.equal(planDesenArchivePreflight({...request, modelId:"../unsafe"},evidence).code,"INVALID_REQUEST");
  assert.equal(planDesenArchivePreflight({...request, assets:Array(21).fill(request.assets[0])},evidence).code,"INVALID_REQUEST");
  assert.equal(planDesenArchivePreflight({...request, assets:[{role:"RIP_PDF"}]},evidence).code,"INVALID_ASSET_ROLE");
  assert.equal(planDesenArchivePreflight({...request, assets:[{role:"MODEL_IMAGE",filename:"foo.jpg"}]},evidence).items[0].code,"EXACT_DRIVE_ID_REQUIRED");
});

test("oversized evidence fails without allowing a partial ready result", () => {
  const {request,evidence}=fixture();
  assert.equal(planDesenArchivePreflight(request,{...evidence,index:Array(81).fill(evidence.index[0])}).code,"EVIDENCE_LIMIT_EXCEEDED");
});
