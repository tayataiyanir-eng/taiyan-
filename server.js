const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const d = require('./src/database/db');
const v = require('./src/views');

const db = d.open();
const UPLOADS = process.env.UPLOADS || path.join(__dirname, 'storage/uploads');
fs.mkdirSync(UPLOADS, { recursive: true });
const seed = db.prepare('INSERT OR IGNORE INTO settings VALUES(?,?)');
for (const [k, val] of Object.entries({ phone: '09193205070', whatsapp: '989193205070', hours: 'ساعت کار: ۱۰ صبح تا ۸ شب', address: '' })) seed.run(k, val);
const PAGES = { '/': ['index', 'خانه'], '/services': ['services', 'خدمات'], '/order': ['order', 'ثبت سفارش'], '/tracking': ['tracking', 'پیگیری'],
  '/about': ['about', 'درباره ما'], '/contact': ['contact', 'تماس'], '/admin': ['admin', 'مدیریت'] };
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const digits = s => s.replace(/[۰-۹]/g, c => '۰۱۲۳۴۵۶۷۸۹'.indexOf(c));

function page(url, { note = '', content = '' } = {}) {
  const [file, title] = PAGES[url];
  const s = Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map(r => [r.key, v.esc(r.value)]));
  const contact = ['/order', '/tracking', '/admin'].includes(url) ? '' :
    `<br><a href="tel:${s.phone}" dir="ltr">${s.phone}</a> | <a href="https://wa.me/${s.whatsapp}">واتساپ</a><br>${s.hours}<br>${s.address}`;
  return read('views/layout.html').replace('{{body}}', read(`public/${file}.html`)).replace('{{title}}', title)
    .replace(`href="${url}"`, `href="${url}" aria-current="page"`).replace('{{contact}}', () => contact)
    .replace('{{note}}', () => v.esc(note)).replace('{{content}}', () => content);
}
function send(res, status, body, type = 'text/html; charset=utf-8') {
  res.writeHead(status, { 'content-type': type, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store',
    'content-security-policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; form-action 'self'; frame-ancestors 'none'" });
  res.end(body);
}
const redirect = (res, location, headers = {}) => { res.writeHead(303, { location, ...headers }); res.end(); };
const hits = new Map(); // ۵ تلاش در ۱۰ دقیقه
function limited(key) {
  const now = Date.now(), list = (hits.get(key) || []).filter(t => now - t < 600000);
  hits.set(key, [...list, now]);
  return list.length >= 5;
}
const cookie = (value, age) => ({ 'set-cookie': `sid=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}` });
const token = req => sha(/(?:^|; )sid=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1] || '');
const session = req => db.prepare(`SELECT s.csrf, u.id, u.role, c.id customer FROM sessions s JOIN users u ON u.id=s.user_id
  LEFT JOIN customers c ON c.user_id=u.id WHERE s.token=? AND s.expires>? AND u.active=1`).get(token(req), Date.now());
function signIn(res, userId, next) {
  const sid = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(sha(sid), userId, crypto.randomBytes(16).toString('hex'), Date.now() + 6048e5);
  redirect(res, next, cookie(sid, 604800));
}
const orders = (where = '', ...args) => db.prepare(`SELECT o.*, d.brand, d.model, c.name, c.phone, x.address FROM orders o
  JOIN devices d ON d.id=o.device_id JOIN customers c ON c.id=d.customer_id
  LEFT JOIN deliveries x ON x.order_id=o.id AND x.kind='pickup' ${where} ORDER BY o.id DESC`).all(...args).map(o => ({ ...o,
  history: db.prepare('SELECT status,at FROM order_history WHERE order_id=? ORDER BY id').all(o.id),
  files: db.prepare('SELECT id FROM order_files WHERE order_id=?').all(o.id) }));
const imageType = b => b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : b.subarray(0, 4).toString('hex') === '89504e47' ? 'png' : b.subarray(8, 12).toString() === 'WEBP' ? 'webp' : null;

async function readForm(req) {
  const parts = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > 4e6) throw new Error('big'); parts.push(chunk); }
  return new Response(Buffer.concat(parts), { headers: { 'content-type': req.headers['content-type'] || '' } }).formData();
}

