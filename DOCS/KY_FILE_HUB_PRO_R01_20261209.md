# KYERP File Hub PRO R01 — tek dosya merkezi

## Kapsam ve mevcut kaynak
Mevcut canonical production dalındaki Depolama (STORAGE_ADMIN), File Hub, Drive OAuth, D1 ve R2 korunur. İkinci menü, dosya veritabanı, OAuth oturumu, senkron kuyruğu veya Windows agent oluşturulmaz. Modüller FileAsset/Location/Relation üzerinden ortak dosyaları kullanır.

## R01 değişiklikleri
- Mevcut Bağlantılar menüsünde Dosya Merkezi, Servisler ve Hesaplar, Bölüm Atamaları, Klasör Planı, Dosya İndeksi, Senkronizasyon, Yedek ve Geçmiş ve E-posta Hesapları.
- Google Drive, OneDrive, SharePoint ve Dropbox hesabı/servis kayıtları ve OAuth hazırlığı ayrı; yerel/NAS mevcut servis sihirbazında. Kayıtlı hesap canlı erişim garantisi değildir.
- Gerçek bağlı Google Drive servisi altında seçili ebeveyne tek alt klasör oluşturma; tenant-owner ve sağlayıcı canAddChildren kontrolü, kök doğrulaması, ön ve son sağlayıcı listeleme. Mevcut tekil klasör yeniden kullanılır. Eşzamanlı dış Drive işlemi sonucu belirsiz/çakışırsa otomatik silme veya tekrar yok. Oluşturma ve atama ayrı kullanıcı işlemi.
- Yeni Google Drive klasör seçimi kaydedilmeden kimliği, gerçek kök, yol ve tekil klasör zinciri sunucuda doğrulanır. Kimlik audit olayına yazılır; mevcut path tabanlı binding şeması korunur, otomatik rename takibi henüz yok.
- Denetim, Boyahane, İmalat, İK, Muhasebe, Desen arşiv planı genişletildi. Var olan kök atamaları/izinleri değiştirilmez. Model/renk/personel alt klasörleri öneri, otomatik toplu oluşturma değil.
- R2 küçük thumbnail yeni yazımlarında kaynak revizyonu önce/sonra doğrulanır, revizyon anahtarlı nesne ve koşullu D1 yayın güncellemesi kullanılır. Mevcut doğrulanmış tam-canvas önizleme korunur. Mevcut eski cache, resmî PDF/XML ve kaynak üretim dosyaları silinmez. R2 eski/orphan cache temizliği ayrı kontrollü iş.
- Servis ve klasör seçiciler merkez modal. Eski rota kimlikleri korunur.

## Kalan uygulama ve kabul (tek master kapsam, tamamlanmış sayılmaz)
1. Canlı salt-okunur D1 binding/indeks, R2 object/head, gerçek Drive ID/hash ve yetkili tarayıcı mutabakatı; eksik/orphan/çakışan dosyalar ayrı rapor.
2. Klasörün kalıcı providerFolderId kimliği, taşınma/yeniden adlandırma tespiti, onaylı tekil yeniden bağlama, eski atama geçmişi ve yarış güvenli CAS. Mevcut path-only şema nedeniyle migration gerekiyorsa doğrulanmış özel D1 yedeği ve ayrı güvenlik kapısı. Kök dışı taşıma fail-closed. Diğer sağlayıcıların fiziksel klasör oluşturma davranışı ayrı gerçek adaptör testi.
3. Önizleme boyutları: liste 256px / hedef 15–40KB, kart 512px / 40–100KB, detay 1024px / 100–250KB; ölçümle ayarlanır. Şeffaf teknik PNG, orijinal spot/PSD korunur. Aktif model kapsama, revision-aware güvenli backfill, R2 hızlı okuma, performans P50/P95, cache hit oranı. Yetki iptali ve yeni revizyon testi; tam kaynak kanıtı thumbnail ile karıştırılmaz.
4. e-Belge: mevcut bağımsız intake/archive motorunu koru; XML/ETTN/VKN/tutar/hash + D1 belge/kalem; PDF eksik ayrı; Drive arşivi ve gerçek byte doğrulaması; kuyruk durumu ve readback; mali işlem ve resmî gönderim kapıları değişmez. Arşiv doğrulanmadan yeni mali onay açılmaz. İşNet sabit IP ve mevcut office leader korunur.
5. İndeks: EXPLAIN QUERY PLAN ve gerçek satır okuma ölçüleri; 0064 durumunu doğrula, sonra gerekliyse additive indeksler. Önizleme/indeks coverage ayrı say; hazır pointer gerçek R2 nesnesi değildir. Büyük listeler sayfalı, artımlı senkron, bağımsız modül durumları.
6. Denetim sekmeleri ve periyotlar; mevcut 14 purpose kodu korunur; fiziksel dosya tek ve revizyonlu. Boyahane renk/reçete/LOT, İmalat model/üretim/sevkiyat, İK şifreli özlük ve izin/puantaj/bordro; ilgili rol/tenant/özel evrak izolasyonu. Denetçi kanıtları yetkili referans; kopyalama/erişim genişletme yok.
7. Yedek, gerçek restore testi, dosya indirme Range/stream, OAuth yenileme tekilleştirme, 429/backoff, servis sağlık ölçümü. Orijinal arşivde otomatik taşıma/silme yok.

