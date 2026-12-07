import {
  MODULES as BASE_MODULES,
  MODULE_ROUTE_ALIASES as BASE_ROUTE_ALIASES,
} from "./moduleRegistryBase.js";

const PDKS_MODULE = {
  key: "pdks",
  permissionKey: "PDKS",
  label: "PDKS",
  icon: "pdks",
  sidebarGroups: [
    ["ana-ekran", "Günlük", "dashboard", "Kart, giriş/çıkış ve puantaj"],
    ["personel-bilgileri", "Personel & İK", "users", "Personel, izin ve çalışma bağlantısı"],
    ["gruplar-vardiyalar", "Tanımlar", "ayarlar", "Vardiya ve çalışma kuralları"],
    ["saat-terminal", "Terminal & Sistem", "ayarlar", "Cihaz, saat ve senkron yönetimi"],
    ["raporlar", "Rapor & Denetim", "raporlar", "Raporlar ve yıllık denetim paketi"],
  ],
  groups: [
    {
      label: "Günlük",
      tabs: [
        ["ana-ekran", "Canlı Geçişler", "dashboard"],
        ["bilgi-aktar", "Kart / Terminal Aktarımı", "dosya"],
        ["giris-cikislar", "Giriş / Çıkışlar", "takvim"],
        ["puantaj", "Puantaj", "takvim"],
        ["puantaj-sonuclari", "Puantaj Sonuçları", "raporlar"],
      ],
    },
    {
      label: "Personel & İK",
      tabs: [
        ["personel-bilgileri", "Personel (İK Kaynağı)", "users"],
        ["izinler", "İzinler", "takvim"],
        ["calisma-tarihi", "Çalışma Tarihi", "takvim"],
      ],
    },
    {
      label: "Tanımlar",
      tabs: [
        ["gruplar-vardiyalar", "Gruplar / Vardiyalar", "ayarlar"],
        ["puantaj-kurallari", "Puantaj Kuralları", "ayarlar"],
        ["donemler", "Dönemler / Kapanış", "takvim"],
        ["servisler", "Servisler", "users"],
        ["tatiller", "Resmî Tatil Takvimi", "takvim"],
      ],
    },
    {
      label: "Terminal & Sistem",
      tabs: [
        ["saat-terminal", "Saat / Terminal", "ayarlar"],
        ["cihaz-baglantilari", "Cihaz Bağlantıları", "ayarlar"],
        ["senkron", "Senkronizasyon", "sync"],
      ],
    },
    {
      label: "Rapor & Denetim",
      tabs: [
        ["raporlar", "Raporlar", "raporlar"],
        ["denetim-yillik-temp", "Yıllık TEMP / Denetim", "file-check"],
      ],
    },
  ],
  hiddenTabs: [
    ["kullanicilar", "Kullanıcı Yetkileri (Yönetim)", "users"],
    ["bolumler", "Bölümler (İK ana kaynak)", "users"],
    ["gorevler", "Görevler (İK ana kaynak)", "users"],
    ["durumlar", "Durumlar (İK ana kaynak)", "file-check"],
    ["firmalar", "Firmalar (Yönetim ana kaynak)", "firma-kartlari"],
  ],
};

const DEPOLAMA_MODULE = {
  key: "depolama",
  permissionKey: "STORAGE_ADMIN",
  label: "Bağlantılar",
  icon: "depolama",
  groups: [
    {
      label: "Bağlantılar",
      tabs: [
        ["depolama-genel", "Genel Bakış", "dashboard"],
        ["depolama-kaynaklar", "Dosya Servisleri", "dosya"],
        ["depolama-mail", "E-posta Hesapları", "eposta"],
        ["depolama-atamalar", "Bölüm / Dosya Atamaları", "file-check"],
      ],
    },
    {
      label: "Dosya Sistemi",
      tabs: [
        ["depolama-dosyalar", "Dosya İndeksi", "dosya"],
        ["depolama-senkronizasyon", "Senkronizasyon & Agent", "ayarlar"],
        ["depolama-yedekleme", "Yedekleme & Loglar", "raporlar"],
      ],
    },
  ],
};

