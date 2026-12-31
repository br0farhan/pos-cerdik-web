// Ganti password pengguna: npm run reset-password -- <nomor telepon>
// Password diketik langsung di terminal (tidak tampil). Mulai ulang server sesudahnya.
const { Pool } = require('pg');
const store = require('../store');
const auth = require('../auth');
const ask = require('./ask');

async function main() {
  const phone = process.argv[2];
  if (!phone) throw new Error('Tulis nomor telepon: npm run reset-password -- 08xxxxxxxxxx');
  if (!process.stdin.isTTY) throw new Error('Jalankan di aplikasi Terminal agar password bisa diketik');
  const pool = new Pool({ connectionString: store.DATABASE_URL });
  try {
    const { rows } = await pool.query('SELECT tenant_id, id, name FROM users WHERE phone=$1', [phone]);
    if (!rows.length) throw new Error('Nomor telepon tidak ditemukan');
    console.log(`Akun: ${rows[0].name}`);
    const password = await ask('Password baru (minimal 8 karakter): ');
    if (password.length < 8) throw new Error('Password minimal 8 karakter');
    if ((await ask('Ulangi password baru: ')) !== password) throw new Error('Kedua password tidak sama');
    await store.transaction(pool, async (client) => {
      await client.query('UPDATE users SET password_hash=$3, updated_at=$4 WHERE tenant_id=$1 AND id=$2', [
        rows[0].tenant_id, rows[0].id, auth.hashPassword(password), auth.stamp(),
      ]);
      await client.query('DELETE FROM sessions WHERE tenant_id=$1 AND user_id=$2', [rows[0].tenant_id, rows[0].id]);
    });
    console.log('Password diganti. Mulai ulang server agar berlaku.');
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Gagal:', error.message);
  process.exit(1);
});
