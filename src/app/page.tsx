'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

export default function GetStartedPage() {
  const [timeStr, setTimeStr] = useState<string>('');
  const [dateStr, setDateStr] = useState<string>('');
  const [activeJenisUjian, setActiveJenisUjian] = useState<string>('Sumatif Akhir Tahun');
  const [appName, setAppName] = useState<string>('SMA NEGERI 1 SUMBERASIH');
  const [theme, setTheme] = useState<string>('default');
  const [bgDesktop, setBgDesktop] = useState<string>('');
  const [bgMobile, setBgMobile] = useState<string>('');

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

    // Fetch config for dynamic theme, exam type & school name
    fetch('/api/config')
      .then(res => res.json())
      .then(data => {
        if (data?.config) {
          if (data.config.active_jenis_ujian) {
            setActiveJenisUjian(data.config.active_jenis_ujian);
          }
          if (data.config.app_name) {
            setAppName(data.config.app_name);
          }
          if (data.config.get_started_theme) {
            setTheme(data.config.get_started_theme);
          }
          if (data.config.get_started_bg_desktop) {
            setBgDesktop(data.config.get_started_bg_desktop);
          }
          if (data.config.get_started_bg_mobile) {
            setBgMobile(data.config.get_started_bg_mobile);
          }
        }
      })
      .catch(() => {});

    return () => clearInterval(interval);
  }, []);

  // =========================================================================
  // TEMA PILIHAN (CUSTOM VISUAL THEME)
  // =========================================================================
  if (theme === 'custom') {
    const desktopImg = bgDesktop || bgMobile || '/fotosekolah.png';
    const mobileImg = bgMobile || bgDesktop || '/fotosekolah.png';

    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 selection:bg-blue-600 selection:text-white relative overflow-x-hidden font-sans flex flex-col justify-between">
        {/* Background Visual Custom untuk Desktop & Mobile */}
        <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden">
          {/* Gambar Desktop/Laptop */}
          <img
            src={desktopImg}
            alt="Tema Get Started Desktop"
            className="hidden sm:block w-full h-full object-cover object-center"
          />
          {/* Gambar Mobile/Smartphone */}
          <img
            src={mobileImg}
            alt="Tema Get Started Mobile"
            className="block sm:hidden w-full h-full object-cover object-center"
          />
          {/* Subtle dark gradient overlay agar teks dan tombol selalu terbaca tajam */}
          <div className="absolute inset-0 bg-gradient-to-b from-slate-950/80 via-slate-950/40 to-slate-950/90" />
        </div>

        {/* Navigation Header Full-Width */}
        <header className="w-full px-4 sm:px-8 lg:px-12 py-3 sm:py-4 flex items-center justify-between border-b border-white/15 backdrop-blur-md bg-slate-950/60 relative z-10 flex-shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
            <img
              src="/icon-simutu.webp"
              alt="Logo SIMUTU"
              className="w-8 h-8 sm:w-11 sm:h-11 object-contain drop-shadow-[0_4px_12px_rgba(37,99,235,0.5)] flex-shrink-0"
              onError={(e) => {
                e.currentTarget.src = '/icon-simutu.png';
              }}
            />
            <div className="min-w-0">
              <span className="font-extrabold text-base sm:text-xl tracking-tight text-white font-heading block leading-tight">
                SIMUTU
              </span>
              <p className="text-[10px] sm:text-[11px] text-slate-300 truncate hidden xs:block">{appName}</p>
            </div>
          </div>

          {/* Date, Time & Header Login Button */}
          <div className="flex items-center gap-2.5 sm:gap-6 flex-shrink-0">
            <div className="flex flex-col items-end text-right">
              <span className="text-[10px] sm:text-xs font-semibold text-slate-200 leading-tight">
                {dateStr || 'Memuat tanggal...'}
              </span>
              <span className="text-[11px] sm:text-xs font-mono font-bold text-cyan-400 leading-tight">
                {timeStr || '...'}
              </span>
            </div>

            <Link
              href="/login"
              className="hidden sm:inline-flex group relative items-center justify-center gap-1.5 sm:gap-2 px-4 sm:px-6 py-2 sm:py-2.5 min-h-[38px] sm:min-h-[44px] rounded-xl bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 text-white text-xs sm:text-sm font-bold shadow-xl shadow-blue-600/40 hover:shadow-blue-600/60 hover:scale-[1.02] active:scale-[0.98] transition-all ring-1 ring-white/30 touch-manipulation"
            >
              <span>Masuk</span>
              <i className="fas fa-arrow-right text-[10px] sm:text-xs transition-transform group-hover:translate-x-1" />
            </Link>
          </div>
        </header>

        {/* Floating Center Action Container */}
        <main className="flex-1 flex flex-col items-center justify-center max-w-4xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-6 relative z-10 text-center">
          <div className="p-6 sm:p-10 rounded-3xl bg-slate-950/75 border border-white/20 backdrop-blur-xl shadow-2xl space-y-5 max-w-xl w-full">
            
            {/* Logo & Badge */}
            <div className="flex flex-col items-center gap-2">
              <img
                src="/icon-simutu.webp"
                alt="Logo SIMUTU"
                className="w-16 h-16 sm:w-20 sm:h-20 object-contain drop-shadow-[0_8px_20px_rgba(37,99,235,0.6)]"
                onError={(e) => {
                  e.currentTarget.src = '/icon-simutu.png';
                }}
              />
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-400/40 backdrop-blur-sm">
                <i className="fas fa-layer-group text-xs" />
                <span>{activeJenisUjian}</span>
              </span>
            </div>

            {/* Title & School */}
            <div className="space-y-1">
              <h1 className="text-2xl sm:text-4xl font-black text-white tracking-tight font-heading">
                SIMUTU
              </h1>
              <p className="text-xs sm:text-sm font-semibold text-cyan-300">
                {appName}
              </p>
            </div>

            {/* Main Action Button */}
            <div className="pt-2">
              <Link
                href="/login"
                className="group relative inline-flex items-center justify-center gap-2.5 px-8 py-3.5 w-full rounded-2xl bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 text-white text-base font-extrabold shadow-xl shadow-blue-600/50 hover:shadow-blue-600/70 hover:scale-[1.02] active:scale-[0.98] transition-all ring-1 ring-white/30 touch-manipulation"
              >
                <span>Masuk ke Aplikasi</span>
                <i className="fas fa-arrow-right text-sm transition-transform group-hover:translate-x-1" />
              </Link>
            </div>

            {/* 4 Role Fast Links */}
            <div className="pt-4 border-t border-white/10 space-y-2">
              <p className="text-[11px] font-bold text-slate-400 tracking-wider uppercase">Akses Akun Sesuai Peran</p>
              <div className="grid grid-cols-4 gap-1.5 sm:gap-2.5">
                {[
                  { role: 'Administrator', icon: 'fa-user-shield', color: 'text-amber-400' },
                  { role: 'Kepala Sekolah', icon: 'fa-university', color: 'text-emerald-400' },
                  { role: 'Guru', icon: 'fa-chalkboard-teacher', color: 'text-indigo-400' },
                  { role: 'Siswa', icon: 'fa-user-graduate', color: 'text-blue-400' },
                ].map(r => (
                  <Link
                    key={r.role}
                    href="/login"
                    className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 transition-all flex flex-col items-center justify-center gap-1 min-w-0"
                  >
                    <i className={`fas ${r.icon} text-sm ${r.color}`} />
                    <span className="text-[9px] sm:text-[10px] font-semibold text-white truncate w-full">{r.role}</span>
                  </Link>
                ))}
              </div>
            </div>

          </div>
        </main>

        {/* Footer */}
        <footer className="w-full px-4 sm:px-8 lg:px-12 py-3 sm:py-4 border-t border-white/10 bg-slate-950/70 backdrop-blur-sm flex flex-col sm:flex-row items-center justify-between gap-2 text-center sm:text-left text-[11px] text-slate-400 relative z-10 flex-shrink-0">
          <div className="flex items-center justify-center sm:justify-start gap-2">
            <img src="/icon-simutu.webp" alt="SIMUTU" className="w-4 h-4 object-contain" />
            <span className="font-semibold text-slate-300">SIMUTU</span>
            <span>—</span>
            <span>Sistem Manajemen Ujian Terpadu</span>
          </div>
          <p className="text-slate-500 text-[10px] sm:text-xs">
            © {new Date().getFullYear()} {appName} • All rights reserved.
          </p>
        </footer>
      </div>
    );
  }

  // =========================================================================
  // TEMA DEFAULT (2 HALAMAN INTERAKTIF)
  // =========================================================================
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 selection:bg-blue-600 selection:text-white relative overflow-x-hidden font-sans">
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

      {/* ========================================================================= */}
      {/* HALAMAN 1: Header Navigasi, Hero Logo, Urutan Elemen & 4 Kartu Akses Role */}
      {/* ========================================================================= */}
      <div className="min-h-[100dvh] flex flex-col justify-between relative z-10">
        
        {/* Navigation Header (Edge-to-Edge Full Width on Laptop/Desktop) */}
        <header className="w-full px-4 sm:px-8 lg:px-12 py-3 sm:py-4 flex items-center justify-between border-b border-white/10 backdrop-blur-md bg-slate-950/75 flex-shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
            <img
              src="/icon-simutu.webp"
              alt="Logo SIMUTU"
              className="w-8 h-8 sm:w-11 sm:h-11 object-contain drop-shadow-[0_4px_12px_rgba(37,99,235,0.4)] flex-shrink-0 transition-transform hover:scale-105"
              onError={(e) => {
                e.currentTarget.src = '/icon-simutu.png';
              }}
            />
            <div className="min-w-0">
              <span className="font-extrabold text-base sm:text-xl tracking-tight text-white font-heading block leading-tight">
                SIMUTU
              </span>
              <p className="text-[10px] sm:text-[11px] text-slate-400 truncate hidden xs:block">Sistem Manajemen Ujian Terpadu</p>
            </div>
          </div>

          {/* Date, Time & Login Button (Desktop Header) */}
          <div className="flex items-center gap-2.5 sm:gap-6 flex-shrink-0">
            <div className="flex flex-col items-end text-right">
              <span className="text-[10px] sm:text-xs font-semibold text-slate-300 leading-tight">
                {dateStr || 'Memuat tanggal...'}
              </span>
              <span className="text-[11px] sm:text-xs font-mono font-bold text-cyan-400 leading-tight">
                {timeStr || '...'}
              </span>
            </div>

            {/* Tombol Masuk di Header untuk Tampilan Laptop / Desktop */}
            <Link
              href="/login"
              className="hidden sm:inline-flex group relative items-center justify-center gap-1.5 sm:gap-2 px-3.5 sm:px-5 py-2 sm:py-2.5 min-h-[38px] sm:min-h-[44px] rounded-xl bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 text-white text-xs sm:text-sm font-bold shadow-lg shadow-blue-600/30 hover:shadow-blue-600/50 hover:scale-[1.02] active:scale-[0.98] transition-all ring-1 ring-white/25 touch-manipulation"
            >
              <span>Masuk</span>
              <i className="fas fa-arrow-right text-[10px] sm:text-xs transition-transform group-hover:translate-x-1" />
            </Link>
          </div>
        </header>

        {/* Main Content Halaman 1 */}
        <div className="flex-1 flex flex-col justify-center max-w-5xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-3 sm:py-6">
          
          {/* 1. Logo Utama SIMUTU (Margin bawah 16px di mobile) */}
          <div className="flex justify-center items-center mb-4 sm:mb-6">
            <div className="relative flex items-center justify-center">
              <div className="absolute w-24 h-24 xs:w-28 xs:h-28 sm:w-36 sm:h-36 rounded-full bg-blue-500/30 blur-lg pointer-events-none" />
              <div className="absolute w-28 h-28 xs:w-32 xs:h-32 sm:w-40 sm:h-40 rounded-full border border-blue-400/20 pointer-events-none" />
              
              <div className="relative z-10 w-20 h-20 xs:w-24 xs:h-24 sm:w-32 sm:h-32 transition-transform duration-300 hover:scale-105 flex items-center justify-center">
                <img
                  src="/icon-simutu.webp"
                  alt="Logo Utama SIMUTU"
                  className="w-full h-full object-contain filter drop-shadow-[0_8px_20px_rgba(37,99,235,0.55)]"
                  onError={(e) => {
                    e.currentTarget.src = '/icon-simutu.png';
                  }}
                />
              </div>
            </div>
          </div>

          {/* 2 & 3. SMA NEGERI 1 SUMBERASIH & Sumatif Akhir Tahun (Setelah sumatif margin 16px di mobile) */}
          <div className="flex flex-col items-center gap-1.5 text-center mb-4 sm:mb-6">
            {/* 2. SMA NEGERI 1 SUMBERASIH */}
            <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs sm:text-sm font-bold bg-blue-500/15 text-blue-300 border border-blue-400/30 backdrop-blur-sm shadow-sm max-w-full">
              <span className="w-2 h-2 rounded-full bg-blue-400 animate-pulse flex-shrink-0" />
              <span className="truncate tracking-wide">{appName}</span>
            </span>
            
            {/* 3. Sumatif Akhir Tahun */}
            <span className="inline-flex items-center gap-1.5 px-3 py-0.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-semibold bg-amber-500/15 text-amber-300 border border-amber-400/30 backdrop-blur-sm shadow-sm max-w-full">
              <i className="fas fa-layer-group text-[10px] sm:text-xs flex-shrink-0" />
              <span className="truncate">{activeJenisUjian}</span>
            </span>
          </div>

          {/* 4 & 5. Judul SIMUTU & Sistem Manajemen Ujian Terpadu */}
          <div className="text-center space-y-1 sm:space-y-1.5 mb-2.5 sm:mb-3.5">
            {/* 4. SIMUTU */}
            <h1 className="text-3xl sm:text-5xl lg:text-6xl font-black tracking-tight text-white leading-none font-heading">
              SIMUTU
            </h1>
            {/* 5. Sistem Manajemen Ujian Terpadu */}
            <h2 className="text-lg xs:text-xl sm:text-2xl lg:text-3xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-blue-400 via-indigo-300 to-cyan-400 leading-snug">
              Sistem Manajemen Ujian Terpadu
            </h2>
          </div>

          {/* 6. Deskripsi (DIBESARKAN) */}
          <div className="text-center max-w-2xl mx-auto px-1 sm:px-2">
            <p className="text-slate-200 text-[13px] xs:text-sm sm:text-base leading-relaxed font-normal">
              Platform pelaksanaan dan evaluasi ujian online berbasis digital terintegrasi. Dirancang khusus untuk kemudahan siswa, transparansi guru, dan monitoring kepala sekolah secara realtime & aman.
            </p>
          </div>

          {/* KHUSUS TAMPILAN MOBILE: Tombol Masuk dengan Margin Atas & Bawah 30px */}
          <div className="flex sm:hidden justify-center my-[30px]">
            <Link
              href="/login"
              className="group relative inline-flex items-center justify-center gap-2 px-8 py-3 w-full max-w-xs rounded-2xl bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 text-white text-sm font-bold shadow-xl shadow-blue-600/40 hover:shadow-blue-600/60 active:scale-[0.98] transition-all ring-1 ring-white/25 touch-manipulation text-center"
            >
              <span>Masuk ke Aplikasi</span>
              <i className="fas fa-arrow-right text-xs transition-transform group-hover:translate-x-1" />
            </Link>
          </div>

          {/* 7. 4 Kartu Akses Sesuai Peran */}
          <div className="space-y-2 sm:space-y-3 sm:mt-6">
            <div className="text-center">
              <h3 className="text-xs sm:text-sm font-bold text-white tracking-wide">Akses Akun Sesuai Peran</h3>
            </div>

            <div className="grid grid-cols-4 gap-2 sm:gap-4">
              <Link
                href="/login"
                className="py-2.5 px-1 xs:py-3.5 xs:px-2 sm:p-5 rounded-xl sm:rounded-2xl bg-slate-900/60 border border-slate-800 hover:border-amber-500/50 hover:bg-slate-800/80 transition-all text-center group touch-manipulation flex flex-col items-center justify-center min-w-0 shadow-sm"
              >
                <div className="w-8 h-8 xs:w-10 xs:h-10 sm:w-12 sm:h-12 mx-auto rounded-xl bg-amber-500/10 text-amber-400 flex items-center justify-center text-sm sm:text-lg mb-1 sm:mb-2 group-hover:scale-110 group-hover:bg-amber-500 group-hover:text-slate-950 transition-all flex-shrink-0">
                  <i className="fas fa-user-shield" />
                </div>
                <p className="font-bold text-white text-[10px] xs:text-[11px] sm:text-sm truncate w-full text-center">Administrator</p>
              </Link>

              <Link
                href="/login"
                className="py-2.5 px-1 xs:py-3.5 xs:px-2 sm:p-5 rounded-xl sm:rounded-2xl bg-slate-900/60 border border-slate-800 hover:border-emerald-500/50 hover:bg-slate-800/80 transition-all text-center group touch-manipulation flex flex-col items-center justify-center min-w-0 shadow-sm"
              >
                <div className="w-8 h-8 xs:w-10 xs:h-10 sm:w-12 sm:h-12 mx-auto rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center text-sm sm:text-lg mb-1 sm:mb-2 group-hover:scale-110 group-hover:bg-emerald-500 group-hover:text-slate-950 transition-all flex-shrink-0">
                  <i className="fas fa-university" />
                </div>
                <p className="font-bold text-white text-[10px] xs:text-[11px] sm:text-sm truncate w-full text-center">Kepala Sekolah</p>
              </Link>

              <Link
                href="/login"
                className="py-2.5 px-1 xs:py-3.5 xs:px-2 sm:p-5 rounded-xl sm:rounded-2xl bg-slate-900/60 border border-slate-800 hover:border-indigo-500/50 hover:bg-slate-800/80 transition-all text-center group touch-manipulation flex flex-col items-center justify-center min-w-0 shadow-sm"
              >
                <div className="w-8 h-8 xs:w-10 xs:h-10 sm:w-12 sm:h-12 mx-auto rounded-xl bg-indigo-500/10 text-indigo-400 flex items-center justify-center text-sm sm:text-lg mb-1 sm:mb-2 group-hover:scale-110 group-hover:bg-indigo-500 group-hover:text-white transition-all flex-shrink-0">
                  <i className="fas fa-chalkboard-teacher" />
                </div>
                <p className="font-bold text-white text-[10px] xs:text-[11px] sm:text-sm truncate w-full text-center">Guru</p>
              </Link>

              <Link
                href="/login"
                className="py-2.5 px-1 xs:py-3.5 xs:px-2 sm:p-5 rounded-xl sm:rounded-2xl bg-slate-900/60 border border-slate-800 hover:border-blue-500/50 hover:bg-slate-800/80 transition-all text-center group touch-manipulation flex flex-col items-center justify-center min-w-0 shadow-sm"
              >
                <div className="w-8 h-8 xs:w-10 xs:h-10 sm:w-12 sm:h-12 mx-auto rounded-xl bg-blue-500/10 text-blue-400 flex items-center justify-center text-sm sm:text-lg mb-1 sm:mb-2 group-hover:scale-110 group-hover:bg-blue-600 group-hover:text-white transition-all flex-shrink-0">
                  <i className="fas fa-user-graduate" />
                </div>
                <p className="font-bold text-white text-[10px] xs:text-[11px] sm:text-sm truncate w-full text-center">Siswa</p>
              </Link>
            </div>
          </div>

        </div>

        {/* Scroll Indicator ke Halaman 2 */}
        <div className="flex justify-center pb-2.5 pt-1 flex-shrink-0">
          <a
            href="#fitur"
            className="flex items-center gap-1.5 text-[10px] sm:text-xs font-semibold text-slate-400 hover:text-cyan-300 transition-colors animate-bounce px-3 py-1 rounded-full bg-slate-900/60 border border-white/10 backdrop-blur-sm"
          >
            <span>Fitur Unggulan</span>
            <i className="fas fa-chevron-down text-[8px] sm:text-[10px]" />
          </a>
        </div>

      </div>

      {/* ========================================================================= */}
      {/* HALAMAN 2: Fitur Unggulan SIMUTU (Bento Grid) & Footer Full-Width         */}
      {/* ========================================================================= */}
      <div id="fitur" className="min-h-[100dvh] flex flex-col justify-between relative z-10 border-t border-white/10 bg-slate-950/80 backdrop-blur-sm">
        
        <main className="flex-1 max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-14 w-full space-y-6 sm:space-y-8 flex flex-col justify-center">
          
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

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-5">
            
            {/* Card 1: Keamanan & Anti-Curang */}
            <div className="p-4 sm:p-5 rounded-xl sm:rounded-2xl bg-gradient-to-b from-slate-900/80 to-slate-950/80 border border-white/10 hover:border-blue-500/40 transition-all group backdrop-blur-sm">
              <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-blue-500/10 text-blue-400 flex items-center justify-center text-base sm:text-lg mb-2.5 sm:mb-3 group-hover:scale-110 group-hover:bg-blue-600 group-hover:text-white transition-all">
                <i className="fas fa-shield-halved" />
              </div>
              <h3 className="font-bold text-white text-sm sm:text-base mb-1">Proteksi & Anti-Kecurangan</h3>
              <p className="text-slate-400 text-xs leading-relaxed">
                Mode layar penuh otomatis (fullscreen enforcement), deteksi perpindahan tab/aplikasi, serta audit log pelanggaran realtime.
              </p>
            </div>

            {/* Card 2: PIN Dinamis 6 Digit */}
            <div className="p-4 sm:p-5 rounded-xl sm:rounded-2xl bg-gradient-to-b from-slate-900/80 to-slate-950/80 border border-white/10 hover:border-indigo-500/40 transition-all group backdrop-blur-sm">
              <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-indigo-500/10 text-indigo-400 flex items-center justify-center text-base sm:text-lg mb-2.5 sm:mb-3 group-hover:scale-110 group-hover:bg-indigo-600 group-hover:text-white transition-all">
                <i className="fas fa-clock-rotate-left" />
              </div>
              <h3 className="font-bold text-white text-sm sm:text-base mb-1">PIN Dinamis 6 Digit</h3>
              <p className="text-slate-400 text-xs leading-relaxed">
                Token ujian yang otomatis berubah secara berkala dengan sinkronisasi waktu server WIB, mencegah kebocoran sesi ujian.
              </p>
            </div>

            {/* Card 3: 5 Model Soal Lengkap */}
            <div className="p-4 sm:p-5 rounded-xl sm:rounded-2xl bg-gradient-to-b from-slate-900/80 to-slate-950/80 border border-white/10 hover:border-cyan-500/40 transition-all group backdrop-blur-sm">
              <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-cyan-500/10 text-cyan-400 flex items-center justify-center text-base sm:text-lg mb-2.5 sm:mb-3 group-hover:scale-110 group-hover:bg-cyan-600 group-hover:text-white transition-all">
                <i className="fas fa-file-signature" />
              </div>
              <h3 className="font-bold text-white text-sm sm:text-base mb-1">5 Bentuk Soal Interaktif</h3>
              <p className="text-slate-400 text-xs leading-relaxed">
                Mendukung Pilihan Ganda, PG Kompleks, Benar/Salah, Menjodohkan, dan Esai lengkap dengan import soal Microsoft Word instan.
              </p>
            </div>

            {/* Card 4: Monitoring Siswa Paralel */}
            <div className="p-4 sm:p-5 rounded-xl sm:rounded-2xl bg-gradient-to-b from-slate-900/80 to-slate-950/80 border border-white/10 hover:border-emerald-500/40 transition-all group backdrop-blur-sm">
              <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center text-base sm:text-lg mb-2.5 sm:mb-3 group-hover:scale-110 group-hover:bg-emerald-600 group-hover:text-white transition-all">
                <i className="fas fa-satellite-dish" />
              </div>
              <h3 className="font-bold text-white text-sm sm:text-base mb-1">Monitor Ujian Multi-Ruang</h3>
              <p className="text-slate-400 text-xs leading-relaxed">
                Pantau progres pengerjaan seluruh siswa, status login, waktu tersisa, dan tindakan paksa submit / reset ujian dalam 1 dasbor.
              </p>
            </div>

            {/* Card 5: Analisis & Rekap Excel */}
            <div className="p-4 sm:p-5 rounded-xl sm:rounded-2xl bg-gradient-to-b from-slate-900/80 to-slate-950/80 border border-white/10 hover:border-amber-500/40 transition-all group backdrop-blur-sm">
              <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-amber-500/10 text-amber-400 flex items-center justify-center text-base sm:text-lg mb-2.5 sm:mb-3 group-hover:scale-110 group-hover:bg-amber-600 group-hover:text-white transition-all">
                <i className="fas fa-chart-pie" />
              </div>
              <h3 className="font-bold text-white text-sm sm:text-base mb-1">Rekap Nilai & Analisis Butir</h3>
              <p className="text-slate-400 text-xs leading-relaxed">
                Penilaian otomatis instan, ekspor rekapan nilai lengkap per kelas ke format Excel, dan analisis daya pembeda soal.
              </p>
            </div>

            {/* Card 6: Multi Periode Ujian */}
            <div className="p-4 sm:p-5 rounded-xl sm:rounded-2xl bg-gradient-to-b from-slate-900/80 to-slate-950/80 border border-white/10 hover:border-purple-500/40 transition-all group backdrop-blur-sm">
              <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-purple-500/10 text-purple-400 flex items-center justify-center text-base sm:text-lg mb-2.5 sm:mb-3 group-hover:scale-110 group-hover:bg-purple-600 group-hover:text-white transition-all">
                <i className="fas fa-layer-group" />
              </div>
              <h3 className="font-bold text-white text-sm sm:text-base mb-1">Multi-Periode Semester</h3>
              <p className="text-slate-400 text-xs leading-relaxed">
                Mendukung STS Ganjil, SAS Semester, STS Genap, dan SAT Akhir Tahun dengan isolasi data aman tanpa risiko data terhapus.
              </p>
            </div>

          </div>
        </main>

        {/* Footer (Edge-to-Edge Full Width) */}
        <footer className="w-full px-4 sm:px-8 lg:px-12 py-4 sm:py-6 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-2 sm:gap-3 text-center sm:text-left text-[11px] sm:text-xs text-slate-400 flex-shrink-0">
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
    </div>
  );
}