const ILETISIM_MODULE = {
  key: "iletisim",
  permissionKey: "MAIL",
  label: "Mail & Dosyalar",
  icon: "eposta",
  groups: [
    {
      label: "Mail",
      tabs: [
        ["mail-gelen", "Gelen Kutusu", "eposta"],
        ["mail-sabitlenen", "Sabitlenenler", "file-check"],
        ["mail-gonderilen", "Gönderilmiş Postalar", "eposta"],
        ["mail-taslaklar", "Taslaklar", "dosya"],
        ["mail-yanit-bekleyen", "Yanıt Bekleyenler", "file-check"],
        ["mail-sablonlar", "Şablonlar", "dosya"],
      ],
    },
    {
      label: "Dosyalar",
      tabs: [
        ["drive-dosyalar", "Dosyalar", "dosya"],
        ["drive-son-kullanilanlar", "Son Kullanılanlar", "takvim"],
        ["drive-firma-dosyalari", "Firma Dosyaları", "dosya"],
      ],
    },
  ],
};

const COMPLIANCE_MODULE = {
  key: "compliance",
  permissionKey: "COMPLIANCE",
  label: "Denetim Merkezi",
  icon: "file-check",
  groups: [
    {
      label: "Evrak ve Denetim",
      tabs: [
        ["denetim-genel", "Genel Bakış", "dashboard"],
        ["denetim-evraklar", "Evrak & Kanıt", "dosya"],
        ["denetim-dosyalari", "Denetim Dosyaları", "file-check"],
        ["denetim-capa", "CAPA / Aksiyon", "uyari"],
        ["denetim-takvim", "Süre & Takvim", "takvim"],
      ],
    },
    {
      label: "Denetim Yönetimi",
      tabs: [
        ["denetim-denetci-odasi", "Denetçi Odası", "users"],
        ["denetim-standartlar", "Standartlar & Kriterler", "file-check"],
        ["denetim-ayarlar", "Ayarlar", "ayarlar"],
      ],
    },
  ],
};

const DAILY_OPERATIONS_MODULE = {
  key: "gunluk-operasyon",
  permissionKey: "IK",
  label: "Günlük Operasyon",
  icon: "takvim",
  groups: [
    {
      label: "Günlük Operasyon",
      tabs: [
        ["daily-dashboard", "Yönetim Özeti", "dashboard"],
        ["daily-entry", "Günlük Personel Girişi", "takvim"],
        ["daily-cards", "Personel & Ücret Kartları", "users"],
        ["daily-weekly", "Dönem Kontrolü", "raporlar"],
        ["daily-payments", "Hakediş & Ödeme", "odemeler"],
      ],
    },
  ],
};

const SYSTEM_SENTINEL_MODULE = {
  key: "sistem-merkezi",
  permissionKey: "SYSTEM_SENTINEL",
  label: "Sistem Merkezi",
  icon: "guvenlik",
  groups: [{ label: "Sistem Kontrol", tabs: [["sistem-nobetcisi", "Sistem Nöbetçisi", "terminal"]] }],
};

function withoutStorageDuplicates(module) {
  if (module.key !== "admin") return module;
  const storageKeys = new Set(["dosya-klasor-yonetimi", "yedekleme-loglar"]);
  const hidden = [...(module.hiddenTabs || [])];
  for (const group of module.groups || []) {
    for (const tab of group.tabs || []) {
      if (storageKeys.has(tab[0]) && !hidden.some((row) => row[0] === tab[0])) hidden.push(tab);
    }
  }
  return {
    ...module,
    groups: (module.groups || [])
      .map((group) => ({ ...group, tabs: (group.tabs || []).filter(([key]) => !storageKeys.has(key)) }))
      .filter((group) => group.tabs.length),
    hiddenTabs: hidden,
  };
}

function withCompanyBilling(module) {
  if (module.key !== "admin") return module;
  const billingTab = ["firma-ucretlendirme", "Firma Paket / Kullanım", "odemeler"];
  const alreadyVisible = (module.groups || []).some((group) => (group.tabs || []).some(([key]) => key === billingTab[0]));
  const alreadyHidden = (module.hiddenTabs || []).some(([key]) => key === billingTab[0]);
  if (alreadyVisible || alreadyHidden) return module;
  return { ...module, hiddenTabs: [...(module.hiddenTabs || []), billingTab] };
}

