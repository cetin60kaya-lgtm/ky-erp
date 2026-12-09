# KYERP Muhasebe / Fiyatlandırma — R01–R10 FINAL tek teslim planı

09.12.2026. PR #848; aynı feature branch, canonical üretim dalı codex/model-uretim-kontrol-merkezi-final. Bunlar modül geliştirme kapılarıdır, ortak PRO yayın revizyonu değildir. Her revizyonun gerçek kod/commit, test kapsamı, başarısızlık, kalan iş ve kabul kanıtı tutulur. Bir aşamanın çekirdeği ile canlı entegrasyonu ayrı; sırf doküman veya test yazıldı diye bitmiş sayılmaz. R10 nihai kabul; hata çıkarsa ilgili revizyonu düzelt, yeni kapsam/revizyon numarası uydurma.

| Rev | Kapsam | Şu an | Kabul kapısı |
|---|---|---|---|
| R01 | Saf fiyat çekirdeği, tur, koşul, teklif/hedef/onay/atama, sözlü görüşme, repeat, fark, belge mutabakatı | Çekirdek kodu mevcut. Önceki yerel rapor 33 birim testi; son kaynak SHA 3f3d30f21b5e6b0327f77056c8628d781788818c için Actions 48242852814 başarı doğrulandı. | Çekirdek birim/strict TS, belirsiz fiyat/çelişki/scope testleri. |
| R02 | D1 kalıcılığı, kaynak kanıtı, API, yetki, atomik kayıt | Şema adayı var; API ve migration yok. | Güncel canonical migration sırası, tenant yetkisi, gerçek firma/model kimliği, kaynak idempotency + çakışma, atomik yazma, yeniden açınca aynı veri, rollback/backup. |
| R03 | Mevcut firma rehberi, departman, müşteri yetkilisi, iç personel | Bekliyor | Aynı kişi farklı görev/ekip/zaman; doğrulanmış yetki, yanlış alıcı, kişi/rol değişimi, telefon görüşmesinde veren/görüşen/onaylayan/atayan ayrı; istemciden yetki kabul edilmez. |
| R04 | Mevcut Microsoft mail core/Graph üzerinde salt okunur fiyat profili | Bekliyor | Mevcut hesap tekrar oluşturulmaz; Mail.Read + kimlik/offline; no read flag mutation/send/move/delete/e-Belge intake; Inbox/Sent ve seçili fiyat klasörü; delta cursor, 429, eksik sayfa, kesinti, geçmiş tarama devamlılığı. |
| R05 | Mail/HTML/Excel/ek ve yeni metin ayrıştırma; kaynak kayıtları; model bağlama | Tablo hücre staging çekirdeği var. | Gerçek biçimlerden sentetik fixtures; mail yönü, alıntı/forward, tarih, satır/tur/teknik, boş hücre, hatırlatma, atama, fiyat farkı, tekrar sync; belirsiz satır inceleme; aynı canonical model. |
| R06 | Muhasebe fiyatlandırma çalışma alanı | Bekliyor | Merkez, Fiyat Verilecek, Turlamalar & Revizeler, Teklifler & Onaylar, Atamalar, Model Fiyat Geçmişi, Analiz & Fiyat Farkları, Fiyat Kuralları. Hızlı toplu giriş, ortalı modal telefon/yüz yüze, kayıt/yenileme, gerçek API, yetki, mobil; boş/inert düğme yok. |
| R07 | Model360/DESEN/File Hub, imalat, boyahane, maliyet | Bekliyor | Aynı model/QR; teknik görsel/ek yetkili erişim; geçmiş fiyat, teknik şart, gerçek maliyet girdisi, eksik maliyet belirsiz; no duplicate. |
| R08 | Atama-repeat-fatura, gerçek irsaliye/fatura/ödeme bağlantısı | Saf mutabakat çekirdeği var. | En az 10 gerçek fatura gönderilmiş modelin mailden orijinal XML/PDF ERP satırına zinciri; en az bir gerçek repeat/fiyat farkı örneği veya açık blocker; kısmi fatura, takım, iptal, yanlış irsaliye, fiyat değişimi, bakiye/ödeme kanıtı; resmi kayıt otomatik değişmez. |
| R09 | Basit seri müşteri teklif tablosu, mail/Excel çıktısı ve gönderim onayı | Kullanıcıyla görsel karar açık, dış alan projection adayı var. | Kullanıcının sade tablo onayı; müşterinin mevcut tablo yapısını koru, iç maliyet sızıntısı yok; aynı sürüm/alıcılara bağlı onay, ambivalent send retry yok. Gerçek gönderim ayrı açık izinle, aksi halde taslak. |
| R10 FINAL | Tam kabul, tek üretim yayını, günlük işleyiş | Bekliyor | Güncel ana dala karşı diff, full CI frontend/Worker lint/test/build, iki tenant, no-Dot/no-AI, mobile/PC, restore/restart, mevcut e-Belge/Model360 regresyonları, migration backup/readiness, gerçek Pages/Worker SHA ve canlı smoke, pilot mail onayı; hiçbir açık kritik hata. |

## Uygulama sırası ve sınırlar
- Ana sıra R02→R03→R04→R05→R06→R07→R08→R09→R10. İleri aşamaların saf çekirdekleri kullanılabilir fakat ilgili kapı ayrı kapanır.
- Pilot ilk kapsam son üç iş günü + açık işler; geriye dönük tarihsel inceleme ve 10 model mutabakatı kontrollü ayrı sayfalı salt okunur işlem. Tüm arşiv tarandı iddiası yok.
- R09 kullanıcı görsel tasarımını belirleyecek; R04/R10 gerçek bağlantı ve canlı yazma kapıları ayrı onaylı. Mail okunmuş işaretleme yasak. Gerçek müşteri verisi/kimliği/özel ek bağlantısı GitHub'a aktarılmaz.
- Tek PR #848 mevcut; ek CI koşusu sırf belge değişikliği için elle tetiklenmez. Test kanıtı olmadığı durumda test yapılmadı yazılır.
- Bu kayıt önceki R01 kabul ve teklif profiliyle birlikte geçerlidir. Sıradaki aktif iş R02. Canlıda fiyatlandırma yok.
