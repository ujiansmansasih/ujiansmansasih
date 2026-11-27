'use client';
// src/app/dashboard/layout.tsx - Layout Admin/Guru (dengan sidebar)

import { useState, useEffect } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import { SessionUser } from '@/types';
import {
  BRAND_CONFIG_CACHE_KEY,
  CONFIG_UPDATED_EVENT,
  DEFAULT_JENIS_UJIAN,
  pickNonEmptyString,
} from '@/lib/app-config-utils';

type DensityMode = 'normal' | 'compact' | 'super';
const DENSITY_STORAGE_KEY = 'psaj_dashboard_density_mode';

interface SidebarBrandConfig {
  appTitle: string;
  appIcon: string;
  activeJenisUjian: string;
}

const DEFAULT_SIDEBAR_BRAND_CONFIG: SidebarBrandConfig = {
  appTitle: 'Ujian Online',
  appIcon: '/logosekolah.png',
  activeJenisUjian: '',
};

function getUserInitials(name: string | undefined): string {
  const clean = String(name || '').trim();
  if (!clean) return 'U';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0].charAt(0)}${parts[1].charAt(0)}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

const menuAdmin = [
  { href: '/dashboard', icon: 'fa-tachometer-alt', label: 'Dashboard' },
  { href: '/dashboard/users', icon: 'fa-users', label: 'Manajemen User' },
  { href: '/dashboard/exams', icon: 'fa-file-alt', label: 'Manajemen Ujian' },
  { href: '/dashboard/bank-soal', icon: 'fa-database', label: 'Bank Soal' },
  { href: '/dashboard/bank-soal/progres-pengumpulan-soal', icon: 'fa-chart-line', label: 'Progres Soal' },
  { href: '/dashboard/kartu-ujian', icon: 'fa-id-card', label: 'Kartu Login' },
  { href: '/dashboard/monitor', icon: 'fa-satellite-dish', label: 'Monitor Ujian' },
  { href: '/dashboard/results', icon: 'fa-chart-bar', label: 'Rekap Nilai' },
  { href: '/dashboard/hasil', icon: 'fa-clipboard-list', label: 'Hasil Ujian' },
  { href: '/dashboard/ujian-susulan', icon: 'fa-user-clock', label: 'Ujian Susulan' },
  { href: '/dashboard/remidi-ujian', icon: 'fa-redo-alt', label: 'Remidi Ujian' },
  { href: '/dashboard/config', icon: 'fa-cog', label: 'Pengaturan' },
];

