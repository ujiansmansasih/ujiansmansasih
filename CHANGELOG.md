# Changelog

## 2026-03-23

### Commit
- `ccfa087` - `refactor(bank-soal): unify import soal with universal word template`
- `b6028de` - `feat(kartu-login): persist config and enforce required question points`
- `7a9db60` - `feat(exam): improve mobile test UX and result print detail`

### Ringkasan Perubahan
- Bank Soal:
  - Hapus fitur impor Excel dan template eksak/non-eksak lama.
  - Ganti alur impor menjadi satu jalur universal: `Impor Soal`.
  - Endpoint baru:
    - `POST /api/question-bank/import-soal`
    - `GET /api/question-bank/template-soal`
  - Template baru menjadi 1 file universal: `template_soal_universal.docx`.

- Kartu Login Siswa:
  - Rename menu/judul dari `Kartu Ujian` menjadi `Kartu Login`.
  - Tambah tombol `Simpan Pengaturan` untuk data kepala sekolah dan barcode/ttd agar tidak input berulang.
  - Preview menampilkan seluruh siswa sesuai filter.
  - Format cetak:
    - Kertas A4 landscape
    - Margin 1 cm
    - Ukuran kartu 9 cm x 5.8 cm
    - Output hitam-putih (hemat tinta)
  - Judul kartu diperbarui menjadi `KARTU LOGIN PSAJ`.

- Soal Manual / Bobot Nilai:
  - Nilai poin default `10` dihapus.
  - Bobot nilai sekarang wajib diisi dan harus > 0 (validasi di form dan API).

- Halaman Ujian & Hasil:
  - Peningkatan UX mobile pada halaman ujian (navigation bar bawah, tata letak lebih aman di layar kecil).
  - Perbaikan tampilan detail hasil/print agar ringkas dan lebih informatif.
  - Penyesuaian CSS global untuk konten soal (word-wrap, image/table safety di mobile).

### Catatan Migrasi
- Integrasi lama ke endpoint berikut sudah tidak dipakai:
  - `/api/question-bank/import-excel`
  - `/api/question-bank/import-word`
- Ganti ke endpoint baru:
  - `/api/question-bank/import-soal`
