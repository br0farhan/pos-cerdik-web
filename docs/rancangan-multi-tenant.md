# Rancangan multi-tenant dan hak akses

Status: data per toko sudah dipisahkan, panel Super Admin dan log aktivitas sudah ada.
Izin per peran dari tabel, peran Manager, dan banyak cabang belum diberlakukan aplikasi. Skema: [`db/schema.sql`](../db/schema.sql).

## Tingkatan

    Super Admin (platform_admins)
     └── Usaha (tenants) ── paket (plans)
          ├── Cabang (branches): meja, transaksi
          ├── Produk dan kategori (dipakai semua cabang)
          └── Pengguna (users) ── peran (roles) ── izin (permissions)

Super Admin disimpan terpisah dari pengguna usaha, sehingga owner tidak mungkin
membuat atau menaikkan akun menjadi Super Admin.

## Izin bawaan per peran

| Izin | Owner | Manager | Finance | Kasir |
|---|:-:|:-:|:-:|:-:|
| transaksi.lihat | ✓ | ✓ | ✓ | ✓ |
| transaksi.buat | ✓ | ✓ | | ✓ |
| transaksi.batal | ✓ | ✓ | | ✓ |
| transaksi.refund | ✓ | ✓ | | |
| laporan.lihat | ✓ | ✓ | ✓ | |
| produk.lihat | ✓ | ✓ | ✓ | ✓ |
| produk.kelola | ✓ | ✓ | | |
| meja.kelola | ✓ | ✓ | | ✓ |
| pengaturan.ubah | ✓ | | | |
| user.kelola | ✓ | | | |
| role.kelola | ✓ | | | |
| cabang.kelola | ✓ | | | |
| role.kelola_kasir | ✓ | ✓ | | |

Setiap usaha mendapat salinan 4 peran ini dan boleh mengubah centangnya.
Peran Owner selalu punya semua izin (tidak bisa diubah, agar tidak terkunci).

## Manager mengatur izin Kasir

Manager bisa menyalakan atau mematikan izin Kasir, termasuk `transaksi.refund`
(bawaan: mati). Batasannya, diperiksa di server:

- hanya peran Kasir, hanya di cabang yang dipegang Manager;
- hanya izin yang dimiliki Manager itu sendiri;
- setiap perubahan masuk `audit_logs`.

Perubahan Manager disimpan sebagai pengecualian per cabang
(`branch_role_permissions`) dan mengalahkan pengaturan peran dari Owner untuk
cabang itu. Owner bisa melihat dan menghapus pengecualian tersebut.

## Pemeriksaan tiap permintaan (di server)

1. Sesi valid dan pengguna aktif.
2. Usaha tidak dibekukan, masa aktif masih berlaku, fitur termasuk paket.
3. Peran punya izin yang diminta.
4. Data milik usaha tersebut dan cabang yang boleh diakses. `tenant_id` selalu
   diambil dari sesi, tidak pernah dari kiriman aplikasi.

Owner otomatis bisa mengakses semua cabang; peran lain mengikuti `user_branches`.

## Super Admin

Boleh: membuat dan membekukan usaha, mengatur paket dan masa aktif, reset password
owner. Akses ke data usaha hanya lihat saja. Semua aksinya masuk `audit_logs`.

## Kompatibilitas aplikasi mobile

- Alamat API `/api/v1/...` dan bentuk JSON dipertahankan; `role` tetap dikirim
  sebagai `owner`, `kasir`, dan seterusnya.
- Peran `manager` baru: perilaku aplikasi mobile terhadapnya harus diuji.
- Login tetap nomor telepon + password; usaha dikenali dari akunnya.

## Tahapan

1. **Rancangan** (dokumen ini).
2. PostgreSQL dan migrasi `data/db.json` menjadi usaha pertama, tanpa mengubah perilaku.
3. Izin menggantikan peran tetap di `auth.js`; validasi total transaksi di server; audit log.
4. Panel Super Admin: usaha, paket, masa aktif.
5. Halaman Hak Akses dan cabang untuk owner.
6. Produksi: HTTPS, hosting, backup, uji aplikasi mobile.

Tahap 2 menambah dependency pertama proyek ini (`pg`), jadi perlu `npm install`.

## Perlu keputusan

| Hal | Usulan |
|---|---|
| Masa aktif habis | Tenggang 7 hari, lalu hanya bisa melihat (tidak bisa transaksi baru) |
| Harga | Langganan bulanan per cabang |
| Satu nomor HP di dua usaha | Tidak boleh |
