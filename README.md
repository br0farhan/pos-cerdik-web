# Cerdik Pos Web

Server data + website dashboard untuk aplikasi mobile `pos-cerdik`. Butuh Node 18+ dan PostgreSQL 16.

## Menjalankan

```bash
npm install
brew services run postgresql@16
npm run migrate   # sekali saja: membuat database dan memindahkan data/db.json
npm start
```

Buka http://localhost:8787.

## Akun bawaan

| Peran | Nomor telepon | Password | Akses |
|---|---|---|---|
| Owner | `0816100005` | `123456` | Semua, termasuk produk dan pengguna |
| Finance | `0816100002` | `finance123` | Website: dashboard, transaksi, laporan |
| Kasir | `0816100001` | `kasir123` | Aplikasi kasir; website: transaksi dan lihat produk |

Ganti semua password bawaan lewat menu **Pengguna** (login sebagai owner).
`POS_PHONE` dan `POS_PASSWORD` hanya berlaku saat akun owner pertama kali dibuat. Port lewat `PORT`.

## Super Admin dan masa aktif

```bash
npm run create-admin -- email@anda.com   # buat akun atau ganti password
```

Panel berada di alamat rahasia (`/panel-...`), dicetak saat server dijalankan dan disimpan di `data/admin-path`
(bisa diganti lewat `ADMIN_PATH`). Alamat rahasia hanya lapisan tambahan; pengaman utamanya tetap password.
Bawaannya hanya bisa dibuka dari komputer server; `ADMIN_REMOTE=1` membukanya dari luar (wajib HTTPS).
Paket: **Gratis** selamanya (tanpa QR meja, laporan keuangan, CSV; Owner + 1 karyawan) dan **Pro**. Masa Pro habis (lewat
tenggang 7 hari) turun ke Gratis. Harga Pro, lama coba Pro, dan nomor WhatsApp diatur di menu "Harga & paket" dan tampil di landing page (`/`).
Aplikasi kasir ada di `/index.html`.

Dua peran pengelola: **Super Admin** (dibuat lewat terminal) dan **Admin** (dibuat Super Admin di menu "Tim admin").
Admin hanya bisa menambah toko dan memperpanjang masa aktif, serta melihat aktivitas dan pembayaran miliknya.

## Server produksi (https://pos.cerdikdigital.id)

Kode di `/opt/cerdikpos`, layanan `cerdikpos` (systemd), pengaturan `/etc/cerdikpos.env`, unggahan di
`/var/lib/cerdikpos`, HTTPS oleh Caddy, cadangan harian di `/var/backups/cerdikpos` (14 hari, masih di server yang sama).

```bash
ssh -t andalancreative@139.190.96.162 cerdikpos-admin email@anda   # buat / ganti password Super Admin
ssh -t andalancreative@139.190.96.162 cerdikpos-reset 08xxxxxxxxxx # ganti password pengguna toko
ssh andalancreative@139.190.96.162 sudo cat /var/lib/cerdikpos/admin-path  # alamat panel
ssh andalancreative@139.190.96.162 sudo journalctl -u cerdikpos -n 50      # log
```

Setelah `cerdikpos-reset`, jalankan `sudo systemctl restart cerdikpos`.

## Pesan lewat QR meja

1. Masuk sebagai kasir atau owner, buka menu **QR Meja**, isi nomor meja, lalu **Buat QR** dan **Cetak**.
2. Pelanggan memindai QR, memilih produk, mengisi nama (wajib) dan nomor HP (opsional), lalu mengirim pesanan.
3. Pesanan muncul di halaman **Kasir** sebagai draf; kasir menekan **Bayar**.

Website kasir berbunyi saat ada pesanan masuk dari QR meja atau aplikasi HP. Setelah halaman dimuat ulang,
klik sekali di halaman agar browser mengizinkan suara; tombol 🔔 di kanan atas mematikan atau menyalakannya.

HP pelanggan harus satu jaringan dengan server. Jika alamat di QR salah (misalnya Mac punya beberapa jaringan),
jalankan dengan `PUBLIC_URL=http://<IP-Mac>:8787 node server.js`. Jika IP berubah, cetak ulang QR.
QR tidak berlaku lagi setelah dihapus. Halaman pesanan tidak memakai login, jadi siapa pun yang memegang
alamat QR dapat mengirim pesanan (maksimal 10 pesanan belum dibayar per meja).

## Menghubungkan aplikasi mobile

Di proyek `pos-cerdik`, isi `.env.dev`, lalu jalankan ulang aplikasi dan login ulang:

| Perangkat | BASE_URL |
|---|---|
| HP/emulator lewat kabel USB | `http://127.0.0.1:8787/api` + `adb reverse tcp:8787 tcp:8787` |
| Emulator Android | `http://10.0.2.2:8787/api` |
| HP asli (Wi-Fi yang sama) | `http://<IP-Mac>:8787/api` (alamatnya dicetak saat server jalan) |
| Tanpa server (dummy) | kosong |

Ponsel juga perlu akses internet, karena aplikasi mengecek koneksi lewat `google.com`.

## Data

Tersimpan di PostgreSQL, database `pos_cerdik` (ubah lewat `DATABASE_URL`); foto tetap di `data/uploads/`.
`data/db.json` tidak dipakai lagi setelah migrasi, hanya cadangan. Perubahan sesudahnya tidak masuk ke file itu.
Cadangkan dengan `pg_dump pos_cerdik > cadangan.sql`.
Satu server melayani banyak toko; toko dan Owner baru ditambahkan dari panel Super Admin.
Jalankan **satu** proses server saja, dan mulai ulang server setelah mengubah database secara manual.
Untuk mengulang dari awal: hentikan server, `dropdb pos_cerdik`, lalu `npm run migrate`.

## Batasan

Dirancang untuk demo di jaringan lokal: HTTP tanpa enkripsi, satu cabang per toko, izin masih per peran tetap (Owner, Leader, Finance, Kasir).
Leader seperti Owner tanpa Pengaturan dan hanya mengelola akun Kasir. Refund Kasir menunggu persetujuan Owner, Leader, atau Finance.
Jangan dibuka ke internet publik. Untuk produksi perlu HTTPS.

## Buku panduan Owner dan logo toko

- Menu **Panduan** (khusus Owner) menampilkan halaman bergambar di `guide/`; tombol **Unduh PDF** menyusunnya di browser dengan logo toko.
- Isi panduan ada di `tools/panduan/content.js`. Setelah mengubah isi atau tampilan aplikasi: `node tools/panduan/build.js` (Mac dengan Chrome dan PostgreSQL), lalu deploy folder `guide/`.
- Super Admin bisa mengunggah PDF sendiri (menu **Buku panduan**, maks 10 MB); tersimpan di `DATA_DIR/panduan.pdf`.
- Owner memasang logo toko di **Pengaturan → Logo Toko**.
