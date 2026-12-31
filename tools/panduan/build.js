// Membuat ulang gambar halaman buku panduan Owner di guide/. PDF-nya disusun di browser (public/guide.js).
// Jalankan di Mac (butuh Google Chrome dan PostgreSQL lokal): node tools/panduan/build.js
// Memakai salinan aplikasi dan database sementara berisi toko contoh; data asli tidak disentuh.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execFile, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../..');
const OUT = path.join(ROOT, 'guide');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DB = 'pos_cerdik_panduan';
const PORT = 8915;
const BASE = `http://127.0.0.1:${PORT}`;
const WAIT = 'http://127.0.0.1:8916';
const topics = require('./content');
const { seed } = require(path.join(ROOT, 'seed'));
const auth = require(path.join(ROOT, 'auth'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'panduan-'));
const web = path.join(tmp, 'public');
const sql = (text) => execFileSync('psql', ['-h', 'localhost', '-d', DB, '-v', 'ON_ERROR_STOP=1', '-qc', text]);
const quote = (v) => `'${String(v).replace(/'/g, "''")}'`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(method, url, body, token) {
  const response = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: body && JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(`${method} ${url}: ${result.message}`);
  return result.data;
}

async function demoStore() {
  const password = 'contoh-' + Math.random().toString(36).slice(2, 10);
  sql(`INSERT INTO platform_admins(id,name,email,password_hash) VALUES('a1','Admin','contoh@example.com',${quote(auth.hashPassword(password))})`);
  const admin = (await call('POST', '/panel-panduan/api/login', { email: 'contoh@example.com', password })).token;
  await call('POST', '/panel-panduan/api/tenants', { name: 'Warung Contoh', owner_name: 'Rani', phone: '081200000001', password, address: 'Jl. Contoh No. 1' }, admin);
  const data = seed();
  // Produk dimasukkan sebelum toko dipakai pertama kali, lengkap dengan foto contoh.
  for (const p of data.products) {
    sql(`INSERT INTO products(tenant_id,id,category_id,name,price,price_online,photo) SELECT id,${quote(p.id)},${quote(p.category_id)},${quote(p.name)},${p.price},${p.price_go_food},${quote(p.photo)} FROM tenants WHERE name='Warung Contoh'`);
  }
  const token = (await call('POST', '/api/v1/login', { phone: '081200000001', password })).token;
  await call('POST', '/api/v1/users', { name: 'Sinta', phone: '081200000002', role: 'kasir', password, is_active: true }, token);
  await call('POST', '/api/v1/users', { name: 'Bagas', phone: '081200000003', role: 'finance', password, is_active: true }, token);
  await call('POST', '/api/v1/users', { name: 'Dewi', phone: '081200000004', role: 'leader', password, is_active: true }, token);
  for (const number of [1, 2, 3]) await call('POST', '/api/v1/tables', { number }, token);

  const stamp = new Date().toLocaleString('sv-SE');
  const orders = [['CONTOH01', 'Budi', 0], ['CONTOH02', 'Sari', 2], ['CONTOH03', 'Andi', 4], ['CONTOH04', 'Dewi', 6]].map(([id, customer_name, i]) => {
    const lines = [data.products[i], data.products[i + 4]].map((p) => ({ product_id: p.id, product_snapshot: { photo: p.photo, name: p.name, price: p.price }, qty: 1, subtotal: p.price, notes: null }));
    const subtotal = lines.reduce((t, l) => t + l.subtotal, 0);
    const tax = Math.round(subtotal * 0.1);
    return {
      local_app_id: id, status: 'draft', order_type: 'dine in', customer_name, table_no: i + 1, transaction_at: stamp,
      tax_percentage: 10, discount_percentage: 0, service_percentage: 0, subtotal_amount: subtotal, void_amount: 0,
      discount_amount: 0, tax_amount: tax, service_amount: 0, total_amount: subtotal + tax, net_amount: subtotal + tax, details: lines,
    };
  });
  await call('POST', '/api/v1/sync-transactions', orders, token);
  for (const [order, method] of [[orders[0], 'cash'], [orders[1], 'qris']]) {
    await call('POST', '/api/v1/update-transaction-status/paid', { local_app_id: order.local_app_id, paid_amount: order.total_amount, payment_method: method, payment_reference: method === 'cash' ? '' : 'REF123' }, token);
  }
  // Satu pengajuan refund dari Kasir, untuk contoh di halaman Transaksi.
  const kasir = (await call('POST', '/api/v1/login', { phone: '081200000002', password })).token;
  await call('POST', '/api/v1/update-transaction-status/refunded', { local_app_id: 'CONTOH02', reason: 'Salah pesan' }, kasir);
  const table = (await call('GET', '/api/v1/tables', null, token))[0];
  const qr = new URL(table.url).searchParams.get('t');
  const sent = await call('POST', `/api/v1/public/tables/${qr}/orders`, { customer_name: 'Maya', items: [{ product_id: 'prd-1', qty: 2 }, { product_id: 'prd-5', qty: 2 }] });
  await call('POST', `/api/v1/public/tables/${qr}/orders/${sent.local_app_id}/pay`, { method: 'cashier' });
  return token;
}

