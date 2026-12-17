# DESEN 360 indeks yedekleme / geri yükleme — V1

## Sınır
DESEN yerel adaptörü; ikinci File Hub motoru, ikinci indeks, Drive tarama/indirme/yazma, yeni model veya QR üretme yok. Bu değişiklik Worker rotası veya canlı veri aktarımı açmaz. Yerel SQLite D1 kopyası içindir. Node 22+ (node:sqlite). Model ve QR kimlikleri kaynakta ne ise aynı kalır.

## Sözleşme
- format KYERP_DESEN_INDEX, version 1, firma slug+id, DESEN/DTF kök atamaları, tablo şeması, bölüm/rol, kayıt ID, kaynak sağlayıcı ID ve yol, revizyon/hash, sayım ve kanonik SHA-256.
- model_records, model_print_regions, model_document_links, accounting_document_model_links, MODEL File Hub ilişkileri; json_store yalnız DESEN_WORKFLOW_MODEL, DESEN_PRINT_JOB_REVISION, DESEN_JOB_PANTONE_RECEIPT, DESEN_SMALL_IMAGE_V1.
- Ortak File Hub varlık/konum/revizyon envanteri, kökler, diğer entity ilişkileri, cari ve belge/satır kimlikleri yalnız referans olarak kaydedilir ve hedefte doğrulanır. Ortak katalog ve belge ana kayıtları ayrı sahip tarafından TEST hedefine önceden kurulmalıdır. Bu adaptör onları üretmez veya değiştirmez. R2 preview storage key referansları ve D1 thumbnail satırları korunur; R2 nesne baytları dahil değildir. Orijinal dosya içerikleri dahil değildir. Muhasebe veya File Hub motor kodu değiştirilmez.
- Şema V1 dışı / uyumsuz eski DB reddedilir; otomatik migration, tenant remap, merge/overwrite yok. Temiz DESEN kapsamına tek SQLite transaction; tamamen aynı paket ikinci kez 0 yazım; yarım/çatışan işlem rollback. SHA-256 kazara bozulma kontrolüdür, dijital imza değildir. Yedek yerel gizli işletme verisidir, repoya/sohbete yüklenmez.

## Yerel kullanım (yetkili izole kopyalar)
APP/cloud/ky-erp-api dizininden:
```sh
node src/desen-index-backup.mjs export kaynak.sqlite firma desen-index.json
node src/desen-index-backup.mjs restore hedef.test.sqlite firma desen-index.json --test
node --experimental-strip-types --test src/desen-index-backup.test.mjs
```
Export read-only ve yeni dosya (var olanı ezmez). Restore yalnız açık TEST modu ve .test.sqlite dosyası; gerçek D1/remote binding yok. Hedef DB tam şema, aynı tenant/kök ve ortak katalog referanslarıyla hazırlanmış olmalıdır. Üretim veya bağımsız boş ortak DB için çalıştırılmaz.

## 15.12.2026 izole kanıt
Node 22.16 / gerçek disk SQLite, sentetik şema fixture. 8/8 PASS: 2 kalıcı model, tek modelde EMP ve DTF, 2 küçük görsel, 1 Pantone makbuzu, 5 model-dosya ilişkisi (paylaşılan yerleşim), 3 belge/model ilişkisi, 1 baskı bölgesi; toplam 17 satır. Aynı paket ikinci import 0, kapat/aç eşliği, mevcut model360PublicIdentity QR URL eşliği, integrity_check=ok. Yanlış firma/kök, eski şema/versiyon, bozuk SHA/eksik sayım, yarım JSON, kayıp ortak referans, değişen yol, dolu hedef, çakışma sonrası rollback ve TEST guard reddi. Önceki CI başka SHA; tam Worker/ortak File Hub entegrasyonu/UI ve fiziksel R2 baytları NOT RUN. Canlı yazım/yayın yok.
