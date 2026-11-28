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
