# E-Belge Merkezi — kaynak LOT ve orijinal belge ayrımı

## Hata kaydı
- Gider kaleminde LOT doğrulama motorunun ürettiği izin bayrağı, fiziksel stok hareketi anlamına gelmez. Eski kural gider faturası için gereksiz irsaliye uyarısı üretebiliyordu.
- Fatura veya bağlı irsaliyenin kendi LOT alanı kanıttır. Türetilen LOT sonraki kontrolde diğer belgenin orijinal LOT'u olarak kullanılmaz. İki belgede farklı LOT varsa inceleme gerekir. Miktar kapsamı korunur.
- Orijinal PDF/XML alanı ana belge kaydının dosya kimliğini kullanır; ek dosyalar ve inceleme kaynakları orijinal sayılmaz.
- Teknik kontrol kodları kullanıcıya Türkçe açıklama olarak sunulur; gerçek kod tanı amaçlı korunur.

## Sınır
Bu değişiklik mevcut belge/cari/fiş kayıtlarını silmez, Drive klasörlerini taşımaz, kaynak XML/PDF'leri değiştirmez. Mali kayıt, resmi gönderim ve arşiv kabul kapıları ayrı tutulur. Belge oluşturma/aktarım ve arşiv motorunun tamamının canlı kabulü ayrıca yapılmalıdır. Gider faturalarında onay sayacı ortak salt okunur kanıt sorgusundan üretilir; stok ve Boyahane fiziksel kabulü ayrı kalır. Mevcut belgeye ana dosya eklenirken kimlik karşılaştırması ve atomik ana ilişki uygulanır. İlk belge oluşturma ve tüm arşiv yaşam döngüsünün canlı kabulü ayrıca gerekir.
