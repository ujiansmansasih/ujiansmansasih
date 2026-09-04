'use client';

import { useEffect, useMemo, useState } from 'react';
import { SessionUser, UserRole } from '@/types';
import { compressImageClientSide } from '@/lib/client-image-compressor';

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
}

const DEFAULT_CONFIG: ConfigForm = {
  app_name: '',
  exam_name: '',
  app_sidebar_name: '',
  app_logo: '/logosekolah.png',
  app_icon: '/logosekolah.png',
  app_background: '/fotosekolah.png',
  app_favicon: '/favicon.ico',
  footer_name: 'UJIAN ONLINE SMANSASIH',
  show_exam_result: 'true',
  active_jenis_ujian: 'Sumatif Akhir Tahun',
  get_started_theme: 'default',
  get_started_bg_desktop: '',
  get_started_bg_mobile: '',
  exam_watermark_enabled: 'true',
  exam_ip_restriction_enabled: 'false',
  exam_allowed_ips: '',
};

const STAFF_ROLES: UserRole[] = ['Admin', 'Guru', 'Kepala Sekolah', 'Siswa'];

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
    if (nextSession.userID?.trim().toLowerCase() !== 'smansasihsmart') {
      window.location.href = '/dashboard';
      return;
    }
    setSession(nextSession);

    async function loadConfig() {
      try {
        const res = await fetch('/api/config');
        const d = await res.json();
        if (d.config) {
          setConfig(c => ({
            ...c,
            app_name: toSafeString(d.config.app_name, c.app_name),
            exam_name: toSafeString(d.config.exam_name, toSafeString(d.config.app_subtitle, c.exam_name)),
            app_sidebar_name: toSafeString(d.config.app_sidebar_name, toSafeString(d.config.app_subtitle, c.app_sidebar_name)),
            app_logo: toSafeString(d.config.app_logo, c.app_logo),
            app_icon: toSafeString(d.config.app_icon, toSafeString(d.config.app_logo, c.app_icon)),
            app_background: toSafeString(d.config.app_background, c.app_background),
            app_favicon: toSafeString(d.config.app_favicon, c.app_favicon),
            footer_name: toSafeString(d.config.footer_name, c.footer_name),
            show_exam_result: toSafeString(d.config.show_exam_result, c.show_exam_result) === 'false' ? 'false' : 'true',
            active_jenis_ujian: toSafeString(d.config.active_jenis_ujian, 'Sumatif Akhir Tahun'),
            get_started_theme: toSafeString(d.config.get_started_theme, 'default') === 'custom' ? 'custom' : 'default',
            get_started_bg_desktop: toSafeString(d.config.get_started_bg_desktop, ''),
            get_started_bg_mobile: toSafeString(d.config.get_started_bg_mobile, ''),
            exam_watermark_enabled: toSafeString(d.config.exam_watermark_enabled, 'true') === 'false' ? 'false' : 'true',
            exam_ip_restriction_enabled: toSafeString(d.config.exam_ip_restriction_enabled, 'false') === 'true' ? 'true' : 'false',
            exam_allowed_ips: toSafeString(d.config.exam_allowed_ips, ''),
          }));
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

  const sortedKelas = useMemo(
    () => [...listKelas].sort((a, b) => a.localeCompare(b, 'id', { sensitivity: 'base' })),
    [listKelas]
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
    setSaving(true);
    const res = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        adminID: session.userID,
        userID: session.userID,
        token: session.token,
        session_token: session.token,
        updates: config,
        listKelas: sortedKelas,
        listMapel: sortedMapel,
      }),
    });
    const data = await res.json();
    if (data.success) {
      try {
        localStorage.setItem(
          'simutu_getstarted_theme_cache',
          JSON.stringify({
            theme: config.get_started_theme || 'default',
            bgDesktop: config.get_started_bg_desktop || '',
            bgMobile: config.get_started_bg_mobile || '',
            appName: config.app_name || 'SMA NEGERI 1 SUMBERASIH',
            activeJenisUjian: config.active_jenis_ujian || 'Sumatif Akhir Tahun',
          })
        );
      } catch {}
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } else {
      alert(data.message);
    }
    setSaving(false);
  }

  function addListItem(kind: 'kelas' | 'mapel') {
    if (kind === 'kelas') {
      const v = newKelas.trim();
      if (!v) return;
      setListKelas(prev => Array.from(new Set([...prev, v])));
      setNewKelas('');
      return;
    }
    const v = newMapel.trim();
    if (!v) return;
    setListMapel(prev => Array.from(new Set([...prev, v])));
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

  if (session?.role !== 'Admin') {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center text-slate-400">
          <i className="fas fa-lock text-5xl mb-3 block" />
          Halaman ini hanya untuk Admin.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-5 fade-in max-w-5xl pb-6">
      <div className="sticky top-0 z-20 bg-white/80 backdrop-blur-md py-2.5 px-1 border-b border-slate-200/70 -mx-1 flex-shrink-0">
        <h1 className="text-xl sm:text-2xl font-bold text-slate-800 font-heading">Pengaturan Aplikasi</h1>
        <p className="text-slate-500 text-sm">Kelola jenis ujian, tema tampilan get started, identitas sekolah, logo, favicon, dan data master.</p>
      </div>

      {/* Panel Jenis Ujian Aktif */}
      <div className="dash-card p-4 sm:p-5 space-y-4 border-2 border-blue-500/30 bg-gradient-to-br from-blue-50/50 via-white to-indigo-50/30 shadow-md">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-blue-100 pb-3">
          <div>
            <h2 className="font-bold text-slate-800 font-heading flex items-center gap-2 text-base sm:text-lg">
              <i className="fas fa-layer-group text-blue-600" /> Jenis Ujian Aktif
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Pilih periode ujian yang aktif. Data Ujian, Bank Soal, dan Nilai akan menyesuaikan dengan jenis ujian yang aktif tanpa menghapus data periode lainnya.
            </p>
          </div>
          <span className="self-start sm:self-auto px-3 py-1 rounded-full text-xs font-bold bg-blue-100 text-blue-700 border border-blue-200">
            Aktif: {config.active_jenis_ujian || 'Sumatif Akhir Tahun'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { id: 'Penilaian Tengah Semester Ganjil', label: 'Penilaian Tengah Semester Ganjil', desc: 'PTS Ganjil / PTS 1', icon: 'fa-calendar-alt' },
            { id: 'Sumatif Akhir Semester', label: 'Sumatif Akhir Semester', desc: 'SAS / PAS Ganjil', icon: 'fa-book-reader' },
            { id: 'Penilaian Tengah Semester Genap', label: 'Penilaian Tengah Semester Genap', desc: 'PTS Genap / PTS 2', icon: 'fa-calendar-check' },
            { id: 'Sumatif Akhir Tahun', label: 'Sumatif Akhir Tahun', desc: 'SAT / PAT / UKK Genap', icon: 'fa-graduation-cap' },
          ].map(item => {
            const isSelected = (config.active_jenis_ujian || 'Sumatif Akhir Tahun') === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setConfig(c => ({ ...c, active_jenis_ujian: item.id, exam_name: item.id }))}
                className={`text-left p-3.5 rounded-xl border-2 transition-all relative flex flex-col justify-between ${
                  isSelected
                    ? 'border-blue-600 bg-white shadow-md shadow-blue-500/10 ring-2 ring-blue-500/20'
                    : 'border-slate-200 bg-white/70 hover:border-blue-300 hover:bg-white text-slate-600'
                }`}
              >
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${isSelected ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
                    <i className={`fas ${item.icon} text-sm`} />
                  </div>
                  {isSelected && (
                    <span className="flex items-center gap-1 text-[10px] font-bold text-green-700 bg-green-100 px-2 py-0.5 rounded-full border border-green-200">
                      <i className="fas fa-check-circle" /> AKTIF
                    </span>
                  )}
                </div>
                <div>
                  <p className={`text-xs font-bold ${isSelected ? 'text-blue-900' : 'text-slate-800'}`}>{item.label}</p>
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
      <div className="dash-card p-4 sm:p-5 space-y-4 border-2 border-indigo-500/30 bg-gradient-to-br from-indigo-50/50 via-white to-purple-50/30 shadow-md">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-indigo-100 pb-3">
          <div>
            <h2 className="font-bold text-slate-800 font-heading flex items-center gap-2 text-base sm:text-lg">
              <i className="fas fa-palette text-indigo-600" /> Pengaturan Tema
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Atur tampilan halaman Get Started saja. Pilih antara <b>Tema default</b> atau <b>Tema Pilihan</b> berbasis visual kustom gambar laptop & mobile.
            </p>
          </div>
          <span className="self-start sm:self-auto px-3 py-1 rounded-full text-xs font-bold bg-indigo-100 text-indigo-700 border border-indigo-200">
            Aktif: {config.get_started_theme === 'custom' ? 'Tema Pilihan' : 'Tema default'}
          </span>
        </div>

        {/* Pilihan 2 Tema */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {/* Opsi 1: Tema Default */}
          <button
            type="button"
            onClick={() => setConfig(c => ({ ...c, get_started_theme: 'default' }))}
            className={`text-left p-4 rounded-xl border-2 transition-all relative flex flex-col justify-between ${
              (config.get_started_theme || 'default') === 'default'
                ? 'border-indigo-600 bg-white shadow-md shadow-indigo-500/10 ring-2 ring-indigo-500/20'
                : 'border-slate-200 bg-white/70 hover:border-indigo-300 hover:bg-white text-slate-600'
            }`}
          >
            <div className="flex items-start justify-between gap-2 mb-2">
              <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${
                (config.get_started_theme || 'default') === 'default' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-500'
              }`}>
                <i className="fas fa-desktop text-base" />
              </div>
              {(config.get_started_theme || 'default') === 'default' && (
                <span className="flex items-center gap-1 text-[10px] font-bold text-green-700 bg-green-100 px-2 py-0.5 rounded-full border border-green-200">
                  <i className="fas fa-check-circle" /> AKTIF
                </span>
              )}
            </div>
            <div>
              <p className={`text-sm font-bold ${(config.get_started_theme || 'default') === 'default' ? 'text-indigo-950' : 'text-slate-800'}`}>
                Tema default
              </p>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Tampilan antarmuka interaktif standar SIMUTU: logo bersinar floating, badge sekolah & ujian, 4 kartu akses role, dan bento fitur unggulan.
              </p>
            </div>
          </button>

          {/* Opsi 2: Tema Pilihan */}
          <button
            type="button"
            onClick={() => setConfig(c => ({ ...c, get_started_theme: 'custom' }))}
            className={`text-left p-4 rounded-xl border-2 transition-all relative flex flex-col justify-between ${
              config.get_started_theme === 'custom'
                ? 'border-indigo-600 bg-white shadow-md shadow-indigo-500/10 ring-2 ring-indigo-500/20'
                : 'border-slate-200 bg-white/70 hover:border-indigo-300 hover:bg-white text-slate-600'
            }`}
          >
            <div className="flex items-start justify-between gap-2 mb-2">
              <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${
                config.get_started_theme === 'custom' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-500'
              }`}>
                <i className="fas fa-image text-base" />
              </div>
              {config.get_started_theme === 'custom' && (
                <span className="flex items-center gap-1 text-[10px] font-bold text-green-700 bg-green-100 px-2 py-0.5 rounded-full border border-green-200">
                  <i className="fas fa-check-circle" /> AKTIF
                </span>
              )}
            </div>
            <div>
              <p className={`text-sm font-bold ${config.get_started_theme === 'custom' ? 'text-indigo-950' : 'text-slate-800'}`}>
                Tema Pilihan
              </p>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Tampilan visual kustom dengan mengunggah gambar latar/banner khusus terpisah untuk perangkat laptop dan mobile.
              </p>
            </div>
          </button>
        </div>

        {/* Upload 2 Gambar untuk Tema Pilihan (Laptop & Mobile) */}
        <div className="space-y-3 pt-2">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 border-t border-indigo-100 pt-3">
            <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
              <i className="fas fa-cloud-upload-alt text-indigo-500" /> Upload 2 Gambar Visual Tema Pilihan
            </h3>
            <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full self-start sm:self-auto">
              <i className="fas fa-compress-arrows-alt mr-1" /> Kompresi Otomatis Tanpa Mengurangi Kualitas
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* 1. Gambar Tampilan Laptop */}
            <AssetUploader
              title="1. Gambar Tampilan Laptop (Landscape)"
              hint="Rekomendasi rasio landscape (16:9 atau 1920x1080). Otomatis dikompresi WebP tajam & ringan."
              previewUrl={config.get_started_bg_desktop}
              fallbackUrl="/fotosekolah.png"
              uploading={uploading.get_started_bg_desktop}
              onFile={file => uploadAsset('get_started_desktop', 'get_started_bg_desktop', file)}
              previewClassName="h-36 object-cover bg-slate-900"
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
            />

            {/* 2. Gambar Tampilan Mobile */}
            <AssetUploader
              title="2. Gambar Tampilan Mobile (Portrait)"
              hint="Rekomendasi rasio portrait (9:16 atau 1080x1920). Otomatis dikompresi WebP tajam & ringan."
              previewUrl={config.get_started_bg_mobile}
              fallbackUrl="/fotosekolah.png"
              uploading={uploading.get_started_bg_mobile}
              onFile={file => uploadAsset('get_started_mobile', 'get_started_bg_mobile', file)}
              previewClassName="h-36 object-cover bg-slate-900"
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
            />
          </div>
        </div>
      </div>

      <div className="dash-card p-4 sm:p-5 space-y-4">
        <h2 className="font-bold text-slate-700 font-heading flex items-center gap-2 border-b border-slate-100 pb-3">
          <i className="fas fa-sliders-h text-blue-500" /> Identitas & Tampilan Login
        </h2>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-semibold text-slate-600 mb-1">Nama Sekolah (Form Login)</label>
            <input
              type="text"
              value={config.app_name ?? ''}
              onChange={e => setConfig(c => ({ ...c, app_name: e.target.value }))}
              className="input-modern"
              placeholder="Contoh: SMA Negeri 1 Sumberasih"
              style={{ userSelect: 'text' } as React.CSSProperties}
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-600 mb-1">Nama Ujian (Form Login)</label>
            <input
              type="text"
              value={config.exam_name ?? ''}
              onChange={e => setConfig(c => ({ ...c, exam_name: e.target.value }))}
              className="input-modern"
              placeholder="Contoh: PSAJ Online 2026"
              style={{ userSelect: 'text' } as React.CSSProperties}
            />
          </div>

          <div className="lg:col-span-2">
            <label className="block text-sm font-semibold text-slate-600 mb-1">Nama Aplikasi (Sidebar)</label>
            <input
              type="text"
              value={config.app_sidebar_name ?? ''}
              onChange={e => setConfig(c => ({ ...c, app_sidebar_name: e.target.value }))}
              className="input-modern"
              placeholder="Contoh: Aplikasi Ujian SMANSASIH"
              style={{ userSelect: 'text' } as React.CSSProperties}
            />
          </div>

          <div className="lg:col-span-2">
            <label className="block text-sm font-semibold text-slate-600 mb-1">Nama Footer</label>
            <input
              type="text"
              value={config.footer_name ?? ''}
              onChange={e => setConfig(c => ({ ...c, footer_name: e.target.value }))}
              className="input-modern"
              placeholder="Contoh: UJIAN ONLINE SMANSASIH"
              style={{ userSelect: 'text' } as React.CSSProperties}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-4 gap-4">
          <AssetUploader
            title="Logo Sekolah (Form Login)"
            hint="Rekomendasi PNG/JPG rasio 1:1, otomatis dikompres WebP"
            previewUrl={config.app_logo}
            fallbackUrl="/logosekolah.png"
            uploading={uploading.app_logo}
            onFile={file => uploadAsset('logo', 'app_logo', file)}
            previewClassName="h-28 object-contain bg-slate-50"
            accept="image/png,image/jpeg,image/webp,image/gif"
          />

          <AssetUploader
            title="Logo Aplikasi (Sidebar)"
            hint="Ikon brand di sidebar admin/guru/kepala sekolah"
            previewUrl={config.app_icon}
            fallbackUrl={config.app_logo || '/logosekolah.png'}
            uploading={uploading.app_icon}
            onFile={file => uploadAsset('app_icon', 'app_icon', file)}
            previewClassName="h-28 object-contain bg-slate-50 p-4"
            accept="image/png,image/jpeg,image/webp,image/gif"
          />

          <AssetUploader
            title="Background Login"
            hint="Rekomendasi foto landscape. Otomatis dikompres agar stabil di mobile/laptop"
            previewUrl={config.app_background}
            fallbackUrl="/fotosekolah.png"
            uploading={uploading.app_background}
            onFile={file => uploadAsset('background', 'app_background', file)}
            previewClassName="h-28 object-cover bg-slate-100"
            accept="image/png,image/jpeg,image/webp,image/gif"
          />

          <AssetUploader
            title="Favicon"
            hint="Ukuran kecil, otomatis dikonversi PNG agar kompatibel browser"
            previewUrl={config.app_favicon}
            fallbackUrl="/favicon.ico"
            uploading={uploading.app_favicon}
            onFile={file => uploadAsset('favicon', 'app_favicon', file)}
            previewClassName="h-28 object-contain bg-slate-50 p-6"
            accept="image/png,image/jpeg,image/webp,image/gif"
          />
        </div>

        <div className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-700">
          Gambar upload otomatis dikompres agar ringan, stabil saat load, dan lebih hemat storage Supabase.
        </div>

        <div>
          <label className="block text-sm font-semibold text-slate-600 mb-2">Tampilkan Nilai ke Siswa</label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {[{ val: 'true', label: 'Ya, tampilkan nilai' }, { val: 'false', label: 'Tidak, sembunyikan nilai' }].map(opt => (
              <label
                key={opt.val}
                className={`flex items-center gap-2 cursor-pointer border rounded-xl px-3 py-2 text-sm transition-all ${
                  config.show_exam_result === opt.val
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
      <div className="dash-card p-4 sm:p-5 space-y-5 border border-indigo-100 bg-gradient-to-br from-white via-indigo-50/20 to-blue-50/20">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="font-bold text-slate-800 font-heading flex items-center gap-2 text-sm sm:text-base">
            <span className="w-8 h-8 rounded-lg bg-indigo-500/10 text-indigo-600 flex items-center justify-center text-sm">
              <i className="fas fa-shield-halved" />
            </span>
            <span>Keamanan & Anti-Bocor Ujian (Enterprise)</span>
          </h2>
          <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-700 border border-indigo-200 uppercase tracking-wider">
            FASE 1
          </span>
        </div>

        <div className="space-y-3.5">
          {/* Toggle 1: Dynamic Screen Watermark */}
          <div className="p-3.5 sm:p-4 rounded-2xl border border-slate-200/80 bg-white shadow-sm space-y-2">
            <div className="flex items-start sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-800 flex items-center gap-2">
                  <i className="fas fa-fingerprint text-indigo-500" />
                  <span>Dynamic Screen Watermark (Anti-Foto HP)</span>
                </p>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  Menampilkan watermark identitas siswa (Nama & NISN) secara samar di latar lembar soal. Siswa tetap membaca dengan sangat nyaman, namun jika layar difoto via HP lain, identitas siswa langsung tertangkap kamera secara jelas.
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer flex-shrink-0 mt-1 sm:mt-0">
                <input
                  type="checkbox"
                  checked={config.exam_watermark_enabled === 'true'}
                  onChange={e => setConfig(c => ({ ...c, exam_watermark_enabled: e.target.checked ? 'true' : 'false' }))}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600" />
              </label>
            </div>
          </div>

          {/* Toggle 2: Pembatasan Jaringan IP Sekolah */}
          <div className="p-3.5 sm:p-4 rounded-2xl border border-slate-200/80 bg-white shadow-sm space-y-3">
            <div className="flex items-start sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-800 flex items-center gap-2">
                  <i className="fas fa-network-wired text-blue-500" />
                  <span>Pembatasan Jaringan Sekolah (IP Whitelist)</span>
                </p>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  Hanya mengizinkan siswa membuka soal jika terhubung ke jaringan WiFi atau Lab sekolah yang didaftarkan. Siswa di luar jaringan resmi sekolah akan ditolak otomatis.
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer flex-shrink-0 mt-1 sm:mt-0">
                <input
                  type="checkbox"
                  checked={config.exam_ip_restriction_enabled === 'true'}
                  onChange={e => setConfig(c => ({ ...c, exam_ip_restriction_enabled: e.target.checked ? 'true' : 'false' }))}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600" />
              </label>
            </div>

            {config.exam_ip_restriction_enabled === 'true' && (
              <div className="pt-3 border-t border-slate-100 space-y-2.5 fade-in">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Daftar IP / Subnet Sekolah yang Diizinkan:
                  </label>
                  <button
                    type="button"
                    onClick={insertMyIp}
                    disabled={fetchingIp}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-xl transition-all border border-blue-200 self-start sm:self-auto"
                  >
                    <i className="fas fa-location-crosshairs text-[11px]" />
                    <span>{fetchingIp ? 'Mengecek...' : 'Gunakan IP Saya Saat Ini'}</span>
                  </button>
                </div>
                <textarea
                  rows={3}
                  value={config.exam_allowed_ips ?? ''}
                  onChange={e => setConfig(c => ({ ...c, exam_allowed_ips: e.target.value }))}
                  placeholder="Contoh: 192.168.1.*, 10.0.0.0/24, atau 114.122.34.56 (pisahkan dengan baris baru atau koma)"
                  className="input-modern text-xs font-mono"
                  style={{ userSelect: 'text' } as React.CSSProperties}
                />
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Mendukung format IP spesifik (misal <code className="text-blue-600 font-mono">192.168.1.50</code>), wildcard (misal <code className="text-blue-600 font-mono">192.168.1.*</code>), maupun CIDR subnet lab (misal <code className="text-blue-600 font-mono">10.0.0.0/24</code>).
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="dash-card p-4 sm:p-5 space-y-4">
        <h2 className="font-bold text-slate-700 font-heading flex items-center gap-2 border-b border-slate-100 pb-3">
          <i className="fas fa-database text-purple-500" /> Master Data
        </h2>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ListEditor
            title="Daftar Kelas"
            values={sortedKelas}
            value={newKelas}
            onChange={setNewKelas}
            onAdd={() => addListItem('kelas')}
            onRemove={item => setListKelas(prev => prev.filter(v => v !== item))}
            placeholder="Tambah kelas baru..."
            badgeClass="bg-blue-100 text-blue-700"
          />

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

      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <button
          onClick={save}
          disabled={saving}
          className="btn-primary px-6 py-3 rounded-xl flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {saving ? <><i className="fas fa-circle-notch fa-spin" /> Menyimpan...</> : <><i className="fas fa-save" /> Simpan Pengaturan</>}
        </button>
        {saved && (
          <span className="text-green-600 font-semibold flex items-center gap-2 fade-in text-sm">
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
    <div className="border border-slate-200 rounded-2xl p-3 space-y-3 bg-white">
      <div>
        <p className="text-sm font-semibold text-slate-700">{title}</p>
        <p className="text-xs text-slate-500">{hint}</p>
      </div>

      <div className="rounded-xl border border-slate-200 overflow-hidden bg-slate-50">
        <img src={previewUrl || fallbackUrl} alt={title} className={`w-full ${previewClassName}`} />
      </div>

      <label className={`w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border-2 border-dashed text-sm font-semibold cursor-pointer transition-all ${
        uploading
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
