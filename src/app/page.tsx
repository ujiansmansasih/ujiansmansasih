'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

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
      <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden">
        <div className="absolute top-[-10%] left-[-10%] w-[70vw] sm:w-[50vw] h-[70vw] sm:h-[50vw] rounded-full bg-blue-600/15 blur-[100px] sm:blur-[130px]" />
        <div className="absolute top-[30%] right-[-10%] w-[65vw] sm:w-[45vw] h-[65vw] sm:h-[45vw] rounded-full bg-indigo-600/15 blur-[100px] sm:blur-[140px]" />
        <div className="absolute bottom-[-10%] left-[10%] w-[80vw] sm:w-[60vw] h-[60vw] sm:h-[40vw] rounded-full bg-cyan-600/10 blur-[100px] sm:blur-[130px]" />
        <div 
          className="absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage: `radial-gradient(rgba(255, 255, 255, 0.8) 1px, transparent 1px)`,
            backgroundSize: '28px 28px'
          }}
        />
      </div>

      {/* Navigation Header */}
      <header className="relative z-10 w-full max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 py-3.5 sm:py-5 flex items-center justify-between border-b border-white/10 backdrop-blur-md bg-slate-950/50">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src="/icon-simutu.webp"
            alt="Logo SIMUTU"
            className="w-9 h-9 sm:w-11 sm:h-11 object-contain drop-shadow-[0_4px_12px_rgba(37,99,235,0.4)] flex-shrink-0 transition-transform hover:scale-105"
            onError={(e) => {
              e.currentTarget.src = '/icon-simutu.png';
            }}
          />
          <div className="min-w-0">
            <span className="font-extrabold text-base sm:text-xl tracking-tight text-white font-heading">
              SIMUTU
            </span>
            <p className="text-[10px] sm:text-[11px] text-slate-400 truncate hidden xs:block">Sistem Manajemen Ujian Terpadu</p>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-4 flex-shrink-0">
          <div className="hidden md:flex flex-col items-end text-right">
            <span className="text-xs font-semibold text-slate-300">{dateStr || 'Memuat tanggal...'}</span>
            <span className="text-[11px] font-mono text-cyan-400">{timeStr || '...'}</span>
          </div>

          <Link
            href="/login"
            className="group relative inline-flex items-center justify-center gap-1.5 sm:gap-2 px-3.5 sm:px-5 py-2 sm:py-2.5 min-h-[40px] sm:min-h-[44px] rounded-xl bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 text-white text-xs sm:text-sm font-bold shadow-lg shadow-blue-600/30 hover:shadow-blue-600/50 hover:scale-[1.02] active:scale-[0.98] transition-all ring-1 ring-white/25 touch-manipulation"
          >
            <span>Masuk</span>
            <i className="fas fa-arrow-right text-[10px] sm:text-xs transition-transform group-hover:translate-x-1" />
          </Link>
        </div>
      </header>

      {/* Main Hero Section (Centered with Floating Glowing Embossed Logo at the Top) */}
      <main className="relative z-10 flex-1 flex flex-col justify-center max-w-5xl mx-auto px-3.5 sm:px-6 lg:px-8 py-8 sm:py-16">
        
        {/* Floating Glowing Embossed Logo at the Very Top */}
        <div className="flex justify-center items-center mb-6 sm:mb-8">
          <div className="relative flex items-center justify-center">
            {/* Ambient Multi-Layer Radial Glow Rings */}
            <div className="absolute w-36 h-36 sm:w-48 sm:h-48 rounded-full bg-gradient-to-tr from-blue-600/35 via-cyan-400/25 to-indigo-600/30 blur-2xl animate-pulse pointer-events-none" />
            <div className="absolute w-44 h-44 sm:w-56 sm:h-56 rounded-full border border-blue-500/20 animate-spin pointer-events-none" style={{ animationDuration: '30s' }} />
            <div className="absolute w-52 h-52 sm:w-64 sm:h-64 rounded-full border border-dashed border-cyan-400/15 animate-spin pointer-events-none" style={{ animationDuration: '45s', animationDirection: 'reverse' }} />
            
            {/* 3D Embossed Floating Logo (No Card Container) */}
            <div className="relative z-10 w-28 h-28 sm:w-36 sm:h-36 md:w-40 md:h-40 transition-transform duration-300 hover:scale-110 flex items-center justify-center">
              <img
                src="/icon-simutu.webp"
                alt="Logo Utama SIMUTU"
                className="w-full h-full object-contain filter drop-shadow-[0_15px_30px_rgba(37,99,235,0.55)] drop-shadow-[0_0_25px_rgba(56,189,248,0.45)]"
                onError={(e) => {
                  e.currentTarget.src = '/icon-simutu.png';
                }}
              />
            </div>
          </div>
        </div>

        {/* Central Headline & Badges */}
        <div className="space-y-4 sm:space-y-6 text-center max-w-3xl mx-auto">
          {/* School & Active Exam Badge */}
          <div className="inline-flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] sm:text-xs font-semibold bg-blue-500/10 text-blue-300 border border-blue-500/30 backdrop-blur-sm shadow-sm max-w-full truncate">
              <span className="w-2 h-2 rounded-full bg-blue-400 animate-pulse flex-shrink-0" />
              <span className="truncate">{appName}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold bg-amber-500/10 text-amber-300 border border-amber-500/30 backdrop-blur-sm max-w-full truncate">
              <i className="fas fa-layer-group text-[10px] sm:text-[11px] flex-shrink-0" />
              <span className="truncate">{activeJenisUjian}</span>
            </span>
          </div>

          {/* Main Title */}
          <div className="space-y-2">
            <h1 className="text-3xl sm:text-5xl lg:text-6xl font-black tracking-tight text-white leading-[1.15] sm:leading-[1.1] font-heading">
              SIMUTU
              <span className="block text-transparent bg-clip-text bg-gradient-to-r from-blue-400 via-indigo-300 to-cyan-400 text-xl sm:text-3xl lg:text-4xl font-extrabold mt-1 sm:mt-2">
                Sistem Manajemen Ujian Terpadu
              </span>
            </h1>
            <p className="text-slate-300 text-xs sm:text-sm lg:text-base max-w-2xl mx-auto leading-relaxed font-normal pt-1">
              Platform pelaksanaan dan evaluasi ujian online berbasis digital terintegrasi. Dirancang khusus untuk kemudahan siswa, transparansi guru, dan monitoring kepala sekolah secara realtime & aman.
            </p>
          </div>
        </div>

        {/* Role Access Cards */}
        <div className="pt-10 sm:pt-14 space-y-4 sm:space-y-5">
          <div className="text-center space-y-1 max-w-xl mx-auto px-2">
            <h3 className="text-lg sm:text-2xl font-bold text-white">Akses Akun Sesuai Peran</h3>
            <p className="text-slate-400 text-xs">Pilih akses sesuai peran Anda di sekolah</p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-4">
            <Link
              href="/login"
              className="p-3.5 sm:p-5 rounded-xl sm:rounded-2xl bg-slate-900/60 border border-slate-800 hover:border-amber-500/50 hover:bg-slate-800/80 transition-all text-center group touch-manipulation min-h-[44px] flex flex-col items-center justify-center"
            >
              <div className="w-10 h-10 sm:w-11 sm:h-11 mx-auto rounded-xl bg-amber-500/10 text-amber-400 flex items-center justify-center text-base sm:text-lg mb-2 group-hover:scale-110 group-hover:bg-amber-500 group-hover:text-slate-950 transition-all">
                <i className="fas fa-user-shield" />
              </div>
              <p className="font-bold text-white text-xs sm:text-sm">Administrator</p>
            </Link>

            <Link
              href="/login"
              className="p-3.5 sm:p-5 rounded-xl sm:rounded-2xl bg-slate-900/60 border border-slate-800 hover:border-emerald-500/50 hover:bg-slate-800/80 transition-all text-center group touch-manipulation min-h-[44px] flex flex-col items-center justify-center"
            >
              <div className="w-10 h-10 sm:w-11 sm:h-11 mx-auto rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center text-base sm:text-lg mb-2 group-hover:scale-110 group-hover:bg-emerald-500 group-hover:text-slate-950 transition-all">
                <i className="fas fa-university" />
              </div>
              <p className="font-bold text-white text-xs sm:text-sm">Kepala Sekolah</p>
            </Link>

            <Link
              href="/login"
              className="p-3.5 sm:p-5 rounded-xl sm:rounded-2xl bg-slate-900/60 border border-slate-800 hover:border-indigo-500/50 hover:bg-slate-800/80 transition-all text-center group touch-manipulation min-h-[44px] flex flex-col items-center justify-center"
            >
              <div className="w-10 h-10 sm:w-11 sm:h-11 mx-auto rounded-xl bg-indigo-500/10 text-indigo-400 flex items-center justify-center text-base sm:text-lg mb-2 group-hover:scale-110 group-hover:bg-indigo-500 group-hover:text-white transition-all">
                <i className="fas fa-chalkboard-teacher" />
              </div>
              <p className="font-bold text-white text-xs sm:text-sm">Guru</p>
            </Link>

            <Link
              href="/login"
              className="p-3.5 sm:p-5 rounded-xl sm:rounded-2xl bg-slate-900/60 border border-slate-800 hover:border-blue-500/50 hover:bg-slate-800/80 transition-all text-center group touch-manipulation min-h-[44px] flex flex-col items-center justify-center"
            >
              <div className="w-10 h-10 sm:w-11 sm:h-11 mx-auto rounded-xl bg-blue-500/10 text-blue-400 flex items-center justify-center text-base sm:text-lg mb-2 group-hover:scale-110 group-hover:bg-blue-600 group-hover:text-white transition-all">
                <i className="fas fa-user-graduate" />
              </div>
              <p className="font-bold text-white text-xs sm:text-sm">Siswa</p>
            </Link>
          </div>
        </div>

        {/* Feature Bento Grid Section */}
        <div id="fitur" className="pt-12 sm:pt-20 space-y-6 sm:space-y-8">
          <div className="text-center space-y-1.5 sm:space-y-2 max-w-2xl mx-auto px-2">
            <span className="text-[10px] sm:text-xs font-bold uppercase tracking-widest text-blue-400 bg-blue-500/10 px-2.5 sm:px-3 py-1 rounded-full border border-blue-500/20">
              Keunggulan Aplikasi
            </span>
            <h2 className="text-xl sm:text-3xl font-extrabold text-white font-heading">
              Fitur Unggulan SIMUTU
            </h2>
            <p className="text-slate-400 text-xs sm:text-sm">
              Semua kebutuhan operasional asesmen digital sekolah dalam satu pintu yang terintegrasi.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-6">
            
            {/* Card 1: Keamanan & Anti-Curang */}
            <div className="p-4 sm:p-6 rounded-xl sm:rounded-2xl bg-gradient-to-b from-slate-900/80 to-slate-950/80 border border-white/10 hover:border-blue-500/40 transition-all group backdrop-blur-sm">
              <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-blue-500/10 text-blue-400 flex items-center justify-center text-lg sm:text-xl mb-3 sm:mb-4 group-hover:scale-110 group-hover:bg-blue-600 group-hover:text-white transition-all">
                <i className="fas fa-shield-halved" />
              </div>
              <h3 className="font-bold text-white text-sm sm:text-base mb-1">Proteksi & Anti-Kecurangan</h3>
              <p className="text-slate-400 text-xs leading-relaxed">
                Mode layar penuh otomatis (fullscreen enforcement), deteksi perpindahan tab/aplikasi, serta audit log pelanggaran realtime.
              </p>
            </div>

            {/* Card 2: PIN Dinamis 6 Digit */}
            <div className="p-4 sm:p-6 rounded-xl sm:rounded-2xl bg-gradient-to-b from-slate-900/80 to-slate-950/80 border border-white/10 hover:border-indigo-500/40 transition-all group backdrop-blur-sm">
              <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-indigo-500/10 text-indigo-400 flex items-center justify-center text-lg sm:text-xl mb-3 sm:mb-4 group-hover:scale-110 group-hover:bg-indigo-600 group-hover:text-white transition-all">
                <i className="fas fa-clock-rotate-left" />
              </div>
              <h3 className="font-bold text-white text-sm sm:text-base mb-1">PIN Dinamis 6 Digit</h3>
              <p className="text-slate-400 text-xs leading-relaxed">
                Token ujian yang otomatis berubah secara berkala dengan sinkronisasi waktu server WIB, mencegah kebocoran sesi ujian.
              </p>
            </div>

            {/* Card 3: 5 Model Soal Lengkap */}
            <div className="p-4 sm:p-6 rounded-xl sm:rounded-2xl bg-gradient-to-b from-slate-900/80 to-slate-950/80 border border-white/10 hover:border-cyan-500/40 transition-all group backdrop-blur-sm">
              <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-cyan-500/10 text-cyan-400 flex items-center justify-center text-lg sm:text-xl mb-3 sm:mb-4 group-hover:scale-110 group-hover:bg-cyan-600 group-hover:text-white transition-all">
                <i className="fas fa-file-signature" />
              </div>
              <h3 className="font-bold text-white text-sm sm:text-base mb-1">5 Bentuk Soal Interaktif</h3>
              <p className="text-slate-400 text-xs leading-relaxed">
                Mendukung Pilihan Ganda, PG Kompleks, Benar/Salah, Menjodohkan, dan Esai lengkap dengan import soal Microsoft Word instan.
              </p>
            </div>

            {/* Card 4: Monitoring Siswa Paralel */}
            <div className="p-4 sm:p-6 rounded-xl sm:rounded-2xl bg-gradient-to-b from-slate-900/80 to-slate-950/80 border border-white/10 hover:border-emerald-500/40 transition-all group backdrop-blur-sm">
              <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center text-lg sm:text-xl mb-3 sm:mb-4 group-hover:scale-110 group-hover:bg-emerald-600 group-hover:text-white transition-all">
                <i className="fas fa-satellite-dish" />
              </div>
              <h3 className="font-bold text-white text-sm sm:text-base mb-1">Monitor Ujian Multi-Ruang</h3>
              <p className="text-slate-400 text-xs leading-relaxed">
                Pantau progres pengerjaan seluruh siswa, status login, waktu tersisa, dan tindakan paksa submit / reset ujian dalam 1 dasbor.
              </p>
            </div>

            {/* Card 5: Analisis & Rekap Excel */}
            <div className="p-4 sm:p-6 rounded-xl sm:rounded-2xl bg-gradient-to-b from-slate-900/80 to-slate-950/80 border border-white/10 hover:border-amber-500/40 transition-all group backdrop-blur-sm">
              <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-amber-500/10 text-amber-400 flex items-center justify-center text-lg sm:text-xl mb-3 sm:mb-4 group-hover:scale-110 group-hover:bg-amber-600 group-hover:text-white transition-all">
                <i className="fas fa-chart-pie" />
              </div>
              <h3 className="font-bold text-white text-sm sm:text-base mb-1">Rekap Nilai & Analisis Butir</h3>
              <p className="text-slate-400 text-xs leading-relaxed">
                Penilaian otomatis instan, ekspor rekapan nilai lengkap per kelas ke format Excel, dan analisis daya pembeda soal.
              </p>
            </div>

            {/* Card 6: Multi Periode Ujian */}
            <div className="p-4 sm:p-6 rounded-xl sm:rounded-2xl bg-gradient-to-b from-slate-900/80 to-slate-950/80 border border-white/10 hover:border-purple-500/40 transition-all group backdrop-blur-sm">
              <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-purple-500/10 text-purple-400 flex items-center justify-center text-lg sm:text-xl mb-3 sm:mb-4 group-hover:scale-110 group-hover:bg-purple-600 group-hover:text-white transition-all">
                <i className="fas fa-layer-group" />
              </div>
              <h3 className="font-bold text-white text-sm sm:text-base mb-1">Multi-Periode Semester</h3>
              <p className="text-slate-400 text-xs leading-relaxed">
                Mendukung STS Ganjil, SAS Semester, STS Genap, dan SAT Akhir Tahun dengan isolasi data aman tanpa risiko data terhapus.
              </p>
            </div>

          </div>
        </div>

      </main>

      {/* Footer */}
      <footer className="relative z-10 w-full max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 py-5 sm:py-6 border-t border-white/10 mt-10 sm:mt-12 flex flex-col sm:flex-row items-center justify-between gap-2.5 sm:gap-3 text-center sm:text-left text-[11px] sm:text-xs text-slate-400">
        <div className="flex items-center justify-center sm:justify-start gap-2 flex-wrap">
          <img src="/icon-simutu.webp" alt="SIMUTU" className="w-4 h-4 sm:w-5 sm:h-5 object-contain" />
          <span className="font-semibold text-slate-300">SIMUTU</span>
          <span className="hidden xs:inline">—</span>
          <span className="hidden xs:inline">Sistem Manajemen Ujian Terpadu</span>
        </div>
        <p className="text-slate-500 text-[10px] sm:text-xs">
          © {new Date().getFullYear()} {appName} • All rights reserved.
        </p>
      </footer>
    </div>
  );
}
