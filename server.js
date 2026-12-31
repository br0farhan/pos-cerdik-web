// Server Cerdik Pos: API untuk aplikasi mobile + website dashboard.
// Data disimpan di PostgreSQL (lihat store.js); foto di data/uploads/.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { AsyncLocalStorage } = require('async_hooks');
const store = require('./store');
const admin = require('./admin');
const auth = require('./auth');
const tables = require('./tables');
const { clientIp } = require('./client-ip');
const checks = require('./orders');

const PORT = Number(process.env.PORT || 8787);
// HOST=127.0.0.1 membatasi akses hanya dari Mac ini (website + emulator).
const HOST = process.env.HOST || undefined;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const PUBLIC_DIR = path.join(__dirname, 'public');
const GUIDE_DIR = path.join(__dirname, 'guide'); // buku panduan bawaan, hanya untuk Owner yang masuk
const GUIDE_PDF = path.join(DATA_DIR, 'panduan.pdf'); // unggahan Super Admin; bila ada, menggantikan bawaan
const GUIDE_MAX = 10 * 1024 * 1024;

const guideInfo = () => {
  const stat = fs.existsSync(GUIDE_PDF) && fs.statSync(GUIDE_PDF);
  return { custom: stat ? { size: stat.size, updated: Math.round(stat.mtimeMs) } : null };
};

async function manageGuide(req) {
  const me = await admin.requireSuper(req); // diperiksa dulu, sebelum badan besar dibaca
  if (req.method === 'GET') return guideInfo();
  const body = await parseBody(req, Math.ceil(GUIDE_MAX * 1.4));
  if (body.remove) {
    fs.rmSync(GUIDE_PDF, { force: true });
    await admin.note(me.id, 'hapus_panduan');
    return guideInfo();
  }
  const match = /^data:application\/pdf;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.pdf || ''));
  const file = match && Buffer.from(match[1], 'base64');
  if (!file || file.subarray(0, 5).toString() !== '%PDF-') throw new HttpError(422, 'Berkas harus PDF');
  if (file.length > GUIDE_MAX) throw new HttpError(422, 'Ukuran PDF maksimal 10 MB');
  fs.writeFileSync(`${GUIDE_PDF}.baru`, file);
  fs.renameSync(`${GUIDE_PDF}.baru`, GUIDE_PDF);
  await admin.note(me.id, 'unggah_panduan');
  return guideInfo();
}
const MAX_BODY = 4 * 1024 * 1024;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// Panel Super Admin hanya ada di alamat rahasia: dari ADMIN_PATH, atau dibuat acak sekali lalu disimpan.
function adminPath() {
  const file = path.join(DATA_DIR, 'admin-path');
  let value = process.env.ADMIN_PATH || (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '');
  if (!value) {
    value = `panel-${require('crypto').randomBytes(9).toString('hex')}`;
    fs.writeFileSync(file, value, { mode: 0o600 });
  }
  if (!/^[\w-]{8,64}$/.test(value)) throw new Error('ADMIN_PATH harus 8-64 huruf/angka/strip');
  return `/${value}`;
}
const ADMIN_PATH = adminPath();
const ADMIN_UI = path.join(__dirname, 'admin-ui');

function serveAdminPage(res) {
  const html = fs.readFileSync(path.join(ADMIN_UI, 'admin.html'), 'utf8').replace('__ADMIN__', ADMIN_PATH);
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY',
  });
  res.end(html);
}
// Setiap permintaan berjalan dalam konteks satu toko; `db` selalu menunjuk data toko itu.
const context = new AsyncLocalStorage();
const current = () => context.getStore();
const db = new Proxy({}, { get: (_, key) => current().db[key], set: (_, key, value) => ((current().db[key] = value), true) });
const persist = () => current().persist();
const record = (user, action, note) => admin.record(current().tenantId, user, action, note);

const opened = new Map(); // tenantId -> Promise data toko
async function inTenant(tenantId, work) {
  if (!opened.has(tenantId)) {
    opened.set(tenantId, store.open(tenantId).catch((error) => {
      opened.delete(tenantId);
      throw error;
    }));
  }
  const data = await opened.get(tenantId);
  return context.run({ tenantId, ...data }, work);
}

