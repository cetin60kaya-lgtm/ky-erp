import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const page = readFileSync(resolve(here, "pages/modules/ik/DailyHrWorkspace.jsx"), "utf8");
const css = readFileSync(resolve(here, "pages/modules/ik/daily-quick-entry-card-v2.css"), "utf8");
const api = readFileSync(resolve(here, "services/dailyOpsApi.js"), "utf8");

test("daily operations keeps Friday rich main workspace", () => {
  for (const text of ["Günlük Personel Girişi", "Hızlı Giriş", "Kayıtlı Seçimi Yükle", "Log", "Dönemi Kapat", "SEÇİLİ GÜNÜN PERSONEL GİRİŞİ", "Personel Havuzu"]) assert.match(page, new RegExp(text));
  assert.match(page, /Personel \/ Giriş \/ Durum/);
  assert.match(page, /Gündüz Ücret/);
  assert.match(page, /Gece Ücret/);
});

test("quick entry is focused day and shift with group control", () => {
  for (const text of ["HIZLI PERSONEL GİRİŞİ · KOMPAKT KONTROL KARTLARI V3", "Kontrol Edildi", "Kontrol Bekleyen", "Vasıfın Tümünü Seç", "Kaydet ve Sonraki Gün"]) assert.match(page, new RegExp(text));
  assert.match(page, /baseline/);
  assert.match(page, /sameSet/);
  assert.match(page, /changeQuickFocus/);
  assert.match(css, /quick-person-grid/);
  assert.match(css, /\.kyq2-card\.is-checked/);
  assert.match(page, /disabled=\{busy \|\| dailyWriteBlocked \|\| !selectable\.length\}/);
  assert.match(page, /saveDailyFocusedRecords\(\{ mainCompanyId: companyId, date: snapshot\.date, shift: snapshot\.shift/);
  assert.match(page, /expectedCheckedUpdatedAt: snapshot\.baselineRecords/);
});

test("log and payment flows stay on standalone daily operations owner", () => {
  for (const text of ["Log + Özet", "Gelişmiş Arama", "Personel Kontrol", "ÖDENDİ · Bu kayıt ödenmiştir", "createDailyPayment", "getDailyAudit"]) assert.ok(page.includes(text), `missing ${text}`);
  assert.match(page, /window\.confirm\(`[^`]*fiilen ödendi mi/);
  assert.match(page, /await verifyPrintAndPaymentRange\(paymentPoolRange\)/);
  assert.match(api, /export async function createDailyPayment/);
  assert.doesNotMatch(page, /IkPage/);
  assert.doesNotMatch(page, /\/api\/ik/);
  assert.match(page, /services\/dailyOpsApi/);
});
