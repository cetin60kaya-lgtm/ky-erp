import { getAdminPrimaryTabs, getAdminHiddenTabs } from "./adminNavigation.js";
export const MODULES = [
  {
    key: "muhasebe",
    permissionKey: "MUHASEBE",
    label: "Muhasebe",
    icon: "muhasebe",
    groups: [{
      label: "Muhasebe",
      tabs: [
        ["yonetim-ozeti", "Yönetim Özeti", "genel-bakis"],
        ["firma-kartlari", "Firmalar & Cari", "firma-kartlari"],
        ["tedarikci-faturalar", "Alış & Tedarikçi", "tedarikci-fatura"],
        ["musteri-belgeleri", "Satış & Müşteri", "file-check"],
        ["finans-islemleri", "Finans İşlemleri", "odemeler"],
        ["mail-ekstre", "Ekstre & Mail", "eposta"],
        ["mali-kontrol", "Mali Kontrol & Raporlar", "raporlar"],
      ],
    }],
  },
  {
    key: "e-belge",
    permissionKey: "MUHASEBE",
    label: "e-Belge Merkezi",
    icon: "e-belge",
    groups: [
      { label: "Genel", tabs: [["genel-bakis", "Genel Bakış", "dashboard"], ["olustur", "e-Belge Oluştur", "dosya"], ["ai-center", "Akıllı İşlem Merkezi", "dashboard"]] },
      { label: "Fatura İşlemleri", tabs: [["gelen-faturalar", "Gelen Faturalar", "dosya"], ["okunmamis-faturalar", "Okunmamış Faturalar", "dosya"], ["giden-faturalar", "Giden Faturalar", "dosya"], ["fatura-taslaklari", "Fatura Taslakları", "dosya"]] },
      { label: "İrsaliye İşlemleri", tabs: [["gelen-irsaliyeler", "Gelen İrsaliyeler", "dosya"], ["okunmamis-irsaliyeler", "Okunmamış İrsaliyeler", "dosya"], ["giden-irsaliyeler", "Giden İrsaliyeler", "dosya"], ["irsaliye-taslaklari", "İrsaliye Taslakları", "dosya"]] },
      { label: "e-Arşiv İşlemleri", tabs: [["earchive-out", "Giden e-Arşiv", "dosya"], ["earchive-drafts", "e-Arşiv Taslakları", "dosya"], ["earchive-cancel", "İptal ve İtirazlar", "uyari"]] },
        { label: "Belge Yönetimi", tabs: [["dosya-kutusu", "Dosya Kutusu", "dosya"], ["belgeleri-al", "Belge Aktarımı", "upload"], ["belge-havuzu", "Belge Havuzu", "upload"], ["eslestirmeler", "Belge Eşleştirme", "file-check"], ["onay-sorunlar", "Belge Kontrol ve Onay", "uyari"], ["muhasebe-onayi", "Muhasebe Onayı Bekleyenler", "file-check"], ["eksik-orijinaller", "Eksik XML / PDF", "uyari"], ["is-akislari", "Sevk ve Faturalandırma", "file-check"]] },
      { label: "Diğer İşlemler", tabs: [["other-docs", "Diğer e-Belgeler", "dosya"], ["responses", "Belge Yanıtları", "dosya"], ["send-queue", "Gönderim Takibi", "dosya"], ["reports", "Raporlar", "raporlar"], ["directory", "Cari / Ürün / Adres", "firma-kartlari"]] },
        { label: "Arşiv ve Çıktılar", tabs: [["arsiv-cikti", "Belge Arşivi ve Çıktılar", "dosya"]] },
        { label: "Ayarlar ve Bağlantılar", tabs: [["entegrasyonlar", "Entegrasyon Yönetimi", "ayarlar"], ["gorsel-sablonlar", "Belge Şablonları", "dosya"]] },
    ],
  },
  {
    key: "desen",
    permissionKey: "DESEN",
    label: "Desen",
    icon: "desen",
    groups: [
      {
        label: "Desen Merkezi",
        tabs: [
          ["gelen-desenler", "Gelen Desenler", "upload"],
          ["desen-modeller", "Desen Havuzu", "dosya"],
          ["desen-yerlesim-is-akisi", "Yerleşim / Kalıp", "file-check"],
          ["desen-raporlari", "Kontrol & Rapor", "raporlar"],
        ],
      },
    ],
  },
  {
    key: "boyahane",
    permissionKey: "BOYAHANE",
    label: "Boyahane",
    icon: "boyahane",
    groups: [
      { label: "Günlük İş", tabs: [["is-akisi", "Ana Ekran", "dashboard"], ["uretim-gecmisi", "İmalat Boyaları", "imalat"]] },
      { label: "Renk & Reçete", tabs: [["receteler", "Numune Çalışmaları", "renk"], ["kayitli-renkler", "Kayıtlı Renkler", "renk"]] },
      { label: "Stok & Lot", tabs: [["urun-lotlar", "Stok, Lot ve Ürünler", "urunler"]] },
      { label: "Rapor & Kayıt", tabs: [["raporlar", "Raporlar ve İşlem Logları", "raporlar"]] },
    ],
  },
  {
    key: "ik",
    permissionKey: "IK",
    label: "İK",
    icon: "ik",
    groups: [
      { label: "Personel", tabs: [["ozet", "İK Yönetim Merkezi", "dashboard"], ["personel-kartlari", "Personel Kartları", "users"]] },
      { label: "Ücret ve Bordro", tabs: [["ucret-odeme-plani", "Ücret ve Yan Haklar", "odemeler"], ["bordro-odeme", "Bordro ve Ödeme Merkezi", "odemeler"]] },
      { label: "Çalışma ve İzin", tabs: [["mesai-avans", "Mesai ve Mali Hareketler", "takvim"], ["yillik-izin", "İzin Yönetimi", "takvim"]] },
      { label: "Uyum ve Dönem Kapanışı", tabs: [["sgk-evrak-kontrol", "SGK, Evrak ve Dönem Kapanışı", "file-check"]] },
    ],
    hiddenTabs: [
      ["denetim-raporu", "Denetim Raporları", "raporlar"],
    ],
  },
  {
    key: "uretim",
    permissionKey: "IMALAT",
    label: "İmalat",
    icon: "imalat",
    groups: [
      { label: "Üretim İşlemleri", tabs: [
        ["uretim-merkezi", "İmalatta", "imalat"],
        ["irsaliye-bekleyen", "İrsaliye Bekleyen", "dosya"],
        ["uretim-tamamlanan", "Tamamlanan", "file-check"],
        ["fatura-kontrol", "Fatura Kontrol", "raporlar"],
      ] },
      { label: "Rapor", tabs: [
        ["uretim-raporlari", "Üretim Raporları", "raporlar"],
        ["uretim-gecmis-arsiv", "Geçmiş Üretim Arşivi", "dosya"],
      ] },
      { label: "Makine & Vardiya", tabs: [["uretim-ayarlari", "Makine ve Vardiya Ayarları", "ayarlar"]] },
    ],
  },
  {
    key: "admin",
    permissionKey: "ADMIN",
    label: "Platform Yönetimi",
    icon: "guvenlik",
    groups: [{label:"Yönetim İşlemleri",tabs:getAdminPrimaryTabs()}],
    hiddenTabs: getAdminHiddenTabs(),
  },
  {
    key: "asistan",
    permissionKey: "ASISTAN",
    label: "KY ERP Asistan",
    icon: "asistan",
    tabs: [["sohbet", "Asistan Sohbeti", "dashboard"]],
  },
];

