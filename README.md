# Adakan ERP Lite

Adakan ERP Lite, CRM + ERP + finans modullerini tek panelde birlestiren Next.js ve Hono tabanli bir uygulamadir. Bu repo demo gorunumunden cikmis, canli API ve PostgreSQL uzerinden calisan cekirdek urun iskeletini icerir.

## Teknoloji

- Next.js 16 + React 19
- Hono API
- Drizzle ORM
- PostgreSQL / Neon
- TypeScript

## Moduller

- CRM: leads, musteriler, firmalar, anlasmalar, gorevler
- ERP: urunler, stok, teklifler, faturalar, satin alma
- Finans: kasa-banka, cari hesaplar, raporlar, ayarlar

## Kurulum

### 1. Bagimliliklari Yukle

```bash
pnpm install
```

Alternatif olarak:

```bash
npm install
```

### 2. Ortam Degiskenleri

```bash
copy .env.example .env
```

`.env` icinde en az su alanlari doldurun:

- `DATABASE_URL`
- `JWT_SECRET`
- `REDIS_URL`
- `UPSTASH_REDIS_REST_URL`
- `UPSTASH_REDIS_REST_TOKEN`
- `SMTP_HOST`
- `SMTP_PORT`
- `SMTP_USER`
- `SMTP_PASS`
- `SMTP_FROM`

`DATABASE_URL` format ornegi:

```bash
postgresql://user:pass@host:5432/erplite
```

### 3. Veritabani

```bash
pnpm drizzle-kit migrate
pnpm tsx --env-file=.env server/db/seed.ts
```

Repo scriptleriyle ayni islemler:

```bash
npm run db:migrate
npm run db:seed
```

### 4. Gelistirme

Iki terminal kullanin:

```bash
pnpm dev
```

```bash
pnpm tsx --env-file=.env watch server/index.ts
```

Repo scriptleriyle:

```bash
npm run dev
npm run dev:api:watch
```

### Oturum ve üretim ayarları

API ve web için APP_ORIGIN değerine tarayıcıdaki tam adresi protokol ve varsa port ile yazın. Sonda eğik çizgi kullanmayın. Üretimde NODE_ENV=production ve en az 32 karakterlik özel, rastgele bir JWT_SECRET gerekir. Örnek anahtar kabul edilmez. Geçişten sonra eski oturumlar yeniden giriş gerektirir.

Üretimde varsayılan demo parolası engellenir. ALLOW_DEMO_LOGIN yalnızca izole tanıtım ortamlarında 1 yapılabilir. Yeni kullanıcı ve parola değişikliği için 12–256 karakter gerekir. SEED_PASSWORD sadece yeni kurulumdaki örnek kullanıcıları etkiler. Seed verileri silerek yeniden oluşturur. Mevcut hesapların parolalarını değiştirmek için seed çalıştırmayın.

Ürün, depo, finans hesabı, satın alma ve fatura yazma işlemleri admin veya manager rolü gerektirir. Oturum kapatma ve parola değişikliği erişimi sonlandırır. WebSocket oturumları 30 saniyede bir yeniden kontrol edilir.

Desteklenen roller `admin`, `manager` ve `sales`. Eski `staff` hesaplarına geçiş öncesinde uygun rol atanmalıdır. Rol veya aktiflik değişikliği eski oturumları kapatır. Yönetici kendi hesabını devre dışı bırakamaz ve kendi yetkisini düşüremez. Yetki değişikliği için başka bir yönetici gerekir.

İşletme veya kullanıcı değişiminde tarayıcı önbelleği temizlenir. Sunucu çıkışı doğrulayamazsa uygulama verileri gizler ve giriş ekranında **Çıkışı tekrar dene** seçeneğini sunar. Bağlantı geri geldiğinde çıkışı doğrulayın. Başarısız çıkış sunucudaki oturumu açık bırakabilir.

Üretimde web adresi HTTPS olmalıdır. Yerel denemelerde `http://localhost:3000` ve HTTP üzerinden yerel döngü adresleri desteklenir. Docker Compose API portunu yalnızca `127.0.0.1:3001` üzerinde açar. Dış erişim için ters vekil sunucuda web trafiğini 3000 portuna ve `/ws` WebSocket bağlantılarını 3001 portuna yönlendirin.

