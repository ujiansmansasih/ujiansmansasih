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

interface LoginCredentials {
  userId: string;
  password: string;
}

const DEFAULT_LOGIN_CONFIG: AppConfig = {
  app_name: 'SMA NEGERI 1 SUMBERASIH',
  app_subtitle: 'Ujian Online Sekolah Terintegrasi',
  app_logo: '/logosekolah.png',
  // Kosongkan default background agar tidak terjadi flash gambar lama.
  app_background: '',
};

// Konten tata tertib dan tata cara
const TATA_TERTIB = [
  { icon: 'fa-mobile-alt',        color: 'text-red-500',    bg: 'bg-red-50',    text: 'Dilarang membuka buku, catatan, atau referensi lain selama ujian berlangsung.' },
  { icon: 'fa-window-restore',    color: 'text-orange-500', bg: 'bg-orange-50', text: 'Dilarang membuka tab atau aplikasi lain selama ujian. Pelanggaran akan tercatat otomatis.' },
  { icon: 'fa-user-friends',      color: 'text-red-500',    bg: 'bg-red-50',    text: 'Dilarang bekerja sama atau mencontek jawaban peserta lain.' },
  { icon: 'fa-volume-mute',       color: 'text-blue-500',   bg: 'bg-blue-50',   text: 'Harap tenang dan tidak mengganggu peserta lain selama ujian.' },
  { icon: 'fa-sign-out-alt',      color: 'text-orange-500', bg: 'bg-orange-50', text: 'Dilarang keluar ruangan tanpa izin pengawas selama ujian berlangsung.' },
  { icon: 'fa-exclamation-triangle', color: 'text-red-600', bg: 'bg-red-50',    text: 'Pelanggaran yang terdeteksi sistem akan dilaporkan dan dapat berakibat diskualifikasi.' },
];

const TATA_CARA = [
  { step: '1', icon: 'fa-key',           color: 'bg-blue-500',   text: 'Masukkan PIN ujian 6 karakter (huruf kapital dan angka) yang berlaku untuk jadwal hari ini.' },
  { step: '2', icon: 'fa-list-ol',       color: 'bg-indigo-500', text: 'Baca setiap soal dengan teliti sebelum menjawab.' },
  { step: '3', icon: 'fa-check-square',  color: 'bg-purple-500', text: 'Klik pilihan jawaban yang Anda anggap benar. Jawaban tersimpan otomatis.' },
  { step: '4', icon: 'fa-exchange-alt',  color: 'bg-blue-500',   text: 'Anda dapat mengubah jawaban selama waktu ujian masih tersisa.' },
  { step: '5', icon: 'fa-paper-plane',   color: 'bg-green-500',  text: 'Klik tombol Selesai & Kumpulkan setelah semua soal dijawab.' },
  { step: '6', icon: 'fa-clock',         color: 'bg-amber-500',  text: 'Ujian akan otomatis dikumpulkan jika waktu habis.' },
];