const menuGuru = [
  { href: '/dashboard', icon: 'fa-tachometer-alt', label: 'Dashboard' },
  { href: '/dashboard/bank-soal', icon: 'fa-database', label: 'Bank Soal' },
  { href: '/dashboard/kisi-kisi', icon: 'fa-list-check', label: 'Administrasi Soal' },
  { href: '/dashboard/bank-soal/progres-pengumpulan-soal', icon: 'fa-chart-line', label: 'Progres Soal' },
  { href: '/dashboard/supervisi-ujian', icon: 'fa-eye', label: 'Supervisi Soal' },
  { href: '/dashboard/results', icon: 'fa-chart-bar', label: 'Rekap Nilai' },
  { href: '/dashboard/hasil', icon: 'fa-clipboard-list', label: 'Hasil Ujian' },
];
const menuKepalaSekolah = [
  { href: '/dashboard', icon: 'fa-tachometer-alt', label: 'Dashboard' },
  { href: '/dashboard/bank-soal', icon: 'fa-database', label: 'Bank Soal' },
  { href: '/dashboard/supervisi-ujian', icon: 'fa-eye', label: 'Supervisi Soal' },
  { href: '/dashboard/kisi-kisi', icon: 'fa-list-check', label: 'Administrasi Soal' },
  { href: '/dashboard/bank-soal/progres-pengumpulan-soal', icon: 'fa-chart-line', label: 'Progres Soal' },
  { href: '/dashboard/monitor', icon: 'fa-satellite-dish', label: 'Monitor Ujian' },
  { href: '/dashboard/results', icon: 'fa-chart-bar', label: 'Rekap Ujian' },
  { href: '/dashboard/hasil', icon: 'fa-clipboard-list', label: 'Hasil Ujian' },
];
const SUPER_COMPACT_ROUTES = new Set([
  '/dashboard',
  '/dashboard/users',
  '/dashboard/exams',
  '/dashboard/bank-soal',
  '/dashboard/bank-soal/progres-pengumpulan-soal',
  '/dashboard/monitor',
  '/dashboard/results',
  '/dashboard/hasil',
  '/dashboard/ujian-susulan',
  '/dashboard/remidi-ujian',
  '/dashboard/kisi-kisi',
  '/dashboard/supervisi-ujian',
  '/dashboard/kartu-ujian',
  '/dashboard/config',
]);
const GURU_BLOCKED_PATH_PREFIXES = [
  '/dashboard/exams',
  '/dashboard/users',
  '/dashboard/kartu-ujian',
  '/dashboard/monitor',
  '/dashboard/ujian-susulan',
  '/dashboard/remidi-ujian',
  '/dashboard/config',
];
const KEPALA_SEKOLAH_BLOCKED_PATH_PREFIXES = [
  '/dashboard/exams',
  '/dashboard/users',
  '/dashboard/kartu-ujian',
  '/dashboard/ujian-susulan',
  '/dashboard/remidi-ujian',
  '/dashboard/config',
];

