// Data contoh awal: master data + riwayat transaksi sepanjang tahun berjalan
// agar grafik bisa dianalisis. Hapus data/db.json untuk mengulang.
const crypto = require('crypto');

function seed() {
  const stamp = Math.floor(Date.now() / 1000);
  const categories = [
    { id: 'cat-food', name: 'Makanan' },
    { id: 'cat-drink', name: 'Minuman' },
    { id: 'cat-snack', name: 'Camilan' },
  ];
  const list = [
    ['nasi-goreng', 'cat-food', 'Nasi Goreng Spesial', 25000, true],
    ['mie-goreng', 'cat-food', 'Mie Goreng Jawa', 22000],
    ['ayam-geprek', 'cat-food', 'Ayam Geprek', 20000, true],
    ['soto-ayam', 'cat-food', 'Soto Ayam', 18000],
    ['es-teh', 'cat-drink', 'Es Teh Manis', 5000, true],
    ['es-jeruk', 'cat-drink', 'Es Jeruk', 8000],
    ['kopi-susu', 'cat-drink', 'Kopi Susu Gula Aren', 18000],
    ['air-mineral', 'cat-drink', 'Air Mineral', 4000],
    ['kentang-goreng', 'cat-snack', 'Kentang Goreng', 15000],
    ['pisang-goreng', 'cat-snack', 'Pisang Goreng Keju', 14000],
    ['roti-bakar', 'cat-snack', 'Roti Bakar Cokelat', 16000],
    ['tahu-crispy', 'cat-snack', 'Tahu Crispy', 12000],
  ];
  const products = list.map(([image, category, name, price, pinned], i) => {
    const online = Math.floor((price * 6) / 5);
    return {
      id: `prd-${i + 1}`,
      category_id: category,
      sort: i + 1,
      is_pinned: Boolean(pinned),
      is_active: true,
      // Path ini juga ada di aset aplikasi mobile.
      photo: `assets/images/products/${image}.png`,
      name,
      description: `${name} (data contoh)`,
      price,
      price_go_food: online,
      price_grab_food: online,
      price_shopee_food: online,
      last_updated_at: stamp,
    };
  });

  // Angka acak dengan benih tetap supaya data contoh konsisten.
  let state = 20260101;
  const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
  const pick = (weights) => {
    let r = random() * weights.reduce((t, [, w]) => t + w, 0);
    return weights.find(([, w]) => (r -= w) < 0)?.[0] ?? weights[0][0];
  };

  const pad = (n) => String(n).padStart(2, '0');
  const today = new Date();
  const orders = [];
  const names = ['Budi', 'Sari', 'Andi', 'Dewi', 'Rina', 'Joko', 'Putri', 'Agus', 'Maya', 'Dimas'];
  for (let date = new Date(today.getFullYear(), 0, 1); date <= today; date.setDate(date.getDate() + 1)) {
    const weekend = date.getDay() === 0 || date.getDay() === 6;
    const growth = 1 + date.getMonth() * 0.06;
    const count = Math.round((3 + random() * 4) * growth * (weekend ? 1.5 : 1));
    for (let i = 0; i < count; i++) {
      const hour = Number(pick([[9, 2], [10, 3], [11, 6], [12, 10], [13, 8], [14, 3], [15, 3], [16, 4], [17, 5], [18, 8], [19, 9], [20, 5]]));
      let minute = Math.floor(random() * 60);
      const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute);
      // Tidak membuat transaksi di masa depan pada hari ini.
      if (at > today) continue;
      const type = pick([['dine in', 45], ['take away', 25], ['go food', 12], ['grab food', 11], ['shopee food', 7]]);
      const status = pick([['paid', 90], ['cancelled', 4], ['refunded', 2], ['draft', date.toDateString() === today.toDateString() ? 8 : 1]]);
      const id = `TR${pad(date.getMonth() + 1)}${pad(date.getDate())}${String(orders.length + 1).padStart(5, '0')}`;
      const details = [];
      const lines = 1 + Math.floor(random() * 3);
      for (let line = 0; line < lines; line++) {
        const product = products[Number(pick([[0, 14], [1, 9], [2, 13], [3, 6], [4, 16], [5, 7], [6, 11], [7, 6], [8, 7], [9, 4], [10, 3], [11, 4]]))];
        if (details.some((d) => d.product_id === product.id)) continue;
        const price = type.endsWith('food') ? product.price_go_food : product.price;
        const qty = 1 + Math.floor(random() * 3);
        details.push({
          id: `${id}-${line + 1}`,
          sale_id: id,
          product_id: product.id,
          product_snapshot: { photo: product.photo, name: product.name, price },
          qty,
          subtotal: price * qty,
          notes: null,
          is_void: false,
          last_updated_at: stamp,
        });
      }
      const subtotal = details.reduce((t, d) => t + d.subtotal, 0);
      const tax = Math.round(subtotal * 0.1);
      const total = subtotal + tax;
      const paid = status === 'paid' || status === 'refunded';
      const when = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(hour)}:${pad(minute)}:00`;
      orders.push({
        id,
        local_app_id: id,
        invoice_no: `INV-${id}`,
        status,
        order_type: type,
        customer_name: names[Math.floor(random() * names.length)],
        table_no: type === 'dine in' ? 1 + Math.floor(random() * 12) : 0,
        tax_percentage: 10,
        discount_percentage: 0,
        service_percentage: 0,
        transaction_at: when,
        subtotal_amount: subtotal,
        void_amount: 0,
        discount_amount: 0,
        tax_amount: tax,
        service_amount: 0,
        total_amount: total,
        net_amount: subtotal,
        payment_method: paid ? pick([['cash', 38], ['qris', 34], ['debit', 14], ['credit', 6], ['transfer', 8]]) : null,
        paid_at: paid ? when : null,
        paid_amount: paid ? total : 0,
        payment_reference: null,
        return_amount: 0,
        notes: null,
        last_updated_at: stamp,
        details,
      });
    }
  }

  return {
    token: crypto.randomBytes(24).toString('hex'),
    user: { name: 'Kasir Cerdik', phone: '0816100005', hwid: 'server', last_updated_at: stamp },
    branch: {
      id: 'branch-1',
      name: 'Cabang Pusat',
      address: 'Jl. Contoh No. 1, Jakarta',
      phone: '021000000',
      timezone: 'Asia/Jakarta',
      last_updated_at: stamp,
    },
    merchant: {
      name: 'Cerdik Digital',
      address: 'Jl. Contoh No. 1, Jakarta',
      email: 'halo@contoh.id',
      phone: '021000000',
      receipt_logo: null,
      receipt_notes: 'Terima kasih atas kunjungan Anda',
      tax_feature: true,
      tax_percentage: 10,
      discount_feature: false,
      discount_percentage: 0,
      service_feature: false,
      service_percentage: 0,
      payment_methods: [
        ['cash', 'Cash'],
        ['qris', 'QRIS'],
        ['debit', 'Debit'],
        ['credit', 'Credit'],
        ['transfer', 'Transfer'],
      ].map(([key, name]) => ({ key, name, enable: true })),
      order_types: [
        ['dine in', 'Dine In'],
        ['take away', 'Take Away'],
        ['go food', 'Go Food'],
        ['grab food', 'Grab Food'],
        ['shopee food', 'Shopee Food'],
      ].map(([key, name]) => ({ key, name, enable: true })),
      last_updated_at: stamp,
    },
    categories,
    products,
    orders,
  };
}

module.exports = { seed };
