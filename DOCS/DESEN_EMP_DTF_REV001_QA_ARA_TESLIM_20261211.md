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
