// Alamat pengunjung sebenarnya. Di belakang reverse proxy (Caddy) sambungan datang dari loopback,
// jadi dipakai entri terakhir X-Forwarded-For (yang ditambahkan proxy, tidak bisa dipalsukan pengunjung).
const LOOPBACK = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];

function clientIp(req) {
  const socket = req.socket.remoteAddress;
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
  return LOOPBACK.includes(socket) && forwarded ? forwarded : socket;
}

module.exports = { clientIp, LOOPBACK };
