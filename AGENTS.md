# KY ERP — AI Agent Ana Kuralları

## ZORUNLU — Görünür revizyon ve ortak PRO arayüzü (01.12.2026)

- Her PRO yayın paketinde `APP/app/ky-erp-frontend/src/pro/revision.js` içindeki R01, R02, R03… biçiminde kısa, artan revizyon kimliği kullanılır. Kullanıcı ekranında tarih ve SHA gösterilmez; gerçek build SHA ve tarih yalnız teknik yayın kaydında tutulur. Tüm roller aynı revizyonu ve ortak ekran tasarımını kullanır, yalnız yetkili firma/işlem kapsamı değişir. Telefon eşleşmeleri veya protokol sürümü yalnız revizyon göstermek için değiştirilmez.
- ERP giriş ekranı ve ERP iş modülleri, PRO telefon güvenlik/mesajlaşma arayüzünden ayrı çalışma kapsamıdır. Yayın kanıtı olmayan revizyon canlı diye gösterilmez.

## ZORUNLU — Ortalanmış işlem pencereleri (29.11.2026)

- KYERP genelinde yeni seçim, arama, kayıt ve düzenleme pencereleri ekranın ortasında modal olarak açılır; sağ/sol kenara yapışan drawer/yan panel açılmaz. Mobilde de ekran sınırlarına uyan ortalanmış pencere, içeride kaydırma ve erişilebilir kapatma korunur. Yeni UI işleri bu kurala uymalıdır; mevcut iş akışları kullanıcı kapsamı dışında topluca değiştirilmez.

- Fatura ve irsaliye ortak editöründe hızlı cari kısayolu veya cari arama seçimi yalnız cari kimliğini seçer; model/ürün/geçmiş penceresi kendiliğinden açılmaz. Ürün seçimi yalnız ilgili kalemde açık kullanıcı işlemiyle başlatılır.

## ZORUNLU — Ürün adı (24.11.2026)

- Kullanıcıya görünen resmi proje ve ürün adı **KYERP** (alan adı `kyerp.net`) olarak kullanılacaktır. KayaERP, Kaya ERP, Kaya RP adları kullanılmaz. Yeni arayüz, doküman, menü, teslim ve sohbetlerde KYERP esas alınır.
- Mevcut repo/dosya/teknik kimlikler, URL, API, veritabanı ve geçmiş kayıtlar yalnız isim için değiştirilmez. Geçmiş dokümanlardaki KY ERP yazımı tarihsel referans olarak korunabilir.

