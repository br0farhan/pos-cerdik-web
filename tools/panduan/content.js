// Isi buku panduan. `marks` = tombol yang diberi panah, urut sesuai nomor di `steps`.
// Selektor boleh diikuti "|teks" untuk memilih tombol berdasarkan tulisannya.
// Setelah mengubah isi atau tampilan aplikasi: node tools/panduan/build.js
module.exports = [
  {
    title: 'Isi produk', part: 'Siapkan toko', hash: 'produk',
    marks: [['#add-category', 'bottom'], ['#add-product', 'bottom'], ['#page-produk article .actions button|Ubah', 'bottom']],
    steps: ['Buat kategori lewat <b>+ Kategori</b>.', 'Tekan <b>+ Tambah produk</b>: isi nama, kategori, harga toko, harga ojek online, dan foto.', 'Tekan <b>Ubah</b> untuk mengganti harga, atau menyembunyikan menu yang sedang habis.'],
  },
  {
    title: 'Atur pajak dan cara bayar', part: 'Siapkan toko', hash: 'pengaturan',
    marks: [['[name=tax_feature]', 'left'], ['[data-tab=bayar]', 'bottom'], ['[data-tab=logo]', 'bottom'], ['#settings-form .save-bar button', 'top']],
    steps: ['Nyalakan pajak atau service charge, lalu lihat hasilnya di contoh struk.', 'Buka tab <b>Cara Bayar</b> untuk mengaktifkan bayar di kasir, QRIS, atau transfer.', 'Buka tab <b>Logo Toko</b> untuk memasang logo di kasir, struk, dan laporan.', 'Tekan <b>Simpan pengaturan</b>.'],
  },
  {
    title: 'Tambah karyawan', part: 'Siapkan toko', hash: 'pengguna',
    marks: [['#add-user', 'right'], ['#users tbody tr:nth-child(2) button|Ubah', 'left']],
    steps: ['Tekan <b>+ Tambah pengguna</b>: nama, nomor telepon untuk masuk, peran, dan password minimal 8 karakter.', 'Tekan <b>Ubah</b> untuk mengganti password atau menonaktifkan karyawan yang berhenti.'],
    note: '<b>Leader</b>: berjualan, mengurus produk, refund, laporan, dan akun Kasir, tetapi tidak bisa menambah Leader atau Finance. <b>Finance</b>: melihat angka dan menyetujui refund. <b>Kasir</b>: berjualan. Satu orang satu akun.',
  },
  {
    title: 'Pasang QR meja', part: 'Siapkan toko', pro: true, hash: 'meja',
    marks: [['#table-number', 'bottom'], ['#table-form button', 'right'], ['.table-card .actions button|Cetak', 'bottom']],
    steps: ['Isi nomor meja.', 'Tekan <b>+ Buat QR</b>.', 'Tekan <b>Cetak</b>, lalu tempel di meja yang sesuai.'],
  },
  {
    title: 'Membuat pesanan', part: 'Kasir', hash: 'kasir', setup: 'cart',
    marks: [['#pos-products .pos-item', 'bottom'], ['#pos-type', 'left'], ['#pos-customer', 'left'], ['#pos-draft', 'left'], ['#pos-pay', 'left']],
    steps: ['Ketuk produk untuk memasukkannya ke keranjang.', 'Pilih <b>Jenis pesanan</b>.', 'Isi <b>Nama pelanggan</b> dan nomor meja.', '<b>Simpan draf</b> bila pelanggan membayar nanti.', '<b>Pembayaran</b> bila membayar sekarang.'],
  },
  {
    title: 'Menerima pembayaran', part: 'Kasir', hash: 'kasir', setup: 'pay',
    marks: [['#pay-methods button', 'left'], ['#pay-quick button', 'left'], ['#pay-submit', 'right']],
    steps: ['Pilih cara bayar.', 'Isi uang yang diterima (ada tombol cepat), lalu cek kembaliannya. Untuk non-tunai, isi nomor referensi.', 'Tekan <b>Bayar</b>, lalu cetak struk.'],
  },
  {
    title: 'Draf, batal, dan refund', part: 'Kasir', hash: 'transaksi', setup: 'actions',
    marks: [['#status-filter', 'bottom'], ['#orders button|Bayar', 'left'], ['#orders button|Batal', 'bottom'], ['#orders button|Refund', 'top'], ['#refund-queue button|Setujui', 'left']],
    steps: ['Saring berdasarkan status, misalnya <b>Draf</b>.', '<b>Bayar</b> draf saat pelanggan membayar.', '<b>Batal</b> untuk draf yang tidak jadi.', 'Owner dan Leader bisa <b>Refund</b> langsung. Kasir hanya bisa <b>Ajukan refund</b>.', 'Pengajuan Kasir menunggu di sini. Owner, Leader, atau Finance menekan <b>Setujui</b> atau <b>Tolak</b>.'],
    note: 'Batal dan refund wajib diberi alasan. Uang dikembalikan ke pelanggan setelah refund disetujui.',
  },
  {
    title: 'Pesanan dari meja', part: 'Kasir', pro: true, hash: 'kasir',
    marks: [['#sound', 'bottom'], ['#pos-qr .qr-order strong', 'bottom'], ['#pos-qr button|Bayar', 'bottom']],
    steps: ['Saat mulai bertugas, tekan <b>Klik untuk suara</b> agar pesanan baru berbunyi.', 'Pesanan dari QR meja muncul di sini, lengkap dengan cara bayar yang dipilih.', 'Tekan <b>Bayar</b> setelah uang benar-benar diterima.'],
    note: 'Untuk QRIS atau transfer, periksa mutasi lebih dulu. Jangan percaya tangkapan layar saja.',
  },
  {
    title: 'Tutup toko', part: 'Setiap hari', hash: 'kasir', setup: 'rekap',
    marks: [['#receipt-do-print', 'right']],
    steps: ['Di halaman Kasir tekan <b>Rekap hari ini</b>, lalu <b>Cetak struk</b>. Cocokkan uang tunai dengan baris Cash (di luar modal kembalian).'],
    note: 'Sebelum pulang: selesaikan atau batalkan semua draf, lalu tekan Keluar.',
  },
  {
    title: 'Laporan', part: 'Setiap hari', pro: true, hash: 'laporan',
    marks: [['#page-laporan select', 'bottom'], ['#r-print', 'bottom']],
    steps: ['Pilih jenis laporan dan periodenya.', 'Tekan <b>Cetak A4 / Simpan PDF</b>.'],
    note: 'Penjualan, produk terlaris, dan jam ramai bisa dilihat di menu Dashboard.',
  },
  {
    title: 'Melatih karyawan baru', part: 'Latihan',
    blocks: [
      ['1. Kenalkan akun', 'Karyawan masuk dengan nomor telepon dan passwordnya sendiri. Kasir berjualan, Leader mengatur produk dan akun Kasir, Finance melihat angka dan menyetujui refund, Owner mengatur semua.'],
      ['2. Latihan tanpa uang', 'Buat pesanan bernama "Latihan", tekan Simpan draf, lalu batalkan di Transaksi dengan alasan "latihan". Penjualan tidak bertambah.'],
      ['3. Dampingi', 'Temani 5 transaksi pertama. Pastikan karyawan menyebut ulang pesanan dan total sebelum menekan Bayar.'],
      ['4. Cek sudah bisa', 'Menerima tunai dan QRIS, menyimpan draf lalu membayarnya, mencetak struk dan rekap.'],
    ],
  },
  {
    title: 'Bila ada kendala', part: 'Latihan',
    blocks: [
      ['Lupa password karyawan', 'Owner buka Pengguna, tekan Ubah, isi password baru.'],
      ['Harga baru belum muncul di HP', 'Sinkron atau login ulang di aplikasi HP. Ubah harga saat semua kasir online, karena transaksi offline dengan harga lama bisa ditolak.'],
      ['Tulisan "Terputus"', 'Periksa internet, lalu muat ulang halaman.'],
      ['Menu QR Meja atau Laporan hilang', 'Masa Pro sudah habis. Hubungi tim CerdikDigital. Data toko tetap ada.'],
    ],
  },
];
