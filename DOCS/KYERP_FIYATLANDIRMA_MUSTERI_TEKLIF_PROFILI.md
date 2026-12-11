# Fiyatlandırma: müşteri teklif profili ve uçtan uca kabul (09.12.2026)

Bu belge gerçek mailden öğrenilen genel iş kurallarını içerir; özel müşteri adları, model adları, fiyatlar, mail adresleri, kişi bilgileri ve belge numaraları içermez. Üretim verisi ve gönderim yapılmadı.

## Teklif görünümü (görsel tasarım açık, kullanıcıyla belirlenecek)

09.12.2026 son karar: önceki kurumsal teklif görünümü kabul edilmedi. Kullanıcının istediği basit, seri, doğrudan kullanımlı fiyat tablosu birlikte netleştirilecek. Aşağıdaki alanlar veri sözleşmesi/adaydır; hepsinin müşteri tablosunda görünmesi zorunlu değildir. Yeni görsel tasarım yayınlanmayacak. Mevcut müşterinin kendi tablosunu koruma ve iç verileri dışa sızdırmama kuralları geçerlidir.

- Firma kimliği, logo (mevcut firma ayarından), teklif referansı, tarih, müşteri/firma, departman ve ilgili kişi; teklif dönemi/geçerliliği.
- Satırlar: sıra, model/PLM, renk-varyant, baskı tekniği/bölgesi, adet veya adet şartı, birim (adet/takım/iş/pano), teklif birim fiyatı, para birimi, KDV durumu, açıklama. Belirsiz alanı sıfır veya tahminle doldurma. Satır toplamı ancak adet ve fiyat birimi doğrulanmışsa; genel toplam yalnız aynı para birimi/vergi ve karşılıklı alternatif olmayan satırlar için.
- Müşterinin verdiği tablo varsa orijinal sütun ve satır sırasını koru; yalnız istenen tur/iş hücrelerini doldur. Standart Hakan teklif tablosu alternatif olarak kullanılabilir. Müşteri istemedikçe önceki teklif veya hedef fiyatı dışarıya ekleme.
- İç fiyat ekranı ayrı: maliyet, marj, geçmiş rakam, rakip/en iyi fiyat, hedef ve karar notları. Dışa aktarım için açık alan allowlist'i, tüm gizli sütunlar ve metadata hariç. Excel formül enjeksiyonu, HTML escaping, PDF/Excel farkı kontrol edilir.
- Mail taslağı, Excel/PDF ve ekleri aynı onaylı teklif sürümünden üretilir. Alıcı/CC, satır, fiyat, para birimi, kapsam, ek veya süre değişirse önceki onay geçersiz. Kendiliğinden gönderim yok.
- Müşteriye sade, kurumsal ve sabit görünüm; model görseli yalnız yetkili ve talep edilmişse. Boş veya teyitsiz fiyat gönderilemez; fiyat verilmeyen satır açıkça ayrılır.

## Ticari kimlik ve durum
Tenant -> müşteri tüzel kişiliği -> departman/tedarik ekip kodu -> rol/kişi (tarih aralığı, kanıt) -> model/PLM/varyant -> ticari iş/sipariş -> işlem/baskı kapsamı -> teklif/tur -> atama sürümü -> sevk/irsaliye satırı -> fatura satırı -> işleme alma/ödeme/iptal.
Aynı firma farklı ekip ve farklı sorumlu barındırır. Planlama fiyat ve atama; teknik/modelhane yerleşim; fason üretim irsaliye, işleme alma ve yönlendirme; muhasebe belge ve ödeme. Görev sadece kanıta göre, kişiye veya unvana bakarak otomatik kesin alıcı atama yok. Yanlış sorumlu bildirimi ve mail geri çekme ayrı olaydır.
Kesimci, dikimci, fason baskıcı, fatura muhatabı ve irsaliye muhatabı ayrı roller. Aynı modelde birden çok varyant, takım bileşeni, parti, sevk, fatura, iptal ve kalan adet olabilir. Takım ve adet dönüşümü açık BOM/kanıt olmadan yapılmaz.
Repeat: yeni ticari iş kimliği + önceki iş bağlantısı; eski atama referans, yeni fiyat otomatik geçerli değil. Adet/ölçü/teknik/yıl/maliyet değişimi, fiyat farkı talebi, kabul, ret, yeni atama ve yürürlük tarihi ayrı. Eski faturalar yeniden fiyatlandırılmaz. Ek fiyat farkı belgesi ancak gerçek onay ve ilgili belge satırı ile ilişkilendirilir.
İrsaliye başka tedarikçiye aitse veya fatura/irsaliye eşleşmiyorsa blok. İptal talebi iptal teyidi değildir. Mail gönderildi = fatura resmi kabul edildi veya ödendi değildir. Fatura/irsaliye PDF/XML gerçek belge satırı ve ERP kimliği ile teyit edilir; kısmi faturalar kalan adetle mutabıklaştırılır.

