// Super Admin: login terpisah, daftar toko, masa aktif. Langsung ke database, bukan lewat memori toko.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const store = require('./store');
const auth = require('./auth');
const roles = require('./db/roles');
const { clientIp, LOOPBACK } = require('./client-ip');
const { seed } = require('./seed');

const GRACE_DAYS = 7;
const UNLIMITED = '2099-12-31'; // "Jadikan Pro": aktif sampai diubah lagi
const SESSION_HOURS = 12;
// Satuan periode perpanjangan: nama kolom make_interval dan batas maksimalnya.
const UNITS = { hari: ['days', 365], bulan: ['months', 36], tahun: ['years', 5] };
const TODAY = "(now() AT TIME ZONE 'Asia/Jakarta')::date";
const pool = new Pool({ connectionString: store.DATABASE_URL });
pool.on('error', (error) => console.error('PostgreSQL:', error.message));

const init = () => pool.query(fs.readFileSync(path.join(__dirname, 'db', 'subscription.sql'), 'utf8'));

class AdminError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// aktif | tenggang | gratis | dibekukan. Aktif dan tenggang = paket Pro; setelah itu turun ke paket Gratis.
const STATE = `CASE WHEN t.status='suspended' THEN 'dibekukan' WHEN t.paid_until >= ${TODAY} THEN 'aktif'
  WHEN t.paid_until + ${GRACE_DAYS} >= ${TODAY} THEN 'tenggang' ELSE 'gratis' END`;

async function subscription(tenantId) {
  const { rows } = await pool.query(
    `SELECT ${STATE} AS state, to_char(t.paid_until,'YYYY-MM-DD') AS paid_until,
            t.paid_until - ${TODAY} AS days_left, t.paid_until + ${GRACE_DAYS} - ${TODAY} AS grace_left
     FROM tenants t WHERE t.id=$1`,
    [tenantId],
  );
  const sub = rows[0];
  return { ...sub, plan: sub.state === 'aktif' || sub.state === 'tenggang' ? 'pro' : 'gratis' };
}

// Harga dan masa gratis. Juga dibaca landing page, jadi jangan isi data rahasia di sini.
async function pricing() {
  const { rows } = await pool.query('SELECT price_month::int AS price_month, free_days, whatsapp FROM platform_settings');
  return rows[0];
}

async function savePricing(adminId, body) {
  const price = Number(body.price_month);
  const days = Number(body.free_days);
  const whatsapp = String(body.whatsapp || '').replace(/[\s+-]/g, '').replace(/^0/, '62');
  if (body.price_month === '' || !Number.isInteger(price) || price < 0 || price > 100000000) throw new AdminError(422, 'Harga per bulan harus angka 0 - 100.000.000');
  if (body.free_days === '' || !Number.isInteger(days) || days < 0 || days > 3650) throw new AdminError(422, 'Masa gratis 0 - 3650 hari');
  if (whatsapp && !/^\d{9,15}$/.test(whatsapp)) throw new AdminError(422, 'Nomor WhatsApp harus 9-15 angka');
  await pool.query('UPDATE platform_settings SET price_month=$1, free_days=$2, whatsapp=$3, updated_at=now()', [price, days, whatsapp]);
  await audit(pool, adminId, 'ubah_harga', null, { ket: `Rp ${price.toLocaleString('id-ID')} per bulan · coba Pro ${days} hari` });
}

const failures = new Map(); // alamat -> { count, until }

