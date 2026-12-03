# SIMUTU Exam Browser (Source Khusus Milik Sekolah)

Direktori ini berisi source code aplikasi Exam Browser khusus sekolah untuk Android (`.apk`) dan iOS (Xcode/Swift), sehingga siswa tidak perlu mengunduh aplikasi dari Play Store maupun App Store.

## 1. Pengaturan di Web SIMUTU (Saklar ON/OFF Super Admin)
1. Login sebagai **Super Admin**, buka **Pengaturan Aplikasi → Keamanan & Anti-Bocor Ujian**.
2. Aktifkan **Wajib Aplikasi Exam Browser Sekolah** (`ON`) ketika siap mewajibkan siswa memakai Exam Browser. Biarkan `OFF` selama masa transisi.
3. Isi **Token / User-Agent Exam Browser** (default: `SIMUTU-ExamBrowser`) agar sama dengan `USER_AGENT_TOKEN` di source code aplikasi.
4. Opsi **Izinkan iPhone/iPad via PWA Layar Utama** dapat diaktifkan jika siswa iPhone menggunakan Safari → *Tambahkan ke Layar Utama* + *Guided Access* tanpa install aplikasi Xcode.

## 2. Cara Build APK Android (Tanpa Android Studio / Tanpa Play Store)
Cara termudah adalah menggunakan **GitHub Actions** yang sudah disediakan:
1. Buka tab **Actions** di repositori GitHub proyek ini.
2. Pilih workflow **Build Exam Browser APK** → klik **Run workflow**.
3. Masukkan:
   - `exam_url`: URL awal web ujian sekolah Anda (mis. `https://www.ujiansmansasih.online/`)
   - `user_agent_token`: Token yang sama dengan di Pengaturan Aplikasi SIMUTU
   - `exit_pin`: PIN Pengawas untuk keluar dari aplikasi
4. Setelah selesai (±2–3 menit), unduh file `SIMUTU-ExamBrowser-Android` (berisi `app-debug.apk`) dari bagian **Artifacts**, lalu bagikan ke siswa (via Google Drive/server sekolah).

> Jika ingin build manual di **Android Studio**: buka folder `exam-browser/android`, ubah `ExamConfig.kt`, lalu pilih **Build → Build Bundle(s) / APK(s) → Build APK(s)**.

### Fitur Keamanan Android APK
- `FLAG_SECURE`: memblokir screenshot, screen recording, dan menyembunyikan layar di *Recent Apps*.
- Mode layar penuh (*Immersive Fullscreen*) & anti-*split-screen* (`resizeableActivity="false"`).
- *Screen Pinning* (`startLockTask`) & keluar via tombol Back terkunci dengan **PIN Pengawas**.
- **Deteksi Keluar/Geser Atas (`onUserLeaveHint`)**: jika siswa menggeser ke atas (Home/Recent Apps) atau menutup paksa APK saat berada di halaman `/exam`, pelanggaran langsung dikirim ke server, berbunyi peringatan, dan layar APK terkunci merah meminta **PIN Pengawas** meskipun aplikasi dibuka ulang.
- Penguncian host URL (tautan ke situs luar otomatis diblokir).

> **Catatan Penting tentang "Geser ke Atas / Tombol Home" di Android:**
> Pada HP Android pribadi siswa (bukan perangkat sekolah yang di-MDM), izin sistem Android hanya mengunci tombol geser ke atas/Home jika fitur bawaan HP **Sematkan Aplikasi (*App Pinning*)** diaktifkan di **Setelan → Keamanan → Sematkan Aplikasi** (serta centang *Minta PIN sebelum melepas sematan*). Jika fitur tersebut belum aktif di HP siswa, pengaman lapis kedua (*Deteksi Keluar + Kunci PIN Pengawas*) akan tetap langsung mengunci APK dan mencatat pelanggaran ketika siswa menggeser keluar.

## 3. Aplikasi iOS / iPhone (`exam-browser/ios`)
Karena kebijakan Apple, file `.apk` tidak dapat dijalankan di iPhone. Anda memiliki 2 pilihan tanpa App Store:
1. **Build via Xcode (Mac)**: Buat project iOS App (SwiftUI) di Xcode, masukkan `ExamConfig.swift` dan `ExamBrowserView.swift`, sesuaikan URL & token, lalu distribusikan langsung ke perangkat siswa via **Xcode / Apple Configurator / Ad-Hoc / AltStore**.
2. **Tanpa Mac (PWA + Guided Access)**: Aktifkan opsi **Izinkan iPhone/iPad via PWA Layar Utama** di Config Super Admin, instruksikan siswa iPhone menambahkan web ujian ke *Home Screen* lewat Safari, dan aktifkan *Guided Access* (klik tombol power 3x) saat ujian dimulai.
