// Statistik kunjungan dan klik WhatsApp / email, tampil di dashboard cerdikdigital.id.
// Dikirim sebagai text/plain supaya tidak perlu preflight CORS; gagal kirim tidak mengganggu halaman.
(function () {
  if (!location.hostname.endsWith('.cerdikdigital.id')) return; // jangan hitung percobaan lokal

  function send(endpoint, data) {
    fetch('https://cerdikdigital.id/api/' + endpoint, {
      method: 'POST', mode: 'no-cors', keepalive: true, body: JSON.stringify(data),
    }).catch(function () {});
  }

  send('visits', { path: location.pathname, referrer: document.referrer || null });

  // Fase capture: tautan email memakai preventDefault untuk menyalin alamat.
  document.addEventListener('click', function (event) {
    var link = event.target.closest && event.target.closest('a[href]');
    if (!link) return;
    var href = link.getAttribute('href');
    var email = href.match(/^mailto:([^?]+)/i);
    var phone = href.match(/^https?:\/\/(?:wa\.me\/|api\.whatsapp\.com\/send\/?\?phone=)\+?(\d+)/i);
    if (!email && !phone) return;
    send('contact-clicks', {
      channel: email ? 'email' : 'whatsapp',
      target: email ? decodeURIComponent(email[1]) : phone[1],
      path: location.pathname,
    });
  }, true);
})();