> **16.11.2026 — TÜM PROJELER ARAÇ/KOTA ANA KURALI:** [Tek güncel ortak kaynak](https://github.com/cetin60kaya-lgtm/kyerp/blob/main/CONTROL/KY_TUM_PROJELER_ARAC_VE_KOTA_ANA_KURALI.md) her KY ERP / PC PDKS / KYGRAFİK / DESEN / X / HKN sohbeti ve ajanı için zorunlu maliyet/araç önceliğidir. **Actions: bütün depolarda paylaşılan aylık 5 USD ek limit (otomatik durdurma açık); Packages / Git LFS / AI Credits / Codespaces: 0 USD.** Gereksiz CI/run/retry ve broad trigger yok. Depo/kod için doğrudan GitHub bağlayıcısı; yerel Windows işi için önce mevcut yetkili **KY Control Hub / Chat Bridge / Drive**, ancak zorunlu yerel işlemde kullanıcının somut isteğiyle minimum **Remote Desktop Commander**. Token/şifre/kişisel veri aktarımı, güvenlik dolanması veya gerçek Windows kabulü olmadan PASS yok. Eski Actions 0 USD bütçesi tarihîdir. Kaynak bir bütün olarak okunur; açık/eski sohbetler otomatik güncellenmez.


> **04.11.2026 ORTAK UZAK ERİŞİM KURALI:** DESEN, X, KY ERP, PC PDKS ve DESIGNER çalışmaları için tek güncel operasyon politikası özel `cetin60kaya-lgtm/kyerp/CONTROL/KY_CONTROL_MERKEZ.md` dosyasındaki **04.11.2026 ortak erişim bölümü**dür. KY Control/Chat Bridge/Drive uygun işlerde önceliklidir. Remote Desktop Commander DESEN'de hazır/otomatik başlatılır; sadece gerçekten yerel Windows işi gerektiğinde, kullanıcı isteğiyle ve düşük kota tüketimiyle kullanılır. Ayrı güvenlik protokolünü uygula; gerçek Windows yanıtı olmadan kabul ilan etme. Bu yönlendirme bütün eski sohbetleri kendiliğinden güncellemez.

> **KY CONTROL — TEK KAYNAK:** DESEN/yerel Windows işleri için özel `cetin60kaya-lgtm/kyerp` deposundaki `CONTROL/KY_CONTROL_MERKEZ.md` ana giriş noktasıdır. Mevcut `kyerp/CONTROL/KY_CHAT_BRIDGE_AGENT_RULES.md` güvenlik sözleşmesi ayrıca zorunludur. ChatGPT yeni komut için eşleşen gerçek Windows yanıtı almadan PASS demez; Remote Desktop Commander veya yeni ZIP/token ilk tercih değildir. Bu yalnız kaynak yönlendirmesidir, production onayı değildir.


## ZORUNLU — Her Sohbetin Güncelleme/Yayın Defteri Kuralı (09.10.2026)

- **Bütün KY ERP sohbetleri, Copilot ve ajanlar** kod işine başlamadan önce `DOCS/KY_ERP_GUNCELLEME_YAYIN_KAYIT_SOZLESMESI_2026-10-09.md` dosyasını okur ve uygular. Bu yükümlülük önceki sohbetlere dair tahmini kanıttan üstün değildir.
- Her uygulama işi anlaşılır Türkçe commit/PR adı, modül, değişen iş, test sonucu, merge SHA ve gerçek yayın sonucu ile **GitHub üzerinde iz bırakır**. Önemli açık karar/yarım kalan iş ayrıca Proje Kontrol Merkezi ve devam kaynağında tarihli tutulur.
- **Dalda/testte olmak = canlıda olmak değildir.** Canlı sadece başarılı Pages / Worker deploy + gerçekten yayımlanan commit ancestry kanıtı ile gösterilir. Kanıt yoksa "yayın kanıtı yok" yazılır. Hatalar ve açık işler gizlenmez.
- Kullanıcı takip etmek için tekrar sormaz: canlı uygulamada Platform Yönetimi → Sistem → **Güncelleme Geçmişi** ekranı, GitHub PR/commit/yayın durumlarının salt okunur görünümüdür. Gösterim hiçbir D1 iş kaydını değiştirmez.
- Yalnız GitHub üzerinden yapılan somut değişiklikler otomatik kayda yansır. Sohbet metinleri izinsiz aktarılmaz. MFA/cihaz onayı bypass, sahte CI/deploy kanıtı, yeni paralel sistem, ücretli yeni izleme aracı ve gereksiz Actions tekrarı yasaktır.


## KY ERP tek yerel kök — 01.10.2026

- DESEN PC ve Google Drive üzerindeki **tek aktif yerel KY ERP kökü**: `D:\Googledrive\KYERP`.
- **Tek aktif Git working copy**: `D:\Googledrive\KYERP\00_CANONICAL\GITHUB\ky-erp`.
- Repo remote: `https://github.com/cetin60kaya-lgtm/ky-erp.git`.
- Production kaynak branch: `codex/model-uretim-kontrol-merkezi-final`.
- Canlı işletme verisinin otoritesi `Cloudflare D1 / ky-erp-db`; Drive içindeki D1/SQL dosyaları yalnız yedek/export/migration kaynağıdır.
- D1 yedekleri: `D:\Googledrive\KYERP\01_DATA_BACKUP\D1`.
- Firebird/PDKS yedekleri: `D:\Googledrive\KYERP\01_DATA_BACKUP\FIREBIRD_PDKS`.
- Config/env değeri içermeyen servis envanterleri: `D:\Googledrive\KYERP\01_DATA_BACKUP\CONFIG_EXPORTS`.
- `D:\Googledrive\KYERP-MERKEZ`, `D:\Googledrive\KYERP-GELISTIRME-MERKEZI`, `D:\onedrive-Hkn\OneDrive\KY-ERP-MERKEZ` ve ayrı PDKS clone'ları **yeni iş kaynağı değildir**.
- Eski kökler yalnız `99_ARCHIVE`, tarihsel referans veya kontrollü veri aktarımı için okunabilir; buradan yeni kod, migration, deploy veya agent başlatılmaz.
- Yeni sohbet/ajan yerel dosya erişimi gerektiğinde önce bu canonical kökü kullanır; yeni paralel `KYERP-*MERKEZ`, ayrı repo clone'u veya alternatif ana kök oluşturmaz.
- Uygulama kodunda makineye özel absolute path hard-code etme; bu sabit yol yalnız yerel geliştirme/operasyon çalışma alanıdır.
- Ayrıntı: `DOCS/KY_ERP_TEK_YEREL_KOK_2026-10-01.md`.

Bu dosya KY ERP için güncel ve üstün çalışma sözleşmesidir. Ayrıntılı eski iş kuralları referans için `DOCS/AGENTS_RULES_BASE_PRE_STORAGE_20260902.md` dosyasında korunur. Çelişki halinde **bu dosya** geçerlidir; özellikle eski OneDrive/SQLite/path notları canonical değildir.

## Zorunlu proje devam kaydı

- Her yeni sohbet, yeni ajan, yeni feature branch veya kaldığı yerden devam eden KY ERP işinde **kod yazmadan önce** `DOCS/KY_ERP_PROJE_KONTROL_MERKEZI.md` okunmalıdır.
- Ardından güncel yapılan işler + varsayılan iş sırası için **`DOCS/KY_ERP_GUNCEL_DEVAM_KAYNAGI_2026-09-06.md`** okunmalıdır.
- Repo/kod çalışma ve canlı yayın standardı için **`DOCS/KY_ERP_CHAT_GITHUB_CLOUDFLARE_ANA_KURAL_2026-09-27.md`** zorunlu canonical kaynaktır.
- Bu dosya (`AGENTS.md`) teknik/güvenlik kurallarında üstündür; `DOCS/KY_ERP_PROJE_KONTROL_MERKEZI.md` ana devam indeksidir; `DOCS/KY_ERP_GUNCEL_DEVAM_KAYNAGI_2026-09-06.md` son yapılan işler özetidir; Chat/GitHub/Cloudflare ana kuralı ise repo işleri için varsayılan yürütme sözleşmesidir.
- Aktif feature branch üzerinde bu kontrol dosyasının production branch'ten daha yeni sürümü varsa aktif iş için o sürüm kullanılır; güvenli ve doğrulanmış değişiklikler aşağıdaki ana çalışma kuralına göre production kaynağına taşınır.
- Kullanıcının kalıcı çalışma kuralı, önemli mimari karar, kullanıcı tarafından doğrulanan Desktop sürümü, modül onayı, blocker veya production'a geçiş kararı oluştuğunda kontrol merkezi güncellenmelidir.
- Şifre, MFA secret, API key, token veya kişisel gizli bilgiler kontrol merkezine yazılmaz.

## Canonical kaynak

- Repo: `cetin60kaya-lgtm/ky-erp`
- Production kaynak branch: `codex/model-uretim-kontrol-merkezi-final`
- `KYERP_PUBLIC_SITE=https://kyerp.net/`
- `KYERP_PUBLIC_APP=https://kyerp.net/`
- `KYERP_API_ORIGIN=https://api.kyerp.net`
- Kurumsal tanıtım sitesi: `https://kyerp.net/`
- ERP uygulaması ve login: `https://kyerp.net/`
- Canlı API: `https://api.kyerp.net`
- Frontend: `APP/app/ky-erp-frontend`
- Cloudflare Worker: `APP/cloud/ky-erp-api`
- Repo için sabit OneDrive/Google Drive yolu **yoktur**.
- Yerel makine işi gerçekten gerekmedikçe repo/kod işlemlerinde ChatGPT/GitHub bağlantısı tercih edilir; Remote Desktop varsayılan değildir.
- Yerel çalışma gerektiğinde gerçek repo kökünü `git rev-parse --show-toplevel`, remote'u `git remote get-url origin`, branch'i `git branch --show-current`, durumu `git status -sb` ile doğrula.
- Beklenen remote `https://github.com/cetin60kaya-lgtm/ky-erp.git` olmalıdır.
- Yerel çalışma ağacı kirliyse kullanıcı değişikliklerini silme; `reset --hard`, `clean -fd`, force checkout/pull yapma.

## Ana çalışma kuralı — Chat → GitHub → Cloudflare

- KY ERP repo/kod işlerinde varsayılan uçtan uca yol: **ChatGPT/AI ajanı → GitHub canonical kaynak → test/PR kapısı → Cloudflare Git Integration → canlı smoke**.
- Kullanıcı `yap`, `düzelt`, `bitir`, `uygula`, `hallet`, `toparla` gibi uygulama isteyen bir komut verdiyse ve ayrıca durdurucu bir ifade kullanmadıysa bu komut normal repo/kod işi için **commit + gerekirse PR/merge + canonical deploy + canlı doğrulama için sürekli ön yetki** sayılır. Aynı işte tekrar `commit edeyim mi`, `PR açayım mı`, `merge edeyim mi`, `canlıya alayım mı` diye sorma.
- Kullanıcı `önce yorumla`, `önce bak`, `görsel önizleme ver`, `onay vereyim`, `canlıya alma`, `sadece analiz et` veya eşdeğer bir ifade kullandıysa write/deploy o aşamada yapılmaz.
- Düşük riskli, izole ve geri alınabilir UI/CSS/metin/test/dokümantasyon değişikliği güncel production HEAD doğrulandıktan sonra hızlı yoldan tamamlanabilir.
- Auth, güvenlik, ortak API/Worker contractı, büyük refactor veya çok dosyalı orta/yüksek riskli değişiklikte varsayılan güvenli yol: güncel production HEAD'den feature branch → test → PR → diff/check temizse kullanıcıdan tekrar onay istemeden merge → Cloudflare → smoke.
- Remote Desktop yalnız yerel makineye özgü Windows/Photoshop/Illustrator/PDKS Desktop, cihaz, klasör, donanım, GitHub'da olmayan binary dosya veya zorunlu yerel entegrasyon testi için kullanılır.
- Ayrıntılı sözleşme: `DOCS/KY_ERP_CHAT_GITHUB_CLOUDFLARE_ANA_KURAL_2026-09-27.md`.

## Canlı sistem gerçeği

- Canlı uygulama Cloudflare Worker/Pages düzenindedir.
- Canlı veri D1 üzerindedir; eski local NestJS + Prisma + SQLite düzeni legacy/reference kabul edilir.
- Gerçek business dosyalarının fiziksel evi firma tarafından seçilen File Hub provider'ıdır.
- R2; preview, cache, staging ve açıkça tanımlı geçici/türetilmiş dosya rolleri içindir. Büyük/orijinal PSD, AI, PDF, XML ve iş dosyalarının zorunlu ana arşivi değildir.

## Depolama / File Hub — canonical kural

KY ERP hiçbir depolama sağlayıcısına sabit bağlı değildir.

Desteklenen V1 provider tipleri:

- `GOOGLE_DRIVE`
- `ONEDRIVE`
- `SHAREPOINT`
- `LOCAL_FOLDER`
- `NAS`

Kurallar:

1. Dosya provider bağlantısı bir kez **Bağlantılar & Depolama > Dosya Servisleri** ekranında tanımlanır.
2. Bölüm + dosya amacı hedefi **Bağlantılar & Depolama > Bölüm / Dosya Atamaları** ekranında seçilir.
3. Modüller doğrudan Google/OneDrive/NAS path kodu çağırmaz; ortak File Hub resolver kullanır.
4. Çözüm sırası: exact `module + purpose` binding -> firma primary storage -> hedef yoksa kontrollü hata.
5. OneDrive desteklenen opsiyonel provider'dır; varsayılan, repo kökü veya runtime zorunluluğu değildir.
6. Google Drive Desktop, OneDrive/SharePoint senkron klasörü, yerel klasör ve NAS V1'de KY File Agent ile izlenir.
7. Gelecekte Google Drive API veya Microsoft Graph adapteri eklenirse aynı `file_hub_connections`, `file_hub_bindings`, `FileAsset` ve relation modeli korunur.
8. Fiziksel dosya silme ile ERP ilişkisinden kaldırma ayrı işlemlerdir. Varsayılan davranış fiziksel dosyayı silmemektir.
9. Dosya kaybolursa ERP kaydı silinmez; `MISSING` olarak işaretlenir.
10. Aynı dosya Desen, İmalat, Boyahane vb. birden fazla entity ile ilişkilendirilebilir; gereksiz kopya üretme.

### Bölüm standardı

- **Desen:** `MODEL_IMAGE`, `MODEL_SOURCE`, `PLACEMENT`, `OUTGOING_DESIGN` File Hub üzerinden çözülür. Ayrı Desen-only Google/OneDrive path sistemi geri getirilmez.
- **DTF:** `RIP_PDF` File Hub üzerinden çözülür.
- **Muhasebe:** `INVOICE`, `DELIVERY_NOTE`, `PAYMENT_DOCUMENT`, genel ekler File Hub üzerinden çözülür.
- **İşNet:** `E_DOCUMENT` ve belge arşivi File Hub üzerinden çözülür.
- **İK:** `PERSONNEL_DOCUMENT`, `CONTRACT` gibi personel evrakı File Hub üzerinden çözülür; erişim yetkisi sıkıdır.
- **Boyahane:** `RECIPE`, `QUALITY`, kalite/numune fotoğrafları File Hub üzerinden çözülür.
- **İmalat:** teknik dosya, model dosyası, üretim fotoğrafı ve müşteri referansı File Hub üzerinden çözülür.
- **Stok:** kalite/teknik/genel ekler File Hub üzerinden çözülür.

## Mail & Dosyalar — canonical kural

KY ERP mail sistemi tek bir sağlayıcıya sabit bağlı değildir; günlük kullanıcı deneyimi ile bağlantı yönetimi ayrıdır.

- Günlük kullanıcı alanı: **Mail & Dosyalar**.
- Yönetim alanı: **Bağlantılar & Depolama**.
- Dosya provider yönetimi: **Bağlantılar & Depolama > Dosya Servisleri**.
- Mail provider / posta kutusu yönetimi: **Bağlantılar & Depolama > E-posta Hesapları**.
- Mail & Dosyalar içinde Gelen Kutusu, Gönderilenler, Taslaklar, Yanıt Bekleyenler, Şablonlar ve File Hub dosya görünümleri bulunur.
- Microsoft 365/Outlook ilk aktif mail adapterıdır. Gmail/JMAP/IMAP-SMTP yalnız adapter gerçekten hazır ve production config mevcut olduğunda aktif gösterilir; hazır olmayan provider sahte şekilde “bağlı” görünmez.
- Mail hesapları tenant + mail_account_members ile izole edilir. Modül yetkisi tek başına başka kullanıcının posta kutusunu açmaz.
- Tüm mail hesabı bağlantı talepleri ilgili Firma Sahibi / İşveren onayını kullanır (`COMPANY_OWNER`). Eski `APP_OWNER` ikinci adımı uygulanmaz; Süper Yönetici gözetim görünürlüğü firma sahibi kararını devralmaz.
- OAuth token/credential plaintext saklanmaz; AES-GCM kasası kullanılır ve mevcut File Hub OAuth secret katmanı yeniden kullanılabilir.
- Mail gönderimi yalnız açık kullanıcı işlemiyle yapılır. AI otomatik gönderemez.
- Provider 202 Accepted veya benzeri kabul cevabı “teslim edildi” anlamına gelmez.
- Belirsiz timeout/transport sonucunda otomatik retry yapma; UNKNOWN_REVIEW_REQUIRED ile çift mail riski engellenir.
- Mail ekleri File Hub ile ilişkilendirilir; aynı dosyanın gereksiz ikinci kopyası üretilmez.
- Normal operasyon rolleri Mail & Dosyalar alanını görüntüleyebilir; mail oluşturma/gönderme/onay yetkisi ayrıca verilir.
- Canonical additive Mail Core D1 şeması 0050_mail_communication_core.sql dosyasıdır. Production D1'e uygulanmadan önce full backup + readiness + hedefli migration + schema doğrulaması zorunludur.

## Desen özel kuralı

- Model ana kaydının tek merkezi Desen'dir.
- İşNet, Desen, Boyahane, İmalat ve Muhasebe aynı `canonicalModelId` ilişkisini kullanır.
- File Hub Agent DESEN binding altında bulduğu model görseli/kaynak/yerleşim/giden desen dosyalarını model ilişkisine bağlar.
- R2 canlı yükleme ekranı doğrudan yüklenen dosya için staging/preview akışıdır; Google Drive veya başka provider'ın yerine geçen kalıcı Desen ana arşivi olarak gösterilmez.

## Çoklu firma ve yetki

- KY ERP çoklu ana firma/tenant destekler.
- Storage connection, binding, FileAsset, location, relation, event ve agent status kayıtları tenant bağlamından çıkamaz.
- Yönetimsel **Bağlantılar & Depolama** ekranı owner/admin yetkisindedir.
- Normal modül kullanıcısı yalnız yetkili olduğu entity dosyalarını ve kendi modülü için çözümlenen storage hedefini görebilir.

## Veri ve güvenlik

- Birinci öncelik veri kaybını önlemektir.
- Production D1/SQLite verisini test için değiştirme.
- Gerçek personel, muhasebe, fatura, irsaliye, desen, boyahane, stok, lot, reçete, imalat ve kullanıcı kayıtlarını silme/sıfırlama.
- Production migration/write için açık kullanıcı onayı + yedek/readiness gerekir.
- DNS/domain silme, secret/API token/MFA rotasyonu, billing değişikliği ve gerçek resmî/harici gönderim normal kod deploy ön yetkisinin dışındadır; güvenlik kapısı uygulanır.
- Şifre, MFA secret, API token, `.env`, recovery code ve benzeri sırları repoya veya loga yazma.
- POST/PATCH/PUT/DELETE isteklerini otomatik retry ederek mükerrer kayıt üretme.
- Resmî İşNet belge/fatura gönderimi kullanıcı onayı olmadan yapılmaz.

## Cloudflare AI standardı

- Workers AI binding adı `AI` ve canonical model çağrısı Worker içinden yapılır.
- Workers AI çağrıları AI Gateway üzerinden yürütülür; varsayılan gateway kimliği `default`.
- ERP/tenant cevabı cache edilmez; AI Gateway request bazında `skipCache: true`.
- Hassas ERP prompt/response payload'larının kalıcı AI Gateway loguna düşmesi varsayılan olarak kapalıdır (`AI_GATEWAY_COLLECT_LOGS=false`).
- Tenant/permission guard AI çağrısından önce uygulanır.
- AI kullanım/maliyet kaydı KY ERP'nin tenant bazlı billing ledger'ında tutulur.
- AI write executor serbest SQL değildir; typed/allowlisted ve kullanıcı onaylı iş akışı dışında write yapılmaz.
- Queues/Workflows/Vectorize/AI Search çekirdek production zorunluluğu değildir; somut iş akışı ve tenant/permission contractı olmadan sırf servis açık görünsün diye eklenmez.

## Auth standardı

- Auth contract: `canonical-v3`.
- Birincil ikinci faktör, kullanıcı güvenilir telefon kaydettiyse **KY ERP Telefonla Onay** push akışıdır: parola -> telefondan Onayla/Reddet -> gerekirse firma giriş onayı -> session.
- Google/Microsoft Authenticator kaldırılmaz; kullanıcı `6 haneli kod ile devam et` diyerek güvenli fallback kullanabilir.
- Güvenilir telefon kaydı yalnız açık session ile yapılamaz; mevcut parola step-up zorunludur. Cihaz capability tokenı D1'de plaintext tutulmaz.
- iPhone/iPad Web Push için KY ERP Ana Ekrana eklenmiş web app olarak açılmalıdır. iOS bildirim action butonlarını göstermese veya `notificationclick` olayı güvenilmez olsa bile uygulama foreground olduğunda pending onay güvenli KY ERP ekranında açılır.
- Firma kullanıcısının `approvalRequired` kararı varsa onay varsayılan olarak kendi `COMPANY_ADMIN` / Firma Sahibi telefonuna gider. Süper Yöneticiye aynalama firma bazında ayrıca açılabilir.
- Owner/admin MFA zorunluluğunu kaldırma. `BOTH_MFA` politikası telefon onayı ile sessizce tek faktöre düşürülmez.
- PASSWORD_ONLY session: 28800 saniye.
- MFA/owner/admin session: 36000 saniye.
- Geçici network/5xx hatası geçerli sessionı silmemelidir.
- Logout, gerçek expiry, revoke, password/MFA reset veya yeni tarayıcı tekrar doğrulama gerektirir.

## Temel modül iş kuralları

- **İK:** günlük giriş/çıkış ve ana listeler yardımcı endpoint hatası yüzünden kaybolmaz; demo fallback kullanma.
- **Boyahane:** ürün, lot, reçete, renk, imalat boyası ve stok geçmişi gerçek veriden gelir; veri uydurma.
- **İmalat:** net sağlam = brüt üretim - baskı sakatı - kumaş sakatı; çok operasyonlu modelde tamamlanan model adedi zorunlu operasyonların minimum ortak adedidir.
- **Muhasebe/İşNet:** İşNet belge operasyon merkezidir; Muhasebe aynı resmî belge operasyonunu ikinci kez yaptırmaz. Firma iletişim bilgisinin tek kaynağı `companies` kaydıdır.

## Android / tablet / dokunmatik parite standardı

- Canonical web uygulaması **tek AppV3 kaynağıdır**. Android telefon/tablet için ikinci business ekranı veya ayrı iş mantığı oluşturma; responsive görünüm aynı işlem sözleşmesini kullanır.
- PC'de görünen ve çalışan bir buton, menü, onay, dosya açma, kayıt, düzenleme, silme, filtre, çıktı veya modal işlemi telefon/tablette kaybolamaz. Görsel olarak gizlenmesi gerekiyorsa aynı yetkiye ve aynı API davranışına sahip dokunmatik karşılığı zorunludur.
- Kritik işlem yalnız `hover`, `doubleClick`, sağ tık, mouse drag veya masaüstü popup davranışına bağlı olamaz. Dokunmatik için tek dokunma/normal buton alternatifi bulunmalıdır.
- Dokunmatik ana hedefler en az 44 px olmalıdır. Form alanları telefonda 16 px yazı ile açılmalı; Android sanal klavyesi aktif inputu ve alt işlem düğmelerini kapatmamalıdır.
- Geniş tablolar mobilde sütun/işlem kaybederek kırpılmaz; güvenli yatay kaydırma kullanır. İşlem sütunu erişilebilir kalır.
- Modal/drawer/sheet telefon ve tablette viewport içine sığmalı; kapat/kaydet/onay/ret footer'ı klavye veya yüzen buton altında kalmamalıdır.
- Async PDF/XML/önizleme/yazdırma akışında Android popup engelleyicisi dikkate alınır: yeni sekme gerekiyorsa kullanıcı tıklamasında senkron olarak ayrılır; bu mümkün değilse mevcut sekmede güvenli fallback sağlanır.
- `phone`, `tablet`, `pc` görünüm seçimi yalnız layout farkıdır; tenant, auth, permission, API, hesaplama ve kayıt kuralları değişmez.
- Yeni veya revize edilen frontend özelliği için test/build kontrolüne ek olarak Android parite kontratı korunur. Masaüstünde çalışan bir işlem mobilde kayboluyorsa release blocker kabul edilir.

## Kod ve test standardı

- Önce kök nedeni bul, sonra ortak hata sınıfını düzelt.
- Demo veri ile production sorununu gizleme.
- API route/contract değişikliğinde frontend/backend eşleşmesini kontrol et.
- Frontend değişikliğinde lint + test + production build.
- Worker değişikliğinde typecheck + unit test + local integration smoke + dry-run.
- Production D1 write smoke testi yapma.

## Deploy standardı

- Kaynak hazır olmak, canlıya çıkmak değildir; normal iş isteği aşağıdaki ön yetki kuralına göre release tamamlanana kadar sürer.
- Kullanıcı normal bir repo/kod işini `yap/düzelt/bitir/uygula/hallet/toparla` şeklinde verdiyse ve `önce yorumla/önizleme/canlıya alma` demediyse ayrıca deploy onayı isteme; güvenli kod değişikliğini canonical GitHub/Cloudflare hattında tamamla.
- **Tek canonical production yayın sözleşmesi:** `DOCS/KY_ERP_CANLIYA_ALMA_CANONICAL_2026-09-06.md` ve onu tamamlayan `DOCS/KY_ERP_CHAT_GITHUB_CLOUDFLARE_ANA_KURAL_2026-09-27.md`.
- **Canonical production yayın yolu Cloudflare Git Integration'dır.**
- Normal release akışı risk seviyesine göre doğrudan düşük-risk fast path veya feature branch -> test/build -> PR -> otomatik güvenli merge -> production branch -> Cloudflare -> canlı smoke şeklindedir.
- Frontend: `codex/model-uretim-kontrol-merkezi-final` -> Cloudflare Pages `ky-erp-frontend`.
- Worker: `codex/model-uretim-kontrol-merkezi-final` -> Cloudflare Workers Builds `ky-erp-api`.
- Frontend Cloudflare build kapısı `npm run test && npm run build` olmalıdır; gate fail ise yeni frontend canlıya çıkmaz.
- Worker build kapısı `npm run typecheck && npm test && npm run build`; deploy `npm run deploy`. Build kapısı fail ise Worker deploy edilmez ve release tamam sayılmaz.
- **Normal canlıya almada kullanıcıdan PowerShell, Cloudflare tokenı, manuel Pages deployu veya manuel Worker build/deploy isteme.**
- Manuel PowerShell/Cloudflare API müdahalesi yalnız Git Integration arızası, tetiklenmeme teşhisi veya kontrollü incident/recovery içindir.
- Otomatik Worker build fail olursa manuel deploy ile bypass etme: Cloudflare build logunu oku, kök nedeni feature branch'te düzelt, regression testi ekle/güncelle, production'a normal merge et ve yeni otomatik buildi bekle.
- Pages success + Worker fail = **kısmi/başarısız release**; ikisi ve canlı smoke tamamlanmadan `canlı tamam` denmez.
- Production branch paralel sohbet nedeniyle ilerlerse eski SHA körlemesine deploy edilmez; güncel HEAD doğrulanır ve ilgili değişikliğin yeni HEAD'de bulunduğu teyit edilir.
- **Production deploy için GitHub Actions otomatik ikinci yayın hattı olarak kullanılmaz.** Deploy workflow'ları varsayılan olarak manual-only (`workflow_dispatch`) tutulur; tek istisna deploy yapmayan read-only smoke/audit kontrolüdür.
- `production-live-smoke.yml` yalnız `kyerp.net`, login, API ve KY Güvenlik canlı sağlığını doğrular; deploy yapamaz.
- Eski Windows BAT/direct deploy scriptleri canonical otomatik yayın yolu değildir; bakım/geri dönüş referansı olarak kalabilir.
- Feature/preview branch otomatik Cloudflare production deploy etmez.
- Production D1 reset yasaktır.
- Migration gerekiyorsa normal Git auto-deploy'dan ayrı güvenlik kapısı uygulanır: remote D1 full backup -> readiness -> hedefli/additive migration -> schema doğrulaması -> deploy; bu güvenlik kapısı normal kod deploy ön yetkisinin dışındadır.
- Secret/token değeri repoya, loga veya dokümana yazılmaz.
- Deploy sonrası API health, auth contract, CORS ve frontend asset doğrulaması yapılmadan başarılı denmez.
- Ayrıntılı Cloudflare/AI kaynağı: `DOCS/KY_ERP_CLOUDFLARE_PRO_AI_YAYIN_KAYNAGI_2026-09-04.md`.
- Bildirim Merkezi kaynağı: `DOCS/KY_ERP_CANLI_YAYIN_BILDIRIM_KAYNAGI_2026-09-06.md`.

## İş bitiş raporu

Her değişiklik sonunda şunları raporla:

- kök neden,
- değişen dosyalar,
- çalıştırılan testler,
- GitHub commit/PR/merge durumu,
- deploy durumu,
- canlı doğrulama durumu,
- son commit SHA.


## GitHub maliyet ve Actions ana kuralı — 04.10.2026

Bu kural KY ERP üzerinde çalışan tüm AI ajanları, ChatGPT/Codex sohbetleri ve GitHub otomasyonları için zorunludur.

- **16.11.2026 kullanıcı onaylı istisna:** GitHub Actions tüm depoların paylaştığı **5 USD/ay ek ölçülen kullanım bütçesine** sahiptir; bütçe dolunca kullanım durur. Codespaces/Kod Alanları, Packages/Paketler, Git LFS ve AI Credits bütçeleri **0 USD** kalır. Önceki genel 0 USD cümlesi Actions yönünden tarihîdir. Yeni limit/abonelik açma ve bütçe artırma için ayrı kullanıcı onayı gerekir.
- **Copilot Free** varsayılandır. Kullanıcı açıkça istemedikçe Copilot Pro/Pro+ veya başka ücretli GitHub servisi açılmaz, yükseltilmez ve ödeme yeniden denenmez.
- Yeni GitHub Actions workflow oluşturma varsayılanı `workflow_dispatch` (manuel) olmalıdır. Otomatik `push`, `schedule` veya geniş kapsamlı `pull_request` tetikleyicisi ancak zorunluysa ve mevcut canonical kontrol akışında çözülemiyorsa eklenir.
- Otomatik CI için **tek canonical kapı** kullanılır: frontend + Worker temel kontrolü. Aynı işi yapan ikinci/üçüncü workflow oluşturulmaz.
- Windows hosted runner yalnız gerçekten Windows/PDKS/native derleme zorunluysa kullanılır; bu işler varsayılan olarak manuel çalıştırılır. Normal web/Worker kontrollerinde Ubuntu tercih edilir.
- Production deploy, D1 migration, canlı smoke ve benzeri pahalı/etkili işler genel kod push'unda otomatik koşturulmaz; açık release tetikleyicisi veya manuel dispatch kullanılır.
- Bir workflow kendi branch'ine commit/push atarak kendisini yeniden tetikleyen döngü oluşturamaz.
- Tüm otomatik workflow'larda uygun `paths` filtresi ve `concurrency.cancel-in-progress: true` kullanılır. Eski koşu tamamlanmadan yeni aynı iş geldiyse eski koşu iptal edilir.
- Artifact/log saklama süresi varsayılan **3 gün**; özel gerekçe yoksa 7/14/30 gün kullanılmaz.
- Her yeni sohbet/ajan GitHub workflow değiştirmeden önce bu bölümü kontrol eder; maliyeti artıracak bir değişiklik kullanıcı açıkça onaylamadıkça yapılmaz.


## Remote Desktop Commander kullanım ana kuralı — 04.10.2026

Bu kural KY ERP üzerinde çalışan tüm ChatGPT/AI ajanları ve yeni sohbetler için zorunludur. Amaç Remote MCP çağrı sayısını ve aylık kota tüketimini minimumda tutmaktır.

### Varsayılan: Remote Desktop KULLANMA

Remote Desktop yalnız aşağıdaki işler için kullanılır:
- Windows/Photoshop/Illustrator/PDKS Desktop gibi gerçekten yerel makineye bağlı uygulamalar.
- Yerel klasör, cihaz, yazıcı, dongle, sürücü, servis veya yalnız o PC'de bulunan dosya/ayar kontrolü.
- GitHub'da olmayan binary/yerel entegrasyon testi.

Şunlar için Remote Desktop kullanılmaz:
- GitHub repo/kod/dosya okuma-yazma; GitHub connector kullanılır.
- Cloudflare/public web kontrolü; uygun web/connector kullanılır.
- Chat içindeki dosya analizi; Files/Python/container kullanılır.
- Aynı bilgiyi başka bir mevcut araçtan alabiliyorsak Remote açılmaz.

### Çağrı tasarruf standardı

1. **Tek iş = mümkünse tek Remote oturumu / tek komut.** Bir işi 20 küçük komuta bölme.
2. `start_process` içinde mümkün olduğunca bütün PowerShell kontrollerini tek scriptte topla ve sonucu tek seferde döndür.
3. `read_process_output` ile sürekli polling yapma. Komut 3 saniyede bitebiliyorsa tek çağrıda bitir; uzun işte yalnız gerçekten gerektiğinde tekrar oku.
4. Birden fazla dosya okunacaksa tek tek `read_file` yerine `read_multiple_files` veya tek PowerShell komutu kullan.
5. Aynı klasörü/dosyayı tekrar tekrar listeleme/okuma. Önce hedefi belirle, sonra tek geçiş yap.
6. Değişikliklerde onlarca `edit_block` yerine mümkünse dosyayı bir kez okuyup tek güncellemede yaz.
7. Durum kontrolü için aynı komutu peş peşe çağırma. Sonuç değişmediyse tekrar sorgulama.
8. Yerel aramada önce tek geniş arama, sonra yalnız gerekli sonucu daralt; gereksiz recursive tekrarlar yapma.
9. Remote üzerinden ekran görüntüsü/GUI otomasyonu mevcut araç setinde yoksa bunu telafi etmek için gereksiz terminal döngüsü kurma.
10. İş bitince ek "emin olma" kontrollerini zincirleme yapma; kritik işlemlerde yalnız 1 doğrulama yeterlidir.

### Çağrı bütçesi

- Basit yerel kontrol: hedef **1–3 Remote çağrısı**.
- Orta seviye yerel düzeltme: hedef **en fazla 5–8 Remote çağrısı**.
- Büyük yerel operasyon: önce planla; **10 çağrıyı aşacaksa** çağrıları batch edecek script/tek komut oluştur. 10 üzeri ancak teknik olarak zorunluysa yapılır.
- Normal repo/web/Cloudflare işleri için hedef **0 Remote çağrısı**.

### Yasak davranışlar

- Her küçük adımda `start_process` + `read_process_output` döngüsü kurma.
- Aynı dosyayı art arda tekrar tekrar okuma.
- Aynı işlemi doğrulamak için farklı araçlarla üç-dört kez aynı kontrolü yapma.
- Remote Desktop'ı sadece "hazır bağlı" olduğu için kullanma.
- Kullanıcının kotasını hızla tüketen deneme-yanılma döngülerine girme.

### Öncelik sırası

1. GitHub / ilgili connector
2. Files / container / Python
3. Web / diğer uygun araç
4. **Yalnız yerel zorunluluk varsa Remote Desktop Commander**

Bu kural maliyet/kota koruma kuralıdır ve performans/kolaylık gerekçesiyle atlanamaz.

## KY Control Hub / DESEN — ChatGPT kalıcı erişim kuralı (15.10.2026)

- Kullanıcı, mevcut DESEN uzaktan kontrol köprüsünün **tüm KY ERP / PC PDKS sohbetlerinde** yeniden kurulum yapılmadan değerlendirilmesini istiyor.
- Önce `DOCS/KY_CHATGPT_DESEN_ERISIM_KURALI.md` dosyasını oku; özel komut/sonuç protokolü `cetin60kaya-lgtm/kyerp` **özel** deposunun `CONTROL/KY_CHAT_BRIDGE_AGENT_RULES.md` dosyasındadır.
- Yalnız kullanıcı açıkça DESEN üzerinde işlem isterse, o sohbette GitHub bağlayıcısının özel depo erişimini doğrula ve en az yetkiyle hareket et. Komut/sonuç için eşleşen kimlik ve gerçek Windows yanıtı olmadan başarı iddia etme. Güvenlik araçlarının engellerini aşma.
- 15 Ekim saha kanıtları: DESEN durum, fare hareketi, 840×472 gerçek ekran görüntüsü, yerel Hub açma **PASS**. Fare tıklama ve klavye kontrolünün canlı kabulü henüz yapılmadı. Yerelde düzeltilen ekran boyutlandırma kodunu kurulumla geri alma.
- GitHub PAT/DPAPI anahtarını, kişisel/maaş/banka verisini veya ekran görüntüsü içeriğini açık repoya koyma. Özel GitHub issue bile kalıcı kayıt olduğundan yalnız hassas olmayan işlem/ekran için kullanılır.
- Remote Desktop Commander'ın kullanım kotası sıfır olduğunda mevcut köprü varken ücretli araca yönlendirme veya sahte yerel fare testi isteme. GitHub erişimi yoksa bunu açıkça söyle.
- Bu bir depo/ajan kuralıdır; ChatGPT platformunun global sistem kurallarını kendi başına güncellemez.
