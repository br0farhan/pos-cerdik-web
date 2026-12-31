// Penyimpanan PostgreSQL. Server tetap bekerja pada objek `db` di memori;
// persist() hanya menulis baris yang berubah, dalam satu transaksi.
// Satu salinan memori per toko. Hanya untuk SATU proses server.
const crypto = require('crypto');
const { Pool, types } = require('pg');

types.setTypeParser(20, Number); // bigint
types.setTypeParser(1700, Number); // numeric

const DATABASE_URL = process.env.DATABASE_URL || 'postgres://localhost:5432/pos_cerdik';
const TENANT = 't1'; // toko pertama, hasil migrasi db.json
const pool = new Pool({ connectionString: DATABASE_URL });
pool.on('error', (error) => console.error('PostgreSQL:', error.message));

const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

const BRANCH_FIELDS = ['name', 'address', 'phone', 'timezone'];
const PRODUCT_FIELDS = ['category_id', 'name', 'description', 'price', 'photo', 'sort', 'is_pinned', 'is_active'];
const ORDER_FIELDS = [
  'invoice_no', 'status', 'source', 'order_type', 'customer_name', 'customer_phone', 'table_no', 'transaction_at',
  'tax_percentage', 'discount_percentage', 'service_percentage', 'subtotal_amount', 'void_amount', 'discount_amount',
  'tax_amount', 'service_amount', 'total_amount', 'net_amount', 'paid_amount', 'return_amount', 'payment_method',
  'payment_reference', 'pay_intent', 'call_cashier_at', 'paid_at', 'notes', 'refund',
];
const pick = (object, fields) => Object.fromEntries(fields.map((f) => [f, object[f] ?? null]));

function insert(client, table, row, conflict) {
  const columns = Object.keys(row);
  let sql = `INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(',')})`;
  if (conflict) sql += ` ON CONFLICT (${conflict}) DO UPDATE SET ${columns.map((c) => `${c}=EXCLUDED.${c}`).join(',')}`;
  return client.query(sql, Object.values(row));
}

const remove = (table, column) => (client, tenant, id) => client.query(`DELETE FROM ${table} WHERE tenant_id=$1 AND ${column}=$2`, [tenant, id]);

