'use client';
// src/app/dashboard/page.tsx — Halaman Utama Dashboard

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { SessionUser } from '@/types';

interface Stats {
  totalExams: number;
  activeExams: number;
  totalUsers: number;
  totalResponses: number;
}

export default function DashboardPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [stats, setStats] = useState<Stats>({ totalExams: 0, activeExams: 0, totalUsers: 0, totalResponses: 0 });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s: SessionUser = JSON.parse(raw);
    setSession(s);

    // Fetch stats
    Promise.all([
      fetch(`/api/exams?userID=${s.userID}&token=${s.token}`).then(r => r.json()),
      s.role === 'Admin' ? fetch(`/api/users?userID=${s.userID}&token=${s.token}`).then(r => r.json()) : Promise.resolve([]),
    ]).then(([exams, users]) => {
      setStats({
        totalExams: exams.length || 0,
        activeExams: (exams as { status: string }[]).filter(e => e.status === 'Aktif').length || 0,
        totalUsers: users.length || 0,
        totalResponses: 0,
      });
      setLoading(false);
    });
  }, []);

  const statCards = [
    { label: 'Total Ujian', value: stats.totalExams, icon: 'fa-file-alt', gradient: 'bg-gradient-blue', link: '/dashboard/exams' },
    { label: 'Ujian Aktif', value: stats.activeExams, icon: 'fa-play-circle', gradient: 'bg-gradient-emerald', link: '/dashboard/exams' },
    { label: 'Total User', value: stats.totalUsers, icon: 'fa-users', gradient: 'bg-gradient-purple', link: '/dashboard/users' },
    { label: 'Rekap Nilai', value: '—', icon: 'fa-chart-bar', gradient: 'bg-gradient-orange', link: '/dashboard/results' },
  ];

  return (
    <div className="space-y-6 fade-in">
      {/* Welcome */}
      <div className="bg-gradient-to-r from-brand to-brand-light rounded-2xl p-6 text-white">
        <h1 className="text-2xl font-bold font-heading mb-1">
          Selamat Datang, {session?.username}! 👋
        </h1>
        <p className="text-blue-100 text-sm">
          {session?.role === 'Admin' ? 'Anda login sebagai Administrator' : 'Anda login sebagai Guru'}
          &nbsp;— {new Date().toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
        </p>
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {statCards.map(card => (
          <Link href={card.link} key={card.label}>
            <div className="dash-card p-5 cursor-pointer">
              <div className="flex items-start justify-between mb-3">
                <div className={`stat-card-icon ${card.gradient}`}>
                  <i className={`fas ${card.icon}`} />
                </div>
              </div>
              <div className="text-3xl font-bold text-slate-800 font-heading mb-1">
                {loading ? <span className="text-lg text-slate-300">...</span> : card.value}
              </div>
              <div className="text-sm text-slate-500 font-medium">{card.label}</div>
            </div>
          </Link>
        ))}
      </div>

      {/* Quick actions */}
      <div className="dash-card">
        <div className="p-5 border-b border-slate-100">
          <h2 className="font-bold text-slate-700 font-heading flex items-center gap-2">
            <i className="fas fa-bolt text-amber-500" /> Aksi Cepat
          </h2>
        </div>
        <div className="p-5 grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { href: '/dashboard/exams', icon: 'fa-plus-circle', label: 'Buat Ujian Baru', color: 'text-blue-500 bg-blue-50' },
            { href: '/dashboard/exams', icon: 'fa-list-alt', label: 'Daftar Ujian', color: 'text-green-500 bg-green-50' },
            { href: '/dashboard/results', icon: 'fa-chart-bar', label: 'Lihat Nilai', color: 'text-purple-500 bg-purple-50' },
            ...(session?.role === 'Admin' ? [{ href: '/dashboard/users', icon: 'fa-user-plus', label: 'Tambah User', color: 'text-orange-500 bg-orange-50' }] : []),
          ].map(action => (
            <Link key={action.href + action.label} href={action.href}>
              <div className="flex flex-col items-center gap-2 p-4 rounded-xl hover:bg-slate-50 transition-all cursor-pointer group text-center">
                <div className={`w-12 h-12 rounded-xl flex items-center justify-center ${action.color} group-hover:scale-110 transition-transform`}>
                  <i className={`fas ${action.icon} text-xl`} />
                </div>
                <span className="text-xs font-semibold text-slate-600">{action.label}</span>
              </div>
            </Link>
          ))}
        </div>
      </div>

      {/* Info card */}
      <div className="dash-card p-5">
        <h2 className="font-bold text-slate-700 font-heading flex items-center gap-2 mb-4">
          <i className="fas fa-info-circle text-blue-500" /> Panduan Singkat
        </h2>
        <div className="grid sm:grid-cols-3 gap-4 text-sm text-slate-600">
          <div className="flex gap-3">
            <div className="w-8 h-8 bg-blue-100 rounded-lg flex items-center justify-center flex-shrink-0">
              <span className="text-blue-600 font-bold">1</span>
            </div>
            <p>Buat ujian baru di menu <strong>Manajemen Ujian</strong>, isi data ujian dan tambahkan soal.</p>
          </div>
          <div className="flex gap-3">
            <div className="w-8 h-8 bg-green-100 rounded-lg flex items-center justify-center flex-shrink-0">
              <span className="text-green-600 font-bold">2</span>
            </div>
            <p>Bagikan <strong>PIN Ujian</strong> kepada siswa. Siswa login dengan ID, password, dan PIN.</p>
          </div>
          <div className="flex gap-3">
            <div className="w-8 h-8 bg-purple-100 rounded-lg flex items-center justify-center flex-shrink-0">
              <span className="text-purple-600 font-bold">3</span>
            </div>
            <p>Pantau dan download rekap nilai di menu <strong>Rekap Nilai</strong>.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
