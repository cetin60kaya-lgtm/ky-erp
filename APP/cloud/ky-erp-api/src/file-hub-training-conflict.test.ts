import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isDesignTrainingNotePath } from "./file-hub-cloud-model-binding.ts";

test("current and archived training notes don't block unrelated Drive startup", () => {
  for (const path of [
    "DESEN/DESEN E\u011e\u0130T\u0130M/01 ANA KURALLAR/REV056.md",
    "DESEN/DESEN E\u011e\u0130T\u0130M/01 ANA KURALLAR/99 ESKI REVIZYONLAR/REV056.md",
    "desen\\desen e\u011fitim\\ar\u015fiv\\NOT.TXT",
  ]) assert.equal(isDesignTrainingNotePath(path), true, path);
  for (const path of [
    "DESEN/DESEN E\u011e\u0130T\u0130M/01 ANA KURALLAR/print.psd",
    "DESEN/DESEN E\u011e\u0130T\u0130M/../MODELLER/REV056.md",
    "DESEN/DESEN E\u011e\u0130T\u0130M BASKA/REV056.md",
    "DESEN/Modeller/REV056.md",
    "MUHASEBE/e-Belgeler/REV056.md",
    "KOK/DESEN/DESEN E\u011e\u0130T\u0130M/REV056.md",
  ]) assert.equal(isDesignTrainingNotePath(path), false, path);
});

test("existing scan only advances after a durable scoped conflict review; no identity overwrite", () => {
  const code = readFileSync(new URL("./file-hub-cloud-oauth.ts", import.meta.url), "utf8");
  const review = code.split("async function indexGoogleDesignScanFile")[1].split("function designModelIdentity")[0];
  assert.match(review, /provider!=="GOOGLE_DRIVE"\|\|error\?\.code!=="CLOUD_PATH_IDENTITY_CONFLICT"/);
  assert.match(review, /binding\?upper\(binding\.purpose_code\):isDesignTrainingNotePath\(relativePath\)\?"DESIGN_TRAINING_NOTE"/);
  assert.match(review, /"FILE_HUB_DESIGN_PATH_CONFLICT"/);
  assert.match(review, /if\(Number\(saved\.meta\?\.changes\|\|0\)!==1\)throw error;\s*return null/);
  assert.doesNotMatch(review, /(?:UPDATE|DELETE FROM) file_hub_(?:locations|assets|relations)/i);
});