# DESEN — sıralı kabul planı (06.12.2026)

Her satır gerçek kanıt ile PASS veya FAIL; test için canlı D1 iş kaydı yazılmaz. Yazma senaryoları izole test verisiyle, gerçek işletme kayıtları salt okunur doğrulanır.

| Sıra | Kontrol | Beklenen |
|---|---|---|
| 01 | Frontend lint/test/build | Başarılı |
| 02 | Worker typecheck/test/build ve izole D1 | Başarılı |
| 03 | Pages ve Worker yayın SHA | PR merge atası, iki başarılı yayın |
| 04 | Canlı health, auth, CORS ve frontend asset | Normal yanıt, yetkisiz istek engelli |
| 05 | Gelen Desenler | Dört kök ayrı sağlık, kısmi/hatalı sonuç sıfır gösterilmez |
| 06 | Desen Havuzu | Mevcut model kimliği, ana görsel, dört rol, arşiv ve aktif iş ayrı |
| 07 | Model 360 | Mevcut QR ve kaynak, görsel, yerleşim, giden PSD ilişkileri |
| 08 | Yerleşim çalışma merkezi | Model seçimi ve görsel ön orta/göğüs, arka, paça, ense, kol seçimleri |
| 09 | Teknik modal | Bölge görseli model kapağını değiştirmez; aynı modelde ikinci bölge kaydı yok |
| 10 | Bağlı PDF | Aynı dosya yeniden yüklenmeden seçilir; gerçek PDF API önerileri doğrulanır |
| 11 | Yeni PDF | İzole testte mevcut Drive/File Hub yoluyla bir kez kaydedilir, tekrar aynı dosya |
| 12 | Dosyasız teknik onay | Eksik ölçü reddedilir; eksiksiz manuel onay ayrı |
| 13 | Kontrol ve CSV | Aynı filtre, gerçek sayı; arşiv aktif AI/kanal kuyruğu değildir |
| 14 | Yetki ve mobil | Firma izolasyonu; telefon/masaüstü aynı işlem, QR yetki vermez |
| 15 | Senkronizasyon | Mevcut delta/checkpoint; değişiklikler tekrar kayıt oluşturmaz; çakışmalar inceleme |

Pilot modeller: LOKAR, YEVITY, MORKA, MEOPAR, EVCO; arşiv salt okunur, belirsiz dosya otomatik bağlanmaz. Yetkili canlı ekran ve gerçek yeni üretim işi ayrı kabul.
