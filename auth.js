// Akun pengguna, sesi login, dan hak akses per peran.
const crypto = require('crypto');

const ROLES = ['owner', 'leader', 'finance', 'kasir'];
const ALL = ROLES;
const CASHIER = ['owner', 'leader', 'kasir'];
// Owner dan Leader mengelola produk serta akun; batas Leader diperiksa lagi di server.js.
const MANAGER = ['owner', 'leader'];
const OWNER = ['owner'];
const APPROVER = ['owner', 'leader', 'finance'];
const SESSION_DAYS = 30;

// Siapa yang boleh memanggil apa. Rute yang tidak terdaftar hanya untuk owner.
function allowedRoles(method, route) {
  // QR meja dikelola kasir; alamatnya berisi token pemesanan, jadi finance tidak perlu melihatnya.
  if (route === 'tables' || route.startsWith('tables/')) return CASHIER;
  if (method === 'GET') return route === 'users' || route.startsWith('guide/') ? MANAGER : ALL;
  if (route === 'logout') return ALL;
  // Persetujuan refund: yang memutuskan bukan orang yang berjualan.
  if (route.startsWith('refunds/')) return APPROVER;
  if (route === 'sync-transactions' || route.startsWith('update-transaction-status/')) return CASHIER;
  if (/^(users|products|categories)(\/|$)/.test(route)) return MANAGER;
  return OWNER;
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${crypto.scryptSync(String(password), salt, 32).toString('hex')}`;
}

function checkPassword(password, stored) {
  const [salt] = stored.split(':');
  return crypto.timingSafeEqual(Buffer.from(hashPassword(password, salt)), Buffer.from(stored));
}

let lastStamp = 0;
// Aplikasi mobile memperbarui profil jika angka ini berbeda, jadi harus unik.
const stamp = () => (lastStamp = Math.max(lastStamp + 1, Math.floor(Date.now() / 1000)));

function newUser({ name, phone, role, password }) {
  return {
    id: `usr-${crypto.randomUUID().slice(0, 8)}`,
    name,
    phone,
    role,
    password: hashPassword(password),
    is_active: true,
    last_updated_at: stamp(),
  };
}

// Menambah akun bawaan ke data baru maupun data lama (satu akun).
function migrate(db) {
  if (!db.users) {
    db.users = [
      newUser({ name: 'Pemilik', phone: process.env.POS_PHONE || '0816100005', role: 'owner', password: process.env.POS_PASSWORD || '123456' }),
      newUser({ name: 'Kasir Cerdik', phone: '0816100001', role: 'kasir', password: 'kasir123' }),
      newUser({ name: 'Finance', phone: '0816100002', role: 'finance', password: 'finance123' }),
    ];
    delete db.token;
    delete db.user;
  }
  db.sessions = db.sessions || {};
}

const publicUser = ({ password, ...user }) => user;

module.exports = { ROLES, SESSION_DAYS, allowedRoles, hashPassword, checkPassword, newUser, migrate, publicUser, stamp };
