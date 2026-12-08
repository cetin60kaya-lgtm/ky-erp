import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const page = readFileSync(resolve(here, "pages/imalat/ProductionControlCenterPageV2.jsx"), "utf8");

test("üretim girişi makine ve vardiya tercihini bu istasyonda hatırlar", () => {
  assert.match(page, /productionEntryPreferenceKey/);
  assert.match(page, /writeProductionEntryPreferences\(activeMainCompany, \{ machineId:/);
  assert.match(page, /writeProductionEntryPreferences\(activeMainCompany, \{ shift:/);
  assert.match(page, /readProductionEntryPreferences\(activeMainCompany\)/);
});

test("operatör formu modeli sabit tutar, makinacıyı makine/vardiyadan doldurur ve fiş etiketini ayrı tutar", () => {
  assert.match(page, /Model<input value=\{entryModel\?\.modelName/);
  assert.match(page, /operatorName: operatorFor\(machine, current\.shift\)/);
  assert.match(page, /operatorName: operatorFor\(machine, nextShift\)/);
  assert.match(page, /Makinacı<input value=\{entry\.operatorName\}/);
  assert.match(page, /Bu fişin parti etiketi; asıl irsaliye belgesi değişmez/);
  assert.doesNotMatch(page, /Model<select value=\{entry\.modelId\}/);
});

test("tanımlı baskı bölgeleri serbest metin yerine seçim olarak sunulur", () => {
  assert.match(page, /entryPrintRegions\.length \? \(<select value=\{entry\.printRegion\}/);
});