## Mailden öğrenilen kabul senaryoları (sentetik test üretimi için)
1. Çok satırlı ilk tur, ikinci tur, yalnız iki modele üçüncü tur ve aynı tur hatırlatması.
2. Aynı listede tek tur istisnası ve baskı/nakış/taş ayrı sütunları; boş hücre sıfır değildir.
3. Gelen müşteri tablosundaki önceki tur rakamı gönderilmiş kendi teklifimiz değildir; sent mailbox ve yeni metin/ek kanıtı şart.
4. Müşteri hedefi ile teknik alternatif, tek seferde üretim, iki boy, takım/iş/pano, ense dahil/hariç ayrı şartlar.
5. Gönderilmiş mail yalnız selamlama ve imza içeriyorsa ek/alıntı düzenleme/görsel kaynağına bak; fiyatı tahmin etme.
6. Özel fiyat verilmeyenler klasörü de iş taramasında; read-only, okundu/taşıma yok.
7. Model ataması günler sonra değişen fiyat; eski atama korunur, güncel sözleşme kapsamı ve yürürlük teyit edilir.
8. Fatura gönderildi, alıcı modeli reddetti, başka ekip yönlendirdi; alıcı önerisi açık kalır.
9. Fatura eki eksik, yanlış tedarikçiye ait irsaliye, iptal talebi, mükerrer gönderim; gerçek belge ve durum doğrulaması zorunlu.
10. Aynı model birden çok fatura, kalan adet, varyant ve tekrar iş; tek model kimliği altında ayrı ticari iş/sipariş ve kalemler.

## Fiyatı veren, onaylayan, atayan ve görüşme kaydı — kullanıcı kararı

- Son teklif, son müşteri onayı ve son atama fiyatı üç ayrı gösterimdir. Fiyatı veren (HKN veya müşteri), bizim görüşen kişi, müşteri muhatabı, karar veren yetkili, atayan kişi ve ERP kaydını yapan oturum kullanıcısı ayrı roller; bilinmeyen kişiyi tahmin etme. Firma/departman ilişkisi işlem tarihindeki kanıta dayanır.
- Mailde açık fiyat onayı ile fiyat içeren atama ayrı kanıt türüdür. Yetkili tarafından açık atama fiyatı iletilirse bu fiyat atama kaynaklı kabul olarak gösterilir; bağımsız bir önceki fiyat onayı uydurulmaz. Fiyatsız atama varsa atama bilgisi korunur, son fiyat ayrıca doğrulanır.
- Telefon veya yüz yüze görüşme için tek hızlı orta modal: model/sipariş seçili gelir; fiyat, bizim görüşen, karşı taraf (firma/departman/kişi), fiyatı veren, onaylayan (farklıysa seç), tarih/saat, kısa not ve sonuç. Oturum kullanıcısı ve kayıt zamanı otomatik. Aynı muhatap/veren/onaylayan ise tek seçim tekrar kullanılır. Sonuçlar: fiyat verildi/alındı, görüşülüyor, fiyat onaylandı, reddedildi, sözlü atama bildirildi.
- Yetkisi teyit edilmiş müşteri muhatabından alınan telefon fiyat onayı atama gelmeden de geçerli sözlü fiyat onayı olarak takip edilebilir. Sözlü onay yazılı atama/otomatik fatura değildir. Telefonla atama bildirimi ayrı görünür; yazılı atama kanıtı varsa ilişkilendirilir. Onay belirsizse inceleme; görüşme kaydı gerçek görüşme yapıldığını iddia eden kullanıcı beyanıdır, otomatik ses kaydı yoktur.
- Fiyat miktarı, birim, para birimi, KDV, teknik kapsam, sipariş ve varsa geçerlilik koşullarıyla bağlanır. Sonradan değişiklik yeni olaydır; eski onay veya konuşma silinmez. Çelişkili son onay/atama incelemeye düşer. Teklif/onay/atama birbirini sessizce geçersiz kılmaz.
- Kişi ve yetki, tenant kapsamı ve kanıt doğrulaması eventual API tarafından yapılır; istemciden CONFIRMED veya recordedBy güvenilmez. İç görüşme notu müşteriye gönderilmez. Müşteri teklif tasarımı halen açık.
- İzole karar çekirdeği ve altı sentetik test eklendi; 26 fiyatlandırma birim testi geçti. Gerçek müşteri rehberi bağlantısı, D1/API, hızlı modal ve uçtan uca kabul henüz yok.

## Açık kapılar
Mail örneklem araştırması yapıldı; tüm arşiv taraması ve on modelin gerçek fatura XML/PDF satırlarıyla uçtan uca mutabakatı henüz tamamlanmadı. Repeat/fiyat farkı için belirli gerçek zincir doğrulanmadı. Bu dosya önerilen ürün sözleşmesidir, canlı özellik veya kabul kanıtı değildir.
