# KYERP — Desen / Model / İmalat ortak düzeni (29.11.2026)

Durum: geliştirme dalı; canlı yayın veya saha kabulü değildir. Base 8a47b28b2d653036052ec5b296301da3321c8595.

## Tüm modüllerde kullanıcı deneyimi
- Kompakt günlük iş ekranı, birincil işlem tek tık, klavye/dokunmatik uyum; teknik ayarlar ayrı. PC/tablet/telefon aynı işlev.
- Doğrulanmış cari/model/tarih/makine/vardiya/birim gibi bilgiler yeniden sorulmaz; güvenli otomatik doldurma ve toplu kayıt. Belirsiz veri sessiz tahmin edilmez, tek kontrol kuyruğunda görünür.
- Başarılı satırlar gerçek sunucu alındısıyla düşer; belirsiz ağ sonucu aynı kalıcı kimlikle korunur. Ağ hatasında otomatik POST tekrarı yok. Kaydedilmemiş taslakların oturum/firma izolasyonu ile yenileme sonrası kurtarılması ayrı kabul.

## Tek veri ve klasör sözleşmesi
D1 model_records ana kimlik, Desen iş akışı projeksiyon, File Hub tek indeks/ilişki, fiziksel orijinal firma provider'ında. MODEL_IMAGE -> görsel (yıl klasörleri), MODEL_SOURCE -> modeller, PLACEMENT -> yerleşim dosyaları, OUTGOING_DESIGN -> giden desenler. İmalat iş emri ve sevk ekleri mevcut firma atamalarından; model dosyası kopyalanmaz. Her firmada kendi root ve role binding, Windows absolute path hard-code edilmez. R2 önizleme/staging. Eksik fiziksel dosya kayıt silme değildir. DTF rolleri ayrı.
Senkron checkpoint/lease korunur; mevcut indeks tekrar tam taratılmaz. Canlı binding geri okuma ve yetki/bağlantı doğrulaması yapılmadan hazır gösterilmez.

## Bu dalda yapılanlar
- Drive model sync: canonical adayları aynı normalize anahtar ve tenant içinde karşılaştır; workflow hit'i canonical kayıtla doğrula; eski revision ana görseli değiştirmez; scan model kimliği/cari/status sütunlarını yazmaz.
- İmalat: mevcut production-center canonical accounting line reader; explicit line ID ve müşteri eşleşmesi, ayrı gelen/sevk/fatura, belirsiz eski kaynaklar review. Runtime raporları aynı okuyucuyu çağırır. Legacy-only belgeler toplam dışına alınmıştır; canlı mutabakat yapılmadan bu davranış production'a alınmamalı.
- Seri giriş: mevcut atomic yazma motoru, ayrı taşıma sözleşmesi (eski Worker yanlış yorumlamasın), satır başına önceki requestId + clientId 0, chunk 15, kısmi sonuçların exact clientId alındısı, belirsiz satır aynı kimlikle korunur. Aynı batch bölge miktarına yeni başarılı satırlar dahil.
- İmalat uyarısı yalnız kontrol olduğunda; Desen teknik tarama ve bağlantı aksiyonları açılır bölümde. Yeni paralel model motoru, fiziksel arşiv, migration veya resmî gönderim yok.
- Yerel Node 22: production-document-line-policy.test.ts 2 test geçti; test ve policy Git blob hash'leri birebir doğrulandı. Tam Worker typecheck, frontend lint/build, entegrasyon testleri çalıştırılmadı.