`TRUST_PROXY=0` varsayılan ayardır. Yalnızca web ve API portlarına doğrudan dış erişim kapalıysa ve güvenilir vekil sunucu gelen `X-Real-IP` başlığını istemcinin gerçek IP adresiyle değiştiriyorsa iki serviste de `TRUST_PROXY=1` kullanın. Next.js bu tek adresi API'ye iletir. Aksi halde aynı vekil üzerinden gelen giriş denemeleri ortak limiti kullanır. Veri istekleri, oturum kontrolü ve çıkış için doğrulanmış kullanıcı başına ayrı ayrı dakikada 60 istek sınırı uygulanır. Giriş ve oturum yenileme için kaynak adres başına ayrı ayrı 15 dakikada 5 deneme sınırı vardır.

### Stok ve belge kuralları

- Fatura taslağı, ürünün miktarını ilk oluşturulan aktif depodan ayırır. Aynı anda açılan depolarda en küçük depo kimliği kullanılır. Aynı ürünün satırları toplanır. İptal veya taslağın silinmesi ayrılan stoğu iade eder.
- Tekliften fatura oluşturmak için **Faturaya Çevir** işlemini kullanın. Tekrarlanan istek mevcut fatura numarasını döndürür. Gönderilmiş veya vadesi geçmiş faturanın tahsilatı tek kez kaydedilir ve bağlı işlem finans listesinden bağımsız silinemez.
- Depolar arası transfer tek işlemde kaydedilir. Satın alma teslim miktarı o satırın o ana kadar teslim alınan toplamıdır. Aynı teslim miktarının tekrar kaydedilmesi yeni stok oluşturmaz.
- Cari hesap ancak bakiyesi sıfırsa ve açık veya taslak faturası yoksa kapatılabilir. Kapalı hesaba yeni belge veya finans hareketi bağlanamaz.

### Yerel test hesapları

- `admin@demo.com / demo123`
- `satis@demo.com / demo123`

## Ortam Degiskenleri

- `DATABASE_URL`: PostgreSQL baglanti adresi
- `JWT_SECRET`: auth token imzalama anahtari
- `PORT`: Hono API portu
- `APP_ORIGIN`: Next.js frontend URL'i. CORS izinleri bu adres uzerinden verilir.
- `API_PROXY_TARGET`: Next.js proxy'nin yonlendirecegi Hono backend adresi.
- `REDIS_URL`: BullMQ ve cache katmani icin Redis baglanti adresi.
- `NEXT_PUBLIC_WS_URL`: frontend realtime baglantisi icin WebSocket adresi. Ornek: `ws://127.0.0.1:3001`
- `UPSTASH_REDIS_REST_*`: rate limiting icin serverless Redis bilgileri.
- `SMTP_*`: bildirim e-postalari icin SMTP ayarlari

## Kalite Kontrolleri

```bash
npm run lint
npm run build
npm run build:api
npm run test
npm run test:coverage
```

## Notlar

- Frontend istekleri `/api` uzerinden Next proxy ile backend'e gider.
- Auth cookie tabanli calisir ve demo ile cekirdek urun ayni kod tabanini kullanir.
- `server/dist` build ciktilari artik git'te tutulmaz; kaynak kod `server/` altindadir.
- `vitest` konfiguru Windows ve CI ortaminda `server/dist` klasorunu dislar, coverage esigini %70 olarak uygular.
- Playwright iskeleti `e2e/` altindadir ve varsayilan olarak `PLAYWRIGHT_BASE_URL` ya da `http://127.0.0.1:3000` kullanir.

## Excel, barkod ve raporlar

