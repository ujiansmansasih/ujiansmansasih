'use client';
// src/app/dashboard/pengguna-online/page.tsx - Pemantauan Pengguna Online Realtime (Super Admin, Admin, Kepala Sekolah)

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SessionUser } from '@/types';

interface OnlineUserItem {
  user_id: string;
  nama: string;
  role: string;
  is_super_admin: boolean;
  kelas: string;
  activity: string;
  current_path: string;
  exam_id: string;
  exam_subject: string;
  device_label: string;
  last_seen_at: string;
  login_at: string;
}

interface OnlineCounts {
  total: number;
  superAdmin: number;
  admin: number;
  kepalaSekolah: number;
  guru: number;
  siswa: number;
  inExam: number;
}

interface OnlineApiResponse {
  mode: 'realtime' | 'fallback';
  windowSeconds: number;
  serverTime: string;
  counts: OnlineCounts;
  users: OnlineUserItem[];
  error?: string;
}

const EMPTY_COUNTS: OnlineCounts = {
  total: 0,
  superAdmin: 0,
  admin: 0,
  kepalaSekolah: 0,
  guru: 0,
  siswa: 0,
  inExam: 0,
};

function formatTimeWib(isoString: string): string {
  const ms = Date.parse(isoString);
  if (!Number.isFinite(ms)) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(ms));
}

