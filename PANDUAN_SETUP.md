# 🎓 Ujian Online — Panduan Setup Lengkap
### Migrasi Google Apps Script → Next.js + Supabase + Vercel

---

## 📋 Gambaran Arsitektur

```
Google Apps Script  →  Next.js 14 (App Router)
Google Sheets       →  Supabase PostgreSQL
Google Drive        →  Supabase Storage
Web App URL         →  Vercel (gratis, custom domain)
```

---

## 🛠️ LANGKAH 1 — Persiapan Tools

Install tools berikut di komputer Anda:

1. **VS Code** → https://code.visualstudio.com
2. **Node.js 18+** → https://nodejs.org (pilih LTS)
3. **Git** → https://git-scm.com

Verifikasi instalasi di terminal VS Code:
```bash
node -v    # harus >= 18
npm -v     # harus >= 9
git --version
```

---

## 🗄️ LANGKAH 2 — Setup Supabase (Database)

### 2.1 Buat Akun & Project
1. Buka https://supabase.com → **Start your project**
2. Sign up dengan GitHub atau email
3. Klik **New Project**
4. Isi:
   - **Name**: `ujian-online`
   - **Database Password**: buat password kuat, **simpan baik-baik!**
   - **Region**: Singapore (terdekat dari Indonesia)
5. Klik **Create new project** — tunggu ~2 menit

### 2.2 Jalankan SQL Migration
1. Di Supabase Dashboard → klik **SQL Editor** (ikon database di sidebar kiri)
2. Klik **New query**
3. Buka file `supabase/migrations/001_init_schema.sql` dari project ini
4. **Copy semua isinya** → paste ke SQL Editor
5. Klik tombol **Run** (▶️)
6. Pastikan muncul pesan: `Success. No rows returned`

### 2.3 Buat Storage Bucket
1. Di sidebar Supabase → klik **Storage**
2. Klik **New bucket**
3. Nama: `exam-images`
4. Centang **Public bucket** ✅
5. Klik **Create bucket**

### 2.4 Ambil API Keys
1. Di sidebar → **Project Settings** → **API**
2. Catat 3 nilai berikut:
   - **Project URL** → `NEXT_PUBLIC_SUPABASE_URL`
   - **anon public** → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - **service_role** (klik "Reveal") → `SUPABASE_SERVICE_ROLE_KEY`

> ⚠️ **PENTING**: `service_role` key bersifat rahasia. Jangan pernah expose ke frontend!

---

## 💻 LANGKAH 3 — Setup Project di VS Code

### 3.1 Buka folder project
```bash
# Buka terminal di VS Code (Ctrl+`)
# Masuk ke folder project yang sudah diekstrak
cd ujian-online
```

### 3.2 Buat file environment
```bash
# Copy template
cp .env.local.example .env.local
```

Buka `.env.local` di VS Code dan isi dengan nilai dari Supabase:
```env
NEXT_PUBLIC_SUPABASE_URL=https://xxxxxxxxxxxxxxxxxx.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.xxxxx
SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.xxxxx
JWT_SECRET=ubah-ini-dengan-string-acak-panjang-minimal-32-karakter
```

### 3.3 Install dependencies
```bash
npm install
```

### 3.4 Jalankan di localhost
```bash
npm run dev
```

Buka browser → http://localhost:3000

### 3.5 Login pertama kali
Gunakan akun default yang sudah di-seed:

| Role  | User ID | Password    |
|-------|---------|-------------|
| Admin | ADM001  | admin123    |
| Guru  | GUR001  | guru123     |
| Siswa | SIS001  | siswa123456 |

**Untuk Siswa**: PIN ujian demo = `12345`

> 🔒 **Ganti semua password default setelah login pertama!**

---

## 🐙 LANGKAH 4 — Push ke GitHub

### 4.1 Buat repository baru
1. Buka https://github.com → **New repository**
2. Nama: `ujian-online` (atau sesuai keinginan)
3. Pilih **Private** (recommended) atau Public
4. **JANGAN centang** "Initialize with README"
5. Klik **Create repository**

### 4.2 Push project dari VS Code
```bash
# Di terminal VS Code, pastikan ada di folder ujian-online
git init
git add .
git commit -m "feat: initial commit — migrasi dari Google Apps Script"

