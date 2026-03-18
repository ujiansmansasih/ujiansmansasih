'use client';
// src/app/login/page.tsx

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';

interface AppConfig {
  app_name: string;
  app_subtitle: string;
  app_logo: string;
  app_background: string;
}

export default function LoginPage() {
  const router = useRouter();
  const [config, setConfig] = useState<AppConfig>({
    app_name: 'SMA NEGERI 1 SUMBERASIH',
    app_subtitle: 'Ujian Online Sekolah Terintegrasi',
    app_logo: '/logosekolah.png',
    app_background: '/fotosekolah.png',
  });

  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // State popup PIN
  const [showPinModal, setShowPinModal] = useState(false);
  const [pin, setPin] = useState('');
  const [pinLoading, setPinLoading] = useState(false);
  const [pinError, setPinError] = useState('');

  useEffect(() => {
    // Cek session dulu
    const session = sessionStorage.getItem('ujianSession');
    if (session) {
      const s = JSON.parse(session);
      if (s.role === 'Siswa') router.replace('/exam');
      else router.replace('/dashboard');
      return;
    }

    // Update hanya teks (nama & subtitle) dari API — bukan gambar
    // Gambar sudah di-set dari file lokal, tidak perlu di-override
    fetch('/api/config')
      .then(r => r.json())
      .then(d => {
        if (d.config) {
          setConfig(c => ({
            ...c,
            app_name: d.config.app_name || c.app_name,
            app_subtitle: d.config.app_subtitle || c.app_subtitle,
            // Logo & background TIDAK di-override agar tidak kedip
          }));
        }
      })
      .catch(() => {});
  }, [router]);

  // Step 1: klik Masuk — cek user dulu tanpa PIN
  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (!userId.trim() || !password.trim()) {
      setError('User ID dan Password wajib diisi.');
      return;
    }

    setLoading(true);

    try {
      // Cek role user dulu sebelum minta PIN
      const res = await fetch('/api/auth/check-role', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: userId.trim(), password: password.trim() }),
      });
      const data = await res.json();

      if (!data.success) {
        setError(data.message || 'User ID atau Password salah.');
        setLoading(false);
        return;
      }

      if (data.role === 'Siswa') {
        // Siswa → tampilkan popup PIN
        setLoading(false);
        setPin('');
        setPinError('');
        setShowPinModal(true);
      } else {
        // Admin / Guru → langsung login tanpa PIN
        await doLogin(false, '');
      }
    } catch {
      setError('Terjadi kesalahan koneksi.');
      setLoading(false);
    }
  }

  // Step 2: submit PIN (khusus siswa)
  async function handlePinSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPinError('');

    if (!pin.trim()) {
      setPinError('PIN wajib diisi.');
      return;
    }

    setPinLoading(true);
    await doLogin(false, pin.trim());
    setPinLoading(false);
  }

  // Fungsi login utama
  async function doLogin(isAdminLogin: boolean, pinValue: string) {
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: userId.trim(),
          password: password.trim(),
          pin: pinValue,
          isAdminLogin,
        }),
      });
      const data = await res.json();

      if (!data.success) {
        if (showPinModal) {
          setPinError(data.message || 'PIN salah atau ujian tidak aktif.');
        } else {
          setError(data.message || 'Login gagal.');
        }
        setLoading(false);
        return;
      }

      sessionStorage.setItem('ujianSession', JSON.stringify(data));

      if (data.role === 'Siswa') {
        setShowPinModal(false);
        if (data.viewResultsOnly) router.replace('/exam/result');
        else router.replace('/exam');
      } else {
        router.replace('/dashboard');
      }
    } catch {
      if (showPinModal) {
        setPinError('Terjadi kesalahan koneksi.');
      } else {
        setError('Terjadi kesalahan koneksi.');
      }
      setLoading(false);
    }
  }

  return (
    <div
      className="min-h-screen flex items-center justify-center p-4 relative"
      style={{ backgroundColor: '#0f172a' }}
    >
      {/* Background */}
      <div
        className="absolute inset-0 bg-cover bg-center opacity-50"
        style={{ backgroundImage: `url(${config.app_background})` }}
      />
      <div className="absolute inset-0 bg-gradient-to-br from-blue-950/50 via-slate-900/40 to-blue-950/50" />

      {/* Card Login */}
      <div className="relative z-10 w-full max-w-md fade-in">
        <div className="rounded-3xl p-8 shadow-2xl" style={{
          background: 'rgba(255,255,255,0.25)',
          backdropFilter: 'blur(20px)',
          border: '1px solid rgba(255,255,255,0.4)',
        }}>

          {/* Logo & Judul */}
          <div className="text-center mb-8">
            <div className="flex justify-center mb-4">
              <div className="w-20 h-20 rounded-2xl bg-white shadow-lg flex items-center justify-center overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={config.app_logo} alt="Logo" className="w-16 h-16 object-contain" />
              </div>
            </div>
            <h1 className="text-lg font-bold text-slate-800 font-heading">{config.app_name}</h1>
            <p className="text-white text-sm mt-1 font-medium">{config.app_subtitle}</p>
          </div>

          {/* Error */}
          {error && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl flex items-center gap-2 text-red-600 text-sm">
              <i className="fas fa-exclamation-circle flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Form Login */}
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-2">
                <i className="fas fa-id-card mr-2 text-blue-500" />ID Pengguna
              </label>
              <input
                type="text"
                value={userId}
                onChange={e => setUserId(e.target.value)}
                placeholder="Contoh: SIS001 / ADM001"
                className="input-modern"
                required
                autoComplete="username"
                style={{ userSelect: 'text' } as React.CSSProperties}
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-2">
                <i className="fas fa-lock mr-2 text-blue-500" />Password
              </label>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Masukkan password"
                  className="input-modern pr-10"
                  required
                  autoComplete="current-password"
                  style={{ userSelect: 'text' } as React.CSSProperties}
                />
                <button
                  type="button"
                  onClick={() => setShowPass(v => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <i className={`fas fa-${showPass ? 'eye-slash' : 'eye'}`} />
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full btn-primary py-3 rounded-xl text-base disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {loading ? (
                <><i className="fas fa-circle-notch fa-spin" /><span>Memproses...</span></>
              ) : (
                <><i className="fas fa-sign-in-alt" /><span>Masuk</span></>
              )}
            </button>
          </form>

          <div className="cbt-secure-badge mt-6">
            <i className="fas fa-shield-halved" />
            <span>CBT SECURE • SISTEM UJIAN TERENKRIPSI</span>
          </div>
        </div>
      </div>

      {/* ── Popup PIN (khusus Siswa) ── */}
      {showPinModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/60"
            onClick={() => { setShowPinModal(false); setPinError(''); }}
          />
          <div className="relative bg-white rounded-3xl shadow-2xl p-8 w-full max-w-sm fade-in">

            {/* Icon */}
            <div className="flex justify-center mb-4">
              <div className="w-16 h-16 bg-blue-50 rounded-2xl flex items-center justify-center">
                <i className="fas fa-key text-blue-500 text-2xl" />
              </div>
            </div>

            <h2 className="text-xl font-bold text-slate-800 font-heading text-center mb-1">
              Masukkan PIN Ujian
            </h2>
            <p className="text-slate-500 text-sm text-center mb-6">
              Halo <strong>{userId}</strong>, masukkan PIN sesi ujian yang diberikan oleh guru.
            </p>

            {/* Error PIN */}
            {pinError && (
              <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl flex items-center gap-2 text-red-600 text-sm">
                <i className="fas fa-exclamation-circle flex-shrink-0" />
                <span>{pinError}</span>
              </div>
            )}

            <form onSubmit={handlePinSubmit} className="space-y-4">
              <input
                type="text"
                value={pin}
                onChange={e => setPin(e.target.value)}
                placeholder="Contoh: 12345"
                className="input-modern tracking-widest text-center text-2xl font-bold"
                maxLength={10}
                autoFocus
                style={{ userSelect: 'text' } as React.CSSProperties}
              />

              <button
                type="submit"
                disabled={pinLoading}
                className="w-full btn-primary py-3 rounded-xl text-base disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {pinLoading ? (
                  <><i className="fas fa-circle-notch fa-spin" /><span>Memverifikasi...</span></>
                ) : (
                  <><i className="fas fa-arrow-right" /><span>Masuk Ujian</span></>
                )}
              </button>

              <button
                type="button"
                onClick={() => { setShowPinModal(false); setPinError(''); }}
                className="w-full py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold hover:bg-slate-50 text-sm transition-all"
              >
                Batal
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}