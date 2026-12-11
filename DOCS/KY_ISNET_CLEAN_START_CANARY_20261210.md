# İşNet LIVE — yeni akış tek belge kabulü

10.12.2026 kullanıcı kararı: eski arşiv onarımı beklesin; gerekirse bir aylık XML/PDF manuel yüklenir. Mevcut belge/dosya silinmez. Gerçek DESEN WSDL ve iki özgün XML/PDF salt okunur testleri PASS; dakika bazlı creation time filtre kabul edilmedi. Mevcut tarih/ETTN penceresi korunur. Canlı otomatik sorgu açık, aktarım kapalı; eski başarısız aktarım nedeniyle güvenlik duraklaması mevcut.

Tek belge kabulü mevcut read manifest ve fenced intake üzerinden çalışır. Kullanıcı tek gelen fatura veya irsaliye seçer; bu ayın taze doğrulanmış sorgusundan en çok bir aday alınır. PDF beklerse veya hata olursa güvenlik durur. Diğer adaylar yeni sorguya bırakılır. Otomasyon ayarına, resmi gönderime ve muhasebeleştirmeye dokunulmaz. Üretim aktarımı ve ayar aktivasyonu yetkili uygulama ekranında ayrı doğrulanır. Yeni migration, kuyruk, servis veya bütçe yok.
