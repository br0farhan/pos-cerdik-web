(() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  let token = sessionStorage.getItem('pos-admin-token');
  const rupiah = (n) => 'Rp' + Number(n).toLocaleString('id-ID');
  const date = (d) => d.split('-').reverse().join('-');

  // Alamat API mengikuti alamat rahasia panel.
  const API = new URL('api/', document.currentScript.src).pathname;
  async function api(route, body) {
    const response = await fetch(API + route, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: body && JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 401 && route !== 'login') show(false);
      throw new Error(result.message);
    }
    return result.data;
  }

  function show(signedIn) {
    if (!signedIn) {
      token = null;
      sessionStorage.removeItem('pos-admin-token');
    }
    $('login').hidden = signedIn;
    $('panel').hidden = !signedIn;
  }

  async function act(tenant, action, body, question) {
    if (question && !confirm(question)) return;
    $('message').textContent = '';
    try {
      render(await api(`tenants/${tenant.id}/${action}`, body));
    } catch (error) {
      $('message').textContent = error.message;
    }
  }

  // Sama dengan hitungan server: dari tanggal habis lama, atau dari hari ini jika sudah lewat tenggang.
  function extendedDate(paidUntil, length, unit) {
    const day = (text) => new Date(text + 'T00:00:00Z');
    const limit = day(paidUntil);
    limit.setUTCDate(limit.getUTCDate() + latest.grace_days);
    const result = day(limit >= day(latest.today) ? paidUntil : latest.today);
    if (unit === 'hari') result.setUTCDate(result.getUTCDate() + length);
    else {
      // Akhir bulan dibulatkan ke bawah, mis. 31 Jan + 1 bulan = 28 Feb.
      const original = result.getUTCDate();
      result.setUTCDate(1);
      result.setUTCMonth(result.getUTCMonth() + length * (unit === 'tahun' ? 12 : 1));
      const last = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
      result.setUTCDate(Math.min(original, last));
    }
    return result.toISOString().slice(0, 10);
  }

  let chosen = null; // toko yang sedang diperpanjang

  function updatePreview() {
    const { duration: length, unit } = $('extend-form').elements;
    length.max = { hari: 365, bulan: 36, tahun: 5 }[unit.value];
    $('extend-preview').textContent = length.value && length.checkValidity()
      ? `Aktif sampai ${date(extendedDate(chosen.paid_until, Number(length.value), unit.value))}`
      : `Isi 1 sampai ${length.max} ${unit.value}`;
  }

  function openExtend(t) {
    const form = $('extend-form');
    chosen = t;
    form.reset();
    form.elements.duration.value = 1;
    form.querySelector('.error').textContent = '';
    $('extend-title').textContent = `Perpanjang ${t.name}`;
    $('extend-now').textContent = `Sekarang aktif sampai ${date(t.paid_until)}.`;
    suggestAmount();
    updatePreview();
    $('extend-dialog').showModal();
  }

  // Akun satu toko: lihat, ganti password, hapus. Hanya Super Admin.
  async function openAccounts(t) {
    const note = $('accounts-note');
    note.textContent = '';
    $('accounts-title').textContent = `Akun ${t.name}`;
    $('accounts').replaceChildren(el('p', { className: 'empty', textContent: 'Memuat…' }));
    $('delete-store').onclick = () => deleteStore(t);
    $('accounts-dialog').showModal();

    const load = async (route, body, done) => {
      note.textContent = '';
      try {
        list(await api(`tenants/${t.id}/users${route}`, body));
        if (done) {
          note.textContent = done;
          await refresh();
        }
      } catch (error) {
        note.textContent = error.message;
      }
    };
    const list = (users) => $('accounts').replaceChildren(...users.map((user) => {
      const reset = el('button', { type: 'button', className: 'ghost', textContent: 'Ganti password' });
      reset.onclick = () => {
        const password = prompt(`Password baru untuk ${user.name} (min. 8 karakter)`);
        if (password) load(`/${user.id}/password`, { password }, `Password ${user.name} diganti`);
      };
      const erase = el('button', { type: 'button', className: 'ghost', textContent: 'Hapus' });
      erase.onclick = () => confirm(`Hapus akun ${user.name} (${user.phone})?`) && load(`/${user.id}/delete`, {}, `Akun ${user.name} dihapus`);
      return el('article', { className: 'admin-row' },
        el('div', {}, el('b', { textContent: user.name }), el('small', { textContent: `${user.phone} · ${ROLES[user.role] || user.role}` })),
        el('span', { className: 'pill', textContent: user.is_active ? 'Aktif' : 'Nonaktif' }),
        el('div', { className: 'row-actions' }, reset, erase));
    }));
    await load('');
  }

  async function deleteStore(t) {
    const paid = latest.payments.some((p) => p.name === t.name) ? ' Riwayat pembayarannya ikut terhapus, jadi pendapatan langganan berkurang.' : '';
    const name = prompt(`Hapus ${t.name} beserta semua akun, produk, dan pesanannya? Tidak bisa dikembalikan.${paid}\n\nKetik nama toko untuk melanjutkan:`);
    if (name === null) return;
    try {
      render(await api(`tenants/${t.id}/delete`, { name }));
      $('accounts-dialog').close();
      $('message').textContent = `${t.name} dihapus`;
    } catch (error) {
      $('accounts-note').textContent = error.message;
    }
  }

  const STATES = { '': 'Semua', aktif: 'Aktif', tenggang: 'Tenggang', gratis: 'Gratis', dibekukan: 'Dibekukan' };
  let filter = '';

  function row(t) {
    const initials = t.name.split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase();
    const hue = [...t.id].reduce((total, c) => total + c.charCodeAt(0), 0) % 5;
    const stat = (value, label) => el('div', { className: 'store-stat' }, el('b', { textContent: value }), el('small', { textContent: label }));
    const extend = el('button', { type: 'button', className: 'primary', textContent: 'Perpanjang' });
    extend.onclick = () => openExtend(t);
    const frozen = t.state === 'dibekukan';
    const toggle = el('button', { type: 'button', className: 'ghost', textContent: frozen ? 'Aktifkan' : 'Bekukan' });
    toggle.onclick = () => act(t, frozen ? 'activate' : 'suspend', {},
      frozen ? `Aktifkan kembali ${t.name}?` : `Bekukan ${t.name}? Semua penggunanya tidak bisa memakai aplikasi.`);
    const accounts = el('button', { type: 'button', className: 'ghost', textContent: 'Akun' });
    accounts.onclick = () => openAccounts(t);
    const free = t.state === 'gratis';
    const unlimited = !free && t.days_left > 3650; // lebih dari 10 tahun dianggap tanpa batas
    const plan = el('button', { type: 'button', className: 'ghost', textContent: free ? 'Jadikan Pro' : 'Jadikan Gratis' });
    plan.onclick = () => act(t, free ? 'pro' : 'gratis', {}, free
      ? `Jadikan ${t.name} Pro? Berlaku tanpa batas waktu dan tidak dicatat sebagai pembayaran.`
      : `Jadikan ${t.name} Gratis?${unlimited ? '' : ` Sisa masa Pro sampai ${date(t.paid_until)} dihapus.`} QR meja dan laporan langsung nonaktif.`);
    const left = free ? 'Paket Gratis' : unlimited ? 'Pro tanpa batas' : t.days_left < 0 ? 'Masa tenggang' : `${count(t.days_left)} hari lagi`;
    return el('article', { className: 'store state-' + t.state },
      el('span', { className: `avatar tone-${hue}`, textContent: initials }),
      el('div', { className: 'store-name' }, el('b', { textContent: t.name }), el('small', { textContent: t.owner_phone || '-' })),
      el('span', { className: 'pill', textContent: STATES[t.state] }),
      stat(left, free ? 'belum berlangganan' : unlimited ? 'sampai diubah ke Gratis' : `Pro s.d. ${date(t.paid_until)}`),
      stat(count(t.users), 'pengguna'),
      stat(count(t.orders), 'pesanan'),
      el('div', { className: 'row-actions' }, ...(unlimited ? [] : [extend]), ...(isSuper() ? [accounts, ...(frozen ? [] : [plan]), toggle] : [])));
  }

  function renderTenants() {
    $('chips').replaceChildren(...Object.entries(STATES).map(([key, label]) => {
      const total = latest.tenants.filter((t) => !key || t.state === key).length;
      const chip = el('button', { type: 'button', textContent: label }, el('span', { textContent: total }));
      chip.setAttribute('aria-pressed', key === filter);
      chip.onclick = () => {
        filter = key;
        renderTenants();
      };
      return chip;
    }));
    const query = $('search').value.trim().toLowerCase();
    const list = latest.tenants.filter((t) => (!filter || t.state === filter) && `${t.name} ${t.owner_phone || ''}`.toLowerCase().includes(query));
    $('tenants').replaceChildren(...list.map(row));
    if (!list.length) $('tenants').replaceChildren(el('p', { className: 'empty', textContent: 'Tidak ada toko di sini' }));
  }

  const MODULES = { ringkasan: 'Ringkasan', toko: 'Toko & masa aktif', pembayaran: 'Pembayaran', harga: 'Harga & paket', tim: 'Tim admin', aktivitas: 'Aktivitas', panduan: 'Buku panduan' };
  const SOURCES = { qr: 'QR meja', web: 'Kasir website', app: 'Aplikasi HP' };
  const ROLES = { owner: 'Owner', leader: 'Leader', manager: 'Manager', finance: 'Finance', kasir: 'Kasir', superadmin: 'Super Admin', admin: 'Admin' };
  const ACTIONS = { tambah_admin: 'Tambah admin', nonaktifkan_admin: 'Nonaktifkan admin', aktifkan_admin: 'Aktifkan admin', password_admin: 'Ganti password admin', ubah_harga: 'Ubah harga', unggah_panduan: 'Unggah panduan', hapus_panduan: 'Hapus panduan', perpanjang: 'Perpanjang', jadikan_pro: 'Jadikan Pro', jadikan_gratis: 'Jadikan Gratis', tambah_toko: 'Tambah toko', ubah_tanggal: 'Ubah tanggal habis', password_pengguna: 'Ganti password pengguna', hapus_pengguna: 'Hapus pengguna', hapus_toko: 'Hapus toko', bekukan: 'Bekukan toko', aktifkan: 'Aktifkan toko' };
  const count = (n) => Number(n).toLocaleString('id-ID');
  let latest = null;

  const isSuper = () => latest?.me.role === 'superadmin';
  const current = () => {
    const name = location.hash.slice(1);
    return MODULES[name] && (isSuper() || !['harga', 'tim', 'panduan'].includes(name)) ? name : 'ringkasan';
  };
  function showModule() {
    const name = current();
    $('module-title').textContent = MODULES[name];
    for (const box of document.querySelectorAll('[data-module]')) box.hidden = box.dataset.module !== name;
    for (const link of document.querySelectorAll('nav a')) link.toggleAttribute('aria-current', link.hash === '#' + name);
    for (const link of document.querySelectorAll('nav a[aria-current]')) link.setAttribute('aria-current', 'page');
    // Grafik diukur dari lebar kotaknya, jadi digambar saat terlihat.
    if (name === 'ringkasan' && latest) renderCharts(latest.stats);
  }

  function renderCharts(s) {
    const color = 'var(--s1)';
    const orders = (v) => count(v) + ' pesanan';
    Charts.line($('chart-daily'), { labels: s.daily.map((d) => date(d.key).slice(0, 5)), values: s.daily.map((d) => d.value), color, name: 'Pesanan', format: orders });
    Charts.columns($('chart-monthly'), {
      labels: s.monthly.map((m) => new Date(m.key + '-01T00:00:00').toLocaleDateString('id-ID', { month: 'short' })),
      series: [{ name: 'Pesanan', color, values: s.monthly.map((m) => m.value) }],
      format: orders,
    });
    Charts.bars($('chart-source'), { items: s.sources.map((x) => ({ label: SOURCES[x.key], value: x.value })), color, format: orders });
    Charts.bars($('chart-roles'), { items: s.roles.map((x) => ({ label: ROLES[x.key] || x.key, value: x.value })), color, format: (v) => count(v) + ' akun' });
  }

  function renderStats(s) {
    const stat = (label, value, note) =>
      el('div', { className: 'stat' }, el('span', { textContent: label }), el('b', { textContent: value }), el('small', { textContent: note }));
    $('stats').replaceChildren(
      stat('Toko Pro', count(s.tenants_active), `dari ${count(s.tenants_total)} toko`),
      stat('Pengguna aktif', count(s.users_active), `${count(s.users_signed_in)} sedang punya sesi login`),
      stat('Total pesanan', count(s.orders_total), `${count(s.orders_month)} bulan ini`),
      ...(isSuper() ? [stat('Pendapatan langganan', rupiah(s.revenue), `${count(s.payments_count)} pembayaran`)] : []),
    );
  }

  function rows(body, list, columns, emptyText) {
    body.replaceChildren(...list.map((item) => el('tr', {}, ...columns(item).map((v) => el('td', { textContent: v })))));
    if (!list.length) body.replaceChildren(el('tr', {}, el('td', { colSpan: 6, textContent: emptyText })));
  }

  function renderActivity() {
    const storeId = $('filter-store').value;
    const role = $('filter-role').value;
    const list = latest.activity.filter((a) => (!storeId || a.tenant_id === storeId) && (!role || a.role === role));
    rows($('activity'), list, (a) => [a.at, a.store || '-', a.actor || '-', ROLES[a.role] || a.role, ACTIONS[a.action] || a.action, a.note || ''], 'Belum ada aktivitas');
  }

  const freeText = (days) => (Number(days) ? `Toko baru coba Pro ${days} hari` : 'Toko baru langsung paket Gratis');
  // Tanpa masa coba, toko baru hanya bisa Gratis; Pro lewat Perpanjang.
  function planOptions(days) {
    const select = $('new-tenant').elements.plan;
    const pro = select.options[0];
    pro.textContent = days ? `Pro (coba ${days} hari)` : 'Pro (masa coba 0 hari, pakai Perpanjang)';
    pro.disabled = !days;
    if (!days) select.value = 'gratis';
  }
  // Saran jumlah bayar dari harga per bulan; tetap bisa diganti (mis. diskon).
  function suggestAmount() {
    const { duration, unit, amount } = $('extend-form').elements;
    const months = { hari: 1 / 30, bulan: 1, tahun: 12 }[unit.value];
    amount.value = Math.round((latest.pricing.price_month * months * (Number(duration.value) || 0)) / 500) * 500;
  }

  function previewPricing() {
    const { price_month, free_days } = $('pricing-form').elements;
    $('pricing-preview').textContent = `${freeText(free_days.value)}. Pro ${rupiah(Number(price_month.value))} per bulan, paket Gratis selamanya`;
  }

  function renderPricing(pricing) {
    const form = $('pricing-form');
    planOptions(pricing.free_days);
    // Pembaruan otomatis tidak boleh menimpa isian yang sedang diketik.
    if (form.dataset.dirty) return;
    for (const key of ['price_month', 'free_days', 'whatsapp']) form.elements[key].value = pricing[key];
    previewPricing();
  }

  $('pricing-form').addEventListener('input', () => {
    $('pricing-form').dataset.dirty = '1';
    previewPricing();
  });
  $('pricing-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const note = form.querySelector('.error');
    note.textContent = '';
    try {
      const data = await api('settings', Object.fromEntries(new FormData(form)));
      delete form.dataset.dirty;
      render(data);
      $('message').textContent = 'Harga tersimpan';
    } catch (error) {
      note.textContent = error.message;
    }
  });

  function renderAdmins(admins) {
    const change = async (admin, action, body) => {
      $('message').textContent = '';
      try {
        render(await api(`admins/${admin.id}/${action}`, body));
        if (action === 'password') $('message').textContent = `Password ${admin.name} diganti`;
      } catch (error) {
        $('message').textContent = error.message;
      }
    };
    $('admins').replaceChildren(...admins.map((admin) => {
      const reset = el('button', { type: 'button', className: 'ghost', textContent: 'Ganti password' });
      reset.onclick = () => {
        const password = prompt(`Password baru untuk ${admin.name} (min. 10 karakter)`);
        if (password) change(admin, 'password', { password });
      };
      const toggle = el('button', { type: 'button', className: 'ghost', textContent: admin.is_active ? 'Nonaktifkan' : 'Aktifkan' });
      toggle.onclick = () => change(admin, admin.is_active ? 'deactivate' : 'activate', {});
      return el('article', { className: 'admin-row' },
        el('div', {}, el('b', { textContent: admin.name }), el('small', { textContent: admin.email })),
        el('span', { className: 'pill', textContent: admin.is_active ? 'Aktif' : 'Nonaktif' }),
        el('div', { className: 'row-actions' }, reset, toggle));
    }));
    if (!admins.length) $('admins').replaceChildren(el('p', { className: 'empty', textContent: 'Belum ada admin' }));
  }

  $('new-admin').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const note = form.querySelector('.error');
    note.textContent = '';
    try {
      render(await api('admins', Object.fromEntries(new FormData(form))));
      form.reset();
    } catch (error) {
      note.textContent = error.message;
    }
  });

  // ---------- Buku panduan ----------
  function renderGuide({ custom }) {
    $('guide-status').textContent = custom
      ? `Dipakai: PDF unggahan (${(custom.size / 1048576).toFixed(1)} MB, ${new Date(custom.updated).toLocaleDateString('id-ID', { dateStyle: 'long' })})`
      : 'Dipakai: panduan bawaan';
    $('guide-remove').hidden = !custom;
    showPreview(custom).catch((error) => ($('guide-preview').textContent = error.message));
  }

  // Isi yang sedang dilihat Owner. Dimuat ulang hanya bila panduannya berganti.
  let previewed = null;
  async function showPreview(custom) {
    const key = custom ? String(custom.updated) : 'bawaan';
    if (key === previewed) return;
    previewed = key;
    const file = async (name) => {
      const response = await fetch(API + 'guide/' + name, { headers: { Authorization: 'Bearer ' + token } });
      if (!response.ok) throw new Error('Pratinjau tidak bisa dimuat');
      return response;
    };
    const blobUrl = async (name) => URL.createObjectURL(await (await file(name)).blob());
    if (custom) {
      const url = await blobUrl('custom.pdf');
      $('guide-preview').replaceChildren(el('a', { href: url, download: 'Panduan.pdf', textContent: 'Unduh PDF yang sedang dipakai' }));
      return;
    }
    const { pages } = await (await file('index.json')).json();
    const images = await Promise.all(pages.map(async (title, i) => el('a', { href: await blobUrl(`hal-${i + 1}.jpg`), target: '_blank', title }, )));
    images.forEach((link, i) => link.append(el('img', { src: link.href, alt: pages[i] }), el('small', { textContent: `${i + 1}. ${pages[i]}` })));
    $('guide-preview').replaceChildren(...images);
  }

  async function saveGuide(body) {
    const form = $('guide-form');
    const error = form.querySelector('.error');
    error.textContent = '';
    for (const button of form.querySelectorAll('button')) button.disabled = true;
    try {
      renderGuide(await api('guide', body));
      form.reset();
    } catch (problem) {
      error.textContent = problem.message;
    }
    for (const button of form.querySelectorAll('button')) button.disabled = false;
  }

  $('guide-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const file = event.target.elements.pdf.files[0];
    const reader = new FileReader();
    reader.onload = () => saveGuide({ pdf: reader.result });
    reader.readAsDataURL(file);
  });
  $('guide-remove').onclick = () => confirm('Kembali ke panduan bawaan? PDF unggahan akan dihapus.') && saveGuide({ remove: true });

  function render(data) {
    latest = data;
    $('my-role').textContent = `${ROLES[data.me.role].toUpperCase()} · ${data.me.name}`;
    for (const link of document.querySelectorAll('.super-only')) link.hidden = !isSuper();
    if (isSuper()) renderAdmins(data.admins);
    if (isSuper()) api('guide').then(renderGuide).catch(() => {});
    renderPricing(data.pricing);
    renderStats(data.stats);
    $('latest').replaceChildren(...data.activity.slice(0, 5).map((a) =>
      el('p', {}, el('time', { textContent: a.at.slice(5) }),
        el('span', {}, el('b', { textContent: a.actor || '-' }), ` ${(ACTIONS[a.action] || a.action).toLowerCase()} · ${a.store || '-'}`),
        el('small', { textContent: a.note || '' }))));
    if (!data.activity.length) $('latest').replaceChildren(el('p', { className: 'empty', textContent: 'Belum ada aktivitas' }));
    const select = $('filter-store');
    const chosen = select.value;
    select.replaceChildren(el('option', { value: '', textContent: 'Semua toko' }),
      ...data.tenants.map((t) => el('option', { value: t.id, textContent: t.name })));
    select.value = chosen;
    renderActivity();
    showModule();
    renderTenants();
    $('payments').replaceChildren(...data.payments.map((p) =>
      el('tr', {}, ...[p.at, p.name, p.period, rupiah(p.amount), date(p.new_until), p.by || '-'].map((v) => el('td', { textContent: v })))));
    if (!data.payments.length) $('payments').replaceChildren(el('tr', {}, el('td', { colSpan: 6, textContent: 'Belum ada pembayaran' })));
  }

  // Data diperbarui otomatis tiap 5 menit, atau lewat tombol.
  const REFRESH_MS = 5 * 60000;
  let updatedAt = 0;
  let loading = false;

  function showCountdown() {
    if (!token || !updatedAt) return;
    const left = Math.max(0, Math.ceil((updatedAt + REFRESH_MS - Date.now()) / 1000));
    const at = new Date(updatedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }).replace('.', ':');
    $('refresh-info').textContent = `Diperbarui ${at} · otomatis ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  }

  async function refresh() {
    if (loading || !token) return;
    loading = true;
    $('refresh').disabled = true;
    $('refresh').textContent = 'Memperbarui…';
    const before = latest?.stats.orders_total;
    try {
      render(await api('overview'));
      $('message').textContent = '';
      const added = latest.stats.orders_total - before;
      $('news').textContent = before === undefined ? '' : added > 0 ? `${count(added)} pesanan baru sejak pembaruan sebelumnya.` : 'Belum ada pesanan baru sejak pembaruan sebelumnya.';
    } catch (error) {
      $('message').textContent = `Gagal memperbarui: ${error.message}`;
    } finally {
      // Jika gagal pun, dicoba lagi 5 menit kemudian, bukan setiap detik.
      updatedAt = Date.now();
      loading = false;
      $('refresh').disabled = false;
      $('refresh').textContent = 'Perbarui sekarang';
      showCountdown();
    }
  }

  setInterval(() => {
    if (token && updatedAt && Date.now() - updatedAt >= REFRESH_MS) refresh();
    else showCountdown();
  }, 1000);
  $('refresh').addEventListener('click', refresh);

  async function open() {
    show(true);
    latest = null;
    $('news').textContent = '';
    await refresh();
  }

  $('login').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector('.primary');
    form.querySelector('.error').textContent = '';
    button.disabled = true;
    button.classList.add('loading');
    try {
      const data = await api('login', { email: form.email.value, password: form.password.value });
      token = data.token;
      sessionStorage.setItem('pos-admin-token', token);
      form.reset();
      await open();
    } catch (error) {
      form.querySelector('.error').textContent = error.message;
    } finally {
      button.disabled = false;
      button.classList.remove('loading');
    }
  });
  $('today').textContent = new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  addEventListener('hashchange', showModule);
  let resize;
  addEventListener('resize', () => {
    clearTimeout(resize);
    resize = setTimeout(() => latest && current() === 'ringkasan' && renderCharts(latest.stats), 200);
  });
  $('filter-store').addEventListener('change', renderActivity);
  $('filter-role').addEventListener('change', renderActivity);
  $('new-tenant').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector('.primary');
    const message = form.querySelector('.error');
    message.textContent = '';
    button.disabled = true;
    try {
      render(await api('tenants', Object.fromEntries(new FormData(form))));
      form.reset();
      $('new-dialog').close();
    } catch (error) {
      message.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  $('search').addEventListener('input', renderTenants);
  $('add-tenant').addEventListener('click', () => $('new-dialog').showModal());
  for (const button of document.querySelectorAll('[data-close]')) button.addEventListener('click', () => button.closest('dialog').close());
  $('extend-form').addEventListener('input', updatePreview);
  $('extend-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const { duration: length, unit, amount } = form.elements;
    const button = form.querySelector('.primary');
    button.disabled = true;
    try {
      render(await api(`tenants/${chosen.id}/extend`, { length: Number(length.value), unit: unit.value, amount: Number(amount.value) }));
      $('extend-dialog').close();
    } catch (error) {
      form.querySelector('.error').textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  $('logout').addEventListener('click', async () => {
    await api('logout', {}).catch(() => {});
    show(false);
  });

  if (token) open().catch((error) => { $('message').textContent = error.message; });
  else show(false);
})();