# Ganti USERNAME dengan username GitHub Anda
git remote add origin https://github.com/USERNAME/ujian-online.git
git branch -M main
git push -u origin main
```

Masukkan credentials GitHub jika diminta (gunakan Personal Access Token, bukan password).

> 💡 **Membuat Personal Access Token GitHub**:
> GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token → centang `repo` → Generate

---

## 🚀 LANGKAH 5 — Deploy ke Vercel

### 5.1 Buat akun Vercel
1. Buka https://vercel.com → **Sign Up**
2. **Login with GitHub** (lebih mudah)

### 5.2 Import project
1. Klik **Add New → Project**
2. Pilih repository `ujian-online` dari daftar
3. Klik **Import**

### 5.3 Konfigurasi Environment Variables
Di halaman konfigurasi Vercel, scroll ke **Environment Variables** dan tambahkan **satu per satu**:

| Name | Value |
|------|-------|
| `NEXT_PUBLIC_SUPABASE_URL` | (URL Supabase Anda) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | (Anon key Supabase) |
| `SUPABASE_SERVICE_ROLE_KEY` | (Service role key) |
| `JWT_SECRET` | (String acak panjang) |

### 5.4 Deploy
1. Klik **Deploy**
2. Tunggu 2-3 menit proses build
3. ✅ Muncul konfetti = sukses!
4. Klik URL yang diberikan, contoh: `https://ujian-online-xxxxx.vercel.app`

### 5.5 Custom Domain (Opsional)
1. Di Vercel project → **Settings → Domains**
2. Tambahkan domain Anda (contoh: `ujian.smansasih.sch.id`)
3. Ikuti instruksi DNS yang diberikan Vercel

---

## 🔄 LANGKAH 6 — Update (CI/CD Otomatis)

Setelah setup selesai, setiap kali Anda push ke GitHub, Vercel akan **otomatis deploy** ulang!

```bash
# Edit kode di VS Code
# Lalu:
git add .
git commit -m "fix: perbaikan bug tampilan"
git push
# Vercel otomatis rebuild & deploy dalam ~2 menit
```

---

## 📁 Struktur Project

```
ujian-online/
├── src/
│   ├── app/
│   │   ├── api/                    # Backend API Routes
│   │   │   ├── auth/login/         # Login endpoint
│   │   │   ├── auth/logout/        # Logout endpoint
│   │   │   ├── exams/              # CRUD ujian
│   │   │   ├── exams/questions/    # Soal untuk siswa (no key)
│   │   │   ├── questions/          # CRUD soal (admin/guru)
│   │   │   ├── responses/sync/     # Auto-save jawaban
│   │   │   ├── responses/submit/   # Submit ujian final
│   │   │   ├── responses/results/  # Rekap nilai
│   │   │   ├── responses/violation/# Log kecurangan
│   │   │   ├── users/              # CRUD user
│   │   │   ├── config/             # Konfigurasi app
│   │   │   └── images/             # Upload gambar
│   │   ├── login/                  # Halaman login
│   │   ├── exam/                   # Halaman ujian siswa
│   │   │   └── result/             # Halaman hasil ujian
│   │   └── dashboard/              # Panel Admin/Guru
│   │       ├── exams/              # Manajemen ujian + soal
│   │       ├── users/              # Manajemen user
│   │       ├── results/            # Rekap nilai
│   │       ├── images/             # Galeri gambar
│   │       └── config/             # Konfigurasi aplikasi
│   ├── lib/
│   │   ├── supabase.ts             # Supabase client
│   │   └── scoring.ts              # Engine penilaian otomatis
│   └── types/
│       └── index.ts                # TypeScript types
├── supabase/
│   └── migrations/
│       └── 001_init_schema.sql     # Skema database lengkap
├── .env.local.example              # Template environment
├── .gitignore
├── next.config.js
├── tailwind.config.js
├── tsconfig.json
├── vercel.json
└── package.json
```

