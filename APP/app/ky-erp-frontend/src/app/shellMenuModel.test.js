import test from "node:test";
import assert from "node:assert/strict";
import { MODULES, getModuleGroups, getModuleTabs, getVisibleModuleTabs } from "./moduleRegistry.js";
import { buildShellMenuSections, isShellMenuSectionOpen, toggleShellMenuSection } from "./shellMenuModel.js";

test("15 modülün 89 görünür sekmesi tek menü kaynağından eksiksiz ve tekrarsız çıkar", () => {
  assert.equal(MODULES.length, 15);
  let total = 0;
  for (const module of MODULES) {
    const sections = buildShellMenuSections(module, getModuleGroups(module));
    const menuKeys = sections.flatMap((section) => section.tabs.map(([key]) => key));
    const visibleKeys = getVisibleModuleTabs(module).map(([key]) => key);
    assert.deepEqual(menuKeys, visibleKeys, `${module.key}: tüm görünür rotalar korunmalı`);
    assert.equal(new Set(menuKeys).size, menuKeys.length, `${module.key}: tekrar eden menü olamaz`);
    const registeredKeys = new Set(getModuleTabs(module).map(([key]) => key));
    for (const key of menuKeys) assert.ok(registeredKeys.has(key), `${module.key}: eski/uydurma rota olamaz: ${key}`);
    total += menuKeys.length;
  }
  assert.ok(total >= 89, `Görünür sekme kapsamı 89 altına inmemeli: ${total}`);
});

test("PDKS 5 grup / 18 görünür sekme menüden erişilir; gizli yönetim rotası görünmez", () => {
  const pdks = MODULES.find((module) => module.key === "pdks");
  const sections = buildShellMenuSections(pdks, getModuleGroups(pdks));
  assert.equal(sections.length, 5);
  const tabs = sections.flatMap((section) => section.tabs.map(([key]) => key));
  assert.equal(tabs.length, 18);
  assert.ok(tabs.includes("senkron"));
  assert.ok(tabs.includes("denetim-yillik-temp"));
  assert.ok(!tabs.includes("kullanicilar"));
});

test("Açılır menü seçili grupta başlar, kapatılır ve tekrar açılır", () => {
  const id = "pdks:1";
  assert.equal(isShellMenuSectionOpen("", id, true), true);
  const closed = toggleShellMenuSection("", id, true);
  assert.equal(isShellMenuSectionOpen(closed, id, true), false);
  const opened = toggleShellMenuSection(closed, id, true);
  assert.equal(isShellMenuSectionOpen(opened, id, true), true);
  assert.equal(isShellMenuSectionOpen("pdks:2", id, true), false);
});

test("Tek işlem gruplu modüller yeni sekme oluşturmaz", () => {
  const daily = MODULES.find((module) => module.key === "gunluk-operasyon");
  const sections = buildShellMenuSections(daily, getModuleGroups(daily));
  assert.equal(sections.length, 1);
  assert.equal(sections[0].tabs.length, 5);
});


test("Tüm modüllerin ilk ve tek işlem grupları doğrudan, kalanları açılır", () => {
  for (const module of MODULES) {
    const sections = buildShellMenuSections(module, getModuleGroups(module));
    assert.ok(sections.length > 0, module.key);
    assert.equal(sections[0].direct, true, module.key);
    for (const [index, section] of sections.entries()) {
      assert.equal(section.direct, index === 0 || section.tabs.length === 1, module.key);
    }
  }
});

test("e-Belge 30 rotanın tamamını korur, günlük işler önde ve servis kabulü ayrı", () => {
  const module = MODULES.find(m => m.key === "e-belge");
  const sections = buildShellMenuSections(module, getModuleGroups(module));
  assert.deepEqual(sections[0].tabs.map(t => t[0]), ["genel-bakis","olustur","belgeleri-al","belge-havuzu","is-akislari"]);
  const keys = sections.flatMap(s => s.tabs.map(t => t[0]));
  assert.equal(keys.length, 30);
  assert.equal(new Set(keys).size, 30);
  const technical = sections.find(s => s.label === "Servis Kabulü & Ayarlar");
  assert.equal(technical.direct, false);
  assert.deepEqual(technical.tabs.map(t => t[0]), ["entegrasyonlar","gorsel-sablonlar","other-docs","responses","earchive-cancel"]);
  const controls=sections.find(s=>s.tabs.some(t=>t[0]==="send-queue"));
  assert.notEqual(controls,technical);
  assert.ok(controls.tabs.some(t=>t[0]==="muhasebe-onayi"));
  assert.equal(controls.tabs.find(t=>t[0]==="send-queue")[1],"Resmî Gönderim Takibi");
});

test("Muhasebe mail ve mutabakat işlemleri tek ayrı menü grubunda",()=>{
 const module=MODULES.find(m=>m.key==="muhasebe");
 const sections=buildShellMenuSections(module,getModuleGroups(module));
 const group=sections.find(s=>s.label==="Mail & Mutabakat");
 assert.deepEqual(group.tabs.map(t=>t[0]),["fatura-mail-mutabakat","mail-ekstre"]);
 const all=sections.flatMap(s=>s.tabs.map(t=>t[0]));
 assert.equal(all.length,8);
 assert.equal(new Set(all).size,8);
});
