# HKN Hedef Veri Düzenleyici — REV27 / 03.12.2026

Bu araç KYERP PDKS / Pc-Pdks 2.0.x değildir. Mevcut ayrı WinForms projesi tools/HknPdksRev17, Hedef 5.0.29 GDB ve yıllık TNF arşivinde gerçek hareket inceleme ve kanıta dayalı düzeltme amacıyla geliştirilir. Hedef çalışmaya devam eder. Maaş/bordro/ödeme, Cloud, fiziksel kart toplama, ikinci işletim DB'si ve ek DB şeması bu kapsam dışındadır.

## Bu aday
- Dört sekmeli sade, salt okunur inceleme: Aylık Personel İnceleme, Personel Kaynağı, Manuel E Kayıtları, DB–TNF Mutabakat.
- Açılış/bağlantı sırasında PayrollOverrideService.EnsureSchema çağrısı kaldırıldı. Bordro ve ödeme ekranları ile personel yazma yolu menüden çıkarıldı; eski kaynak dosyaları silinmedi.
- Geçmiş personeller seçim listesinde; E kaydının her tarafı kendi gerçek tarihine göre ay içinde gösterilir. Filtre ve DB yolu değiştiğinde eski sonuç temizlenir.
- TNF yılı sessizce değiştirilmez. Yanlış TRYYYY dosyası açık hata. Otomatik toplu saat üretme/E dağıtımı ve otomatik TNF değiştirme kullanıcı arayüzünde yok.
- Henüz imzaya hazır nihai form veya veri yazma yolu yok. Mevcut E satırları geçmişteki gerçek doğruluğun kanıtı değildir.

## Tam kabul hedefi (henüz uygulanmadı)
Seçili personel/ay tek merkez; gerçek cihaz/işyeri belgeleri veya kişinin beyanıyla doğrulanan saat ve gerekçe; eksik saatler doğrulama bekler; onaylı manuel kayıt fiziksel okutma olarak gösterilmez. Tarih, kart, saat, taraf ve adet bazında kaynak mutabakatı; orijinal TNF ve GDB korunur, düzeltmeler ve önce/sonra kanıtı denetlenebilir olmalı. Aynı işlemde tekrar veri girişi veya ikinci işletim veritabanı yok. DB ve TNF farklı dosyalar olduğundan güvenli yedek, izolasyon, hata/geri dönüş, gerçek yeniden okuma ve doğrulanmış kapsam zorunlu. Gerçek normal hareketler ile TNF birebir; E ayrı açıkça işaretli. İmza belgesi yalnız doğrulanmış kayıtları ve açık istisnaları gösterir, çalışan imzası sonradan gerçekten alınır. Bilinmeyen gerçek saat otomatik üretilmez.

## Sürüm ve kanıt
Temel rev: dc9fe9e27c2b08bfb7bd8d282f3ab2ea757cdbf5. REV27 yalnız kaynak adayıdır, Windows build/GUI/izole GDB kabulü yoktur. Yerelde gerekli mevcut özel parola doğrulayıcısı korunur. Önceki Pc-Pdks 2.0.26 ayrı ürün dalı bu araca dahil değildir. Üretim GDB/TNF/RAW üzerinde işlem yapılmadı.

### Aylık yerel çıktı ve ek düzeltmeler
- Seçili kişi/ay için GDB ve doğru yıllık TNF yeniden okunur, gerçek hareketler gün gün (E açık işaretli) yerel yazdırılabilir HTML olarak gösterilir. Fark veya normal veri yoksa yalnız kontrol listesi üretilir; imza bölümü yok. Eşleşme çalışma süresini tek başına kanıtlamaz; kişi gerçek beyanını ayrıca yazıp imzalar.
- Mükerrer saatlerin iki kaynakta da aynı olması yanlış biçimde tam kabul sayılmaz. Bağlantı, bordro şeması veya vardiya saat politikası gerektirmez.
- Canlı yazma/otomatik TNF yeniden oluşturma kapalı; bu aday bir inceleme ve gerçek beyan aracı olarak değerlendirilir.

- İzole `--rev27-selftest` gerçek DB, TNF veya parola açmadan yalnız sentetik biçim, E ayrımı, mükerrerlik, HTML kaçış ve imza kapısını denetler. Normal çalıştırmada mevcut parola kapısı korunur.
