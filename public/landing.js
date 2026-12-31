// Harga dan nomor WhatsApp diatur dari panel Super Admin.
fetch('/api/public/pricing')
  .then((response) => response.json())
  .then(({ data }) => {
    const rupiah = (n) => 'Rp ' + Number(n).toLocaleString('id-ID');
    document.getElementById('price').textContent = rupiah(data.price_month);
    document.getElementById('per-day').textContent = `Cuma ${rupiah(Math.round(data.price_month / 3000) * 100)} per hari, sebulan pakai sistem Pro`;
    // Pendaftaran lewat WhatsApp; tanpa nomor, tombol tetap ke tautan bawaannya.
    if (!data.whatsapp) return;
    for (const link of document.querySelectorAll('[data-contact]')) {
      link.href = `https://wa.me/${data.whatsapp}?text=${encodeURIComponent('Halo, saya ingin memakai Cerdik Pos untuk toko saya.')}`;
    }
  })
  .catch(() => {
    document.getElementById('price').textContent = 'Hubungi kami';
  });

// Bagian halaman meluncur masuk saat mulai terlihat.
if ('IntersectionObserver' in window) {
  document.documentElement.classList.add('anim');
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('shown');
      observer.unobserve(entry.target);
    }
  }, { rootMargin: '0px 0px -8% 0px' });
  for (const item of document.querySelectorAll('.reveal')) observer.observe(item);
}

document.getElementById('year').textContent = new Date().getFullYear();

// Klik alamat email menyalinnya; tidak semua perangkat punya aplikasi email.
document.addEventListener('click', (event) => {
  const link = event.target.closest('a[href^="mailto:"]');
  if (!link) return;
  event.preventDefault();
  const email = decodeURIComponent(link.getAttribute('href').slice(7).split('?')[0]);
  const done = () => {
    link.classList.add('copied');
    setTimeout(() => link.classList.remove('copied'), 1800);
  };
  // Cara lama untuk halaman tanpa HTTPS, mis. dibuka lewat IP di Wi-Fi lokal.
  const fallback = () => {
    const box = Object.assign(document.createElement('textarea'), { value: email });
    document.body.append(box);
    box.select();
    const ok = document.execCommand('copy');
    box.remove();
    if (ok) done();
    else prompt('Salin alamat email:', email);
  };
  if (navigator.clipboard) navigator.clipboard.writeText(email).then(done, fallback);
  else fallback();
});
