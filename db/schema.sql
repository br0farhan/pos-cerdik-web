-- POS Cerdik multi-tenant (PostgreSQL 16). Penjelasan: docs/rancangan-multi-tenant.md
-- Nilai transaksi dari aplikasi disimpan apa adanya (numeric).
BEGIN;

-- ---------- Platform (Super Admin) ----------
CREATE TABLE platform_admins (
  id            text PRIMARY KEY,
  name          text NOT NULL,
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE plans (
  id            text PRIMARY KEY,
  name          text NOT NULL,
  price_monthly bigint NOT NULL CHECK (price_monthly >= 0), -- per cabang
  max_users     int CHECK (max_users > 0),                  -- NULL = tanpa batas
  features      text[] NOT NULL DEFAULT '{}',               -- mis. {qr_meja,laporan}
  is_active     boolean NOT NULL DEFAULT true
);

CREATE TABLE tenants (
  id         text PRIMARY KEY,
  name       text NOT NULL,
  plan_id    text NOT NULL REFERENCES plans,
  status     text NOT NULL DEFAULT 'trial' CHECK (status IN ('trial','active','suspended')),
  paid_until date NOT NULL,
  settings   jsonb NOT NULL DEFAULT '{}', -- isi "merchant" sekarang: pajak, service, struk, cara bayar
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE branches (
  tenant_id text NOT NULL REFERENCES tenants,
  id        text NOT NULL,
  name      text NOT NULL,
  address   text NOT NULL DEFAULT '',
  phone     text NOT NULL DEFAULT '',
  timezone  text NOT NULL DEFAULT 'Asia/Jakarta',
  is_active boolean NOT NULL DEFAULT true,
  updated_at bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, id)
);

-- ---------- Pengguna dan hak akses ----------
CREATE TABLE permissions (
  key         text PRIMARY KEY,
  description text NOT NULL
);

CREATE TABLE roles (
  tenant_id text NOT NULL REFERENCES tenants,
  id        text NOT NULL,
  key       text NOT NULL, -- owner | manager | finance | kasir
  name      text NOT NULL,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, key)
);

CREATE TABLE role_permissions (
  tenant_id      text NOT NULL,
  role_id        text NOT NULL,
  permission_key text NOT NULL REFERENCES permissions,
  PRIMARY KEY (tenant_id, role_id, permission_key),
  FOREIGN KEY (tenant_id, role_id) REFERENCES roles ON DELETE CASCADE
);

-- Pengecualian per cabang atas izin peran, mis. refund Kasir diatur Manager cabang.
CREATE TABLE branch_role_permissions (
  tenant_id      text NOT NULL,
  branch_id      text NOT NULL,
  role_id        text NOT NULL,
  permission_key text NOT NULL REFERENCES permissions,
  allowed        boolean NOT NULL,
  PRIMARY KEY (tenant_id, branch_id, role_id, permission_key),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, role_id) REFERENCES roles ON DELETE CASCADE
);

CREATE TABLE users (
  seq       bigint GENERATED ALWAYS AS IDENTITY, -- urutan tampil
  tenant_id     text NOT NULL REFERENCES tenants,
  id            text NOT NULL,
  role_id       text NOT NULL,
  name          text NOT NULL,
  phone         text NOT NULL UNIQUE, -- unik se-platform: login cukup nomor + password
  password_hash text NOT NULL,
  must_change_password boolean NOT NULL DEFAULT true,
  is_active     boolean NOT NULL DEFAULT true,
  updated_at   bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, role_id) REFERENCES roles
);

CREATE TABLE user_branches (
  tenant_id text NOT NULL,
  user_id   text NOT NULL,
  branch_id text NOT NULL,
  PRIMARY KEY (tenant_id, user_id, branch_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches ON DELETE CASCADE
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY, -- token asli tidak disimpan
  tenant_id  text,
  user_id    text,
  admin_id   text REFERENCES platform_admins ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users ON DELETE CASCADE,
  -- sesi milik pengguna tenant ATAU super admin, tidak keduanya
  CHECK ((admin_id IS NULL AND tenant_id IS NOT NULL AND user_id IS NOT NULL)
      OR (admin_id IS NOT NULL AND tenant_id IS NULL AND user_id IS NULL))
);

-- ---------- Data usaha ----------
CREATE TABLE categories (
  seq       bigint GENERATED ALWAYS AS IDENTITY, -- urutan tampil
  tenant_id text NOT NULL REFERENCES tenants,
  id        text NOT NULL,
  name      text NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE products (
  seq       bigint GENERATED ALWAYS AS IDENTITY, -- urutan tampil
  tenant_id    text NOT NULL REFERENCES tenants,
  id           text NOT NULL,
  category_id  text NOT NULL,
  name         text NOT NULL,
  description  text NOT NULL DEFAULT '',
  price        bigint NOT NULL CHECK (price > 0),
  price_online bigint NOT NULL CHECK (price_online > 0),
  photo        text NOT NULL DEFAULT '',
  sort         int NOT NULL DEFAULT 0,
  is_pinned    boolean NOT NULL DEFAULT false,
  is_active    boolean NOT NULL DEFAULT true,
  updated_at   bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, category_id) REFERENCES categories
);

CREATE TABLE dining_tables (
  tenant_id text NOT NULL,
  id        text NOT NULL,
  branch_id text NOT NULL,
  number    int NOT NULL CHECK (number BETWEEN 1 AND 999),
  qr_token  text NOT NULL UNIQUE,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, branch_id, number),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches
);

