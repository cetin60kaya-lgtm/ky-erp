import {test} from "node:test";
import assert from "node:assert/strict";
import {roleModules,canonicalVisibleModules} from "./roleModuleNavigation.js";
test("Firma Sahibi yalnız kendisine ait doğru isimli 4 yönetim işlemine gider",()=>{
 const modules=[{key:"admin",label:"Platform Yönetimi",groups:[{tabs:[["admin-sistem","Uygulama Ayarları"]]}],hiddenTabs:[["uygulama-sahibi","Süper Yönetici"]]}, {key:"ik",label:"İK"}];
 const company=roleModules(modules,"COMPANY_ADMIN");
 assert.equal(company[0].label,"Firma Yönetimi");
 assert.deepEqual(company[0].groups[0].tabs.map(([key,label])=>[key,label]),[
  ["admin-yonetim-ozeti","Firma Özeti"],["kullanicilar","Kullanıcılar"],
  ["admin-guvenlik","Güvenlik Merkezi"],["admin-sistem","Firma Yetkileri"]
 ]);
 assert.deepEqual(company[0].hiddenTabs,[]);
 assert.equal(company[1],modules[1]);
 assert.equal(roleModules(modules,"SUPER_ADMIN"),modules);
});

const registry=[{key:"ana-sayfa"},...["admin","ik","pdks","asistan","sistem-merkezi"].map(key=>({
 key,permissionKey:key.toUpperCase(),groups:[{label:"Genel",tabs:[["normal","Normal"]]}],hiddenTabs:[["hidden","Hidden"]],
}))];
const project=(user,permission=()=>true,sentinelAccess=false)=>canonicalVisibleModules(registry,{user,hasModule:permission,sentinelAccess});
test("company owner receives only the canonical firm management tabs, not global owner tabs",()=>{
 const modules=project({role:"COMPANY_ADMIN"});
 const admin=modules.find(m=>m.key==="admin");
 assert.equal(admin.label,"Firma Yönetimi");
 assert.deepEqual(admin.groups[0].tabs.map(t=>t[0]),["admin-yonetim-ozeti","kullanicilar","admin-guvenlik","admin-sistem"]);
 assert.deepEqual(admin.hiddenTabs,[]);
 assert.ok(!modules.some(m=>m.key==="sistem-merkezi"));
});
test("audit account gets the same restricted IK and PDKS navigation on all devices",()=>{
 for(const user of [{role:"DENETIM"},{role:"USER",username:"denetim"},{role:"USER",hrScope:"AUDIT"}]){
   const modules=project(user);
   assert.ok(!modules.some(m=>["admin","asistan"].includes(m.key)));
   assert.deepEqual(modules.find(m=>m.key==="ik").groups[0].tabs.map(t=>t[0]),["personel-kartlari"]);
   assert.deepEqual(modules.find(m=>m.key==="pdks").groups[0].tabs.map(t=>t[0]),["ana-ekran","giris-cikislar","puantaj","puantaj-sonuclari","calisma-tarihi","raporlar","denetim-yillik-temp"]);
   assert.deepEqual(modules.find(m=>m.key==="pdks").hiddenTabs,[]);
 }
});
test("sentinel is granted by verified access or SUPER_ADMIN only, and no permissions means no fake home",()=>{
 assert.deepEqual(project({role:"USER"},()=>false),[]);
 assert.deepEqual(project(null),[]);
 assert.ok(!project({role:"ADMIN"}).some(m=>m.key==="sistem-merkezi"));
 assert.deepEqual(project({role:"USER"},()=>false,true).map(m=>m.key),["ana-sayfa","sistem-merkezi"]);
 assert.ok(project({role:"SUPER_ADMIN"}).some(m=>m.key==="sistem-merkezi"));
});
