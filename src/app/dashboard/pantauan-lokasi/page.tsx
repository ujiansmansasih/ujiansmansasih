'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { SessionUser } from '@/types';
import { createAuthHeaders, isAdminOrKepsekRole } from '@/lib/role-access';
import { formatDistanceLabel } from '@/lib/device-telemetry';
import {
  collectClientHintsForClient,
  collectGpsLocationForClient,
} from '@/components/device-telemetry-reporter';

interface LocationMonitorItem {
  user_id: string;
  nama: string;
  role: string;
  is_super_admin: boolean;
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
  is_online_now: boolean;
  maps_url: string | null;
}

interface MonitorCounts {
  total: number;
  onlineNow: number;
  inSchool: number;
  outsideSchool: number;
  mockGps: number;
  permissionDenied: number;
  examBrowserApk: number;
}

interface SchoolConfigInfo {
  enabled: boolean;
  mode: 'monitor' | 'block';
  radiusMeters: number;
  hasSchoolCoords: boolean;
  schoolLat: number | null;
  schoolLng: number | null;
}

const EMPTY_COUNTS: MonitorCounts = {
  total: 0,
  onlineNow: 0,
  inSchool: 0,
  outsideSchool: 0,
  mockGps: 0,
  permissionDenied: 0,
  examBrowserApk: 0,
};

function formatTimeWib(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(ms));
}

function getGeofenceBadge(item: LocationMonitorItem): {
  label: string;
  cls: string;
  icon: string;
} {
  if (item.is_mock_location || item.geofence_status === 'mock_gps') {
    return {
      label: 'Fake GPS Terdeteksi!',
      cls: 'bg-rose-100 text-rose-800 border-rose-300',
      icon: 'fa-triangle-exclamation',
    };
  }
  if (item.geofence_status === 'outside_school') {
    return {
      label: `Di Luar Sekolah (${formatDistanceLabel(item.distance_meters)})`,
      cls: 'bg-rose-50 text-rose-700 border-rose-200',
      icon: 'fa-location-exclamation',
    };
  }
  if (item.geofence_status === 'in_school') {
    return {
      label: `Di Area Sekolah (${formatDistanceLabel(item.distance_meters)})`,
      cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      icon: 'fa-check-circle',
    };
  }
  if (item.geofence_status === 'permission_denied' || item.location_permission === 'denied') {
    return {
      label: 'Izin GPS Ditolak',
      cls: 'bg-amber-50 text-amber-800 border-amber-200',
      icon: 'fa-location-slash',
    };
  }
  if (item.geofence_status === 'unavailable') {
    return {
      label: 'GPS Perangkat Mati / Timeout',
      cls: 'bg-amber-50 text-amber-800 border-amber-200',
      icon: 'fa-location-crosshairs',
    };
  }
  if (item.latitude !== null && item.longitude !== null) {
    return {
      label: 'GPS Terdeteksi (Radius Belum Diatur)',
      cls: 'bg-blue-50 text-blue-700 border-blue-200',
      icon: 'fa-location-dot',
    };
  }
  return {
    label: 'GPS Belum Tersedia',
    cls: 'bg-slate-100 text-slate-600 border-slate-200',
    icon: 'fa-circle-question',
  };
}

