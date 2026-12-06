# KY DESEN — personel kataloğu kapanış adımı

- Canonical model ve mevcut personel/cihaz imzası, tenant, yayın/revizyon ve SHA-256 kontrolleri korunur. Yeni tablo, Drive kopyası, QR veya oturum yok.
- Katalog yalnız yetkili yayınlı ilişkilerin ilk bağlanma (`file_hub_relations.created_at`) tarihini kullanır; Drive değişim tarihi ayrı gösterilir. Liste/kart aynı sonuç kümesi. Yerleşim ve giden desen sayaçları yalnız yayımlanmış mevcut ilişkileri belirtir; sıfır, fiziksel dosya yok veya üretim tamam demek değildir.
- Ayrı KY DESEN manifest kimliği ve SVG simgesi mevcut `/mobile/desen` rotasını açar. Cihaz/browser kurulum kabulü açık; özel dosya offline cache eklenmez.
- Açık: hazır PSD önizlemelerinin exact model/varlık/revizyon doğrulaması, küçük/büyük/özel boy veri sözleşmesi, yetkili ortak kalıp ilişkisi, Android/iOS cihaz ve gerçek QR, canlı envanter. Gerçek telefon, CI veya yayın bu commit ile kabul edilmez.
- Test kapısı: eski Drive tarihi/yeni ilişki tarihi, aynı revizyonda mükerrer lokasyon, yayın dışı dosya, yanlış tenant, aynı sıralamada liste/kart, doğru manifest kimliği, QR ve iptal edilmiş cihaz. Tam CI/telefon kabulü bekliyor.

## 06.12.2026 — Personel arayüzü taslak R01
- Dört menü: Ana ekran, Modeller, QR okut, Hesabım. Giriş mevcut personel oturumu; mobil/işyeri cihaz türü ve mevcut rol/onay şartları korunur. Firma yetkilisi mevcut hesap ve cihaz onay motorunu kullanır. Yeni oturum muafiyeti yok.
- QR manuel bağlantı doğrulaması yalnız canonical HTTPS kyerp.net/mobile/desen/modelId; telefonun kendi kamerası kullanılır, uygulama içi tarayıcı kamera taraması henüz yok. Kurulum tarayıcı teklifi varsa kullanır, yoksa gerçek tarayıcı menüsü talimatını gösterir. Yeni offline özel cache yok.
- Canlı kamuya açık API sağlık OK, personel firma listesinde Hakan Emprime, oturumsuz account 401. Dış tarayıcıda /mobile/desen ve /mobile/personel yükleme hatası gözlendi; gerçek neden, yetkili çalışan, telefon onay ekranı ve kurulum henüz doğrulanmadı. Kod taslak PR, yayın yok.
