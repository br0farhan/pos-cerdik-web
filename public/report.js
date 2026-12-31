// Laporan keuangan siap cetak (A4): harian, mingguan, bulanan, atau rentang tanggal.
const Report = (() => {
  const $ = (id) => document.getElementById(id);
  const { html } = Charts;
  const rupiah = (n) => (n < 0 ? '-' : '') + 'Rp ' + Math.abs(Math.round(n)).toLocaleString('id-ID');
  const count = (n) => Math.round(n).toLocaleString('id-ID');
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (s) => new Date(s + 'T00:00:00');
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const long = (d) => d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  const METHODS = { cash: 'Cash', qris: 'QRIS', debit: 'Debit', credit: 'Credit', transfer: 'Transfer' };
  const TYPES = { daily: 'Harian', weekly: 'Mingguan', monthly: 'Bulanan', range: 'Periode' };
  const sum = (list, key) => list.reduce((t, o) => t + (o[key] || 0), 0);
  const title = (s) => String(s || 'Lainnya').replace(/\b\w/g, (c) => c.toUpperCase());

  let data = { orders: [], merchant: {}, branch: {}, user: {} };

  function period() {
    const type = $('r-type').value;
    const today = iso(new Date());
    const anchor = parse($('r-date').value || today);
    if (type === 'daily') return { type, from: anchor, to: anchor };
    if (type === 'weekly') {
      // Minggu kerja Senin–Minggu.
      const from = addDays(anchor, -((anchor.getDay() + 6) % 7));
      return { type, from, to: addDays(from, 6) };
    }
    if (type === 'monthly') {
      const [y, m] = ($('r-month').value || today.slice(0, 7)).split('-').map(Number);
      return { type, from: new Date(y, m - 1, 1), to: new Date(y, m, 0) };
    }
    let from = parse($('r-from').value || today.slice(0, 8) + '01');
    let to = parse($('r-to').value || today);
    if (from > to) [from, to] = [to, from];
    return { type, from, to };
  }

  // Tabel dengan baris total opsional; kolom pertama teks, sisanya rata kanan.
  function table(head, rows, foot) {
    const row = (cells, tag) => html('tr', {}, ...cells.map((v, i) => html(tag, { textContent: v, className: i ? 'num' : '' })));
    const node = html('table', {}, html('thead', {}, row(head, 'th')), html('tbody', {}, ...rows.map((r) => row(r, 'td'))));
    if (!rows.length) node.tBodies[0].append(html('tr', {}, html('td', { colSpan: head.length, textContent: 'Tidak ada data.' })));
    else if (foot) node.append(html('tfoot', {}, row(foot, 'td')));
    return node;
  }

  const section = (heading, ...content) => html('section', {}, html('h3', { textContent: heading }), ...content);

  function group(list, keyOf) {
    const map = new Map();
    for (const item of list) {
      const key = keyOf(item);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(item);
    }
    return map;
  }

  function recap(paid, from, to) {
    const days = Math.round((to - from) / 86400000) + 1;
    const monthly = days > 62;
    const grouped = group(paid, (o) => o.transaction_at.slice(0, monthly ? 7 : 10));
    const rows = [...grouped.keys()].sort().map((key) => {
      const list = grouped.get(key);
      const label = monthly
        ? parse(key + '-01').toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })
        : parse(key).toLocaleDateString('id-ID', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
      return [label, count(list.length), rupiah(sum(list, 'subtotal_amount')), rupiah(sum(list, 'discount_amount')), rupiah(sum(list, 'service_amount')), rupiah(sum(list, 'tax_amount')), rupiah(sum(list, 'total_amount'))];
    });
    return section(
      monthly ? 'Rekap per bulan' : 'Rekap per hari',
      table([monthly ? 'Bulan' : 'Tanggal', 'Trx', 'Penjualan', 'Diskon', 'Service', 'Pajak', 'Total'], rows,
        ['Jumlah', count(paid.length), rupiah(sum(paid, 'subtotal_amount')), rupiah(sum(paid, 'discount_amount')), rupiah(sum(paid, 'service_amount')), rupiah(sum(paid, 'tax_amount')), rupiah(sum(paid, 'total_amount'))]),
    );
  }

  function render(next) {
    if (next) data = next;
    const { type, from, to } = period();
    for (const field of document.querySelectorAll('[data-for]')) field.hidden = !field.dataset.for.split(' ').includes(type);

    const list = data.orders
      .filter((o) => o.transaction_at.slice(0, 10) >= iso(from) && o.transaction_at.slice(0, 10) <= iso(to))
      .sort((a, b) => a.transaction_at.localeCompare(b.transaction_at));
    const paid = list.filter((o) => o.status === 'paid');
    const gross = sum(paid, 'subtotal_amount');
    const discount = sum(paid, 'discount_amount');
    const service = sum(paid, 'service_amount');
    const tax = sum(paid, 'tax_amount');
    const received = sum(paid, 'total_amount');
    const range = iso(from) === iso(to) ? long(from) : `${long(from)} – ${long(to)}`;

    const head = html(
      'header',
      { className: 'r-head' },
      html('img', { src: storeLogo(data.merchant) || 'img/brand/icon.svg', alt: '' }),
      html('div', {}, html('strong', { textContent: data.merchant.name || '' }), html('span', { textContent: data.branch.name || '' }), html('span', { textContent: data.branch.address || '' })),
      html('div', { className: 'r-title' }, html('h2', { textContent: `Laporan Keuangan ${TYPES[type]}` }), html('span', { textContent: range })),
    );

    const summary = table(
      ['Ringkasan', 'Jumlah'],
      [
        ['Penjualan kotor', rupiah(gross)],
        ['Diskon', rupiah(-discount)],
        ['Penjualan bersih', rupiah(gross - discount)],
        ['Service charge', rupiah(service)],
        ['Pajak', rupiah(tax)],
      ],
      ['Total diterima', rupiah(received)],
    );

    const info = table(
      ['Transaksi', 'Jumlah', 'Nilai'],
      [
        ['Lunas', 'paid'],
        ['Draf (belum dibayar)', 'draft'],
        ['Dibatalkan', 'cancelled'],
        ['Refund', 'refunded'],
      ].map(([label, status]) => {
        const found = list.filter((o) => o.status === status);
        return [label, count(found.length), rupiah(sum(found, 'total_amount'))];
      }).concat([['Rata-rata per transaksi lunas', '', rupiah(paid.length ? received / paid.length : 0)]]),
    );

    const breakdown = (map, labelOf) =>
      [...map].sort((a, b) => sum(b[1], 'total_amount') - sum(a[1], 'total_amount')).map(([key, items]) => [labelOf(key), count(items.length), rupiah(sum(items, 'total_amount'))]);

    const sold = new Map();
    for (const o of paid) {
      for (const d of o.details) {
        const item = sold.get(d.product_snapshot.name) || { qty: 0, value: 0 };
        item.qty += d.qty;
        item.value += d.subtotal;
        sold.set(d.product_snapshot.name, item);
      }
    }
    const products = [...sold].sort((a, b) => b[1].value - a[1].value);

    const detail =
      type === 'daily'
        ? section('Rincian transaksi lunas', table(['Jam · No. order', 'Pelanggan', 'Pembayaran', 'Total'],
            paid.map((o) => [`${o.transaction_at.slice(11, 16)} · ${o.local_app_id}`, o.customer_name, METHODS[o.payment_method] || '–', rupiah(o.total_amount)]),
            ['Jumlah', '', '', rupiah(received)]))
        : recap(paid, from, to);

    $('report').replaceChildren(
      head,
      html('div', { className: 'r-two' }, section('Pendapatan', summary), section('Status transaksi', info)),
      html('div', { className: 'r-two' },
        section('Metode pembayaran', table(['Metode', 'Trx', 'Total'], breakdown(group(paid, (o) => o.payment_method), (k) => METHODS[k] || title(k)), ['Jumlah', count(paid.length), rupiah(received)])),
        section('Jenis pesanan', table(['Jenis', 'Trx', 'Total'], breakdown(group(paid, (o) => o.order_type), title), ['Jumlah', count(paid.length), rupiah(received)])),
      ),
      detail,
      section('Penjualan produk (sebelum diskon dan pajak)',
        table(['Produk', 'Terjual', 'Nilai'], products.map(([name, p]) => [name, count(p.qty), rupiah(p.value)]),
          ['Jumlah', count(products.reduce((t, [, p]) => t + p.qty, 0)), rupiah(products.reduce((t, [, p]) => t + p.value, 0))])),
      html('div', { className: 'r-sign' },
        html('div', {}, html('span', { textContent: 'Dibuat oleh' }), html('b', { textContent: data.user.name || '' })),
        html('div', {}, html('span', { textContent: 'Disetujui oleh' }), html('b', { textContent: ' ' })),
      ),
      html('p', { className: 'r-note', textContent: `Dicetak ${new Date().toLocaleString('id-ID')} · Hanya transaksi lunas yang dihitung sebagai pendapatan.` }),
    );
    // Nama berkas saat "Simpan sebagai PDF".
    document.title = `Laporan ${TYPES[type]} ${iso(from)}${iso(from) === iso(to) ? '' : ' sd ' + iso(to)}`;
  }

  const today = new Date();
  $('r-date').value = iso(today);
  $('r-month').value = iso(today).slice(0, 7);
  $('r-from').value = iso(today).slice(0, 8) + '01';
  $('r-to').value = iso(today);
  for (const id of ['r-type', 'r-date', 'r-month', 'r-from', 'r-to']) $(id).addEventListener('change', () => render());
  $('r-print').addEventListener('click', () => print());

  return { render };
})();
