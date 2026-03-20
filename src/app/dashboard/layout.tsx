'use client';
// src/app/dashboard/layout.tsx — Layout Admin/Guru (dengan sidebar)

import { useState, useEffect } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import { SessionUser } from '@/types';

const menuAdmin = [
  { href: '/dashboard', icon: 'fa-tachometer-alt', label: 'Dashboard' },
  { href: '/dashboard/exams', icon: 'fa-file-alt', label: 'Manajemen Ujian' },
  { href: '/dashboard/bank-soal', icon: 'fa-database', label: 'Bank Soal' },
  { href: '/dashboard/users', icon: 'fa-users', label: 'Manajemen User' },
  { href: '/dashboard/monitor', icon: 'fa-satellite-dish', label: 'Monitor Ujian' },
  { href: '/dashboard/results', icon: 'fa-chart-bar', label: 'Rekap Nilai' },
  { href: '/dashboard/hasil', icon: 'fa-clipboard-list', label: 'Hasil Ujian' },
  { href: '/dashboard/images', icon: 'fa-link', label: 'Link Gambar' },
  { href: '/dashboard/config', icon: 'fa-cog', label: 'Konfigurasi' },
];

const menuGuru = [
  { href: '/dashboard', icon: 'fa-tachometer-alt', label: 'Dashboard' },
  { href: '/dashboard/exams', icon: 'fa-file-alt', label: 'Manajemen Ujian' },
  { href: '/dashboard/bank-soal', icon: 'fa-database', label: 'Bank Soal' },
  { href: '/dashboard/results', icon: 'fa-chart-bar', label: 'Rekap Nilai' },
  { href: '/dashboard/hasil', icon: 'fa-clipboard-list', label: 'Hasil Ujian' },
  { href: '/dashboard/images', icon: 'fa-link', label: 'Link Gambar' },
];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [session, setSession] = useState<SessionUser | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) { router.replace('/login'); return; }
    const s: SessionUser = JSON.parse(raw);
    if (s.role === 'Siswa') { router.replace('/exam'); return; }
    setSession(s);
  }, [router]);

  function handleLogout() {
    if (!session) return;
    fetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userID: session.userID }),
    });
    sessionStorage.clear();
    router.replace('/login');
  }

  const menu = session?.role === 'Admin' ? menuAdmin : menuGuru;

  const SidebarContent = () => (
    <>
      {/* Header */}
      <div className={`flex items-center px-4 py-3 border-b border-white/10 ${collapsed ? 'justify-center' : 'justify-between'}`}>
        {!collapsed && (
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 bg-blue-500 rounded-xl flex items-center justify-center">
              <i className="fas fa-graduation-cap text-white text-lg" />
            </div>
            <div>
              <p className="font-bold text-white text-sm leading-tight sidebar-header-text">Ujian Online</p>
              <p className="text-indigo-300 text-xs sidebar-header-text">Admin Panel</p>
            </div>
          </div>
        )}
        <button
          onClick={() => setCollapsed(v => !v)}
          className="text-indigo-300 hover:text-white transition-colors hidden lg:block"
        >
          <i className={`fas fa-${collapsed ? 'angle-right' : 'angle-left'}`} />
        </button>
      </div>

      {/* User info */}
      <div className={`px-4 py-2 border-b border-white/10 ${collapsed ? 'flex justify-center' : ''}`}>
        <div className={`flex items-center gap-3 ${collapsed ? 'justify-center' : ''}`}>
          <div className="w-10 h-10 bg-gradient-to-br from-blue-400 to-purple-500 rounded-full flex items-center justify-center flex-shrink-0">
            <span className="text-white font-bold text-sm">{session?.username?.charAt(0)}</span>
          </div>
          {!collapsed && (
            <div className="user-info-text">
              <p className="text-white font-semibold text-sm leading-tight">{session?.username}</p>
              <span className="text-xs px-2 py-0.5 bg-blue-500/30 text-blue-200 rounded-full">{session?.role}</span>
            </div>
          )}
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-2 overflow-y-auto">
        {!collapsed && <p className="section-label text-xs text-indigo-400 font-semibold uppercase tracking-wider px-3 mb-1">Menu</p>}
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

      {/* Logout */}
      <div className="px-3 py-2 border-t border-white/10">
        <button onClick={handleLogout} className={`sidebar-item w-full text-left text-red-300 hover:text-red-200 hover:bg-red-500/10 ${collapsed ? 'justify-center' : ''}`}>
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
    <div className="flex h-screen bg-slate-50 overflow-hidden">
      {/* Desktop sidebar */}
      <aside
        className={`sidebar-bg hidden lg:flex flex-col flex-shrink-0 transition-all duration-300 ${collapsed ? 'w-20' : 'w-64'}`}
      >
        <SidebarContent />
      </aside>

      {/* Mobile sidebar overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="absolute inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
          <aside className="relative sidebar-bg w-72 flex flex-col">
            <SidebarContent />
          </aside>
        </div>
      )}

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top bar */}
        <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between flex-shrink-0 shadow-sm">
          <button onClick={() => setMobileOpen(true)} className="lg:hidden text-slate-500 hover:text-slate-700">
            <i className="fas fa-bars text-xl" />
          </button>
          <div className="flex items-center gap-3 ml-auto">
            <span className="text-sm text-slate-500 hidden sm:block">
              {new Date().toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
            </span>
            <div className="w-8 h-8 bg-gradient-to-br from-blue-400 to-purple-500 rounded-full flex items-center justify-center">
              <span className="text-white font-bold text-xs">{session.username.charAt(0)}</span>
            </div>
          </div>
        </header>

        {/* Page content */}
        <main className="flex-1 overflow-y-auto p-6">
          {children}
        </main>
      </div>
    </div>
  );
}
