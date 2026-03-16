'use client';
// src/app/login/page.tsx — Halaman Login (migrasi dari page-login di index.html)

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';

interface AppConfig {
  app_name: string;
  app_subtitle: string;
  app_logo: string;
  app_background: string;
}

export default function LoginPage() {
  const router = useRouter();
  const [config, setConfig] = useState<AppConfig>({
    app_name: 'PSAJ SMANSASIH',
    app_subtitle: 'Sistem Ujian Online Terintegrasi',
    app_logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/9/9c/Logo_of_Ministry_of_Education_and_Culture_of_Republic_of_Indonesia.svg/250px-Logo_of_Ministry_of_Education_and_Culture_of_Republic_of_Indonesia.svg.png',
    app_background: 'https://images.unsplash.com/photo-1562774053-701939374585?q=80&w=1986&auto=format&fit=crop',
  });

  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [isAdminLogin, setIsAdminLogin] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showPass, setShowPass] = useState(false);

  useEffect(() => {
    // Load config dari API
    fetch('/api/config')
      .then(r => r.json())
      .then(d => { if (d.config) setConfig(c => ({ ...c, ...d.config })); })
      .catch(() => {});

    // Cek session tersimpan
    const session = sessionStorage.getItem('ujianSession');
    if (session) {
      const s = JSON.parse(session);
      if (s.role === 'Siswa') router.replace('/exam');
      else router.replace('/dashboard');
    }
  }, [router]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, password, pin, isAdminLogin }),
      });
      const data = await res.json();

      if (!data.success) {
        setError(data.message || 'Login gagal.');
        setLoading(false);
        return;
      }

      // Simpan session
      sessionStorage.setItem('ujianSession', JSON.stringify(data));

      // Redirect berdasarkan role
      if (data.role === 'Siswa') {
        if (data.viewResultsOnly) router.replace('/exam/result');
        else router.replace('/exam');
      } else {
        router.replace('/dashboard');
      }
    } catch {
      setError('Terjadi kesalahan koneksi.');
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
        className="absolute inset-0 bg-cover bg-center opacity-75"
        style={{ backgroundImage: `url(${config.app_background})` }}
      />
      <div className="absolute inset-0 bg-gradient-to-br from-slate-900/80 via-blue-950/60 to-slate-900/80" />

      {/* Card */}
      <div className="relative z-10 w-full max-w-md fade-in">
        <div className="rounded-3xl p-8 shadow-2xl" style={{
          background: 'rgba(255, 255, 255, 0.35)',
          backdropFilter: 'blur(20px)',
          border: '1px solid rgba(255, 255, 255, 0.3)',
        }}>
          {/* Logo & Title */}
          <div className="text-center mb-8">
            <div className="flex justify-center mb-4">
              <div className="w-20 h-20 rounded-2xl bg-white shadow-lg flex items-center justify-center overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={config.app_logo} alt="Logo" className="w-16 h-16 object-contain" />
              </div>
            </div>
            <h1 className="text-2xl font-bold text-slate-800 font-heading">{config.app_name}</h1>
            <p className="text-slate-500 text-sm mt-1">{config.app_subtitle}</p>
          </div>

          {/* Error */}
          {error && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl flex items-center gap-2 text-red-600 text-sm">
              <i className="fas fa-exclamation-circle" />
              <span>{error}</span>
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-slate-800 mb-2">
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
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-800 mb-2">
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
                />
                <button
                  type="button"
                  onClick={() => setShowPass(v => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-800"
                >
                  <i className={`fas fa-${showPass ? 'eye-slash' : 'eye'}`} />
                </button>
              </div>
            </div>

            {/* PIN (hanya untuk siswa) */}
            {!isAdminLogin && (
              <div>
                <label className="block text-sm font-semibold text-slate-800 mb-2">
                  <i className="fas fa-key mr-2 text-blue-500" />PIN Sesi Ujian
                </label>
                <input
                  type="text"
                  value={pin}
                  onChange={e => setPin(e.target.value)}
                  placeholder="Masukkan PIN dari guru"
                  className="input-modern tracking-widest text-center text-lg font-bold"
                  maxLength={10}
                />
              </div>
            )}

            {/* Toggle Admin */}
            <label className="flex items-center gap-3 cursor-pointer group">
              <div className="relative">
                <input
                  type="checkbox"
                  checked={isAdminLogin}
                  onChange={e => setIsAdminLogin(e.target.checked)}
                  className="sr-only"
                />
                <div className={`w-10 h-5 rounded-full transition-colors ${isAdminLogin ? 'bg-blue-500' : 'bg-slate-200'}`} />
                <div className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${isAdminLogin ? 'translate-x-5' : ''}`} />
              </div>
              <span className="text-sm text-slate-800 font-medium">Login sebagai Admin / Guru</span>
            </label>

            <button
              type="submit"
              disabled={loading}
              className="w-full btn-primary py-3 rounded-xl text-base disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {loading ? (
                <>
                  <i className="fas fa-circle-notch fa-spin" />
                  <span>Memproses...</span>
                </>
              ) : (
                <>
                  <i className="fas fa-sign-in-alt" />
                  <span>Masuk</span>
                </>
              )}
            </button>
          </form>

          {/* Footer badge */}
          <div className="cbt-secure-badge">
            <i className="fas fa-shield-halved" />
            <span>CBT SECURE • SISTEM UJIAN TERENKRIPSI</span>
          </div>
        </div>
      </div>
    </div>
  );
}
