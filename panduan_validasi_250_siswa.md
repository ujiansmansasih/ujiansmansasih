# PANDUAN VALIDASI 250 SISWA

Dokumen ini dipakai untuk uji beban pelaksanaan ujian online pada kondisi padat.

## 1) Siapkan Data Uji

- Siapkan minimal 250 akun siswa aktif pada kelas ujian yang sama.
- Pastikan PIN ujian valid dan status ujian `Aktif`.
- Pastikan semua akun uji belum `Completed` untuk ujian yang diuji.
- Salin file contoh:

```powershell
Copy-Item .\scripts\load-test-users.example.json .\scripts\load-test-users.json
```

- Isi `scripts/load-test-users.json` dengan daftar akun uji:

```json
[
  { "userId": "SIS001", "password": "siswa123456" },
  { "userId": "SIS002", "password": "siswa123457" }
]
```

## 2) Jalankan Aplikasi

Jalankan aplikasi target (lokal/staging/produksi), lalu catat `base-url`.

Contoh lokal:

```powershell
npm run build
npm run start
```

Default URL lokal: `http://localhost:3000`

## 3) Jalankan Load Test

Command utama:

```powershell
npm run load:test:exam -- --base-url http://localhost:3000 --users-file .\scripts\load-test-users.json --pin 12345 --ramp-seconds 60 --sync-iterations 3 --sync-interval-ms 4000
```

Catatan:

- `--ramp-seconds 60` = semua 250 user masuk bertahap selama 1 menit.
- `--sync-iterations 3` = tiap user autosave 3 kali.
- `--sync-interval-ms 4000` = jeda autosave 4 detik per iterasi.

Untuk uji login + ambil soal + sync tanpa submit:

```powershell
npm run load:test:exam -- --base-url http://localhost:3000 --users-file .\scripts\load-test-users.json --pin 12345 --no-submit
```

## 4) Ambang Kelulusan (Rekomendasi)

Sebagai patokan awal untuk 250 siswa:

- Success user minimal `>= 99%`
- Error rate request total `< 1%`
- P95 endpoint utama (`login`, `questions`, `sync`, `submit`) `< 2000 ms`
- Tidak ada lonjakan error konsisten pada `sync` atau `submit`

## 5) Ulangi 3 Skenario

- Skenario A: normal (`ramp 60s`, submit aktif)
- Skenario B: lebih agresif (`ramp 30s`, submit aktif)
- Skenario C: burst (`ramp 10s`, submit aktif)

Jika A lolos tapi B/C gagal, berarti sistem stabil pada beban normal tetapi butuh optimasi burst.

## 6) Catatan Operasional

- Jalankan test di jam sepi jika target produksi.
- Setelah test, lakukan cleanup data response uji agar tidak mengganggu ujian nyata.
- Simpan output summary script sebagai bukti baseline performa.