async function post(req, res, url) {
  const f = await readForm(req);
  const get = k => String(f.get(k) ?? '').trim();
  const phone = digits(get('phone')), ip = req.socket.remoteAddress;
  if (url === '/contact') {
    const show = (note, code) => send(res, code, page(url, { note }));
    if (limited(url + ip)) return show('تعداد پیام زیاد است؛ کمی بعد تلاش کنید.', 429);
    if (!get('name') || get('name').length > 80 || !get('body') || get('body').length > 1000 || !/^09\d{9}$/.test(phone))
      return show('نام، موبایل ۱۱ رقمی و پیام را درست وارد کنید.', 400);
    db.prepare('INSERT INTO messages(name,phone,body) VALUES(?,?,?)').run(get('name'), phone, get('body'));
    return redirect(res, '/contact?sent=1');
  }
  if (url === '/register' || url === '/login') {
    const next = ['/order', '/tracking', '/admin'].includes(get('next')) ? get('next') : '/order';
    const password = String(f.get('password') ?? '');
    const show = (note, code = 400) => send(res, code, page(next, { note, content: next === '/admin' ? v.loginForm(next) : v.authForms(next) }));
    if (limited(url + ip)) return show('تلاش زیاد است؛ کمی بعد دوباره امتحان کنید.', 429);
    const user = db.prepare('SELECT * FROM users WHERE phone=?').get(phone);
    if (url === '/login') return user?.active && d.checkPassword(password, user.password_hash) ? signIn(res, user.id, next) : show('موبایل یا رمز نادرست است.');
    if (!get('name') || !/^09\d{9}$/.test(phone) || password.length < 8 || password.length > 100) return show('اطلاعات را کامل و درست وارد کنید.');
    if (user) return show('این شماره قبلاً ثبت‌نام کرده است؛ وارد شوید.');
    const id = d.tx(db, () => {
      const userId = db.prepare("INSERT INTO users(phone,password_hash,role) VALUES(?,?,'customer')").run(phone, d.hashPassword(password)).lastInsertRowid;
      db.prepare('INSERT INTO customers(user_id,name,phone) VALUES(?,?,?)').run(userId, get('name').slice(0, 80), phone);
      return userId;
    });
    return signIn(res, id, next);
  }
  const s = session(req);
  if (!s || get('csrf') !== s.csrf) return send(res, 403, 'دسترسی مجاز نیست');
  if (url === '/logout') {
    db.prepare('DELETE FROM sessions WHERE token=?').run(token(req));
    return redirect(res, '/', cookie('', 0));
  }
  if (url === '/order' && s.customer) {
    const show = note => send(res, 400, page(url, { note, content: v.orderForm(s.csrf) }));
    const brand = get('brand').slice(0, 30), model = get('model').slice(0, 60), receive = get('receive'), address = get('address').slice(0, 300);
    const problem = get('kind').slice(0, 40) + (get('note') ? ' — ' + get('note').slice(0, 500) : '');
    if (!brand || !model || !get('kind') || !['home', 'in_person'].includes(receive) || !['online', 'on_delivery'].includes(get('pay'))) return show('فرم را کامل کنید.');
    if (receive === 'home' && !address) return show('برای دریافت از منزل، آدرس لازم است.');
    const file = f.get('photo');
    let image, type;
    if (file?.size) {
      image = Buffer.from(await file.arrayBuffer()); type = imageType(image);
      if (!type || image.length > 3e6) return show('عکس باید JPG، PNG یا WEBP و تا ۳ مگابایت باشد.');
    }
    const same = db.prepare(`SELECT 1 FROM orders o JOIN devices d ON d.id=o.device_id WHERE d.customer_id=? AND d.brand=? AND d.model=? AND o.problem=? AND o.created_at>datetime('now','-5 minutes')`).get(s.customer, brand, model, problem);
    if (same) return redirect(res, '/tracking');
    d.tx(db, () => {
      const device = db.prepare('INSERT INTO devices(customer_id,brand,model,color,imei) VALUES(?,?,?,?,?)').run(s.customer, brand, model, get('color').slice(0, 30), get('imei').slice(0, 17)).lastInsertRowid;
      const order = db.prepare('INSERT INTO orders(code,device_id,problem,receive_method,pay_method) VALUES(?,?,?,?,?)').run(d.nextCode(db), device, problem, receive, get('pay')).lastInsertRowid;
      db.prepare('INSERT INTO order_history(order_id,status,user_id) VALUES(?,1,?)').run(order, s.id);
      if (receive === 'home') db.prepare("INSERT INTO deliveries(order_id,kind,address) VALUES(?,'pickup',?)").run(order, address);
      if (image) {
        const name = crypto.randomUUID() + '.' + type;
        fs.writeFileSync(path.join(UPLOADS, name), image);
        db.prepare('INSERT INTO order_files(order_id,path) VALUES(?,?)').run(order, name);
      }
    });
    return redirect(res, '/tracking?new=1');
  }
  if (url === '/admin/status' && s.role === 'admin') {
    const id = Number(get('id')), status = Number(get('status'));
    if (!Number.isInteger(id) || id < 1 || !Number.isInteger(status) || status < 1 || status > 10)
      return redirect(res, '/admin');
    const exists = db.prepare('SELECT 1 FROM orders WHERE id=?').get(id);
    if (!exists) return redirect(res, '/admin');
    d.tx(db, () => {
      db.prepare('UPDATE orders SET status=? WHERE id=?').run(status, id);
      db.prepare('INSERT INTO order_history(order_id,status,user_id) VALUES(?,?,?)').run(id, status, s.id);
      db.prepare("INSERT INTO audit_logs(user_id,action,detail) VALUES(?,'status',?)").run(s.id, `${id}:${status}`);
    });
    return redirect(res, '/admin');
  }
  send(res, 403, 'دسترسی مجاز نیست');
}

