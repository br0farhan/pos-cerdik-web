// Server POS Cerdik: API untuk aplikasi mobile + website dashboard.
// Tanpa dependency. Data disimpan di data/db.json.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { seed } = require('./seed');
const auth = require('./auth');
const tables = require('./tables');

const PORT = Number(process.env.PORT || 8787);
// HOST=127.0.0.1 membatasi akses hanya dari Mac ini (website + emulator).
const HOST = process.env.HOST || undefined;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 4 * 1024 * 1024;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const db = fs.existsSync(DB_FILE) ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) : seed();
auth.migrate(db);
db.tables = db.tables || [];

function save() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DB_FILE);
}
save();

// ---------- Pembaruan langsung ke website (Server-Sent Events) ----------
const clients = new Map(); // koneksi -> id pengguna
function changed(type) {
  save();
  for (const res of clients.keys()) res.write(`data: ${JSON.stringify({ type })}\n\n`);
}
setInterval(() => [...clients.keys()].forEach((res) => res.write(': ping\n\n')), 25000).unref();

// ---------- Util ----------
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, message, data = null) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ success: status < 300, message, data }));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, 'Data terlalu besar'));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Aplikasi mobile mengirim JSON atau multipart (form-data berisi teks).
async function parseBody(req) {
  const raw = (await readBody(req)).toString('utf8');
  if (!raw) return {};
  const type = req.headers['content-type'] || '';
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(type);
  if (boundary) {
    const fields = {};
    for (const part of raw.split('--' + (boundary[1] || boundary[2]))) {
      const match = /name="([^"]+)"[^\r\n]*\r\n(?:[^\r\n]+\r\n)*\r\n([\s\S]*)\r\n$/.exec(part);
      if (match) fields[match[1]] = match[2];
    }
    return fields;
  }
  if (type.includes('x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(raw));
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Format data tidak dikenali');
  }
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const text = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const day = (order) => String(order.transaction_at).slice(0, 10);
const now = () => Math.floor(Date.now() / 1000);

function between(query) {
  const start = query.get('start_dt');
  const end = query.get('end_dt');
  return db.orders
    .filter((o) => (!start || day(o) >= start) && (!end || day(o) <= end))
    .sort((a, b) => String(b.transaction_at).localeCompare(String(a.transaction_at)));
}

// ---------- Transaksi ----------
function saveOrder(input) {
  const id = text(input.local_app_id, 40);
  if (!id || !Array.isArray(input.details)) throw new HttpError(422, 'Transaksi tidak lengkap');
  const old = db.orders.find((o) => o.local_app_id === id);
  const order = {
    id,
    local_app_id: id,
    invoice_no: old?.invoice_no || `INV-${id}`,
    status: text(input.status, 20) || 'draft',
    order_type: text(input.order_type, 30),
    customer_name: text(input.customer_name, 80),
    table_no: num(input.table_no),
    // Asal pesanan QR dan nomor HP tidak dikirim ulang oleh kasir, jadi dipertahankan.
    source: old?.source || null,
    customer_phone: old?.customer_phone || null,
    pay_intent: old?.pay_intent || null,
    call_cashier_at: old?.call_cashier_at || null,
    tax_percentage: num(input.tax_percentage),
    discount_percentage: num(input.discount_percentage),
    service_percentage: num(input.service_percentage),
    transaction_at: text(input.transaction_at, 30),
    subtotal_amount: num(input.subtotal_amount),
    void_amount: num(input.void_amount),
    discount_amount: num(input.discount_amount),
    tax_amount: num(input.tax_amount),
    service_amount: num(input.service_amount),
    total_amount: num(input.total_amount),
    net_amount: num(input.net_amount),
    payment_method: input.payment_method ? text(input.payment_method, 20).toLowerCase() : null,
    paid_at: input.paid_at || null,
    paid_amount: num(input.paid_amount),
    payment_reference: input.payment_reference || null,
    return_amount: num(input.return_amount),
    notes: input.reason || input.notes || null,
    last_updated_at: now(),
    details: input.details.map((d, i) => ({
      id: `${id}-${i + 1}`,
      sale_id: id,
      product_id: text(d.product_id, 40),
      product_snapshot: {
        photo: text(d.product_snapshot?.photo, 500),
        name: text(d.product_snapshot?.name, 120),
        price: num(d.product_snapshot?.price),
      },
      qty: num(d.qty),
      subtotal: num(d.subtotal),
      notes: d.notes || null,
      is_void: Boolean(d.is_void),
      last_updated_at: now(),
    })),
  };
  if (old) db.orders[db.orders.indexOf(old)] = order;
  else db.orders.push(order);
}

function updateStatus(status, body) {
  const order = db.orders.find((o) => o.local_app_id === body.local_app_id);
  if (!order) throw new HttpError(404, 'Transaksi tidak ditemukan');
  order.status = status;
  order.last_updated_at = now();
  if (status === 'paid') {
    order.payment_method = text(body.payment_method, 20).toLowerCase() || 'cash';
    order.payment_reference = text(body.payment_reference, 80) || null;
    order.paid_amount = num(body.paid_amount);
    order.return_amount = Math.max(0, order.paid_amount - order.total_amount);
    order.paid_at = new Date().toISOString();
  } else {
    order.notes = text(body.reason, 300) || null;
  }
}

// ---------- Laporan ----------
function statistics(orders) {
  const paid = orders.filter((o) => o.status === 'paid');
  const count = (s) => orders.filter((o) => o.status === s).length;
  const sum = (list, key) => Math.round(list.reduce((t, o) => t + num(o[key]), 0));
  const by = (method) => sum(paid.filter((o) => o.payment_method === method), 'total_amount');
  return {
    whole_receipt_count: orders.length,
    receipt_draft_count: count('draft'),
    receipt_paid_count: count('paid'),
    receipt_cancelled_count: count('cancelled'),
    receipt_refunded_count: count('refunded'),
    receipt_closed_count: count('closed'),
    total_sales_by_cash: by('cash'),
    total_sales_by_qris: by('qris'),
    total_sales_by_debit_card: by('debit'),
    total_sales_by_credit_card: by('credit'),
    total_sales_by_bank_transfer: by('transfer'),
    total_subtotal_amount: sum(paid, 'subtotal_amount'),
    total_void_amount: sum(paid, 'void_amount'),
    total_discount_amount: sum(paid, 'discount_amount'),
    total_service_amount: sum(paid, 'service_amount'),
    total_tax_amount: sum(paid, 'tax_amount'),
    total_amount: sum(paid, 'total_amount'),
    total_net_amount: sum(paid, 'net_amount'),
    last_updated_at: now(),
  };
}

function settlements(orders) {
  const items = new Map();
  for (const order of orders.filter((o) => o.status === 'paid')) {
    for (const d of order.details) {
      const name = d.product_snapshot.name;
      const item = items.get(name) || { name, price: d.product_snapshot.price, qty: 0, total: 0 };
      item.qty += num(d.qty);
      item.total += num(d.subtotal);
      items.set(name, item);
    }
  }
  return [{ title: 'Penjualan Produk', items: [...items.values()] }];
}

// ---------- Produk ----------
function absolutePhoto(req, product) {
  const photo = product.photo.startsWith('/uploads/') ? `http://${req.headers.host}${product.photo}` : product.photo;
  const category = db.categories.find((c) => c.id === product.category_id) || { id: '', name: 'Lainnya' };
  const { category_id, ...rest } = product;
  return { ...rest, photo, category };
}

function storePhoto(dataUrl) {
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) throw new HttpError(422, 'Foto harus berupa PNG, JPG, atau WEBP');
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 2 * 1024 * 1024) throw new HttpError(422, 'Ukuran foto maksimal 2 MB');
  const name = `${crypto.randomUUID()}.${match[1] === 'jpeg' ? 'jpg' : match[1]}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buffer);
  return `/uploads/${name}`;
}

function saveProduct(body, existing) {
  const name = text(body.name, 120);
  const price = Math.round(num(body.price));
  if (!name) throw new HttpError(422, 'Nama produk wajib diisi');
  if (price <= 0) throw new HttpError(422, 'Harga harus lebih dari 0');
  if (!db.categories.some((c) => c.id === body.category_id)) throw new HttpError(422, 'Pilih kategori');
  const online = Math.round(num(body.price_online)) || price;
  const product = existing || { id: `prd-${crypto.randomUUID().slice(0, 8)}`, sort: db.products.length + 1, photo: '' };
  Object.assign(product, {
    category_id: body.category_id,
    name,
    description: text(body.description, 500),
    price,
    price_go_food: online,
    price_grab_food: online,
    price_shopee_food: online,
    is_pinned: Boolean(body.is_pinned),
    is_active: body.is_active !== false,
    last_updated_at: now(),
  });
  if (body.photo_data) product.photo = storePhoto(body.photo_data);
  if (!existing) db.products.push(product);
}

// ---------- Pengaturan struk: pajak, service, ulasan Google Maps (owner) ----------
function saveSettings(body) {
  const merchant = db.merchant;
  const percent = (value, label) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > 100) throw new HttpError(422, `${label} harus bilangan bulat 0-100`);
    return n;
  };
  const review = text(body.google_review_url, 500);
  if (review && !/^https:\/\/[^\s]+$/.test(review)) throw new HttpError(422, 'Link Google Maps harus diawali https://');
  const taxOn = Boolean(body.tax_feature);
  const serviceOn = Boolean(body.service_feature);
  const tax = percent(body.tax_percentage ?? 0, 'Persentase pajak');
  // Service berupa nominal rupiah tetap per pesanan, bukan persen.
  const service = Number(body.service_amount ?? 0);
  if (!Number.isInteger(service) || service < 0 || service > 100000000) throw new HttpError(422, 'Service harus nominal rupiah bulat, tidak negatif');
  if (taxOn && tax <= 0) throw new HttpError(422, 'Isi persentase pajak lebih dari 0 atau matikan pajak');
  if (serviceOn && service <= 0) throw new HttpError(422, 'Isi nominal service lebih dari 0 atau matikan service');
  const options = paymentOptions(body, merchant.payment_options);
  Object.assign(merchant, {
    payment_options: options,
    tax_feature: taxOn,
    tax_percentage: tax,
    service_feature: serviceOn,
    service_amount: service,
    service_percentage: 0,
    google_review_url: review,
    // Aplikasi mobile memperbarui profil jika angka ini berbeda.
    last_updated_at: auth.stamp(),
  });
  recomputeDrafts();
}

// Cara bayar yang ditawarkan ke pelanggan QR meja. Gateway belum tersedia (butuh akun penyedia).
function paymentOptions(body, old = {}) {
  const cashier = body.pay_cashier !== false;
  const qrisOn = Boolean(body.pay_qris);
  const vaOn = Boolean(body.pay_va);
  let image = old.qris?.image || '';
  if (body.remove_qris) image = '';
  if (body.qris_photo_data) image = storePhoto(body.qris_photo_data);
  if (qrisOn && !image) throw new HttpError(422, 'Unggah gambar QRIS atau matikan opsi QRIS');
  const accounts = (Array.isArray(body.va_accounts) ? body.va_accounts : []).slice(0, 5).map((a) => ({
    bank: text(a?.bank, 40),
    number: text(a?.number, 30).replace(/[\s-]/g, ''),
    name: text(a?.name, 80),
  })).filter((a) => a.bank || a.number);
  for (const a of accounts) {
    if (!a.bank || !/^\d{5,30}$/.test(a.number)) throw new HttpError(422, 'Virtual account: isi nama bank dan nomor (5-30 angka)');
  }
  if (vaOn && !accounts.length) throw new HttpError(422, 'Isi minimal satu virtual account atau matikan opsinya');
  if (!cashier && !qrisOn && !vaOn) throw new HttpError(422, 'Aktifkan minimal satu cara bayar');
  return { cashier, qris: { enabled: qrisOn, image }, va: { enabled: vaOn, accounts } };
}

// Pesanan yang belum dibayar ikut pengaturan terbaru; yang sudah dibayar tidak diubah.
function recomputeDrafts() {
  const m = db.merchant;
  const taxPct = m.tax_feature ? m.tax_percentage || 0 : 0;
  const service = m.service_feature ? m.service_amount || 0 : 0;
  // Draf lama dari aplikasi HP (bukan QR/web) tidak disentuh, karena HP menyimpan hitungannya sendiri.
  for (const o of db.orders.filter((x) => x.status === 'draft' && (x.source === 'qr' || x.local_app_id.startsWith('WB')))) {
    o.tax_percentage = taxPct;
    o.tax_amount = Math.round((o.subtotal_amount * taxPct) / 100);
    o.service_percentage = 0;
    o.service_amount = service;
    o.total_amount = o.subtotal_amount + o.tax_amount + o.service_amount - o.discount_amount;
    o.net_amount = o.source === 'qr' ? o.total_amount : o.subtotal_amount - o.discount_amount + o.service_amount;
    o.last_updated_at = now();
  }
}

// ---------- Sesi & pengguna ----------
const failures = new Map(); // alamat -> { count, until }

async function login(req, res) {
  const ip = req.socket.remoteAddress;
  const failed = failures.get(ip);
  if (failed && failed.count >= 10 && failed.until > Date.now()) throw new HttpError(429, 'Terlalu banyak percobaan, tunggu 5 menit');

  const body = await parseBody(req);
  const user = db.users.find((u) => u.phone === text(body.phone, 20));
  if (!user || !user.is_active || !auth.checkPassword(body.password ?? '', user.password)) {
    const count = failed && failed.until > Date.now() ? failed.count + 1 : 1;
    failures.set(ip, { count, until: Date.now() + 5 * 60000 });
    throw new HttpError(401, 'Nomor telepon atau password salah');
  }
  failures.delete(ip);
  // Header hwid hanya dikirim aplikasi mobile.
  if (req.headers.hwid && user.role === 'finance') throw new HttpError(403, 'Akun finance hanya untuk website');

  const token = crypto.randomBytes(24).toString('hex');
  for (const [key, session] of Object.entries(db.sessions)) if (session.expires < Date.now()) delete db.sessions[key];
  db.sessions[token] = { user_id: user.id, expires: Date.now() + auth.SESSION_DAYS * 86400000 };
  save();
  return send(res, 200, 'Berhasil masuk', { token, user: auth.publicUser(user) });
}

// Mengeluarkan pengguna dari semua perangkat.
function revoke(userId) {
  for (const [token, session] of Object.entries(db.sessions)) if (session.user_id === userId) delete db.sessions[token];
  for (const [res, id] of clients) if (id === userId) res.end();
}

function saveUser(body, existing, actor) {
  const name = text(body.name, 80);
  const phone = text(body.phone, 20);
  const role = body.role;
  const password = String(body.password || '');
  const active = body.is_active !== false;
  if (!name) throw new HttpError(422, 'Nama wajib diisi');
  if (!/^\d{8,15}$/.test(phone)) throw new HttpError(422, 'Nomor telepon harus 8-15 angka');
  if (!auth.ROLES.includes(role)) throw new HttpError(422, 'Pilih peran');
  if (db.users.some((u) => u.phone === phone && u !== existing)) throw new HttpError(422, 'Nomor telepon sudah dipakai');
  if ((!existing || password) && password.length < 6) throw new HttpError(422, 'Password minimal 6 karakter');
  // Mencegah owner mengunci dirinya sendiri.
  if (existing === actor && (role !== 'owner' || !active)) throw new HttpError(422, 'Anda tidak bisa menurunkan atau menonaktifkan akun sendiri');

  if (!existing) {
    db.users.push({ ...auth.newUser({ name, phone, role, password }), is_active: active });
    return;
  }
  const signOut = existing !== actor && (password || role !== existing.role || !active);
  Object.assign(existing, { name, phone, role, is_active: active, last_updated_at: auth.stamp() });
  if (password) existing.password = auth.hashPassword(password);
  if (signOut) revoke(existing.id);
}

// ---------- QR meja ----------
const lanAddresses = () =>
  Object.values(os.networkInterfaces())
    .flat()
    .filter((n) => n && n.family === 'IPv4' && !n.internal)
    .map((n) => n.address);

// Alamat yang ditanam di QR harus bisa dibuka dari HP pelanggan, jadi "localhost" diganti IP jaringan.
function publicBase(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const host = req.headers.host || `localhost:${PORT}`;
  const [ip] = lanAddresses();
  return /^(localhost|127\.0\.0\.1)(:|$)/.test(host) && ip && !HOST ? `http://${ip}:${PORT}` : `http://${host}`;
}

