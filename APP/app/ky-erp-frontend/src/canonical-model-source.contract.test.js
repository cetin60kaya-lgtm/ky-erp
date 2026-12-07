import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const frontendRoot = resolve(here);
const repoRoot = resolve(frontendRoot, "../../../..");

function read(relativePath) {
  return readFileSync(resolve(repoRoot, relativePath), "utf8");
}

test("Desen model tüketicisi yalnız canonical /models yolunu kullanır", () => {
  const service = read("APP/app/ky-erp-frontend/src/services/desenService.js");
  assert.match(service, /apiGet\("\/models"/);
  assert.match(service, /apiPost\("\/models"/);
  assert.doesNotMatch(service, /model-takip\/models\/shared-list/);
  assert.doesNotMatch(service, /models-simple/);
});

test("Cloud /api/models ürün tablosunu değil model_records kaynağını kullanır", () => {
  const worker = read("APP/cloud/ky-erp-api/src/index.ts");
  const start = worker.indexOf('app.get("/api/models"');
  const end = worker.indexOf('app.post("/api/muhasebe/odeme/firma"', start);
  assert.ok(start >= 0 && end > start, "canonical model route block bulunamadı");
  const block = worker.slice(start, end);
  assert.match(block, /scopedRows\(c, "model_records"/);
  assert.doesNotMatch(block, /scopedRows\(c, "products"/);
  assert.match(block, /app\.get\("\/api\/models\/:id"/);
  assert.match(block, /app\.post\("\/api\/models"/);
});

test("Günlük Operasyon ayrı canonical çalışma alanıdır; eski sayfa aktif ERP ağacına bağlı değildir", () => {
  const registry = read("APP/app/ky-erp-frontend/src/app/moduleRegistryBase.js");
  const app = read("APP/app/ky-erp-frontend/src/AppV3.jsx");
  const page = read("APP/app/ky-erp-frontend/src/pages/modules/gunluk-operasyon/GunlukOperasyonPage.jsx");
  assert.doesNotMatch(registry, /key: "gunluk-operasyon"/);
  assert.doesNotMatch(app, /GunlukOperasyonPage/);
  assert.match(app, /activeModule\?\.key === "gunluk-operasyon"\) return <DailyHrWorkspace/);
  assert.match(page, /GÜNLÜK OPERASYON \/ KONTROL MERKEZİ/);
});
test("Desen workflow aynı model kimliğini canonical model_records ile paylaşır", () => {
  const workflow = read("APP/cloud/ky-erp-api/src/desen-workflow.ts");
  assert.match(workflow, /await upsertCanonicalModel\(c, id, view, slug\)/);
  assert.match(workflow, /await listWorkflowModels\(c, slug\)/);
  assert.match(workflow, /workflowModelId: id/);
});

test("Desenden İmalata geçiş yeni model kimliği üretmez", () => {
  const production = read("APP/cloud/ky-erp-api/src/production-center.ts");
  const frontend = read("APP/app/ky-erp-frontend/src/pages/imalat/ProductionControlCenterPageV2.jsx");
  assert.match(frontend, /designModelId: design\.id/);
  const identity = read("APP/cloud/ky-erp-api/src/canonical-model-identity.ts");
  assert.match(production, /await ensureCanonicalModel\(c, slug,/);
  assert.match(production, /requestedId: text\(first\(body\.designModelId, body\.modelId, body\.id\)\)/);
  assert.match(production, /return \{ \.\.\.\(existing \|\| \{\}\), id: model\.id, modelId: model\.id/);
  assert.match(identity, /MODEL_ID_CONFLICT/);
  assert.match(identity, /if \(existing\) return \{ id: text\(existing\.id\)/);
  assert.match(identity, /INSERT OR IGNORE INTO model_records/);
});
test("Gelen desen aynı firma ve model için üçüncü bir model kartı üretmez", () => {
  const workflow = read("APP/cloud/ky-erp-api/src/desen-workflow.ts");
  assert.match(workflow, /async function resolveInboxModelId/);
  assert.match(workflow, /if \(matches\.length === 1\) return text\(matches\[0\]\.id\)/);
  assert.match(workflow, /birden fazla aktif model bulundu/);
  assert.match(workflow, /mergeModelFiles\(existingModel\?\.files \|\| \[\], files\)/);
});

test("Desen girişinde müşteri listesi önceliği varsayılan firmayı tek tık azaltacak şekilde kullanılır", () => {
  const service = read("APP/app/ky-erp-frontend/src/services/desenWorkflowApi.js");
  const inbox = read("APP/app/ky-erp-frontend/src/pages/desen/DesenModelMasasi.jsx");
  const editor = read("APP/app/ky-erp-frontend/src/pages/desen/DesenWorkflowShared.jsx");
  assert.match(service, /const aTaha = \/\^TAHA\\b\//);
  assert.match(inbox, /if \(!companyId && companies\.length\) setCompanyId\(String\(companies\[0\]\.id \|\| ""\)\)/);
  // Model düzenleyici başka müşteriyi kendiliğinden atamaz.
  assert.match(editor, /companyId: model\?\.companyId \|\| ""/);
  assert.match(editor, /\["Firma seçildi", Boolean\(draft\.companyId\)\]/);
  assert.match(editor, /companyId: draft\.companyId/);
});