export const MODULE_ROUTE_ALIASES = {
  muhasebe: {},
  "e-belge": {},
  desen: {
    desen: "gelen-desenler",
    "desen-yonetim-ozeti": "gelen-desenler",
    yerlesim: "desen-yerlesim-is-akisi",
    "kalip-yerlesim": "desen-yerlesim-is-akisi",
    "desen-klasor-ayarlari": "gelen-desenler",
  },
  boyahane: {
    "boyahane-yonetim-ozeti": "is-akisi",
    "renk-recete-is-akisi": "is-akisi",
    "renk-gramaj": "uretim-gecmisi",
    "hammadde-lot": "urun-lotlar",
    "onayli-envanter": "urun-lotlar",
    "boyahane-raporlari": "raporlar",
    "evraklar-denetim": "raporlar",
    "evrak-denetim": "raporlar",
    evraklar: "raporlar",
    "renk-havuzu": "kayitli-renkler",
    "boya-giderleri": "raporlar",
    "is-akisi-eski": "is-akisi",
    "recete": "receteler",
    "uretim-gecmis": "uretim-gecmisi",
    "urun-ve-lotlar": "urun-lotlar",
  },
  ik: {
    "ik-ozet": "ozet",
    "ik-yonetim-ozeti": "ozet",
    "ay-genel-kontrol": "ozet",
    "genel-kontrol": "ozet",
    "monthly-overview": "ozet",
    "aylik-personel": "personel-kartlari",
    "ay-personel-kartlari": "personel-kartlari",
    "monthly-personnel": "personel-kartlari",
    "maas-sozlesme": "ucret-odeme-plani",
    "ay-maas-sozlesme": "ucret-odeme-plani",
    "ucret": "ucret-odeme-plani",
    "maas": "ucret-odeme-plani",
    "odeme-plani": "ucret-odeme-plani",
    "ay-mesai-avans": "mesai-avans",
    "mesai-kesinti": "mesai-avans",
    "monthly-work-advance": "mesai-avans",
    "ay-bordro": "bordro-odeme",
    bordro: "bordro-odeme",
    "monthly-payroll": "bordro-odeme",
    "ay-odeme": "bordro-odeme",
    "monthly-payment": "bordro-odeme",
    "sgk-bordro-aktarim": "sgk-evrak-kontrol",
    "sgk-bordro-aktirim": "sgk-evrak-kontrol",
    "aylik-ik-kapanis": "sgk-evrak-kontrol",
    "ay-evrak": "sgk-evrak-kontrol",
    "evrak-belgeler": "sgk-evrak-kontrol",

    "yillik-izin": "yillik-izin",
    "ay-izin-evrak": "yillik-izin",
    "izin-evrak": "yillik-izin",
    "monthly-leave-management": "yillik-izin",
  },
  uretim: {
    "uretim-hizli-giris": "uretim-merkezi",
    "uretim-is-havuzu": "uretim-merkezi",
    "uretim-denge": "uretim-merkezi",
    "uretim-girisi": "uretim-merkezi",
    "imalat-denetim": "uretim-merkezi",
    genel: "uretim-merkezi",
    makinalar: "uretim-ayarlari",
    "makine-tanimlari": "uretim-ayarlari",
    "makine-vardiya-takibi": "uretim-ayarlari",
    "uretim-kayit": "uretim-merkezi",
    kalite: "uretim-merkezi",
    "uretim-giris-is-akisi": "uretim-merkezi",
    "uretim-seri-havuz": "uretim-merkezi",
    "fis-aktarim-havuzu": "uretim-merkezi",
    "imalat-yonetim-ozeti": "uretim-merkezi",
    "manuel-is-ac": "uretim-merkezi",
    "imalat-kontrol-rapor": "uretim-raporlari",
    "uretim-raporu": "uretim-raporlari",
    "imalat-irsaliye": "irsaliye-bekleyen",
    "tamamlanan-imalat": "uretim-tamamlanan",
    "imalat-fatura-kontrol": "fatura-kontrol",
    "imalat-gecmis": "uretim-gecmis-arsiv",
    "imalat-raporlari": "uretim-raporlari",
  },
  admin: {
    "ana-firma-yonetimi": "ana-firma-ayarlar",
    "eposta-kayit": "ana-firma-ayarlar",
    "firma-esleme": "eslestirmeler",
    "urun-esleme": "eslestirmeler",
    "kdv-baglantisi": "eslestirmeler",
    yedekleme: "yedekleme-loglar",
    loglar: "yedekleme-loglar",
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
  if (Array.isArray(module.tabs) && module.tabs.length) {
    return [{ label: "", tabs: module.tabs }];
  }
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
  const resolvedPathname =
    pathname ??
    (typeof window !== "undefined" ? window.location.pathname : "/");
  const [requestedModuleKey, requestedTabKey] = resolvedPathname
    .split("/")
    .filter(Boolean);
  const module = findModule(requestedModuleKey) || MODULES[0];
  const normalizedTabKey = normalizeModuleTabKey(module, requestedTabKey);
  const tab = findTab(module, normalizedTabKey);
  return {
    moduleKey: module.key,
    tabKey: tab?.[0] || getDefaultTabKey(module),
  };
}