// Dipakai pelanggan tanpa login; aksesnya dibatasi token acak di QR.
async function publicApi(req, res, route) {
  const intent = /^public\/tables\/([a-f0-9]+)\/orders\/([\w-]+)\/pay$/.exec(route);
  if (intent && req.method === 'POST') {
    tables.payIntent(db, intent[1], intent[2], (await parseBody(req)) || {});
    changed('orders');
    return send(res, 200, 'Kasir sudah diberi tahu');
  }
  const match = /^public\/tables\/([a-f0-9]+)(\/orders)?$/.exec(route);
  if (match && !match[2] && req.method === 'GET') return send(res, 200, 'OK', tables.menu(db, match[1]));
  if (match && match[2] && req.method === 'POST') {
    const body = await parseBody(req);
    const order = tables.createOrder(db, match[1], body || {});
    changed('orders');
    return send(res, 200, 'Pesanan terkirim', { local_app_id: order.local_app_id, total_amount: order.total_amount });
  }
  throw new HttpError(404, 'Alamat API tidak ditemukan');
}

// ---------- API ----------
async function api(req, res, url) {
  const route = url.pathname.replace(/^\/api\/v1\//, '').replace(/\/$/, '');
  const q = url.searchParams;

  if (route === 'login' && req.method === 'POST') return login(req, res);
  if (route.startsWith('public/')) return publicApi(req, res, route);

  // EventSource tidak bisa mengirim header, jadi token lewat query khusus untuk /events.
  const token = (req.headers.authorization || '').replace(/^Bearer /, '') || (route === 'events' ? q.get('token') : '');
  const session = db.sessions[token];
  const user = session && session.expires > Date.now() && db.users.find((u) => u.id === session.user_id && u.is_active);
  if (!user) throw new HttpError(401, 'Sesi berakhir, silakan keluar lalu masuk lagi');
  if (!auth.allowedRoles(req.method, route).includes(user.role)) throw new HttpError(403, 'Akun Anda tidak punya akses untuk tindakan ini');

  if (route === 'logout' && req.method === 'POST') {
    delete db.sessions[token];
    save();
    return send(res, 200, 'Berhasil keluar');
  }

  if (req.method === 'GET') {
    switch (route) {
      case 'events':
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(': ok\n\n');
        clients.set(res, user.id);
        req.on('close', () => clients.delete(res));
        return;
      case 'data/user':
        return send(res, 200, 'OK', { ...auth.publicUser(user), hwid: req.headers.hwid || 'web' });
      case 'users':
        return send(res, 200, 'OK', db.users.map(auth.publicUser));
      case 'data/branch':
        return send(res, 200, 'OK', db.branch);
      case 'data/merchant':
        return send(res, 200, 'OK', db.merchant);
      case 'data/categories':
        return send(res, 200, 'OK', db.categories);
      case 'data/products': {
        const category = q.get('category_id');
        const list = db.products
          .filter((p) => (q.get('all') === '1' || p.is_active) && (!category || p.category_id === category))
          .sort((a, b) => a.sort - b.sort);
        return send(res, 200, 'OK', list.map((p) => absolutePhoto(req, p)));
      }
      case 'tables': {
        const base = publicBase(req);
        return send(res, 200, 'OK', db.tables.map((t) => ({ id: t.id, number: t.number, url: `${base}/order.html?t=${t.token}` })));
      }
      case 'orders/all':
        return send(res, 200, 'OK', between(q));
      case 'transactions': {
        const search = (q.get('q') || '').toLowerCase();
        const type = q.get('order_type');
        const method = q.get('payment_method');
        const status = q.get('status');
        const list = between(q).filter(
          (o) =>
            (!type || o.order_type === type) &&
            (!method || o.payment_method === method) &&
            (!status || o.status === status) &&
            (!search || `${o.customer_name} ${o.local_app_id}`.toLowerCase().includes(search)),
        );
        const page = Math.max(0, num(q.get('page')));
        const limit = Math.max(1, num(q.get('perPage')) || 10);
        return send(res, 200, 'OK', {
          current_page: page,
          last_page: Math.max(0, Math.ceil(list.length / limit) - 1),
          data: list.slice(page * limit, (page + 1) * limit),
        });
      }
      case 'report/statistics':
        return send(res, 200, 'OK', statistics(between(q)));
      case 'report/settlements':
        return send(res, 200, 'OK', settlements(between(q)));
    }
  }

  if (req.method === 'POST') {
    if (route === 'sync-transactions') {
      const body = await parseBody(req);
      if (!Array.isArray(body)) throw new HttpError(422, 'Data transaksi tidak valid');
      body.forEach(saveOrder);
      changed('orders');
      return send(res, 200, 'Transaksi tersimpan');
    }
    const status = /^update-transaction-status\/(paid|cancelled|refunded)$/.exec(route);
    if (status) {
      updateStatus(status[1], await parseBody(req));
      changed('orders');
      return send(res, 200, 'Status diperbarui');
    }
    if (route === 'tables') {
      tables.addTable(db, await parseBody(req));
      changed('tables');
      return send(res, 200, 'QR meja dibuat');
    }
    if (route === 'users') {
      saveUser(await parseBody(req), null, user);
      changed('users');
      return send(res, 200, 'Pengguna ditambahkan');
    }
    if (route === 'products') {
      saveProduct(await parseBody(req));
      changed('products');
      return send(res, 200, 'Produk ditambahkan');
    }
    if (route === 'categories') {
      const name = text((await parseBody(req)).name, 60);
      if (!name) throw new HttpError(422, 'Nama kategori wajib diisi');
      db.categories.push({ id: `cat-${crypto.randomUUID().slice(0, 8)}`, name });
      changed('products');
      return send(res, 200, 'Kategori ditambahkan');
    }
  }

  if (route === 'data/merchant' && req.method === 'PUT') {
    saveSettings(await parseBody(req));
    changed('settings');
    return send(res, 200, 'Pengaturan disimpan', db.merchant);
  }

  const table = /^tables\/([\w-]+)$/.exec(route);
  if (table && req.method === 'DELETE') {
    tables.removeTable(db, table[1]);
    changed('tables');
    return send(res, 200, 'QR meja dihapus');
  }

  const account = /^users\/([\w-]+)$/.exec(route);
  if (account) {
    const target = db.users.find((u) => u.id === account[1]);
    if (!target) throw new HttpError(404, 'Pengguna tidak ditemukan');
    if (req.method === 'PUT') {
      saveUser(await parseBody(req), target, user);
      changed('users');
      return send(res, 200, 'Pengguna diperbarui');
    }
    if (req.method === 'DELETE') {
      if (target === user) throw new HttpError(422, 'Anda tidak bisa menghapus akun sendiri');
      revoke(target.id);
      db.users.splice(db.users.indexOf(target), 1);
      changed('users');
      return send(res, 200, 'Pengguna dihapus');
    }
  }

  const item = /^products\/([\w-]+)$/.exec(route);
  if (item) {
    const product = db.products.find((p) => p.id === item[1]);
    if (!product) throw new HttpError(404, 'Produk tidak ditemukan');
    if (req.method === 'PUT') {
      saveProduct(await parseBody(req), product);
      changed('products');
      return send(res, 200, 'Produk diperbarui');
    }
    if (req.method === 'DELETE') {
      db.products.splice(db.products.indexOf(product), 1);
      changed('products');
      return send(res, 200, 'Produk dihapus');
    }
  }

  throw new HttpError(404, 'Alamat API tidak ditemukan');
}

// ---------- File statis ----------
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

function serveFile(res, root, relative) {
  const file = path.normalize(path.join(root, relative));
  if (!file.startsWith(root + path.sep) || !TYPES[path.extname(file)]) return send(res, 404, 'Tidak ditemukan');
  fs.readFile(file, (error, content) => {
    if (error) return send(res, 404, 'Tidak ditemukan');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)], 'X-Content-Type-Options': 'nosniff' });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/v1/')) return await api(req, res, url);
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.startsWith('/uploads/')) return serveFile(res, UPLOAD_DIR, pathname.slice('/uploads/'.length));
    return serveFile(res, PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname);
  } catch (error) {
    const expected = error instanceof HttpError || error instanceof tables.OrderError;
    if (!expected) console.error(error);
    if (!res.headersSent) send(res, expected ? error.status : 500, expected ? error.message : 'Terjadi kesalahan server');
  }
});

server.listen(PORT, HOST, () => {
  const ips = lanAddresses();
  console.log(`POS Cerdik Web      : http://localhost:${PORT}`);
  console.log(`Emulator Android    : BASE_URL=http://10.0.2.2:${PORT}/api`);
  if (!HOST) for (const ip of ips) console.log(`HP satu Wi-Fi       : BASE_URL=http://${ip}:${PORT}/api`);
});
