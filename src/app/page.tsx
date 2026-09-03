'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';

export default function GetStartedPage() {
  const [timeStr, setTimeStr] = useState<string>('');
  const [dateStr, setDateStr] = useState<string>('');
  const [activeJenisUjian, setActiveJenisUjian] = useState<string>('Sumatif Akhir Tahun');
  const [appName, setAppName] = useState<string>('SMA NEGERI 1 SUMBERASIH');

  useEffect(() => {
    function updateClock() {
      const now = new Date();
      setTimeStr(
        now.toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
          timeZone: 'Asia/Jakarta',
        }) + ' WIB'
      );
      setDateStr(
        now.toLocaleDateString('id-ID', {
          weekday: 'long',
          year: 'numeric',
          month: 'long',
          day: 'numeric',
          timeZone: 'Asia/Jakarta',
        })
      );
    }

    updateClock();
    const interval = setInterval(updateClock, 1000);

    // Fetch config for dynamic exam type & school name
    fetch('/api/config')
      .then(res => res.json())
      .then(data => {
        if (data?.config?.active_jenis_ujian) {
          setActiveJenisUjian(data.config.active_jenis_ujian);
        }
        if (data?.config?.app_name) {
          setAppName(data.config.app_name);
        }
      })
      .catch(() => {});

    return () => clearInterval(interval);
  }, []);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-between selection:bg-blue-600 selection:text-white relative overflow-x-hidden font-sans">
      {/* Background Decorative Gradients & Grid */}
      <div className="fixed inset-0 pointer-events-none z-0">
        <div className="absolute top-[-10%] left-[-10%] w-[50vw] h-[50vw] rounded-full bg-blue-600/15 blur-[120px]" />
        <div className="absolute top-[20%] right-[-10%] w-[45vw] h-[45vw] rounded-full bg-indigo-600/15 blur-[140px]" />
        <div className="absolute bottom-[-10%] left-[20%] w-[60vw] h-[40vw] rounded-full bg-cyan-600/10 blur-[130px]" />
        <div 
          className="absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage: `radial-gradient(rgba(255, 255, 255, 0.8) 1px, transparent 1px)`,
            backgroundSize: '32px 32px'
          }}
        />
      </div>

      {/* Navigation Header */}
      <header className="relative z-10 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 flex items-center justify-between border-b border-white/10 backdrop-blur-md bg-slate-950/40">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-500 p-0.5 shadow-lg shadow-blue-500/25 ring-1 ring-white/20 flex items-center justify-center flex-shrink-0">
            <img
              src="/icon-simutu.webp"
              alt="Logo SIMUTU"
              className="w-full h-full object-contain p-1 rounded-lg"
              onError={(e) => {
                e.currentTarget.src = '/icon-simutu.png';
              }}
            />
          </div>
          <div>
            <span className="font-extrabold text-lg sm:text-xl tracking-tight text-white flex items-center gap-1.5 font-heading">
              SIMUTU
              <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-400/30">
                PRO
              </span>
            </span>
            <p className="text-[11px] text-slate-400 hidden sm:block">Sistem Manajemen Ujian Terpadu</p>
          </div>
        </div>

        <div className="flex items-center gap-3 sm:gap-4">
          <div className="hidden md:flex flex-col items-end text-right">
            <span className="text-xs font-semibold text-slate-300">{dateStr || 'Memuat tanggal...'}</span>
            <span className="text-[11px] font-mono text-cyan-400">{timeStr || '...'}</span>
          </div>

          <Link
            href="/login"
            className="group relative inline-flex items-center gap-2 px-4 sm:px-5 py-2 sm:py-2.5 rounded-xl bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 text-white text-xs sm:text-sm font-bold shadow-lg shadow-blue-600/30 hover:shadow-blue-600/50 hover:scale-[1.02] active:scale-[0.98] transition-all ring-1 ring-white/25"
          >
            <span>Masuk / Login</span>
            <i className="fas fa-arrow-right text-xs transition-transform group-hover:translate-x-1" />
          </Link>
        </div>
      </header>

      {/* Main Hero Section */}
      <main className="relative z-10 flex-1 flex flex-col justify-center max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          
          {/* Left Column: Headline & CTA */}
          <div className="lg:col-span-7 space-y-6 sm:space-y-8 text-center lg:text-left">
            {/* School & Active Exam Badge */}
            <div className="inline-flex flex-wrap items-center justify-center lg:justify-start gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-blue-500/10 text-blue-300 border border-blue-500/30 backdrop-blur-sm shadow-sm">
                <span className="w-2 h-2 rounded-full bg-blue-400 animate-pulse" />
                {appName}
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-500/10 text-amber-300 border border-amber-500/30 backdrop-blur-sm">
                <i className="fas fa-layer-group text-[11px]" />
                {activeJenisUjian}
              </span>
            </div>

            {/* Main Title */}
            <div className="space-y-2">
              <h1 className="text-4xl sm:text-5xl lg:text-6xl font-black tracking-tight text-white leading-[1.1] font-heading">
                SIMUTU
                <span className="block text-transparent bg-clip-text bg-gradient-to-r from-blue-400 via-indigo-300 to-cyan-400 text-2xl sm:text-3xl lg:text-4xl font-extrabold mt-1">
                  Sistem Manajemen Ujian Terpadu
                </span>
              </h1>
              <p className="text-slate-300 text-sm sm:text-base lg:text-lg max-w-2xl mx-auto lg:mx-0 leading-relaxed font-normal pt-2">
                Platform pelaksanaan dan evaluasi ujian online berbasis komputer terintegrasi. Dirancang khusus untuk kemudahan siswa, transparansi guru, dan monitoring kepala sekolah secara realtime & aman.
              </p>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-col sm:flex-row items-center justify-center lg:justify-start gap-3.5 pt-2">
              <Link
                href="/login"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-3 px-7 py-4 rounded-2xl bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 text-white text-base font-extrabold shadow-xl shadow-blue-600/35 hover:shadow-blue-500/50 hover:scale-[1.02] active:scale-[0.98] transition-all ring-2 ring-white/20"
              >
                <i className="fas fa-play-circle text-lg text-cyan-300" />
                <span>Mulai Ujian Sekarang</span>
                <i className="fas fa-chevron-right text-xs opacity-75" />
              </Link>

              <a
                href="#fitur"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-4 rounded-2xl bg-slate-900/80 hover:bg-slate-800 text-slate-200 text-sm font-bold border border-slate-700/80 hover:border-slate-600 transition-all backdrop-blur-sm"
              >
                <i className="fas fa-th-large text-slate-400" />
                <span>Jelajahi Fitur</span>
              </a>
            </div>

            {/* Quick Metrics / Stats Bar */}
            <div className="grid grid-cols-3 gap-3 pt-4 max-w-lg mx-auto lg:mx-0 border-t border-white/10">
              <div className="p-3 rounded-xl bg-slate-900/50 border border-white/5 text-center lg:text-left">
                <p className="text-lg sm:text-xl font-extrabold text-blue-400">100%</p>
                <p className="text-[11px] text-slate-400">Computer Based Test</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-900/50 border border-white/5 text-center lg:text-left">
                <p className="text-lg sm:text-xl font-extrabold text-cyan-400">Real-Time</p>
                <p className="text-[11px] text-slate-400">Audit & Supervisi</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-900/50 border border-white/5 text-center lg:text-left">
                <p className="text-lg sm:text-xl font-extrabold text-indigo-400">5 Tipe</p>
                <p className="text-[11px] text-slate-400">Bentuk Soal Lengkap</p>
              </div>
            </div>
          </div>

          {/* Right Column: Interactive Visual 3D Logo Showcase */}
          <div className="lg:col-span-5 flex justify-center items-center relative">
            <div className="relative w-72 h-72 sm:w-80 sm:h-80 lg:w-96 lg:h-96 flex items-center justify-center">
              
              {/* Outer Glowing Rings */}
              <div className="absolute inset-0 rounded-full bg-gradient-to-tr from-blue-600/30 to-indigo-600/30 blur-2xl animate-pulse" />
              <div className="absolute w-[90%] h-[90%] rounded-full border border-blue-500/20 animate-spin" style={{ animationDuration: '25s' }} />
              <div className="absolute w-[105%] h-[105%] rounded-full border border-dashed border-indigo-400/20 animate-spin" style={{ animationDuration: '40s', animationDirection: 'reverse' }} />

              {/* Central Card Container */}
              <div className="relative z-10 w-full h-full rounded-3xl bg-gradient-to-b from-slate-900/90 to-slate-950/90 p-6 sm:p-8 border border-white/15 backdrop-blur-xl shadow-2xl shadow-blue-900/40 flex flex-col items-center justify-center text-center">
                
                {/* 3D Icon Presentation */}
                <div className="relative w-36 h-36 sm:w-44 sm:h-44 mb-4 filter drop-shadow-[0_15px_25px_rgba(37,99,235,0.4)] transition-transform hover:scale-105 duration-300">
                  <img
                    src="/icon-simutu.webp"
                    alt="Logo Utama SIMUTU"
                    className="w-full h-full object-contain"
                    onError={(e) => {
                      e.currentTarget.src = '/icon-simutu.png';
                    }}
                  />
                </div>

                <div className="space-y-1">
                  <h3 className="text-lg sm:text-xl font-extrabold text-white tracking-wide">SIMUTU PLATFORM</h3>
                  <p className="text-xs text-blue-300 font-medium">Ujian Nyaman • Tertib • Akurat</p>
                </div>

                {/* Floating Micro-Badges */}
                <div className="absolute -top-3 -right-3 px-3 py-1.5 rounded-xl bg-slate-900/95 border border-blue-500/40 text-[11px] font-bold text-blue-300 shadow-lg backdrop-blur-md flex items-center gap-1.5">
                  <i className="fas fa-shield-alt text-blue-400" /> Anti Curang
                </div>
                <div className="absolute -bottom-3 -left-3 px-3 py-1.5 rounded-xl bg-slate-900/95 border border-indigo-500/40 text-[11px] font-bold text-indigo-300 shadow-lg backdrop-blur-md flex items-center gap-1.5">
                  <i className="fas fa-key text-indigo-400" /> PIN Dinamis
                </div>
              </div>

            </div>
          </div>

        </div>

        {/* Feature Bento Grid Section */}
        <div id="fitur" className="pt-16 sm:pt-24 space-y-8">
          <div className="text-center space-y-2 max-w-2xl mx-auto">
            <span className="text-xs font-bold uppercase tracking-widest text-blue-400 bg-blue-500/10 px-3 py-1 rounded-full border border-blue-500/20">
              Keunggulan Aplikasi
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-white font-heading">
              Fitur Unggulan SIMUTU
            </h2>
            <p className="text-slate-400 text-xs sm:text-sm">
              Semua kebutuhan operasional asesmen digital sekolah dalam satu pintu yang terintegrasi.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
            
            {/* Card 1: Keamanan & Anti-Curang */}
            <div className="p-5 sm:p-6 rounded-2xl bg-gradient-to-b from-slate-900/80 to-slate-950/80 border border-white/10 hover:border-blue-500/40 transition-all group backdrop-blur-sm">
              <div className="w-12 h-12 rounded-xl bg-blue-500/10 text-blue-400 flex items-center justify-center text-xl mb-4 group-hover:scale-110 group-hover:bg-blue-600 group-hover:text-white transition-all">
                <i className="fas fa-shield-halved" />
              </div>
              <h3 className="font-bold text-white text-base mb-1.5">Proteksi & Anti-Kecurangan</h3>
              <p className="text-slate-400 text-xs leading-relaxed">
                Mode layar penuh otomatis (fullscreen enforcement), deteksi perpindahan tab/aplikasi, serta audit log pelanggaran realtime.
              </p>
            </div>

            {/* Card 2: PIN Dinamis 6 Digit */}
            <div className="p-5 sm:p-6 rounded-2xl bg-gradient-to-b from-slate-900/80 to-slate-950/80 border border-white/10 hover:border-indigo-500/40 transition-all group backdrop-blur-sm">
              <div className="w-12 h-12 rounded-xl bg-indigo-500/10 text-indigo-400 flex items-center justify-center text-xl mb-4 group-hover:scale-110 group-hover:bg-indigo-600 group-hover:text-white transition-all">
                <i className="fas fa-clock-rotate-left" />
              </div>
              <h3 className="font-bold text-white text-base mb-1.5">PIN Dinamis 6 Digit</h3>
              <p className="text-slate-400 text-xs leading-relaxed">
                Token ujian yang otomatis berubah secara berkala dengan sinkronisasi waktu server WIB, mencegah kebocoran sesi ujian.
              </p>
            </div>

            {/* Card 3: 5 Model Soal Lengkap */}
            <div className="p-5 sm:p-6 rounded-2xl bg-gradient-to-b from-slate-900/80 to-slate-950/80 border border-white/10 hover:border-cyan-500/40 transition-all group backdrop-blur-sm">
              <div className="w-12 h-12 rounded-xl bg-cyan-500/10 text-cyan-400 flex items-center justify-center text-xl mb-4 group-hover:scale-110 group-hover:bg-cyan-600 group-hover:text-white transition-all">
                <i className="fas fa-file-signature" />
              </div>
              <h3 className="font-bold text-white text-base mb-1.5">5 Bentuk Soal Interaktif</h3>
              <p className="text-slate-400 text-xs leading-relaxed">
                Mendukung Pilihan Ganda, PG Kompleks, Benar/Salah, Menjodohkan, dan Esai lengkap dengan import soal Microsoft Word instan.
              </p>
            </div>

            {/* Card 4: Monitoring Siswa Paralel */}
            <div className="p-5 sm:p-6 rounded-2xl bg-gradient-to-b from-slate-900/80 to-slate-950/80 border border-white/10 hover:border-emerald-500/40 transition-all group backdrop-blur-sm">
              <div className="w-12 h-12 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center text-xl mb-4 group-hover:scale-110 group-hover:bg-emerald-600 group-hover:text-white transition-all">
                <i className="fas fa-satellite-dish" />
              </div>
              <h3 className="font-bold text-white text-base mb-1.5">Monitor Ujian Multi-Ruang</h3>
              <p className="text-slate-400 text-xs leading-relaxed">
                Pantau progres pengerjaan seluruh siswa, status login, waktu tersisa, dan tindakan paksa submit / reset ujian dalam 1 dasbor.
              </p>
            </div>

            {/* Card 5: Analisis & Rekap Excel */}
            <div className="p-5 sm:p-6 rounded-2xl bg-gradient-to-b from-slate-900/80 to-slate-950/80 border border-white/10 hover:border-amber-500/40 transition-all group backdrop-blur-sm">
              <div className="w-12 h-12 rounded-xl bg-amber-500/10 text-amber-400 flex items-center justify-center text-xl mb-4 group-hover:scale-110 group-hover:bg-amber-600 group-hover:text-white transition-all">
                <i className="fas fa-chart-pie" />
              </div>
              <h3 className="font-bold text-white text-base mb-1.5">Rekap Nilai & Analisis Butir</h3>
              <p className="text-slate-400 text-xs leading-relaxed">
                Penilaian otomatis instan, ekspor rekapan nilai lengkap per kelas ke format Excel, dan analisis daya pembeda soal.
              </p>
            </div>

            {/* Card 6: Multi Periode Ujian */}
            <div className="p-5 sm:p-6 rounded-2xl bg-gradient-to-b from-slate-900/80 to-slate-950/80 border border-white/10 hover:border-purple-500/40 transition-all group backdrop-blur-sm">
              <div className="w-12 h-12 rounded-xl bg-purple-500/10 text-purple-400 flex items-center justify-center text-xl mb-4 group-hover:scale-110 group-hover:bg-purple-600 group-hover:text-white transition-all">
                <i className="fas fa-layer-group" />
              </div>
              <h3 className="font-bold text-white text-base mb-1.5">Multi-Periode Semester</h3>
              <p className="text-slate-400 text-xs leading-relaxed">
                Mendukung STS Ganjil, SAS Semester, STS Genap, dan SAT Akhir Tahun dengan isolasi data aman tanpa risiko data terhapus.
              </p>
            </div>

          </div>
        </div>

        {/* Role Access Cards */}
        <div className="pt-14 sm:pt-20 space-y-6">
          <div className="text-center space-y-1 max-w-xl mx-auto">
            <h3 className="text-xl sm:text-2xl font-bold text-white">Akses Akun Sesuai Peran</h3>
            <p className="text-slate-400 text-xs">Pilih akses sesuai peran Anda di sekolah</p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
            <Link
              href="/login"
              className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 hover:border-blue-500/50 hover:bg-slate-800/80 transition-all text-center group"
            >
              <div className="w-10 h-10 mx-auto rounded-lg bg-blue-500/10 text-blue-400 flex items-center justify-center text-lg mb-2 group-hover:scale-110 transition-transform">
                <i className="fas fa-user-graduate" />
              </div>
              <p className="font-bold text-white text-xs sm:text-sm">Siswa</p>
              <p className="text-[11px] text-slate-400 mt-0.5">NIS & PIN Ujian</p>
            </Link>

            <Link
              href="/login"
              className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 hover:border-indigo-500/50 hover:bg-slate-800/80 transition-all text-center group"
            >
              <div className="w-10 h-10 mx-auto rounded-lg bg-indigo-500/10 text-indigo-400 flex items-center justify-center text-lg mb-2 group-hover:scale-110 transition-transform">
                <i className="fas fa-chalkboard-teacher" />
              </div>
              <p className="font-bold text-white text-xs sm:text-sm">Guru</p>
              <p className="text-[11px] text-slate-400 mt-0.5">NIP & Password</p>
            </Link>

            <Link
              href="/login"
              className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 hover:border-emerald-500/50 hover:bg-slate-800/80 transition-all text-center group"
            >
              <div className="w-10 h-10 mx-auto rounded-lg bg-emerald-500/10 text-emerald-400 flex items-center justify-center text-lg mb-2 group-hover:scale-110 transition-transform">
                <i className="fas fa-university" />
              </div>
              <p className="font-bold text-white text-xs sm:text-sm">Kepala Sekolah</p>
              <p className="text-[11px] text-slate-400 mt-0.5">NIP & Supervisi</p>
            </Link>

            <Link
              href="/login"
              className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 hover:border-amber-500/50 hover:bg-slate-800/80 transition-all text-center group"
            >
              <div className="w-10 h-10 mx-auto rounded-lg bg-amber-500/10 text-amber-400 flex items-center justify-center text-lg mb-2 group-hover:scale-110 transition-transform">
                <i className="fas fa-user-shield" />
              </div>
              <p className="font-bold text-white text-xs sm:text-sm">Admin</p>
              <p className="text-[11px] text-slate-400 mt-0.5">Pengaturan Sistem</p>
            </Link>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="relative z-10 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 border-t border-white/10 mt-12 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400">
        <div className="flex items-center gap-2">
          <img src="/icon-simutu.webp" alt="SIMUTU" className="w-5 h-5 object-contain" />
          <span className="font-semibold text-slate-300">SIMUTU</span>
          <span>—</span>
          <span>Sistem Manajemen Ujian Terpadu</span>
        </div>
        <p className="text-slate-500">
          © {new Date().getFullYear()} {appName} • All rights reserved.
        </p>
      </footer>
    </div>
  );
}