- **Ürünler** ekranında yönetici rolüyle **İçe aktar** düğmesinden boş şablonu indirin. İlk sayfada en fazla 500 satır ve 3 MB desteklenir. Birim, ürün, SKU ve tutar alanları zorunludur. Barkodu metin, fiyatları ve miktarları sayı olarak kaydedin. Tekrarlı barkod veya SKU tüm işlemi durdurur. Yalnızca yeni kart oluşturulur. Başlangıç stoğu sıfırdır. Ürün dışa aktarımındaki kategori, durum ve stok sütunları bilgi amaçlıdır.
- **Faturalar** ekranındaki Excel çıktısı arama ve durum filtresini izler. **Ürünler** ekranındaki çıktı tüm ürünleri kapsar.
- **Stok** ekranında **Barkod okut** seçeneği klavye gibi çalışan USB okuyucuyu veya elle girişi destekler. Yönetici depo, yön ve miktarı kontrol edip kaydeder. Aktif ürünler arasında tekil barkod gerekir. Aynı depodaki yetersiz bakiye çıkışı engeller.
- **Raporlar** ekranında dönem, en son kayıt tarihine göre seçilir. **Kâr / zarar** sekmesi KDV hariç satışlardan eşleştirilebilen ürünlerin güncel maliyetini ve seçili TL giderlerini düşer. Maliyeti bilinmeyen satışları ayırır. Gider seçimleri bu görünüm için geçerlidir. Bu yönetim tahmini geçmiş maliyet değişimlerini ve vergi karşılıklarını içermez. **Nakit akışı** sekmesi TL hesaplarındaki giriş ve çıkışları işlem gününe göre gösterir. İki rapor da Excel formatında indirilebilir.

## Zamanlanmış işler

Hono API süreci çalışırken işler İstanbul saatine göre yürür. Kapalı geçen saatlerdeki görevler sonradan otomatik çalışmaz.

- 08.00 günlük ödeme özeti aynı işletmenin aktif yöneticilerine gider. SMTP_HOST, SMTP_PORT, SMTP_FROM ve gerektiğinde SMTP_USER ile SMTP_PASS ayarlanmalıdır. SMTP_HOST boşsa iletim yapılmaz. Müşteriye otomatik hatırlatma varsayılan olarak kapalıdır. CUSTOMER_REMINDERS=1 tüm aktif işletmeler için bu özelliği açar. Aktif cari hesabına bağlı açık faturalar için vadeden 3 gün önce, vade günü, 1 ve 7 gün sonra gönderilir. Başarılı gönderimler gün ve alıcı bazında kaydedilir.
- 02.00 uygulama verilerini sıkıştırılmış JSONL dosyasına yedekler. BACKUP_DIR belirtilmezse ./backups kullanılır. Boş değer görevi kapatır. Docker Compose kurulumunda /backups kalıcı birime bağlıdır. Dosyalar tüm işletmelerin verilerini ve parola özetlerini içerir. Erişimi sınırlayın. Disk alanını ve saklama süresini yönetin. Otomatik silme veya uzak sunucuya kopyalama yoktur.

### Yedek ve geri yükleme

1. Elle yedek almak için proje kökünde `npm run db:backup` çalıştırın. Yedek 22 uygulama tablosunu kapsar. Oturum yenileme kayıtları ve veritabanı şeması dahil değildir.
2. Ayrı bir boş PostgreSQL veritabanı oluşturun. Aynı uygulama sürümünün migration dosyalarını bu hedefte uygulayın. Seed çalıştırmayın.
3. RESTORE_DATABASE_URL değişkenine yalnızca yeni hedefin bağlantısını verin. DATABASE_URL kaynak olarak kalsın. `npm run db:restore -- ./backups/dosya.jsonl.gz` ile geri yükleyin. Hedefte uygulama verisi varsa işlem durur. Migration 0003 ile eklenen boş demo işletmesi işlem içinde değiştirilir. Hata olursa işlem geri alınır.
4. Hedefte kayıtları ve toplamları doğrulayın. Uygulamanın bağlantısı otomatik değişmez.

### İzole doğrulama

`npm run test:postgres` geçici bir PostgreSQL kümesi açar, migration ve örnek kayıtları uygular, API işlemlerini ve ayrı hedefe geri yüklemeyi kontrol eder. SMTP teslimatı test içinde taklit edilir. Windows x64 test bağımlılığı pakete dahildir. Diğer sistemlerde initdb ve pg_ctl komutlarını PATH üzerinde veya PG_BIN dizininde sağlayın.

Tarayıcı kontrolü için Chromium ve üretim derlemesi gerekir. `npx playwright install chromium`, `npm run build` ve `npm run test:postgres:browser` sırasıyla çalıştırılır. Test kendi yerel API ve web sunucularını başlatır. Tanımlı canlı veritabanı bağlantısı kullanılmaz. İki sekmeli işletme geçişini, satış rolü kısıtlarını, başarısız çıkıştan sonra tekrar denemeyi ve süresi bitmiş oturumun reddedilmesini de kontrol eder.