// Satu entri per koleksi: isi memori -> pasangan [id, nilai], cara menulis, cara menghapus.
const COLLECTIONS = {
  settings: {
    entries: (db) => [['merchant', db.merchant]],
    write: (c, tenant, id, merchant) => c.query('UPDATE tenants SET name=$2, settings=$3 WHERE id=$1', [tenant, merchant.name, merchant]),
  },
  branch: {
    entries: (db) => [[db.branch.id, db.branch]],
    write: (c, tenant, id, b) =>
      insert(c, 'branches', { tenant_id: tenant, id, ...pick(b, BRANCH_FIELDS), updated_at: b.last_updated_at || 0 }, 'tenant_id,id'),
  },
  categories: {
    entries: (db) => db.categories.map((x) => [x.id, x]),
    write: (c, tenant, id, x) => insert(c, 'categories', { tenant_id: tenant, id, name: x.name }, 'tenant_id,id'),
    remove: remove('categories', 'id'),
  },
  users: {
    entries: (db) => db.users.map((u) => [u.id, u]),
    write: (c, tenant, id, u) =>
      insert(c, 'users', {
        tenant_id: tenant, id, role_id: `role-${u.role}`, name: u.name, phone: u.phone,
        password_hash: u.password, is_active: u.is_active, updated_at: u.last_updated_at,
      }, 'tenant_id,id'),
    remove: remove('users', 'id'),
  },
  sessions: {
    entries: (db) => Object.entries(db.sessions),
    write: (c, tenant, hash, s) =>
      c.query(
        `INSERT INTO sessions (token_hash, tenant_id, user_id, expires_at) VALUES ($1,$2,$3,to_timestamp($4::float8/1000))
         ON CONFLICT (token_hash) DO UPDATE SET expires_at=EXCLUDED.expires_at`,
        [hash, tenant, s.user_id, s.expires],
      ),
    remove: remove('sessions', 'token_hash'),
  },
  products: {
    entries: (db) => db.products.map((p) => [p.id, p]),
    write: (c, tenant, id, p) =>
      insert(c, 'products', {
        tenant_id: tenant, id, ...pick(p, PRODUCT_FIELDS), price_online: p.price_go_food, updated_at: p.last_updated_at,
      }, 'tenant_id,id'),
    remove: remove('products', 'id'),
  },
  tables: {
    entries: (db) => db.tables.map((t) => [t.id, t]),
    write: (c, tenant, id, t, db) =>
      insert(c, 'dining_tables', { tenant_id: tenant, id, branch_id: db.branch.id, number: t.number, qr_token: t.token }, 'tenant_id,id'),
    remove: remove('dining_tables', 'id'),
  },
  orders: {
    entries: (db) => db.orders.map((o) => [o.local_app_id, o]),
    async write(c, tenant, id, o, db) {
      await insert(c, 'orders', {
        tenant_id: tenant, local_app_id: id, branch_id: db.branch.id, ...pick(o, ORDER_FIELDS), updated_at: o.last_updated_at,
      }, 'tenant_id,local_app_id');
      await c.query('DELETE FROM order_items WHERE tenant_id=$1 AND local_app_id=$2', [tenant, id]);
      for (const [i, d] of o.details.entries()) {
        await insert(c, 'order_items', {
          tenant_id: tenant, local_app_id: id, line_no: i, item_id: d.id, product_id: d.product_id,
          product_name: d.product_snapshot.name, product_price: d.product_snapshot.price, product_photo: d.product_snapshot.photo,
          qty: d.qty, subtotal: d.subtotal, notes: d.notes, is_void: d.is_void, updated_at: d.last_updated_at,
        });
      }
    },
    remove: remove('orders', 'local_app_id'),
  },
};

// Urutan penting karena foreign key: hapus anak dulu, tulis induk dulu.
const DELETE_ORDER = ['orders', 'tables', 'products', 'sessions', 'users', 'categories'];
const WRITE_ORDER = ['settings', 'branch', 'categories', 'users', 'sessions', 'products', 'tables', 'orders'];

const snapshot = (db) =>
  Object.fromEntries(
    Object.entries(COLLECTIONS).map(([name, c]) => [name, new Map(c.entries(db).map(([id, v]) => [id, JSON.stringify(v)]))]),
  );
const emptySnapshot = () => Object.fromEntries(Object.keys(COLLECTIONS).map((name) => [name, new Map()]));

