# KYERP PRO R06 — Telefon çalışma alanı / kabul matrisi (11.12.2026)

## Kaynak ve kapsam
Canonical taban: 79e6ed463627dbee39fadc55d4f87e2edb802c9d (R05). Önceki açık R02 PR #738 doğrudan birleştirilmedi. Mevcut tek PWA kimliği, AppV3, rol/firma projeksiyonu, API, D1 ve güvenlik protokolü korunur. Yeni veri tabanı, servis, APK veya paralel ERP yok.

Kaynak incelemesi: moduleRegistry.js, moduleRegistryBase.js, AppV3.jsx, AppShellV3.jsx, ilgili 15 ana modül giriş bileşeni ve seçili alt bileşenler; portal İK Modal, KyRecordDialog, e-Belge, Günlük Operasyon, PDKS, Mail ve ortak pencere ölçüsü yönetimi. Bu, her alt işlemin runtime kabulü değildir.

## R06 değişiklik
- Telefon kabuğunda gerçek flex kalan alanı; masaüstü grid satırlarının çalışma alanını 42px satıra düşürme riskini gideren layout.
- Tek yetki filtreli grup menüsü (tüm modüller / seçili modül), arama ve aktif sekme, canonical ikonlar, sade ana ekran ve aktif dock.
- Portal pencereleri için html.kyerp-pro-mode kapsamı; bilinen işlem panelleri ortalanır, klavye/viewport ve kayıt düğmeleri kontrol edilir; masaüstü pencere boyutu telefon boyutunu ezmez.
- Modül yetkisi, form iş mantığı, resmî gönderim ve güvenlik kararları değişmez.

## Kabul — henüz yapılmamış testler
Her satır için gerçek yetkili test hesabı/izole test firması; üretim verisi değiştirilmez. Gerçek kayıt/gönderim yerine sentetik taslak ve önizleme. Her sekmede ilk/son kontrol, sayfa scroll, gerekirse tablo yatay scroll, klavye, pencere aç/kapat, geri, tekrar giriş, yükleniyor/boş/hata durumları ve izin reddi. 320/360/390/412 CSS px, kısa yatay telefon, tablet ve 1440 desktop; Android Chrome/PWA, iOS Safari/PWA ayrı. R05 güvenlik/cihaz eşleme regresyonu.

| Modül | Odak | Durum |
|---|---|---|
| Ana Sayfa | Firma, tüm yetkili modüller, arama, dock | NOT RUN |
| Muhasebe | Cari, alış/satış, finans, KDV, mali kontrol, kayıt penceresi | NOT RUN |
| e-Belge (30) | Fatura/irsaliye, taslak, cari/ürün, XML/PDF, onay, arşiv, hata ve gönderim önizlemesi | NOT RUN |
| Günlük Operasyon (5) | Hızlı giriş, gün/hafta, personel kartı, hakediş, geçmiş | NOT RUN |
| İK Aylık (7) | Personel, ücret, izin, mesai, bordro, ödeme önizlemesi, portal modal | NOT RUN |
| PDKS (18 görünür) | Terminal, günlük, puantaj, izin, rapor, yetkili/denetim | NOT RUN |
| Desen (4) | Arama, DTF/EMP filtre, görsel, Model 360, QR, yerleşim | NOT RUN |
| İmalat (7) | Model ve iş, üretim girişi, rapor, ayar, modal | NOT RUN |
| Boyahane (6) | Renk, reçete, gramaj, lot, stok, kayıt | NOT RUN |
| Denetim (8) | Evrak, kanıt, CAPA, takvim ve önizleme | NOT RUN |
| Mail ve Dosyalar (14) | Mail, arama, ek, taslak, Drive, File Hub; gerçek gönderim yok | NOT RUN |
| Platform Yönetimi | Firma, kullanıcı, güvenlik, sistem, açık rol sınırları | NOT RUN |
| Bağlantılar (7) | Dosya servisi, mail, atama, indeks, agent, log | NOT RUN |
| Sistem Merkezi | Cihaz sağlık ekranı, durum, onay sınırı | NOT RUN |
| Asistan | Komut önizleme, izin, onay; üretim yazımı yok | NOT RUN |

## Kanıt durumu
14/14 kaynak metni statik kontrolü olumlu (gerçek CSS/React render testi veya CI değildir). Yeni Node contract testleri eklendi; npm lint/test/build ve özel PRO build henüz çalıştırılmadı. Bu sohbet ortamında public web erişimi ve bağlı tarayıcı oturumu kullanılamadı, container GitHub DNS çözümlemesi başarısız. Canlı yetkili ekranlar ve fiziksel telefon kabulü açık. Merge ve deploy yok. Kullanıcı ekran görüntülerini veya işletme verisini repoya koyma.

Kapanış: mevcut tek CI/ücret sınırı içinde frontend lint/test/build ve KYERP_SECURITY_PRO_BUILD=1 build; sonra gerçek cihaz matrisi, ilgili yayın kanıtı. Sadece statik test ile tamamlandı/canlı denmez.
