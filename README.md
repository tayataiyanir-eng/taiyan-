# TAYA — خدمات تعمیر موبایل

نسخه آماده برای استقرار روی سرور و دامنه.

## پیش‌نیاز

- Node.js نسخه ۲۴ یا بالاتر
- دامنه (مثلاً taya.ir)
- یک سرور لینوکس (VPS) با دسترسی root یا sudo (پیشنهاد: Ubuntu 22.04 یا 24.04)

---

## اجرای محلی (تست)

```bash
cp .env.example .env
# فایل .env را ویرایش کنید و شماره و رمز ادمین را بگذارید

npm run init-db
npm start
```

مرورگر: http://localhost:3000

حساب ادمین (از روی `.env`):
- موبایل: همان `ADMIN_PHONE`
- رمز: همان `ADMIN_PASSWORD` (حداقل ۱۰ کاراکتر)

---

## استقرار روی دامنه (قدم به قدم)

### ۱. خرید دامنه و VPS

1. دامنه بخرید (مثلاً از nic.ir یا شرکت‌های خارجی).
2. یک VPS بگیرید (Hetzner، DigitalOcean، Contabo، یا هر ارائه‌دهنده ایرانی/خارجی).
   - حداقل: ۱ هسته، ۱ گیگ رم، ۲۰ گیگ دیسک کافی است.
3. در پنل دامنه، یک رکورد **A** بسازید:
   - Name: `@` (یا خالی)
   - Value: آی‌پی عمومی سرور شما
   - اگر ساب‌دامین می‌خواهید (مثلاً `www`): یک A دیگر برای `www` هم بگذارید.

صبر کنید تا DNS پخش شود (معمولاً چند دقیقه تا چند ساعت).

### ۲. اتصال به سرور

```bash
ssh root@IP_SERVER
```

### ۳. نصب Node.js ۲۴

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
apt update
apt install -y nodejs nginx certbot python3-certbot-nginx
node -v   # باید v24.x نشان دهد
```

### ۴. ساخت کاربر و پوشه پروژه

```bash
adduser --disabled-password --gecos "" taya
mkdir -p /var/www/taya /var/lib/taya/uploads
chown -R taya:taya /var/www/taya /var/lib/taya
```

فایل‌های پروژه را آپلود کنید (با `scp` یا `rsync` یا Git):

```bash
# از کامپیوتر خودتان:
scp -r TAYA-test/* root@IP_SERVER:/var/www/taya/
```

یا اگر Git دارید:

```bash
# روی سرور
su - taya
cd /var/www/taya
# git clone ...
```

### ۵. تنظیم محیط و دیتابیس

```bash
su - taya
cd /var/www/taya
cp .env.example .env
nano .env
```

محتوای پیشنهادی `.env`:

```
ADMIN_PHONE=0912xxxxxxx
ADMIN_PASSWORD=یک_رمز_قوی_حداقل_۱۰_کاراکتر
PORT=3000
NODE_ENV=production
DB_FILE=/var/lib/taya/taya.db
UPLOADS=/var/lib/taya/uploads
```

سپس:

```bash
npm run init-db
```

### ۶. اجرای دائمی با PM2

```bash
# هنوز با کاربر taya
npm install -g pm2
pm2 start server.js --name taya --env-file .env
pm2 save
pm2 startup
# دستوری که pm2 می‌دهد را با کاربر root اجرا کنید
```

بررسی:

```bash
pm2 status
curl http://127.0.0.1:3000
```

### ۷. تنظیم Nginx (پروکسی معکوس)

با کاربر root:

```bash
nano /etc/nginx/sites-available/taya
```

محتوا (دامنه خودتان را جایگزین کنید):

```nginx
server {
    listen 80;
    server_name taya.ir www.taya.ir;

    client_max_body_size 5M;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

فعال‌سازی:

```bash
ln -s /etc/nginx/sites-available/taya /etc/nginx/sites-enabled/
nginx -t
systemctl reload nginx
```

### ۸. گواهی SSL رایگان (HTTPS)

```bash
certbot --nginx -d taya.ir -d www.taya.ir
```

دستورات را دنبال کنید. Certbot خودش Nginx را برای HTTPS تنظیم می‌کند و تمدید خودکار می‌گذارد.

### ۹. فایروال (اختیاری ولی توصیه‌شده)

```bash
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw enable
```

### ۱۰. تست نهایی

- برو به `https://دامنه-شما`
- ثبت‌نام کن، سفارش بگذار، با حساب ادمین وضعیت را عوض کن.

---

## دستورات مفید بعد از استقرار

```bash
pm2 logs taya          # لاگ‌ها
pm2 restart taya       # ری‌استارت
pm2 stop taya
```

آپدیت کد:

```bash
# فایل‌های جدید را کپی کنید، سپس:
pm2 restart taya
```

---

## امنیت و نکات

- رمز ادمین را قوی بگذارید (حداقل ۱۰ کاراکتر).
- فایل `.env` را هرگز در Git نگذارید (در `.gitignore` هست).
- پوشه `storage` و دیتابیس را بک‌آپ بگیرید.
- پورت ۳۰۰۰ فقط از localhost در دسترس است؛ از بیرون فقط از طریق Nginx (پورت ۸۰/۴۴۳) باز است.

---

## جریان آزمایش سریع

1. ثبت سفارش
2. ثبت‌نام (نام + موبایل ۱۱ رقمی ۰۹... + رمز حداقل ۸ کاراکتر)
3. پر کردن فرم و ثبت
4. پیگیری سفارش
5. ورود ادمین به `/admin` و تغییر وضعیت