function formatRelativeAgo(isoString: string, referenceMs: number): string {
  const seenMs = Date.parse(isoString);
  if (!Number.isFinite(seenMs)) return '-';
  const diffSec = Math.max(0, Math.floor((referenceMs - seenMs) / 1000));
  if (diffSec < 10) return 'Baru saja';
  if (diffSec < 60) return `${diffSec} dtk lalu`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr} jam lalu`;
}

function getDeviceIcon(deviceLabel: string): string {
  const lower = deviceLabel.toLowerCase();
  if (lower.includes('android') || lower.includes('iphone')) return 'fa-mobile-alt';
  if (lower.includes('ipad')) return 'fa-tablet-alt';
  return 'fa-desktop';
}

function getRoleBadgeMeta(item: OnlineUserItem): { label: string; className: string } {
  if (item.is_super_admin) {
    return {
      label: 'Super Admin',
      className: 'bg-blue-950 text-white border-blue-900',
    };
  }
  if (item.role === 'Admin') {
    return {
      label: 'Admin',
      className: 'bg-blue-50 text-brand-dark border-blue-200',
    };
  }
  if (item.role === 'Kepala Sekolah') {
    return {
      label: 'Kepala Sekolah',
      className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    };
  }
  if (item.role === 'Guru') {
    return {
      label: 'Guru',
      className: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }
  return {
    label: 'Siswa',
    className: 'bg-slate-100 text-slate-700 border-slate-200',
  };
}

export default function PenggunaOnlinePage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [users, setUsers] = useState<OnlineUserItem[]>([]);
  const [counts, setCounts] = useState<OnlineCounts>(EMPTY_COUNTS);
  const [mode, setMode] = useState<'realtime' | 'fallback'>('realtime');
  const [windowSeconds, setWindowSeconds] = useState<number>(180);
  const [referenceMs, setReferenceMs] = useState<number>(0);
  const [lastUpdatedIso, setLastUpdatedIso] = useState<string>('');
  const [autoRefreshSec, setAutoRefreshSec] = useState<number>(5);
  const [countdown, setCountdown] = useState<number>(5);
  const [roleFilter, setRoleFilter] = useState<string>('');
  const [kelasFilter, setKelasFilter] = useState<string>('');
  const [search, setSearch] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const sessionRef = useRef<SessionUser | null>(null);
  const inFlightRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const lastFetchedMsRef = useRef<number>(0);

  const fetchOnlineUsers = useCallback(async (opts?: { silent?: boolean }) => {
    const s = sessionRef.current;
    if (!s || (s.role !== 'Admin' && s.role !== 'Kepala Sekolah')) return;
    if (inFlightRef.current) return;

    inFlightRef.current = true;
    if (!opts?.silent && mountedRef.current) {
      setRefreshing(true);
    }

    try {
      const res = await fetch(
        `/api/presence/online?userID=${encodeURIComponent(s.userID)}&token=${encodeURIComponent(s.token)}`,
        { cache: 'no-store' }
      );
      const data = (await res.json()) as OnlineApiResponse;

      if (!mountedRef.current) return;

      if (!res.ok) {
        setErrorMsg(String(data?.error || 'Gagal memuat daftar pengguna online.'));
        return;
      }

      const nowMs = Date.now();
      const serverMs = Date.parse(String(data.serverTime || ''));
      setUsers(Array.isArray(data.users) ? data.users : []);
      setCounts(data.counts || EMPTY_COUNTS);
      setMode(data.mode === 'fallback' ? 'fallback' : 'realtime');
      setWindowSeconds(Number(data.windowSeconds || 180));
      setReferenceMs(Number.isFinite(serverMs) ? serverMs : nowMs);
      setLastUpdatedIso(new Date(nowMs).toISOString());
      lastFetchedMsRef.current = nowMs;
      setErrorMsg(null);
    } catch {
      if (mountedRef.current) {
        setErrorMsg('Koneksi sedang terkendala saat memuat pengguna online.');
      }
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let parsed: SessionUser | null = null;
    try {
      const raw = sessionStorage.getItem('ujianSession');
      if (raw) parsed = JSON.parse(raw) as SessionUser;
    } catch {
      parsed = null;
    }
    sessionRef.current = parsed;

    const timer = window.setTimeout(() => {
      if (!mountedRef.current) return;
      setSession(parsed);
      if (!parsed || (parsed.role !== 'Admin' && parsed.role !== 'Kepala Sekolah')) {
        setLoading(false);
        return;
      }
      void fetchOnlineUsers();
    }, 0);

    return () => {
      mountedRef.current = false;
      window.clearTimeout(timer);
    };
  }, [fetchOnlineUsers]);

  useEffect(() => {
    if (!session || (session.role !== 'Admin' && session.role !== 'Kepala Sekolah')) return;
    if (autoRefreshSec <= 0) return;

    const resetTimer = window.setTimeout(() => setCountdown(autoRefreshSec), 0);
    const interval = window.setInterval(() => {
      if (document.hidden) return;
      setReferenceMs((prev) => (prev > 0 ? prev + 1000 : Date.now()));
      setCountdown((prev) => {
        if (prev <= 1) {
          void fetchOnlineUsers({ silent: true });
          return autoRefreshSec;
        }
        return prev - 1;
      });
    }, 1000);

    const handleVisibility = () => {
      if (!document.hidden && Date.now() - lastFetchedMsRef.current >= autoRefreshSec * 1000) {
        void fetchOnlineUsers({ silent: true });
        setCountdown(autoRefreshSec);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearTimeout(resetTimer);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [session, autoRefreshSec, fetchOnlineUsers]);

  const classOptions = useMemo(() => {
    return Array.from(
      new Set(
        users
          .filter((u) => u.role === 'Siswa' && u.kelas && u.kelas !== '-')
          .map((u) => u.kelas.trim())
      )
    ).sort((a, b) => a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' }));
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter === 'MANAJEMEN') {
        if (u.role !== 'Admin' && u.role !== 'Kepala Sekolah') return false;
      } else if (roleFilter === 'ADMIN') {
        if (u.role !== 'Admin') return false;
      } else if (roleFilter && u.role !== roleFilter) {
        return false;
      }

      if (kelasFilter && u.kelas !== kelasFilter) {
        return false;
      }

      if (!q) return true;
      return (
        u.nama.toLowerCase().includes(q) ||
        u.user_id.toLowerCase().includes(q) ||
        u.kelas.toLowerCase().includes(q) ||
        u.activity.toLowerCase().includes(q) ||
        u.exam_subject.toLowerCase().includes(q) ||
        u.device_label.toLowerCase().includes(q)
      );
    });
  }, [users, roleFilter, kelasFilter, search]);

  const isAuthorized = session?.role === 'Admin' || session?.role === 'Kepala Sekolah';
  const managementTotal = counts.superAdmin + counts.admin + counts.kepalaSekolah;

  if (!loading && !isAuthorized) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center text-slate-400">
          <i className="fas fa-lock text-5xl mb-3 block" />
          Halaman ini hanya untuk Super Admin, Admin, dan Kepala Sekolah.
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col min-h-0 space-y-2.5 fade-in pb-1">
      {/* Header Formal + Kontrol Realtime */}
      <section className="flex-shrink-0 bg-white border border-slate-200/90 border-l-4 border-l-brand rounded-xl px-4 py-3 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-sm sm:text-base font-bold text-slate-900 font-heading">
                Pengguna Online Saat Ini
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                  mode === 'realtime'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    mode === 'realtime' ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                  }`}
                />
                {mode === 'realtime' ? 'Live Presence' : 'Mode Fallback Sesi'}
              </span>
            </div>
            <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">
              {mode === 'fallback'
                ? 'Menampilkan akun ber-session token login aktif & peserta ujian In Progress (jalankan migrasi 014 untuk pelacakan live 3 menit).'
                : `Pantau akun yang sedang aktif mengakses aplikasi (jendela keaktifan ${Math.round(windowSeconds / 60)} menit terakhir).`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
            <div className="h-8 inline-flex items-center gap-1.5 px-2.5 rounded-lg border border-slate-200 bg-slate-50/70 text-xs">
              <span className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                <span
                  className={`w-2 h-2 rounded-full ${
                    autoRefreshSec > 0 ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'
                  }`}
                />
                Auto:
              </span>
              <select
                aria-label="Interval refresh realtime"
                value={autoRefreshSec}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setAutoRefreshSec(val);
                  if (val > 0) setCountdown(val);
                }}
                className="text-xs font-bold text-slate-800 bg-transparent border-0 focus:outline-none cursor-pointer"
              >
                <option value={5}>Live 5 dtk</option>
                <option value={10}>10 dtk</option>
                <option value={30}>30 dtk</option>
                <option value={0}>Mati</option>
              </select>
              {autoRefreshSec > 0 && (
                <span className="text-[11px] font-mono font-bold text-emerald-700 bg-emerald-100/80 px-1.5 py-0.5 rounded tabular-nums">
                  {countdown}s
                </span>
              )}
            </div>

            {lastUpdatedIso && (
              <span className="hidden sm:inline text-[11px] text-slate-400 tabular-nums">
                {formatTimeWib(lastUpdatedIso)} WIB
              </span>
            )}

            <button
              type="button"
              onClick={() => {
                void fetchOnlineUsers();
                if (autoRefreshSec > 0) setCountdown(autoRefreshSec);
              }}
              disabled={refreshing || loading}
              className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
            >
              <i className={`fas fa-sync text-[11px] text-brand ${refreshing ? 'fa-spin' : ''}`} />
              <span>Perbarui</span>
            </button>
          </div>
        </div>

        {mode === 'fallback' && !loading && (
          <div className="mt-2.5 pt-2 border-t border-slate-100 text-[11px] text-amber-800 bg-amber-50/80 border border-amber-200/80 rounded-lg px-3 py-2 flex items-start gap-2">
            <i className="fas fa-info-circle text-amber-600 mt-0.5 flex-shrink-0" />
            <span>
              Database belum memiliki tabel/fungsi dari{' '}
              <code>supabase/migrations/014_realtime_user_presence.sql</code>. Saat ini daftar memakai mode
              fallback (session token login &amp; ujian <em>In Progress</em>). Jalankan file SQL tersebut sekali di{' '}
              <strong>Supabase Dashboard → SQL Editor</strong> untuk mengaktifkan <em>Live Presence</em> (perangkat,
              halaman aktif, dan jendela 3 menit tanpa membebani Disk IO WAL); aplikasi akan beralih otomatis tanpa
              perlu redeploy.
            </span>
          </div>
        )}

        {errorMsg && (
          <div className="mt-2.5 pt-2 border-t border-slate-100 text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => void fetchOnlineUsers()}
              className="font-semibold hover:underline cursor-pointer"
            >
              Coba Lagi
            </button>
          </div>
        )}
      </section>

      {/* 4 KPI Summary Cards (Klik untuk Filter Cepat) */}
      <section className="flex-shrink-0 grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => {
            setRoleFilter('');
            setKelasFilter('');
          }}
          className={`text-left bg-white rounded-xl border p-3 shadow-sm transition-all cursor-pointer ${
            roleFilter === ''
              ? 'border-brand ring-1 ring-brand/25'
              : 'border-slate-200/90 hover:border-slate-300'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 truncate">
                Total Online
              </p>
              <p className="text-xl sm:text-2xl font-bold text-slate-900 font-heading tabular-nums mt-0.5">
                {loading ? '—' : counts.total}
              </p>
            </div>
            <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center flex-shrink-0">
              <i className="fas fa-wifi text-xs" />
            </div>
          </div>
          <p className="text-[11px] text-slate-500 mt-1.5 pt-1.5 border-t border-slate-100 truncate">
            Seluruh pengguna aktif
          </p>
        </button>

        <button
          type="button"
          onClick={() => setRoleFilter((prev) => (prev === 'Siswa' ? '' : 'Siswa'))}
          className={`text-left bg-white rounded-xl border p-3 shadow-sm transition-all cursor-pointer ${
            roleFilter === 'Siswa'
              ? 'border-brand ring-1 ring-brand/25'
              : 'border-slate-200/90 hover:border-slate-300'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 truncate">
                Siswa Online
              </p>
              <p className="text-xl sm:text-2xl font-bold text-slate-900 font-heading tabular-nums mt-0.5">
                {loading ? '—' : counts.siswa}
              </p>
            </div>
            <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200 text-brand flex items-center justify-center flex-shrink-0">
              <i className="fas fa-user-graduate text-xs" />
            </div>
          </div>
          <p className="text-[11px] text-slate-500 mt-1.5 pt-1.5 border-t border-slate-100 truncate tabular-nums">
            {counts.inExam} sedang mengerjakan ujian
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setRoleFilter((prev) => (prev === 'Guru' ? '' : 'Guru'));
            setKelasFilter('');
          }}
          className={`text-left bg-white rounded-xl border p-3 shadow-sm transition-all cursor-pointer ${
            roleFilter === 'Guru'
              ? 'border-brand ring-1 ring-brand/25'
              : 'border-slate-200/90 hover:border-slate-300'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 truncate">
                Guru Online
              </p>
              <p className="text-xl sm:text-2xl font-bold text-slate-900 font-heading tabular-nums mt-0.5">
                {loading ? '—' : counts.guru}
              </p>
            </div>
            <div className="w-8 h-8 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center flex-shrink-0">
              <i className="fas fa-chalkboard-teacher text-xs" />
            </div>
          </div>
          <p className="text-[11px] text-slate-500 mt-1.5 pt-1.5 border-t border-slate-100 truncate">
            Pendidik aktif di panel
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setRoleFilter((prev) => (prev === 'MANAJEMEN' ? '' : 'MANAJEMEN'));
            setKelasFilter('');
          }}
          className={`text-left bg-white rounded-xl border p-3 shadow-sm transition-all cursor-pointer ${
            roleFilter === 'MANAJEMEN'
              ? 'border-brand ring-1 ring-brand/25'
              : 'border-slate-200/90 hover:border-slate-300'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 truncate">
                Admin &amp; Kepsek
              </p>
              <p className="text-xl sm:text-2xl font-bold text-slate-900 font-heading tabular-nums mt-0.5">
                {loading ? '—' : managementTotal}
              </p>
            </div>
            <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center flex-shrink-0">
              <i className="fas fa-user-shield text-xs" />
            </div>
          </div>
          <p className="text-[11px] text-slate-500 mt-1.5 pt-1.5 border-t border-slate-100 truncate tabular-nums">
            {counts.superAdmin} Super Admin • {counts.admin} Admin • {counts.kepalaSekolah} Kepsek
          </p>
        </button>
      </section>

      {/* Filter & Search Bar */}
      <section className="flex-shrink-0 bg-white rounded-xl border border-slate-200/90 px-3.5 py-2.5 shadow-sm flex flex-col sm:flex-row sm:items-center gap-2 flex-wrap">
        <div className="relative flex-1 min-w-[190px]">
          <input
            type="text"
            placeholder="Cari nama, user ID, kelas, mapel, atau aktivitas..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 w-full text-xs font-medium rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
            style={{ userSelect: 'text' } as React.CSSProperties}
          />
          <i className="fas fa-search absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs" />
        </div>

        <select
          aria-label="Filter peran pengguna online"
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="h-8 text-xs font-semibold rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-700 focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand cursor-pointer w-full sm:w-44"
        >
          <option value="">Semua Peran ({counts.total})</option>
          <option value="MANAJEMEN">Super Admin, Admin &amp; Kepsek ({managementTotal})</option>
          <option value="ADMIN">Super Admin &amp; Admin ({counts.superAdmin + counts.admin})</option>
          <option value="Kepala Sekolah">Kepala Sekolah ({counts.kepalaSekolah})</option>
          <option value="Guru">Guru ({counts.guru})</option>
          <option value="Siswa">Siswa ({counts.siswa})</option>
        </select>

        {classOptions.length > 0 && (
          <select
            aria-label="Filter kelas siswa online"
            value={kelasFilter}
            onChange={(e) => setKelasFilter(e.target.value)}
            className="h-8 text-xs font-semibold rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-700 focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand cursor-pointer w-full sm:w-36"
          >
            <option value="">Semua Kelas</option>
            {classOptions.map((cls) => (
              <option key={cls} value={cls}>
                Kelas {cls}
              </option>
            ))}
          </select>
        )}

        <span className="text-[11px] font-semibold text-slate-500 ml-auto tabular-nums whitespace-nowrap">
          Menampilkan {filteredUsers.length} dari {users.length}
        </span>
      </section>

      {/* Daftar Pengguna Online */}
      <section className="flex-1 min-h-0 bg-white rounded-xl border border-slate-200/90 shadow-sm flex flex-col overflow-hidden">
        {loading ? (
          <div className="p-8 flex-1 flex flex-col items-center justify-center text-slate-400 gap-2">
            <i className="fas fa-circle-notch fa-spin text-2xl text-brand" />
            <span className="text-xs font-medium">Memuat daftar pengguna online...</span>
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="p-8 flex-1 flex flex-col items-center justify-center text-center text-slate-400">
            <div className="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center mb-2.5 text-slate-400">
              <i className="fas fa-user-clock text-lg" />
            </div>
            <p className="text-sm font-bold text-slate-700 font-heading">
              {users.length === 0
                ? 'Belum Ada Pengguna Online Terdeteksi'
                : 'Tidak Ada Pengguna yang Sesuai Filter'}
            </p>
            <p className="text-xs text-slate-500 max-w-sm mt-1">
              {users.length === 0
                ? 'Pengguna akan muncul otomatis di daftar ini begitu login atau beraktivitas di aplikasi.'
                : 'Ubah kata kunci pencarian atau pilih filter peran lainnya.'}
            </p>
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto">
            {/* Mobile Cards */}
            <div className="md:hidden p-3 space-y-2.5">
              {filteredUsers.map((item) => {
                const badge = getRoleBadgeMeta(item);
                const isMe = session?.userID?.trim().toLowerCase() === item.user_id.toLowerCase();
                return (
                  <div
                    key={item.user_id}
                    className="rounded-xl border border-slate-200 bg-white p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="w-2 h-2 rounded-full bg-emerald-500 flex-shrink-0" />
                          <p className="font-semibold text-sm text-slate-900 truncate">{item.nama}</p>
                          {isMe && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                              Anda
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 font-mono truncate pl-3.5">{item.user_id}</p>
                      </div>
                      <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border flex-shrink-0 ${badge.className}`}>
                        {badge.label}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs pt-1 border-t border-slate-100">
                      <div>
                        <p className="text-[10px] text-slate-400">Aktivitas</p>
                        <p className="font-semibold text-slate-700 truncate">
                          {item.activity}
                          {item.exam_subject ? ` • ${item.exam_subject}` : ''}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-slate-400">Kelas / Tugas</p>
                        <p className="font-medium text-slate-700 truncate">{item.kelas || '-'}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-slate-400">Perangkat</p>
                        <p className="text-slate-600 truncate">
                          {item.device_label || 'Browser'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-slate-400">Aktif Terakhir</p>
                        <p className={`font-semibold tabular-nums ${item.last_seen_at ? 'text-emerald-700' : 'text-amber-700'}`}>
                          {item.last_seen_at ? formatRelativeAgo(item.last_seen_at, referenceMs) : 'Sesi Token Aktif'}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Formal Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs min-w-[820px]">
                <thead className="bg-slate-50/95 text-slate-600 sticky top-0 z-10 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Pengguna</th>
                    <th className="py-2.5 px-3 font-semibold">Peran</th>
                    <th className="py-2.5 px-3 font-semibold">Kelas / Penugasan</th>
                    <th className="py-2.5 px-3 font-semibold">Aktivitas Saat Ini</th>
                    <th className="py-2.5 px-3 font-semibold">Perangkat</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Keaktifan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUsers.map((item) => {
                    const badge = getRoleBadgeMeta(item);
                    const isMe = session?.userID?.trim().toLowerCase() === item.user_id.toLowerCase();
                    return (
                      <tr key={item.user_id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-2.5 px-4">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2 h-2 rounded-full bg-emerald-500 flex-shrink-0"
                              title="Online"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-semibold text-slate-900">{item.nama}</span>
                                {isMe && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    Anda
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-500 font-mono">{item.user_id}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border ${badge.className}`}>
                            {badge.label}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 max-w-[180px] truncate" title={item.kelas}>
                          {item.kelas && item.kelas !== '-' ? item.kelas : '—'}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-slate-800">{item.activity}</span>
                            {item.exam_subject && (
                              <span className="px-2 py-0.5 rounded-md bg-blue-50 text-brand-dark border border-blue-200/80 text-[11px] font-semibold">
                                {item.exam_subject}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            <i className={`fas ${getDeviceIcon(item.device_label)} text-slate-400 text-[11px]`} />
                            <span>{item.device_label || 'Browser'}</span>
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap tabular-nums">
                          {item.last_seen_at ? (
                            <>
                              <div className="font-semibold text-emerald-700">
                                {formatRelativeAgo(item.last_seen_at, referenceMs)}
                              </div>
                              {item.login_at && (
                                <div className="text-[11px] text-slate-400">
                                  {mode === 'fallback' ? 'Mulai' : 'Masuk'} {formatTimeWib(item.login_at)} WIB
                                </div>
                              )}
                            </>
                          ) : (
                            <div className="font-semibold text-amber-700">Sesi Token Aktif</div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
