// QR meja: kasir membuat QR per meja, pelanggan memesan sendiri lewat HP.
// Pesanan masuk sebagai draf; pembayaran tetap di kasir.
const crypto = require('crypto');

const MAX_QTY = 99;
const MAX_LINES = 50;
const MAX_DRAFTS = 10; // per meja, agar satu QR tidak bisa membanjiri kasir

class OrderError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const clean = (v, max) => String(v ?? '').trim().slice(0, max);

function addTable(db, input) {
  const number = Number(input.number);
  if (!Number.isInteger(number) || number < 1 || number > 999) throw new OrderError(422, 'Nomor meja harus 1-999');
  if (db.tables.some((t) => t.number === number)) throw new OrderError(422, `QR meja ${number} sudah ada`);
  // Token acak: alamat meja tidak bisa ditebak.
  db.tables.push({ id: `tbl-${crypto.randomUUID().slice(0, 8)}`, number, token: crypto.randomBytes(12).toString('hex') });
  db.tables.sort((a, b) => a.number - b.number);
}

function removeTable(db, id) {
  const index = db.tables.findIndex((t) => t.id === id);
  if (index < 0) throw new OrderError(404, 'Meja tidak ditemukan');
  db.tables.splice(index, 1);
}

function findTable(db, token) {
  const table = db.tables.find((t) => t.token === token);
  if (!table) throw new OrderError(404, 'QR meja tidak berlaku. Silakan hubungi kasir.');
  if (!(db.merchant.order_types || []).some((o) => o.key === 'dine in' && o.enable)) {
    throw new OrderError(403, 'Pemesanan di meja sedang tidak tersedia');
  }
  return table;
}

function percentages(merchant) {
  const percent = (name) => (merchant[name + '_feature'] ? merchant[name + '_percentage'] || 0 : 0);
  // service: nominal rupiah tetap per pesanan.
  return { tax: percent('tax'), service: merchant.service_feature ? merchant.service_amount || 0 : 0, discount: percent('discount') };
}

// Hanya data yang perlu dilihat pelanggan.
function menu(db, token) {
  const table = findTable(db, token);
  const products = db.products
    .filter((p) => p.is_active)
    .sort((a, b) => a.sort - b.sort)
    .map((p) => ({ id: p.id, category_id: p.category_id, name: p.name, description: p.description, price: p.price, photo: p.photo }));
  return {
    merchant: db.merchant.name,
    logo: db.merchant.receipt_logo || '',
    table_no: table.number,
    percentages: percentages(db.merchant),
    google_review_url: db.merchant.google_review_url || '',
    payment_options: db.merchant.payment_options || { cashier: true, qris: { enabled: false, image: '' }, va: { enabled: false, accounts: [] } },
    categories: db.categories,
    products,
  };
}

const pad = (n) => String(n).padStart(2, '0');

// Harga dan total selalu dihitung server; angka dari HP pelanggan diabaikan.
function createOrder(db, token, input) {
  const table = findTable(db, token);

  const name = clean(input.customer_name, 80);
  const phone = clean(input.customer_phone, 20).replace(/[\s-]/g, '');
  if (!name) throw new OrderError(422, 'Nama wajib diisi');
  if (phone && !/^\+?\d{8,15}$/.test(phone)) throw new OrderError(422, 'Nomor HP harus 8-15 angka');
  if (!Array.isArray(input.items) || !input.items.length) throw new OrderError(422, 'Pilih minimal satu produk');
  if (input.items.length > MAX_LINES) throw new OrderError(422, 'Terlalu banyak produk dalam satu pesanan');
  const waiting = db.orders.filter((o) => o.source === 'qr' && o.status === 'draft' && o.table_no === table.number);
  if (waiting.length >= MAX_DRAFTS) throw new OrderError(429, 'Masih banyak pesanan menunggu di meja ini. Silakan hubungi kasir.');

  const date = new Date();
  const id = `QR${pad(date.getDate())}${pad(date.getMonth() + 1)}${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const updated = Math.floor(date.getTime() / 1000);
  const details = input.items.map((item, i) => {
    const product = db.products.find((p) => p.id === item?.product_id && p.is_active);
    if (!product) throw new OrderError(422, 'Ada produk yang sudah tidak tersedia. Muat ulang halaman.');
    const qty = Number(item.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) throw new OrderError(422, `Jumlah harus 1-${MAX_QTY}`);
    return {
      id: `${id}-${i + 1}`,
      sale_id: id,
      product_id: product.id,
      product_snapshot: { photo: product.photo, name: product.name, price: product.price },
      qty,
      subtotal: product.price * qty,
      notes: clean(item.notes, 200) || null,
      is_void: false,
      last_updated_at: updated,
    };
  });

  const percent = percentages(db.merchant);
  const subtotal = details.reduce((t, d) => t + d.subtotal, 0);
  const part = (p) => Math.round((subtotal * p) / 100);
  const total = subtotal + part(percent.tax) + percent.service - part(percent.discount);
  const order = {
    id,
    local_app_id: id,
    invoice_no: `INV-${id}`,
    status: 'draft',
    source: 'qr',
    order_type: 'dine in',
    customer_name: name,
    customer_phone: phone || null,
    table_no: table.number,
    tax_percentage: percent.tax,
    discount_percentage: percent.discount,
    service_percentage: 0,
    transaction_at: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`,
    subtotal_amount: subtotal,
    void_amount: 0,
    discount_amount: part(percent.discount),
    tax_amount: part(percent.tax),
    service_amount: percent.service,
    total_amount: total,
    net_amount: total,
    payment_method: null,
    paid_at: null,
    paid_amount: 0,
    payment_reference: null,
    return_amount: 0,
    notes: null,
    last_updated_at: updated,
    details,
  };
  db.orders.push(order);
  return order;
}

// Pelanggan memberi tahu kasir cara bayar yang dipilih (kasir tetap yang menandai lunas).
function payIntent(db, token, orderId, input) {
  const table = findTable(db, token);
  const order = db.orders.find((o) => o.local_app_id === orderId && o.source === 'qr' && o.table_no === table.number);
  if (!order || order.status !== 'draft') throw new OrderError(404, 'Pesanan tidak ditemukan atau sudah diproses');
  const method = ['cashier', 'qris', 'va'].includes(input.method) ? input.method : 'cashier';
  order.pay_intent = method;
  order.call_cashier_at = Math.floor(Date.now() / 1000);
  order.last_updated_at = order.call_cashier_at;
}

module.exports = { OrderError, addTable, removeTable, menu, createOrder, payIntent };
