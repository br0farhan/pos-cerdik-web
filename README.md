# POS Cerdik Web

Server data + website dashboard untuk aplikasi mobile `pos-cerdik`. Butuh Node 18+, tanpa `npm install`.

## Menjalankan

```bash
node server.js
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

Tersimpan di `data/db.json` (foto di `data/uploads/`). Isi awal adalah **data contoh**.
Hentikan server lalu hapus folder `data/` untuk mengulang.

## Batasan

Dirancang untuk demo di jaringan lokal: HTTP tanpa enkripsi, penyimpanan file JSON.
Jangan dibuka ke internet publik. Untuk produksi perlu HTTPS dan database.
