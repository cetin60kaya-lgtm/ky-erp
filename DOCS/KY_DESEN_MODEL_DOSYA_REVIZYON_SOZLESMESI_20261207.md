# KY DESEN — Model 360 ortak dosya, revizyon ve onay sözleşmesi
07.12.2026. Mevcut model kartı bozulmadan kullanıcı bütün teknik dosyaları ekler, günceller, onaylar, karşılaştırır, yanlış ilişkiyi kaldırır. Personel uygulamasının ayrı geliştirme dalına müdahale edilmez.

## Tek otorite
Model kimliği, firma, QR, üretim ve mali ilişkiler korunur. File Hub asset/location/relation kullanılır. Drive orijinal, R2 doğrulanmış önizleme. Yeni paralel arşiv yok. Fatura ve irsaliye gibi mali belgeler teknik revizyon işlemlerinin kapsamı dışındadır.

## Kullanıcı işlemleri
- Görsel güncelle: eski görsel silinmez. Kullanıcı seçtiğinde doğrulanmış yeni görsel ana kapak olur, aynı model/QR ile bütün ERP ekranlarına yansır.
- Yerleşim ekle: seçilen modele doğrudan PDF yükleme, mevcut PLACEMENT Drive binding. Görsel yerleşim de aynı binding ile desteklenmeli. Orijinal PDF vektörel kalır.
- Revize ekle: önceki ilişki, grup, rol ve model korunur; yeni dosya yeni sürüm. Aynı ad/farklı içerik çakışmasız saklanır; aynı SHA tekrarında mükerrer kaynak üretilmez.
- İlave ekle: bağımsız baskı bölgesi/BOY veya kaynak grubudur; mevcut onayı değiştirmez.
- Onayla: doğrulanmış kaynak ve önizleme ile aynı grupta tek aktif onay. Son eklenen adaydır; Ekle ve Onayla açık kullanıcı işlemi olabilir. Önceki onay HISTORY olarak kalır; geri dönülebilir.
- Karşılaştır: iki sürüm önizlemesi, tarih, bölge, BOY, revizyon ve not. PSD indirme değil doğrulanmış PNG/JPEG.
- Bağlantıyı kaldır: yalnız seçili model/grup/rol ilişkisi DETACHED. Orijinal Drive dosyası ve ortak kalıbın diğer model ilişkileri kalır. Onaylı ilişki kaldırılırken önce diğer geçerli sürümü seç veya açıkça onayı geri çek; teknik üretim onayı ayrıca değerlendirilir. İlk saf çekirdek önce geçerli başka sürüm seçilmesini zorunlu tutar.
- Geri al: kaldırılan ilişki aday olarak döner; tekrar otomatik onay olmaz. Kalıcı ret/tombstone kontrolü ile otomatik tarama yanlış ilişkiyi geri açamaz. Kaynak doğru başka modele bağlanabilir.

## Kapsam
Tenant + canonical model id + rol + kalıcı group id. Ana görsel tek kapak grubu; yerleşim/kalıp için bağımsız baskı bölgesi ve BOY grupları. Aynı parça/BOY birden fazla bağımsız grup olabilir; dosya adından grup uydurulmaz. Ortak asset farklı modellerde farklı onay durumunda olabilir. Eski kayıtlar topluca onaylanmaz; mevcut kesin kapak/teknik onay korunur. Mevcut ilişki metadata ve olay günlüğü kullanılabilir; D1 atomik compare-and-swap, aktör, sürüm, önce-sonra kanıtı zorunlu. Paralel manuel güncelleme ve sync aynı kurallara uyar.

## Otomatik eşleştirme
Kesin model id, normalize ad/kod, PDF iç metni ve bölgesel görsel özellikleri. DESEN yerel PDF/görsel motoru ölçek/rotasyon toleranslı; ortak logo tek başına yeterli değil. Güçlü benzersiz aday, firma/kök/SHA/provider revision ve ret kayıtları doğrulanır. Çelişkili veya çoklu aday incelemeye alınır. Yeni model yalnız gerçek RGB kapak akışıyla açılır. İlk 733 model/346 PDF bir defalık değerlendirme, sonrasında Drive delta; liste isteğinde ağır analiz yok. Otomatik bağlama onaylı üretim sürümünü değiştirmez. Personel yalnız ayrıca yayınlanmış, onaylı, güncel kaynak revizyonu ve hazır önizleme görür.

## Uygulama ve kabul
ModelFilesPanel kategoriye özel ekleme, kart menüsü, onay, geçmiş, karşılaştırma, kaldırma ve geri alma. model-file-transfer.ts Drive ve ilişki readback, tenant/DESEN düzenleme yetkisi, dosya imzası, kaynak revizyonu, ortak dosya kapsamı, idempotency. file-hub-design-sync.ts ve file-hub-cloud-oauth.ts tombstone/onay korunması. desen-workflow.ts/desen-cover-policy.ts ana görsel ve onaylı dosya tek kaynak, eski cache/workflow kayıtları yanlış ilişkiyi tekrar göstermez. 24 MB üstü mevcut Drive akışı. Teknik üretim onayı otomatik verilmez. Personel sözleşmesi ayrı sohbetle uyumlu; mobil kod değişmez.
Kabul: ekle/revize/onay/geçmiş/karşılaştır/geri al/kaldır, aynı ad farklı SHA, tekrarlı istek, eşzamanlı onay, başka firma, ortak PSD, bağımsız grup/BOY, sync sonrası tombstone, kaynak değişimi, önizleme hatası, eski model ve QR korunması, yetkili personel görünümü. Gerçek Drive/D1 readback ve ekran testi gerekir.

## Uygulama durumu
PR #791, merge `baba363dac1570f815bc8ce58ebaaccabe021232`. Arayüz lint/test/build ve Worker typecheck/test/build, CI 47751625011 başarılı. Worker canlı yayın 47751864461 başarılı, production sağlık kontrolü ve salt-okunur D1 schema kontrolü geçti; migration ve mevcut iş kayıtlarına mutasyon yok. Kategori kartı, sürükle-bırak/ekle, aynı kartta revizyon/onay/geçmiş/karşılaştır/ilişki kaldır/geri al, yetkili atomik işlem ve kaynak doğrulamalı PNG okuma kodlandı. #793 hazır PNG yolu korunur. Cloudflare Pages sürümü ve gerçek yetkili ekranda görsel/Drive/D1 işlem kabulü doğrulanamadı (tarayıcı bağlamı yok, X çevrimdışı). Otomatik görsel benzerliği motoru, eski yalnız R2 kaynaklar ve doğrudan görsel yerleşim yükleme ayrı açık kapsam; tamamlandı sayılmaz.

