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

## 13.12.2026 — Android R05 Yönetim Özeti kesilmesi / #884 devam

Kullanıcı gerçek telefonunda R05 Yönetim Özeti kesilmesini bildirdi. R06 dalı aynı: fix/pro-r06-mobile-scroll-20261211. Canonical R05 kaynak: 79e6ed463627dbee39fadc55d4f87e2edb802c9d; PRO özel giriş yolu /guvenlik/pro/, manifest /guvenlik/manifest.webmanifest. R06 başlangıç HEAD d71de156a319833c2097f0ad143b255b785f977d; R06 kaynakta, canlı yayın doğrulanmadı. Security host ve GitHub clone DNS bu ortamda başarısız, fiziksel Android ve kurulu PWA erişimi yok.

Chromium 144.0.7559.96, sentetik DOM, ilgili gerçek CSS seçici/deklarasyon alıntıları, 780 CSS px yükseklik; üretim React/API/oturum çalıştırılmadı. R05 geç yüklenen phone grid-template-rows:56px 42px minmax(0,1fr) !important kuralı PRO'nun iki satırını ezer. Gizli tab/crumb/status ile çalışma alanı ikinci satıra düşer. Minimum padding nedeniyle ölçülen scroll kutusu 94 px, içerik scrollHeight 1540 px; dock dışında kullanılmayan boşluk oluşur. Sadece bu tek grid deklarasyonu kaldırıldığında 558 px; mevcut R06 flex kabuğu + yeni muhasebe aksiyon CSS ile 563 px, scrollHeight 1482 px. 360/390/412 px üçünde aynı ölçüm. Dock başlangıcı 723, son kart altı 703, scrollTop 919. Sentetik dokunma ile e-Belge, Hızlı İşlem ve ilk menü seçeneği, geri dönüş, modül geçişi, yeniden seçim başarılı. Bunlar gerçek React handler/API doğrulaması değildir. Safe area gerçek cihazda ve fiziksel standalone PWA'da ölçülmedi; yüklenme overlay canlıda incelenemedi.

Yeni CSS commit 0e60b92af35c34ec826dfceacdc3ccfc862cf981: telefon muhasebe başlığı tek kolon, durum satırı, okunabilir e-Belge/Güncelle düğmeleri, 44px dokunma hedefleri, Hızlı İşlem menüsü normal akışta; masaüstü, İşNet, tarih/aktarım, mali kayıt ve iş kuralları değişmedi. Sentetik testte kullanılan yeni CSS ile GitHub CSS son bloğu 1835 karakter / FNV-1a 9c2d3d25 olarak eşleşti. Regresyon sözleşmesi commit 0dea90ef10684ab2bb6f5079be2dcec9c5a83f38, CI/npm tam koşum henüz yok. Ekranlar ve ölçüm JSON'u sohbet tesliminde sentetik kanıt olarak bulunur. Gerçek Android Chrome ve standalone PWA, canlı R06, tüm kaynak build/CI ve önce/sonra gerçek telefon kanıtı halen NOT RUN. Merge/deploy yapılmadı.