function get(req, res, url) {
  const p = url.pathname;
  if (p === '/css/style.css') return send(res, 200, read('public/css/style.css'), 'text/css');
  const s = session(req);
  if (p === '/admin/file') {
    const row = s?.role === 'admin' && db.prepare('SELECT path FROM order_files WHERE id=?').get(Number(url.searchParams.get('id')));
    return row ? send(res, 200, fs.readFileSync(path.join(UPLOADS, row.path)), 'image/' + row.path.split('.')[1].replace('jpg', 'jpeg')) : send(res, 404, 'پیدا نشد');
  }
  if (!Object.hasOwn(PAGES, p)) return send(res, 404, 'صفحه پیدا نشد');
  let content = '';
  if (p === '/order') content = s?.customer ? v.orderForm(s.csrf) : v.authForms(p);
  if (p === '/tracking') content = s?.customer ? (orders('WHERE c.id=?', s.customer).map(v.orderCard).join('') || '<p>هنوز سفارشی ندارید.</p>') + v.logoutForm(s.csrf) : v.authForms(p);
  if (p === '/admin') content = s?.role === 'admin' ? (orders().map(o => v.adminCard(o, s.csrf)).join('') || '<p>سفارشی نیست.</p>') + v.logoutForm(s.csrf) : v.loginForm(p);
  const note = url.searchParams.has('sent') ? 'پیام شما ثبت شد.' : url.searchParams.has('new') ? 'سفارش شما ثبت شد.' : '';
  send(res, 200, page(p, { note, content }));
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET') return get(req, res, url);
    if (req.method === 'POST') return await post(req, res, url.pathname);
    send(res, 405, '');
  } catch (e) {
    console.error(e.message);
    if (!res.headersSent) send(res, 400, 'درخواست نادرست است');
  }
});
module.exports = { server, db };
if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '127.0.0.1';
  server.listen(port, host, () => console.log(`TAYA running on http://${host}:${port}`));
}
