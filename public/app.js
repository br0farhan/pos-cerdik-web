(() => {
  const $ = (id) => document.getElementById(id);
  const { html } = Charts;
  const rupiah = (n) => 'Rp ' + Math.round(n).toLocaleString('id-ID');
  const count = (n) => Math.round(n).toLocaleString('id-ID');
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const STATUS = { paid: ['Lunas', 'var(--good)'], draft: ['Draf', 'var(--warn)'], cancelled: ['Batal', 'var(--critical)'], refunded: ['Refund', 'var(--serious)'] };
  const PAYMENT = [['cash', 'Cash'], ['qris', 'QRIS'], ['debit', 'Debit'], ['credit', 'Credit'], ['transfer', 'Transfer']];
  const CHANNELS = [
    { name: 'Dine In', color: 'var(--s1)', match: (t) => t === 'dine in' },
    { name: 'Take Away', color: 'var(--s2)', match: (t) => t === 'take away' },
    { name: 'Ojek Online', color: 'var(--s3)', match: (t) => t.endsWith('food') },
  ];

  let token = localStorage.getItem('pos-token');
  let orders = [];
  let products = [];
  let categories = [];
  let profile = { merchant: {}, branch: {}, user: {} };
  let users = [];
  let tables = [];
  let knownCalls = null;
  let knownOrders = null; // id transaksi yang sudah pernah dimuat
  let editingUser = null;
  // Menu per peran; server tetap memeriksa hak akses di setiap permintaan.
  const MENUS = {
    owner: ['dashboard', 'kasir', 'meja', 'transaksi', 'produk', 'laporan', 'pengguna', 'pengaturan', 'panduan'],
    leader: ['dashboard', 'kasir', 'meja', 'transaksi', 'produk', 'laporan', 'pengguna', 'panduan'],
    finance: ['dashboard', 'transaksi', 'laporan'],
    kasir: ['kasir', 'meja', 'transaksi', 'produk'],
  };
  const ROLE_NAMES = { owner: 'Owner', leader: 'Leader', finance: 'Finance', kasir: 'Kasir' };
  const role = () => profile.user.role;
  const canManage = () => role() === 'owner' || role() === 'leader';
  let events;
  let page = 0;
  let editing = null;
  const tableMode = new Set();

  async function api(path, options = {}) {
    const response = await fetch('/api/v1/' + path, {
      method: options.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: options.body && JSON.stringify(options.body),
    });
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 401 && path !== 'login') logout();
      throw new Error(result.message);
    }
    return result.data;
  }

  // ---------- Sesi ----------
  function logout() {
    // Data akun sebelumnya tidak boleh tersisa di layar.
    orders = [];
    products = [];
    users = [];
    tables = [];
    knownOrders = null;
    clearInterval(alertTimer);
    alertTimer = null;
    profile = { merchant: {}, branch: {}, user: {} };
    for (const id of ['kpis', 'orders', 'products', 'users', 'report', 'who', 'tables', 'pos-qr-list']) $(id).replaceChildren();
    for (const card of document.querySelectorAll('#page-dashboard .grid .card')) card.replaceChildren();
    localStorage.removeItem('pos-token');
    Pos.reset();
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
    token = null;
    events?.close();
    $('app').hidden = true;
    $('login').hidden = false;
  }

  $('eye').addEventListener('click', () => {
    const input = $('login').elements.password;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    $('eye').setAttribute('aria-pressed', show);
    $('eye').setAttribute('aria-label', show ? 'Sembunyikan password' : 'Tampilkan password');
  });

  $('login').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector('.primary');
    if (button.disabled) return;
    form.querySelector('.error').textContent = '';
    // Tombol dikunci selama diproses agar tidak terkirim dua kali.
    const busy = (on) => {
      button.disabled = on;
      button.classList.toggle('loading', on);
      button.textContent = on ? 'Memproses…' : 'Masuk';
    };
    busy(true);
    try {
      const data = await api('login', { method: 'POST', body: { phone: form.phone.value, password: form.password.value } });
      token = data.token;
      localStorage.setItem('pos-token', token);
      form.reset();
      start();
    } catch (error) {
      form.querySelector('.error').textContent = error.message;
    } finally {
      busy(false);
    }
  });
  $('logout').addEventListener('click', async () => {
    await api('logout', { method: 'POST' }).catch(() => {});
    logout();
    history.replaceState(null, '', location.pathname);
  });

  async function load() {
    const [allOrders, allProducts, allCategories, merchant, branch, user] = await Promise.all(
      ['orders/all', 'data/products?all=1', 'data/categories', 'data/merchant', 'data/branch', 'data/user'].map((path) => api(path)),
    );
    [orders, products, categories, profile] = [allOrders, allProducts, allCategories, { merchant, branch, user }];
    users = user.role === 'owner' || user.role === 'leader' ? await api('users') : [];
    tables = user.role === 'finance' ? [] : await api('tables');
    announce();
    render();
  }

  // Bunyi untuk pesanan dari meja atau aplikasi HP. Transaksi buatan kasir web (WB…) tidak perlu.
  function announce() {
    const incoming = knownOrders && orders.some((o) => !knownOrders.has(o.local_app_id) && !o.local_app_id.startsWith('WB'));
    knownOrders = new Set(orders.map((o) => o.local_app_id));
    const called = new Set(orders.filter((o) => o.call_cashier_at && o.status === 'draft' && !PAYING[o.pay_intent]).map((o) => o.local_app_id + o.call_cashier_at));
    const newCall = knownCalls && [...called].some((k) => !knownCalls.has(k));
    knownCalls = called;
    if ((incoming || newCall) && canSell()) Sound.play();
  }

  // Paket Gratis: tanpa QR meja, laporan keuangan, dan unduhan CSV. Server juga menolak di sisi QR dan pengguna.
  let plan = 'pro';
  async function showSubscription() {
    const sub = await api('subscription');
    const box = $('subscription');
    const date = sub.paid_until.split('-').reverse().join('-');
    let message = '';
    if (sub.state === 'gratis') message = 'Paket Gratis. Upgrade ke Pro untuk QR meja, laporan keuangan, dan karyawan tanpa batas.';
    else if (sub.state === 'tenggang') message = `Masa Pro habis ${date}. Perpanjang dalam ${sub.grace_left} hari agar fitur Pro tetap aktif.`;
    else if (sub.days_left <= 7) message = `Masa Pro berakhir ${date} (${sub.days_left} hari lagi).`;
    box.textContent = message;
    box.hidden = !message;
    plan = sub.plan;
    $('export').hidden = plan !== 'pro';
  }

  async function start() {
    $('login').hidden = true;
    $('app').hidden = false;
    $('loading').hidden = false;
    showSubscription().then(render).catch(() => {});
    try {
      await load();
    } finally {
      $('loading').hidden = true;
    }
    events?.close();
    events = new EventSource('/api/v1/events?token=' + encodeURIComponent(token));
    // Setiap perubahan dari HP atau website lain memuat ulang data.
    let timer;
    events.onmessage = () => {
      clearTimeout(timer);
      timer = setTimeout(load, 250);
    };
    let wasDown = false;
    events.onopen = () => {
      setLive(true);
      if (wasDown) load();
      wasDown = false;
    };
    events.onerror = () => {
      wasDown = true;
      setLive(false);
      // Jika sesi dicabut oleh owner, api() akan mengeluarkan pengguna.
      if (token) api('data/user').catch(() => {});
    };
  }

  // Sapaan, hari, tanggal, dan jam di header (mengikuti waktu perangkat).
  const clockFormat = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const dateFormat = new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const zone = new Intl.DateTimeFormat('id-ID', { timeZoneName: 'short' }).formatToParts().find((p) => p.type === 'timeZoneName').value;
  function tick() {
    const time = new Date();
    const hour = time.getHours();
    const part = hour < 4 ? 'malam' : hour < 11 ? 'pagi' : hour < 15 ? 'siang' : hour < 18 ? 'sore' : 'malam';
    const name = $('who').querySelector('strong')?.textContent;
    $('greeting').textContent = `Selamat ${part}${name ? ', ' + name : ''}`;
    $('clock').textContent = `${clockFormat.format(time).replace(/\./g, ':')} ${zone}`;
    $('today').textContent = dateFormat.format(time);
  }
  tick();
  setInterval(tick, 1000);

  function setLive(on) {
    $('live').textContent = on ? '● Terhubung langsung' : '● Terputus, mencoba lagi…';
    $('live').classList.toggle('on', on);
  }

  // ---------- Periode ----------
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const parse = (s) => new Date(s + 'T00:00:00');
  const dayOf = (o) => o.transaction_at.slice(0, 10);

  function period() {
    // Tengah malam, agar hitungan jumlah hari tidak bergeser.
    const today = addDays(new Date(), 0);
    const value = $('range').value;
    let from = today;
    let to = today;
    if (value === 'year') from = new Date(today.getFullYear(), 0, 1);
    else if (value === 'custom') {
      from = parse($('from').value || iso(addDays(today, -29)));
      to = parse($('to').value || iso(today));
      if (from > to) [from, to] = [to, from];
    } else if (value !== 'today') from = addDays(today, 1 - Number(value));
    return { from, to, days: Math.round((to - from) / 86400000) + 1 };
  }

  const inRange = (from, to) => orders.filter((o) => dayOf(o) >= iso(from) && dayOf(o) <= iso(to));
  const paidOnly = (list) => list.filter((o) => o.status === 'paid');
  const total = (list) => list.reduce((t, o) => t + o.total_amount, 0);
  const qty = (list) => list.reduce((t, o) => t + o.details.reduce((n, d) => n + d.qty, 0), 0);

  // ---------- Dashboard ----------
  function chartCard(id, title, subtitle, draw, head, rows, legendItems) {
    const card = $(id);
    const asTable = tableMode.has(id);
    const toggle = html('button', { className: 'ghost', type: 'button', textContent: asTable ? 'Grafik' : 'Tabel' });
    toggle.onclick = () => {
      tableMode[asTable ? 'delete' : 'add'](id);
      renderDashboard();
    };
    const body = html('div');
    card.replaceChildren(
      html('div', { className: 'card-head' }, html('div', {}, html('h2', { textContent: title }), html('p', { className: 'sub', textContent: subtitle })), toggle),
    );
    if (legendItems && !asTable) card.append(Charts.legend(legendItems));
    card.append(body);
    if (asTable) body.append(Charts.table(head, rows));
    else draw(body);
  }

  function kpi(label, value, current, previous) {
    const note = html('small');
    if (previous) {
      const change = ((current - previous) / previous) * 100;
      note.append(html('span', { className: change >= 0 ? 'up' : 'down', textContent: `${change >= 0 ? '▲' : '▼'} ${Math.abs(change).toFixed(1)}%` }), ' dari periode sebelumnya');
    } else note.textContent = 'Tidak ada pembanding';
    return html('article', { className: 'card kpi' }, html('span', { textContent: label }), html('b', { textContent: value }), note);
  }

  function renderDashboard() {
    const { from, to, days } = period();
    const list = inRange(from, to);
    const paid = paidOnly(list);
    const before = paidOnly(inRange(addDays(from, -days), addDays(from, -1)));
    const average = (l) => (l.length ? total(l) / l.length : 0);
    const label = `${from.toLocaleDateString('id-ID', { dateStyle: 'medium' })} – ${to.toLocaleDateString('id-ID', { dateStyle: 'medium' })}`;

    $('kpis').replaceChildren(
      kpi('Total penjualan', rupiah(total(paid)), total(paid), total(before)),
      kpi('Transaksi lunas', count(paid.length), paid.length, before.length),
      kpi('Rata-rata per transaksi', rupiah(average(paid)), average(paid), average(before)),
      kpi('Item terjual', count(qty(paid)), qty(paid), qty(before)),
    );

    // Bulanan selalu satu tahun penuh agar tren terlihat.
    const year = to.getFullYear();
    const monthly = CHANNELS.map((channel) => ({
      ...channel,
      values: MONTHS.map((_, m) =>
        total(paidOnly(orders).filter((o) => dayOf(o).startsWith(`${year}-${String(m + 1).padStart(2, '0')}`) && channel.match(o.order_type))),
      ),
    }));
    chartCard('c-monthly', `Grafik penjualan bulanan ${year}`, 'Per jenis pesanan, setahun penuh', (box) => Charts.columns(box, { labels: MONTHS, series: monthly, format: rupiah }),
      ['Bulan', ...monthly.map((s) => s.name)], MONTHS.map((m, i) => [m, ...monthly.map((s) => rupiah(s.values[i]))]), monthly);

    const statuses = Object.entries(STATUS).map(([key, [name, color]]) => ({ label: name, color, value: list.filter((o) => o.status === key).length }));
    chartCard('c-status', 'Status transaksi', label, (box) => Charts.donut(box, { items: statuses, format: count, centerLabel: 'Total' }),
      ['Status', 'Jumlah'], statuses.map((s) => [s.label, count(s.value)]));

    const dates = Array.from({ length: days }, (_, i) => addDays(from, i));
    const byDay = new Map();
    for (const o of paid) byDay.set(dayOf(o), (byDay.get(dayOf(o)) || 0) + o.total_amount);
    const dayValues = dates.map((d) => byDay.get(iso(d)) || 0);
    const dayLabels = dates.map((d) => `${d.getDate()} ${MONTHS[d.getMonth()]}`);
    chartCard('c-trend', 'Tren penjualan harian', label, (box) => Charts.line(box, { labels: dayLabels, values: dayValues, color: 'var(--s1)', name: 'Penjualan', format: rupiah }),
      ['Tanggal', 'Penjualan'], dayLabels.map((d, i) => [d, rupiah(dayValues[i])]));

    const payments = PAYMENT.map(([key, name], i) => ({ label: name, color: `var(--s${i + 1})`, value: total(paid.filter((o) => o.payment_method === key)) }));
    chartCard('c-payment', 'Metode pembayaran', 'Berdasarkan nilai penjualan', (box) => Charts.donut(box, { items: payments, format: rupiah, centerLabel: 'Total (Rp)' }),
      ['Metode', 'Nilai'], payments.map((p) => [p.label, rupiah(p.value)]));

    const sold = new Map();
    const perCategory = new Map();
    const categoryOf = new Map(products.map((p) => [p.id, p.category.name]));
    for (const o of paid) {
      for (const d of o.details) {
        const item = sold.get(d.product_snapshot.name) || { label: d.product_snapshot.name, value: 0, money: 0 };
        item.value += d.qty;
        item.money += d.subtotal;
        sold.set(item.label, item);
        const category = categoryOf.get(d.product_id) || 'Lainnya';
        perCategory.set(category, (perCategory.get(category) || 0) + d.subtotal);
      }
    }
    const best = [...sold.values()].sort((a, b) => b.value - a.value).slice(0, 8).map((i) => ({ ...i, extra: rupiah(i.money) }));
    chartCard('c-products', 'Produk terlaris', 'Jumlah porsi terjual', (box) => Charts.bars(box, { items: best, color: 'var(--s1)', format: (n) => count(n) + ' terjual' }),
      ['Produk', 'Terjual', 'Nilai'], best.map((i) => [i.label, count(i.value), i.extra]));

    const hours = Array.from({ length: 24 }, (_, h) => paid.filter((o) => Number(o.transaction_at.slice(11, 13)) === h).length);
    const used = hours.map((v, h) => (v ? h : null)).filter((h) => h !== null);
    const first = used.length ? Math.min(...used, 8) : 8;
    const last = used.length ? Math.max(...used, 21) : 21;
    const hourLabels = Array.from({ length: last - first + 1 }, (_, i) => String(first + i).padStart(2, '0'));
    const hourValues = hours.slice(first, last + 1);
    chartCard('c-hours', 'Jam ramai', 'Jumlah transaksi lunas per jam', (box) => Charts.columns(box, { labels: hourLabels, series: [{ name: 'Transaksi', color: 'var(--s1)', values: hourValues }], format: count }),
      ['Jam', 'Transaksi'], hourLabels.map((h, i) => [h + ':00', count(hourValues[i])]));

    const categoryItems = [...perCategory].map(([name, value]) => ({ label: name, value })).sort((a, b) => b.value - a.value);
    chartCard('c-category', 'Penjualan per kategori', label, (box) => Charts.bars(box, { items: categoryItems, color: 'var(--s1)', format: rupiah }),
      ['Kategori', 'Nilai'], categoryItems.map((i) => [i.label, rupiah(i.value)]));

    const types = ['dine in', 'take away', 'go food', 'grab food', 'shopee food'];
    const typeItems = types.map((t) => ({ label: t.replace(/\b\w/g, (c) => c.toUpperCase()), value: total(paid.filter((o) => o.order_type === t)) })).sort((a, b) => b.value - a.value).filter((i) => i.value);
    chartCard('c-channel', 'Penjualan per jenis pesanan', label, (box) => Charts.bars(box, { items: typeItems, color: 'var(--s1)', format: rupiah }),
      ['Jenis', 'Nilai'], typeItems.map((i) => [i.label, rupiah(i.value)]));
  }

  // ---------- Transaksi ----------
  function filteredOrders() {
    const { from, to } = period();
    const query = $('search').value.trim().toLowerCase();
    const status = $('status-filter').value;
    return inRange(from, to).filter((o) => (!status || o.status === status) && (!query || `${o.customer_name} ${o.customer_phone || ''} ${o.local_app_id}`.toLowerCase().includes(query)));
  }

  const itemsText = (o) => o.details.map((d) => `${d.qty}× ${d.product_snapshot.name}`).join(', ');

  const canSell = () => canManage() || role() === 'kasir';

  function orderActions(order) {
    const button = (label, action) => {
      const node = html('button', { type: 'button', className: 'ghost small', textContent: label });
      node.onclick = action;
      return node;
    };
    const stop = async (status, label) => {
      const reason = prompt(`Alasan ${label} ${order.local_app_id}:`);
      if (!reason?.trim()) return;
      try {
        await api('update-transaction-status/' + status, { method: 'POST', body: { local_app_id: order.local_app_id, reason } });
        await load();
      } catch (error) {
        alert(error.message);
      }
    };
    const actions = [button('Struk', () => Pos.receipt(order))];
    if (order.status === 'draft' && canSell()) actions.unshift(button('Bayar', () => Pos.pay(order)), button('Batal', () => stop('cancelled', 'pembatalan')));
    if (order.status === 'paid' && order.refund?.status === 'pending') {
      if (canApprove()) actions.push(...decisionButtons(order));
    } else if (order.status === 'paid' && canSell()) {
      actions.push(button(canManage() ? 'Refund' : 'Ajukan refund', () => stop('refunded', 'refund')));
    }
    return html('div', { className: 'actions' }, ...actions);
  }

  // ---------- Persetujuan refund ----------
  const canApprove = () => canManage() || role() === 'finance';
  const pendingRefunds = () => orders.filter((o) => o.status === 'paid' && o.refund?.status === 'pending');

  function decisionButtons(order) {
    const make = (label, className, run) => {
      const node = html('button', { type: 'button', className, textContent: label });
      node.onclick = run;
      return node;
    };
    const decide = async (action, note) => {
      try {
        await api('refunds/' + action, { method: 'POST', body: { local_app_id: order.local_app_id, note } });
        await load();
      } catch (error) {
        alert(error.message);
      }
    };
    return [
      make('Setujui', 'primary small', () => confirm(`Setujui refund ${order.local_app_id} sebesar ${rupiah(order.total_amount)}?`) && decide('approve', '')),
      make('Tolak', 'ghost small', () => {
        const note = prompt(`Alasan menolak refund ${order.local_app_id}:`);
        if (note?.trim()) decide('reject', note);
      }),
    ];
  }

  // Semua pengajuan yang menunggu, apa pun periode yang sedang dipilih.
  function renderRefundQueue() {
    const list = canApprove() ? pendingRefunds() : [];
    $('refund-queue').hidden = !list.length;
    $('refund-queue').replaceChildren(
      html('h2', { textContent: `${list.length} refund menunggu persetujuan` }),
      ...list.map((o) =>
        html('div', { className: 'refund-row' },
          html('div', {},
            html('strong', { textContent: `${o.local_app_id} · ${o.customer_name || '-'} · ${rupiah(o.total_amount)}` }),
            html('small', { textContent: `${o.refund.by_name}: ${o.refund.reason}` })),
          html('div', { className: 'actions' }, ...decisionButtons(o))),
      ),
    );
  }

  function statusCell(o) {
    const wait = o.status === 'paid' && o.refund?.status === 'pending';
    const rejected = o.status === 'paid' && o.refund?.status === 'rejected';
    const [name] = STATUS[o.status] || [o.status];
    const badge = html('span', { className: 'badge ' + (wait ? 'draft' : STATUS[o.status] ? o.status : ''), textContent: wait ? 'Menunggu refund' : name });
    if (!rejected) return html('td', {}, badge);
    return html('td', { title: `${o.refund.decided_name}: ${o.refund.note}` }, badge, html('small', { className: 'refund-note', textContent: 'Refund ditolak' }));
  }

  // Nama, nomor HP (jika diisi), dan nomor meja.
  const customerText = (o) => [o.customer_name, o.customer_phone].filter(Boolean).join(' · ');
  const typeText = (o) => o.order_type + (o.table_no ? ` · Meja ${o.table_no}` : '');

  // Pesanan dari QR yang belum dibayar, tampil di halaman Kasir.
  function renderQrOrders() {
    const waiting = orders.filter((o) => o.source === 'qr' && o.status === 'draft').sort((a, b) => a.transaction_at.localeCompare(b.transaction_at));
    $('pos-qr').hidden = !waiting.length;
    $('pos-qr-title').textContent = `Pesanan dari meja (${waiting.length})`;
    $('pos-qr-list').replaceChildren(
      ...waiting.map((o) =>
        html(
          'div',
          { className: 'qr-order' },
          html(
            'div',
            {},
            html('strong', { textContent: `Meja ${o.table_no} · ${customerText(o)}` }),
            ...(o.call_cashier_at ? [html('span', { className: 'badge call', textContent: INTENTS[o.pay_intent] || INTENTS.cashier })] : []),
            html('small', { textContent: `${o.transaction_at.slice(11, 16)} · ${o.details.map((d) => `${d.qty}× ${d.product_snapshot.name}${d.notes ? ` (${d.notes})` : ''}`).join(', ')}` }),
          ),
          html('b', { textContent: rupiah(o.total_amount) }),
          orderActions(o),
        ),
      ),
    );
  }

  // ---------- Pembayaran menunggu verifikasi (QRIS / transfer dari pelanggan) ----------
  const WAIT_SECONDS = 300; // pelanggan diminta menunggu maksimal 5 menit
  const PAYING = { qris: 'QRIS', va: 'Transfer / Virtual Account' };
  let alertTimer;
  let lastBeep = 0;

  const clock = (seconds) => `${String(Math.floor(Math.abs(seconds) / 60)).padStart(2, '0')}:${String(Math.abs(seconds) % 60).padStart(2, '0')}`;
  const pendingPayments = () => orders.filter((o) => o.status === 'draft' && o.call_cashier_at && PAYING[o.pay_intent]);

  let payOpen = null; // null: otomatis (terbuka jika 1-2 pesanan), true/false: pilihan pengguna

  function renderPayAlert() {
    const box = $('pay-alert');
    // Yang paling lama menunggu di paling atas.
    const list = (canSell() ? pendingPayments() : []).sort((a, b) => a.call_cashier_at - b.call_cashier_at);
    box.hidden = !list.length;
    if (!list.length) {
      clearInterval(alertTimer);
      alertTimer = null;
      box.replaceChildren();
      return;
    }
    const open = payOpen ?? list.length <= 2;
    const oldest = html('b', { className: 'pay-timer' });
    oldest.dataset.at = list[0].call_cashier_at;
    const toggle = html('button', { type: 'button', className: 'ghost small', textContent: open ? 'Sembunyikan ▴' : `Lihat ${list.length} ▾` });
    toggle.onclick = () => {
      payOpen = !open;
      renderPayAlert();
    };
    const rows = list.map((o) => {
      const timer = html('span', { className: 'pay-timer' });
      timer.dataset.at = o.call_cashier_at;
      const pay = html('button', { type: 'button', className: 'primary small', textContent: 'Bayar' });
      pay.onclick = () => Pos.pay(o);
      return html('div', { className: 'pay-row' }, html('span', { className: 'who', textContent: `Meja ${o.table_no} · ${o.customer_name}`, title: o.customer_name }), html('span', { textContent: `${o.pay_intent === 'qris' ? 'QRIS' : 'Transfer'} · ${rupiah(o.total_amount)}` }), timer, pay);
    });
    box.replaceChildren(
      html('div', { className: 'pay-head' }, html('strong', { textContent: `${list.length} pembayaran menunggu dicek` }), html('span', { className: 'hint' }, 'Terlama: ', oldest), toggle),
      ...(open ? [html('div', { className: 'pay-list' }, ...rows)] : []),
    );
    tickPayAlert();
    alertTimer = alertTimer || setInterval(tickPayAlert, 1000);
  }

  function tickPayAlert() {
    const nowSec = Math.floor(Date.now() / 1000);
    let overdue = false;
    for (const node of document.querySelectorAll('.pay-timer')) {
      const left = WAIT_SECONDS - (nowSec - Number(node.dataset.at));
      overdue = overdue || left < 0;
      node.textContent = left >= 0 ? `Sisa ${clock(left)}` : `Lewat ${clock(left)}`;
      node.classList.toggle('late', left < 0);
    }
    $('pay-alert').classList.toggle('late', overdue);
    // Bunyi berulang setiap 20 detik sampai kasir memproses.
    if (Date.now() - lastBeep > 20000) {
      lastBeep = Date.now();
      Sound.play();
    }
  }

  const INTENTS = { cashier: 'Memanggil kasir', qris: 'Bayar via QRIS, cek pembayaran', va: 'Bayar via transfer/VA, cek pembayaran' };

  function renderOrders() {
    renderRefundQueue();
    Pos.render({ products, categories, orders, ...profile });
    const list = filteredOrders();
    const size = 20;
    const pages = Math.max(1, Math.ceil(list.length / size));
    page = Math.min(page, pages - 1);
    const head = ['Waktu', 'No. order', 'Pelanggan', 'Jenis', 'Item', 'Pembayaran', 'Status', 'Total'];
    const rows = list.slice(page * size, (page + 1) * size).map((o) => {
      const cells = [o.transaction_at.replace('T', ' ').slice(0, 16), o.local_app_id, customerText(o), typeText(o), itemsText(o), o.payment_method || '–'].map((v) => html('td', { textContent: v }));
      cells[4].style.cssText = 'max-width:280px;overflow:hidden;text-overflow:ellipsis';
      cells[4].title = itemsText(o);
      cells.push(statusCell(o));
      cells.push(html('td', { className: 'num', textContent: rupiah(o.total_amount) }));
      if (canSell() || canApprove()) cells.push(html('td', {}, orderActions(o)));
      return html('tr', {}, ...cells);
    });
    $('orders').replaceChildren(
      rows.length
        ? html('table', {}, html('thead', {}, html('tr', {}, ...[...head, ...(canSell() || canApprove() ? ['Aksi'] : [])].map((h) => html('th', { textContent: h, className: h === 'Total' ? 'num' : '' })))), html('tbody', {}, ...rows))
        : html('p', { className: 'empty', textContent: 'Tidak ada transaksi.' }),
    );
    $('page-info').textContent = `Halaman ${page + 1} dari ${pages} · ${count(list.length)} transaksi`;
    $('prev').disabled = page === 0;
    $('next').disabled = page >= pages - 1;
  }

  $('export').addEventListener('click', () => {
    // Awalan petik mencegah teks dijalankan sebagai rumus di Excel.
    const safe = (v) => `"${String(v ?? '').replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
    const rows = [['Waktu', 'No. order', 'Pelanggan', 'No. HP', 'Meja', 'Jenis', 'Item', 'Pembayaran', 'Status', 'Total']].concat(
      filteredOrders().map((o) => [o.transaction_at, o.local_app_id, o.customer_name, o.customer_phone, o.table_no || '', o.order_type, itemsText(o), o.payment_method, o.status, o.total_amount]),
    );
    const blob = new Blob(['﻿' + rows.map((r) => r.map(safe).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const link = html('a', { href: URL.createObjectURL(blob), download: 'transaksi.csv' });
    link.click();
    URL.revokeObjectURL(link.href);
  });

  // ---------- Produk ----------
  const photoUrl = (photo) => (photo.startsWith('assets/') ? 'img/products/' + photo.split('/').pop() : photo);

  function renderProducts() {
    $('products').replaceChildren(
      ...products.map((p) => {
        const image = p.photo ? html('img', { src: photoUrl(p.photo), alt: '', loading: 'lazy' }) : html('div', { className: 'noimg' });
        const edit = html('button', { className: 'ghost', textContent: 'Ubah' });
        const remove = html('button', { className: 'ghost', textContent: 'Hapus' });
        edit.onclick = () => openProduct(p);
        remove.onclick = async () => {
          if (!confirm(`Hapus produk "${p.name}"?`)) return;
          try {
            await api('products/' + p.id, { method: 'DELETE' });
            await load();
          } catch (error) {
            alert(error.message);
          }
        };
        return html(
          'article',
          { className: 'product' + (p.is_active ? '' : ' inactive') },
          image,
          html('div', { className: 'body' }, html('strong', { textContent: p.name }), html('small', { textContent: p.category.name + (p.is_active ? '' : ' · disembunyikan') }), html('span', { textContent: rupiah(p.price) })),
          ...(canManage() ? [html('div', { className: 'actions' }, edit, remove)] : []),
        );
      }),
    );
  }

  function openProduct(product) {
    editing = product;
    const form = $('product-form');
    form.reset();
    form.querySelector('.error').textContent = '';
    form.querySelector('h2').textContent = product ? 'Ubah produk' : 'Tambah produk';
    form.category_id.replaceChildren(...categories.map((c) => html('option', { value: c.id, textContent: c.name })));
    if (product) {
      form.elements.name.value = product.name;
      form.category_id.value = product.category.id;
      form.price.value = product.price;
      form.price_online.value = product.price_go_food;
      form.description.value = product.description || '';
      form.is_pinned.checked = product.is_pinned;
      form.is_active.checked = product.is_active;
    }
    $('product-dialog').showModal();
  }

  const readFile = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

  $('product-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const error = form.querySelector('.error');
    const file = form.photo.files[0];
    error.textContent = '';
    if (file && file.size > 2 * 1024 * 1024) return (error.textContent = 'Ukuran foto maksimal 2 MB');
    try {
      const body = {
        name: form.elements.name.value,
        category_id: form.category_id.value,
        price: form.price.value,
        price_online: form.price_online.value,
        description: form.description.value,
        is_pinned: form.is_pinned.checked,
        is_active: form.is_active.checked,
        ...(file && { photo_data: await readFile(file) }),
      };
      await api(editing ? 'products/' + editing.id : 'products', { method: editing ? 'PUT' : 'POST', body });
      $('product-dialog').close();
      await load();
    } catch (e) {
      error.textContent = e.message;
    }
  });
  document.querySelector('[data-close]').onclick = () => $('product-dialog').close();
  $('add-product').onclick = () => openProduct(null);
  $('add-category').onclick = async () => {
    const name = prompt('Nama kategori baru');
    if (!name?.trim()) return;
    try {
      await api('categories', { method: 'POST', body: { name } });
      await load();
    } catch (error) {
      alert(error.message);
    }
  };

  // ---------- QR meja ----------
  function renderTables() {
    $('tables').replaceChildren(
      ...(tables.length
        ? tables.map((t) => {
            const print = html('button', { type: 'button', className: 'primary', textContent: 'Cetak' });
            const open = html('a', { href: t.url, target: '_blank', rel: 'noopener', textContent: 'Buka halaman pesan' });
            const remove = html('button', { type: 'button', className: 'ghost', textContent: 'Hapus' });
            print.onclick = () => Pos.tableQr(t);
            remove.onclick = async () => {
              if (!confirm(`Hapus QR meja ${t.number}? QR yang sudah dicetak tidak akan berlaku lagi.`)) return;
              try {
                await api('tables/' + t.id, { method: 'DELETE' });
                await load();
              } catch (error) {
                alert(error.message);
              }
            };
            return html('article', { className: 'table-card' }, html('h2', { textContent: 'Meja ' + t.number }), Qr.svg(t.url), open, html('div', { className: 'actions' }, remove, print));
          })
        : [html('p', { className: 'empty', textContent: 'Belum ada QR meja.' })]),
    );
  }

  $('table-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await api('tables', { method: 'POST', body: { number: $('table-number').value } });
      $('table-number').value = '';
      await load();
    } catch (error) {
      alert(error.message);
    }
  });

  // ---------- Pengguna (khusus owner) ----------
  function renderUsers() {
    const rows = users.map((u) => {
      const edit = html('button', { className: 'ghost', textContent: 'Ubah' });
      const remove = html('button', { className: 'ghost', textContent: 'Hapus', disabled: u.id === profile.user.id });
      edit.onclick = () => openUser(u);
      remove.onclick = async () => {
        if (!confirm(`Hapus pengguna "${u.name}"?`)) return;
        try {
          await api('users/' + u.id, { method: 'DELETE' });
          await load();
        } catch (error) {
          alert(error.message);
        }
      };
      return html(
        'tr',
        {},
        ...[u.name, u.phone, ROLE_NAMES[u.role], u.is_active ? 'Aktif' : 'Nonaktif'].map((v) => html('td', { textContent: v })),
        html('td', {}, html('div', { className: 'actions' }, edit, remove)),
      );
    });
    $('users').replaceChildren(
      html('table', {}, html('thead', {}, html('tr', {}, ...['Nama', 'Nomor telepon', 'Peran', 'Status', ''].map((h) => html('th', { textContent: h })))), html('tbody', {}, ...rows)),
    );
  }

  function openUser(user) {
    editingUser = user;
    const form = $('user-form');
    form.reset();
    // Leader hanya boleh membuat dan mengubah akun Kasir.
    for (const option of form.elements.role.options) option.hidden = option.disabled = role() !== 'owner' && option.value !== 'kasir';
    form.querySelector('.error').textContent = '';
    form.querySelector('h2').textContent = user ? 'Ubah pengguna' : 'Tambah pengguna';
    form.password.required = !user;
    form.password.placeholder = user ? 'Kosongkan jika tidak diganti' : 'Minimal 8 karakter';
    if (user) {
      form.elements.name.value = user.name;
      form.phone.value = user.phone;
      form.elements.role.value = user.role;
      form.is_active.checked = user.is_active;
    }
    $('user-dialog').showModal();
  }

  $('user-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const body = {
      name: form.elements.name.value,
      phone: form.phone.value,
      role: form.elements.role.value,
      password: form.password.value,
      is_active: form.is_active.checked,
    };
    try {
      await api(editingUser ? 'users/' + editingUser.id : 'users', { method: editingUser ? 'PUT' : 'POST', body });
      $('user-dialog').close();
      await load();
    } catch (error) {
      form.querySelector('.error').textContent = error.message;
    }
  });
  document.querySelector('[data-close-user]').onclick = () => $('user-dialog').close();
  $('add-user').onclick = () => openUser(null);

  // ---------- Pengaturan struk (khusus owner) ----------
  function renderSettings() {
    const form = $('settings-form');
    const m = profile.merchant;
    // Jangan menimpa isian yang sedang diketik saat data dimuat ulang.
    if (form.contains(document.activeElement)) return;
    form.tax_feature.checked = Boolean(m.tax_feature);
    form.tax_percentage.value = m.tax_percentage ?? 0;
    form.service_feature.checked = Boolean(m.service_feature);
    form.service_amount.value = rupiahInput(m.service_amount);
    form.google_review_url.value = m.google_review_url || '';
    const pay = m.payment_options || { cashier: true, qris: {}, va: {} };
    form.pay_cashier.checked = pay.cashier !== false;
    form.pay_qris.checked = Boolean(pay.qris?.enabled);
    form.pay_va.checked = Boolean(pay.va?.enabled);
    form.remove_qris.checked = false;
    form.qris_photo.value = '';
    form.remove_logo.checked = false;
    form.logo_photo.value = '';
    $('logo-preview').hidden = !m.receipt_logo;
    if (m.receipt_logo) $('logo-preview').src = storeLogo(m);
    $('qris-preview').hidden = !pay.qris?.image;
    if (pay.qris?.image) $('qris-preview').src = pay.qris.image;
    vaRows = (pay.va?.accounts || []).map((a) => ({ ...a }));
    renderVa();
    previewSettings();
  }

  // Daftar rekening virtual account (manual).
  let vaRows = [];
  function renderVa() {
    $('va-list').replaceChildren(
      ...vaRows.map((row, i) => {
        const field = (key, placeholder, props = {}) => {
          const input = html('input', { value: row[key] || '', placeholder, maxLength: 80, ...props });
          input.oninput = () => (row[key] = input.value);
          return input;
        };
        const remove = html('button', { type: 'button', className: 'ghost', textContent: 'Hapus' });
        remove.onclick = () => {
          vaRows.splice(i, 1);
          renderVa();
        };
        return html('div', { className: 'va-row' }, field('bank', 'Bank (mis. BCA)'), field('number', 'Nomor VA / rekening', { inputMode: 'numeric' }), field('name', 'Atas nama'), remove);
      }),
    );
  }
  $('va-add').onclick = () => {
    vaRows.push({ bank: '', number: '', name: '' });
    renderVa();
  };

  // Isian nominal langsung berformat rupiah saat diketik (Rp 5.000).
  const digits = (value) => Number(String(value).replace(/\D/g, '')) || 0;
  const rupiahInput = (value) => (digits(value) ? 'Rp ' + digits(value).toLocaleString('id-ID') : '');
  $('settings-form').service_amount.addEventListener('input', (event) => {
    event.target.value = rupiahInput(event.target.value);
  });

  // Contoh hitungan untuk pesanan Rp 100.000 agar owner melihat dampaknya.
  function previewSettings() {
    const form = $('settings-form');
    const tax = form.tax_feature.checked ? Number(form.tax_percentage.value) || 0 : 0;
    const service = form.service_feature.checked ? digits(form.service_amount.value) : 0;
    const money = (n) => 'Rp ' + Math.round(n).toLocaleString('id-ID');
    const rows = [['Subtotal', 100000], [`Pajak ${tax}%`, tax * 1000], ['Service', service], ['Total', 100000 + tax * 1000 + service]];
    $('settings-preview').replaceChildren(...rows.map(([label, value]) => html('p', {}, html('span', { textContent: label }), html('span', { textContent: money(value) }))));
  }
  $('settings-form').addEventListener('input', previewSettings);

  // Tab pengaturan.
  function showTab(name) {
    for (const tab of document.querySelectorAll('[data-tab]')) tab.setAttribute('aria-selected', tab.dataset.tab === name);
    for (const panel of document.querySelectorAll('[data-panel]')) panel.hidden = panel.dataset.panel !== name;
  }
  for (const tab of document.querySelectorAll('[data-tab]')) tab.onclick = () => showTab(tab.dataset.tab);
  // Isian tidak valid di tab tersembunyi: buka tabnya supaya pesannya terlihat.
  $('settings-form').addEventListener('invalid', (event) => showTab(event.target.closest('[data-panel]').dataset.panel), true);
  $('settings-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const msg = $('settings-msg');
    msg.style.color = '';
    msg.textContent = '';
    try {
      const file = form.qris_photo.files[0];
      const logo = form.logo_photo.files[0];
      await api('data/merchant', {
        method: 'PUT',
        body: {
          pay_cashier: form.pay_cashier.checked,
          pay_qris: form.pay_qris.checked,
          pay_va: form.pay_va.checked,
          remove_qris: form.remove_qris.checked,
          va_accounts: vaRows,
          ...(file && { qris_photo_data: await readFile(file) }),
          remove_logo: form.remove_logo.checked,
          ...(logo && { logo_data: await readFile(logo) }),
          tax_feature: form.tax_feature.checked,
          tax_percentage: form.tax_percentage.value,
          service_feature: form.service_feature.checked,
          service_amount: digits(form.service_amount.value),
          google_review_url: form.google_review_url.value,
        },
      });
      document.activeElement?.blur();
      await load();
      msg.style.color = 'var(--ok, green)';
      msg.textContent = 'Tersimpan';
    } catch (error) {
      msg.textContent = error.message;
    }
  });

  // ---------- Navigasi & render ----------
  const PAGES = { kasir: 'Kasir', dashboard: 'Dashboard', meja: 'QR Meja', transaksi: 'Transaksi', produk: 'Produk', laporan: 'Laporan', pengguna: 'Pengguna', pengaturan: 'Pengaturan', panduan: 'Panduan' };
  const allowed = () => (MENUS[role()] || []).filter((page) => plan === 'pro' || (page !== 'meja' && page !== 'laporan'));
  const current = () => (allowed().includes(location.hash.slice(1)) ? location.hash.slice(1) : allowed()[0]);

  // Toko yang punya logo sendiri memakai logo dan namanya di menu samping.
  function renderBrand() {
    const m = profile?.merchant;
    const own = Boolean(m?.receipt_logo);
    const box = $('side-brand');
    box.classList.toggle('own', own);
    box.querySelector('img').src = own ? storeLogo(m) : 'img/brand/icon.svg';
    const name = box.querySelector('span');
    if (own) name.replaceChildren(html('b', { textContent: m.name }), html('small', { textContent: 'cerdikpos' }));
    else name.replaceChildren('cerdik', html('span', { className: 'brand-accent', textContent: 'pos' }));
  }

  function render() {
    const name = current();
    if (!name) return;
    renderBrand();
    // Jumlah pengajuan refund terlihat di menu Transaksi.
    const waiting = canApprove() ? pendingRefunds().length : 0;
    const link = document.querySelector('nav a[href="#transaksi"]');
    if (waiting) link.dataset.badge = waiting;
    else delete link.dataset.badge;
    for (const link of document.querySelectorAll('nav a')) link.hidden = !allowed().includes(link.hash.slice(1));
    // Judul kelompok ikut hilang jika peran ini tidak punya menu di dalamnya.
    for (const group of document.querySelectorAll('.nav-group')) group.hidden = [...group.querySelectorAll('a')].every((a) => a.hidden);
    $('who').replaceChildren(html('strong', { textContent: profile.user.name }), html('span', { textContent: ROLE_NAMES[role()] }));
    tick(); // nama pengguna langsung muncul di sapaan
    for (const id of ['add-product', 'add-category']) $(id).hidden = !canManage();
    $('sound').hidden = !canSell();
    for (const key of Object.keys(PAGES)) $('page-' + key).hidden = key !== name;
    for (const link of document.querySelectorAll('nav a')) link.classList.toggle('active', link.hash === '#' + name);
    $('title').textContent = PAGES[name];
    $('filters').hidden = !['dashboard', 'transaksi'].includes(name);
    document.title = 'Cerdik Pos — ' + PAGES[name];
    $('tooltip').style.display = 'none';
    renderPayAlert();
    if (name === 'kasir') {
      Pos.render({ products, categories, orders, ...profile });
      renderQrOrders();
    } else if (name === 'meja') renderTables();
    else if (name === 'dashboard') renderDashboard();
    else if (name === 'transaksi') renderOrders();
    else if (name === 'produk') renderProducts();
    else if (name === 'laporan') Report.render({ orders, ...profile });
    else if (name === 'pengaturan') renderSettings();
    else if (name === 'panduan') Guide.render(token, profile.merchant);
    else if (name === 'pengguna') renderUsers();
  }

  addEventListener('hashchange', () => {
    document.body.classList.remove('menu-open');
    render();
  });
  $('menu').onclick = () => document.body.classList.add('menu-open');
  $('backdrop').onclick = () => document.body.classList.remove('menu-open');
  for (const id of ['range', 'from', 'to']) {
    $(id).addEventListener('change', () => {
      for (const field of document.querySelectorAll('.custom')) field.hidden = $('range').value !== 'custom';
      page = 0;
      render();
    });
  }
  $('search').addEventListener('input', () => ((page = 0), renderOrders()));
  $('status-filter').addEventListener('change', () => ((page = 0), renderOrders()));
  $('prev').onclick = () => (page--, renderOrders());
  $('next').onclick = () => (page++, renderOrders());

  // Grafik digambar ulang saat lebar layar berubah.
  let width = innerWidth;
  let resizeTimer;
  addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (innerWidth !== width && !$('app').hidden && current() === 'dashboard') renderDashboard();
      width = innerWidth;
    }, 200);
  });

  Pos.init({ api, reload: load });
  if (token) start().catch(() => logout());
  else logout();
})();