// ---------- Pembaruan langsung ke website (Server-Sent Events) ----------
const clients = new Map(); // koneksi -> { userId, tenantId }
async function changed(type) {
  await persist();
  for (const [res, client] of clients) {
    if (client.tenantId === current().tenantId) res.write(`data: ${JSON.stringify({ type })}\n\n`);
  }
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

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, 'Data terlalu besar'));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Aplikasi mobile mengirim JSON atau multipart (form-data berisi teks).
async function parseBody(req, limit) {
  const raw = (await readBody(req, limit)).toString('utf8');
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
// Memeriksa satu transaksi dan mengembalikan versi resminya (null = tidak ada yang perlu diubah).
// Sinkron hanya boleh membuat atau mengubah draf; pelunasan, batal, dan refund lewat updateStatus.
function buildOrder(input) {
  const id = text(input?.local_app_id, 40);
  if (!/^[\w-]{3,40}$/.test(id) || !Array.isArray(input.details)) throw new HttpError(422, 'Transaksi tidak lengkap');
  const old = db.orders.find((o) => o.local_app_id === id);
  // Transaksi yang sudah lunas, batal, atau refund terkunci. Kiriman ulang diabaikan bila totalnya sama.
  if (old && old.status !== 'draft') {
    if (Math.abs(num(input.total_amount) - old.total_amount) <= checks.TOLERANCE) return null;
    throw new HttpError(422, `Transaksi ${id} sudah diproses dan tidak bisa diubah`);
  }
  const { lines, amounts } = checks.price(db, input, old);
  return {
    id,
    local_app_id: id,
    invoice_no: old?.invoice_no || `INV-${id}`,
    status: 'draft',
    order_type: text(input.order_type, 30),
    customer_name: text(input.customer_name, 80),
    table_no: num(input.table_no),
    // Asal pesanan QR dan nomor HP tidak dikirim ulang oleh kasir, jadi dipertahankan.
    source: old?.source || null,
    customer_phone: old?.customer_phone || null,
    pay_intent: old?.pay_intent || null,
    call_cashier_at: old?.call_cashier_at || null,
    ...amounts,
    transaction_at: text(input.transaction_at, 30),
    payment_method: null,
    paid_at: null,
    paid_amount: 0,
    payment_reference: null,
    return_amount: 0,
    notes: text(input.reason || input.notes, 300) || null,
    last_updated_at: now(),
    details: input.details.map((d, i) => ({
      id: `${id}-${i + 1}`,
      sale_id: id,
      product_id: text(d.product_id, 40),
      product_snapshot: {
        photo: text(d.product_snapshot?.photo, 500),
        name: text(d.product_snapshot?.name, 120),
        price: lines[i].unit,
      },
      qty: lines[i].qty,
      subtotal: lines[i].subtotal,
      notes: text(d.notes, 200) || null,
      is_void: Boolean(d.is_void),
      last_updated_at: now(),
    })),
  };
}

// Semua diperiksa dulu; satu yang salah membatalkan seluruh kiriman.
function saveOrders(list) {
  if (list.length > 200) throw new HttpError(422, 'Terlalu banyak transaksi sekaligus');
  for (const order of list.map(buildOrder)) {
    if (!order) continue;
    const index = db.orders.findIndex((o) => o.local_app_id === order.local_app_id);
    if (index >= 0) db.orders[index] = order;
    else db.orders.push(order);
  }
}

// Mengembalikan false bila statusnya memang sudah begitu (kiriman ulang dari HP).
function updateStatus(status, body) {
  const order = db.orders.find((o) => o.local_app_id === body.local_app_id);
  if (!order) throw new HttpError(404, 'Transaksi tidak ditemukan');
  if (order.status === status) return false;
  if (!checks.NEXT[status].includes(order.status)) throw new HttpError(422, 'Status transaksi ini tidak bisa diubah seperti itu');
  if (status === 'paid') {
    const paid = num(body.paid_amount);
    if (paid < order.total_amount - checks.TOLERANCE) throw new HttpError(422, 'Jumlah bayar kurang dari total');
    order.payment_method = text(body.payment_method, 20).toLowerCase() || 'cash';
    order.payment_reference = text(body.payment_reference, 80) || null;
    order.paid_amount = paid;
    order.return_amount = Math.max(0, paid - order.total_amount);
    order.paid_at = new Date().toISOString();
  } else {
    order.notes = text(body.reason, 300) || null;
  }
  order.status = status;
  order.last_updated_at = now();
  return true;
}

// ---------- Refund: Kasir mengajukan, Owner atau Finance memutuskan ----------
function findOrder(id) {
  const order = db.orders.find((o) => o.local_app_id === id);
  if (!order) throw new HttpError(404, 'Transaksi tidak ditemukan');
  return order;
}

// Mengembalikan false bila sudah diajukan sebelumnya (mis. HP mengirim ulang).
function requestRefund(user, body) {
  const order = findOrder(body.local_app_id);
  if (order.status === 'refunded' || order.refund?.status === 'pending') return false;
  if (order.status !== 'paid') throw new HttpError(422, 'Hanya transaksi lunas yang bisa direfund');
  const reason = text(body.reason, 300);
  if (!reason) throw new HttpError(422, 'Alasan refund wajib diisi');
  order.refund = { status: 'pending', reason, by: user.id, by_name: user.name, at: new Date().toISOString() };
  order.last_updated_at = now();
  return true;
}

function decideRefund(user, approve, body) {
  const order = findOrder(body.local_app_id);
  if (order.refund?.status !== 'pending') throw new HttpError(422, 'Tidak ada pengajuan refund yang menunggu');
  if (approve) updateStatus('refunded', { local_app_id: order.local_app_id, reason: order.refund.reason });
  order.refund = {
    ...order.refund, status: approve ? 'approved' : 'rejected',
    decided_by: user.id, decided_name: user.name, decided_at: new Date().toISOString(), note: text(body.note, 300),
  };
  order.last_updated_at = now();
  return order;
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
  if (body.remove_logo) merchant.receipt_logo = null;
  if (body.logo_data) merchant.receipt_logo = storePhoto(body.logo_data);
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
  const ip = clientIp(req);
  const failed = failures.get(ip);
  if (failed && failed.count >= 10 && failed.until > Date.now()) throw new HttpError(429, 'Terlalu banyak percobaan, tunggu 5 menit');

  const body = await parseBody(req);
  const phone = text(body.phone, 20);
  const reject = () => {
    const count = failed && failed.until > Date.now() ? failed.count + 1 : 1;
    failures.set(ip, { count, until: Date.now() + 5 * 60000 });
    throw new HttpError(401, 'Nomor telepon atau password salah');
  };
  const tenantId = await store.tenantOfPhone(phone);
  if (!tenantId) return reject();
  return inTenant(tenantId, async () => {
    const user = db.users.find((u) => u.phone === phone);
    if (!user || !user.is_active || !auth.checkPassword(body.password ?? '', user.password)) return reject();
    failures.delete(ip);
    await requireActive();
    // Header hwid hanya dikirim aplikasi mobile.
    if (req.headers.hwid && user.role === 'finance') throw new HttpError(403, 'Akun finance hanya untuk website');

    const token = crypto.randomBytes(24).toString('hex');
    for (const [key, session] of Object.entries(db.sessions)) if (session.expires < Date.now()) delete db.sessions[key];
    db.sessions[store.hashToken(token)] = { user_id: user.id, expires: Date.now() + auth.SESSION_DAYS * 86400000 };
    await persist();
    await record(user, 'Masuk', req.headers.hwid ? 'Aplikasi HP' : 'Website');
    return send(res, 200, 'Berhasil masuk', { token, user: auth.publicUser(user) });
  });
}

// Mengeluarkan pengguna dari semua perangkat.
function revoke(userId) {
  for (const [token, session] of Object.entries(db.sessions)) if (session.user_id === userId) delete db.sessions[token];
  for (const [res, client] of clients) if (client.userId === userId && client.tenantId === current().tenantId) res.end();
}

// Leader hanya boleh mengurus akun Kasir.
function requireOwner(actor) {
  if (actor.role !== 'owner') throw new HttpError(403, 'Leader hanya bisa mengelola akun Kasir');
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
  if (role !== 'kasir' || (existing && existing.role !== 'kasir')) requireOwner(actor);
  if (db.users.some((u) => u.phone === phone && u !== existing)) throw new HttpError(422, 'Nomor telepon sudah dipakai');
  if ((!existing || password) && password.length < 8) throw new HttpError(422, 'Password minimal 8 karakter');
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

// Panel Super Admin: akun tiap toko. Lewat memori toko supaya password lama langsung tidak berlaku.
async function tenantAccounts(req, tenantId, userId, action) {
  const me = await admin.requireSuper(req);
  const body = req.method === 'POST' ? (await parseBody(req)) || {} : {};
  await admin.requireTenant(tenantId);
  return inTenant(tenantId, async () => {
    const list = () => db.users.map(auth.publicUser);
    if (req.method === 'GET' && !userId) return list();
    const target = db.users.find((u) => u.id === userId);
    if (req.method !== 'POST' || !target) throw new HttpError(404, 'Pengguna tidak ditemukan');
    if (action === 'password') {
      const password = String(body.password || '');
      if (password.length < 8) throw new HttpError(422, 'Password minimal 8 karakter');
      Object.assign(target, { password: auth.hashPassword(password), last_updated_at: auth.stamp() });
      revoke(target.id);
    } else {
      // Toko tanpa Owner tidak bisa diurus siapa pun.
      if (target.role === 'owner' && !db.users.some((u) => u !== target && u.role === 'owner' && u.is_active)) {
        throw new HttpError(422, 'Ini satu-satunya Owner. Untuk menghapusnya, hapus tokonya.');
      }
      revoke(target.id);
      db.users.splice(db.users.indexOf(target), 1);
    }
    await changed('users');
    await admin.note(me.id, action === 'password' ? 'password_pengguna' : 'hapus_pengguna', tenantId, { ket: `${target.name} (${target.role})` });
    return list();
  });
}

// Toko yang sudah dihapus: buang salinan memorinya dan putus koneksi langsungnya.
function forgetTenant(tenantId) {
  opened.delete(tenantId);
  for (const [res, client] of clients) if (client.tenantId === tenantId) res.end();
}

async function assertPhoneFree(phone) {
  const owner = await store.tenantOfPhone(text(phone, 20));
  if (owner && owner !== current().tenantId) throw new HttpError(422, 'Nomor telepon sudah dipakai');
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

// Toko dibekukan tidak bisa dipakai sama sekali.
async function requireActive() {
  const { state } = await admin.subscription(current().tenantId);
  if (state === 'dibekukan') throw new HttpError(403, 'Toko dibekukan. Hubungi Cerdik Pos.');
}

// Batas paket Gratis: tanpa QR meja, dan paling banyak Owner + 1 karyawan.
const FREE_MAX_USERS = 2;
const isPro = async () => (await admin.subscription(current().tenantId)).plan === 'pro';

async function requireUserSlot() {
  if (db.users.filter((u) => u.is_active !== false).length >= FREE_MAX_USERS && !(await isPro())) {
    throw new HttpError(403, 'Paket Gratis hanya untuk Owner dan 1 karyawan. Upgrade ke Pro untuk menambah.');
  }
}

// Dipakai pelanggan tanpa login; aksesnya dibatasi token acak di QR.
async function publicApi(req, res, route) {
  await requireActive();
  if (!(await isPro())) throw new HttpError(403, 'Pesan lewat QR belum aktif di toko ini. Silakan pesan ke kasir.');
  const intent = /^public\/tables\/([a-f0-9]+)\/orders\/([\w-]+)\/pay$/.exec(route);
  if (intent && req.method === 'POST') {
    tables.payIntent(db, intent[1], intent[2], (await parseBody(req)) || {});
    await changed('orders');
    return send(res, 200, 'Kasir sudah diberi tahu');
  }
  const match = /^public\/tables\/([a-f0-9]+)(\/orders)?$/.exec(route);
  if (match && !match[2] && req.method === 'GET') return send(res, 200, 'OK', tables.menu(db, match[1]));
  if (match && match[2] && req.method === 'POST') {
    const body = await parseBody(req);
    const order = tables.createOrder(db, match[1], body || {});
    await changed('orders');
    return send(res, 200, 'Pesanan terkirim', { local_app_id: order.local_app_id, total_amount: order.total_amount });
  }
  throw new HttpError(404, 'Alamat API tidak ditemukan');
}

// ---------- API ----------
async function api(req, res, url) {
  const route = url.pathname.replace(/^\/api\/v1\//, '').replace(/\/$/, '');
  const q = url.searchParams;

  if (route === 'login' && req.method === 'POST') return login(req, res);
  if (route.startsWith('public/')) {
    const table = /^public\/tables\/([a-f0-9]+)/.exec(route);
    const tenantId = table && (await store.tenantOfTable(table[1]));
    if (!tenantId) throw new HttpError(404, 'QR meja tidak berlaku. Silakan hubungi kasir.');
    return inTenant(tenantId, () => publicApi(req, res, route));
  }

  // EventSource tidak bisa mengirim header, jadi token lewat query khusus untuk /events.
  const token = (req.headers.authorization || '').replace(/^Bearer /, '') || (route === 'events' ? q.get('token') : '');
  const sessionKey = store.hashToken(token);
  const tenantId = token && (await store.tenantOfSession(sessionKey));
  if (!tenantId) throw new HttpError(401, 'Sesi berakhir, silakan keluar lalu masuk lagi');
  return inTenant(tenantId, () => authorized(req, res, url, route, sessionKey));
}

async function authorized(req, res, url, route, sessionKey) {
  const q = url.searchParams;
  const session = db.sessions[sessionKey];
  const user = session && session.expires > Date.now() && db.users.find((u) => u.id === session.user_id && u.is_active);
  if (!user) throw new HttpError(401, 'Sesi berakhir, silakan keluar lalu masuk lagi');
  if (!auth.allowedRoles(req.method, route).includes(user.role)) throw new HttpError(403, 'Akun Anda tidak punya akses untuk tindakan ini');

  if (route !== 'logout') await requireActive();

  if (route === 'logout' && req.method === 'POST') {
    delete db.sessions[sessionKey];
    await persist();
    return send(res, 200, 'Berhasil keluar');
  }

  if (req.method === 'GET') {
    if (route === 'guide/info') return send(res, 200, 'OK', guideInfo());
    if (route === 'guide/custom.pdf') return serveFile(res, DATA_DIR, 'panduan.pdf');
    if (route.startsWith('guide/')) return serveFile(res, GUIDE_DIR, route.slice('guide/'.length));
    switch (route) {
      case 'events':
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(': ok\n\n');
        clients.set(res, { userId: user.id, tenantId: current().tenantId });
        req.on('close', () => clients.delete(res));
        return;
      case 'subscription':
        return send(res, 200, 'OK', await admin.subscription(current().tenantId));
      case 'data/user':
        return send(res, 200, 'OK', { ...auth.publicUser(user), hwid: req.headers.hwid || 'web' });
      case 'users':
        return send(res, 200, 'OK', db.users.filter((u) => user.role === 'owner' || u.role === 'kasir').map(auth.publicUser));
      case 'data/branch':
        return send(res, 200, 'OK', db.branch);
      case 'data/merchant':
        // Aplikasi HP mengambil logo lewat alamat lengkap.
        return send(res, 200, 'OK', { ...db.merchant, receipt_logo: db.merchant.receipt_logo ? publicBase(req) + db.merchant.receipt_logo : null });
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
      saveOrders(body);
      await changed('orders');
      for (const input of body.slice(0, 20)) {
        await record(user, 'Menyimpan transaksi', `${text(input.local_app_id, 40)} · Rp ${num(input.total_amount).toLocaleString('id-ID')}`);
      }
      return send(res, 200, 'Transaksi tersimpan');
    }
    const status = /^update-transaction-status\/(paid|cancelled|refunded)$/.exec(route);
    if (status) {
      const body = await parseBody(req);
      if (status[1] === 'refunded' && user.role === 'kasir') {
        if (requestRefund(user, body)) {
          await changed('orders');
          await record(user, 'Mengajukan refund', `${text(body.local_app_id, 40)} · ${text(body.reason, 120)}`);
        }
        return send(res, 200, 'Pengajuan refund dikirim. Menunggu persetujuan Owner atau Finance.');
      }
      if (!updateStatus(status[1], body)) return send(res, 200, 'Status diperbarui');
      const order = db.orders.find((o) => o.local_app_id === body.local_app_id);
      // Owner yang langsung refund sekaligus menjawab pengajuan yang menunggu.
      if (status[1] === 'refunded' && order.refund?.status === 'pending') {
        order.refund = { ...order.refund, status: 'approved', decided_by: user.id, decided_name: user.name, decided_at: new Date().toISOString() };
      }
      await changed('orders');
      const label = { paid: 'Menerima pembayaran', cancelled: 'Membatalkan pesanan', refunded: 'Refund' }[status[1]];
      await record(user, label, `${order.local_app_id} · Rp ${num(order.total_amount).toLocaleString('id-ID')}`);
      return send(res, 200, 'Status diperbarui');
    }
    const decision = /^refunds\/(approve|reject)$/.exec(route);
    if (decision) {
      const approve = decision[1] === 'approve';
      const order = decideRefund(user, approve, (await parseBody(req)) || {});
      await changed('orders');
      await record(user, approve ? 'Menyetujui refund' : 'Menolak refund', `${order.local_app_id} · Rp ${num(order.total_amount).toLocaleString('id-ID')} · diajukan ${order.refund.by_name}`);
      return send(res, 200, approve ? 'Refund disetujui' : 'Refund ditolak');
    }
    if (route === 'tables') {
      if (!(await isPro())) throw new HttpError(403, 'QR meja hanya ada di paket Pro');
      const body = await parseBody(req);
      tables.addTable(db, body);
      await changed('tables');
      await record(user, 'Membuat QR meja', `Meja ${num(body.number)}`);
      return send(res, 200, 'QR meja dibuat');
    }
    if (route === 'users') {
      const body = await parseBody(req);
      await assertPhoneFree(body.phone);
      await requireUserSlot();
      saveUser(body, null, user);
      await changed('users');
      await record(user, 'Menambah pengguna', `${text(body.name, 80)} (${body.role})`);
      return send(res, 200, 'Pengguna ditambahkan');
    }
    if (route === 'products') {
      const body = await parseBody(req);
      saveProduct(body);
      await changed('products');
      await record(user, 'Menambah produk', `${text(body.name, 120)} · Rp ${num(body.price).toLocaleString('id-ID')}`);
      return send(res, 200, 'Produk ditambahkan');
    }
    if (route === 'categories') {
      const name = text((await parseBody(req)).name, 60);
      if (!name) throw new HttpError(422, 'Nama kategori wajib diisi');
      db.categories.push({ id: `cat-${crypto.randomUUID().slice(0, 8)}`, name });
      await changed('products');
      await record(user, 'Menambah kategori', name);
      return send(res, 200, 'Kategori ditambahkan');
    }
  }

  if (route === 'data/merchant' && req.method === 'PUT') {
    saveSettings(await parseBody(req));
    await changed('settings');
    await record(user, 'Mengubah pengaturan', `pajak ${db.merchant.tax_feature ? db.merchant.tax_percentage + '%' : 'mati'}, service ${db.merchant.service_feature ? db.merchant.service_amount : 'mati'}`);
    return send(res, 200, 'Pengaturan disimpan', db.merchant);
  }

  const table = /^tables\/([\w-]+)$/.exec(route);
  if (table && req.method === 'DELETE') {
    tables.removeTable(db, table[1]);
    await changed('tables');
    await record(user, 'Menghapus QR meja', table[1]);
    return send(res, 200, 'QR meja dihapus');
  }

  const account = /^users\/([\w-]+)$/.exec(route);
  if (account) {
    const target = db.users.find((u) => u.id === account[1]);
    if (!target) throw new HttpError(404, 'Pengguna tidak ditemukan');
    if (req.method === 'PUT') {
      const body = await parseBody(req);
      await assertPhoneFree(body.phone);
      // Mengaktifkan kembali akun nonaktif juga memakai jatah pengguna.
      if (!target.is_active && body.is_active !== false) await requireUserSlot();
      saveUser(body, target, user);
      await changed('users');
      await record(user, 'Mengubah pengguna', `${target.name} (${target.role})${body.password ? ', password diganti' : ''}`);
      return send(res, 200, 'Pengguna diperbarui');
    }
    if (req.method === 'DELETE') {
      if (target === user) throw new HttpError(422, 'Anda tidak bisa menghapus akun sendiri');
      if (target.role !== 'kasir') requireOwner(user);
      revoke(target.id);
      db.users.splice(db.users.indexOf(target), 1);
      await changed('users');
      await record(user, 'Menghapus pengguna', `${target.name} (${target.role})`);
      return send(res, 200, 'Pengguna dihapus');
    }
  }

  const item = /^products\/([\w-]+)$/.exec(route);
  if (item) {
    const product = db.products.find((p) => p.id === item[1]);
    if (!product) throw new HttpError(404, 'Produk tidak ditemukan');
    if (req.method === 'PUT') {
      const before = product.price;
      saveProduct(await parseBody(req), product);
      await changed('products');
      await record(user, 'Mengubah produk', before === product.price ? product.name : `${product.name}: harga ${before} → ${product.price}`);
      return send(res, 200, 'Produk diperbarui');
    }
    if (req.method === 'DELETE') {
      db.products.splice(db.products.indexOf(product), 1);
      await changed('products');
      await record(user, 'Menghapus produk', product.name);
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
  '.ttf': 'font/ttf',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.json': 'application/manifest+json', // hanya manifest.json di public/
};

// Alamat halaman yang salah dijawab halaman biasa, tanpa petunjuk apa pun tentang server.
const NOT_FOUND = `<!doctype html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Halaman tidak ditemukan</title>
<body style="margin:0;min-height:100vh;display:grid;place-content:center;text-align:center;font:16px system-ui,sans-serif;background:#171b3f;color:#c5cae9">
<h1 style="margin:0;font-size:64px;color:#fff">404</h1><p>Halaman tidak ditemukan.</p><p><a href="/" style="color:#9aadff">Kembali ke beranda</a></p>`;

function notFound(res) {
  res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
  res.end(NOT_FOUND);
}

function serveFile(res, root, relative) {
  const file = path.normalize(path.join(root, relative));
  if (!file.startsWith(root + path.sep) || !TYPES[path.extname(file)]) return notFound(res);
  fs.readFile(file, (error, content) => {
    if (error) return notFound(res);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)], 'X-Content-Type-Options': 'nosniff' });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === `${ADMIN_PATH}/api/guide`) return send(res, 200, 'OK', await manageGuide(req));
    // Pratinjau panduan yang sedang dilihat Owner.
    const preview = /^\/api\/guide\/(index\.json|hal-\d+\.jpg|custom\.pdf)$/.exec(url.pathname.slice(ADMIN_PATH.length));
    if (req.method === 'GET' && url.pathname.startsWith(`${ADMIN_PATH}/`) && preview) {
      await admin.requireSuper(req);
      return preview[1] === 'custom.pdf' ? serveFile(res, DATA_DIR, 'panduan.pdf') : serveFile(res, GUIDE_DIR, preview[1]);
    }
    if (url.pathname.startsWith(`${ADMIN_PATH}/api/`)) {
      const route = url.pathname.slice(`${ADMIN_PATH}/api/`.length);
      const account = /^tenants\/([\w-]+)\/users(?:\/([\w-]+)\/(password|delete))?$/.exec(route);
      if (account) return send(res, 200, 'OK', await tenantAccounts(req, account[1], account[2], account[3]));
      const body = req.method === 'POST' ? await parseBody(req) : {};
      const data = await admin.handle(req, route, body || {});
      const removed = /^tenants\/([\w-]+)\/delete$/.exec(route);
      if (removed) forgetTenant(removed[1]);
      return send(res, 200, 'OK', data);
    }
    if (req.method === 'GET' && url.pathname === '/api/public/pricing') return send(res, 200, 'OK', await admin.pricing());
    if (url.pathname.startsWith('/api/v1/')) return await api(req, res, url);
    const pathname = decodeURIComponent(url.pathname);
    if (pathname === ADMIN_PATH) return serveAdminPage(res);
    if (pathname === `${ADMIN_PATH}/admin.js`) return serveFile(res, ADMIN_UI, 'admin.js');
    if (pathname.startsWith('/uploads/')) return serveFile(res, UPLOAD_DIR, pathname.slice('/uploads/'.length));
    return serveFile(res, PUBLIC_DIR, pathname === '/' ? 'landing.html' : pathname);
  } catch (error) {
    const expected = error instanceof HttpError || error instanceof tables.OrderError || error instanceof admin.AdminError || error instanceof checks.CheckError;
    if (!expected) console.error(error);
    if (!res.headersSent) send(res, expected ? error.status : 500, expected ? error.message : 'Terjadi kesalahan server');
  }
});

async function start() {
  await store.ping();
  await admin.init();
  server.listen(PORT, HOST, () => {
    const ips = lanAddresses();
    console.log(`Cerdik Pos Web      : http://localhost:${PORT}`);
    console.log(`Super Admin         : http://localhost:${PORT}${ADMIN_PATH}`);
    console.log(`Emulator Android    : BASE_URL=http://10.0.2.2:${PORT}/api`);
    if (!HOST) for (const ip of ips) console.log(`HP satu Wi-Fi       : BASE_URL=http://${ip}:${PORT}/api`);
  });
}

start().catch((error) => {
  console.error('Server tidak bisa dimulai:', error.message || error.code);
  process.exit(1);
});
