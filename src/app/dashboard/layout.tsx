'use client';
// src/app/dashboard/layout.tsx - Layout Admin/Guru (dengan sidebar)

import { Fragment, useState, useEffect, useRef } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import { SessionUser } from '@/types';
import {
  BRAND_CONFIG_CACHE_KEY,
  CONFIG_UPDATED_EVENT,
  DEFAULT_JENIS_UJIAN,
  pickNonEmptyString,
} from '@/lib/app-config-utils';
import { fetchAppConfigClient } from '@/lib/client-config-fetcher';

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

const menuAdmin: SidebarMenuItem[] = [
  { href: '/dashboard', icon: 'fa-tachometer-alt', label: 'Dashboard', section: 'Utama' },
  { href: '/dashboard/users', icon: 'fa-users', label: 'Data Pengguna', section: 'Pengguna & Akses' },
  { href: '/dashboard/pengguna-online', icon: 'fa-wifi', label: 'Pengguna Online', section: 'Pengguna & Akses' },
  { href: '/dashboard/kartu-ujian', icon: 'fa-id-card', label: 'Kartu Login', section: 'Pengguna & Akses' },
  { href: '/dashboard/bank-soal', icon: 'fa-database', label: 'Bank Soal', section: 'Soal & Pelaksanaan' },
  { href: '/dashboard/bank-soal/progres-pengumpulan-soal', icon: 'fa-chart-line', label: 'Progres Soal', section: 'Soal & Pelaksanaan' },
  { href: '/dashboard/exams', icon: 'fa-file-alt', label: 'Jadwal Ujian', section: 'Soal & Pelaksanaan' },
  { href: '/dashboard/monitor', icon: 'fa-satellite-dish', label: 'Monitor Ujian', section: 'Soal & Pelaksanaan' },
  { href: '/dashboard/hasil', icon: 'fa-clipboard-list', label: 'Koreksi & Jawaban', section: 'Evaluasi & Tindak Lanjut' },
  { href: '/dashboard/results', icon: 'fa-chart-bar', label: 'Rekap Nilai', section: 'Evaluasi & Tindak Lanjut' },
  { href: '/dashboard/analisis-ujian', icon: 'fa-chart-pie', label: 'Analisis Ujian', section: 'Evaluasi & Tindak Lanjut' },
  { href: '/dashboard/remidi-ujian', icon: 'fa-redo-alt', label: 'Remedial Ujian', section: 'Evaluasi & Tindak Lanjut' },
  { href: '/dashboard/config', icon: 'fa-cog', label: 'Pengaturan', section: 'Sistem' },
];

