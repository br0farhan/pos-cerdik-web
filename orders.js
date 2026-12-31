// Pemeriksaan transaksi kiriman kasir (web dan HP). Harga dan total tidak dipercaya begitu saja:
// harga harus harga produk, dan seluruh angka dihitung ulang di server.
const TOLERANCE = 2; // selisih pembulatan antara HP, web, dan server (rupiah)

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const near = (a, b) => Math.abs(a - b) <= TOLERANCE;

class CheckError extends Error {
  constructor(message) {
    super(message);
    this.status = 422;
  }
}

// Mengembalikan angka resmi untuk transaksi draf, atau melempar CheckError.
function price(db, input, old) {
  if (!Array.isArray(input.details) || !input.details.length || input.details.length > 200) throw new CheckError('Isi transaksi tidak valid');
  const lines = input.details.map((d) => {
    const qty = Number(d?.qty);
    const unit = num(d?.product_snapshot?.price);
    if (!Number.isInteger(qty) || qty < 1 || qty > 999) throw new CheckError('Jumlah barang harus 1-999');
    const product = db.products.find((p) => p.id === d.product_id);
    // Harga sah: harga produk saat ini, atau harga yang sudah tercatat di draf ini.
    const known = [
      ...(product ? [product.price, product.price_go_food, product.price_grab_food, product.price_shopee_food] : []),
      ...(old?.details || []).filter((x) => x.product_id === d.product_id).map((x) => x.product_snapshot.price),
    ];
    if (!known.includes(unit)) throw new CheckError(`Harga ${String(d?.product_snapshot?.name || 'produk').slice(0, 80)} sudah berubah. Muat ulang data produk.`);
    return { qty, unit, subtotal: unit * qty };
  });

  const m = db.merchant;
  const subtotal = lines.reduce((t, l) => t + l.subtotal, 0);
  // Pajak, diskon, dan service harus sama dengan pengaturan toko (atau yang sudah tercatat di draf ini).
  const pick = (sent, allowed, label) => {
    const value = num(sent);
    if (!allowed.some((a) => a !== undefined && near(a, value))) throw new CheckError(`${label} tidak sesuai pengaturan toko. Muat ulang data.`);
    return value;
  };
  const taxPercentage = pick(input.tax_percentage, [m.tax_feature ? m.tax_percentage || 0 : 0, old?.tax_percentage], 'Pajak');
  // Aplikasi HP memakai persentase diskon toko tanpa melihat sakelar fiturnya.
  const discountPercentage = pick(
    input.discount_percentage,
    [m.discount_feature ? m.discount_percentage || 0 : 0, m.discount_percentage || 0, old?.discount_percentage],
    'Diskon',
  );
  const service = pick(input.service_amount, [m.service_feature ? m.service_amount || 0 : 0, old?.service_amount], 'Biaya service');
  const tax = Math.round((subtotal * taxPercentage) / 100);
  const discount = Math.round((subtotal * discountPercentage) / 100);
  const total = subtotal + tax + service - discount;
  if (!near(num(input.total_amount), total)) throw new CheckError('Total transaksi tidak cocok dengan harga barang');
  const voided = input.details.reduce((t, d, i) => t + (d.is_void ? lines[i].subtotal : 0), 0);
  return {
    lines,
    amounts: {
      tax_percentage: taxPercentage,
      discount_percentage: discountPercentage,
      service_percentage: 0,
      subtotal_amount: subtotal,
      void_amount: voided,
      discount_amount: discount,
      tax_amount: tax,
      service_amount: service,
      total_amount: total,
      net_amount: total,
    },
  };
}

// Status hanya boleh maju: draf -> lunas/batal, lunas -> refund.
const NEXT = { paid: ['draft'], cancelled: ['draft'], refunded: ['paid'] };

module.exports = { CheckError, price, NEXT, TOLERANCE };
