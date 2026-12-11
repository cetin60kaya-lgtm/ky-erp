# KYERP R004 — mevcut sistem kaynaklarının tek sağlık sözleşmesine bağlanması
09.12.2026. Canonical başlangıç 0c3408bbc6113f0fc3b46598486d5decf00ea8cc (#856), R003 parent 7e5fcf3d969601272399d903382ab76d2fad1f4a. Ayrı geliştirme dalı; production değişikliği yok.
- 20 sağlık başlığı ve 13 D1 şema grubu. API, D1 SELECT 1, R2 list(limit 1), oturum firmasının File Hub bağlantı metadatası ve mevcut Sentinel heartbeat envanteri tek owner-only endpoint'e bağlandı.
- D1 şema hazır olma sonucu iş akışı PASS değildir. File Hub senkron kayıtları fiziksel provider okuma kanıtı değildir. Sentinel heartbeat cihaz iş/EXE kabulü değildir. Eksik veya çelişkili kanıt yeşil olmaz.
- Bounded timeout, tek çağrı/probe, D1 başarısızsa bağımlı okumaları atla, R2 bağımsız; ham veri ve hata metni dönmez. Sağlık bulguları deterministik geçici görünüm; yeni kuyruk, cron, veritabanı, otomatik onarım veya deploy yok.
- Mevcut yönetim ekranında şema ve kanıt kodu, güncel bulgu görünümü. Eski File Hub indeks durumunun R2 adıyla yanlış gösterimi düzeltildi.
- Yerel 20 R004 testi ve strict TypeScript çekirdek kontrolü başarılı; R003 çekirdeği korunur. HTTP/UI/gerçek Cloudflare çalıştırması ayrı CI ve saha kabulü.
- MCP gerçek SDK/OAuth grant ve transport henüz kapalı; global sistem metadatası hiçbir tenant aracıyla ham aktarılmaz. Hata otomasyonunda yetki/üretim onayı korunur.
- Geri dönüş: feature branch değişikliklerinin kontrollü revert'i; migration yok.