function withOperationalGroups(module) {
  if (module.key === "muhasebe") {
    return {
      ...module,
      groups: [
        { label: "Özet & Cari", tabs: [["yonetim-ozeti", "Yönetim Özeti", "genel-bakis"], ["firma-kartlari", "Firmalar & Cari", "firma-kartlari"]] },
        { label: "Belge Akışı", tabs: [["tedarikci-faturalar", "Alış & Tedarikçi", "tedarikci-fatura"], ["musteri-belgeleri", "Satış & Müşteri", "file-check"], ["fatura-mail-mutabakat", "Fatura Mail & Mutabakat", "eposta"]] },
        { label: "Finans & Kontrol", tabs: [["finans-islemleri", "Finans İşlemleri", "odemeler"], ["mail-ekstre", "Ekstre & Mail", "eposta"], ["mali-kontrol", "Mali Kontrol & Raporlar", "raporlar"]] },
      ],
    };
  }
  if (module.key === "e-belge") {
    const legacyGroups=[
        { label: "Günlük İşlemler", tabs: [["genel-bakis", "Genel Bakış", "dashboard"], ["olustur", "e-Belge Oluştur", "dosya"], ["belgeleri-al", "Belge Aktarımı", "upload"], ["belge-havuzu", "Belge Havuzu", "upload"], ["is-akislari", "Sevk ve Faturalandırma", "file-check"]] },
        { label: "Faturalar", tabs: [["gelen-faturalar", "Gelen Faturalar", "dosya"], ["okunmamis-faturalar", "Okunmamış Faturalar", "dosya"], ["giden-faturalar", "Giden Faturalar", "dosya"], ["earchive-out", "Giden e-Arşiv", "dosya"]] },
        { label: "İrsaliyeler", tabs: [["gelen-irsaliyeler", "Gelen İrsaliyeler", "dosya"], ["okunmamis-irsaliyeler", "Okunmamış İrsaliyeler", "dosya"], ["giden-irsaliyeler", "Giden İrsaliyeler", "dosya"]] },
        { label: "Taslaklar & Akıllı İşlem", tabs: [["fatura-taslaklari", "Fatura Taslakları", "dosya"], ["irsaliye-taslaklari", "İrsaliye Taslakları", "dosya"], ["earchive-drafts", "e-Arşiv Taslakları", "dosya"], ["ai-center", "Akıllı İşlem Merkezi", "dashboard"]] },
        { label: "Kontrol & Onay", tabs: [["eslestirmeler", "Belge Eşleştirme", "file-check"], ["onay-sorunlar", "Belge Kontrol ve Onay", "uyari"], ["muhasebe-onayi", "Muhasebe Onayı Bekleyenler", "file-check"], ["eksik-orijinaller", "Eksik XML / PDF", "uyari"]] },
        { label: "Dosya, Arşiv & Başvuru", tabs: [["dosya-kutusu", "Dosya Kutusu", "dosya"], ["arsiv-cikti", "Belge Arşivi ve Çıktılar", "dosya"], ["reports", "Raporlar", "raporlar"], ["directory", "Cari / Ürün / Adres", "firma-kartlari"]] },
        { label: "Servis Kabulü & Ayarlar", tabs: [["entegrasyonlar", "Entegrasyon Yönetimi", "ayarlar"], ["gorsel-sablonlar", "Belge Şablonları", "dosya"], ["other-docs", "Diğer e-Belgeler", "dosya"], ["responses", "Belge Yanıtları", "dosya"], ["send-queue", "Gönderim Takibi", "dosya"], ["earchive-cancel", "İptal ve İtirazlar", "uyari"]] },
    ];
    const groups=[
      {label:"Günlük İşlemler",tabs:[["genel-bakis","Genel Bakış","dashboard"],["belge-havuzu","İşlem Merkezi","file-check"],["olustur","e-Belge Oluştur","dosya"]]},
      {label:"e-Fatura",tabs:[["gelen-faturalar","Gelen Faturalar","dosya"],["giden-faturalar","Giden Faturalar","dosya"],["fatura-taslaklari","Fatura Taslakları","dosya"]]},
      {label:"e-İrsaliye",tabs:[["gelen-irsaliyeler","Gelen İrsaliyeler","dosya"],["giden-irsaliyeler","Giden İrsaliyeler","dosya"],["irsaliye-taslaklari","İrsaliye Taslakları","dosya"]]},
      {label:"e-Arşiv",tabs:[["earchive-out","Giden e-Arşiv","dosya"],["earchive-drafts","e-Arşiv Taslakları","dosya"]]},
      {label:"Belge Aktarımı",tabs:[["belgeleri-al","Belge Aktarımı","upload"]]},
      {label:"Arşiv ve Raporlar",tabs:[["arsiv-cikti","Belge Arşivi ve Çıktılar","dosya"],["reports","Raporlar","raporlar"]]},
      {label:"Diğer İşlemler",tabs:[["is-akislari","Sevk ve Faturalandırma","file-check"],["entegrasyonlar","Entegrasyon Yönetimi","ayarlar"],["gorsel-sablonlar","Belge Şablonları","dosya"]]},
    ];
    const visible=new Set(groups.flatMap(g=>g.tabs.map(t=>t[0])));
    return {...module,label:"e-Belge Merkezi",groups,hiddenTabs:legacyGroups.flatMap(g=>g.tabs).filter(t=>!visible.has(t[0]))};
  }
  if (module.key === "asistan") return { ...module, label: "Asistan" };
  return module;
}