---

## 🔑 Fitur Lengkap

### 👨‍🎓 Siswa
- ✅ Login dengan User ID + Password + PIN Ujian
- ✅ Mengerjakan semua tipe soal: PG, PG Kompleks, Benar/Salah, Menjodohkan, Esai
- ✅ Timer countdown dengan peringatan
- ✅ Auto-save jawaban setiap 30 detik
- ✅ Navigasi soal dengan status (terjawab/ditandai/aktif)
- ✅ Tandai soal untuk direview
- ✅ Anti-kecurangan: deteksi pindah tab/window (max 3x)
- ✅ Submit otomatis saat waktu habis
- ✅ Tampilan hasil nilai setelah ujian

### 👨‍🏫 Guru
- ✅ Login ke panel admin
- ✅ Buat, edit, hapus ujian
- ✅ Tambah, edit, hapus soal per ujian
- ✅ Konfigurasi pengacakan soal per tipe
- ✅ Lihat rekap nilai siswa
- ✅ Export nilai ke CSV
- ✅ Upload gambar untuk soal
- ✅ Filter: hanya melihat ujian mapelnya sendiri

### 👨‍💼 Admin
- ✅ Semua fitur Guru
- ✅ Manajemen user (CRUD Admin/Guru/Siswa)
- ✅ Konfigurasi tampilan aplikasi (nama, logo, background)
- ✅ Kelola daftar kelas dan mata pelajaran
- ✅ Toggle aktif/nonaktif akun user

---

## 🔧 Troubleshooting

### Error: "Module not found"
```bash
rm -rf node_modules .next
npm install
npm run dev
```

### Error: "Invalid Supabase credentials"
- Cek ulang `.env.local`, pastikan tidak ada spasi/typo
- Restart dev server: `Ctrl+C` lalu `npm run dev`

### Error build di Vercel
- Cek tab **Function Logs** di Vercel dashboard
- Pastikan semua Environment Variables sudah diisi di Vercel
- Vercel region `sin1` (Singapore) untuk latensi minimal dari Indonesia

### Supabase: "Row violates RLS policy"
- Pastikan SQL migration sudah dijalankan lengkap
- Cek di Supabase → **Authentication → Policies** semua tabel sudah ada policy

### Gambar tidak muncul setelah upload
- Cek Supabase Storage → bucket `exam-images` → pastikan **Public**
- Di Supabase → Storage → Policies → tambahkan policy `SELECT` untuk public

---

## 📊 Import Data dari Excel (Database_Ujian_Online)

Untuk mengimpor data siswa dari file Excel yang sudah ada:

1. Di Supabase Dashboard → **Table Editor** → pilih tabel `users`
2. Klik **Insert** → **Import data from CSV**
3. Format CSV yang diperlukan:
   ```csv
   user_id,nama,password,role,kelas,is_active
   SIS002,Ahmad Fauzi,password123,Siswa,X-A,true
   SIS003,Budi Santoso,password123,Siswa,X-B,true
   ```

Atau gunakan fitur **Manajemen User** di dashboard admin untuk input manual/bulk.

---

## 📞 Akun Default & Keamanan

> **⚠️ WAJIB dilakukan setelah deploy:**
> 1. Login sebagai ADM001/admin123
> 2. Ubah password Admin di menu Manajemen User
> 3. Ubah password semua akun default
> 4. Hapus akun demo yang tidak diperlukan

---

*Dibuat dengan ❤️ — Migrasi dari Google Apps Script ke Next.js + Supabase + Vercel*