// Dijalankan di dalam browser: membuka halaman asli lalu menggambar panah bernomor.
// Chrome memotret saat halaman selesai dimuat. Gambar "tunggu" ini menahannya sampai panah tergambar.
const DRIVER = `<!doctype html><meta charset="utf-8"><body style="margin:0"><img src="${WAIT}/tunggu" style="position:absolute;width:0"><script>
const scene = JSON.parse(decodeURIComponent(location.hash.slice(1)));
localStorage.setItem('pos-token', scene.token);
localStorage.setItem('pos-theme', 'light');
const frame = document.createElement('iframe');
frame.style = 'width:1200px;height:920px;border:0;display:block';
frame.src = '/index.html#' + scene.hash;
document.body.append(frame);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
frame.onload = async () => {
  await wait(1800);
  const doc = frame.contentDocument, $ = (s) => doc.querySelector(s);
  doc.documentElement.dataset.theme = 'light';
  if (scene.setup === 'cart' || scene.setup === 'pay') {
    const items = doc.querySelectorAll('.pos-item');
    items[0].click(); items[4].click(); items[4].click();
    $('#pos-customer').value = 'Budi'; $('#pos-table').value = '2';
    const qr = $('#pos-qr'); if (qr) qr.style.display = 'none';
  }
  if (scene.setup === 'pay') { $('#pos-pay').click(); await wait(300); doc.querySelectorAll('#pay-quick button')[1].click(); }
  if (scene.setup === 'rekap') $('#pos-settlement').click();
  if (scene.setup === 'actions') $('#orders').scrollLeft = 9999;
  await wait(500);
  const find = (query) => {
    const [selector, text] = query.split('|');
    return [...doc.querySelectorAll(selector)].find((el) => el.offsetParent !== null && (!text || el.textContent.trim() === text));
  };
  // popover berada di lapisan teratas, jadi tetap terlihat di atas dialog.
  const layer = doc.createElement('div');
  layer.popover = 'manual';
  layer.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;margin:0;padding:0;border:0;background:transparent;overflow:visible;pointer-events:none';
  doc.body.append(layer);
  layer.showPopover();
  let svg = '<svg width="1200" height="920" style="position:absolute;inset:0"><defs><marker id="head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="#e11d48"/></marker></defs>';
  const missing = [];
  scene.marks.forEach(([query, side], i) => {
    const el = find(query);
    if (!el) return missing.push(query);
    const r = el.getBoundingClientRect(), mx = r.left + r.width / 2, my = r.top + r.height / 2;
    const [bx, by, tx, ty] = {
      left: [r.left - 62, my, r.left - 8, my],
      right: [r.right + 62, my, r.right + 8, my],
      top: [mx, r.top - 58, mx, r.top - 8],
      bottom: [mx, r.bottom + 58, mx, r.bottom + 8],
    }[side];
    svg += '<rect x="' + (r.left - 4) + '" y="' + (r.top - 4) + '" width="' + (r.width + 8) + '" height="' + (r.height + 8) + '" rx="10" fill="none" stroke="#e11d48" stroke-width="3"/>'
      + '<line x1="' + bx + '" y1="' + by + '" x2="' + tx + '" y2="' + ty + '" stroke="#e11d48" stroke-width="4" marker-end="url(#head)"/>'
      + '<circle cx="' + bx + '" cy="' + by + '" r="17" fill="#e11d48" stroke="#fff" stroke-width="3"/>'
      + '<text x="' + bx + '" y="' + (by + 6) + '" text-anchor="middle" font="700 17px sans-serif" style="font:700 17px sans-serif;fill:#fff">' + (i + 1) + '</text>';
  });
  layer.innerHTML = svg + '</svg>';
  if (missing.length) fetch('${WAIT}/hilang?q=' + encodeURIComponent(scene.title + ': ' + missing.join(', ')), { mode: 'no-cors' });
};
</script>`;

