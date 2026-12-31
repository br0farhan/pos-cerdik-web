// Membuat atau mengganti password Super Admin: npm run create-admin -- <email>
const crypto = require('crypto');
const { Pool } = require('pg');
const store = require('../store');
const auth = require('../auth');
const ask = require('./ask');

async function main() {
  const email = String(process.argv[2] || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Tulis email: npm run create-admin -- nama@domain.com');
  if (!process.stdin.isTTY) throw new Error('Jalankan di aplikasi Terminal agar password bisa diketik');
  const password = await ask('Password Super Admin (minimal 10 karakter): ');
  if (password.length < 10) throw new Error('Password minimal 10 karakter');
  if ((await ask('Ulangi password: ')) !== password) throw new Error('Kedua password tidak sama');
  const pool = new Pool({ connectionString: store.DATABASE_URL });
  try {
    const { rows } = await pool.query(
      `INSERT INTO platform_admins (id, name, email, password_hash) VALUES ($1,'Super Admin',$2,$3)
       ON CONFLICT (email) DO UPDATE SET password_hash=EXCLUDED.password_hash, is_active=true, role='superadmin' RETURNING id`,
      [`adm-${crypto.randomUUID().slice(0, 8)}`, email, auth.hashPassword(password)],
    );
    await pool.query('DELETE FROM sessions WHERE admin_id=$1', [rows[0].id]);
    console.log(`Akun Super Admin ${email} siap. Alamat panel: lihat keluaran server atau berkas admin-path.`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Gagal:', error.message);
  process.exit(1);
});
