# Muhasebe / Fiyatlandırma — R01 çekirdek ve açık kabul kapıları

Durum: geliştirme dalı, üretim yayını yok. Başlangıç SHA f3087b870c4604ab33ea3fcbe020bbb99d3be3d2.
Bu paket yeni route, cron, OAuth kapsamı veya D1 migration açmaz. Gerçek müşteri verisi içermeyen saf hesaplama çekirdeğidir.

## Uygulanan
- Ticari kapsam: firma, müşteri, canonical model, varyant, teknik, teknik şart kimliği, sezon/yıl, birim, döviz, KDV ve adet aralığı.
- Hedef, taslak, gönderilmiş teklif, müşteri onayı, telefon beyanı, atama ve fatura ayrı fiyat olayları.
- 1/10000 para biriminde tam sayı metni; BigInt ile fark/maliyet/marj hesabı. Belirsiz sayı biçimi reddedilir.
- Kapsam dışı kıyas reddi, ayrı olay türü ve tur, eşzamanlı çelişki kontrolü.
- Kaynak satırı, hesap, firma, model, iş ve tur bazlı idempotency anahtarı; kalıcı UNIQUE kontrolü henüz yok.
- Yedi sentetik Node testi ve izole strict TypeScript kontrolü geçti. Git blob doğrulaması: çekirdek 1b7ba8b75e1887cd9463ff8b188ce06c4b21648f; test 63b3d35b48902c80c96a3567f49214645cdf36b8. Tam repo CI, Worker/Pages build ve canlı test çalıştırılmadı.

## Aynı PR tamamlanmadan açılmayacak işler
1. Mevcut şema ve route sözleşmesini incele; additive, firma kapsamlı fiyat işi/olay/kanıt/onay kayıtları. Bilinmeyen miktar/fiyat/şart staging incelemesinde kalır; sıfır veya NONE diye uydurulmaz. Kimlik çakışması ve aynı anahtarda farklı içerik inceleme gerektirir.
2. Mevcut Microsoft Graph adapterine ayrı fiyat-salt-okunur hesap profili; Mail.Read + gerekli kimlik/offline kapsamı. Yenileme dahil kapsam sınırı; e-Belge intake, provider draft, send, isRead PATCH, move/delete gibi sağlayıcı yazmaları bu profilde sunucuda engellenir. Mevcut hesapların davranışını bozma. İlk pencere son üç iş günü + açık işler; Inbox/Sent delta, nextLink, retry-after, güvenli imleç.
3. Mail HTML/Excel tabloları ve yeni metin/alıntı ayrıştırma, satır bazlı tur ve işlem, koşullu teklif/gerçek atama ayrımı, müşteri hedefi/teklif ayrımı. Forward ve tekrar senkronizasyonu ikinci fiyat olayı üretmez. Şüpheli satırı ayır; diğer satırlar devam edebilir. Aynı model farklı PLM/renk/teknik ayrı adaydır.
4. Mevcut MuhasebePage ve moduleRegistry yapısında Fiyatlandırma grubu: Merkez, Fiyat Verilecek, Turlamalar & Revizeler, Teklifler & Onaylar, Atamalar, Model Fiyat Geçmişi, Analiz & Fiyat Farkları, Fiyat Kuralları. Ortalanmış modal, toplu fiyat girişi, mobil parite, erişilebilirlik. İşlevi olmayan buton yayımlanmaz.
5. Model360Modal/model360Rules üzerinde aynı canonical kimliğe yetki kontrollü fiyat geçmişi; File Hub üzerinden özel ek/görsel. Model 360 ve mevcut fatura mail/e-Belge/İşNet akışı korunur.
6. Ayrı tarihsel arama: aynı iş dışındaki geçmiş fiyatlar yalnız referans olarak, koşul ve dönem farkları gösterilerek. Gerçek maliyet verisi yoksa otomatik fiyat kesinleştirilmez. Fatura mutabakatı gerçek kalem/adet/KDV/para birimiyle yapılır; resmi finansal kayıt üretmez.
7. Pilot kullanıcı/hesap bağlantısı ve D1 migration ayrı açık onay, yedek/readiness ve şema doğrulaması ile. Gerçek posta gönderimi ayrı kapalı faz; onay taslak sürümü ve gerçek alıcı/içerik/ek/fiyatla bağlanır. Belirsiz sağlayıcı sonucunda tekrar gönderme yok. Dot ve AI olmadan tüm temel iş akışı çalışmalı.

## Yayın kapısı
Bu dal taslak PR olarak tutulur. Tam frontend lint/test/build, Worker typecheck/test/build, iki firma izolasyonu, mail salt-okunur, dosya yetkisi, no-Dot/no-AI, Model 360 ve mevcut muhasebe/e-Belge regresyonları; sonra ayrı canlı kabul. Gerçek mail içeriği, müşteri fiyatları, token veya özel dosya bağlantıları GitHub'a yazılmaz.
