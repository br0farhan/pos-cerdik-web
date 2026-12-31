CREATE TABLE IF NOT EXISTS subscription_payments (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id  text NOT NULL REFERENCES tenants,
  admin_id   text NOT NULL REFERENCES platform_admins,
  months     int NOT NULL CHECK (months BETWEEN 1 AND 36),
  amount     bigint NOT NULL CHECK (amount >= 0),
  old_until  date NOT NULL,
  new_until  date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Periode bisa hari, bulan, atau tahun. Kolom months hanya terisi pada catatan lama.
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS period text;
ALTER TABLE subscription_payments ALTER COLUMN months DROP NOT NULL;

-- Harga langganan dan penawaran gratis, diatur dari panel Super Admin (selalu satu baris).
CREATE TABLE IF NOT EXISTS platform_settings (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  price_month bigint NOT NULL DEFAULT 88000 CHECK (price_month >= 0),
  free_days   int NOT NULL DEFAULT 30 CHECK (free_days BETWEEN 0 AND 3650), -- 0 = gratis selamanya
  whatsapp    text NOT NULL DEFAULT '',
  updated_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO platform_settings (id) VALUES (true) ON CONFLICT DO NOTHING;

-- Paket bawaan untuk toko baru; di database kosong belum dibuat oleh migrasi.
INSERT INTO plans (id, name, price_monthly) VALUES ('internal','Internal',0) ON CONFLICT DO NOTHING;

-- Peran pengelola: superadmin (penuh) atau admin (hanya tambah toko dan perpanjang).
ALTER TABLE platform_admins ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'superadmin' CHECK (role IN ('superadmin','admin'));

-- Pengajuan refund Kasir yang menunggu keputusan Owner atau Finance.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund jsonb;

-- Peran Leader untuk toko yang sudah ada (toko baru mendapatkannya lewat db/roles.js).
INSERT INTO roles (tenant_id, id, key, name) SELECT id, 'role-leader', 'leader', 'Leader' FROM tenants ON CONFLICT DO NOTHING;