const menuGuru: SidebarMenuItem[] = [
  { href: '/dashboard', icon: 'fa-tachometer-alt', label: 'Dashboard', section: 'Utama' },
  { href: '/dashboard/bank-soal', icon: 'fa-database', label: 'Bank Soal', section: 'Materi & Administrasi' },
  { href: '/dashboard/kisi-kisi', icon: 'fa-list-check', label: 'Administrasi Soal', section: 'Materi & Administrasi' },
  { href: '/dashboard/bank-soal/progres-pengumpulan-soal', icon: 'fa-chart-line', label: 'Progres Soal', section: 'Materi & Administrasi' },
  { href: '/dashboard/supervisi-ujian', icon: 'fa-eye', label: 'Supervisi Soal', section: 'Materi & Administrasi' },
  { href: '/dashboard/hasil', icon: 'fa-clipboard-list', label: 'Koreksi & Jawaban', section: 'Evaluasi' },
  { href: '/dashboard/results', icon: 'fa-chart-bar', label: 'Rekap Nilai', section: 'Evaluasi' },
];
const menuKepalaSekolah: SidebarMenuItem[] = [
  { href: '/dashboard', icon: 'fa-tachometer-alt', label: 'Dashboard', section: 'Utama' },
  { href: '/dashboard/bank-soal', icon: 'fa-database', label: 'Bank Soal', section: 'Materi & Supervisi' },
  { href: '/dashboard/supervisi-ujian', icon: 'fa-eye', label: 'Supervisi Soal', section: 'Materi & Supervisi' },
  { href: '/dashboard/kisi-kisi', icon: 'fa-list-check', label: 'Administrasi Soal', section: 'Materi & Supervisi' },
  { href: '/dashboard/bank-soal/progres-pengumpulan-soal', icon: 'fa-chart-line', label: 'Progres Soal', section: 'Materi & Supervisi' },
  { href: '/dashboard/monitor', icon: 'fa-satellite-dish', label: 'Monitor Ujian', section: 'Pemantauan' },
  { href: '/dashboard/pengguna-online', icon: 'fa-wifi', label: 'Pengguna Online', section: 'Pemantauan' },
  { href: '/dashboard/hasil', icon: 'fa-clipboard-list', label: 'Koreksi & Jawaban', section: 'Evaluasi' },
  { href: '/dashboard/results', icon: 'fa-chart-bar', label: 'Rekap Nilai', section: 'Evaluasi' },
  { href: '/dashboard/analisis-ujian', icon: 'fa-chart-pie', label: 'Analisis Ujian', section: 'Evaluasi' },
];
const GURU_BLOCKED_PATH_PREFIXES = [
  '/dashboard/exams',
  '/dashboard/users',
  '/dashboard/kartu-ujian',
  '/dashboard/monitor',
  '/dashboard/pengguna-online',
  '/dashboard/ujian-susulan',
  '/dashboard/remidi-ujian',
  '/dashboard/analisis-ujian',
  '/dashboard/config',
];
const KEPALA_SEKOLAH_BLOCKED_PATH_PREFIXES = [
  '/dashboard/exams',
  '/dashboard/users',
  '/dashboard/kartu-ujian',
  '/dashboard/ujian-susulan',
  '/dashboard/remidi-ujian',
  '/dashboard/analisis-ujian',
  '/dashboard/config',
];

function isPathBlockedForGuru(path: string): boolean {
  return GURU_BLOCKED_PATH_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix}/`));
}

function isPathBlockedForKepalaSekolah(path: string): boolean {
  return KEPALA_SEKOLAH_BLOCKED_PATH_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix}/`));
}

interface SidebarMenuItem {
  href: string;
  icon: string;
  label: string;
  section?: string;
}

interface DashboardSidebarContentProps {
  collapsed: boolean;
  brandConfig: SidebarBrandConfig;
  role: SessionUser['role'] | undefined;
  username: string | undefined;
  userInitials: string;
  menu: SidebarMenuItem[];
  pathname: string;
  onNavigate: () => void;
  onLogout: () => void;
}