async function load(client, tenantId) {
  const rows = async (sql) => (await client.query(sql, [tenantId])).rows;
  const [tenant] = await rows('SELECT settings FROM tenants WHERE id=$1');
  if (!tenant) throw new Error(`Toko "${tenantId}" tidak ditemukan`);
  const [branch] = await rows('SELECT * FROM branches WHERE tenant_id=$1 ORDER BY id LIMIT 1');

  const items = new Map();
  for (const r of await rows('SELECT * FROM order_items WHERE tenant_id=$1 ORDER BY local_app_id, line_no')) {
    if (!items.has(r.local_app_id)) items.set(r.local_app_id, []);
    items.get(r.local_app_id).push({
      id: r.item_id, sale_id: r.local_app_id, product_id: r.product_id,
      product_snapshot: { photo: r.product_photo, name: r.product_name, price: r.product_price },
      qty: r.qty, subtotal: r.subtotal, notes: r.notes, is_void: r.is_void, last_updated_at: r.updated_at,
    });
  }

  return {
    branch: { id: branch.id, ...pick(branch, BRANCH_FIELDS), last_updated_at: branch.updated_at },
    merchant: tenant.settings,
    categories: await rows('SELECT id, name FROM categories WHERE tenant_id=$1 ORDER BY seq'),
    users: (
      await rows(`SELECT u.*, r.key AS role FROM users u JOIN roles r ON r.tenant_id=u.tenant_id AND r.id=u.role_id
                  WHERE u.tenant_id=$1 ORDER BY u.seq`)
    ).map((u) => ({
      id: u.id, name: u.name, phone: u.phone, role: u.role, password: u.password_hash,
      is_active: u.is_active, last_updated_at: u.updated_at,
    })),
    sessions: Object.fromEntries(
      (await rows('SELECT token_hash, user_id, round(extract(epoch FROM expires_at)*1000)::bigint AS expires FROM sessions WHERE tenant_id=$1'))
        .map((s) => [s.token_hash, { user_id: s.user_id, expires: s.expires }]),
    ),
    products: (await rows('SELECT * FROM products WHERE tenant_id=$1 ORDER BY seq')).map((p) => ({
      id: p.id, ...pick(p, PRODUCT_FIELDS),
      price_go_food: p.price_online, price_grab_food: p.price_online, price_shopee_food: p.price_online,
      last_updated_at: p.updated_at,
    })),
    tables: await rows('SELECT id, number, qr_token AS token FROM dining_tables WHERE tenant_id=$1 ORDER BY number'),
    orders: (await rows('SELECT * FROM orders WHERE tenant_id=$1 ORDER BY seq')).map((o) => ({
      id: o.local_app_id, local_app_id: o.local_app_id, ...pick(o, ORDER_FIELDS),
      last_updated_at: o.updated_at, details: items.get(o.local_app_id) || [],
    })),
  };
}

async function transaction(pool, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await work(client);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function write(client, tenant, db, before, after) {
  for (const name of DELETE_ORDER) {
    for (const id of before[name].keys()) if (!after[name].has(id)) await COLLECTIONS[name].remove(client, tenant, id);
  }
  for (const name of WRITE_ORDER) {
    for (const [id, json] of after[name]) {
      if (before[name].get(id) !== json) await COLLECTIONS[name].write(client, tenant, id, JSON.parse(json), db);
    }
  }
}

async function open(tenantId) {
  const db = await load(pool, tenantId);
  let saved = snapshot(db);
  let queue = Promise.resolve();
  let generation = 0; // naik setiap memori dimuat ulang karena gagal simpan

  function persist() {
    const requested = generation;
    const job = queue.then(async () => {
      if (requested !== generation) throw new Error('Perubahan dibatalkan karena penyimpanan sebelumnya gagal');
      const after = snapshot(db);
      try {
        await transaction(pool, (client) => write(client, tenantId, db, saved, after));
        saved = after;
      } catch (error) {
        // Buang perubahan di memori supaya sama lagi dengan database.
        generation++;
        const fresh = await load(pool, tenantId).catch(() => null);
        if (fresh) {
          Object.assign(db, fresh);
          saved = snapshot(db);
        }
        throw error;
      }
    });
    queue = job.catch(() => {});
    return job;
  }

  return { db, persist };
}

// Menentukan toko dari nomor telepon, sesi, atau QR meja.
const find = async (sql, value) => (await pool.query(sql, [value])).rows[0]?.tenant_id;
const tenantOfPhone = (phone) => find('SELECT tenant_id FROM users WHERE phone=$1', phone);
const tenantOfSession = (hash) => find('SELECT tenant_id FROM sessions WHERE token_hash=$1 AND tenant_id IS NOT NULL', hash);
const tenantOfTable = (token) => find('SELECT tenant_id FROM dining_tables WHERE qr_token=$1', token);
const ping = () => pool.query('SELECT 1 FROM tenants LIMIT 1');

module.exports = { open, ping, tenantOfPhone, tenantOfSession, tenantOfTable, load, snapshot, emptySnapshot, write, transaction, hashToken, DATABASE_URL, TENANT };