const preparedBaseModules = BASE_MODULES
  .map(withoutStorageDuplicates)
  .map(withCompanyBilling)
  .map(withOperationalGroups)
  .map((module) => module.key === "ik" ? { ...module, label: "İK Aylık" } : module);

const modulesByKey = new Map(preparedBaseModules.map((module) => [module.key, module]));
modulesByKey.set(PDKS_MODULE.key, PDKS_MODULE);
modulesByKey.set(DAILY_OPERATIONS_MODULE.key, DAILY_OPERATIONS_MODULE);
modulesByKey.set(ILETISIM_MODULE.key, ILETISIM_MODULE);
modulesByKey.set(COMPLIANCE_MODULE.key, COMPLIANCE_MODULE);
modulesByKey.set(DEPOLAMA_MODULE.key, DEPOLAMA_MODULE);
modulesByKey.set(SYSTEM_SENTINEL_MODULE.key, SYSTEM_SENTINEL_MODULE);

modulesByKey.set("ana-sayfa", {
  key: "ana-sayfa",
  label: "Ana Sayfa",
  icon: "dashboard",
  groups: [{ label: "Başlangıç", tabs: [["genel-bakis", "Ana Sayfa", "dashboard"]] }],
});

const CANONICAL_MODULE_ORDER = [
  "ana-sayfa",
  "muhasebe",
  "e-belge",
  "gunluk-operasyon",
  "ik",
  "pdks",
  "desen",
  "uretim",
  "boyahane",
  "compliance",
  "iletisim",
  "admin",
  "depolama",
  "sistem-merkezi",
  "asistan",
];

export const MODULES = CANONICAL_MODULE_ORDER
  .map((key) => modulesByKey.get(key))
  .filter(Boolean);