CREATE TABLE orders (
  seq       bigint GENERATED ALWAYS AS IDENTITY, -- urutan tampil
  tenant_id      text NOT NULL,
  local_app_id   text NOT NULL, -- unik per tenant, bukan se-platform
  branch_id      text NOT NULL,
  invoice_no     text NOT NULL,
  status         text NOT NULL CHECK (status IN ('draft','paid','cancelled','refunded','closed')),
  source         text,
  order_type     text NOT NULL,
  customer_name  text NOT NULL DEFAULT '',
  customer_phone text,
  table_no       int NOT NULL DEFAULT 0,
  transaction_at text NOT NULL, -- jam lokal cabang, format dari aplikasi
  tax_percentage      numeric NOT NULL DEFAULT 0,
  discount_percentage numeric NOT NULL DEFAULT 0,
  service_percentage  numeric NOT NULL DEFAULT 0,
  subtotal_amount numeric NOT NULL DEFAULT 0,
  void_amount     numeric NOT NULL DEFAULT 0,
  discount_amount numeric NOT NULL DEFAULT 0,
  tax_amount      numeric NOT NULL DEFAULT 0,
  service_amount  numeric NOT NULL DEFAULT 0,
  total_amount    numeric NOT NULL DEFAULT 0,
  net_amount      numeric NOT NULL DEFAULT 0,
  paid_amount     numeric NOT NULL DEFAULT 0,
  return_amount   numeric NOT NULL DEFAULT 0,
  payment_method    text,
  payment_reference text,
  pay_intent        text,
  call_cashier_at   bigint,
  paid_at           text,
  notes      text,
  updated_at   bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, local_app_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches
);
CREATE INDEX orders_report_idx ON orders (tenant_id, branch_id, transaction_at DESC);

CREATE TABLE order_items (
  tenant_id     text NOT NULL,
  local_app_id  text NOT NULL,
  line_no       int NOT NULL,
  item_id       text NOT NULL,
  product_id    text NOT NULL, -- tanpa FK: riwayat tetap ada walau produk dihapus
  product_name  text NOT NULL,
  product_price numeric NOT NULL,
  product_photo text NOT NULL DEFAULT '',
  qty           numeric NOT NULL,
  subtotal      numeric NOT NULL,
  notes         text,
  is_void       boolean NOT NULL DEFAULT false,
  updated_at    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, local_app_id, line_no),
  FOREIGN KEY (tenant_id, local_app_id) REFERENCES orders ON DELETE CASCADE
);

CREATE TABLE audit_logs (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id  text REFERENCES tenants,
  actor_type text NOT NULL CHECK (actor_type IN ('user','admin')),
  actor_id   text NOT NULL,
  action     text NOT NULL,
  target     text,
  detail     jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_tenant_idx ON audit_logs (tenant_id, created_at DESC);

-- ---------- Daftar izin ----------
INSERT INTO permissions (key, description) VALUES
  ('transaksi.lihat',  'Melihat daftar transaksi'),
  ('transaksi.buat',   'Membuat pesanan dan menerima pembayaran'),
  ('transaksi.batal',  'Membatalkan pesanan belum dibayar'),
  ('transaksi.refund', 'Mengembalikan pembayaran'),
  ('laporan.lihat',    'Melihat dashboard dan laporan'),
  ('produk.lihat',     'Melihat produk dan kategori'),
  ('produk.kelola',    'Menambah, mengubah, menghapus produk dan kategori'),
  ('meja.kelola',      'Membuat dan menghapus QR meja'),
  ('pengaturan.ubah',  'Mengubah pajak, service, struk, cara bayar'),
  ('user.kelola',      'Mengelola pengguna'),
  ('role.kelola',      'Mengatur izin tiap peran'),
  ('role.kelola_kasir','Mengatur izin Kasir di cabang sendiri'),
  ('cabang.kelola',    'Mengelola cabang');

COMMIT;