async function login(ip, body) {
  const failed = failures.get(ip);
  if (failed && failed.count >= 5 && failed.until > Date.now()) throw new AdminError(429, 'Terlalu banyak percobaan, tunggu 15 menit');
  const email = String(body.email || '').trim().toLowerCase();
  const { rows } = await pool.query('SELECT * FROM platform_admins WHERE email=$1 AND is_active', [email]);
  if (!rows[0] || !auth.checkPassword(String(body.password || ''), rows[0].password_hash)) {
    const count = failed && failed.until > Date.now() ? failed.count + 1 : 1;
    failures.set(ip, { count, until: Date.now() + 15 * 60000 });
    throw new AdminError(401, 'Email atau password salah');
  }
  failures.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  await pool.query(`INSERT INTO sessions (token_hash, admin_id, expires_at) VALUES ($1,$2, now() + make_interval(hours => $3))`, [
    store.hashToken(token), rows[0].id, SESSION_HOURS,
  ]);
  return { token, name: rows[0].name, email };
}

const audit = (client, adminId, action, tenantId, detail) =>
  client.query("INSERT INTO audit_logs (tenant_id, actor_type, actor_id, action, target, detail) VALUES ($1,'admin',$2,$3,$1,$4)", [
    tenantId, adminId, action, detail,
  ]);

// ---------- Akun Admin (dikelola Super Admin) ----------
const checkAdminPassword = (password) => {
  if (String(password || '').length < 10) throw new AdminError(422, 'Password minimal 10 karakter');
  return auth.hashPassword(String(password));
};

async function createAdmin(actorId, body) {
  const name = String(body.name || '').trim().slice(0, 80);
  const email = String(body.email || '').trim().toLowerCase().slice(0, 120);
  if (!name) throw new AdminError(422, 'Nama wajib diisi');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AdminError(422, 'Email tidak valid');
  const hash = checkAdminPassword(body.password);
  const added = await pool.query(
    "INSERT INTO platform_admins (id, name, email, password_hash, role) VALUES ($1,$2,$3,$4,'admin') ON CONFLICT (email) DO NOTHING",
    [`adm-${crypto.randomUUID().slice(0, 8)}`, name, email, hash],
  );
  if (!added.rowCount) throw new AdminError(422, 'Email sudah dipakai');
  await audit(pool, actorId, 'tambah_admin', null, { ket: `${name} · ${email}` });
}

// Hanya akun ber-peran admin yang bisa diubah dari panel; Super Admin lewat terminal.
async function changeAdmin(actorId, id, action, body) {
  const hash = action === 'password' ? checkAdminPassword(body.password) : null;
  const { rows } = await pool.query(
    `UPDATE platform_admins SET ${hash ? 'password_hash=$2' : 'is_active=$2'} WHERE id=$1 AND role='admin' RETURNING email`,
    [id, hash || action === 'activate'],
  );
  if (!rows.length) throw new AdminError(404, 'Admin tidak ditemukan');
  if (action !== 'activate') await pool.query('DELETE FROM sessions WHERE admin_id=$1', [id]);
  const label = { activate: 'aktifkan_admin', deactivate: 'nonaktifkan_admin', password: 'password_admin' }[action];
  await audit(pool, actorId, label, null, { ket: rows[0].email });
}

