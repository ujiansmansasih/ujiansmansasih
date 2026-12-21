'use client';
// src/app/login/page.tsx

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  APP_CONFIG_CACHE_KEY,
  DEFAULT_JENIS_UJIAN,
  pickNonEmptyString,
  resolveExamDisplayName,
} from '@/lib/app-config-utils';
import { fetchAppConfigClient } from '@/lib/client-config-fetcher';
import { isStaffDashboardRole } from '@/lib/role-access';
import { POST_LOGIN_KEPSEK_MSG_KEY, SEEN_KEPSEK_MSG_PREFIX } from '@/lib/kepsek-message';

interface AppConfig {
  app_name: string;
  exam_name: string;
  app_logo: string;
  app_background: string;
  footer_name: string;
}

type LegacyLoginConfigCache = Partial<AppConfig> & {
  app_subtitle?: string;
  active_jenis_ujian?: string;
};

interface LoginCredentials {
  userId: string;
  password: string;
}

type StudentPinPhaseInfo =
  | {
    mode: 'active';
    phase: 'initial' | 'dynamic';
    secondsLeft: number;
    expiresAt: string;
    subject: string;
    examId: string;
    startDate: string;
    endDate: string;
  }
  | {
    mode: 'upcoming';
    secondsToStart: number;
    subject: string;
    examId: string;
    startDate: string;
    endDate: string;
  }
  | {
    mode: 'none';
  };

type CheckRoleResponse = {
  success: boolean;
  message?: string;
  role?: string;
  pinPhaseInfo?: StudentPinPhaseInfo;
};

const CONFIG_FETCH_TIMEOUT_MS = 5000;

const DEFAULT_LOGIN_CONFIG: AppConfig = {
  app_name: 'SMA NEGERI 1 SUMBERASIH',
  exam_name: 'Ujian Online Sekolah Terintegrasi',
  app_logo: '/logosekolah.png',
  // Kosongkan default background agar tidak terjadi flash gambar lama.
  app_background: '',
  footer_name: 'UJIAN ONLINE SMANSASIH',
};

// Konten tata tertib dan tata cara
const TATA_TERTIB = [
  { icon: 'fa-book-open', color: 'text-rose-400', bg: 'bg-rose-500/10 border-rose-500/20', text: 'Dilarang membuka buku, catatan, atau referensi lain selama ujian berlangsung.' },
  { icon: 'fa-window-restore', color: 'text-amber-400', bg: 'bg-amber-500/10 border-amber-500/20', text: 'Dilarang membuka tab atau aplikasi lain selama ujian. Maksimal 3 pelanggaran, setelah itu ujian dihentikan otomatis.' },
  { icon: 'fa-user-friends', color: 'text-rose-400', bg: 'bg-rose-500/10 border-rose-500/20', text: 'Dilarang bekerja sama atau mencontek jawaban peserta lain.' },
  { icon: 'fa-volume-mute', color: 'text-blue-400', bg: 'bg-blue-500/10 border-blue-500/20', text: 'Harap tenang dan tidak mengganggu peserta lain selama ujian.' },
  { icon: 'fa-sign-out-alt', color: 'text-amber-400', bg: 'bg-amber-500/10 border-amber-500/20', text: 'Dilarang keluar ruangan tanpa izin pengawas selama ujian berlangsung.' },
  { icon: 'fa-shield-halved', color: 'text-rose-400', bg: 'bg-rose-500/10 border-rose-500/20', text: 'Pelanggaran yang terdeteksi sistem akan dilaporkan dan dapat berakibat diskualifikasi.' },
];

