import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const cloud = readFileSync(new URL("./file-hub-cloud-oauth.ts", import.meta.url), "utf8");
const design = readFileSync(new URL("./file-hub-design-sync.ts", import.meta.url), "utf8");
const binding = readFileSync(new URL("./file-hub-cloud-model-binding.ts", import.meta.url), "utf8");
const preview = readFileSync(new URL("./file-hub-preview.ts", import.meta.url), "utf8");

test("Drive JPEG filename is preserved as the canonical model name without its extension", () => {
  assert.match(cloud, /function designModelIdentity\(value: unknown\)/);
  assert.match(cloud, /return text\(value\)\.replace\(/);
  assert.doesNotMatch(cloud, /replace\(\/\\b\(YERLEŞİM\|YERLESIM\|KALIP\|PLACEMENT/);
  assert.match(binding, /MODEL_IMAGE: \["JPG", "JPEG", "PNG", "WEBP"\]/);
  assert.match(cloud, /selectCloudModelBinding\(result\.results\|\|\[\],relativePath,text\(item\.name\)\)/);
});

test("Drive File Hub MODEL relation refers to the actual saved model ID", () => {
  assert.match(cloud, /const synced = await syncFileHubDesignModel/);
  assert.match(cloud, /insertCloudDesignRelation\(c,slug,fileAssetId,synced\.modelId/);
  assert.doesNotMatch(cloud, /insertCloudDesignRelation\(c,slug,fileAssetId,modelName/);
  assert.match(cloud, /JOIN model_records m ON m\.id=r\.entity_id/);
});

test("JPEG creates a model card without guessing a customer company", () => {
  assert.doesNotMatch(design, /TAHA GİYİM|TAHA GIYIM/);
  assert.match(design, /return \{ companyId: "", companyName: "" \}/);
  assert.match(design, /existingCanonicalModel\(c,\s*slug,\s*modelName\)/);
  assert.match(design, /text\(canonical\.company_id\|\|canonical\.customer_id\)!==text\(input\.companyId\)/);
  assert.match(design, /if\(current && \(!canonical \|\| text\(current\.id\)!==text\(canonical\.id\)\)\)return null/);
  assert.match(design, /!current && !canonical && purposeCode !== "MODEL_IMAGE"/);
  assert.match(design, /await ensureCanonicalModel\(c, slug,/);
  assert.match(design, /id: identity\.id/);
});

test("Cloud JPG preview caches a provider thumbnail, not the original PSD or JPEG", () => {
  assert.match(cloud, /export async function ensureCloudModelImagePreview/);
  assert.match(cloud, /fields=id,thumbnailLink,mimeType,modifiedTime,sha256Checksum,size,trashed/);
  assert.match(cloud, /providerMatchesRgbSource\(source,metadata\)/);
  assert.match(cloud, /CLOUD_RGB_PREVIEW_PUBLISH_SQL\)\.bind/);
  assert.match(preview, /verifyCloudRgbPreview\(source,key,object\.customMetadata,bytes\)/);
  assert.match(cloud, /bytes\.byteLength > 2_000_000/);
  assert.match(cloud, /preview_status='READY'/);
  assert.match(preview, /await ensureCloudModelImagePreview\(c,slug,id\)/);
  assert.match(cloud, /previewChanged \? 1 : 0/);
});


test("manual Drive sync reports only model relations backed by real D1 model_records", () => {
  assert.match(cloud, /const synced = await syncCloudDesignBinding\(c, gate\.slug, connectionId/);
  assert.match(cloud, /if \(synced\?\.modelId\) modelSyncs \+= 1/);
  assert.match(cloud, /COUNT\(DISTINCT l\.file_asset_id\) AS linked_images/);
  assert.match(cloud, /COUNT\(DISTINCT r\.entity_id\) AS linked_models/);
  assert.match(cloud, /JOIN model_records m ON m\.id=r\.entity_id/);
  assert.match(cloud, /designImageBindingPresent: Boolean\(designBinding\)/);
  assert.match(cloud, /lastLinkedModels: linkedModels/);
});
