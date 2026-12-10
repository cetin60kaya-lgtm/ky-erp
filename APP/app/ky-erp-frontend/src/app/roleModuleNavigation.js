// Firma sahibi ekranları için gerçek işlem başlıkları ve görünür rotalar.
export function roleModules(modules,role) {
  const normalized=String(role||"").toUpperCase().replace(/İ/g,"I");
  if(normalized!=="COMPANY_ADMIN")return modules;
  return modules.map(module=>module.key!=="admin"?module:{
    ...module,
    label:"Firma Yönetimi",
    groups:[{label:"Firma Yönetimi",tabs:[
      ["admin-yonetim-ozeti","Firma Özeti","dashboard"],
      ["kullanicilar","Kullanıcılar","users"],
      ["admin-guvenlik","Güvenlik Merkezi","guvenlik"],
      ["admin-sistem","Firma Yetkileri","users"],
    ]}],
    hiddenTabs:[],
  });
}

const IK_AUDIT_TABS = [["personel-kartlari", "Personel Kartları", "users"]];
const PDKS_AUDIT_TABS = [
  ["ana-ekran", "Ana Ekran", "dashboard"],
  ["giris-cikislar", "Giriş / Çıkışlar", "takvim"],
  ["puantaj", "Puantaj", "takvim"],
  ["puantaj-sonuclari", "Puantaj Sonuçları", "raporlar"],
  ["calisma-tarihi", "Çalışma Tarihi", "takvim"],
  ["raporlar", "Raporlar", "raporlar"],
  ["denetim-yillik-temp", "Yıllık TEMP / Denetim", "file-check"],
];

export function isAuditNavigationAccount(user) {
  const username = String(user?.username || "").trim().toLocaleLowerCase("tr-TR");
  const role = String(user?.role || "").trim().toUpperCase();
  return role === "DENETIM" || username === "denetim" || String(user?.hrScope || "").toUpperCase() === "AUDIT";
}

// One canonical menu projection, used by both ERP and PRO. This is navigation,
// not authorization: every business endpoint retains its own server checks.
export function canonicalVisibleModules(modules, { user, hasModule, sentinelAccess }) {
  if (!user) return [];
  const sentinelOwner = String(user.role || "").trim().toUpperCase().replace(/İ/g, "I") === "SUPER_ADMIN";
  let allowed = modules.filter(item => item.key === "ana-sayfa" ? false : item.key === "sistem-merkezi"
    ? Boolean(sentinelOwner || sentinelAccess === true)
    : hasModule(item.permissionKey));
  if (allowed.length) allowed = [modules.find(item => item.key === "ana-sayfa"), ...allowed].filter(Boolean);
  allowed = roleModules(allowed, user.role);
  if (!isAuditNavigationAccount(user)) return allowed;
  return allowed.filter(item => !["admin", "asistan"].includes(item.key)).map(item => {
    if (item.key === "ik") return {...item, groups:[{label:"Personel",tabs:IK_AUDIT_TABS}], tabs:undefined, hiddenTabs:[]};
    if (item.key === "pdks") return {...item, groups:[{label:"PDKS Denetim",tabs:PDKS_AUDIT_TABS}], tabs:undefined, hiddenTabs:[]};
    return item;
  });
}