// Toko baru: masa coba, satu cabang, peran bawaan, kategori awal, dan akun Owner.
async function createTenant(adminId, body) {
  const value = (key, max) => String(body[key] || '').trim().slice(0, max);
  const store_name = value('name', 80);
  const owner = value('owner_name', 80);
  const phone = value('phone', 20);
  const address = value('address', 200);
  const password = String(body.password || '');
  if (!store_name || !owner) throw new AdminError(422, 'Nama toko dan nama Owner wajib diisi');
  if (!/^\d{8,15}$/.test(phone)) throw new AdminError(422, 'Nomor telepon harus 8-15 angka');
  if (password.length < 8) throw new AdminError(422, 'Password awal minimal 8 karakter');
  if (await store.tenantOfPhone(phone)) throw new AdminError(422, 'Nomor telepon sudah dipakai');
  const plan = body.plan || 'pro';
  if (!['pro', 'gratis'].includes(plan)) throw new AdminError(422, 'Pilih paket Pro atau Gratis');

  // Gratis = sama seperti toko tanpa masa coba.
  const free_days = plan === 'gratis' ? 0 : (await pricing()).free_days;
  const id = `t-${crypto.randomUUID().slice(0, 8)}`;
  const user = auth.newUser({ name: owner, phone, role: 'owner', password });
  const merchant = {
    ...seed().merchant,
    name: store_name, address, phone, email: '',
    service_amount: 0, google_review_url: '', last_updated_at: auth.stamp(),
  };
  await store.transaction(pool, async (client) => {
    await client.query(
      `INSERT INTO tenants (id, name, plan_id, status, paid_until, settings)
       VALUES ($1,$2,'internal','trial', CASE WHEN $4::int = 0 THEN ${TODAY} - ${GRACE_DAYS + 1} ELSE ${TODAY} + $4::int END, $3)`,
      [id, store_name, merchant, free_days],
    );
    await client.query("INSERT INTO branches (tenant_id, id, name, address, phone, updated_at) VALUES ($1,'branch-1','Cabang Pusat',$2,$3,$4)", [
      id, address, phone, auth.stamp(),
    ]);
    await roles.create(client, id);
    for (const [category, name] of [['cat-food', 'Makanan'], ['cat-drink', 'Minuman'], ['cat-snack', 'Camilan']]) {
      await client.query('INSERT INTO categories (tenant_id, id, name) VALUES ($1,$2,$3)', [id, category, name]);
    }
    await client.query(
      `INSERT INTO users (tenant_id, id, role_id, name, phone, password_hash, updated_at) VALUES ($1,$2,'role-owner',$3,$4,$5,$6)`,
      [id, user.id, owner, phone, user.password, user.last_updated_at],
    );
    await client.query("INSERT INTO user_branches (tenant_id, user_id, branch_id) VALUES ($1,$2,'branch-1')", [id, user.id]);
    await audit(client, adminId, 'tambah_toko', id, { owner, phone, ket: free_days ? `Coba Pro ${free_days} hari` : 'Paket Gratis' });
  });
}

// Catatan aktivitas pengguna toko. Kegagalan mencatat tidak membatalkan transaksinya.
async function record(tenantId, user, action, note = '') {
  await pool
    .query("INSERT INTO audit_logs (tenant_id, actor_type, actor_id, action, detail) VALUES ($1,'user',$2,$3,$4)", [
      tenantId, user.id, action, { nama: user.name, peran: user.role, ket: String(note).slice(0, 200) },
    ])
    .catch((error) => console.error('Log aktivitas:', error.message));
}