function DashboardSidebarContent({
  collapsed,
  brandConfig,
  role,
  username,
  userInitials,
  menu,
  pathname,
  onNavigate,
  onLogout,
}: DashboardSidebarContentProps) {
  return (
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
                {role === 'Admin'
                  ? 'Admin Panel'
                  : role === 'Kepala Sekolah'
                    ? 'Panel Kepala Sekolah'
                    : 'Panel Guru'}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-2 py-2 overflow-y-auto">
        {menu.map((item, idx) => {
          const prevSection = idx > 0 ? menu[idx - 1].section : undefined;
          const showSectionHeader = Boolean(item.section && item.section !== prevSection);
          return (
            <Fragment key={item.href}>
              {showSectionHeader && (
                !collapsed ? (
                  <p
                    className={`section-label text-[10px] text-indigo-200/75 font-semibold uppercase tracking-wider px-2.5 ${
                      idx === 0 ? 'mb-1' : 'mt-2.5 mb-1 pt-2 border-t border-white/10'
                    }`}
                  >
                    {item.section}
                  </p>
                ) : (
                  idx > 0 && <div className="my-1.5 mx-2 border-t border-white/15" />
                )
              )}
              <Link
                href={item.href}
                onClick={onNavigate}
                title={collapsed ? item.label : undefined}
                className={`sidebar-item ${pathname === item.href ? 'active' : ''}`}
              >
                <i className={`fas ${item.icon}`} />
                <span className="sidebar-text">{item.label}</span>
              </Link>
            </Fragment>
          );
        })}
      </nav>

      {/* Sidebar Footer: Mobile User Avatar & Logout (desktop sudah ada di pojok kanan atas) */}
      <div className="px-2 py-2 border-t border-white/15 space-y-1.5">
        <div
          className={`lg:hidden flex items-center gap-2 px-2 py-1.5 rounded-xl bg-white/10 border border-white/10 ${collapsed ? 'justify-center px-0' : ''}`}
          title={username ? `${username} (${role || ''})` : ''}
        >
          <div className="w-7 h-7 bg-gradient-to-br from-blue-400 to-blue-600 rounded-full flex items-center justify-center shadow-sm ring-1 ring-white/30 flex-shrink-0">
            <span className="text-white font-bold text-[11px] tracking-tight">{userInitials}</span>
          </div>
          <div className="user-info-text min-w-0 flex-1">
            <p className="text-xs font-semibold text-white truncate leading-tight">
              {username}
            </p>
            <p className="text-[10px] text-indigo-200/85 truncate leading-tight">
              {role}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className={`sidebar-item w-full text-left text-red-300 hover:text-red-200 hover:bg-red-500/10 mb-0 ${collapsed ? 'justify-center' : ''}`}
        >
          <i className="fas fa-sign-out-alt" />
          <span className="sidebar-text">Keluar</span>
        </button>
      </div>
    </>
  );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [session, setSession] = useState<SessionUser | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [brandConfig, setBrandConfig] = useState<SidebarBrandConfig>(DEFAULT_SIDEBAR_BRAND_CONFIG);
  const [onlineCount, setOnlineCount] = useState<number | null>(null);
  const lastPingAtRef = useRef<number>(0);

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
    const roleStr = String(s.role || '');
    const isSuperAdmin =
      (roleStr === 'Admin' || roleStr === 'Super Admin') &&
      s.userID?.trim().toLowerCase() === 'smansasihsmart';
    if (
      (roleStr === 'Admin' || roleStr === 'Super Admin') &&
      !isSuperAdmin &&
      (pathname === '/dashboard/config' || pathname.startsWith('/dashboard/config/'))
    ) {
      router.replace('/dashboard');
      return;
    }
    setSession(s);
  }, [pathname, router]);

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

    async function loadBrandConfig(force = false) {
      try {
        const data = await fetchAppConfigClient({ force });
        if (!data) return;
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

    void loadBrandConfig(false);
    const handleConfigUpdated = () => {
      void loadBrandConfig(true);
    };
    window.addEventListener(CONFIG_UPDATED_EVENT, handleConfigUpdated);
    return () => {
      active = false;
      window.removeEventListener(CONFIG_UPDATED_EVENT, handleConfigUpdated);
    };
  }, []);

  useEffect(() => {
    if (!session?.userID || !session?.token) return;
    let active = true;

    async function sendPresencePing(force = false) {
      if (!session?.userID || !session?.token) return;
      const now = Date.now();
      const minIntervalMs = document.hidden ? 105_000 : 45_000;
      if (!force && now - lastPingAtRef.current < minIntervalMs) return;
      lastPingAtRef.current = now;
      try {
        const res = await fetch('/api/presence/ping', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userID: session.userID,
            token: session.token,
            path: pathname,
            force,
          }),
          keepalive: true,
        });
        if (res.status === 401 && active) {
          try { sessionStorage.clear(); } catch { /* ignore */ }
          router.replace('/login?reason=session_expired');
        }
      } catch {
        // Abaikan error heartbeat non-kritis
      }
    }

    const canViewOnline =
      String(session.role || '') === 'Admin' ||
      String(session.role || '') === 'Super Admin' ||
      session.role === 'Kepala Sekolah';

    async function loadOnlineSummary() {
      if (!canViewOnline || !session?.userID || !session?.token || document.hidden) return;
      try {
        const res = await fetch(
          `/api/presence/online?userID=${encodeURIComponent(session.userID)}&token=${encodeURIComponent(session.token)}&summaryOnly=1`,
          { cache: 'no-store' }
        );
        if (res.status === 401 && active) {
          try { sessionStorage.clear(); } catch { /* ignore */ }
          router.replace('/login?reason=session_expired');
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as { counts?: { total?: unknown } };
        const total = Number(data?.counts?.total);
        if (active && Number.isFinite(total)) {
          setOnlineCount(Math.max(0, Math.floor(total)));
        }
      } catch {
        // Abaikan error polling ringkas
      }
    }

    void sendPresencePing(true);
    if (canViewOnline) {
      void loadOnlineSummary();
    }

    const pingInterval = window.setInterval(() => {
      void sendPresencePing(false);
    }, 50_000);

    const summaryInterval = canViewOnline
      ? window.setInterval(() => {
          void loadOnlineSummary();
        }, 30_000)
      : null;

    const handleVisibility = () => {
      if (!document.hidden) {
        void sendPresencePing(false);
        if (canViewOnline) void loadOnlineSummary();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      window.clearInterval(pingInterval);
      if (summaryInterval) window.clearInterval(summaryInterval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [session?.userID, session?.token, session?.role, pathname]);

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

  const isAdminOrSuper =
    String(session?.role || '') === 'Admin' ||
    String(session?.role || '') === 'Super Admin';
  const isSuperAdmin = isAdminOrSuper && session?.userID?.trim().toLowerCase() === 'smansasihsmart';

  const menu =
    isAdminOrSuper
      ? (isSuperAdmin ? menuAdmin : menuAdmin.filter(m => m.href !== '/dashboard/config'))
      : session?.role === 'Kepala Sekolah'
        ? menuKepalaSekolah
        : menuGuru;
  const userInitials = getUserInitials(session?.username);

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
        <DashboardSidebarContent
          collapsed={collapsed}
          brandConfig={brandConfig}
          role={session.role}
          username={session.username}
          userInitials={userInitials}
          menu={menu}
          pathname={pathname}
          onNavigate={() => setMobileOpen(false)}
          onLogout={handleLogout}
        />
      </aside>

      {/* Mobile sidebar overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="absolute inset-0 bg-slate-950/55 backdrop-blur-[2px]" onClick={() => setMobileOpen(false)} />
          <aside className="relative sidebar-bg w-80 max-w-[85vw] flex flex-col shadow-2xl shadow-slate-900/40">
            <DashboardSidebarContent
              collapsed={false}
              brandConfig={brandConfig}
              role={session.role}
              username={session.username}
              userInitials={userInitials}
              menu={menu}
              pathname={pathname}
              onNavigate={() => setMobileOpen(false)}
              onLogout={handleLogout}
            />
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
            {(session.role === 'Admin' || session.role === 'Kepala Sekolah') && (
              <Link
                href="/dashboard/pengguna-online"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200/80 shadow-sm transition-colors flex-shrink-0"
                title="Lihat siapa saja yang sedang online secara realtime"
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse flex-shrink-0" />
                <span className="tabular-nums whitespace-nowrap">
                  {onlineCount !== null ? `${onlineCount} Online` : 'Online'}
                </span>
              </Link>
            )}

            {brandConfig.activeJenisUjian && (
              <span
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200/80 shadow-sm truncate max-w-[260px]"
                title={`Jenis Ujian Aktif: ${brandConfig.activeJenisUjian}`}
              >
                <i className="fas fa-layer-group text-blue-500 text-[11px]" />
                <span className="truncate">{brandConfig.activeJenisUjian}</span>
              </span>
            )}

            <div className="flex items-center gap-2 pl-2 border-l border-slate-200/80 min-w-0">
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
        <main className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden w-full min-w-0 max-w-full p-2 sm:p-3 lg:p-4 compact-density bg-transparent flex flex-col">
          <div className="w-full max-w-full min-w-0 flex-1 flex flex-col min-h-0">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
