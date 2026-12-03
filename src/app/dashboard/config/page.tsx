'use client';

import { useEffect, useMemo, useState } from 'react';
import { SessionUser, UserRole } from '@/types';
import {
  countRegisteredRombelClasses,
  formatClassListDisplay,
  isSpecialSplitClass,
} from '@/lib/class-utils';
import { isSuperAdminAccount } from '@/lib/role-access';
import { compressImageClientSide } from '@/lib/client-image-compressor';
import {
  DEFAULT_JENIS_UJIAN,
  getJenisUjianShortLabel,
  pickNonEmptyString,
  resolveExamDisplayName,
  resolveExamShortName,
  syncClientConfigCaches,
} from '@/lib/app-config-utils';

type AssetType =
  | 'logo'
  | 'background'
  | 'favicon'
  | 'app_icon'
  | 'get_started_desktop'
  | 'get_started_mobile';

type ConfigKey =
  | 'app_logo'
  | 'app_background'
  | 'app_favicon'
  | 'app_icon'
  | 'get_started_bg_desktop'
  | 'get_started_bg_mobile';

interface ConfigForm {
  app_name: string;
  exam_name: string;
  nama_ujian: string;
  app_sidebar_name: string;
  app_logo: string;
  app_icon: string;
  app_background: string;
  app_favicon: string;
  footer_name: string;
  show_exam_result: string;
  active_jenis_ujian: string;
  get_started_theme: string;
  get_started_bg_desktop: string;
  get_started_bg_mobile: string;
  exam_watermark_enabled: string;
  exam_ip_restriction_enabled: string;
  exam_allowed_ips: string;
  exam_browser_required: string;
  exam_browser_allowed_tokens: string;
  exam_browser_allow_ios_pwa: string;
  exam_geofence_enabled: string;
  exam_school_lat: string;
  exam_school_lng: string;
  exam_geofence_radius_m: string;
  exam_geofence_mode: string;
}

const DEFAULT_CONFIG: ConfigForm = {
  app_name: '',
  exam_name: '',
  nama_ujian: '',
  app_sidebar_name: '',
  app_logo: '/logosekolah.png',
  app_icon: '/logosekolah.png',
  app_background: '/fotosekolah.png',
  app_favicon: '/favicon.ico',
  footer_name: 'UJIAN ONLINE SMANSASIH',
  show_exam_result: 'true',
  active_jenis_ujian: DEFAULT_JENIS_UJIAN,
  get_started_theme: 'default',
  get_started_bg_desktop: '',
  get_started_bg_mobile: '',
  exam_watermark_enabled: 'true',
  exam_ip_restriction_enabled: 'false',
  exam_allowed_ips: '',
  exam_browser_required: 'false',
  exam_browser_allowed_tokens: 'SIMUTU-ExamBrowser',
  exam_browser_allow_ios_pwa: 'true',
  exam_geofence_enabled: 'false',
  exam_school_lat: '',
  exam_school_lng: '',
  exam_geofence_radius_m: '150',
  exam_geofence_mode: 'monitor',
};

const STAFF_ROLES: UserRole[] = ['Super Admin', 'Admin', 'Guru', 'Kepala Sekolah', 'Siswa'];

function isUserRole(value: string): value is UserRole {
  return STAFF_ROLES.includes(value as UserRole);
}

function normalizeStringList(raw: unknown): string[] {
  const uniq = (arr: string[]) => Array.from(new Set(arr.map(v => v.trim()).filter(Boolean)));
  if (Array.isArray(raw)) return uniq(raw.map(v => String(v || '')));
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return [];
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return uniq(parsed.map(v => String(v || '')));
    } catch {
      // fallback split biasa
    }
    return uniq(text.split(','));
  }
  return [];
}

function toSafeString(raw: unknown, fallback = ''): string {
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  return fallback;
}

function normalizeSessionFromStorage(raw: string | null): SessionUser | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SessionUser> & Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;

    const userID = toSafeString(
      parsed.userID ?? parsed.user_id ?? parsed.userId ?? parsed.adminID,
      ''
    ).trim();
    const token = toSafeString(
      parsed.token ?? parsed.session_token ?? parsed.sessionToken,
      ''
    ).trim();
    const roleRaw = toSafeString(parsed.role, '').trim();

    if (!userID || !token || !isUserRole(roleRaw)) return null;

    return {
      ...(parsed as SessionUser),
      userID,
      token,
      role: roleRaw,
      username: toSafeString(parsed.username ?? parsed.nama, userID).trim() || userID,
    };
  } catch {
    return null;
  }
}

function updateFaviconNow(url: string) {
  if (typeof document === 'undefined' || !url) return;
  const clean = url.split('?')[0].toLowerCase();
  const mime = clean.endsWith('.ico')
    ? 'image/x-icon'
    : clean.endsWith('.webp')
      ? 'image/webp'
      : clean.endsWith('.svg')
        ? 'image/svg+xml'
        : 'image/png';
  const rels = ['icon', 'shortcut icon', 'apple-touch-icon'];
  for (const rel of rels) {
    let el = document.querySelector(`link[rel="${rel}"]`) as HTMLLinkElement | null;
    if (!el) {
      el = document.createElement('link');
      el.rel = rel;
      document.head.appendChild(el);
    }
    el.href = url;
    el.type = mime;
  }
}