async function change(adminId, tenantId, action, body) {
  await store.transaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT to_char(paid_until,'YYYY-MM-DD') AS paid_until, status FROM tenants WHERE id=$1 FOR UPDATE`,
      [tenantId],
    );
    if (!rows.length) throw new AdminError(404, 'Toko tidak ditemukan');
    const old = rows[0];
    if (action === 'extend') {
      const length = Number(body.length);
      if (!Object.hasOwn(UNITS, body.unit)) throw new AdminError(422, 'Pilih satuan periode');
      const [part, max] = UNITS[body.unit];
      const period = `${length} ${body.unit}`;
      const amount = Number(body.amount);
      if (!Number.isInteger(length) || length < 1 || length > max) throw new AdminError(422, `Lama perpanjangan 1-${max} ${body.unit}`);
      if (!Number.isSafeInteger(amount) || amount < 0) throw new AdminError(422, 'Jumlah bayar harus angka, tidak negatif');
      // Masih aktif/tenggang: dihitung dari tanggal habis lama. Sudah terkunci: dari hari ini.
      const updated = await client.query(
        `UPDATE tenants SET paid_until = ((CASE WHEN paid_until + ${GRACE_DAYS} >= ${TODAY} THEN paid_until ELSE ${TODAY} END)
             + make_interval(${part} => $2))::date,
           status = CASE WHEN status='suspended' THEN status ELSE 'active' END
         WHERE id=$1 RETURNING to_char(paid_until,'YYYY-MM-DD') AS paid_until`,
        [tenantId, length],
      );
      const until = updated.rows[0].paid_until;
      await client.query(
        'INSERT INTO subscription_payments (tenant_id, admin_id, period, amount, old_until, new_until) VALUES ($1,$2,$3,$4,$5,$6)',
        [tenantId, adminId, period, amount, old.paid_until, until],
      );
      await audit(client, adminId, 'perpanjang', tenantId, { ket: `${period} · Rp ${amount.toLocaleString('id-ID')} · sampai ${until}`, amount, dari: old.paid_until, sampai: until });
    } else if (action === 'pro' || action === 'gratis') {
      // Saklar paket tanpa pembayaran. Gratis = tanggalnya dibuat sudah lewat masa tenggang.
      const until = action === 'pro' ? `'${UNLIMITED}'::date` : `${TODAY} - ${GRACE_DAYS + 1}`;
      await client.query(`UPDATE tenants SET paid_until = ${until}, status = CASE WHEN status='suspended' THEN status ELSE 'active' END WHERE id=$1`, [tenantId]);
      await audit(client, adminId, action === 'pro' ? 'jadikan_pro' : 'jadikan_gratis', tenantId, { ket: `sebelumnya sampai ${old.paid_until}`, dari: old.paid_until });
    } else {
      const status = action === 'suspend' ? 'suspended' : 'active';
      await client.query('UPDATE tenants SET status=$2 WHERE id=$1', [tenantId, status]);
      await audit(client, adminId, action === 'suspend' ? 'bekukan' : 'aktifkan', tenantId, {});
    }
  });
}

// Menghapus toko beserta seluruh datanya. Nama toko harus diketik ulang. Catatan aktivitas dipertahankan.
async function deleteTenant(adminId, tenantId, body) {
  await store.transaction(pool, async (client) => {
    const { rows } = await client.query('SELECT name FROM tenants WHERE id=$1 FOR UPDATE', [tenantId]);
    if (!rows.length) throw new AdminError(404, 'Toko tidak ditemukan');
    const { name } = rows[0];
    if (String(body.name || '').trim() !== name.trim()) throw new AdminError(422, 'Nama toko tidak cocok, toko tidak dihapus');
    // Anak dulu karena foreign key; order_items, user_branches, dan izin peran ikut terhapus (cascade).
    for (const table of ['sessions', 'orders', 'dining_tables', 'products', 'categories', 'users', 'roles', 'branches', 'subscription_payments']) {
      await client.query(`DELETE FROM ${table} WHERE tenant_id=$1`, [tenantId]);
    }
    await client.query('UPDATE audit_logs SET tenant_id=NULL WHERE tenant_id=$1', [tenantId]);
    await client.query('DELETE FROM tenants WHERE id=$1', [tenantId]);
    await audit(client, adminId, 'hapus_toko', null, { ket: name });
  });
}

async function requireTenant(tenantId) {
  const { rowCount } = await pool.query('SELECT 1 FROM tenants WHERE id=$1', [tenantId]);
  if (!rowCount) throw new AdminError(404, 'Toko tidak ditemukan');
}

// Angka pemakaian seluruh sistem.
async function stats() {
  const list = async (sql) => (await pool.query(sql)).rows;
  const [totals] = await list(`SELECT
    (SELECT count(*) FROM tenants t WHERE ${STATE} IN ('aktif','tenggang')) AS tenants_active,
    (SELECT count(*) FROM tenants) AS tenants_total,
    (SELECT count(*) FROM users WHERE is_active) AS users_active,
    (SELECT count(DISTINCT (tenant_id, user_id)) FROM sessions WHERE user_id IS NOT NULL AND expires_at > now()) AS users_signed_in,
    (SELECT count(*) FROM orders) AS orders_total,
    (SELECT count(*) FROM orders WHERE left(transaction_at,7) = to_char(${TODAY},'YYYY-MM')) AS orders_month,
    (SELECT COALESCE(sum(amount),0)::bigint FROM subscription_payments) AS revenue,
    (SELECT count(*) FROM subscription_payments) AS payments_count`);
  const series = (step, format, length, size) =>
    list(`SELECT to_char(d,'${format}') AS key, count(o.local_app_id) AS value
      FROM generate_series(date_trunc('${step}', ${TODAY}::timestamp) - interval '${size - 1} ${step}', date_trunc('${step}', ${TODAY}::timestamp), interval '1 ${step}') d
      LEFT JOIN orders o ON left(o.transaction_at, ${length}) = to_char(d,'${format}')
      GROUP BY d ORDER BY d`);
  return {
    ...totals,
    daily: await series('day', 'YYYY-MM-DD', 10, 30),
    monthly: await series('month', 'YYYY-MM', 7, 12),
    sources: await list(`SELECT CASE WHEN source='qr' THEN 'qr' WHEN local_app_id LIKE 'WB%' THEN 'web' ELSE 'app' END AS key, count(*) AS value
      FROM orders GROUP BY 1 ORDER BY 2 DESC`),
    roles: await list(`SELECT r.key, count(*) AS value FROM users u JOIN roles r ON r.tenant_id=u.tenant_id AND r.id=u.role_id
      WHERE u.is_active GROUP BY r.key ORDER BY 2 DESC`),
  };
}

// Admin biasa tidak menerima pendapatan, daftar admin, atau catatan milik orang lain.
async function overview(me) {
  const data = await everything(me.role === 'superadmin' ? null : me.id);
  data.me = { name: me.name, role: me.role };
  if (me.role === 'superadmin') {
    data.admins = (await pool.query("SELECT id, name, email, is_active FROM platform_admins WHERE role='admin' ORDER BY name")).rows;
  } else {
    delete data.stats.revenue;
    delete data.stats.payments_count;
  }
  return data;
}

// only = id admin: aktivitas dan pembayaran dibatasi pada miliknya sendiri.
const everything = async (only) => ({
  stats: await stats(),
  activity: (
    await pool.query(
      `SELECT to_char(l.created_at AT TIME ZONE 'Asia/Jakarta','YYYY-MM-DD HH24:MI') AS at, l.action, l.tenant_id, t.name AS store,
         COALESCE(l.detail->>'nama', a.email) AS actor, COALESCE(l.detail->>'peran', a.role) AS role, l.detail->>'ket' AS note
       FROM audit_logs l LEFT JOIN tenants t ON t.id=l.tenant_id
         LEFT JOIN platform_admins a ON l.actor_type='admin' AND a.id=l.actor_id
       WHERE $1::text IS NULL OR (l.actor_type='admin' AND l.actor_id=$1)
       ORDER BY l.id DESC LIMIT 300`,
      [only],
    )
  ).rows,
  pricing: await pricing(),
  today: (await pool.query(`SELECT to_char(${TODAY},'YYYY-MM-DD') AS d`)).rows[0].d,
  grace_days: GRACE_DAYS,
  tenants: (
    await pool.query(
      `SELECT t.id, t.name, ${STATE} AS state, to_char(t.paid_until,'YYYY-MM-DD') AS paid_until, t.paid_until - ${TODAY} AS days_left,
         (SELECT u.phone FROM users u JOIN roles r ON r.tenant_id=u.tenant_id AND r.id=u.role_id
           WHERE u.tenant_id=t.id AND r.key='owner' ORDER BY u.seq LIMIT 1) AS owner_phone,
         (SELECT count(*) FROM users u WHERE u.tenant_id=t.id) AS users,
         (SELECT count(*) FROM orders o WHERE o.tenant_id=t.id) AS orders,
         (SELECT left(max(o.transaction_at),10) FROM orders o WHERE o.tenant_id=t.id) AS last_order
       FROM tenants t ORDER BY t.name`,
    )
  ).rows,
  payments: (
    await pool.query(
      `SELECT t.name, COALESCE(p.period, p.months || ' bulan') AS period, p.amount, to_char(p.new_until,'YYYY-MM-DD') AS new_until,
         to_char(p.created_at AT TIME ZONE 'Asia/Jakarta','YYYY-MM-DD HH24:MI') AS at, a.name AS by
       FROM subscription_payments p JOIN tenants t ON t.id=p.tenant_id LEFT JOIN platform_admins a ON a.id=p.admin_id
       WHERE $1::text IS NULL OR p.admin_id=$1 ORDER BY p.id DESC LIMIT 50`,
      [only],
    )
  ).rows,
});

// Sesi panel: dipakai semua rute admin selain login.
async function authenticate(req) {
  const ip = clientIp(req);
  // Bawaan: panel hanya bisa dibuka dari komputer server (belum ada HTTPS).
  if (process.env.ADMIN_REMOTE !== '1' && !LOOPBACK.includes(ip)) {
    throw new AdminError(403, 'Panel Super Admin hanya bisa dibuka dari komputer server');
  }
  const hash = store.hashToken((req.headers.authorization || '').replace(/^Bearer /, ''));
  const { rows } = await pool.query(
    'SELECT a.id, a.role, a.name FROM sessions s JOIN platform_admins a ON a.id=s.admin_id WHERE s.token_hash=$1 AND s.expires_at > now() AND a.is_active',
    [hash],
  );
  if (!rows.length) throw new AdminError(401, 'Sesi berakhir, silakan masuk lagi');
  return { ...rows[0], hash };
}

async function requireSuper(req) {
  const me = await authenticate(req);
  if (me.role !== 'superadmin') throw new AdminError(403, 'Hanya Super Admin');
  return me;
}

const note = (adminId, action, tenantId = null, detail = {}) =>
  store.transaction(pool, (client) => audit(client, adminId, action, tenantId, detail));

async function handle(req, route, body) {
  const ip = clientIp(req);
  if (req.method === 'POST' && route === 'login') {
    if (process.env.ADMIN_REMOTE !== '1' && !LOOPBACK.includes(ip)) {
      throw new AdminError(403, 'Panel Super Admin hanya bisa dibuka dari komputer server');
    }
    return login(ip, body);
  }
  const me = await authenticate(req);
  const { hash } = me;
  const superOnly = () => {
    if (me.role !== 'superadmin') throw new AdminError(403, 'Hanya Super Admin');
  };
  if (req.method === 'GET' && route === 'overview') return overview(me);
  if (req.method === 'POST' && route === 'logout') {
    await pool.query('DELETE FROM sessions WHERE token_hash=$1', [hash]);
    return null;
  }
  if (req.method === 'POST' && route === 'tenants') {
    await createTenant(me.id, body);
    return overview(me);
  }
  if (req.method === 'POST' && route === 'settings') {
    superOnly();
    await savePricing(me.id, body);
    return overview(me);
  }
  const removal = /^tenants\/([\w-]+)\/delete$/.exec(route);
  if (req.method === 'POST' && removal) {
    superOnly();
    await deleteTenant(me.id, removal[1], body);
    return overview(me);
  }
  const match = /^tenants\/([\w-]+)\/(extend|pro|gratis|suspend|activate)$/.exec(route);
  if (req.method === 'POST' && match) {
    if (match[2] !== 'extend') superOnly();
    await change(me.id, match[1], match[2], body);
    return overview(me);
  }
  if (req.method === 'POST' && route === 'admins') {
    superOnly();
    await createAdmin(me.id, body);
    return overview(me);
  }
  const staff = /^admins\/([\w-]+)\/(activate|deactivate|password)$/.exec(route);
  if (req.method === 'POST' && staff) {
    superOnly();
    await changeAdmin(me.id, staff[1], staff[2], body);
    return overview(me);
  }
  throw new AdminError(404, 'Alamat API tidak ditemukan');
}

module.exports = { AdminError, init, handle, subscription, record, pricing, requireSuper, requireTenant, note };
