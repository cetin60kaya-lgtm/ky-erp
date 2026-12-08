# İK Aylık R06 — hedefli senkron ve modal kabulü

08.12.2026. R05 production HEAD 9986b89ceae8ab49718cbd5119737bb4b6cea664 temel alındı. Son sekiz Aralık İK dalının tamamında ahead=0; eski dallar kör birleştirilmedi. Diğer modüllerin açık PR'larına dokunulmadı.

- Değişen senkron parmak izi artık eski/eşit en büyük zaman damgası nedeniyle yutulmaz. Firma değişiminde bağımsız baseline, iptal edilmiş veya kapsamı değişmiş yanıtlar reddedilir. Açık form ve işlem sırasında otomatik yenileme bekler; başarısız yenilemede sürüm ilerletilmez.
- Ortak modalın odak döngüsü, devre dışı/gizli kontrolleri dışlar. Sentetik Chromium kabulü yatay ve dikey ekran sınırlarını ve Tab/Shift+Tab dolaşımını da kontrol eder.
- Maaş, bordro, SGK rengi/ön izleme, tasarım yerleşimi, D1 şeması ve gerçek kayıtlar değişmez.

CI, PR birleştirme ve Pages/Worker yayın kanıtı ayrı kapılardır. Gerçek Drive arşivi, bütün kayıt işlemleri ve yetkili canlı kullanıcı kabulü açık kalır. Ana kontrol dosyasının kapsamlı ayrıştırması bu hedefli revizyon değildir.
