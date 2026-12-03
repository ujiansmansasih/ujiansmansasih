'use client';
// src/app/dashboard/pengguna-online/page.tsx - Pemantauan Pengguna Online, Perangkat & Lokasi Realtime (Super Admin, Admin, Kepala Sekolah)

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SessionUser } from '@/types';
import { createAuthHeaders, isAdminOrKepsekRole, isAdminOrSuperRole } from '@/lib/role-access';
import { formatDistanceLabel } from '@/lib/device-telemetry';
import {
  collectClientHintsForClient,
  collectGpsLocationForClient,
} from '@/components/device-telemetry-reporter';

interface DeviceTelemetryInfo {
  user_id: string;
  nama: string;
  role: string;
  is_super_admin?: boolean;
  kelas: string;
  device_category: string;
  device_brand: string;
  device_model: string;
  os_name: string;
  browser_name: string;
  is_exam_browser: boolean;
  is_standalone: boolean;
  ip_address: string;
  network_city: string;
  latitude: number | null;
  longitude: number | null;
  accuracy_meters: number | null;
  distance_meters: number | null;
  is_mock_location: boolean;
  location_permission: string;
  geofence_status: string;
  address_text: string;
  current_path: string;
  exam_id: string;
  user_agent: string;
  updated_at: string;
  maps_url: string | null;
}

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
  telemetry?: DeviceTelemetryInfo | null;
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

interface SchoolConfigInfo {
  enabled: boolean;
  mode: 'monitor' | 'block';
  radiusMeters: number;
  hasSchoolCoords: boolean;
}