const TATA_CARA = [
  { step: '1', icon: 'fa-key', color: 'bg-blue-500/20 text-blue-400 border-blue-500/30', text: 'Gunakan Token Awal saat login 15 menit pertama sejak ujian dimulai, lalu gunakan PIN Dinamis setelah 15 menit berjalan.' },
  { step: '2', icon: 'fa-list-ol', color: 'bg-indigo-500/20 text-indigo-400 border-indigo-500/30', text: 'Baca setiap soal dengan teliti sebelum menjawab.' },
  { step: '3', icon: 'fa-check-square', color: 'bg-purple-500/20 text-purple-400 border-purple-500/30', text: 'Klik pilihan jawaban yang Anda anggap benar. Jawaban tersimpan otomatis.' },
  { step: '4', icon: 'fa-exchange-alt', color: 'bg-cyan-500/20 text-cyan-400 border-cyan-500/30', text: 'Anda dapat mengubah jawaban selama waktu ujian masih tersisa.' },
  { step: '5', icon: 'fa-paper-plane', color: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30', text: 'Klik tombol Selesai & Kumpulkan setelah semua soal dijawab.' },
  { step: '6', icon: 'fa-clock', color: 'bg-amber-500/20 text-amber-400 border-amber-500/30', text: 'Ujian akan otomatis dikumpulkan jika waktu habis.' },
];

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getRemainingSeconds(info: StudentPinPhaseInfo | null, nowMs: number): number | null {
  if (!info || info.mode === 'none') return null;

  if (info.mode === 'active') {
    if (nowMs <= 0) {
      return Math.max(0, Math.floor(Number(info.secondsLeft || 0)));
    }
    const target = new Date(info.expiresAt).getTime();
    if (Number.isFinite(target)) {
      return Math.max(0, Math.floor((target - nowMs) / 1000));
    }
    return Math.max(0, Math.floor(Number(info.secondsLeft || 0)));
  }

  if (nowMs <= 0) {
    return Math.max(0, Math.floor(Number(info.secondsToStart || 0)));
  }
  const target = new Date(info.startDate).getTime();
  if (Number.isFinite(target)) {
    return Math.max(0, Math.floor((target - nowMs) / 1000));
  }
  return Math.max(0, Math.floor(Number(info.secondsToStart || 0)));
}

function toSafeString(raw: unknown, fallback = ''): string {
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  return fallback;
}

export default function LoginPage() {
  const router = useRouter();
  const [config, setConfig] = useState<AppConfig>(DEFAULT_LOGIN_CONFIG);

  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [autoLogoutReason, setAutoLogoutReason] = useState<'auto_logout' | 'browser_closed' | null>(null);
  const [resolvedCreds, setResolvedCreds] = useState<LoginCredentials | null>(null);

  // State popup: 'none' | 'tatatertib' | 'pin'
  const [popup, setPopup] = useState<'none' | 'tatatertib' | 'pin' | 'examinfo'>('none');
  const [examPreview, setExamPreview] = useState<{
    subject: string; duration: number; totalSoal: number; kelas: string;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<'tertib' | 'cara'>('tertib');
  const [pin, setPin] = useState('');
  const [pinLoading, setPinLoading] = useState(false);
  const [isStartingExam, setIsStartingExam] = useState(false);
  const [pinError, setPinError] = useState('');
  const [pinPhaseInfo, setPinPhaseInfo] = useState<StudentPinPhaseInfo | null>(null);
  const [pinTickerMs, setPinTickerMs] = useState<number>(0);
  const pinPhaseRefreshLockedRef = useRef(false);

  const pinRemainingSeconds = getRemainingSeconds(pinPhaseInfo, pinTickerMs);

  async function fetchRoleInfo(creds: LoginCredentials): Promise<CheckRoleResponse> {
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
    return res.json();
  }

  async function refreshPinPhaseInfo(creds: LoginCredentials) {
    try {
      const data = await fetchRoleInfo(creds);
      if (data.success && data.role === 'Siswa') {
        setPinPhaseInfo(data.pinPhaseInfo || { mode: 'none' });
      }
    } catch {
      // Abaikan error refresh indikator fase PIN agar alur login tetap lancar.
    }
  }

  useEffect(() => {
    let cancelled = false;

    try {
      const searchParams = new URLSearchParams(window.location.search);
      const reasonParam = searchParams.get('reason');
      if (reasonParam === 'auto_logout' || reasonParam === 'browser_closed') {
        setAutoLogoutReason(reasonParam);
        searchParams.delete('reason');
        const nextQuery = searchParams.toString();
        const cleanUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}`;
        window.history.replaceState(null, '', cleanUrl);
      }
    } catch {
      // Abaikan error URLSearchParams.
    }

    try {
      const session = sessionStorage.getItem('ujianSession');
      if (session) {
        const s = JSON.parse(session) as { role?: string; userID?: string; token?: string } | null;
        if (isStaffDashboardRole(s?.role)) {
          router.replace('/dashboard');
          return;
        }
        // Lepas session_token milik perangkat ini di server sebelum membersihkan sessionStorage
        // agar siswa yang tidak sengaja menekan tombol Back / reload di /login tidak terkunci sendiri.
        if (s?.userID && s?.token) {
          void fetch('/api/auth/logout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userID: s.userID, token: s.token }),
            keepalive: true,
          }).catch(() => { });
        }
        sessionStorage.removeItem('ujianSession');
      }
    } catch {
      sessionStorage.removeItem('ujianSession');
    }

    async function bootstrapLogin() {
      // 1) Pakai cache config terbaru agar reload tidak menampilkan teks/gambar lama.
      try {
        const cached = localStorage.getItem(APP_CONFIG_CACHE_KEY);
        if (cached) {
          const parsed = JSON.parse(cached) as LegacyLoginConfigCache;
          const cachedActiveJenis = pickNonEmptyString(parsed.active_jenis_ujian, DEFAULT_JENIS_UJIAN);
          if (!cancelled) {
            setConfig({
              app_name: pickNonEmptyString(parsed.app_name, DEFAULT_LOGIN_CONFIG.app_name),
              exam_name: resolveExamDisplayName(
                pickNonEmptyString(parsed.exam_name, parsed.app_subtitle),
                cachedActiveJenis,
                DEFAULT_LOGIN_CONFIG.exam_name
              ),
              app_logo: pickNonEmptyString(parsed.app_logo, DEFAULT_LOGIN_CONFIG.app_logo),
              app_background: toSafeString(parsed.app_background, ''),
              footer_name: pickNonEmptyString(parsed.footer_name, DEFAULT_LOGIN_CONFIG.footer_name),
            });
          }
        }
      } catch {
        // Abaikan cache error.
      }

      // 2) Refresh dari server (dideduplikasi dengan DynamicFavicon + memanfaatkan Edge SWR cache).
      try {
        const d = await fetchAppConfigClient({ timeoutMs: CONFIG_FETCH_TIMEOUT_MS });
        if (d?.config) {
          const activeJenisUjian = pickNonEmptyString(d.config.active_jenis_ujian, DEFAULT_JENIS_UJIAN);
          const resolvedExamName = resolveExamDisplayName(
            pickNonEmptyString(d.config.exam_name, d.config.app_subtitle),
            activeJenisUjian,
            activeJenisUjian
          );
          const latestConfig: AppConfig = {
            app_name: pickNonEmptyString(d.config.app_name, DEFAULT_LOGIN_CONFIG.app_name),
            exam_name: resolvedExamName,
            app_logo: pickNonEmptyString(d.config.app_logo, DEFAULT_LOGIN_CONFIG.app_logo),
            app_background: toSafeString(d.config.app_background, ''),
            footer_name: pickNonEmptyString(d.config.footer_name, DEFAULT_LOGIN_CONFIG.footer_name),
          };
          if (!cancelled) setConfig(latestConfig);
          try {
            localStorage.setItem(APP_CONFIG_CACHE_KEY, JSON.stringify(latestConfig));
          } catch {
            // Abaikan cache write error.
          }
        }
      } catch {
        // Abaikan kegagalan config agar form login tetap bisa dipakai.
      }
    }

    void bootstrapLogin();
    return () => {
      cancelled = true;
    };
  }, [router]);

  useEffect(() => {
    if (popup !== 'pin') return;
    const initTimer = window.setTimeout(() => setPinTickerMs(Date.now()), 0);
    const interval = setInterval(() => {
      setPinTickerMs(Date.now());
    }, 1000);
    return () => {
      window.clearTimeout(initTimer);
      clearInterval(interval);
    };
  }, [popup]);

  useEffect(() => {
    if (popup !== 'pin') return;
    if (!resolvedCreds) return;
    if (!pinPhaseInfo || pinPhaseInfo.mode === 'none') return;
    if ((pinRemainingSeconds ?? 1) > 0) {
      pinPhaseRefreshLockedRef.current = false;
      return;
    }
    if (pinPhaseRefreshLockedRef.current) return;
    pinPhaseRefreshLockedRef.current = true;
    void refreshPinPhaseInfo(resolvedCreds);
  }, [popup, pinPhaseInfo, pinRemainingSeconds, resolvedCreds]);

  async function handleLogin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    setAutoLogoutReason(null);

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
    setPinPhaseInfo(null);

    setLoading(true);
    try {
      const data = await fetchRoleInfo(creds);
      if (!data.success) { setError(data.message || 'User ID atau Password salah.'); setLoading(false); return; }

      if (data.role === 'Siswa') {
        // Tampilkan popup Tata Tertib dulu
        setLoading(false);
        setPinPhaseInfo(data.pinPhaseInfo || { mode: 'none' });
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
      const isStandalone =
        typeof window !== 'undefined' &&
        (window.matchMedia?.('(display-mode: standalone)')?.matches ||
          (window.navigator as Navigator & { standalone?: boolean }).standalone === true);
      const res = await fetch('/api/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...finalCreds, pin: pinValue, isAdminLogin, isStandalone }),
      });
      const data = await res.json();
      if (!data.success) {
        if (popup === 'pin') setPinError(data.message || 'PIN salah atau ujian tidak aktif.');
        else setError(data.message || 'Login gagal.');
        setLoading(false);
        return;
      }
      const normalizedSessionData = data.examData?.serverNowIso
        ? {
            ...data,
            examData: {
              ...data.examData,
              clockOffsetMs: Number.isFinite(Date.parse(String(data.examData.serverNowIso)))
                ? Date.parse(String(data.examData.serverNowIso)) - Date.now()
                : undefined,
            },
          }
        : data;
      sessionStorage.setItem('ujianSession', JSON.stringify(normalizedSessionData));
      try {
        for (let i = sessionStorage.length - 1; i >= 0; i--) {
          const storageKey = sessionStorage.key(i);
          if (storageKey && storageKey.startsWith(SEEN_KEPSEK_MSG_PREFIX)) {
            sessionStorage.removeItem(storageKey);
          }
        }
        if (Array.isArray(data.kepsekMessages) && data.kepsekMessages.length > 0) {
          sessionStorage.setItem(POST_LOGIN_KEPSEK_MSG_KEY, JSON.stringify(data.kepsekMessages));
        } else {
          sessionStorage.removeItem(POST_LOGIN_KEPSEK_MSG_KEY);
        }
      } catch {
        // Abaikan error sessionStorage
      }
      if (data.role === 'Siswa') {
        if (data.viewResultsOnly) {
          router.replace('/exam/result');
          return;
        }
        if (data.examData?.id) {
          setExamPreview({
            subject: data.examData?.subject || '',
            duration: data.examData?.duration || 0,
            totalSoal: Number(data.examData?.totalQuestions || 0),
            kelas: data.examData?.kelas || data.kelas || '-',
          });
          setPopup('examinfo');
        } else {
          router.replace('/exam');
        }
      } else {
        setPopup('none');
        router.replace('/dashboard');
      }
    } catch {
      if (popup === 'pin') setPinError('Terjadi kesalahan koneksi.');
      else setError('Terjadi kesalahan koneksi.');
      setLoading(false);
    }
  }

  function closePopup() { setPopup('none'); setPinError(''); setPin(''); }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-3.5 sm:p-4 relative overflow-hidden font-sans selection:bg-blue-600 selection:text-white">
      {/* Background Decorative Gradients & Grid (Identik dengan Get Started) */}
      <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden">
        <div className="absolute top-[-10%] left-[-10%] w-[70vw] sm:w-[50vw] h-[70vw] sm:h-[50vw] rounded-full bg-blue-600/20 blur-[100px] sm:blur-[130px]" />
        <div className="absolute top-[30%] right-[-10%] w-[65vw] sm:w-[45vw] h-[65vw] sm:h-[45vw] rounded-full bg-indigo-600/20 blur-[100px] sm:blur-[140px]" />
        <div className="absolute bottom-[-10%] left-[10%] w-[80vw] sm:w-[60vw] h-[60vw] sm:h-[40vw] rounded-full bg-cyan-600/15 blur-[100px] sm:blur-[130px]" />
        <div
          className="absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage: `radial-gradient(rgba(255, 255, 255, 0.8) 1px, transparent 1px)`,
            backgroundSize: '28px 28px'
          }}
        />
        {config.app_background ? (
          <div className="absolute inset-0 bg-cover bg-center opacity-15 mix-blend-overlay" style={{ backgroundImage: `url(${config.app_background})` }} />
        ) : null}
      </div>

      {/* Card Login */}
      <div className="relative z-10 w-full max-w-sm fade-in">
        <div className="mb-3 flex items-center justify-between">
          <Link
            href="/"
            prefetch={false}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-200/90 hover:text-white bg-slate-900/80 hover:bg-slate-800 px-3 py-1.5 rounded-xl border border-white/15 backdrop-blur-md transition-all shadow-sm"
          >
            <i className="fas fa-arrow-left text-[10px]" />
            <span>Beranda SIMUTU</span>
          </Link>
          <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-400/30">
            LOGIN
          </span>
        </div>

        <div className="rounded-2xl sm:rounded-3xl p-6 sm:p-8 shadow-2xl bg-gradient-to-b from-slate-900/90 via-slate-900/95 to-slate-950/95 border border-white/15 backdrop-blur-2xl text-slate-100">
          <div className="text-center mb-6">
            <div className="flex justify-center mb-3">
              <img
                src={config.app_logo || '/icon-simutu.webp'}
                alt="Logo"
                className="w-16 h-16 sm:w-20 sm:h-20 object-contain drop-shadow-[0_8px_16px_rgba(37,99,235,0.4)] transition-transform hover:scale-105"
                onError={(e) => {
                  e.currentTarget.src = '/icon-simutu.png';
                }}
              />
            </div>
            <h1 className="text-base sm:text-lg font-bold text-white font-heading">{config.app_name}</h1>
            <p className="text-blue-300 text-xs sm:text-sm font-medium mt-0.5">{config.exam_name}</p>
          </div>

          {autoLogoutReason && (
            <div className="mb-4 p-3 bg-amber-950/60 border border-amber-500/40 rounded-xl flex items-start gap-2.5 text-amber-200 text-xs sm:text-sm">
              <i className="fas fa-clock flex-shrink-0 text-amber-400 mt-0.5" />
              <span>
                {autoLogoutReason === 'browser_closed'
                  ? 'Sesi Anda otomatis berakhir karena browser ditutup tanpa logout. Silakan login ulang.'
                  : 'Anda otomatis logout karena keluar dari tampilan aplikasi selama 15 detik. Silakan login ulang.'}
              </span>
            </div>
          )}

          {error && (
            <div className="mb-4 p-3 bg-red-950/60 border border-red-500/40 rounded-xl flex items-center gap-2 text-red-300 text-xs sm:text-sm">
              <i className="fas fa-exclamation-circle flex-shrink-0 text-red-400" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4" autoComplete="off" data-lpignore="true">
            <div>
              <label className="block text-xs sm:text-sm font-semibold text-slate-300 mb-1.5">
                <i className="fas fa-user mr-2 text-blue-400" />Username
              </label>
              <input
                type="text"
                name="userId"
                value={userId ?? ''}
                onChange={e => setUserId(e.target.value)}
                placeholder="Masukkan Username"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950/70 border border-slate-700/80 text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/30 text-sm transition-all"
                required
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                data-lpignore="true"
                style={{ userSelect: 'text' } as React.CSSProperties}
              />
            </div>

            <div>
              <label className="block text-xs sm:text-sm font-semibold text-slate-300 mb-1.5">
                <i className="fas fa-lock mr-2 text-blue-400" />Password
              </label>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  name="password"
                  value={password ?? ''}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Masukkan Password"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950/70 border border-slate-700/80 text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/30 text-sm transition-all pr-10"
                  required
                  autoComplete="new-password"
                  data-lpignore="true"
                  style={{ userSelect: 'text' } as React.CSSProperties}
                />
                <button
                  type="button"
                  onClick={() => setShowPass(v => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                >
                  <i className={`fas fa-${showPass ? 'eye-slash' : 'eye'}`} />
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 min-h-[44px] rounded-xl text-sm sm:text-base font-extrabold bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 text-white shadow-lg shadow-blue-600/35 hover:shadow-blue-600/50 hover:scale-[1.01] active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-all ring-1 ring-white/20 touch-manipulation"
            >
              {loading ? (
                <>
                  <i className="fas fa-circle-notch fa-spin text-sm" />
                  <span>Memproses...</span>
                </>
              ) : (
                <>
                  <i className="fas fa-sign-in-alt text-sm" />
                  <span>Masuk ke Ujian</span>
                </>
              )}
            </button>
          </form>

          <div className="mt-5 text-center">
            <span className="text-slate-500 text-[10px] font-semibold tracking-wide">
              {config.footer_name || DEFAULT_LOGIN_CONFIG.footer_name}
            </span>
          </div>
        </div>
      </div>

      {/* POPUP 1 - TATA TERTIB & TATA CARA UJIAN */}
      {/* Modal info ujian */}
      {popup === 'examinfo' && examPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/80 backdrop-blur-md" />
          <div className="relative bg-gradient-to-b from-slate-900/95 via-slate-900/95 to-slate-950/95 border border-white/15 backdrop-blur-2xl rounded-3xl shadow-2xl w-full max-w-sm p-6 sm:p-7 fade-in text-white">

            <p className="text-slate-400 text-xs text-center mb-1 font-medium">Anda akan memulai ujian</p>
            <h2 className="text-2xl font-black text-white text-center mb-5 font-heading">
              {examPreview.subject}
            </h2>

            <div className="grid grid-cols-2 gap-3 mb-4">
              <div className="bg-slate-950/60 border border-white/10 rounded-2xl p-3.5 flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-500/15 border border-blue-500/25 flex items-center justify-center flex-shrink-0">
                  <i className="fas fa-list-ol text-blue-400 text-base" />
                </div>
                <div>
                  <p className="text-slate-400 text-[11px]">Jumlah Soal</p>
                  <p className="text-white font-bold text-base leading-tight">{examPreview.totalSoal} Soal</p>
                </div>
              </div>
              <div className="bg-slate-950/60 border border-white/10 rounded-2xl p-3.5 flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-500/15 border border-indigo-500/25 flex items-center justify-center flex-shrink-0">
                  <i className="fas fa-clock text-indigo-400 text-base" />
                </div>
                <div>
                  <p className="text-slate-400 text-[11px]">Durasi</p>
                  <p className="text-white font-bold text-base leading-tight">{examPreview.duration} Menit</p>
                </div>
              </div>
            </div>

            <div className="bg-slate-950/50 border border-white/10 rounded-xl px-4 py-2.5 flex items-center justify-between mb-6">
              <span className="text-slate-400 text-xs sm:text-sm">Kelas</span>
              <span className="text-white font-bold text-xs sm:text-sm">{examPreview.kelas}</span>
            </div>

            <button
              onClick={() => {
                setIsStartingExam(true);
                router.replace('/exam');
              }}
              disabled={isStartingExam}
              className="w-full py-3.5 rounded-xl bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 hover:opacity-95 text-white font-extrabold text-sm sm:text-base transition-all shadow-lg shadow-blue-600/30 ring-1 ring-white/20 disabled:opacity-80 flex items-center justify-center gap-2">
              {isStartingExam ? (
                <>
                  <i className="fas fa-circle-notch fa-spin text-sm" />
                  <span>Membuka Ujian...</span>
                </>
              ) : (
                <span>Mulai Sekarang</span>
              )}
            </button>
            <button
              onClick={() => {
                if (isStartingExam) return;
                try {
                  const rawSession = sessionStorage.getItem('ujianSession');
                  if (rawSession) {
                    const parsed = JSON.parse(rawSession) as { userID?: string; token?: string } | null;
                    if (parsed?.userID && parsed?.token) {
                      void fetch('/api/auth/logout', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ userID: parsed.userID, token: parsed.token }),
                        keepalive: true,
                      }).catch(() => { });
                    }
                  }
                } catch {
                  // Abaikan error parse sesi.
                }
                setPopup('none');
                sessionStorage.clear();
              }}
              disabled={isStartingExam}
              className="w-full mt-2.5 py-2 text-slate-400 hover:text-slate-200 text-xs sm:text-sm transition-all font-medium disabled:opacity-40 disabled:cursor-not-allowed">
              Batal
            </button>
          </div>
        </div>
      )}

      {popup === 'tatatertib' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
          <div className="absolute inset-0 bg-black/80 backdrop-blur-md" />
          <div className="relative bg-gradient-to-b from-slate-900/95 via-slate-900/95 to-slate-950/95 border border-white/15 backdrop-blur-2xl shadow-2xl w-full max-w-lg fade-in overflow-hidden flex flex-col h-[100dvh] sm:h-auto sm:max-h-[88vh] rounded-2xl sm:rounded-3xl text-slate-100">

            {/* Header */}
            <div className="bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 px-4 sm:px-5 pt-4 sm:pt-5 pb-3 sm:pb-4 flex-shrink-0 border-b border-white/10">
              <div className="flex items-center gap-3 mb-3 sm:mb-4">
                <div className="w-10 h-10 sm:w-11 sm:h-11 bg-white/15 border border-white/20 rounded-xl flex items-center justify-center flex-shrink-0">
                  <i className="fas fa-clipboard-list text-white text-base sm:text-lg" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base sm:text-lg font-bold text-white font-heading">Sebelum Memulai Ujian</h2>
                  <p className="text-blue-100 text-[11px] sm:text-xs truncate">Halo <strong className="text-white">{userId}</strong>, baca dan pahami ketentuan berikut</p>
                </div>
              </div>

              {/* Tab Selector */}
              <div className="flex gap-1.5 bg-slate-950/40 border border-white/10 rounded-xl p-1">
                <button onClick={() => setActiveTab('tertib')}
                  className={`flex-1 py-1.5 sm:py-2 rounded-lg text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-1.5
                    ${activeTab === 'tertib' ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md border border-white/20' : 'text-slate-300 hover:text-white hover:bg-white/5'}`}>
                  <i className="fas fa-gavel text-[11px]" /> Tata Tertib
                </button>
                <button onClick={() => setActiveTab('cara')}
                  className={`flex-1 py-1.5 sm:py-2 rounded-lg text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-1.5
                    ${activeTab === 'cara' ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md border border-white/20' : 'text-slate-300 hover:text-white hover:bg-white/5'}`}>
                  <i className="fas fa-info-circle text-[11px]" /> Tata Cara
                </button>
              </div>
            </div>

            {/* Konten Tab */}
            <div className="flex-1 overflow-y-auto p-3.5 sm:p-5 space-y-2.5">

              {/* Tab Tata Tertib */}
              {activeTab === 'tertib' && (
                <div className="space-y-2">
                  <p className="text-[11px] text-slate-400 font-semibold uppercase tracking-wider mb-2">
                    Ketentuan yang wajib dipatuhi selama ujian:
                  </p>
                  {TATA_TERTIB.map((item, i) => (
                    <div key={i} className="flex items-start gap-3 p-3 rounded-xl border border-white/10 bg-slate-950/60 backdrop-blur-sm">
                      <div className={`w-7 h-7 rounded-lg ${item.bg} flex items-center justify-center flex-shrink-0 border mt-0.5`}>
                        <i className={`fas ${item.icon} ${item.color} text-xs`} />
                      </div>
                      <p className="text-xs text-slate-200 leading-relaxed">{item.text}</p>
                    </div>
                  ))}
                </div>
              )}

              {/* Tab Tata Cara */}
              {activeTab === 'cara' && (
                <div className="space-y-2">
                  <p className="text-[11px] text-slate-400 font-semibold uppercase tracking-wider mb-2">
                    Langkah-langkah mengerjakan ujian:
                  </p>
                  {TATA_CARA.map((item, i) => (
                    <div key={i} className="flex items-start gap-3 p-3 rounded-xl border border-white/10 bg-slate-950/60 backdrop-blur-sm">
                      <div className={`w-7 h-7 rounded-lg ${item.color} flex items-center justify-center flex-shrink-0 border mt-0.5`}>
                        <i className={`fas ${item.icon} text-xs`} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <span className="text-[10px] font-bold text-blue-400 uppercase tracking-wider">Langkah {item.step}</span>
                        <p className="text-xs text-slate-200 leading-relaxed mt-0.5">{item.text}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Footer Tombol */}
            <div className="p-3.5 sm:p-5 border-t border-white/10 bg-slate-950/60 flex-shrink-0">
              {activeTab === 'cara' ? (
                <button
                  onClick={() => { setPopup('pin'); }}
                  className="w-full py-3 rounded-xl text-xs sm:text-sm font-extrabold bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 text-white shadow-lg shadow-blue-600/30 hover:shadow-blue-600/50 flex items-center justify-center gap-2 ring-1 ring-white/20 transition-all">
                  <i className="fas fa-key" /> Masukkan PIN Ujian
                </button>
              ) : (
                <button
                  onClick={() => setActiveTab('cara')}
                  className="w-full py-3 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-white border border-slate-700 font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-2">
                  <span>Lanjut ke Tata Cara</span>
                  <i className="fas fa-arrow-right text-xs" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* POPUP 2 - INPUT PIN UJIAN */}
      {popup === 'pin' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/80 backdrop-blur-md"
            onClick={() => { setPopup('tatatertib'); setPinError(''); }} />
          <div className="relative bg-gradient-to-b from-slate-900/95 via-slate-900/95 to-slate-950/95 border border-white/15 backdrop-blur-2xl rounded-3xl shadow-2xl p-6 sm:p-8 w-full max-w-sm fade-in text-white">

            {/* Tombol kembali */}
            <button onClick={() => { setPopup('tatatertib'); setPinError(''); }}
              className="absolute top-4 left-4 w-9 h-9 rounded-xl bg-slate-800/80 border border-white/10 flex items-center justify-center text-slate-300 hover:text-white hover:bg-slate-700 transition-all">
              <i className="fas fa-arrow-left text-sm" />
            </button>

            <div className="flex justify-center mb-4">
              <div className="w-14 h-14 bg-gradient-to-tr from-blue-600 via-indigo-600 to-cyan-500 rounded-2xl flex items-center justify-center shadow-lg shadow-blue-600/30 text-white text-2xl">
                <i className="fas fa-key" />
              </div>
            </div>

            <h2 className="text-lg sm:text-xl font-black text-white font-heading text-center mb-1">
              Masukkan PIN Ujian
            </h2>
            <p className="text-slate-400 text-xs text-center mb-4">
              PIN 6 karakter berlaku untuk ujian terjadwal hari ini (WIB)
            </p>

            <div className="mb-3 rounded-xl border border-blue-500/20 bg-blue-500/10 px-3 py-2">
              <p className="text-xs text-blue-300 leading-relaxed">
                Gunakan <strong>Token Awal</strong> pada 15 menit pertama ujian. Setelah itu, login menggunakan <strong>PIN Dinamis</strong>.
              </p>
            </div>

            {pinPhaseInfo?.mode === 'active' && (
              <div className="mb-3 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-3 py-2">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide ${pinPhaseInfo.phase === 'initial' ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30' : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                    }`}>
                    {pinPhaseInfo.phase === 'initial' ? 'FASE TOKEN AWAL' : 'FASE PIN DINAMIS'}
                  </span>
                  <span className="text-xs font-mono font-bold text-emerald-300">
                    {formatCountdown(pinRemainingSeconds ?? 0)}
                  </span>
                </div>
                <p className="text-[11px] text-emerald-200 leading-relaxed">
                  {pinPhaseInfo.phase === 'initial'
                    ? 'Token Awal akan berakhir dalam:'
                    : 'PIN Dinamis akan berganti dalam:'}{' '}
                  <strong className="text-emerald-100">{formatCountdown(pinRemainingSeconds ?? 0)}</strong>
                </p>
                <p className="text-[11px] text-emerald-300/80 mt-0.5 truncate">
                  Ujian: <strong>{pinPhaseInfo.subject || '-'}</strong>
                </p>
              </div>
            )}

            {pinPhaseInfo?.mode === 'upcoming' && (
              <div className="mb-3 rounded-xl border border-amber-500/20 bg-amber-500/10 px-3 py-2">
                <p className="text-[11px] text-amber-200 leading-relaxed">
                  Ujian belum mulai. Waktu mulai dalam <strong className="text-amber-100">{formatCountdown(pinRemainingSeconds ?? 0)}</strong>.
                </p>
                <p className="text-[11px] text-amber-300/80 mt-0.5 truncate">
                  Ujian: <strong>{pinPhaseInfo.subject || '-'}</strong>
                </p>
              </div>
            )}

            {pinError && (
              <div className="mb-3 p-2.5 bg-red-500/10 border border-red-500/30 rounded-xl flex items-center gap-2 text-red-300 text-xs">
                <i className="fas fa-exclamation-circle flex-shrink-0" /><span>{pinError}</span>
              </div>
            )}

            <form onSubmit={handlePinSubmit} className="space-y-3.5">
              <input type="text" value={pin ?? ''} onChange={e => setPin(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
                placeholder="Contoh: AB12CD"
                className="w-full px-4 py-3 rounded-xl bg-slate-950/80 border border-slate-700 text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/30 tracking-widest text-center text-2xl font-bold font-mono shadow-inner uppercase"
                maxLength={6} autoFocus
                style={{ userSelect: 'text' } as React.CSSProperties} />

              <button type="submit" disabled={pinLoading}
                className="w-full py-3 rounded-xl text-sm sm:text-base font-extrabold bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 text-white shadow-lg shadow-blue-600/30 hover:shadow-blue-600/50 hover:scale-[1.01] active:scale-[0.99] disabled:opacity-50 flex items-center justify-center gap-2 ring-1 ring-white/20 transition-all">
                {pinLoading
                  ? <><i className="fas fa-circle-notch fa-spin" /><span>Memverifikasi...</span></>
                  : <><i className="fas fa-arrow-right" /><span>Masuk Ujian</span></>}
              </button>

              <button type="button" onClick={closePopup}
                className="w-full py-2.5 rounded-xl bg-slate-900/80 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-800 text-xs sm:text-sm font-medium transition-all">
                Batal
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