function isPathBlockedForGuru(path: string): boolean {
  return GURU_BLOCKED_PATH_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix}/`));
}

function isPathBlockedForKepalaSekolah(path: string): boolean {
  return KEPALA_SEKOLAH_BLOCKED_PATH_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix}/`));
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [session, setSession] = useState<SessionUser | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [density, setDensity] = useState<DensityMode>('compact');
  const [brandConfig, setBrandConfig] = useState<SidebarBrandConfig>(DEFAULT_SIDEBAR_BRAND_CONFIG);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) { router.replace('/login'); return; }
    const s: SessionUser = JSON.parse(raw);
    if (s.role === 'Siswa') { router.replace('/exam'); return; }
    if (s.role === 'Guru' && isPathBlockedForGuru(pathname)) {
      router.replace('/dashboard');
      return;
    }
    if (s.role === 'Kepala Sekolah' && isPathBlockedForKepalaSekolah(pathname)) {
      router.replace('/dashboard');
      return;
    }
    const isSuperAdmin = s.role === 'Admin' && s.userID?.trim().toLowerCase() === 'smansasihsmart';
    if (s.role === 'Admin' && !isSuperAdmin && (pathname === '/dashboard/config' || pathname.startsWith('/dashboard/config/'))) {
      router.replace('/dashboard');
      return;
    }
    setSession(s);
  }, [pathname, router]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(DENSITY_STORAGE_KEY);
      if (saved === 'normal' || saved === 'compact' || saved === 'super') {
        setDensity(saved);
      }
    } catch {
      // abaikan error localStorage di environment tertentu
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(DENSITY_STORAGE_KEY, density);
    } catch {
      // abaikan error localStorage di environment tertentu
    }
  }, [density]);

  useEffect(() => {
    let active = true;

    try {
      const cached = localStorage.getItem(BRAND_CONFIG_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached) as Partial<SidebarBrandConfig>;
        if (active) {
          setBrandConfig({
            appTitle: pickNonEmptyString(parsed.appTitle, DEFAULT_SIDEBAR_BRAND_CONFIG.appTitle),
            appIcon: pickNonEmptyString(parsed.appIcon, DEFAULT_SIDEBAR_BRAND_CONFIG.appIcon),
            activeJenisUjian: pickNonEmptyString(parsed.activeJenisUjian),
          });
        }
      }
    } catch {
      // abaikan cache error agar sidebar tetap dapat tampil
    }

    async function loadBrandConfig() {
      try {
        const res = await fetch('/api/config', { cache: 'no-store' });
        const data = await res.json();
        const appTitleRaw = pickNonEmptyString(
          data?.config?.app_sidebar_name,
          data?.config?.app_subtitle,
          data?.config?.app_name,
          DEFAULT_SIDEBAR_BRAND_CONFIG.appTitle
        );
        const appIconRaw = pickNonEmptyString(
          data?.config?.app_icon,
          data?.config?.app_logo,
          DEFAULT_SIDEBAR_BRAND_CONFIG.appIcon
        );
        const activeJenisUjianRaw = pickNonEmptyString(
          data?.config?.active_jenis_ujian,
          DEFAULT_JENIS_UJIAN
        );
        const nextConfig: SidebarBrandConfig = {
          appTitle: appTitleRaw,
          appIcon: appIconRaw,
          activeJenisUjian: activeJenisUjianRaw,
        };
        if (!active) return;
        setBrandConfig(nextConfig);
        try {
          localStorage.setItem(BRAND_CONFIG_CACHE_KEY, JSON.stringify(nextConfig));
        } catch {
          // abaikan cache write error
        }
      } catch {
        // abaikan kegagalan load config agar dashboard tidak terblokir
      }
    }

    void loadBrandConfig();
    const handleConfigUpdated = () => {
      void loadBrandConfig();
    };
    window.addEventListener(CONFIG_UPDATED_EVENT, handleConfigUpdated);
    return () => {
      active = false;
      window.removeEventListener(CONFIG_UPDATED_EVENT, handleConfigUpdated);
    };
  }, []);

  async function handleLogout() {
    if (!session) return;
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userID: session.userID, token: session.token }),
      });
    } finally {
      sessionStorage.clear();
      router.replace('/');
    }
  }

  const isSuperAdmin = session?.role === 'Admin' && session?.userID?.trim().toLowerCase() === 'smansasihsmart';

  const menu =
    session?.role === 'Admin'
      ? (isSuperAdmin ? menuAdmin : menuAdmin.filter(m => m.href !== '/dashboard/config'))
      : session?.role === 'Kepala Sekolah'
        ? menuKepalaSekolah
        : menuGuru;
  const superCompactActiveOnPage = SUPER_COMPACT_ROUTES.has(pathname);
  const effectiveDensity: DensityMode = density === 'super' && !superCompactActiveOnPage ? 'compact' : density;
  const superFallbackNotice = density === 'super' && !superCompactActiveOnPage;

  const densityClass =
    effectiveDensity === 'compact'
      ? 'compact-density'
      : effectiveDensity === 'super'
        ? 'super-compact-density'
        : '';
  const mainPaddingClass =
    effectiveDensity === 'super'
      ? 'p-1.5 sm:p-2.5 lg:p-3'
      : effectiveDensity === 'compact'
        ? 'p-2 sm:p-3 lg:p-4'
        : 'p-2.5 sm:p-3.5 lg:p-5';
  const mobileModeStyle =
    effectiveDensity === 'super'
      ? 'border-indigo-200 bg-indigo-50 text-indigo-600'
      : effectiveDensity === 'compact'
        ? 'border-blue-200 bg-blue-50 text-blue-600'
        : 'border-slate-200 bg-slate-50 text-slate-600';
  const mobileModeIcon =
    effectiveDensity === 'super'
      ? 'fa-layer-group'
      : effectiveDensity === 'compact'
        ? 'fa-compress'
        : 'fa-expand';
  const userInitials = getUserInitials(session?.username);

  function cycleDensityMode() {
    setDensity(prev => {
      if (prev === 'normal') return 'compact';
      if (prev === 'compact') return 'super';
      return 'normal';
    });
  }

  const SidebarContent = () => (
    <>
      {/* Header */}
      <div className={`flex items-center ${collapsed ? 'justify-center px-2' : 'justify-between px-3'} py-2.5 border-b border-white/15 backdrop-blur-[1px]`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-white/10 shadow-md shadow-blue-900/20 ring-1 ring-white/35 overflow-hidden flex items-center justify-center flex-shrink-0">
            <img
              src={brandConfig.appIcon || DEFAULT_SIDEBAR_BRAND_CONFIG.appIcon}
              alt="Logo aplikasi"
              className="w-full h-full object-contain p-1"
              onError={(e) => {
                e.currentTarget.src = DEFAULT_SIDEBAR_BRAND_CONFIG.appIcon;
              }}
            />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <p className="font-bold text-white text-xs sm:text-sm leading-tight tracking-wide sidebar-header-text truncate">
                {brandConfig.appTitle || DEFAULT_SIDEBAR_BRAND_CONFIG.appTitle}
              </p>
              <p className="text-indigo-200/90 text-[11px] sidebar-header-text">
                {session?.role === 'Admin'
                  ? 'Admin Panel'
                  : session?.role === 'Kepala Sekolah'
                    ? 'Panel Kepala Sekolah'
                    : 'Panel Guru'}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-2 py-2 overflow-y-auto">
        {!collapsed && <p className="section-label text-[10px] text-indigo-200/75 font-semibold uppercase tracking-wider px-2.5 mb-1">Menu</p>}
        {menu.map(item => (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setMobileOpen(false)}
            className={`sidebar-item ${pathname === item.href ? 'active' : ''}`}
          >
            <i className={`fas ${item.icon}`} />
            <span className="sidebar-text">{item.label}</span>
          </Link>
        ))}
      </nav>

      {/* Sidebar Footer: Mobile User Avatar & Logout (desktop sudah ada di pojok kanan atas) */}
      <div className="px-2 py-2 border-t border-white/15 space-y-1.5">
        <div
          className={`lg:hidden flex items-center gap-2 px-2 py-1.5 rounded-xl bg-white/10 border border-white/10 ${collapsed ? 'justify-center px-0' : ''}`}
          title={session ? `${session.username} (${session.role})` : ''}
        >
          <div className="w-7 h-7 bg-gradient-to-br from-blue-400 to-blue-600 rounded-full flex items-center justify-center shadow-sm ring-1 ring-white/30 flex-shrink-0">
            <span className="text-white font-bold text-[11px] tracking-tight">{userInitials}</span>
          </div>
          <div className="user-info-text min-w-0 flex-1">
            <p className="text-xs font-semibold text-white truncate leading-tight">
              {session?.username}
            </p>
            <p className="text-[10px] text-indigo-200/85 truncate leading-tight">
              {session?.role}
            </p>
          </div>
        </div>
        <button onClick={handleLogout} className={`sidebar-item w-full text-left text-red-300 hover:text-red-200 hover:bg-red-500/10 mb-0 ${collapsed ? 'justify-center' : ''}`}>
          <i className="fas fa-sign-out-alt" />
          <span className="sidebar-text">Keluar</span>
        </button>
      </div>
    </>
  );

  if (!session) return (
    <div className="min-h-screen flex items-center justify-center">
      <i className="fas fa-circle-notch fa-spin text-3xl text-blue-500" />
    </div>
  );

  return (
    <div className="flex h-screen bg-transparent overflow-hidden">
      {/* Desktop sidebar */}
      <aside
        className={`relative sidebar-bg hidden lg:flex flex-col flex-shrink-0 overflow-hidden transition-all duration-300 ${collapsed ? 'w-[72px] sidebar-collapsed' : 'w-56'}`}
      >
        <SidebarContent />
      </aside>

      {/* Mobile sidebar overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="absolute inset-0 bg-slate-950/55 backdrop-blur-[2px]" onClick={() => setMobileOpen(false)} />
          <aside className="relative sidebar-bg w-80 max-w-[85vw] flex flex-col shadow-2xl shadow-slate-900/40">
            <SidebarContent />
          </aside>
        </div>
      )}

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0 w-full overflow-hidden bg-transparent">
        {/* Top bar */}
        <header className="bg-white/85 backdrop-blur-md border-b border-slate-200/80 px-2.5 sm:px-3.5 lg:px-5 py-2 flex items-center justify-between flex-shrink-0 shadow-[0_8px_22px_-18px_rgba(15,23,42,0.45)] w-full min-w-0 sticky top-0 z-30">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden text-slate-600 hover:text-slate-900 w-9 h-9 inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white shadow-sm"
              aria-label="Buka menu navigasi"
            >
              <i className="fas fa-bars text-base" />
            </button>
            <button
              type="button"
              onClick={() => setCollapsed(v => !v)}
              className="hidden lg:inline-flex items-center justify-center w-9 h-9 rounded-xl border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 shadow-sm transition-all"
              aria-label={collapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'}
              title={collapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'}
            >
              <i className={`fas ${collapsed ? 'fa-indent' : 'fa-outdent'} text-sm`} />
            </button>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 ml-auto min-w-0">
            {brandConfig.activeJenisUjian && (
              <span
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200/80 shadow-sm truncate max-w-[240px]"
                title={`Jenis Ujian Aktif: ${brandConfig.activeJenisUjian}`}
              >
                <i className="fas fa-layer-group text-blue-500 text-[11px]" />
                <span className="truncate">{brandConfig.activeJenisUjian}</span>
              </span>
            )}

            <div className="hidden md:flex items-center rounded-xl border border-slate-200 bg-white/90 p-1 shadow-sm">
              <button
                type="button"
                onClick={() => setDensity('normal')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-lg transition-all ${
                  density === 'normal'
                    ? 'bg-slate-100 text-slate-800 shadow-sm'
                    : 'text-slate-500 hover:text-slate-700 hover:bg-slate-100/80'
                }`}
              >
                Normal
              </button>
              <button
                type="button"
                onClick={() => setDensity('compact')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-lg transition-all ${
                  density === 'compact'
                    ? 'bg-gradient-to-r from-blue-500 to-blue-600 text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-700 hover:bg-slate-100/80'
                }`}
              >
                Compact
              </button>
              <button
                type="button"
                onClick={() => setDensity('super')}
                title="Mode Super Compact (rapat maksimal)"
                className={`px-2.5 py-1 text-xs font-semibold rounded-lg transition-all ${
                  density === 'super'
                    ? 'bg-gradient-to-r from-blue-500 to-blue-700 text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-700 hover:bg-slate-100/80'
                }`}
              >
                Super
              </button>
            </div>
            <button
              type="button"
              onClick={cycleDensityMode}
              className={`md:hidden w-9 h-9 rounded-xl border bg-white shadow-sm flex items-center justify-center transition-all ${mobileModeStyle}`}
              title={`Mode tampilan: ${density === 'super' ? 'Super Compact' : density === 'compact' ? 'Compact' : 'Normal'}`}
            >
              <i className={`fas ${mobileModeIcon}`} />
            </button>
            <div className="flex items-center gap-2 pl-1 border-l border-slate-200/80 min-w-0">
              <span className="text-xs text-slate-600 font-medium hidden md:block truncate max-w-[180px]">
                {session.username}
              </span>
              <div
                className="w-8 h-8 bg-gradient-to-br from-blue-400 to-blue-600 rounded-full flex items-center justify-center shadow-sm ring-1 ring-blue-500/20 flex-shrink-0"
                title={`${session.username} (${session.role})`}
              >
                <span className="text-white font-bold text-xs tracking-tight">{userInitials}</span>
              </div>
            </div>
          </div>
        </header>

        {/* Page content */}
        <main className={`flex-1 min-h-0 overflow-y-auto overflow-x-hidden w-full min-w-0 max-w-full ${mainPaddingClass} ${densityClass} bg-transparent flex flex-col`}>
          <div className="w-full max-w-full min-w-0 flex-1 flex flex-col min-h-0">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
