# KYERP açık geliştirme temizliği — 29.11.2026

Üretim referansı: a53f620a3e9fb956391564a3f71a392d7c0d6f37 (kod, D1 veya yayın geçmişi silinmedi).
GitHub sayfalı envanter: 832 ref, başlangıçta 51 açık PR.
Kullanıcı kararı: eski, geçersiz ve fazla eksik geliştirmeleri kapat; yeni paralel ürün dalı bırakma.

## Tek ortak kabul
- #711 mobil pencere: aynı değişiklikler #717 üzerinden bu kabul dalına birleştirildi.
- #710 muhasebe/İşNet: aynı değişiklikler #718 üzerinden bu kabul dalına birleştirildi.
- #659: atomik json_store ve LOT hareket/ters kayıt motoru seçilerek güncel koda taşındı. Eski bütün modülleri geri getirmiyoruz. Eski ve v2 hareket rotaları tek motorda. Dört stok ekranı aynı tarayıcı sekmesinde kullanıcı/firma bazlı sabit işlem kimliğiyle çalışır.
- #657: eski paket kapatıldı; güncel GET nesil ve oturum koruması mevcut, muhasebe okuma kabulü ayrıca doğrulanmalı.
- #692: renk formülasyonu taslağı kapatıldı; yeni motor canlıya alınmış sayılmaz.
- #713: PDKS taslak paket kapatıldı; PC PDKS ayrı ürününe dokunulmadı.
- #671: eski İşNet operatör arayüzü kapatıldı; yeni ortak e-Belge düzeni korunur.

## Kapatılan eski PR referansları
#655 #633 #632 #631 #618 #617 #616 #612 #591 #522 #521 #515 #511 #434 #429 #421 #420 #419 #418 #417 #404 #400 #342 #339 #281 #277 #255 #218 #217 #200 #193 #189 #187 #184 #183 #181 #179 #173 #155 #153 #137 #135 #132 #109.
Kapanış, bütün kodlarının ana dala alındığı veya işlevlerin doğrulandığı anlamına gelmez.
Daha eski deneysel ve tamamlanmamış paketler toplu merge edilmedi. PR ve commit geçmişi korunmuştur.
Fiziksel ref silme API'si mevcut bağlantıda yok; 832 dalı tek tek silinmiş/denetlenmiş kabul etmeyin. Aktif yayın dalı, ana dal, geri dönüş ve diğer ürün kaynaklarına dokunulmadı.

## Kabul kapısı
Frontend lint/test/build, Worker typecheck/test/build ve izole SQLite atomik kayıt testleri. Yeni canlı LOT hareketi, D1 migration, resmi belge gönderimi, Drive dosya taşıma/silme yok.
Gerçek oturumlu ekran kabulü, İşNet arşiv hatası ve belge/model mutabakatı açık. Tek ortak kabul PR'ı başarılı testten sonra production dalına birleştirilebilir.
