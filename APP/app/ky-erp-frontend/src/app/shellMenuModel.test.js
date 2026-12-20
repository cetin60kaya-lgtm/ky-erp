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

test("e-Belge tek işlem merkezi; gelen, giden ve taslaklar kendi belge türü altında", () => {
 const module=MODULES.find(m=>m.key==="e-belge");
 const sections=buildShellMenuSections(module,getModuleGroups(module));
 assert.deepEqual(sections[0].tabs.map(t=>t[0]),["belge-havuzu","olustur","genel-bakis"]);
 assert.deepEqual(sections.map(s=>s.label),["Günlük İşlemler","e-Fatura","e-İrsaliye","e-Arşiv","Belge Aktarımı","Kontrol ve Onay","Arşiv ve Raporlar","Otomasyon ve Bağlantılar","Servis Durumu ve Kabul"]);
 for(const [label,keys] of [["e-Fatura",["gelen-faturalar","okunmamis-faturalar","giden-faturalar","fatura-taslaklari"]],["e-İrsaliye",["gelen-irsaliyeler","okunmamis-irsaliyeler","giden-irsaliyeler","irsaliye-taslaklari","is-akislari"]],["e-Arşiv",["earchive-out","earchive-drafts"]]]){
  const section=sections.find(s=>s.label===label);
  assert.deepEqual(section.tabs.map(t=>t[0]),keys);
  assert.equal(section.direct,false);
  assert.equal(isShellMenuSectionOpen("",section.id,true),true);
  assert.equal(isShellMenuSectionOpen(toggleShellMenuSection("",section.id,true),section.id,true),false);
 }
 assert.ok(!sections.some(s=>s.label==="Taslaklar"));
 assert.deepEqual(sections[0].tabs.map(t=>t[1]),["İşlem Merkezi","e-Belge Oluştur","Genel Bakış (Özet)"]);
 assert.deepEqual(sections.find(s=>s.label==="Belge Aktarımı").tabs[0].slice(0,2),["belgeleri-al","İşNet ve Dosya Aktarımı"]);
 assert.deepEqual(sections.find(s=>s.label==="Otomasyon ve Bağlantılar").tabs[0].slice(0,2),["ai-center","Akıllı Taslaklar ve Öneriler"]);
 const registered=getModuleTabs(module).map(t=>t[0]);
 assert.equal(registered.length,30);
 assert.equal(new Set(registered).size,30);
 const visible=sections.flatMap(s=>s.tabs.map(t=>t[0]));
 for(const key of ["eslestirmeler","onay-sorunlar","muhasebe-onayi","eksik-orijinaller"]){assert.ok(registered.includes(key));assert.ok(visible.includes(key))}
 assert.deepEqual(visible,registered);
 assert.equal(visible.length,30);
 assert.deepEqual(module.hiddenTabs,[]);
 assert.ok(sections.find(s=>s.label==="Otomasyon ve Bağlantılar").tabs.some(t=>t[0]==="gorsel-sablonlar"));
 assert.deepEqual(sections.find(s=>s.label==="Servis Durumu ve Kabul").tabs.map(t=>t[0]),["send-queue","responses","earchive-cancel","other-docs"]);
});