export default function ConfigPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [config, setConfig] = useState<ConfigForm>(DEFAULT_CONFIG);
  const [listKelas, setListKelas] = useState<string[]>([]);
  const [listMapel, setListMapel] = useState<string[]>([]);
  const [newKelas, setNewKelas] = useState('');
  const [newMapel, setNewMapel] = useState('');
  const [masterListDirty, setMasterListDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [uploading, setUploading] = useState<Record<ConfigKey, boolean>>({
    app_logo: false,
    app_icon: false,
    app_background: false,
    app_favicon: false,
    get_started_bg_desktop: false,
    get_started_bg_mobile: false,
  });

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    const nextSession = normalizeSessionFromStorage(raw);
    if (!nextSession) return;
    if (!isSuperAdminAccount(nextSession.role, nextSession.userID)) {
      window.location.href = '/dashboard';
      return;
    }
    setSession(nextSession);

    async function loadConfig() {
      try {
        const res = await fetch('/api/config', { cache: 'no-store' });
        const d = await res.json();
        if (d.config) {
          setConfig(c => {
            const nextActiveJenis = pickNonEmptyString(d.config.active_jenis_ujian, DEFAULT_JENIS_UJIAN);
            const rawExamName = pickNonEmptyString(d.config.exam_name, d.config.app_subtitle, c.exam_name);
            return {
              ...c,
              app_name: toSafeString(d.config.app_name, c.app_name),
              exam_name: resolveExamDisplayName(rawExamName, nextActiveJenis, nextActiveJenis),
              nama_ujian: resolveExamShortName(d.config.nama_ujian, nextActiveJenis),
              app_sidebar_name: toSafeString(d.config.app_sidebar_name, toSafeString(d.config.app_subtitle, c.app_sidebar_name)),
              app_logo: toSafeString(d.config.app_logo, c.app_logo),
              app_icon: toSafeString(d.config.app_icon, toSafeString(d.config.app_logo, c.app_icon)),
              app_background: toSafeString(d.config.app_background, c.app_background),
              app_favicon: toSafeString(d.config.app_favicon, c.app_favicon),
              footer_name: toSafeString(d.config.footer_name, c.footer_name),
              show_exam_result: toSafeString(d.config.show_exam_result, c.show_exam_result) === 'false' ? 'false' : 'true',
              active_jenis_ujian: nextActiveJenis,
              get_started_theme: toSafeString(d.config.get_started_theme, 'default') === 'custom' ? 'custom' : 'default',
              get_started_bg_desktop: toSafeString(d.config.get_started_bg_desktop, ''),
              get_started_bg_mobile: toSafeString(d.config.get_started_bg_mobile, ''),
              exam_watermark_enabled: toSafeString(d.config.exam_watermark_enabled, 'true') === 'false' ? 'false' : 'true',
              exam_ip_restriction_enabled: toSafeString(d.config.exam_ip_restriction_enabled, 'false') === 'true' ? 'true' : 'false',
              exam_allowed_ips: toSafeString(d.config.exam_allowed_ips, ''),
              exam_browser_required: toSafeString(d.config.exam_browser_required, 'false') === 'true' ? 'true' : 'false',
              exam_browser_allowed_tokens: toSafeString(d.config.exam_browser_allowed_tokens, 'SIMUTU-ExamBrowser') || 'SIMUTU-ExamBrowser',
              exam_browser_allow_ios_pwa: toSafeString(d.config.exam_browser_allow_ios_pwa, 'true') === 'false' ? 'false' : 'true',
              exam_geofence_enabled: toSafeString(d.config.exam_geofence_enabled, 'false') === 'true' ? 'true' : 'false',
              exam_school_lat: toSafeString(d.config.exam_school_lat, ''),
              exam_school_lng: toSafeString(d.config.exam_school_lng, ''),
              exam_geofence_radius_m: toSafeString(d.config.exam_geofence_radius_m, '150') || '150',
              exam_geofence_mode: toSafeString(d.config.exam_geofence_mode, 'monitor') === 'block' ? 'block' : 'monitor',
            };
          });
        }
        setListKelas(normalizeStringList(d.listKelas));
        setListMapel(normalizeStringList(d.listMapel));
      } catch {
        setListKelas([]);
        setListMapel([]);
      }
    }

    void loadConfig();
  }, []);

  const [fetchingIp, setFetchingIp] = useState(false);
  const [fetchingSchoolCoords, setFetchingSchoolCoords] = useState(false);

  function fillCurrentSchoolLocation() {
    if (typeof window === 'undefined' || !('geolocation' in navigator)) {
      alert('Browser Anda tidak mendukung GPS.');
      return;
    }
    setFetchingSchoolCoords(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setConfig((c) => ({
          ...c,
          exam_school_lat: pos.coords.latitude.toFixed(6),
          exam_school_lng: pos.coords.longitude.toFixed(6),
        }));
        setFetchingSchoolCoords(false);
      },
      () => {
        alert('Gagal mengambil koordinat lokasi. Pastikan izin lokasi diaktifkan di browser.');
        setFetchingSchoolCoords(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  async function insertMyIp() {
    setFetchingIp(true);
    try {
      const res = await fetch('/api/config/my-ip');
      const data = await res.json();
      if (data.ip) {
        setConfig(c => {
          const current = (c.exam_allowed_ips || '').trim();
          const next = current ? `${current}\n${data.ip}` : data.ip;
          return { ...c, exam_allowed_ips: next };
        });
      }
    } catch {
      alert('Gagal mengambil IP saat ini.');
    } finally {
      setFetchingIp(false);
    }
  }

  const sortedKelas = useMemo(() => formatClassListDisplay(listKelas), [listKelas]);
  const registeredRombelCount = useMemo(() => countRegisteredRombelClasses(sortedKelas), [sortedKelas]);
  const specialSplitClasses = useMemo(
    () => sortedKelas.filter((k) => isSpecialSplitClass(k)),
    [sortedKelas]
  );
  const sortedMapel = useMemo(
    () => [...listMapel].sort((a, b) => a.localeCompare(b, 'id', { sensitivity: 'base' })),
    [listMapel]
  );

  async function save() {
    if (!session?.userID || !session?.token) {
      alert('Sesi admin tidak valid. Silakan login ulang.');
      return;
    }
    const activeJenis = pickNonEmptyString(config.active_jenis_ujian, DEFAULT_JENIS_UJIAN);
    const normalizedUpdates: ConfigForm = {
      ...config,
      active_jenis_ujian: activeJenis,
      exam_name: resolveExamDisplayName(config.exam_name, activeJenis, activeJenis),
      nama_ujian: resolveExamShortName(config.nama_ujian, activeJenis),
    };
    setSaving(true);
    const res = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        adminID: session.userID,
        userID: session.userID,
        token: session.token,
        session_token: session.token,
        updates: normalizedUpdates,
        ...(masterListDirty ? { listKelas: sortedKelas, listMapel: sortedMapel } : {}),
      }),
    });
    const data = await res.json();
    if (data.success) {
      setConfig(normalizedUpdates);
      syncClientConfigCaches(normalizedUpdates as unknown as Record<string, string>);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } else {
      alert(data.message);
    }
    setSaving(false);
  }

  function addListItem(kind: 'kelas' | 'mapel') {
    if (kind === 'kelas') {
      const normalizedList = formatClassListDisplay([newKelas]);
      const v = normalizedList[0];
      if (!v) return;
      setListKelas(prev => formatClassListDisplay([...prev, v]));
      setMasterListDirty(true);
      setNewKelas('');
      return;
    }
    const v = newMapel.trim();
    if (!v) return;
    setListMapel(prev => Array.from(new Set([...prev, v])));
    setMasterListDirty(true);
    setNewMapel('');
  }

  async function uploadAsset(assetType: AssetType, key: ConfigKey, file: File | null) {
    if (!session?.userID || !session?.token || !file) {
      if (!file) return;
      alert('Sesi admin tidak valid. Silakan login ulang.');
      return;
    }
    setUploading(prev => ({ ...prev, [key]: true }));

    try {
      // Kompresi otomatis di sisi browser agar ukuran minimal, ultra-ringan, namun visual tetap tajam
      const preset =
        assetType === 'background' || assetType === 'get_started_desktop' || assetType === 'get_started_mobile'
          ? 'background'
          : assetType === 'favicon'
            ? 'favicon'
            : 'logo';
      const optimizedFile = await compressImageClientSide(file, preset);

      const fd = new FormData();
      fd.append('adminID', session.userID);
      fd.append('userID', session.userID);
      fd.append('token', session.token);
      fd.append('session_token', session.token);
      fd.append('assetType', assetType);
      fd.append('file', optimizedFile);

      const res = await fetch('/api/config/upload-asset', { method: 'POST', body: fd });
      const data = await res.json();
      if (!data.success) {
        alert(data.message || 'Upload gagal.');
        return;
      }

      const nextUrl = String(data.url || '');
      if (!nextUrl) return;
      setConfig(prev => ({ ...prev, [key]: nextUrl }));

      if (key === 'app_favicon') {
        updateFaviconNow(nextUrl);
      }

      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch {
      alert('Upload gagal. Periksa koneksi lalu coba lagi.');
    } finally {
      setUploading(prev => ({ ...prev, [key]: false }));
    }
  }

  if (!session || !isSuperAdminAccount(session.role, session.userID)) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center text-slate-400">
          <i className="fas fa-lock text-5xl mb-3 block" />
          Halaman ini hanya untuk Super Admin.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 fade-in max-w-5xl pb-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-1">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-800 font-heading leading-tight">Pengaturan Aplikasi</h1>
          <p className="text-slate-500 text-xs mt-0.5">Kelola jenis ujian, tema get started, identitas sekolah, logo, dan data master.</p>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {saved && (
            <span className="text-green-600 font-semibold flex items-center gap-1 fade-in text-xs">
              <i className="fas fa-check-circle" /> Tersimpan
            </span>
          )}
          <button
            onClick={save}
            disabled={saving}
            className="btn-primary h-8 px-3.5 text-xs flex items-center gap-1.5 disabled:opacity-50"
          >
            {saving ? <><i className="fas fa-circle-notch fa-spin" /> Menyimpan...</> : <><i className="fas fa-save" /> Simpan Pengaturan</>}
          </button>
        </div>
      </div>

      {/* Panel Jenis Ujian Aktif */}
      <div className="dash-card p-3 sm:p-4 space-y-3 border border-blue-400/40 bg-gradient-to-br from-blue-50/40 via-white to-indigo-50/20">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 border-b border-blue-100 pb-2">
          <div>
            <h2 className="font-bold text-slate-800 font-heading flex items-center gap-2 text-sm sm:text-base">
              <i className="fas fa-layer-group text-blue-600" /> Jenis Ujian Aktif
            </h2>
            <p className="text-[11px] text-slate-500">
              Data Ujian, Bank Soal, dan Nilai menyesuaikan periode ujian aktif tanpa menghapus periode lainnya.
            </p>
          </div>
          <span className="self-start sm:self-auto px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-100 text-blue-700 border border-blue-200">
            Aktif: {config.active_jenis_ujian || DEFAULT_JENIS_UJIAN}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {[
            { id: 'Asesmen Sumatif Tengah Semester', label: 'Asesmen Sumatif Tengah Semester', desc: 'ASTS Ganjil / ASTS 1', icon: 'fa-calendar-alt' },
            { id: 'Asesmen Sumatif Akhir Semester', label: 'Asesmen Sumatif Akhir Semester', desc: 'ASAS / PAS Ganjil', icon: 'fa-book-reader' },
            { id: 'Asesmen Sumatif Tengah Semester', label: 'Asesmen Sumatif Tengah Semester', desc: 'ASTS Genap / ASTS 2', icon: 'fa-calendar-check' },
            { id: 'Asesmen Sumatif Akhir Tahun', label: 'Asesmen Sumatif Akhir Tahun', desc: 'SAT / ASAT / UKK Genap', icon: 'fa-graduation-cap' },
          ].map(item => {
            const isSelected = (config.active_jenis_ujian || DEFAULT_JENIS_UJIAN) === item.id;
            return (
              <button
                key={`${item.id}-${item.desc}`}
                type="button"
                onClick={() => setConfig(c => ({
                  ...c,
                  active_jenis_ujian: item.id,
                  exam_name: item.id,
                  nama_ujian: getJenisUjianShortLabel(item.id),
                }))}
                className={`text-left p-2.5 sm:p-3 rounded-xl border-2 transition-all relative flex flex-col justify-between ${isSelected
                  ? 'border-blue-600 bg-white shadow-sm shadow-blue-500/10 ring-1 ring-blue-500/20'
                  : 'border-slate-200 bg-white/70 hover:border-blue-300 hover:bg-white text-slate-600'
                  }`}
              >
                <div className="flex items-start justify-between gap-2 mb-1.5">
                  <div className={`w-7 h-7 rounded-lg flex items-center justify-center ${isSelected ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
                    <i className={`fas ${item.icon} text-xs`} />
                  </div>
                  {isSelected && (
                    <span className="flex items-center gap-1 text-[10px] font-bold text-green-700 bg-green-100 px-2 py-0.5 rounded-full border border-green-200">
                      <i className="fas fa-check-circle" /> AKTIF
                    </span>
                  )}
                </div>
                <div>
                  <p className={`text-xs font-bold leading-snug ${isSelected ? 'text-blue-900' : 'text-slate-800'}`}>{item.label}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">{item.desc}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* ========================================================================= */}
      {/* Panel Pengaturan Tema Get Started (Tema default & Tema Pilihan)          */}
      {/* ========================================================================= */}
      <div className="dash-card p-3 sm:p-4 space-y-3 border border-indigo-400/40 bg-gradient-to-br from-indigo-50/40 via-white to-purple-50/20">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 border-b border-indigo-100 pb-2">
          <div>
            <h2 className="font-bold text-slate-800 font-heading flex items-center gap-2 text-sm sm:text-base">
              <i className="fas fa-palette text-indigo-600" /> Pengaturan Tema Get Started
            </h2>
            <p className="text-[11px] text-slate-500">
              Pilih antara <b>Tema default</b> atau <b>Tema Pilihan</b> berbasis gambar visual kustom laptop &amp; mobile.
            </p>
          </div>
          <span className="self-start sm:self-auto px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 text-indigo-700 border border-indigo-200">
            Aktif: {config.get_started_theme === 'custom' ? 'Tema Pilihan' : 'Tema default'}
          </span>
        </div>

        {/* Pilihan 2 Tema */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {/* Opsi 1: Tema Default */}
          <button
            type="button"
            onClick={() => setConfig(c => ({ ...c, get_started_theme: 'default' }))}
            className={`text-left p-2.5 sm:p-3 rounded-xl border-2 transition-all relative flex flex-col justify-between ${(config.get_started_theme || 'default') === 'default'
              ? 'border-indigo-600 bg-white shadow-sm shadow-indigo-500/10 ring-1 ring-indigo-500/20'
              : 'border-slate-200 bg-white/70 hover:border-indigo-300 hover:bg-white text-slate-600'
              }`}
          >
            <div className="flex items-start justify-between gap-2 mb-1.5">
              <div className={`w-7 h-7 rounded-lg flex items-center justify-center ${(config.get_started_theme || 'default') === 'default' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-500'
                }`}>
                <i className="fas fa-desktop text-xs" />
              </div>
              {(config.get_started_theme || 'default') === 'default' && (
                <span className="flex items-center gap-1 text-[10px] font-bold text-green-700 bg-green-100 px-2 py-0.5 rounded-full border border-green-200">
                  <i className="fas fa-check-circle" /> AKTIF
                </span>
              )}
            </div>
            <div>
              <p className={`text-xs sm:text-sm font-bold ${(config.get_started_theme || 'default') === 'default' ? 'text-indigo-950' : 'text-slate-800'}`}>
                Tema default
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                Antarmuka interaktif standar SIMUTU dengan badge sekolah, 4 kartu role, dan bento fitur unggulan.
              </p>
            </div>
          </button>

          {/* Opsi 2: Tema Pilihan */}
          <button
            type="button"
            onClick={() => setConfig(c => ({ ...c, get_started_theme: 'custom' }))}
            className={`text-left p-2.5 sm:p-3 rounded-xl border-2 transition-all relative flex flex-col justify-between ${config.get_started_theme === 'custom'
              ? 'border-indigo-600 bg-white shadow-sm shadow-indigo-500/10 ring-1 ring-indigo-500/20'
              : 'border-slate-200 bg-white/70 hover:border-indigo-300 hover:bg-white text-slate-600'
              }`}
          >
            <div className="flex items-start justify-between gap-2 mb-1.5">
              <div className={`w-7 h-7 rounded-lg flex items-center justify-center ${config.get_started_theme === 'custom' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-500'
                }`}>
                <i className="fas fa-image text-xs" />
              </div>
              {config.get_started_theme === 'custom' && (
                <span className="flex items-center gap-1 text-[10px] font-bold text-green-700 bg-green-100 px-2 py-0.5 rounded-full border border-green-200">
                  <i className="fas fa-check-circle" /> AKTIF
                </span>
              )}
            </div>
            <div>
              <p className={`text-xs sm:text-sm font-bold ${config.get_started_theme === 'custom' ? 'text-indigo-950' : 'text-slate-800'}`}>
                Tema Pilihan
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                Tampilan visual kustom dengan gambar latar terpisah untuk perangkat laptop dan mobile.
              </p>
            </div>
          </button>
        </div>

        {/* Upload 2 Gambar untuk Tema Pilihan (Laptop & Mobile) */}
        <div className="space-y-2 pt-1.5 border-t border-indigo-100">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
            <h3 className="text-[11px] font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
              <i className="fas fa-cloud-upload-alt text-indigo-500" /> Gambar Visual Tema Pilihan
            </h3>
            <span className="text-[10px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full self-start sm:self-auto">
              <i className="fas fa-compress-arrows-alt mr-1" /> Kompresi WebP Otomatis
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* 1. Gambar Tampilan Laptop */}
            <AssetUploader
              title="1. Tampilan Laptop (Landscape)"
              hint="Rekomendasi 16:9 (1920x1080)."
              previewUrl={config.get_started_bg_desktop}
              fallbackUrl="/fotosekolah.png"
              uploading={uploading.get_started_bg_desktop}
              onFile={file => uploadAsset('get_started_desktop', 'get_started_bg_desktop', file)}
              previewClassName="h-24 object-cover bg-slate-900"
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
            />

            {/* 2. Gambar Tampilan Mobile */}
            <AssetUploader
              title="2. Tampilan Mobile (Portrait)"
              hint="Rekomendasi 9:16 (1080x1920)."
              previewUrl={config.get_started_bg_mobile}
              fallbackUrl="/fotosekolah.png"
              uploading={uploading.get_started_bg_mobile}
              onFile={file => uploadAsset('get_started_mobile', 'get_started_bg_mobile', file)}
              previewClassName="h-24 object-cover bg-slate-900"
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
            />
          </div>
        </div>
      </div>

      <div className="dash-card p-3 sm:p-4 space-y-3">
        <h2 className="font-bold text-slate-700 font-heading text-sm sm:text-base flex items-center gap-2 border-b border-slate-100 pb-2">
          <i className="fas fa-sliders-h text-blue-500" /> Identitas &amp; Tampilan Login
        </h2>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-0.5">Nama Sekolah (Form Login)</label>
            <input
              type="text"
              value={config.app_name ?? ''}
              onChange={e => setConfig(c => ({ ...c, app_name: e.target.value }))}
              className="input-modern h-8 py-1 text-xs"
              placeholder="Contoh: SMA Negeri 1 Sumberasih"
              style={{ userSelect: 'text' } as React.CSSProperties}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-0.5">Nama Ujian (Form Login)</label>
            <input
              type="text"
              value={config.exam_name ?? ''}
              onChange={e => setConfig(c => ({ ...c, exam_name: e.target.value }))}
              className="input-modern h-8 py-1 text-xs"
              placeholder="Contoh: PSAJ Online 2026"
              style={{ userSelect: 'text' } as React.CSSProperties}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-0.5">Nama Aplikasi (Sidebar)</label>
            <input
              type="text"
              value={config.app_sidebar_name ?? ''}
              onChange={e => setConfig(c => ({ ...c, app_sidebar_name: e.target.value }))}
              className="input-modern h-8 py-1 text-xs"
              placeholder="Contoh: Aplikasi Ujian SMANSASIH"
              style={{ userSelect: 'text' } as React.CSSProperties}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-0.5">Nama Footer</label>
            <input
              type="text"
              value={config.footer_name ?? ''}
              onChange={e => setConfig(c => ({ ...c, footer_name: e.target.value }))}
              className="input-modern h-8 py-1 text-xs"
              placeholder="Contoh: UJIAN ONLINE SMANSASIH"
              style={{ userSelect: 'text' } as React.CSSProperties}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
          <AssetUploader
            title="Logo Sekolah (Login)"
            hint="Rasio 1:1 (WebP otomatis)"
            previewUrl={config.app_logo}
            fallbackUrl="/logosekolah.png"
            uploading={uploading.app_logo}
            onFile={file => uploadAsset('logo', 'app_logo', file)}
            previewClassName="h-20 object-contain bg-slate-50"
            accept="image/png,image/jpeg,image/webp,image/gif"
          />

          <AssetUploader
            title="Logo Aplikasi (Sidebar)"
            hint="Ikon brand di sidebar"
            previewUrl={config.app_icon}
            fallbackUrl={config.app_logo || '/logosekolah.png'}
            uploading={uploading.app_icon}
            onFile={file => uploadAsset('app_icon', 'app_icon', file)}
            previewClassName="h-20 object-contain bg-slate-50 p-2"
            accept="image/png,image/jpeg,image/webp,image/gif"
          />

          <AssetUploader
            title="Background Login"
            hint="Foto landscape sekolah"
            previewUrl={config.app_background}
            fallbackUrl="/fotosekolah.png"
            uploading={uploading.app_background}
            onFile={file => uploadAsset('background', 'app_background', file)}
            previewClassName="h-20 object-cover bg-slate-100"
            accept="image/png,image/jpeg,image/webp,image/gif"
          />

          <AssetUploader
            title="Favicon"
            hint="Ikon tab browser (PNG)"
            previewUrl={config.app_favicon}
            fallbackUrl="/favicon.ico"
            uploading={uploading.app_favicon}
            onFile={file => uploadAsset('favicon', 'app_favicon', file)}
            previewClassName="h-20 object-contain bg-slate-50 p-3"
            accept="image/png,image/jpeg,image/webp,image/gif"
          />
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 border-t border-slate-100">
          <span className="text-xs font-semibold text-slate-600">Tampilkan Nilai ke Siswa:</span>
          <div className="grid grid-cols-2 gap-2 sm:w-auto">
            {[{ val: 'true', label: 'Ya, tampilkan' }, { val: 'false', label: 'Tidak, sembunyikan' }].map(opt => (
              <label
                key={opt.val}
                className={`flex items-center gap-2 cursor-pointer border rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${config.show_exam_result === opt.val
                  ? 'border-blue-300 bg-blue-50 text-blue-700'
                  : 'border-slate-200 hover:bg-slate-50'
                  }`}
              >
                <input
                  type="radio"
                  name="show_result"
                  value={opt.val}
                  checked={(config.show_exam_result ?? 'true') === opt.val}
                  onChange={() => setConfig(c => ({ ...c, show_exam_result: opt.val }))}
                />
                <span>{opt.label}</span>
              </label>
            ))}
          </div>
        </div>
      </div>

      {/* KARTU KEAMANAN & ANTI-BOCOR (ENTERPRISE) */}
      <div className="dash-card p-3 sm:p-4 space-y-3 border border-indigo-100 bg-gradient-to-br from-white via-indigo-50/15 to-blue-50/15">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2">
          <h2 className="font-bold text-slate-800 font-heading flex items-center gap-2 text-sm sm:text-base">
            <span className="w-7 h-7 rounded-lg bg-indigo-500/10 text-indigo-600 flex items-center justify-center text-xs">
              <i className="fas fa-shield-halved" />
            </span>
            <span>Keamanan &amp; Anti-Bocor Ujian</span>
          </h2>
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 border border-indigo-200 uppercase tracking-wider">
            FASE 1
          </span>
        </div>

        <div className="space-y-2.5">
          {/* Toggle 1: Dynamic Screen Watermark */}
          <div className="p-2.5 sm:p-3 rounded-xl border border-slate-200/80 bg-white">
            <div className="flex items-start sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold text-slate-800 flex items-center gap-2">
                  <i className="fas fa-fingerprint text-indigo-500" />
                  <span>Dynamic Screen Watermark (Anti-Foto HP)</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                  Menampilkan watermark identitas siswa (Nama &amp; NISN) secara samar di latar lembar soal.
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer flex-shrink-0 mt-0.5 sm:mt-0">
                <input
                  type="checkbox"
                  checked={config.exam_watermark_enabled === 'true'}
                  onChange={e => setConfig(c => ({ ...c, exam_watermark_enabled: e.target.checked ? 'true' : 'false' }))}
                  className="sr-only peer"
                />
                <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-indigo-600" />
              </label>
            </div>
          </div>

          {/* Toggle 2: Pembatasan Jaringan IP Sekolah */}
          <div className="p-2.5 sm:p-3 rounded-xl border border-slate-200/80 bg-white space-y-2">
            <div className="flex items-start sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold text-slate-800 flex items-center gap-2">
                  <i className="fas fa-network-wired text-blue-500" />
                  <span>Pembatasan Jaringan Sekolah (IP Whitelist)</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                  Hanya mengizinkan siswa membuka soal jika terhubung ke jaringan WiFi atau Lab sekolah yang didaftarkan.
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer flex-shrink-0 mt-0.5 sm:mt-0">
                <input
                  type="checkbox"
                  checked={config.exam_ip_restriction_enabled === 'true'}
                  onChange={e => setConfig(c => ({ ...c, exam_ip_restriction_enabled: e.target.checked ? 'true' : 'false' }))}
                  className="sr-only peer"
                />
                <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-blue-600" />
              </label>
            </div>

            {config.exam_ip_restriction_enabled === 'true' && (
              <div className="pt-2 border-t border-slate-100 space-y-2 fade-in">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                  <label className="block text-[11px] font-semibold text-slate-700">
                    Daftar IP / Subnet Sekolah yang Diizinkan:
                  </label>
                  <button
                    type="button"
                    onClick={insertMyIp}
                    disabled={fetchingIp}
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 text-[11px] font-semibold bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-lg transition-all border border-blue-200 self-start sm:self-auto"
                  >
                    <i className="fas fa-location-crosshairs text-[10px]" />
                    <span>{fetchingIp ? 'Mengecek...' : 'Gunakan IP Saya Saat Ini'}</span>
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={config.exam_allowed_ips ?? ''}
                  onChange={e => setConfig(c => ({ ...c, exam_allowed_ips: e.target.value }))}
                  placeholder="Contoh: 192.168.1.*, 10.0.0.0/24, atau 114.122.34.56 (pisahkan dengan baris baru atau koma)"
                  className="input-modern text-xs font-mono"
                  style={{ userSelect: 'text' } as React.CSSProperties}
                />
                <p className="text-[11px] text-slate-500 leading-snug">
                  Mendukung IP spesifik (<code className="text-blue-600 font-mono">192.168.1.50</code>), wildcard (<code className="text-blue-600 font-mono">192.168.1.*</code>), atau CIDR (<code className="text-blue-600 font-mono">10.0.0.0/24</code>).
                </p>
              </div>
            )}
          </div>

          {/* Toggle 3: Wajib Aplikasi Exam Browser Sekolah */}
          <div className="p-2.5 sm:p-3 rounded-xl border border-slate-200/80 bg-white space-y-2">
            <div className="flex items-start sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold text-slate-800 flex items-center gap-2">
                  <i className="fas fa-mobile-screen-button text-emerald-600" />
                  <span>Wajib Aplikasi Exam Browser Sekolah (Anti-Screenshot HP)</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                  Jika ON, siswa wajib masuk menggunakan aplikasi Exam Browser khusus milik sekolah (blokir Chrome/Safari biasa).
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer flex-shrink-0 mt-0.5 sm:mt-0">
                <input
                  type="checkbox"
                  checked={config.exam_browser_required === 'true'}
                  onChange={e => setConfig(c => ({ ...c, exam_browser_required: e.target.checked ? 'true' : 'false' }))}
                  className="sr-only peer"
                />
                <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600" />
              </label>
            </div>

            {config.exam_browser_required === 'true' && (
              <div className="pt-2 border-t border-slate-100 space-y-2.5 fade-in">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Token / User-Agent Exam Browser yang Diizinkan:
                  </label>
                  <textarea
                    rows={2}
                    value={config.exam_browser_allowed_tokens ?? 'SIMUTU-ExamBrowser'}
                    onChange={e => setConfig(c => ({ ...c, exam_browser_allowed_tokens: e.target.value }))}
                    placeholder="SIMUTU-ExamBrowser"
                    className="input-modern text-xs font-mono"
                    style={{ userSelect: 'text' } as React.CSSProperties}
                  />
                  <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                    Sesuaikan dengan token <code className="text-emerald-700 font-mono">USER_AGENT_TOKEN</code> di source APK Android &amp; iOS sekolah (pisahkan koma/baris baru jika lebih dari satu).
                  </p>
                </div>

                <div className="flex items-start sm:items-center justify-between gap-3 p-2 rounded-lg bg-slate-50 border border-slate-200/70">
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold text-slate-700">
                      Izinkan iPhone/iPad via PWA Layar Utama (Tanpa App Store)
                    </p>
                    <p className="text-[10.5px] text-slate-500 leading-snug">
                      Siswa iPhone yang menginstal SIMUTU ke Layar Utama (mode standalone + Guided Access) tetap diizinkan, sementara tab Safari/Chrome biasa tetap ditolak.
                    </p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer flex-shrink-0">
                    <input
                      type="checkbox"
                      checked={config.exam_browser_allow_ios_pwa === 'true'}
                      onChange={e => setConfig(c => ({ ...c, exam_browser_allow_ios_pwa: e.target.checked ? 'true' : 'false' }))}
                      className="sr-only peer"
                    />
                    <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600" />
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* Toggle 4: Pelacakan & Geofencing Lokasi Sekolah (GPS) */}
          <div className="p-2.5 sm:p-3 rounded-xl border border-slate-200/80 bg-white space-y-2">
            <div className="flex items-start sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold text-slate-800 flex items-center gap-2">
                  <i className="fas fa-location-dot text-rose-500" />
                  <span>Geofencing Lokasi Sekolah (GPS Anti-Joki Luar Ruangan)</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                  Mendeteksi jarak posisi HP/laptop siswa dari sekolah secara real-time di menu Pantauan Lokasi &amp; Perangkat (berfungsi baik saat Exam Browser ON maupun OFF).
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer flex-shrink-0 mt-0.5 sm:mt-0">
                <input
                  type="checkbox"
                  checked={config.exam_geofence_enabled === 'true'}
                  onChange={e => setConfig(c => ({ ...c, exam_geofence_enabled: e.target.checked ? 'true' : 'false' }))}
                  className="sr-only peer"
                />
                <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-rose-600" />
              </label>
            </div>

            {config.exam_geofence_enabled === 'true' && (
              <div className="pt-2 border-t border-slate-100 space-y-2.5 fade-in">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-700">
                    Koordinat Titik Pusat Sekolah &amp; Radius Jangkauan:
                  </span>
                  <button
                    type="button"
                    onClick={fillCurrentSchoolLocation}
                    disabled={fetchingSchoolCoords}
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 text-[11px] font-semibold bg-rose-50 text-rose-700 hover:bg-rose-100 rounded-lg transition-all border border-rose-200 self-start sm:self-auto"
                  >
                    <i className="fas fa-crosshairs text-[10px]" />
                    <span>{fetchingSchoolCoords ? 'Mengambil GPS...' : 'Ambil Koordinat Lokasi Saat Ini'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 mb-0.5">Latitude Sekolah</label>
                    <input
                      type="text"
                      value={config.exam_school_lat ?? ''}
                      onChange={e => setConfig(c => ({ ...c, exam_school_lat: e.target.value }))}
                      placeholder="-7.768123"
                      className="input-modern text-xs font-mono"
                      style={{ userSelect: 'text' } as React.CSSProperties}
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 mb-0.5">Longitude Sekolah</label>
                    <input
                      type="text"
                      value={config.exam_school_lng ?? ''}
                      onChange={e => setConfig(c => ({ ...c, exam_school_lng: e.target.value }))}
                      placeholder="113.149456"
                      className="input-modern text-xs font-mono"
                      style={{ userSelect: 'text' } as React.CSSProperties}
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 mb-0.5">Radius Sekolah (Meter)</label>
                    <input
                      type="number"
                      min={30}
                      max={10000}
                      value={config.exam_geofence_radius_m ?? '150'}
                      onChange={e => setConfig(c => ({ ...c, exam_geofence_radius_m: e.target.value }))}
                      className="input-modern text-xs font-mono"
                      style={{ userSelect: 'text' } as React.CSSProperties}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setConfig(c => ({ ...c, exam_geofence_mode: 'monitor' }))}
                    className={`p-2 rounded-lg border text-left transition-all ${
                      config.exam_geofence_mode !== 'block'
                        ? 'border-blue-500 bg-blue-50/70 text-blue-900'
                        : 'border-slate-200 bg-slate-50 text-slate-600'
                    }`}
                  >
                    <p className="text-[11px] font-bold">Mode Pantau &amp; Tandai Merah</p>
                    <p className="text-[10.5px] opacity-80">Siswa tetap bisa ujian, namun lokasi di luar sekolah langsung ditandai merah di radar Admin.</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfig(c => ({ ...c, exam_geofence_mode: 'block' }))}
                    className={`p-2 rounded-lg border text-left transition-all ${
                      config.exam_geofence_mode === 'block'
                        ? 'border-rose-500 bg-rose-50/70 text-rose-900'
                        : 'border-slate-200 bg-slate-50 text-slate-600'
                    }`}
                  >
                    <p className="text-[11px] font-bold">Mode Blokir Ketat</p>
                    <p className="text-[10.5px] opacity-80">Menahan akses soal jika siswa berada di luar radius sekolah, memakai Fake GPS, atau menolak izin lokasi.</p>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="dash-card p-3 sm:p-4 space-y-3">
        <h2 className="font-bold text-slate-700 font-heading text-sm sm:text-base flex items-center gap-2 border-b border-slate-100 pb-2">
          <i className="fas fa-database text-purple-500" /> Master Data
        </h2>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="space-y-2">
            <ListEditor
              title="Daftar Kelas"
              values={sortedKelas}
              value={newKelas}
              onChange={setNewKelas}
              onAdd={() => addListItem('kelas')}
              onRemove={item => {
                setListKelas(prev => formatClassListDisplay(prev).filter(v => v !== item));
                setMasterListDirty(true);
              }}
              placeholder="Tambah kelas baru..."
              badgeClass="bg-blue-100 text-blue-700"
            />
            <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 flex flex-wrap items-center gap-2">
              <span className="font-bold text-slate-700">{registeredRombelCount} rombel reguler terdaftar</span>
              {specialSplitClasses.length > 0 && (
                <span className="text-amber-700 font-medium">
                  ({specialSplitClasses.join(', ')} = kelas pemecahan XII-A, tidak dihitung sebagai rombel reguler)
                </span>
              )}
            </div>
          </div>

          <ListEditor
            title="Daftar Mata Pelajaran"
            values={sortedMapel}
            value={newMapel}
            onChange={setNewMapel}
            onAdd={() => addListItem('mapel')}
            onRemove={item => setListMapel(prev => prev.filter(v => v !== item))}
            placeholder="Tambah mapel baru..."
            badgeClass="bg-purple-100 text-purple-700"
          />
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
        <button
          onClick={save}
          disabled={saving}
          className="btn-primary h-9 px-5 rounded-xl text-xs sm:text-sm flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {saving ? <><i className="fas fa-circle-notch fa-spin" /> Menyimpan...</> : <><i className="fas fa-save" /> Simpan Pengaturan</>}
        </button>
        {saved && (
          <span className="text-green-600 font-semibold flex items-center gap-1.5 fade-in text-xs sm:text-sm">
            <i className="fas fa-check-circle" /> Tersimpan
          </span>
        )}
      </div>
    </div>
  );
}

function AssetUploader({
  title,
  hint,
  previewUrl,
  fallbackUrl,
  uploading,
  onFile,
  previewClassName,
  accept,
}: {
  title: string;
  hint: string;
  previewUrl: string;
  fallbackUrl: string;
  uploading: boolean;
  onFile: (file: File | null) => void;
  previewClassName: string;
  accept: string;
}) {
  return (
    <div className="border border-slate-200 rounded-xl p-2.5 space-y-2 bg-white">
      <div>
        <p className="text-xs font-semibold text-slate-700">{title}</p>
        <p className="text-[11px] text-slate-500">{hint}</p>
      </div>

      <div className="rounded-lg border border-slate-200 overflow-hidden bg-slate-50">
        <img src={previewUrl || fallbackUrl} alt={title} className={`w-full ${previewClassName}`} />
      </div>

      <label className={`w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-dashed text-xs font-semibold cursor-pointer transition-all ${uploading
        ? 'border-blue-300 bg-blue-50 text-blue-700'
        : 'border-slate-300 text-slate-600 hover:border-blue-300 hover:bg-blue-50'
        }`}>
        {uploading ? <><i className="fas fa-circle-notch fa-spin" /> Mengupload...</> : <><i className="fas fa-upload" /> Upload Gambar</>}
        <input
          type="file"
          accept={accept}
          className="hidden"
          onChange={e => onFile(e.target.files?.[0] || null)}
          disabled={uploading}
        />
      </label>
    </div>
  );
}

function ListEditor({
  title,
  values,
  value,
  onChange,
  onAdd,
  onRemove,
  placeholder,
  badgeClass,
}: {
  title: string;
  values: string[];
  value: string;
  onChange: (v: string) => void;
  onAdd: () => void;
  onRemove: (v: string) => void;
  placeholder: string;
  badgeClass: string;
}) {
  return (
    <div>
      <label className="block text-sm font-semibold text-slate-600 mb-2">{title}</label>

      <div className="flex flex-wrap gap-2 mb-3 min-h-[52px] max-h-40 overflow-y-auto p-2 bg-slate-50 rounded-xl border border-slate-200">
        {values.length === 0 && <span className="text-xs text-slate-400">Belum ada data.</span>}
        {values.map(item => (
          <span key={item} className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-1 rounded-lg ${badgeClass}`}>
            {item}
            <button
              onClick={() => onRemove(item)}
              className="ml-1 hover:text-red-600"
              type="button"
              aria-label={`Hapus ${item}`}
            >
              <i className="fas fa-times text-[10px]" />
            </button>
          </span>
        ))}
      </div>

      <div className="flex gap-2">
        <input
          type="text"
          value={value ?? ''}
          onChange={e => onChange(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onAdd();
            }
          }}
          placeholder={placeholder}
          className="input-modern flex-1 text-sm"
          style={{ userSelect: 'text' } as React.CSSProperties}
        />
        <button onClick={onAdd} type="button" className="btn-primary px-3 text-sm">
          <i className="fas fa-plus" />
        </button>
      </div>
    </div>
  );
}
