// Kasir di website: cadangan jika aplikasi HP/tablet tidak bisa dipakai.
// Alurnya sama dengan aplikasi: keranjang -> draf -> bayar -> struk.
const Pos = (() => {
  const $ = (id) => document.getElementById(id);
  const { html } = Charts;
  const rupiah = (n) => 'Rp ' + Math.round(n).toLocaleString('id-ID');
  const title = (s) => String(s || '').replace(/\b\w/g, (c) => c.toUpperCase());
  const pad = (n) => String(n).padStart(2, '0');
  const stampNow = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  };
  const newId = () => {
    const d = new Date();
    const random = [...crypto.getRandomValues(new Uint8Array(5))].map((v) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[v % 32]).join('');
    return `WB${pad(d.getDate())}${pad(d.getMonth() + 1)}${random}`;
  };

  let api, reload;
  let data = { products: [], categories: [], merchant: {}, orders: [], user: {} };
  let cart = []; // { id, qty, note }
  let category = '';
  let orderId = null;
  let paying = null; // transaksi yang sedang dibayar
  let method = 'cash';
  let busy = false;

  const merchant = () => data.merchant;
  const orderType = () => $('pos-type').value;
  const priceOf = (p, type) => ({ 'go food': p.price_go_food, 'grab food': p.price_grab_food, 'shopee food': p.price_shopee_food })[type] ?? p.price;
  const photoUrl = (photo) => (photo.startsWith('assets/') ? 'img/products/' + photo.split('/').pop() : photo);

  function lines() {
    // Produk yang sudah dihapus atau disembunyikan keluar dari keranjang.
    cart = cart.filter((c) => data.products.some((p) => p.id === c.id && p.is_active));
    return cart.map((c) => {
      const product = data.products.find((p) => p.id === c.id);
      const price = priceOf(product, orderType());
      return { ...c, product, price, subtotal: price * c.qty };
    });
  }

  function totals() {
    const subtotal = lines().reduce((t, l) => t + l.subtotal, 0);
    const m = merchant();
    const percent = (name) => (m[name + '_feature'] ? m[name + '_percentage'] || 0 : 0);
    const part = (p) => Math.round((subtotal * p) / 100);
    const t = { subtotal, taxPercentage: percent('tax'), servicePercentage: 0, discountPercentage: percent('discount') };
    t.tax = part(t.taxPercentage);
    // Service nominal rupiah tetap per pesanan; kosong jika keranjang kosong.
    t.service = subtotal > 0 && m.service_feature ? m.service_amount || 0 : 0;
    t.discount = part(t.discountPercentage);
    t.total = subtotal + t.tax + t.service - t.discount;
    return t;
  }

  // ---------- Tampilan ----------
  function renderProducts() {
    const tabs = [{ id: '', name: 'Semua' }, ...data.categories].map((c) => {
      const tab = html('button', { type: 'button', className: c.id === category ? 'primary' : 'ghost', textContent: c.name });
      tab.onclick = () => ((category = c.id), renderProducts());
      return tab;
    });
    $('pos-categories').replaceChildren(...tabs);
    const query = $('pos-search').value.trim().toLowerCase();
    const list = data.products.filter((p) => p.is_active && (!category || p.category.id === category) && p.name.toLowerCase().includes(query));
    $('pos-products').replaceChildren(
      ...(list.length
        ? list.map((p) => {
            const button = html(
              'button',
              { type: 'button', className: 'pos-item' },
              p.photo ? html('img', { src: photoUrl(p.photo), alt: '', loading: 'lazy' }) : html('span', { className: 'noimg' }),
              html('strong', { textContent: p.name }),
              html('span', { textContent: rupiah(priceOf(p, orderType())) }),
            );
            button.onclick = () => add(p.id);
            return button;
          })
        : [html('p', { className: 'empty', textContent: 'Produk tidak ditemukan.' })]),
    );
  }

  function add(id) {
    const line = cart.find((c) => c.id === id);
    if (line) line.qty++;
    else cart.push({ id, qty: 1, note: '' });
    orderId = orderId || newId();
    renderCart();
  }

  function change(id, delta) {
    const line = cart.find((c) => c.id === id);
    line.qty += delta;
    if (line.qty <= 0) cart = cart.filter((c) => c !== line);
    if (!cart.length) orderId = null;
    renderCart();
  }

  function renderCart() {
    const list = lines();
    $('pos-order-id').textContent = list.length ? `Order #${orderId}` : 'Keranjang kosong';
    $('pos-lines').replaceChildren(
      ...list.map((l) => {
        const minus = html('button', { type: 'button', className: 'ghost', textContent: '−', ariaLabel: 'Kurangi ' + l.product.name });
        const plus = html('button', { type: 'button', className: 'ghost', textContent: '+', ariaLabel: 'Tambah ' + l.product.name });
        minus.onclick = () => change(l.id, -1);
        plus.onclick = () => change(l.id, 1);
        const note = html('input', { placeholder: 'Catatan', value: l.note, maxLength: 200 });
        note.oninput = () => (cart.find((c) => c.id === l.id).note = note.value);
        return html(
          'div',
          { className: 'pos-line' },
          html('div', {}, html('strong', { textContent: l.product.name }), html('small', { textContent: `${rupiah(l.price)} × ${l.qty} = ${rupiah(l.subtotal)}` })),
          html('div', { className: 'qty' }, minus, html('b', { textContent: l.qty }), plus),
          note,
        );
      }),
    );
    const t = totals();
    const row = (label, value, strong) => html('div', { className: strong ? 'strong' : '' }, html('span', { textContent: label }), html('span', { textContent: value }));
    $('pos-summary').replaceChildren(
      row('Subtotal', rupiah(t.subtotal)),
      ...(t.taxPercentage ? [row(`Pajak (${t.taxPercentage}%)`, rupiah(t.tax))] : []),
      ...(t.service ? [row('Service', rupiah(t.service))] : []),
      ...(t.discountPercentage ? [row(`Diskon (${t.discountPercentage}%)`, '-' + rupiah(t.discount))] : []),
      row('Total', rupiah(t.total), true),
    );
    for (const id of ['pos-draft', 'pos-pay', 'pos-clear']) $(id).disabled = !list.length || busy;
    $('pos-table-field').hidden = orderType() !== 'dine in';
    $('pos-jump').hidden = !list.length;
    $('pos-jump').textContent = `Lihat keranjang · ${list.reduce((n, l) => n + l.qty, 0)} item · ${rupiah(t.total)}`;
  }

  function render(next) {
    data = next;
    const types = (merchant().order_types || []).filter((o) => o.enable);
    const selected = orderType();
    $('pos-type').replaceChildren(...types.map((o) => html('option', { value: o.key, textContent: o.name })));
    if (types.some((o) => o.key === selected)) $('pos-type').value = selected;
    renderProducts();
    // Jangan menggambar ulang saat kasir sedang mengetik catatan.
    if (!$('pos-lines').contains(document.activeElement)) renderCart();
  }

  function reset() {
    cart = [];
    orderId = null;
    category = '';
    for (const id of ['pos-customer', 'pos-table', 'pos-search']) $(id).value = '';
    for (const id of ['pos-products', 'pos-lines', 'pos-summary', 'receipt-print']) $(id).replaceChildren();
  }

  // ---------- Simpan & bayar ----------
  function buildOrder() {
    const form = $('pos-form');
    if (!form.reportValidity()) return null;
    const t = totals();
    return {
      local_app_id: orderId,
      status: 'draft',
      order_type: orderType(),
      customer_name: $('pos-customer').value.trim(),
      table_no: orderType() === 'dine in' ? Number($('pos-table').value) || 0 : 0,
      tax_percentage: t.taxPercentage,
      discount_percentage: t.discountPercentage,
      service_percentage: t.servicePercentage,
      transaction_at: stampNow(),
      subtotal_amount: t.subtotal,
      void_amount: 0,
      discount_amount: t.discount,
      tax_amount: t.tax,
      service_amount: t.service,
      total_amount: t.total,
      net_amount: t.total,
      details: lines().map((l) => ({
        product_id: l.id,
        product_snapshot: { photo: l.product.photo, name: l.product.name, price: l.price },
        qty: l.qty,
        subtotal: l.subtotal,
        notes: l.note || null,
      })),
    };
  }

  function clearCart() {
    cart = [];
    orderId = null;
    $('pos-customer').value = '';
    $('pos-table').value = '';
    renderCart();
  }

  function notify(message) {
    $('pos-message').textContent = message;
    setTimeout(() => $('pos-message').textContent === message && ($('pos-message').textContent = ''), 4000);
  }

  async function saveDraft() {
    const order = buildOrder();
    if (!order || busy) return;
    busy = true;
    renderCart();
    try {
      await api('sync-transactions', { method: 'POST', body: [order] });
      busy = false;
      clearCart();
      notify(`Draf ${order.local_app_id} tersimpan.`);
      await reload();
    } catch (error) {
      busy = false;
      renderCart();
      notify(error.message);
    }
  }

  // order dari keranjang (fromCart) atau draf yang sudah ada di server.
  function pay(order, fromCart = false) {
    paying = { order, fromCart };
    method = 'cash';
    const form = $('pay-form');
    form.reset();
    form.querySelector('.error').textContent = '';
    $('pay-total').textContent = rupiah(order.total_amount);
    renderPay();
    $('pay-dialog').showModal();
  }

  function renderPay() {
    const total = paying.order.total_amount;
    const methods = (merchant().payment_methods || []).filter((m) => m.enable);
    $('pay-methods').replaceChildren(
      ...methods.map((m) => {
        const button = html('button', { type: 'button', className: m.key === method ? 'primary' : 'ghost', textContent: m.name });
        button.onclick = () => ((method = m.key), renderPay());
        return button;
      }),
    );
    const cash = method === 'cash';
    $('pay-cash').hidden = !cash;
    $('pay-reference').hidden = cash;
    const input = $('pay-form').amount;
    const amounts = [...new Set([total, ...[10000, 20000, 50000, 100000].map((n) => Math.ceil(total / n) * n)])];
    $('pay-quick').replaceChildren(
      ...amounts.map((n, i) => {
        const button = html('button', { type: 'button', className: 'ghost', textContent: i ? rupiah(n) : 'Uang pas' });
        button.onclick = () => ((input.value = n), renderChange());
        return button;
      }),
    );
    renderChange();
  }

  function renderChange() {
    const received = Number($('pay-form').amount.value) || 0;
    const total = paying.order.total_amount;
    const valid = method !== 'cash' || received >= total;
    $('pay-change').textContent = method === 'cash' && received >= total ? `Kembalian: ${rupiah(received - total)}` : '';
    $('pay-submit').disabled = !valid || busy;
  }

  async function submitPayment(event) {
    event.preventDefault();
    if (busy) return;
    const form = $('pay-form');
    const { order, fromCart } = paying;
    const received = method === 'cash' ? Number(form.amount.value) : order.total_amount;
    const reference = method === 'cash' ? '' : form.reference.value.trim();
    if (method !== 'cash' && !reference) return (form.querySelector('.error').textContent = 'Isi nomor referensi pembayaran');
    if (received < order.total_amount) return;
    busy = true;
    renderChange();
    try {
      // Pesanan baru disimpan sebagai draf dulu; jika bayar gagal, bisa diulang dari menu Transaksi.
      if (fromCart) await api('sync-transactions', { method: 'POST', body: [order] });
      await api('update-transaction-status/paid', {
        method: 'POST',
        body: { local_app_id: order.local_app_id, paid_amount: received, payment_method: method, payment_reference: reference },
      });
      busy = false;
      $('pay-dialog').close();
      if (fromCart) clearCart();
      receipt({ ...order, status: 'paid', payment_method: method, paid_amount: received, return_amount: received - order.total_amount });
      await reload();
    } catch (error) {
      busy = false;
      renderChange();
      form.querySelector('.error').textContent = error.message;
    }
  }

  // ---------- Struk 58 mm ----------
  const pair = (left, right, strong) => html('div', { className: 'r-line' + (strong ? ' strong' : '') }, html('span', { textContent: left }), html('span', { textContent: right }));
  const rule = () => html('hr');
  const center = (text, strong) => html('p', { className: strong ? 'strong' : '', textContent: text });

  function showReceipt(heading, content) {
    const logo = storeLogo(merchant());
    $('receipt-body').replaceChildren(...(logo ? [html('img', { src: logo, alt: '', className: 'r-logo' })] : []), center(merchant().name, true), center(merchant().address), rule(), ...content);
    $('receipt-title').textContent = heading;
    $('receipt-dialog').showModal();
  }

  function receipt(order) {
    showReceipt('Struk', [
      pair('No. Order', order.local_app_id),
      pair('Waktu', order.transaction_at.replace('T', ' ').slice(0, 16)),
      pair('Pelanggan', order.customer_name || '-'),
      ...(order.customer_phone ? [pair('No. HP', order.customer_phone)] : []),
      pair('Tipe', title(order.order_type)),
      ...(order.table_no ? [pair('Meja', String(order.table_no))] : []),
      rule(),
      ...order.details.map((d) => pair(`${d.qty}× ${d.product_snapshot.name}`, rupiah(d.subtotal))),
      rule(),
      pair('Subtotal', rupiah(order.subtotal_amount)),
      ...(order.tax_amount ? [pair(`Pajak (${order.tax_percentage}%)`, rupiah(order.tax_amount))] : []),
      ...(order.service_amount ? [pair('Service', rupiah(order.service_amount))] : []),
      ...(order.discount_amount ? [pair('Diskon', '-' + rupiah(order.discount_amount))] : []),
      pair('Total', rupiah(order.total_amount), true),
      ...(order.status === 'paid'
        ? [pair('Bayar (' + title(order.payment_method) + ')', rupiah(order.paid_amount)), pair('Kembali', rupiah(order.return_amount || 0))]
        : [center(order.status === 'draft' ? 'BELUM DIBAYAR' : title(order.status).toUpperCase(), true)]),
      rule(),
      center(merchant().receipt_notes || ''),
    ]);
  }

  // QR meja, dicetak lewat printer struk yang sama.
  function tableQr(table) {
    showReceipt('QR Meja ' + table.number, [center('MEJA ' + table.number, true), Qr.svg(table.url), center('Pindai untuk memesan', true), center('Bayar di kasir')]);
  }

  // Rekap penjualan hari ini (pengganti "Print Settlement" di aplikasi).
  function settlement() {
    const today = stampNow().slice(0, 10);
    const paid = data.orders.filter((o) => o.status === 'paid' && o.transaction_at.slice(0, 10) === today);
    const items = new Map();
    const methods = new Map();
    for (const o of paid) {
      methods.set(o.payment_method, (methods.get(o.payment_method) || 0) + o.total_amount);
      for (const d of o.details) {
        const item = items.get(d.product_snapshot.name) || { qty: 0, value: 0 };
        item.qty += d.qty;
        item.value += d.subtotal;
        items.set(d.product_snapshot.name, item);
      }
    }
    showReceipt('Rekap hari ini', [
      center('SETTLEMENT ' + today, true),
      center('Kasir: ' + data.user.name),
      rule(),
      ...[...items].map(([name, i]) => pair(`${i.qty}× ${name}`, rupiah(i.value))),
      rule(),
      ...[...methods].map(([key, value]) => pair(title(key), rupiah(value))),
      pair(`Total (${paid.length} trx)`, rupiah(paid.reduce((t, o) => t + o.total_amount, 0)), true),
    ]);
  }

  function printReceipt() {
    const area = $('receipt-print');
    area.replaceChildren(...[...$('receipt-body').children].map((n) => n.cloneNode(true)));
    document.body.classList.add('printing-receipt');
    // Panjang kertas mengikuti isi struk.
    const height = Math.ceil((area.scrollHeight * 25.4) / 96) + 8;
    const page = html('style', { textContent: `@page { size: 58mm ${height}mm; margin: 0; }` });
    document.head.append(page);
    addEventListener(
      'afterprint',
      () => {
        page.remove();
        document.body.classList.remove('printing-receipt');
      },
      { once: true },
    );
    print();
  }

  function init(options) {
    ({ api, reload } = options);
    $('pos-search').addEventListener('input', renderProducts);
    $('pos-type').addEventListener('change', () => (renderProducts(), renderCart()));
    $('pos-form').addEventListener('submit', (event) => event.preventDefault());
    $('pos-draft').onclick = saveDraft;
    $('pos-pay').onclick = () => {
      const order = buildOrder();
      if (order) pay(order, true);
    };
    $('pos-clear').onclick = () => confirm('Kosongkan keranjang?') && clearCart();
    $('pos-settlement').onclick = settlement;
    $('pos-jump').onclick = () => $('pos-form').scrollIntoView({ behavior: 'smooth' });
    $('pay-form').addEventListener('submit', submitPayment);
    $('pay-form').amount.addEventListener('input', renderChange);
    $('pay-cancel').onclick = () => $('pay-dialog').close();
    $('receipt-close').onclick = () => $('receipt-dialog').close();
    $('receipt-do-print').onclick = printReceipt;
  }

  return { init, render, reset, pay, receipt, tableQr };
})();
