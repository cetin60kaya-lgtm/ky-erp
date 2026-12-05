# KY DESEN — personel kataloğu kapanış adımı

- Canonical model ve mevcut personel/cihaz imzası, tenant, yayın/revizyon ve SHA-256 kontrolleri korunur. Yeni tablo, Drive kopyası, QR veya oturum yok.
- Katalog yalnız yetkili yayınlı ilişkilerin ilk bağlanma (`file_hub_relations.created_at`) tarihini kullanır; Drive değişim tarihi ayrı gösterilir. Liste/kart aynı sonuç kümesi. Yerleşim ve giden desen sayaçları yalnız yayımlanmış mevcut ilişkileri belirtir; sıfır, fiziksel dosya yok veya üretim tamam demek değildir.
- Ayrı KY DESEN manifest kimliği ve SVG simgesi mevcut `/mobile/desen` rotasını açar. Cihaz/browser kurulum kabulü açık; özel dosya offline cache eklenmez.
- Açık: hazır PSD önizlemelerinin exact model/varlık/revizyon doğrulaması, küçük/büyük/özel boy veri sözleşmesi, yetkili ortak kalıp ilişkisi, Android/iOS cihaz ve gerçek QR, canlı envanter. Gerçek telefon, CI veya yayın bu commit ile kabul edilmez.
- Test kapısı: eski Drive tarihi/yeni ilişki tarihi, aynı revizyonda mükerrer lokasyon, yayın dışı dosya, yanlış tenant, aynı sıralamada liste/kart, doğru manifest kimliği, QR ve iptal edilmiş cihaz. Tam CI/telefon kabulü bekliyor.