export const MODULE_ROUTE_ALIASES = {
  ...BASE_ROUTE_ALIASES,
  muhasebe: {},
  "e-belge": {},
  "gunluk-operasyon": {
    "ana-sayfa": "daily-dashboard",
    "genel-bakis": "daily-dashboard",
    "dashboard": "daily-dashboard",
    "gunluk-giris": "daily-entry",
    "gunluk-personel-kartlari": "daily-cards",
    "personel-kartlari": "daily-cards",
    "haftalik-ozet": "daily-weekly",
    "gunluk-odeme-fisleri": "daily-payments",
    "odeme-fisleri": "daily-payments",
  },
  pdks: {
    "genel-bakis": "ana-ekran",
    "canli-gecisler": "ana-ekran",
    "bilgi-aktarimi": "bilgi-aktar",
    "giris-cikis": "giris-cikislar",
    personel: "personel-bilgileri",
    "personel-kartlari": "personel-bilgileri",
    "puantaj-sonuc": "puantaj-sonuclari",
    izin: "izinler",
    "ozel-izin": "izinler",
    "puantaj-bilgi": "puantaj-kurallari",
    puanbilgi: "puantaj-kurallari",
    gruplar: "gruplar-vardiyalar",
    vardiyalar: "gruplar-vardiyalar",
    "calisma-gruplari": "gruplar-vardiyalar",
    terminal: "saat-terminal",
    saat: "saat-terminal",
    cihazlar: "cihaz-baglantilari",
    sync: "senkron",
    denetim: "denetim-yillik-temp",
    temp: "denetim-yillik-temp",
  },
  admin: {
    ...(BASE_ROUTE_ALIASES.admin || {}),
    "giris-onay": "admin-yonetim-ozeti",
    onaylar: "admin-yonetim-ozeti",
    "bekleyen-girisler": "admin-yonetim-ozeti",
    "giris-onaylari": "admin-guvenlik",
  },
  iletisim: {
    mail: "mail-gelen",
    gelen: "mail-gelen",
    sabitlenen: "mail-sabitlenen",
    sabitler: "mail-sabitlenen",
    gonderilen: "mail-gonderilen",
    taslaklar: "mail-taslaklar",
    "yanit-bekleyen": "mail-yanit-bekleyen",
    sablonlar: "mail-sablonlar",
    drive: "drive-dosyalar",
    dosyalar: "drive-dosyalar",
    "son-kullanilanlar": "drive-son-kullanilanlar",
    "firma-dosyalari": "drive-firma-dosyalari",
  },
  compliance: {
    genel: "denetim-genel",
    denetimler: "denetim-dosyalari",
    audit: "denetim-dosyalari",
    evraklar: "denetim-evraklar",
    evrak: "denetim-evraklar",
    takvim: "denetim-takvim",
    capa: "denetim-capa",
    denetci: "denetim-denetci-odasi",
    "denetci-odasi": "denetim-denetci-odasi",
    standartlar: "denetim-standartlar",
    ayarlar: "denetim-ayarlar",
  },
  depolama: {
    genel: "depolama-genel",
    baglantilar: "depolama-kaynaklar",
    servisler: "depolama-kaynaklar",
    kaynaklar: "depolama-kaynaklar",
    mail: "depolama-mail",
    email: "depolama-mail",
    eposta: "depolama-mail",
    mailhesaplari: "depolama-mail",
    atamalar: "depolama-atamalar",
    yonlendirmeler: "depolama-atamalar",
    dosyalar: "depolama-dosyalar",
    senkronizasyon: "depolama-senkronizasyon",
    agent: "depolama-senkronizasyon",
    yedekleme: "depolama-yedekleme",
    loglar: "depolama-yedekleme",
  },
};

export const MUHASEBE_ROUTE_ALIASES = MODULE_ROUTE_ALIASES.muhasebe;
export const URETIM_ROUTE_ALIASES = MODULE_ROUTE_ALIASES.uretim;

export function normalizeModuleTabKey(module, tabKey) {
  const rawKey = String(tabKey || "").trim();
  if (!rawKey) return rawKey;
  return MODULE_ROUTE_ALIASES[module?.key]?.[rawKey] || rawKey;
}

export function getModuleGroups(module) {
  if (!module) return [];
  if (Array.isArray(module.groups) && module.groups.length) return module.groups;
  if (Array.isArray(module.tabs) && module.tabs.length) return [{ label: "", tabs: module.tabs }];
  return [];
}

export function getVisibleModuleTabs(module) {
  return getModuleGroups(module).flatMap((group) => group.tabs || []);
}

export function getModuleTabs(module) {
  if (!module) return [];
  return [...getVisibleModuleTabs(module), ...(module.hiddenTabs || [])];
}

export function getDefaultTabKey(module) {
  return getVisibleModuleTabs(module)[0]?.[0] || "";
}

export function findModule(moduleKey) {
  return MODULES.find((module) => module.key === moduleKey) || null;
}

export function findTab(module, tabKey) {
  const normalizedTabKey = normalizeModuleTabKey(module, tabKey);
  return getModuleTabs(module).find(([key]) => key === normalizedTabKey) || null;
}

export function getInitialRoute(pathname) {
  const resolvedPathname = pathname ?? (typeof window !== "undefined" ? window.location.pathname : "/");
  const [requestedModuleKey, requestedTabKey] = resolvedPathname.split("/").filter(Boolean);
  const module = findModule(requestedModuleKey) || MODULES[0];
  const normalizedTabKey = normalizeModuleTabKey(module, requestedTabKey);
  const tab = findTab(module, normalizedTabKey);
  return { moduleKey: module.key, tabKey: tab?.[0] || getDefaultTabKey(module) };
}