interface LocationMonitorApiResponse {
  success?: boolean;
  schoolConfig?: SchoolConfigInfo;
  users?: DeviceTelemetryInfo[];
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

function formatTimeWib(isoString: string, includeDate = false): string {
  const ms = Date.parse(isoString);
  if (!Number.isFinite(ms)) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    ...(includeDate ? { day: '2-digit', month: 'short' } : {}),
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

function getDeviceIcon(deviceLabel: string, category?: string): string {
  if (category === 'Tablet') return 'fa-tablet-screen-button';
  if (category === 'HP') return 'fa-mobile-screen-button';
  if (category === 'Laptop / PC') return 'fa-laptop';
  const lower = deviceLabel.toLowerCase();
  if (lower.includes('android') || lower.includes('iphone')) return 'fa-mobile-alt';
  if (lower.includes('ipad')) return 'fa-tablet-alt';
  return 'fa-desktop';
}

function getRoleBadgeMeta(item: OnlineUserItem): { label: string; className: string } {
  if (item.is_super_admin || item.role === 'Super Admin') {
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

function getLocationBadgeMeta(t?: DeviceTelemetryInfo | null): {
  label: string;
  className: string;
  icon: string;
} {
  if (!t) {
    return {
      label: 'Menunggu Telemetri',
      className: 'bg-slate-100 text-slate-500 border-slate-200',
      icon: 'fa-circle-question',
    };
  }
  if (t.is_mock_location || t.geofence_status === 'mock_gps') {
    return {
      label: 'Fake GPS!',
      className: 'bg-rose-100 text-rose-800 border-rose-300',
      icon: 'fa-triangle-exclamation',
    };
  }
  if (t.geofence_status === 'outside_school') {
    return {
      label: `Luar Sekolah (${formatDistanceLabel(t.distance_meters)})`,
      className: 'bg-rose-50 text-rose-700 border-rose-200',
      icon: 'fa-location-exclamation',
    };
  }
  if (t.geofence_status === 'in_school') {
    return {
      label: `Area Sekolah (${formatDistanceLabel(t.distance_meters)})`,
      className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      icon: 'fa-check-circle',
    };
  }
  if (t.geofence_status === 'permission_denied' || t.location_permission === 'denied') {
    return {
      label: 'Izin GPS Ditolak',
      className: 'bg-amber-50 text-amber-800 border-amber-200',
      icon: 'fa-location-slash',
    };
  }
  if (t.latitude !== null && t.longitude !== null) {
    return {
      label: 'GPS Aktif',
      className: 'bg-blue-50 text-blue-700 border-blue-200',
      icon: 'fa-location-dot',
    };
  }
  if (t.geofence_status === 'unavailable') {
    return {
      label: 'GPS Mati / Timeout',
      className: 'bg-amber-50 text-amber-800 border-amber-200',
      icon: 'fa-location-crosshairs',
    };
  }
  return {
    label: t.network_city ? 'Lokasi Jaringan' : 'Belum Ada GPS',
    className: 'bg-slate-100 text-slate-600 border-slate-200',
    icon: 'fa-network-wired',
  };
}

export default function PenggunaOnlinePage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [users, setUsers] = useState<OnlineUserItem[]>([]);
  const [historyUsers, setHistoryUsers] = useState<OnlineUserItem[]>([]);
  const [counts, setCounts] = useState<OnlineCounts>(EMPTY_COUNTS);
  const [schoolConfig, setSchoolConfig] = useState<SchoolConfigInfo | null>(null);
  const [mode, setMode] = useState<'realtime' | 'fallback'>('realtime');
  const [windowSeconds, setWindowSeconds] = useState<number>(180);
  const [referenceMs, setReferenceMs] = useState<number>(0);
  const [lastUpdatedIso, setLastUpdatedIso] = useState<string>('');
  const [autoRefreshSec, setAutoRefreshSec] = useState<number>(5);
  const [countdown, setCountdown] = useState<number>(5);
  const [viewMode, setViewMode] = useState<'online' | 'history24h'>('online');
  const [roleFilter, setRoleFilter] = useState<string>('');
  const [kelasFilter, setKelasFilter] = useState<string>('');
  const [locationFilter, setLocationFilter] = useState<string>('');
  const [search, setSearch] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [detailUser, setDetailUser] = useState<OnlineUserItem | null>(null);
  const [testingGps, setTestingGps] = useState<boolean>(false);
  const [gpsFeedback, setGpsFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const sessionRef = useRef<SessionUser | null>(null);
  const inFlightRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const lastFetchedMsRef = useRef<number>(0);

  const fetchOnlineUsers = useCallback(async (opts?: { silent?: boolean }) => {
    const s = sessionRef.current;
    if (!s || !isAdminOrKepsekRole(s.role)) return;
    if (inFlightRef.current) return;

    inFlightRef.current = true;
    if (!opts?.silent && mountedRef.current) {
      setRefreshing(true);
    }

    try {
      const headers = createAuthHeaders(s);
      const [presenceRes, telemetryRes] = await Promise.all([
        fetch('/api/presence/online', { cache: 'no-store', headers }),
        fetch('/api/admin/location-monitor?hours=24', { cache: 'no-store', headers }).catch(() => null),
      ]);

      const data = (await presenceRes.json()) as OnlineApiResponse;

      if (!mountedRef.current) return;

      if (!presenceRes.ok) {
        setErrorMsg(String(data?.error || 'Gagal memuat daftar pengguna online.'));
        return;
      }

      const telemetryById = new Map<string, DeviceTelemetryInfo>();
      const telemetryList: DeviceTelemetryInfo[] = [];

      if (telemetryRes && telemetryRes.ok) {
        try {
          const tJson = (await telemetryRes.json()) as LocationMonitorApiResponse;
          if (tJson?.schoolConfig) {
            setSchoolConfig(tJson.schoolConfig);
          }
          if (Array.isArray(tJson?.users)) {
            for (const t of tJson.users) {
              if (!t?.user_id) continue;
              telemetryById.set(t.user_id.toLowerCase(), t);
              telemetryList.push(t);
            }
          }
        } catch {
          // Abaikan kegagalan parse telemetri non-kritis
        }
      }

      const nowMs = Date.now();
      const serverMs = Date.parse(String(data.serverTime || ''));
      const onlineList: OnlineUserItem[] = (Array.isArray(data.users) ? data.users : []).map((u) => ({
        ...u,
        telemetry: telemetryById.get(u.user_id.toLowerCase()) || null,
      }));

      const onlineIds = new Set(onlineList.map((u) => u.user_id.toLowerCase()));
      const mergedHistory: OnlineUserItem[] = [...onlineList];
      for (const t of telemetryList) {
        if (onlineIds.has(t.user_id.toLowerCase())) continue;
        mergedHistory.push({
          user_id: t.user_id,
          nama: t.nama,
          role: t.role,
          is_super_admin: Boolean(t.is_super_admin),
          kelas: t.kelas,
          activity: t.current_path?.startsWith('/exam') ? 'Riwayat Ujian' : 'Aktif < 24 Jam',
          current_path: t.current_path,
          exam_id: t.exam_id,
          exam_subject: '',
          device_label: `${t.os_name} • ${t.browser_name}`,
          last_seen_at: t.updated_at,
          login_at: '',
          telemetry: t,
        });
      }

      setUsers(onlineList);
      setHistoryUsers(mergedHistory);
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

  const testMyGpsNow = useCallback(async () => {
    const s = sessionRef.current;
    if (!s?.userID || !s?.token) return;
    setTestingGps(true);
    setGpsFeedback(null);
    try {
      const [hints, loc] = await Promise.all([
        collectClientHintsForClient(),
        collectGpsLocationForClient(),
      ]);
      await fetch('/api/telemetry/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: s.userID,
          token: s.token,
          path: '/dashboard/pengguna-online',
          force: true,
          hints,
          location: loc,
        }),
      });
      if (loc.latitude !== null && loc.longitude !== null) {
        setGpsFeedback({
          type: 'ok',
          text: `GPS perangkat ini berhasil terbaca: ${loc.latitude.toFixed(6)}, ${loc.longitude.toFixed(6)} (±${loc.accuracyMeters ?? '-'} m).`,
        });
      } else {
        setGpsFeedback({
          type: 'err',
          text:
            loc.permissionStatus === 'denied'
              ? loc.errorDetail ||
                'Izin lokasi ditolak di browser. Klik ikon info/gembok di sebelah URL browser lalu izinkan Lokasi (Location).'
              : `Lokasi GPS belum terbaca (${loc.errorDetail || 'timeout'}). Pastikan Layanan Lokasi (Location Services) di Windows/HP aktif.`,
        });
      }
      await fetchOnlineUsers();
    } catch {
      setGpsFeedback({ type: 'err', text: 'Gagal menguji lokasi perangkat.' });
    } finally {
      setTestingGps(false);
    }
  }, [fetchOnlineUsers]);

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
      if (!parsed || !isAdminOrKepsekRole(parsed.role)) {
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
    if (!session || !isAdminOrKepsekRole(session.role)) return;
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

  const activeDataset = viewMode === 'history24h' ? historyUsers : users;

  const classOptions = useMemo(() => {
    return Array.from(
      new Set(
        activeDataset
          .filter((u) => u.role === 'Siswa' && u.kelas && u.kelas !== '-')
          .map((u) => u.kelas.trim())
      )
    ).sort((a, b) => a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' }));
  }, [activeDataset]);

  const alertLocationCount = useMemo(() => {
    return activeDataset.filter((u) => {
      const t = u.telemetry;
      if (!t) return false;
      return (
        t.is_mock_location ||
        t.geofence_status === 'outside_school' ||
        t.geofence_status === 'mock_gps' ||
        t.geofence_status === 'permission_denied'
      );
    }).length;
  }, [activeDataset]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeDataset.filter((u) => {
      if (roleFilter === 'MANAJEMEN') {
        if (!isAdminOrKepsekRole(u.role)) return false;
      } else if (roleFilter === 'ADMIN') {
        if (!isAdminOrSuperRole(u.role)) return false;
      } else if (roleFilter && u.role !== roleFilter) {
        return false;
      }

      if (kelasFilter && u.kelas !== kelasFilter) {
        return false;
      }

      if (locationFilter) {
        const t = u.telemetry;
        if (locationFilter === 'alert') {
          if (
            !t ||
            (!t.is_mock_location &&
              t.geofence_status !== 'outside_school' &&
              t.geofence_status !== 'mock_gps' &&
              t.geofence_status !== 'permission_denied')
          ) {
            return false;
          }
        } else if (locationFilter === 'exam_browser') {
          if (!t?.is_exam_browser) return false;
        } else if (t?.geofence_status !== locationFilter) {
          return false;
        }
      }

      if (!q) return true;
      const t = u.telemetry;
      return (
        u.nama.toLowerCase().includes(q) ||
        u.user_id.toLowerCase().includes(q) ||
        u.kelas.toLowerCase().includes(q) ||
        u.activity.toLowerCase().includes(q) ||
        u.exam_subject.toLowerCase().includes(q) ||
        u.device_label.toLowerCase().includes(q) ||
        (t?.device_brand || '').toLowerCase().includes(q) ||
        (t?.device_model || '').toLowerCase().includes(q) ||
        (t?.os_name || '').toLowerCase().includes(q) ||
        (t?.browser_name || '').toLowerCase().includes(q) ||
        (t?.address_text || '').toLowerCase().includes(q) ||
        (t?.ip_address || '').toLowerCase().includes(q)
      );
    });
  }, [activeDataset, roleFilter, kelasFilter, locationFilter, search]);

  const isAuthorized = isAdminOrKepsekRole(session?.role);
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
                Pengguna Online &amp; Pantauan Perangkat / Lokasi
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
              {schoolConfig?.enabled && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-rose-50 text-rose-800 border border-rose-200">
                  <i className="fas fa-location-dot text-[10px]" />
                  Geofence {schoolConfig.radiusMeters}m ({schoolConfig.mode === 'block' ? 'Blokir' : 'Pantau'})
                </span>
              )}
            </div>
            <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">
              Pantau akun aktif beserta merk/type HP &amp; laptop, sistem, IP, alamat lokasi, dan jarak dari sekolah melalui tombol Detail.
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
              onClick={() => void testMyGpsNow()}
              disabled={testingGps}
              className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
              title="Uji pembacaan GPS perangkat Anda saat ini"
            >
              <i className={`fas ${testingGps ? 'fa-circle-notch fa-spin' : 'fa-location-crosshairs'} text-[11px]`} />
              <span>{testingGps ? 'Mendeteksi...' : 'Uji GPS Saya'}</span>
            </button>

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

        {gpsFeedback && (
          <div
            className={`mt-2.5 pt-2 border-t text-[11px] font-semibold rounded-lg px-3 py-2 flex items-center justify-between gap-2 ${
              gpsFeedback.type === 'ok'
                ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border border-rose-200 text-rose-800'
            }`}
          >
            <span>{gpsFeedback.text}</span>
            <button type="button" onClick={() => setGpsFeedback(null)} className="opacity-70 hover:opacity-100">
              <i className="fas fa-times" />
            </button>
          </div>
        )}

        {mode === 'fallback' && !loading && (
          <div className="mt-2.5 pt-2 border-t border-slate-100 text-[11px] text-amber-800 bg-amber-50/80 border border-amber-200/80 rounded-lg px-3 py-2 flex items-start gap-2">
            <i className="fas fa-info-circle text-amber-600 mt-0.5 flex-shrink-0" />
            <span>
              Database belum memiliki tabel/fungsi dari{' '}
              <code>supabase/migrations/014_realtime_user_presence.sql</code>. Saat ini daftar memakai mode
              fallback (session token login &amp; ujian <em>In Progress</em>).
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
            setLocationFilter('');
          }}
          className={`text-left bg-white rounded-xl border p-3 shadow-sm transition-all cursor-pointer ${
            roleFilter === '' && locationFilter === ''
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
            {alertLocationCount > 0 ? (
              <span className="text-rose-600 font-semibold">{alertLocationCount} peringatan lokasi</span>
            ) : (
              'Seluruh pengguna aktif'
            )}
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
            placeholder="Cari nama, ID, merk/type HP/laptop, alamat, atau IP..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 w-full text-xs font-medium rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
            style={{ userSelect: 'text' } as React.CSSProperties}
          />
          <i className="fas fa-search absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs" />
        </div>

        <select
          aria-label="Jendela waktu pengguna"
          value={viewMode}
          onChange={(e) => setViewMode(e.target.value === 'history24h' ? 'history24h' : 'online')}
          className="h-8 text-xs font-semibold rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-700 cursor-pointer w-full sm:w-40"
        >
          <option value="online">Online Saat Ini ({users.length})</option>
          <option value="history24h">Riwayat 24 Jam ({historyUsers.length})</option>
        </select>

        <select
          aria-label="Filter peran pengguna online"
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="h-8 text-xs font-semibold rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-700 cursor-pointer w-full sm:w-40"
        >
          <option value="">Semua Peran ({counts.total})</option>
          <option value="MANAJEMEN">Super Admin, Admin &amp; Kepsek ({managementTotal})</option>
          <option value="ADMIN">Super Admin &amp; Admin ({counts.superAdmin + counts.admin})</option>
          <option value="Kepala Sekolah">Kepala Sekolah ({counts.kepalaSekolah})</option>
          <option value="Guru">Guru ({counts.guru})</option>
          <option value="Siswa">Siswa ({counts.siswa})</option>
        </select>

        <select
          aria-label="Filter status lokasi & perangkat"
          value={locationFilter}
          onChange={(e) => setLocationFilter(e.target.value)}
          className="h-8 text-xs font-semibold rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-700 cursor-pointer w-full sm:w-44"
        >
          <option value="">Semua Status Lokasi</option>
          <option value="alert">Bermasalah ({alertLocationCount})</option>
          <option value="outside_school">Di Luar Radius Sekolah</option>
          <option value="in_school">Di Area Sekolah</option>
          <option value="mock_gps">Fake GPS Terdeteksi</option>
          <option value="permission_denied">Izin GPS Ditolak</option>
          <option value="exam_browser">Exam Browser APK</option>
        </select>

        {classOptions.length > 0 && (
          <select
            aria-label="Filter kelas siswa online"
            value={kelasFilter}
            onChange={(e) => setKelasFilter(e.target.value)}
            className="h-8 text-xs font-semibold rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-700 cursor-pointer w-full sm:w-32"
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
          {filteredUsers.length} dari {activeDataset.length}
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
              {activeDataset.length === 0
                ? 'Belum Ada Pengguna Online Terdeteksi'
                : 'Tidak Ada Pengguna yang Sesuai Filter'}
            </p>
            <p className="text-xs text-slate-500 max-w-sm mt-1">
              {activeDataset.length === 0
                ? 'Pengguna akan muncul otomatis di daftar ini begitu login atau beraktivitas di aplikasi.'
                : 'Ubah kata kunci pencarian atau pilih filter lainnya.'}
            </p>
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto">
            {/* Mobile Cards */}
            <div className="md:hidden p-3 space-y-2.5">
              {filteredUsers.map((item) => {
                const badge = getRoleBadgeMeta(item);
                const locBadge = getLocationBadgeMeta(item.telemetry);
                const t = item.telemetry;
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
                        <p className="text-[10px] text-slate-400">Perangkat</p>
                        <p className="text-slate-700 font-medium truncate">
                          {t ? `${t.device_brand} ${t.device_model}` : item.device_label || 'Browser'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                      <span className={`inline-flex items-center gap-1 text-[10.5px] font-bold px-2 py-0.5 rounded-full border ${locBadge.className}`}>
                        <i className={`fas ${locBadge.icon}`} />
                        {locBadge.label}
                      </span>
                      <button
                        type="button"
                        onClick={() => setDetailUser(item)}
                        className="px-3 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-semibold"
                      >
                        <i className="fas fa-circle-info mr-1" /> Detail
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Formal Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs min-w-[940px]">
                <thead className="bg-slate-50/95 text-slate-600 sticky top-0 z-10 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Pengguna</th>
                    <th className="py-2.5 px-3 font-semibold">Peran</th>
                    <th className="py-2.5 px-3 font-semibold">Kelas / Tugas</th>
                    <th className="py-2.5 px-3 font-semibold">Aktivitas Saat Ini</th>
                    <th className="py-2.5 px-3 font-semibold">Perangkat &amp; Sistem</th>
                    <th className="py-2.5 px-3 font-semibold">Lokasi</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Keaktifan</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUsers.map((item) => {
                    const badge = getRoleBadgeMeta(item);
                    const locBadge = getLocationBadgeMeta(item.telemetry);
                    const t = item.telemetry;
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
                        <td className="py-2.5 px-3 text-slate-600 max-w-[150px] truncate" title={item.kelas}>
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
                        <td className="py-2.5 px-3 text-slate-700">
                          <div className="flex items-start gap-1.5">
                            <i className={`fas ${getDeviceIcon(item.device_label, t?.device_category)} text-slate-400 text-[11px] mt-0.5`} />
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-800 truncate max-w-[190px]">
                                {t ? `${t.device_brand} • ${t.device_model}` : item.device_label || 'Browser'}
                              </div>
                              {t && (
                                <div className="text-[10.5px] text-slate-500 truncate max-w-[190px]">
                                  {t.os_name} • {t.browser_name}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold border whitespace-nowrap ${locBadge.className}`}>
                            <i className={`fas ${locBadge.icon}`} />
                            {locBadge.label}
                          </span>
                          {t && (t.address_text || t.network_city) && (
                            <p className="text-[10.5px] text-slate-400 truncate max-w-[170px] mt-0.5" title={t.address_text || t.network_city}>
                              {t.address_text || t.network_city}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap tabular-nums">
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
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setDetailUser(item)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-semibold transition-colors cursor-pointer"
                            title="Lihat Detail Merk/Tipe Perangkat, Sistem, IP & Alamat Lokasi"
                          >
                            <i className="fas fa-location-dot" />
                            <span>Detail</span>
                          </button>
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

      {/* Modal Detail Perangkat, Sistem, & Lokasi Posisi */}
      {detailUser && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm fade-in"
          onClick={() => setDetailUser(null)}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl max-w-lg w-full p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="min-w-0">
                <h3 className="font-bold text-slate-800 text-base font-heading truncate">
                  Detail Perangkat &amp; Lokasi Pengguna
                </h3>
                <p className="text-xs text-slate-500 truncate">
                  {detailUser.nama} ({detailUser.user_id}) • {detailUser.role}
                  {detailUser.kelas && detailUser.kelas !== '-' ? ` • ${detailUser.kelas}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailUser(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center flex-shrink-0"
              >
                <i className="fas fa-times" />
              </button>
            </div>

            {!detailUser.telemetry ? (
              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 text-xs text-slate-600 space-y-2">
                <p className="font-bold text-slate-800">Telemetri rinci belum tercatat untuk sesi ini.</p>
                <p>Perangkat terdeteksi dasar: <strong>{detailUser.device_label || 'Browser'}</strong></p>
                <p>Aktivitas terakhir: <strong>{detailUser.activity}</strong></p>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  {(() => {
                    const lb = getLocationBadgeMeta(detailUser.telemetry);
                    return (
                      <span className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full border ${lb.className}`}>
                        <i className={`fas ${lb.icon}`} />
                        {lb.label}
                      </span>
                    );
                  })()}
                  {detailUser.telemetry.is_exam_browser && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                      <i className="fas fa-shield-check" /> Exam Browser APK
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <DetailField label="Merk Laptop / HP" value={detailUser.telemetry.device_brand} />
                  <DetailField label="Type / Model" value={detailUser.telemetry.device_model} />
                  <DetailField label="Kategori Perangkat" value={detailUser.telemetry.device_category} />
                  <DetailField label="Sistem Operasi" value={detailUser.telemetry.os_name} />
                  <DetailField label="Aplikasi / Browser" value={detailUser.telemetry.browser_name} />
                  <DetailField label="IP Address" value={detailUser.telemetry.ip_address || '-'} />
                  <DetailField label="Wilayah Jaringan (IP)" value={detailUser.telemetry.network_city || '-'} />
                  <DetailField
                    label="Jarak dari Sekolah"
                    value={formatDistanceLabel(detailUser.telemetry.distance_meters)}
                  />
                  <DetailField
                    label="Koordinat GPS"
                    value={
                      detailUser.telemetry.latitude !== null && detailUser.telemetry.longitude !== null
                        ? `${detailUser.telemetry.latitude.toFixed(6)}, ${detailUser.telemetry.longitude.toFixed(6)}`
                        : '-'
                    }
                  />
                  <DetailField
                    label="Akurasi GPS / Status"
                    value={`${detailUser.telemetry.accuracy_meters !== null ? `±${detailUser.telemetry.accuracy_meters} m` : '-'} (${detailUser.telemetry.is_mock_location ? 'FAKE GPS' : detailUser.telemetry.location_permission})`}
                  />
                </div>

                <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 text-xs space-y-1">
                  <p className="font-bold text-slate-700 flex items-center gap-1.5">
                    <i className="fas fa-map-pin text-rose-500" />
                    <span>Alamat Lokasi Posisi</span>
                  </p>
                  <p className="text-slate-700 leading-relaxed">
                    {detailUser.telemetry.address_text || detailUser.telemetry.network_city || 'Alamat belum tersedia'}
                  </p>
                  <p className="text-[10.5px] text-slate-400">
                    Diperbarui: {formatTimeWib(detailUser.telemetry.updated_at, true)} WIB
                  </p>
                </div>

                {detailUser.telemetry.user_agent && (
                  <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 text-[11px] space-y-1">
                    <p className="font-bold text-slate-700">User-Agent:</p>
                    <p className="text-slate-500 font-mono break-all">{detailUser.telemetry.user_agent}</p>
                  </div>
                )}
              </>
            )}

            <div className="flex justify-end gap-2 pt-1">
              {detailUser.telemetry?.maps_url && (
                <a
                  href={detailUser.telemetry.maps_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <i className="fas fa-map-location-dot" /> Buka di Google Maps
                </a>
              )}
              <button
                type="button"
                onClick={() => setDetailUser(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function DetailField({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200/80">
      <p className="text-[10px] font-bold text-slate-400 uppercase">{label}</p>
      <p className="font-semibold text-slate-800 mt-0.5 break-words">{value || '-'}</p>
    </div>
  );
}
