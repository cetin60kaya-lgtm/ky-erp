# DESEN EMP/DTF + hızlı önizleme — REV001 QA ara teslim
11.12.2026. Taban: 79e6ed463627dbee39fadc55d4f87e2edb802c9d.
Bu dal bir ara güvenlik/performans paketidir, REV001'in tam kabulü değildir.

## Gerçek değişiklikler
- DTF JPG son eki yalnız tür ipucu; tek boşluklu canonical ad adayını koru, parça/beden tahmin etme. Eski R2 gelen kutusunda ayrı inceleme grubu; işleme başlamadan saklanan dosya adına göre blok. Legacy cloud sync, STD02 ve doğrudan File Hub model sync DTF görselini ikinci model/EMP kapak haline getirmez. Bu aşamada DTF JPG otomatik bağlanmaz, indeksli kaynak korunur; doğrulanmış iş ilişkisi tamamlanmadan yayınlanmaz.
- Kart/tablo, canonical File Hub preview URL'lerinde variant=small ister. Mevcut tenant ve rol kontrollerinin arkasında D1 mevcut preview_storage_key ve özel R2 nesnesi kullanılır. 160000 byte üstü, eksik veya imza doğrulaması başarısız nesne hazır sayılmaz; orijinal kaynak fallback'i yok. Sağlayıcı thumbnail üretimi mevcut akıştadır; her kaynağın küçük görseli hazır olduğu iddia edilmez. Detay route aynı.
- 4 eşzamanlı preview isteği; bekleyen kartlar iptal olunca kuyruktan anında çıkar. Kaynak/scope değişiminde eski state gösterilmez.
- PR #842 ayrı açık ve çakışmalı; bu QA dalı onun D1 base64 tabanlı indeksini birleştirmez. Sonraki adım tek ortak File Hub indeksine uzlaşma; metadata D1, byte R2 önerilir, yeni bağımsız sistem kurulmaz.

## Test
Node v22.16.0; node --experimental-strip-types --test (4 hedefli test dosyası).
9 PASS, 0 FAIL. Sekiz test/kaynak dosyasının Git blob SHA değerleri depo okuma sonucu ile yerel kopyada eşleşti. Bu helper/queue/URL testleridir; Worker route, canlı kaynak, entegrasyon veya GUI PASS değildir.
- Tam frontend build/Worker typecheck/CI: NOT RUN (sandbox GitHub DNS yok, bağımlılıklar alınamadı; ayrı ücretli CI tetiklenmedi).
- Model360 ayrı EMP/DTF kalıcı işler, Pantone kaynak kanıtı, PDF/PRT/operatör baskı kanıtı, doğru müşteri+model+revizyon bağlama ve geri alma: NOT RUN / henüz uygulanmadı.
- Eski #842 çakışmasının çözülmesi, revizyon bağlı ortak D1/R2 indeks, toplu prewarm, küçük görsel üretimi/backfill, mobil aynı kaynak: BLOCKED / açık geliştirme.
- Canlı D1/R2 ölçüm ve gerçek yetkili Windows/tarayıcı: NOT RUN.
- Production merge/deploy/migration, Drive taşıma veya veri değişikliği: yapılmadı.

## Tam kapanışın zorunlu devamı
Canonical model UUID ve QR sabit. Ayrı baskı işi kimliği (tenant, model, teknik, aşama, parça/beden/varyant, revizyon), dosya/kanıt ve yayın ilişkisi; idempotent D1 geçiş, indeks ve sorgu. Mevcut File Hub varlıklarını kullan, yeni fiziksel arşiv yok. EMP/DTF/teyitsiz filtre ve sayım sunucudan, model kartı tek; Model360'da ayrı işler. JPG tek başına baskı kanıtı değil. Pantone kodu aynı revizyonun onaylı föyünden, eksik/çelişkili kod inceleme. Kaynak revizyonu değişince R2 önizleme geçersizleşsin; eksik/küçük olmayan görsel düşük maliyetli agent/provider üretim kuyruğunda, mobil ile ortak doğrulama, aynı anda çoklu istek coalescing. Canlı geçişten önce D1 yedek, dry-run ve rollback, sentetik test firması, yetki ve yayın matrisi, Windows/tarayıcı kanıtı. Bu dalda canlı yetki açılmaz.


## 11.12.2026 — JPEG → canonical Model 360 / QR devam paketi
Aynı #883 taslak PR, aynı QA dalı. Önceki ara teslimin DTF JPG genel blokajı, kesin tek mevcut müşteri/model eşleşmesi bulunan SHA-256 kayıtlı Google Drive JPEG için ayrı DTF_IMAGE aday ilişkisine dönüştürüldü. Belirsiz isim, müşteri yokluğu, eski çakışan ilişki, arşiv, parça/beden tahmini ve doğrulanmamış dosya otomatik model açmaz. Normal JPEG mevcut canonical model motorunda kalır; DTF aday görseli EMP kapağını ezmez. STD02 aynı kayıt motorunda açık model kimliği ile DTF JPEG kabul eder, ancak mobil otomatik yayın yok. Kayıt readback'inden sonra canonical identity, qrUrl ve model360Url döner. Yeni delta/STD02 JPEG ilişkisi mevcut D1 ilişkisine imageArrival işareti alır; yakın zamanda oluşturulmuş Drive JPEG hızlı taramada da işaretlenir. Mevcut bağlantıyı tekrar okuma yeni bildirim oluşturmaz. Havuz aktif ve boşken tek yeni kayıt mevcut Model 360 modalını açar; birden çok kayıt veya açık işlem varsa açılabilir kayıt listesi sunulur. 15 saniye istemci kontrolü; mevcut Drive cron 5 dk, anlık yerel olay bildirimi kuruldu denmez. Liste ve Model360'da ayrı DTF aday önizleme ve tür filtresi. EMP yalnız teyitli alan varsa gösterilir, DTF adayını baskı kanıtı saymaz; eski kayıt türü teyitsiz kalabilir.

## Güncel test ve sınırlar
- Node 22.16.0: 12/12 hedefli test PASS (önceki 9 + kesin DTF eşleşmesi + iki QR/otomatik açılış testi). Yeni 5 yardımcı/test dosyasının Git blob SHA'sı yerel kopyada birebir doğrulandı. Tam Worker/React build, gerçek D1/R2 SQL/API, Drive ve tarayıcı kabulü çalıştırılmadı.
- Açık: yeni DTF modelinin müşteri/variant teyidi, gerçek bağımsız EMP/DTF iş kayıtları (aşama/beden/parça), Pantone ve PDF/PRT/operatör üretim kanıtı, tüm arşiv için revizyon bağlı küçük görsel oluşturma/backfill, #842 çakışması ve ortak mobil indeks, gerçek yerel anlık bildirim, gerçek Windows/Chrome testleri.
- #883 ara QA; production merge/deploy/migration yok. Gerçek kaynak doğrulanmadan tamamlandı denmez.
