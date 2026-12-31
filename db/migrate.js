// Memindahkan data/db.json ke PostgreSQL sebagai usaha pertama.
// Jika db.json tidak ada, data contoh yang dipakai. Tidak menimpa data yang sudah ada.
const fs = require('fs');
const path = require('path');
const { isDeepStrictEqual } = require('util');
const { Pool, Client } = require('pg');
const store = require('../store');
const auth = require('../auth');
const { seed } = require('../seed');
const ROLES = require('./roles');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

async function createDatabase() {
  const url = new URL(store.DATABASE_URL);
  const name = decodeURIComponent(url.pathname.slice(1));
  url.pathname = '/postgres';
  const client = new Client({ connectionString: url.href });
  await client.connect();
  const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname=$1', [name]);
  if (!rowCount) await client.query(`CREATE DATABASE "${name.replace(/"/g, '""')}"`);
  await client.end();
}

function readSource() {
  const source = fs.existsSync(DB_FILE) ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) : seed();
  auth.migrate(source);
  source.tables = source.tables || [];
  // Sesi disimpan sebagai hash; yang kedaluwarsa atau tanpa pengguna dibuang.
  source.sessions = Object.fromEntries(
    Object.entries(source.sessions)
      .filter(([, s]) => s.expires > Date.now() && source.users.some((u) => u.id === s.user_id))
      .map(([token, s]) => [store.hashToken(token), s]),
  );
  return source;
}

// Membandingkan tanpa mempedulikan urutan kunci dan field kosong (null = tidak ada).
const clean = (value) =>
  JSON.parse(JSON.stringify(value), (key, v) => (v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null))
    : v));

async function main() {
  await createDatabase();
  const pool = new Pool({ connectionString: store.DATABASE_URL });
  try {
    const { rows } = await pool.query("SELECT to_regclass('public.tenants') AS found");
    if (!rows[0].found) await pool.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
    if ((await pool.query('SELECT 1 FROM tenants WHERE id=$1', [store.TENANT])).rowCount) {
      console.log('Data sudah ada di database, tidak ada yang diubah.');
      return;
    }

    const source = readSource();
    await store.transaction(pool, async (client) => {
      await client.query("INSERT INTO plans (id, name, price_monthly) VALUES ('internal','Internal',0) ON CONFLICT DO NOTHING");
      await client.query("INSERT INTO tenants (id, name, plan_id, status, paid_until) VALUES ($1,$2,'internal','active','2099-12-31')", [
        store.TENANT, source.merchant.name,
      ]);
      await ROLES.create(client, store.TENANT);
      await store.write(client, store.TENANT, source, store.emptySnapshot(), store.snapshot(source));
      await client.query('UPDATE users SET must_change_password=false WHERE tenant_id=$1', [store.TENANT]);
      await client.query('INSERT INTO user_branches (tenant_id, user_id, branch_id) SELECT tenant_id, id, $2 FROM users WHERE tenant_id=$1', [
        store.TENANT, source.branch.id,
      ]);

      // Periksa hasil baca ulang sebelum COMMIT; jika berbeda, semuanya dibatalkan.
      const loaded = await store.load(client, store.TENANT);
      for (const key of ['branch', 'merchant', 'categories', 'users', 'products', 'tables', 'orders', 'sessions']) {
        if (!isDeepStrictEqual(clean(loaded[key]), clean(source[key]))) throw new Error(`Hasil migrasi "${key}" tidak sama dengan sumber`);
      }
      console.log(`Selesai: ${loaded.orders.length} transaksi, ${loaded.products.length} produk, ${loaded.users.length} pengguna, ${loaded.tables.length} meja.`);
    });
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Migrasi gagal:', error.message);
  process.exit(1);
});
