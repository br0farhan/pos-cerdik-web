// Izin bawaan per peran. Owner mendapat semua.
const ROLES = {
  owner: ['Owner', null],
  leader: ['Leader', [
    'transaksi.lihat', 'transaksi.buat', 'transaksi.batal', 'transaksi.refund', 'laporan.lihat',
    'produk.lihat', 'produk.kelola', 'meja.kelola', 'role.kelola_kasir',
  ]],
  manager: ['Manager', [
    'transaksi.lihat', 'transaksi.buat', 'transaksi.batal', 'transaksi.refund', 'laporan.lihat',
    'produk.lihat', 'produk.kelola', 'meja.kelola', 'role.kelola_kasir',
  ]],
  finance: ['Finance', ['transaksi.lihat', 'laporan.lihat', 'produk.lihat']],
  kasir: ['Kasir', ['transaksi.lihat', 'transaksi.buat', 'transaksi.batal', 'produk.lihat', 'meja.kelola']],
};

async function create(client, tenantId) {
  for (const [key, [name, permissions]] of Object.entries(ROLES)) {
    await client.query('INSERT INTO roles (tenant_id, id, key, name) VALUES ($1,$2,$3,$4)', [tenantId, `role-${key}`, key, name]);
    await client.query(
      `INSERT INTO role_permissions (tenant_id, role_id, permission_key)
       SELECT $1, $2, key FROM permissions WHERE $3::text[] IS NULL OR key = ANY($3)`,
      [tenantId, `role-${key}`, permissions],
    );
  }
}

module.exports = { create };