## Yayından önce açık kabul kapıları
1. Güncel production HEAD ve #659/#631 çakışan eski taslak diff; shared branch değişiklikleri tek tek uzlaştır. CI kotasını kontrol et. Tam Worker typecheck/unit/integration ve frontend lint/test/build.
2. Canonical accounting şeması, gerçek model ve belge satırı mutabakatı; özellikle legacy-only ve çok modelli belgeler, iade/iptal, birim, raw model conflict; gerçek belge sayımı doğrulanmalı. Model360 ortak line audit ile aynı sonuç. Eski fatura/irsaliye miktarlarının kaybolmadığını doğrula. Sevk/fatura açık miktar iş kuralı, görünüm ve kaynak referansları tamamlanmalı.
3. Tenant + aynı ad farklı müşteri; açık müşteri doğrulaması; Drive modeli yanlış müşteriyle eşleştirmesin. Unmatched File Hub asset nedeni görünür kontrol listesi ve tekrar tarama/missing/revision kabulü. Gerçek dört binding, indeks checkpoint ve ilişki sayıları salt okunur teyit; fiziksel taşıma yok.
4. Seri giriş iki kez aynı requestId, partial/timeout/reload ve firma değişimi, kapasite ve eşzamanlılık, klavye ve mobil. Taslakların yenileme sonrası kurtarılması henüz uygulanmadı. Desen ve İmalat gerçek browser kabulü, e-Belge taslak bağlantısı.
5. Testler, merge ve Cloudflare yayın kanıtı ayrı. Canlı gerçek iş kayıtlarına yazma/migration, resmî belge gönderme bu dal kapsamında yapılmadı.

## 29.11.2026 — Kompakt ekran ve AI kontrol ilavesi
- Desen: günlük model kartları ve liste sadeleştirildi; teknik işlemler detayda, AI durum filtresi, ana RGB veya yetkili Drive önizlemesi üzerinde gerçek Workers AI OCR/görsel incelemesi. Kaynak revizyonu değişince yeniden inceleme; AI metadata CAS, model/firma/dosya kaydı değişmez. Önizleme analizi teknik kalıp veya kesin renk onayı değildir.
- Otomasyon: mevcut cron üzerinden saat başına en fazla bir yeni görsel denemesi (son 7 gün), manuel seçili modellerde en fazla 24; aynı kaynak hatasında otomatik tekrar yok. Kota ve firmanın AI izni korunur. Eski arşiv topluca yeniden taranmaz.
- İmalat: kompakt masaüstü / mobil kart listesi; normal ve metin seri girişinde mevcut Workers AI Gateway ile anonim gruplar ve sayısal kontrol. Şüphe veya AI erişim hatasında açık manuel kontrol gerekir; D1 doğrulamaları her zaman geçerlidir. AI kayıt onayı veya resmî belge gönderimi yapmaz.
- Seri giriş, kısmi ve belirsiz yanıtlar: aynı satır işlem kimliği, doğrulanmış alındı, 15 satırlık parçalar. Tarayıcı yenilemesi sonrası belirsiz taslak kurtarma ayrıca tamamlanmalı.
- Bu ek kod dalda; gerçek browser, OAuth, AI binding, D1 mutabakatı, CI ve canlı dağıtım kanıtı alınmadan tamamlandı denmez.


## 29.11.2026 canlı salt okunur mutabakat ve geçiş kapısı
DESEN mevcut Wrangler erişimi üzerinden gerçek D1 şeması ve aggregate sorgusu doğrulandı: kapsam genelinde 32 gelen irsaliye/65 kalem, 25 giden irsaliye/29 kalem, 26 giden fatura/32 kalem; 126 ilgili kalemin kesin model bağlantısı yok. 42 eski fatura kaydı başlık eşleşmesi yok. DESEN MODEL_IMAGE ve MODEL_SOURCE Google Drive bağları DISCONNECTED/inactive; OUTGOING_DESIGN aktif ancak bağlantı durumu UNKNOWN. D1 yazma, fiziksel dosya taşıma, OAuth değişikliği yok.
Geçiş güvenliği: çözülmemiş belge/kalem varken önceki İmalat belge hesabı sadece geçiş görünümü olarak korunur; yeni kesin canonical kalemler ayrı kısmi mutabakat sayacı, eski ve yeni miktarlar toplanmaz. Belge toplamları doğrulanmış kabul edilmez. Mükerrer canonical belgeler dışarıda. İnceleme kuyruğu sıfırlanmadan canonical hesap geçişi yok; gerçek eşleştirme ve Drive yetkisi tamamlanmadan tam kabul yok. Bu bir yeni arşiv veya yeni veri kaynağı değildir.