## Kabul kapısı
Frontend lint + test + build, Worker typecheck + test + dry-run. Yeni sözleşme testleri davranış testinin yerine geçmez. Gerçek firma oturumu, yetki reddi, kök dışı seçim, aynı adlı klasör, dış rename, eşzamanlı iki istek, API timeout sonrası tekrar, Google/OneDrive bağlantı ve klasör atamaları, D1/R2 revizyon ve thumbnail/PDF/XML kontrolleri ayrı kabul. Canlı yedek ve migration onayı olmadan şema değişmez. Git integration ve tek canonical doğrulama yolu korunur; ikinci Actions veya deploy hattı oluşturulmaz.

## 09.12 — R01 ikinci kaynak paketi
İlk CI: Worker 1532/1534, frontend 313/315; dört test eski başlık sözleşmesiyle uyumsuz. Ana Bağlantılar ve Dosya Servisleri adları geri korundu; alt menüler, yeni klasör planı ve servis ayrımı korunur. Yeni/taşınan Google hedefinde sağlayıcı kimliği doğrulanmadan atama yazılmaz. Mevcut audit tablosunda exact tenant/binding/connection/path/version ile bağlı kimlik kanıtı tutulur. Eski atamalar yeniden seçilene dek kanıtsız gösterilir. Kayıtlı Klasörü Doğrula on-demand salt okunur kontrolü yeni yolu gösterir, atamayı otomatik değiştirmez. Sürüm karşılaştırması ve koşullu D1 batch eski yazıcının yeni kaydı ezmesini engellemek için eklendi; gerçek D1 davranış kabulü ayrı. Yeni schema migration uygulanmaz. Kalıcı identity-first runtime yönlendirmesi ve otomatik delta tespiti hâlâ açık.

## R01 üçüncü kaynak paketi — kodsuz günlük çalışma
Dosya Merkezi hızlı işlemler, Klasör Planı gerçek bağlı bulut servisi tarayıcısı (atama yapmadan), Google Drive alt klasör oluşturma, geçerli klasörde arama/yenileme, bölüm/atama durumu/arama filtreleri, kayıtlı atama araması ve sunucu taraflı servis/ERP ilişki indeks filtreleri eklendi. Eski rota kimlikleri korunur; menü geçişleri canonical navigateTab kullanır. Klasör planı önerisi ile gerçek sağlayıcı klasörü ayrı gösterilir. Servis filtresi kanonik indeksin tercih edilen konumuna uygulanır; tüm alternatif kopyaların envanteri değildir. OneDrive/SharePoint/Dropbox klasör oluşturma ve otomatik identity-first yönlendirme ayrı kabul kapsamıdır. Canlı fiziksel klasör veya atama bu kod değişikliğiyle değiştirilmedi.


## R01 dördüncü kaynak paketi — Microsoft klasör adaptörü
Önceki 48242707795 CI iki işte PASS. OneDrive/SharePoint için mevcut Graph adaptörüne, drive ID ve kök ancestor doğrulaması, tekil isim ön/son kontrolü, conflictBehavior=fail, remoteItem reddi, eksik liste/çapraz drive reddi, aynı klasörün yeniden kullanımı eklendi. Aynı sağlayıcılarda yeni atama ve kayıtlı klasör doğrulaması gerçek ID ile yapılır. Testler sentetik Graph yanıtlarıdır, canlı hesap izni/üretim kabulü değildir. Dropbox oluşturma ve kalıcı kullanıcı tanımlı şablonlar hâlâ açık; bu paket şema değiştirmez.

## R01 beşinci paket — kullanıcı şablonları
Önceki 48243367477 CI frontend ve Worker PASS. Firma sahibi Klasör Planı içinde 50 adede kadar şablon kaydeder, düzenler, arşivler ve geri alır. MUSTERI/MODEL/YIL/AY/RENK/BELGE_TURU değişkenleriyle sunucu önizlemesi; girilen örnek değerler saklanmaz. Mevcut tenant kapsamlı json_store + atomic-json-store CAS ve File Hub olay kaydı kullanılır, migration yok. Gerçek klasör tarayıcısına önerilen yol aktarılır; her klasörün açılması/oluşturulması ayrı kullanıcı eylemidir, otomatik toplu oluşturma/atama/üretim yönlendirmesi yok. Canlı firma kabulü ve Dropbox adaptörü açık.