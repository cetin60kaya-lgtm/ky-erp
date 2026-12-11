# KYERP R005 — ortak sağlık MCP sınırı ve güvenli hata kaydı
09.12.2026. Önceki R004 `5e3de5f216681b8c8f36517e423d0c0fda44c5cb`. Canonical #856 korunur.
- R004 20 yerel test + R005 14 yeni çekirdek test PASS (Node 22.16.0, strict TypeScript); hash ile geri okuma yapılır. Ek S31–S33 entegrasyon sözleşme testleri canonical CI'da çalıştırılacak.
- MCP sistem sağlığına yalnız owner ve hem grant hem canlı ERP principal üzerinde erp:platform:read kapsamı varsa 20 başlıklı ortak sağlık projeksiyonu eklenebilir. Diğer firma yöneticisine platform geneli veri açılmaz. Eksik/çelişkili/eski şema, kontrol ve yayın kanıtı reddedilir; ham provider/iş verisi yok.
- Mevcut Güncelleme Geçmişi ile aynı public GitHub kaynağı için sabit salt okunur kaynak adaptörü; auth forwarding, redirect ve keyfi URL yok. Gerçek MCP SDK/transport ve issuer/session bağlama hâlâ yok: aktif MCP bağlantısı denemez. Worker/Pages gerçek yayın ancestry ayrı.
- AI komut önizlemesi audit kaydına ham mesaj ve e-posta yerine sabit policy metadatası, aktör kimliği ve correlationId yazılır. Eski audit kayıtları değiştirilmez; komut izinleri genişlemez.
- File Hub sağlık kontrolünde client header/varsayılan firma yerine doğrulanmış güvenlik kaydının firma bilgisi kullanılır. Eksik bağlam fail-closed.
- Tek gerçek çalışma: mevcut yönetim ekranı ve Worker. Yeni cron, migration, sistem, otomatik onarım, canlı deploy, resmi işlem veya ücret yok. CI/HTTP/UI/saha kabulü ayrı.
