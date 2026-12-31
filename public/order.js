// Halaman pelanggan: dibuka dari QR meja, tanpa login.
(() => {
  const $ = (id) => document.getElementById(id);
  const html = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const rupiah = (n) => 'Rp ' + Math.round(n).toLocaleString('id-ID');
  const photoUrl = (photo) => (photo.startsWith('assets/') ? 'img/products/' + photo.split('/').pop() : photo);
  const token = new URLSearchParams(location.search).get('t') || '';
  const cart = new Map(); // id produk -> { qty, notes }
  let data;
  let category = '';
  let lastOrder = '';
  let lastTotal = 0;

  // Pelanggan diminta menunggu maksimal 5 menit sampai kasir selesai memeriksa.
  let waitTimer;
  function waitCountdown(node, message) {
    clearInterval(waitTimer);
    for (const button of document.querySelectorAll('#pay button.primary')) button.disabled = true;
    const end = Date.now() + 5 * 60000;
    const tick = () => {
      const left = Math.max(0, Math.round((end - Date.now()) / 1000));
      const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
      if (left > 0) node.textContent = `${message} Mohon tunggu, maksimal ${clock}.`;
      else {
        clearInterval(waitTimer);
        node.textContent = 'Belum terkonfirmasi? Tekan "Panggil kasir" agar kami membantu langsung.';
        for (const button of document.querySelectorAll('#pay button.primary')) button.disabled = false;
      }
    };
    tick();
    waitTimer = setInterval(tick, 1000);
  }

  // Cara bayar yang disiapkan owner: QRIS, virtual account/transfer, atau kasir.
  function showPay() {
    if (!lastOrder) return;
    const options = data.payment_options || { cashier: true };
    const box = $('pay');
    const parts = [html('h3', { textContent: 'Pilih cara bayar' })];
    const notify = async (method, message) => {
      try {
        await api(`/orders/${encodeURIComponent(lastOrder)}/pay`, { method });
        status.textContent = message;
        if (method !== 'cashier') waitCountdown(status, message);
      } catch (e) {
        status.textContent = e.message;
      }
    };
    const status = html('p', { className: 'pay-status', role: 'status' });
    if (options.qris?.enabled && options.qris.image) {
      const done = html('button', { type: 'button', className: 'primary', textContent: 'Saya sudah bayar via QRIS' });
      done.onclick = () => notify('qris', 'Terima kasih. Kasir akan memeriksa pembayaran Anda.');
      parts.push(html('div', { className: 'pay-card' }, html('strong', { textContent: 'QRIS' }), html('img', { src: options.qris.image, alt: 'QRIS', className: 'qris' }), html('small', { textContent: `Bayar tepat ${rupiah(lastTotal)}` }), done));
    }
    if (options.va?.enabled && options.va.accounts?.length) {
      const rows = options.va.accounts.map((a) => {
        const copy = html('button', { type: 'button', className: 'ghost', textContent: 'Salin' });
        copy.onclick = async () => {
          try {
            await navigator.clipboard.writeText(a.number);
            copy.textContent = 'Tersalin';
          } catch {
            copy.textContent = a.number;
          }
        };
        return html('div', { className: 'va-item' }, html('div', {}, html('b', { textContent: a.bank }), html('span', { textContent: a.number }), html('small', { textContent: a.name })), copy);
      });
      const done = html('button', { type: 'button', className: 'primary', textContent: 'Saya sudah transfer' });
      done.onclick = () => notify('va', 'Terima kasih. Kasir akan memeriksa pembayaran Anda.');
      parts.push(html('div', { className: 'pay-card' }, html('strong', { textContent: 'Transfer / Virtual Account' }), ...rows, html('small', { textContent: `Transfer tepat ${rupiah(lastTotal)}` }), done));
    }
    if (options.cashier !== false) {
      const call = html('button', { type: 'button', className: 'primary', textContent: 'Panggil kasir' });
      call.onclick = () => notify('cashier', 'Kasir sudah diberi tahu dan akan segera datang.');
      parts.push(html('div', { className: 'pay-card' }, html('strong', { textContent: 'Bayar di kasir' }), call));
    }
    box.replaceChildren(...parts, status);
    box.hidden = false;
  }

  async function api(path, body) {
    const response = await fetch(`/api/v1/public/tables/${encodeURIComponent(token)}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message);
    return result.data;
  }

  function change(id, delta) {
    const line = cart.get(id) || { qty: 0, notes: '' };
    line.qty = Math.min(99, line.qty + delta);
    if (line.qty > 0) cart.set(id, line);
    else cart.delete(id);
    renderMenu();
    renderSummary();
  }

  function renderMenu() {
    $('categories').replaceChildren(
      ...[{ id: '', name: 'Semua' }, ...data.categories].map((c) => {
        const tab = html('button', { type: 'button', className: c.id === category ? 'primary' : 'ghost', textContent: c.name });
        tab.onclick = () => ((category = c.id), renderMenu());
        return tab;
      }),
    );
    $('menu-list').replaceChildren(
      ...data.products
        .filter((p) => !category || p.category_id === category)
        .map((p) => {
          const line = cart.get(p.id);
          const plus = html('button', { type: 'button', className: line ? 'ghost' : 'primary', textContent: line ? '+' : 'Tambah', ariaLabel: 'Tambah ' + p.name });
          plus.onclick = () => change(p.id, 1);
          const controls = html('div', { className: 'qty' });
          if (line) {
            const minus = html('button', { type: 'button', className: 'ghost', textContent: '−', ariaLabel: 'Kurangi ' + p.name });
            minus.onclick = () => change(p.id, -1);
            controls.append(minus, html('b', { textContent: line.qty }));
          }
          controls.append(plus);
          const row = html(
            'div',
            { className: 'order-item' },
            p.photo ? html('img', { src: photoUrl(p.photo), alt: '', loading: 'lazy' }) : html('span', { className: 'noimg' }),
            html('div', {}, html('strong', { textContent: p.name }), html('span', { textContent: rupiah(p.price) })),
            controls,
          );
          if (line) {
            const note = html('input', { placeholder: 'Catatan (mis. tidak pedas)', value: line.notes, maxLength: 200 });
            note.oninput = () => (line.notes = note.value);
            row.append(note);
          }
          return row;
        }),
    );
  }

  // Perkiraan untuk pelanggan; total resmi dihitung server.
  function renderSummary() {
    let subtotal = 0;
    let count = 0;
    const lines = [];
    for (const [id, line] of cart) {
      const product = data.products.find((p) => p.id === id);
      subtotal += product.price * line.qty;
      count += line.qty;
      lines.push([`${line.qty}× ${product.name}`, rupiah(product.price * line.qty)]);
    }
    const { tax, service, discount } = data.percentages;
    const part = (p) => Math.round((subtotal * p) / 100);
    const row = ([label, value], strong) => html('div', { className: strong ? 'strong' : '' }, html('span', { textContent: label }), html('span', { textContent: value }));
    $('summary').replaceChildren(
      ...lines.map((l) => row(l)),
      ...(tax ? [row([`Pajak (${tax}%)`, rupiah(part(tax))])] : []),
      ...(service ? [row(['Service', rupiah(service)])] : []),
      ...(discount ? [row([`Diskon (${discount}%)`, '-' + rupiah(part(discount))])] : []),
      row(['Total', rupiah(subtotal + part(tax) + service - part(discount))], true),
    );
    $('send').disabled = !count;
    $('send').textContent = count ? `Kirim pesanan (${count} item)` : 'Pilih produk dulu';
  }

  async function load() {
    try {
      data = await api('');
    } catch (error) {
      $('order-form').hidden = true;
      $('status').hidden = false;
      $('status').textContent = error.message;
      return;
    }
    for (const id of cart.keys()) if (!data.products.some((p) => p.id === id)) cart.delete(id);
    document.title = `Meja ${data.table_no} — ${data.merchant}`;
    $('merchant').textContent = data.merchant;
    if (data.logo) $('merchant').prepend(Object.assign(document.createElement('img'), { src: data.logo, alt: '', className: 'order-logo' }));
    $('table').textContent = 'Meja ' + data.table_no;
    $('status').hidden = true;
    $('order-form').hidden = false;
    renderMenu();
    renderSummary();
  }

  $('order-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const error = $('order-form').querySelector('.error');
    error.textContent = '';
    $('send').disabled = true;
    try {
      const order = await api('/orders', {
        customer_name: $('name').value,
        customer_phone: $('phone').value,
        items: [...cart].map(([product_id, line]) => ({ product_id, qty: line.qty, notes: line.notes })),
      });
      cart.clear();
      $('order-form').hidden = true;
      $('done').hidden = false;
      $('done-text').textContent = `No. order ${order.local_app_id} · Total ${rupiah(order.total_amount)}.`;
      // Ulasan ditawarkan sebelum pelanggan ke kasir; tidak mewajibkan, karena Google tidak bisa dipaksa.
      if (data.google_review_url) {
        $('review-link').href = data.google_review_url;
        $('review-dialog').showModal();
      }
      lastOrder = order.local_app_id;
      lastTotal = order.total_amount;
      if (data.google_review_url) $('pay').hidden = true;
      else showPay();
      scrollTo(0, 0);
    } catch (e) {
      error.textContent = e.message;
      $('send').disabled = false;
    }
  });
  // Setelah ulasan (atau dilewati), pelanggan memilih cara bayar.
  $('review-dialog').addEventListener('close', showPay);
  $('review-skip').onclick = () => $('review-dialog').close();
  $('review-link').onclick = () => setTimeout(() => $('review-dialog').close(), 300);
  $('again').onclick = () => {
    $('done').hidden = true;
    load();
  };

  load();
})();