function getRoleBadge(item: LocationMonitorItem): { label: string; cls: string } {
  if (item.is_super_admin || item.role === 'Super Admin') {
    return { label: 'Super Admin', cls: 'bg-blue-950 text-white border-blue-900' };
  }
  if (item.role === 'Admin') {
    return { label: 'Admin', cls: 'bg-blue-50 text-blue-800 border-blue-200' };
  }
  if (item.role === 'Kepala Sekolah') {
    return { label: 'Kepala Sekolah', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
  }
  if (item.role === 'Guru') {
    return { label: 'Guru', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
  }
  return { label: 'Siswa', cls: 'bg-slate-100 text-slate-700 border-slate-200' };
}

function getDeviceIcon(category: string): string {
  if (category === 'Tablet') return 'fa-tablet-screen-button';
  if (category === 'HP') return 'fa-mobile-screen-button';
  return 'fa-laptop';
}

export default function PantauanLokasiPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [users, setUsers] = useState<LocationMonitorItem[]>([]);
  const [counts, setCounts] = useState<MonitorCounts>(EMPTY_COUNTS);
  const [schoolConfig, setSchoolConfig] = useState<SchoolConfigInfo | null>(null);
  const [storageMode, setStorageMode] = useState<'table' | 'fallback'>('table');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);

  const [hoursFilter, setHoursFilter] = useState('24');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [deviceFilter, setDeviceFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selectedUser, setSelectedUser] = useState<LocationMonitorItem | null>(null);
  const [testingGps, setTestingGps] = useState(false);
  const [gpsFeedback, setGpsFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('ujianSession');
      if (raw) setSession(JSON.parse(raw) as SessionUser);
    } catch {
      setSession(null);
    }
  }, []);

  const canAccess = isAdminOrKepsekRole(session?.role);

  const testMyGpsNow = useCallback(async () => {
    if (!session?.userID || !session?.token) return;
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
          userID: session.userID,
          token: session.token,
          path: '/dashboard/pantauan-lokasi',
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
              ? 'Izin lokasi ditolak di browser. Klik ikon gembok/info di sebelah URL browser lalu izinkan Lokasi (Location).'
              : `Lokasi GPS belum terbaca (${loc.errorDetail || 'timeout'}). Pastikan Layanan Lokasi (Location Services) di Windows/HP aktif.`,
        });
      }
    } catch {
      setGpsFeedback({ type: 'err', text: 'Gagal menguji lokasi perangkat.' });
    } finally {
      setTestingGps(false);
    }
  }, [session?.userID, session?.token]);

  const loadData = useCallback(
    async (silent = false) => {
      if (!session?.userID || !session?.token || !canAccess) return;
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError('');

      try {
        const res = await fetch(
          `/api/admin/location-monitor?hours=${encodeURIComponent(hoursFilter)}`,
          {
            cache: 'no-store',
            headers: createAuthHeaders(session),
          }
        );
        const data = (await res.json()) as {
          success?: boolean;
          error?: string;
          storageMode?: 'table' | 'fallback';
          schoolConfig?: SchoolConfigInfo;
          counts?: MonitorCounts;
          users?: LocationMonitorItem[];
        };

        if (!res.ok || data.error) {
          setError(data.error || 'Gagal memuat data pantauan lokasi.');
          return;
        }
        setUsers(Array.isArray(data.users) ? data.users : []);
        setCounts(data.counts || EMPTY_COUNTS);
        setSchoolConfig(data.schoolConfig || null);
        setStorageMode(data.storageMode || 'table');
      } catch {
        setError('Gagal terhubung ke server pantauan lokasi.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [session, canAccess, hoursFilter]
  );

  useEffect(() => {
    if (!session || !canAccess) return;
    void loadData(false);
  }, [session, canAccess, loadData]);

  useEffect(() => {
    if (!session || !canAccess || !autoRefresh) return;
    const id = window.setInterval(() => {
      if (!document.hidden) void loadData(true);
    }, 20_000);
    return () => window.clearInterval(id);
  }, [session, canAccess, autoRefresh, loadData]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((item) => {
      if (roleFilter) {
        if (roleFilter === 'Admin/Kepsek') {
          if (!item.is_super_admin && item.role !== 'Admin' && item.role !== 'Kepala Sekolah') {
            return false;
          }
        } else if (item.role !== roleFilter) {
          return false;
        }
      }
      if (deviceFilter && item.device_category !== deviceFilter) return false;
      if (statusFilter) {
        if (statusFilter === 'alert') {
          if (
            item.geofence_status !== 'outside_school' &&
            item.geofence_status !== 'mock_gps' &&
            item.geofence_status !== 'permission_denied' &&
            !item.is_mock_location
          ) {
            return false;
          }
        } else if (item.geofence_status !== statusFilter) {
          return false;
        }
      }
      if (!q) return true;
      return (
        item.nama.toLowerCase().includes(q) ||
        item.user_id.toLowerCase().includes(q) ||
        item.kelas.toLowerCase().includes(q) ||
        item.device_brand.toLowerCase().includes(q) ||
        item.device_model.toLowerCase().includes(q) ||
        item.os_name.toLowerCase().includes(q) ||
        item.browser_name.toLowerCase().includes(q) ||
        item.address_text.toLowerCase().includes(q) ||
        item.ip_address.toLowerCase().includes(q)
      );
    });
  }, [users, roleFilter, deviceFilter, statusFilter, search]);

  if (session && !canAccess) {
    return (
      <div className="dash-card p-8 text-center text-slate-500">
        <i className="fas fa-lock text-4xl mb-3 text-slate-300 block" />
        Halaman ini hanya dapat diakses oleh Super Admin, Admin, dan Kepala Sekolah.
      </div>
    );
  }

  return (
    <div className="space-y-3 fade-in pb-6">
      {/* Header */}
      <div className="dash-card hover:!transform-none p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-rose-500 to-indigo-600 text-white flex items-center justify-center shadow-sm flex-shrink-0">
            <i className="fas fa-map-location-dot text-base" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-bold text-slate-800 font-heading truncate">
              Pantauan Lokasi &amp; Perangkat Seluruh User
            </h1>
            <p className="text-xs text-slate-500 truncate">
              Melacak merk/type HP &amp; laptop, sistem operasi, aplikasi/browser, IP, dan posisi alamat real-time.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 cursor-pointer bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-200">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="accent-indigo-600"
            />
            <span>Auto-Refresh 20d</span>
          </label>
          <button
            type="button"
            onClick={async () => {
              await testMyGpsNow();
              await loadData(true);
            }}
            disabled={testingGps}
            className="h-8 px-3 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60"
          >
            <i className={`fas ${testingGps ? 'fa-circle-notch fa-spin' : 'fa-location-crosshairs'}`} />
            <span>{testingGps ? 'Mendeteksi...' : 'Uji GPS Saya'}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadData(true)}
            disabled={refreshing}
            className="btn-primary h-8 px-3 text-xs flex items-center gap-1.5 disabled:opacity-60"
          >
            <i className={`fas fa-sync-alt ${refreshing ? 'fa-spin' : ''}`} />
            <span>Segarkan</span>
          </button>
        </div>
      </div>

      {gpsFeedback && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
            gpsFeedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{gpsFeedback.text}</span>
          <button type="button" onClick={() => setGpsFeedback(null)} className="opacity-70 hover:opacity-100">
            <i className="fas fa-times" />
          </button>
        </div>
      )}

      {/* Info Status Geofence */}
      {schoolConfig && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
            schoolConfig.enabled
              ? schoolConfig.hasSchoolCoords
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-slate-50 border-slate-200 text-slate-700'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <i className="fas fa-radar text-sm flex-shrink-0" />
            <span>
              {schoolConfig.enabled ? (
                schoolConfig.hasSchoolCoords ? (
                  <>
                    <strong>Geofencing Sekolah AKTIF</strong> — Radius{' '}
                    <strong>{schoolConfig.radiusMeters} m</strong> ({schoolConfig.mode === 'block' ? 'Mode Blokir Ketat' : 'Mode Pantau & Tandai Merah'}).
                  </>
                ) : (
                  <>
                    <strong>Geofencing aktif tetapi koordinat sekolah belum diisi.</strong> Atur koordinat di Pengaturan Aplikasi.
                  </>
                )
              ) : (
                <>
                  <strong>Mode Pemantauan Pasif:</strong> Lokasi &amp; perangkat tetap dicatat untuk seluruh user. Aktifkan Geofencing di Pengaturan Aplikasi (Super Admin) untuk menghitung radius sekolah.
                </>
              )}
            </span>
          </div>
          <span className="text-[10.5px] font-mono opacity-75">
            Storage: {storageMode === 'table' ? 'UNLOGGED Table' : 'Logs Fallback'}
          </span>
        </div>
      )}

      {/* Ringkasan Kartu */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <SummaryCard label="Total Terpantau" value={counts.total} icon="fa-users" color="text-slate-700 bg-slate-100" />
        <SummaryCard label="Online Sekarang" value={counts.onlineNow} icon="fa-wifi" color="text-emerald-700 bg-emerald-100" />
        <SummaryCard label="Di Area Sekolah" value={counts.inSchool} icon="fa-school" color="text-blue-700 bg-blue-100" />
        <SummaryCard label="Di Luar Radius" value={counts.outsideSchool} icon="fa-triangle-exclamation" color="text-rose-700 bg-rose-100" />
        <SummaryCard label="Izin GPS Mati / Fake" value={counts.permissionDenied + counts.mockGps} icon="fa-location-slash" color="text-amber-700 bg-amber-100" />
        <SummaryCard label="Exam Browser APK" value={counts.examBrowserApk} icon="fa-mobile-screen-button" color="text-indigo-700 bg-indigo-100" />
      </div>

      {/* Filter Bar */}
      <div className="dash-card p-3 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <i className="fas fa-search absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama, ID, merk/type HP/laptop, alamat, atau IP..."
            className="h-8 w-full text-xs rounded-lg border border-slate-300 bg-white pl-8 pr-3 text-slate-700 focus:outline-none focus:border-indigo-500"
            style={{ userSelect: 'text' } as React.CSSProperties}
          />
        </div>
        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="h-8 text-xs rounded-lg border border-slate-300 bg-white px-2.5 text-slate-700"
        >
          <option value="">Semua Role</option>
          <option value="Siswa">Siswa</option>
          <option value="Guru">Guru</option>
          <option value="Admin/Kepsek">Admin / Kepsek</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-8 text-xs rounded-lg border border-slate-300 bg-white px-2.5 text-slate-700"
        >
          <option value="">Semua Status Lokasi</option>
          <option value="alert">Bermasalah (Luar Sekolah / Fake / GPS Mati)</option>
          <option value="outside_school">Di Luar Radius Sekolah</option>
          <option value="in_school">Di Area Sekolah</option>
          <option value="mock_gps">Fake GPS Terdeteksi</option>
          <option value="permission_denied">Izin GPS Ditolak</option>
        </select>
        <select
          value={deviceFilter}
          onChange={(e) => setDeviceFilter(e.target.value)}
          className="h-8 text-xs rounded-lg border border-slate-300 bg-white px-2.5 text-slate-700"
        >
          <option value="">Semua Perangkat</option>
          <option value="HP">HP / Smartphone</option>
          <option value="Tablet">Tablet</option>
          <option value="Laptop / PC">Laptop / PC</option>
        </select>
        <select
          value={hoursFilter}
          onChange={(e) => setHoursFilter(e.target.value)}
          className="h-8 text-xs rounded-lg border border-slate-300 bg-white px-2.5 text-slate-700"
        >
          <option value="1">1 Jam Terakhir</option>
          <option value="6">6 Jam Terakhir</option>
          <option value="24">24 Jam Terakhir</option>
          <option value="72">3 Hari Terakhir</option>
          <option value="168">7 Hari Terakhir</option>
        </select>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 text-rose-700 p-3 text-xs font-semibold">
          {error}
        </div>
      )}

      {/* Content */}
      {loading ? (
        <div className="dash-card p-10 text-center text-slate-400 text-sm">
          <i className="fas fa-circle-notch fa-spin text-2xl text-indigo-500 mb-2 block" />
          Memuat data lokasi &amp; perangkat pengguna...
        </div>
      ) : filtered.length === 0 ? (
        <div className="dash-card p-10 text-center text-slate-400 text-sm">
          <i className="fas fa-map-pin text-3xl mb-2 block" />
          Belum ada data perangkat/lokasi yang sesuai filter.
        </div>
      ) : (
        <div className="dash-card dash-card-table overflow-hidden">
          {/* Mobile Cards */}
          <div className="md:hidden p-3 space-y-2.5">
            {filtered.map((item) => {
              const roleBadge = getRoleBadge(item);
              const geoBadge = getGeofenceBadge(item);
              return (
                <div key={item.user_id} className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`w-2 h-2 rounded-full flex-shrink-0 ${
                            item.is_online_now ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'
                          }`}
                        />
                        <p className="font-bold text-slate-800 text-sm truncate">{item.nama}</p>
                      </div>
                      <p className="text-[11px] text-slate-500 truncate">
                        {item.user_id} • {item.kelas}
                      </p>
                    </div>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${roleBadge.cls}`}>
                      {roleBadge.label}
                    </span>
                  </div>

                  <div className="text-xs bg-slate-50 rounded-lg p-2 border border-slate-100 space-y-1">
                    <div className="font-semibold text-slate-700 flex items-center gap-1.5">
                      <i className={`fas ${getDeviceIcon(item.device_category)} text-indigo-500`} />
                      <span>{item.device_brand} — {item.device_model}</span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {item.os_name} • {item.browser_name}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`inline-flex items-center gap-1 text-[10.5px] font-bold px-2 py-0.5 rounded-full border ${geoBadge.cls}`}>
                      <i className={`fas ${geoBadge.icon}`} />
                      {geoBadge.label}
                    </span>
                  </div>

                  <p className="text-[11px] text-slate-600 leading-snug">
                    <i className="fas fa-location-dot text-rose-500 mr-1" />
                    {item.address_text || item.network_city || 'Alamat belum tersedia'}
                  </p>

                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 text-[11px]">
                    <span className="text-slate-400 font-mono">{item.ip_address || '-'}</span>
                    <div className="flex items-center gap-1.5">
                      {item.maps_url && (
                        <a
                          href={item.maps_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold"
                        >
                          <i className="fas fa-map mr-1" /> Peta
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedUser(item)}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-semibold"
                      >
                        Detail
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="table-modern min-w-[960px]">
              <thead>
                <tr>
                  <th>Pengguna</th>
                  <th>Merk &amp; Type Perangkat</th>
                  <th>Sistem &amp; Aplikasi</th>
                  <th>Status Lokasi &amp; Jarak</th>
                  <th>Alamat Lokasi Posisi</th>
                  <th>Update &amp; Aksi</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => {
                  const roleBadge = getRoleBadge(item);
                  const geoBadge = getGeofenceBadge(item);
                  return (
                    <tr key={item.user_id}>
                      <td>
                        <div className="flex items-center gap-2">
                          <span
                            title={item.is_online_now ? 'Online sekarang' : 'Terakhir aktif'}
                            className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${
                              item.is_online_now ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'
                            }`}
                          />
                          <div className="min-w-0">
                            <p className="font-bold text-slate-800 text-xs sm:text-sm truncate max-w-[190px]">
                              {item.nama}
                            </p>
                            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                              <span className="text-[11px] text-slate-400 font-mono">{item.user_id}</span>
                              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md border ${roleBadge.cls}`}>
                                {roleBadge.label}
                              </span>
                            </div>
                            {item.kelas && item.kelas !== '-' && (
                              <p className="text-[10.5px] text-slate-500 mt-0.5 truncate max-w-[190px]">
                                {item.kelas}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="flex items-start gap-2">
                          <span className="w-7 h-7 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center text-xs flex-shrink-0 mt-0.5">
                            <i className={`fas ${getDeviceIcon(item.device_category)}`} />
                          </span>
                          <div>
                            <p className="font-bold text-slate-800 text-xs">{item.device_brand}</p>
                            <p className="text-[11px] text-slate-600">{item.device_model}</p>
                            <span className="inline-block text-[10px] text-slate-400 mt-0.5">
                              {item.device_category}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td>
                        <p className="text-xs font-semibold text-slate-700">{item.os_name}</p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          <span
                            className={`inline-flex items-center gap-1 text-[10.5px] font-semibold px-2 py-0.5 rounded-md border ${
                              item.is_exam_browser
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            {item.is_exam_browser && <i className="fas fa-shield-check" />}
                            {item.browser_name}
                          </span>
                        </div>
                      </td>
                      <td>
                        <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full border ${geoBadge.cls}`}>
                          <i className={`fas ${geoBadge.icon}`} />
                          {geoBadge.label}
                        </span>
                        {item.accuracy_meters !== null && (
                          <p className="text-[10.5px] text-slate-400 mt-1">
                            Akurasi GPS: ±{item.accuracy_meters} m
                          </p>
                        )}
                      </td>
                      <td className="max-w-[260px]">
                        <p className="text-xs text-slate-700 leading-snug line-clamp-2" title={item.address_text || item.network_city}>
                          {item.address_text || item.network_city || 'Alamat belum tersedia'}
                        </p>
                        <p className="text-[10.5px] text-slate-400 font-mono mt-0.5">
                          IP: {item.ip_address || '-'}
                          {item.latitude !== null && item.longitude !== null
                            ? ` • ${item.latitude.toFixed(5)}, ${item.longitude.toFixed(5)}`
                            : ''}
                        </p>
                      </td>
                      <td className="whitespace-nowrap">
                        <p className="text-[11px] text-slate-500 mb-1.5">{formatTimeWib(item.updated_at)}</p>
                        <div className="flex items-center gap-1.5">
                          {item.maps_url && (
                            <a
                              href={item.maps_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-semibold transition-all"
                            >
                              <i className="fas fa-map-marker-alt" /> Peta
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => setSelectedUser(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold transition-all"
                          >
                            <i className="fas fa-circle-info text-indigo-500" /> Detail
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal Detail Perangkat & Lokasi */}
      {selectedUser && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm fade-in"
          onClick={() => setSelectedUser(null)}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl max-w-lg w-full p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-bold text-slate-800 text-base font-heading">
                  Detail Perangkat &amp; Posisi Pengguna
                </h3>
                <p className="text-xs text-slate-500">
                  {selectedUser.nama} ({selectedUser.user_id}) • {selectedUser.role}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedUser(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center"
              >
                <i className="fas fa-times" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <DetailRow label="Merk Perangkat" value={selectedUser.device_brand} />
              <DetailRow label="Type / Model" value={selectedUser.device_model} />
              <DetailRow label="Kategori" value={selectedUser.device_category} />
              <DetailRow label="Sistem Operasi" value={selectedUser.os_name} />
              <DetailRow label="Browser / Aplikasi" value={selectedUser.browser_name} />
              <DetailRow label="IP Address" value={selectedUser.ip_address || '-'} />
              <DetailRow label="Wilayah Jaringan" value={selectedUser.network_city || '-'} />
              <DetailRow
                label="Jarak dari Sekolah"
                value={formatDistanceLabel(selectedUser.distance_meters)}
              />
              <DetailRow
                label="Koordinat GPS"
                value={
                  selectedUser.latitude !== null && selectedUser.longitude !== null
                    ? `${selectedUser.latitude.toFixed(6)}, ${selectedUser.longitude.toFixed(6)}`
                    : '-'
                }
              />
              <DetailRow
                label="Akurasi / Fake GPS"
                value={`${selectedUser.accuracy_meters !== null ? `±${selectedUser.accuracy_meters} m` : '-'} / ${selectedUser.is_mock_location ? 'TERDETEKSI FAKE' : 'Normal'}`}
              />
            </div>

            <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 text-xs space-y-1">
              <p className="font-bold text-slate-700">Alamat Lokasi Posisi:</p>
              <p className="text-slate-600 leading-relaxed">
                {selectedUser.address_text || selectedUser.network_city || 'Alamat belum tersedia'}
              </p>
            </div>

            {selectedUser.user_agent && (
              <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 text-[11px] space-y-1">
                <p className="font-bold text-slate-700">User-Agent:</p>
                <p className="text-slate-500 font-mono break-all">{selectedUser.user_agent}</p>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              {selectedUser.maps_url && (
                <a
                  href={selectedUser.maps_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <i className="fas fa-map-location-dot" /> Buka di Google Maps
                </a>
              )}
              <button
                type="button"
                onClick={() => setSelectedUser(null)}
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

function SummaryCard({
  label,
  value,
  icon,
  color,
}: {
  label: string;
  value: number;
  icon: string;
  color: string;
}) {
  return (
    <div className="dash-card p-3 flex items-center gap-2.5">
      <div className={`w-9 h-9 rounded-xl flex items-center justify-center text-sm flex-shrink-0 ${color}`}>
        <i className={`fas ${icon}`} />
      </div>
      <div className="min-w-0">
        <p className="text-lg font-extrabold text-slate-800 font-heading leading-none">{value}</p>
        <p className="text-[10.5px] text-slate-500 truncate mt-1">{label}</p>
      </div>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200/80">
      <p className="text-[10px] font-bold text-slate-400 uppercase">{label}</p>
      <p className="font-semibold text-slate-800 mt-0.5 break-words">{value || '-'}</p>
    </div>
  );
}