export default function LoginPage() {
  const router = useRouter();
  const [config, setConfig] = useState<AppConfig>(DEFAULT_LOGIN_CONFIG);
  const [bootstrapping, setBootstrapping] = useState(true);

  const [userId, setUserId]     = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState('');
  const [resolvedCreds, setResolvedCreds] = useState<LoginCredentials | null>(null);

  // State popup: 'none' | 'tatatertib' | 'pin'
  const [popup, setPopup] = useState<'none' | 'tatatertib' | 'pin' | 'examinfo'>('none');
  const [examPreview, setExamPreview] = useState<{
    subject: string; duration: number; totalSoal: number; kelas: string;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<'tertib' | 'cara'>('tertib');
  const [pin, setPin]             = useState('');
  const [pinLoading, setPinLoading] = useState(false);
  const [pinError, setPinError]   = useState('');

  useEffect(() => {
    let cancelled = false;
    const session = sessionStorage.getItem('ujianSession');
    if (session) {
      const s = JSON.parse(session);
      if (s.role === 'Siswa') router.replace('/exam');
      else router.replace('/dashboard');
      return;
    }

    async function bootstrapLogin() {
      // 1) Pakai cache config terbaru agar reload tidak menampilkan teks/gambar lama.
      try {
        const cached = localStorage.getItem('public_app_config_cache');
        if (cached) {
          const parsed = JSON.parse(cached) as Partial<AppConfig>;
          if (!cancelled) {
            setConfig({
              app_name: parsed.app_name || DEFAULT_LOGIN_CONFIG.app_name,
              app_subtitle: parsed.app_subtitle || DEFAULT_LOGIN_CONFIG.app_subtitle,
              app_logo: parsed.app_logo || DEFAULT_LOGIN_CONFIG.app_logo,
              app_background: parsed.app_background || '',
            });
          }
        }
      } catch {
        // Abaikan cache error.
      }

      // 2) Refresh dari server (no-store agar dapat config terbaru).
      try {
        const res = await fetch('/api/config', { cache: 'no-store' });
        const d = await res.json();
        if (d.config) {
          const latestConfig: AppConfig = {
            app_name: d.config.app_name || DEFAULT_LOGIN_CONFIG.app_name,
            app_subtitle: d.config.app_subtitle || DEFAULT_LOGIN_CONFIG.app_subtitle,
            app_logo: d.config.app_logo || DEFAULT_LOGIN_CONFIG.app_logo,
            app_background: d.config.app_background || '',
          };
          if (!cancelled) setConfig(latestConfig);
          try {
            localStorage.setItem('public_app_config_cache', JSON.stringify(latestConfig));
          } catch {
            // Abaikan cache write error.
          }
        }
      } catch {
        // Abaikan kegagalan config agar form login tetap bisa dipakai.
      } finally {
        if (!cancelled) setBootstrapping(false);
      }
    }

    void bootstrapLogin();
    return () => { cancelled = true; };
  }, [router]);

  async function handleLogin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');

    const formData = new FormData(e.currentTarget);
    const normalizedUserId = String(formData.get('userId') ?? userId).trim();
    const normalizedPassword = String(formData.get('password') ?? password).trim();

    if (!normalizedUserId || !normalizedPassword) {
      setError('User ID dan Password wajib diisi.');
      return;
    }

    // Sinkronkan state dari nilai form terbaru agar submit pertama tidak pakai nilai lama.
    setUserId(normalizedUserId);
    setPassword(normalizedPassword);
    const creds: LoginCredentials = { userId: normalizedUserId, password: normalizedPassword };
    setResolvedCreds(creds);

    setLoading(true);
    try {
      let res = await fetch('/api/auth/check-role', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(creds),
      });
      // Retry sekali jika gagal (network fluke)
      if (!res.ok) {
        await new Promise(r => setTimeout(r, 800));
        res = await fetch('/api/auth/check-role', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(creds),
        });
      }
      const data = await res.json();
      if (!data.success) { setError(data.message || 'User ID atau Password salah.'); setLoading(false); return; }

      if (data.role === 'Siswa') {
        // Tampilkan popup Tata Tertib dulu
        setLoading(false);
        setPin(''); setPinError('');
        setActiveTab('tertib');
        setPopup('tatatertib');
      } else {
        await doLogin(false, '', creds);
      }
    } catch { setError('Terjadi kesalahan koneksi.'); setLoading(false); }
  }

  async function handlePinSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPinError('');
    const normalizedPin = pin.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (!normalizedPin) { setPinError('PIN wajib diisi.'); return; }
    if (normalizedPin.length !== 6) {
      setPinError('PIN harus 6 karakter (huruf kapital dan angka).');
      return;
    }
    const creds = resolvedCreds ?? { userId: userId.trim(), password: password.trim() };
    if (!creds.userId || !creds.password) {
      setPinError('Sesi login tidak valid. Ulangi login dari awal.');
      return;
    }
    setPinLoading(true);
    await doLogin(false, normalizedPin, creds);
    setPinLoading(false);
  }

  async function doLogin(isAdminLogin: boolean, pinValue: string, creds?: LoginCredentials) {
    const finalCreds = creds ?? { userId: userId.trim(), password: password.trim() };
    try {
      const res  = await fetch('/api/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...finalCreds, pin: pinValue, isAdminLogin }),
      });
      const data = await res.json();
      if (!data.success) {
        if (popup === 'pin') setPinError(data.message || 'PIN salah atau ujian tidak aktif.');
        else setError(data.message || 'Login gagal.');
        setLoading(false);
        return;
      }
      sessionStorage.setItem('ujianSession', JSON.stringify(data));
      if (data.role === 'Siswa') {
        setPopup('none');
        if (data.viewResultsOnly) { router.replace('/exam/result'); return; }
        // Fetch jumlah soal lalu tampilkan info ujian
        if (data.examData?.id) {
          fetch(`/api/exams/questions?examID=${data.examData.id}&userID=${data.userID}&token=${data.token}`)
            .then(r => r.json())
            .then(d => {
              setExamPreview({
                subject: data.examData?.subject || '',
                duration: data.examData?.duration || 0,
                totalSoal: (d.questions || []).length,
                kelas: data.examData?.kelas || data.kelas || '-',
              });
              setPopup('examinfo');
            })
            .catch(() => router.replace('/exam'));
        } else {
          router.replace('/exam');
        }
      } else {
        router.replace('/dashboard');
      }
    } catch {
      if (popup === 'pin') setPinError('Terjadi kesalahan koneksi.');
      else setError('Terjadi kesalahan koneksi.');
      setLoading(false);
    }
  }

  function closePopup() { setPopup('none'); setPinError(''); setPin(''); }

  if (bootstrapping) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 relative" style={{ backgroundColor: '#0f172a' }}>
        {config.app_background ? (
          <div className="absolute inset-0 bg-cover bg-center opacity-50" style={{ backgroundImage: `url(${config.app_background})` }} />
        ) : null}
        <div className="absolute inset-0 bg-gradient-to-br from-blue-950/50 via-slate-900/40 to-blue-950/50" />
        <div className="relative z-10 w-10 h-10 rounded-full border-2 border-white/25 border-t-white animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 relative" style={{ backgroundColor: '#0f172a' }}>
      {/* Background */}
      {config.app_background ? (
        <div className="absolute inset-0 bg-cover bg-center opacity-50" style={{ backgroundImage: `url(${config.app_background})` }} />
      ) : null}
      <div className="absolute inset-0 bg-gradient-to-br from-blue-950/50 via-slate-900/40 to-blue-950/50" />

      {/* Card Login */}
      <div className="relative z-10 w-full max-w-sm fade-in">
        <div className="rounded-3xl p-10 shadow-2xl" style={{
          background: 'rgba(255, 255, 255, 0.5)',
          backdropFilter: 'blur(20px)',
          border: '1px solid rgba(255,255,255,0.5)',
        }}>
          <div className="text-center mb-8">
            <div className="flex justify-center mb-4">
              <div className="w-30 h-30 flex items-center justify-center overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={config.app_logo} alt="Logo" className="w-20 h-20 object-contain" />
              </div>
            </div>
            <h1 className="text-lg font-bold text-slate-800 font-heading">{config.app_name}</h1>
            <p className="text-black text-sm mt-[-5] font-medium">{config.app_subtitle}</p>
          </div>

          {error && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl flex items-center gap-2 text-red-600 text-sm">
              <i className="fas fa-exclamation-circle flex-shrink-0" /><span>{error}</span>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4" autoComplete="off" data-lpignore="true">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-2">
                <i className="fas fa-id-card mr-2 text-blue-500" />ID Pengguna
              </label>
              <input type="text" name="userId" value={userId} onChange={e => setUserId(e.target.value)}
                placeholder="Masukkan ID Pengguna" className="input-modern" required
                autoComplete="off" autoCapitalize="none" spellCheck={false} data-lpignore="true"
                style={{ userSelect: 'text' } as React.CSSProperties} />
            </div>
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-2">
                <i className="fas fa-lock mr-2 text-blue-500" />Password
              </label>
              <div className="relative">
                <input type={showPass ? 'text' : 'password'} name="password" value={password}
                  onChange={e => setPassword(e.target.value)} placeholder="Masukkan Password"
                  className="input-modern pr-10" required autoComplete="new-password" data-lpignore="true"
                  style={{ userSelect: 'text' } as React.CSSProperties} />
                <button type="button" onClick={() => setShowPass(v => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                  <i className={`fas fa-${showPass ? 'eye-slash' : 'eye'}`} />
                </button>
              </div>
            </div>

            <button type="submit" disabled={loading}
              className="w-full btn-primary py-3 rounded-xl text-base disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2">
              {loading
                ? <><i className="fas fa-circle-notch fa-spin" /><span>Memproses...</span></>
                : <><i className="fas fa-sign-in-alt" /><span>Masuk</span></>}
            </button>
          </form>

          <div className="mt-6 text-center">
            <span className="text-grey text-[7px] font-semibold">UJIAN ONLINE SMANSASIH</span>
          </div>
        </div>
      </div>

      {/* POPUP 1 - TATA TERTIB & TATA CARA UJIAN */}
      {/* Modal info ujian */}
      {popup === 'examinfo' && examPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(6px)' }}>
          <div className="bg-slate-800 rounded-3xl shadow-2xl w-full max-w-sm p-6 fade-in">

            <p className="text-slate-400 text-xs text-center mb-1">Anda akan memulai ujian</p>
            <h2 className="text-2xl font-bold text-white text-center mb-5 font-heading">
              {examPreview.subject}
            </h2>

            <div className="grid grid-cols-2 gap-3 mb-4">
              <div className="bg-slate-700/60 rounded-2xl p-4 flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-500/30 flex items-center justify-center flex-shrink-0">
                  <i className="fas fa-list-ol text-indigo-400" />
                </div>
                <div>
                  <p className="text-slate-400 text-xs">Jumlah Soal</p>
                  <p className="text-white font-bold text-lg leading-tight">{examPreview.totalSoal} Soal</p>
                </div>
              </div>
              <div className="bg-slate-700/60 rounded-2xl p-4 flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-500/30 flex items-center justify-center flex-shrink-0">
                  <i className="fas fa-clock text-indigo-400" />
                </div>
                <div>
                  <p className="text-slate-400 text-xs">Durasi</p>
                  <p className="text-white font-bold text-lg leading-tight">{examPreview.duration} Menit</p>
                </div>
              </div>
            </div>

            <div className="bg-slate-700/40 rounded-xl px-4 py-2.5 flex items-center justify-between mb-6">
              <span className="text-slate-400 text-sm">Kelas</span>
              <span className="text-white font-semibold text-sm">{examPreview.kelas}</span>
            </div>

            <button
              onClick={() => { setPopup('none'); router.replace('/exam'); }}
              className="w-full py-4 rounded-2xl bg-indigo-500 hover:bg-indigo-600 text-white font-bold text-base transition-all shadow-lg">
              Mulai Sekarang
            </button>
            <button
              onClick={() => { setPopup('none'); sessionStorage.clear(); }}
              className="w-full mt-2 py-2 text-slate-400 hover:text-slate-300 text-sm transition-all">
              Batal
            </button>
          </div>
        </div>
      )}

      {popup === 'tatatertib' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" />
          <div className="relative bg-white shadow-2xl w-full max-w-lg fade-in overflow-hidden flex flex-col h-[100dvh] sm:h-auto sm:max-h-[90vh] rounded-none sm:rounded-3xl">

            {/* Header */}
            <div className="bg-gradient-to-r from-blue-600 to-indigo-700 px-4 pt-4 pb-3 flex-shrink-0">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-12 h-12 bg-white/20 rounded-2xl flex items-center justify-center flex-shrink-0">
                  <i className="fas fa-clipboard-list text-white text-xl" />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-white font-heading">Sebelum Memulai Ujian</h2>
                  <p className="text-blue-200 text-sm">Halo <strong className="text-white">{userId}</strong>, baca dan pahami ketentuan berikut</p>
                </div>
              </div>

              {/* Tab */}
              <div className="flex gap-1 bg-white/10 rounded-xl p-1">
                <button onClick={() => setActiveTab('tertib')}
                  className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-all flex items-center justify-center gap-2
                    ${activeTab === 'tertib' ? 'bg-white text-blue-700 shadow' : 'text-white/80 hover:text-white'}`}>
                  <i className="fas fa-gavel" /> Tata Tertib
                </button>
                <button onClick={() => setActiveTab('cara')}
                  className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-all flex items-center justify-center gap-2
                    ${activeTab === 'cara' ? 'bg-white text-blue-700 shadow' : 'text-white/80 hover:text-white'}`}>
                  <i className="fas fa-info-circle" /> Tata Cara
                </button>
              </div>
            </div>

            {/* Konten Tab */}
             <div className="flex-1 overflow-y-auto px-4 py-3">

              {/* Tab Tata Tertib */}
              {activeTab === 'tertib' && (
                <div className="space-y-2">
                  <p className="text-xs text-slate-500 font-semibold uppercase tracking-wide mb-3">
                    Ketentuan yang wajib dipatuhi selama ujian:
                  </p>
                  {TATA_TERTIB.map((item, i) => (
                    <div key={i} className={`flex items-start gap-2 p-2.5 rounded-xl border ${item.bg} border-opacity-50`}>
                      <div className={`w-7 h-7 rounded-lg ${item.bg} flex items-center justify-center flex-shrink-0 border`}>
                        <i className={`fas ${item.icon} ${item.color} text-xs`} />
                      </div>
                      <p className="text-xs text-slate-700 leading-relaxed">{item.text}</p>
                    </div>
                  ))}
                  </div>
              )}

              {/* Tab Tata Cara */}
              {activeTab === 'cara' && (
                <div className="space-y-2">
                  <p className="text-xs text-slate-500 font-semibold uppercase tracking-wide mb-3">
                    Langkah-langkah mengerjakan ujian:
                  </p>
                  {TATA_CARA.map((item, i) => (
                    <div key={i} className="flex items-start gap-2 p-2.5 rounded-xl border border-slate-100 bg-slate-50">
                      <div className={`w-7 h-7 rounded-lg ${item.color} flex items-center justify-center flex-shrink-0 shadow-sm`}>
                        <i className={`fas ${item.icon} text-white text-xs`} />
                      </div>
                      <div className="flex-1">
                        <span className="text-xs font-bold text-slate-400 uppercase">Langkah {item.step}</span>
                        <p className="text-xs text-slate-700 leading-relaxed mt-0.5">{item.text}</p>
                      </div>
                    </div>
                  ))}
                  </div>
              )}
            </div>

            {/* Footer Tombol */}
            <div className="px-6 pb-6 pt-3 border-t border-slate-100 flex-shrink-0">
              {activeTab === 'cara' ? (
                <button
                  onClick={() => { setPopup('pin'); }}
                  className="w-full btn-primary py-3 rounded-xl text-sm flex items-center justify-center gap-2">
                  <i className="fas fa-key" /> Masukkan PIN Ujian
                </button>
              ) : (
                <button
                  onClick={() => setActiveTab('cara')}
                  className="w-full py-3 rounded-xl border-2 border-blue-200 text-blue-700 font-semibold text-sm hover:bg-blue-50 transition-all flex items-center justify-center gap-2">
                  <i className="fas fa-arrow-right" /> Lanjut ke Tata Cara
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* POPUP 2 - INPUT PIN UJIAN */}
      {popup === 'pin' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => { setPopup('tatatertib'); setPinError(''); }} />
          <div className="relative bg-white rounded-3xl shadow-2xl p-8 w-full max-w-sm fade-in">

            {/* Tombol kembali */}
            <button onClick={() => { setPopup('tatatertib'); setPinError(''); }}
              className="absolute top-4 left-4 w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center text-slate-500 hover:bg-slate-200 transition-all">
              <i className="fas fa-arrow-left text-sm" />
            </button>

            <div className="flex justify-center mb-4">
              <div className="w-16 h-16 bg-blue-50 rounded-2xl flex items-center justify-center">
                <i className="fas fa-key text-blue-500 text-2xl" />
              </div>
            </div>

            <h2 className="text-xl font-bold text-slate-800 font-heading text-center mb-1">
              Masukkan PIN Ujian
            </h2>
            <p className="text-slate-500 text-sm text-center mb-6">
              PIN 6 karakter berlaku untuk ujian terjadwal hari ini (WIB)
            </p>

            {pinError && (
              <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl flex items-center gap-2 text-red-600 text-sm">
                <i className="fas fa-exclamation-circle flex-shrink-0" /><span>{pinError}</span>
              </div>
            )}

            <form onSubmit={handlePinSubmit} className="space-y-4">
              <input type="text" value={pin} onChange={e => setPin(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
                placeholder="Contoh: AB12CD"
                className="input-modern tracking-widest text-center text-2xl font-bold"
                maxLength={6} autoFocus
                style={{ userSelect: 'text' } as React.CSSProperties} />
              <button type="submit" disabled={pinLoading}
                className="w-full btn-primary py-3 rounded-xl text-base disabled:opacity-50 flex items-center justify-center gap-2">
                {pinLoading
                  ? <><i className="fas fa-circle-notch fa-spin" /><span>Memverifikasi...</span></>
                  : <><i className="fas fa-arrow-right" /><span>Masuk Ujian</span></>}
              </button>
              <button type="button" onClick={closePopup}
                className="w-full py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold hover:bg-slate-50 text-sm transition-all">
                Batal
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