const chrome = (args) => new Promise((resolve, reject) => {
  execFile(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--user-data-dir=${path.join(tmp, 'chrome')}`, ...args], { timeout: 90000 }, (error) => (error ? reject(error) : resolve()));
});

const waiter = http.createServer((req, res) => {
  const url = new URL(req.url, WAIT);
  if (url.pathname === '/tunggu') return setTimeout(() => res.end(), 6000);
  console.warn('TOMBOL TIDAK DITEMUKAN:', url.searchParams.get('q'));
  res.end();
});

function book() {
  const tag = '<em>Pro</em>';
  const cover = `<section class="page cover">
    <img src="/img/brand/icon.svg" alt="">
    <h1>Panduan Owner<br><span>cerdikpos</span></h1>
    <p>Cara menyiapkan toko, berjualan, dan mengajari karyawan.</p>
    <ol>${topics.map((t) => `<li>${t.title}</li>`).join('')}</ol>
  </section>`;
  const pages = topics.map((t, i) => `<section class="page">
    <header><span>${t.part}</span><span>${i + 2}</span></header>
    <h2>${t.title} ${t.pro ? tag : ''}</h2>
    ${t.hash ? `<img class="shot" src="/shot-${i}.png" alt=""><ol class="steps">${t.steps.map((s) => `<li>${s}</li>`).join('')}</ol>` : `<div class="blocks">${t.blocks.map(([h, p]) => `<div><h3>${h}</h3><p>${p}</p></div>`).join('')}</div>`}
    ${t.note ? `<p class="note">${t.note}</p>` : ''}
  </section>`);
  return `<!doctype html><html lang="id"><meta charset="utf-8"><title>Panduan Owner Cerdik Pos</title><style>
    @font-face { font-family: Unbounded; src: url(/fonts/unbounded.ttf); }
    @page { size: A4; margin: 0; }
    * { box-sizing: border-box; margin: 0; padding: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { font: 15px/1.55 system-ui, sans-serif; color: #171b3f; background: #fff; }
    .page { width: 794px; height: 1122px; padding: 44px 46px; overflow: hidden; break-after: page; position: relative; }
    header { display: flex; justify-content: space-between; font-size: 12px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; color: #474e9f; border-bottom: 2px solid #474e9f; padding-bottom: 8px; }
    h1, h2, h3 { font-family: Unbounded, system-ui, sans-serif; line-height: 1.3; }
    h2 { font-size: 24px; margin: 22px 0 18px; }
    em { font: 700 11px system-ui; font-style: normal; background: #474e9f; color: #fff; padding: 2px 9px; border-radius: 99px; vertical-align: middle; }
    .shot { display: block; width: 100%; border: 1px solid #c9cde3; border-radius: 12px; }
    .steps { list-style: none; counter-reset: n; margin-top: 22px; }
    .steps li { counter-increment: n; position: relative; padding: 8px 0 8px 40px; border-bottom: 1px solid #e3e5f0; }
    .steps li::before { content: counter(n); position: absolute; left: 0; top: 7px; width: 26px; height: 26px; border-radius: 50%; background: #e11d48; color: #fff; font-weight: 700; font-size: 13px; display: grid; place-items: center; }
    .note { margin-top: 18px; padding: 12px 16px; background: #fff3e0; border-radius: 10px; font-weight: 600; }
    .blocks div { padding: 18px 20px; border: 1px solid #dde0ee; border-left: 6px solid #474e9f; border-radius: 12px; margin-bottom: 14px; }
    .blocks h3 { font-size: 15px; margin-bottom: 6px; }
    .cover { background: #171b3f; color: #fff; padding-top: 90px; }
    .cover img { width: 72px; margin-bottom: 30px; }
    .cover h1 { font-size: 42px; } .cover h1 span { color: #9aadff; }
    .cover p { margin: 18px 0 44px; color: #c5cae9; font-size: 17px; }
    .cover ol { list-style: none; counter-reset: c 1; columns: 1; }
    .cover li { counter-increment: c; display: flex; justify-content: space-between; padding: 10px 0; border-top: 1px solid rgb(154 173 255 / .3); }
    .cover li::after { content: counter(c); color: #9aadff; font-weight: 700; }
    @media screen { body.single .page:not(.shown) { display: none; } }
  </style><body>${cover}${pages.join('')}<script>
    const n = location.hash.slice(1);
    if (n !== '') { document.body.className = 'single'; document.querySelectorAll('.page')[n].classList.add('shown'); }
  </script>`;
}

async function main() {
  fs.cpSync(ROOT, tmp, { recursive: true, filter: (src) => !/(^|\/)(\.git|data|guide|node_modules|\.claude)$/.test(src.slice(ROOT.length)) });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(tmp, 'node_modules'));
  const env = { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', ADMIN_PATH: 'panel-panduan', DATA_DIR: path.join(tmp, 'data'), DATABASE_URL: `postgres://localhost:5432/${DB}` };
  execFileSync('createdb', ['-h', 'localhost', DB]);
  let server;
  waiter.listen(8916, '127.0.0.1');
  try {
    execFileSync('psql', ['-h', 'localhost', '-d', DB, '-q', '-v', 'ON_ERROR_STOP=1', '-f', path.join(ROOT, 'db/schema.sql')], { stdio: 'ignore' });
    fs.writeFileSync(path.join(web, '_driver.html'), DRIVER);
    server = spawn('node', ['server.js'], { cwd: tmp, env, stdio: 'ignore' });
    for (let i = 0; i < 50 && !(await fetch(BASE).catch(() => null)); i++) await sleep(200);
    const token = await demoStore();

    for (const [i, t] of topics.entries()) {
      if (!t.hash) continue;
      const scene = { token, title: t.title, hash: t.hash, setup: t.setup, marks: t.marks };
      await chrome(['--window-size=1200,920', `--screenshot=${path.join(web, `shot-${i}.png`)}`, `${BASE}/_driver.html#${encodeURIComponent(JSON.stringify(scene))}`]);
      console.log('potret:', t.title);
    }

    fs.writeFileSync(path.join(web, '_book.html'), book());
    fs.rmSync(OUT, { recursive: true, force: true });
    fs.mkdirSync(OUT);
    const titles = ['Sampul', ...topics.map((t) => t.title)];
    for (let i = 0; i < titles.length; i++) {
      const png = path.join(tmp, 'page.png');
      await chrome(['--window-size=794,1122', '--force-device-scale-factor=1.5', '--timeout=4000', `--screenshot=${png}`, `${BASE}/_book.html#${i}`]);
      execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', png, '--out', path.join(OUT, `hal-${i + 1}.jpg`)], { stdio: 'ignore' });
    }
    fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ pages: titles }));
    console.log(`Selesai: ${titles.length} halaman di ${OUT}`);
  } finally {
    server?.kill();
    waiter.close();
    execFileSync('dropdb', ['-h', 'localhost', '--force', DB]);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
