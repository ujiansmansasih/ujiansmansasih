'use client';
// src/app/dashboard/page.tsx

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { SessionUser } from '@/types';

interface Stats {
  totalExams: number;
  activeExams: number;
  totalUsers: number;
  totalKepala: number;
  totalSiswa: number;
  totalGuru: number;
}

export default function DashboardPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [stats, setStats]     = useState<Stats>({ totalExams: 0, activeExams: 0, totalUsers: 0, totalKepala: 0, totalSiswa: 0, totalGuru: 0 });
  const [loading, setLoading] = useState(true);
  const [activeExamList, setActiveExamList] = useState<Array<{
    exam_id: string;
    subject: string;
    kelas: string;
    dynamic_pin?: string;
    dynamic_pin_phase?: 'initial' | 'dynamic';
    dynamic_pin_expires_at?: string;
    end_date: string;
  }>>([]);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s: SessionUser = JSON.parse(raw);
    setSession(s);

    async function loadDashboardData() {
      try {
        const examsRes = await fetch(`/api/exams?userID=${s.userID}&token=${s.token}`);
        const exams = await examsRes.json();
        let users: unknown = [];

        if (s.role === 'Admin' || s.role === 'Kepala Sekolah') {
          const usersRes = await fetch(`/api/users?userID=${s.userID}&token=${s.token}`);
          users = await usersRes.json();
        }

        const examList = Array.isArray(exams) ? exams : [];
        const userList = (Array.isArray(users) ? users : []) as Array<{ role?: string }>;
        const active = examList.filter((e: { status: string }) => e.status === 'Aktif');
        setActiveExamList(active.slice(0, 3));
        setStats({
          totalExams: examList.length,
          activeExams: active.length,
          totalUsers: userList.length,
          totalKepala: userList.filter(u => u.role === 'Kepala Sekolah').length,
          totalSiswa: userList.filter(u => u.role === 'Siswa').length,
          totalGuru: userList.filter(u => u.role === 'Guru').length,
        });
      } finally {
        setLoading(false);
      }
    }

    void loadDashboardData();
    const intervalId = window.setInterval(() => {
      void loadDashboardData();
    }, 30000);
    return () => window.clearInterval(intervalId);
  }, []);

  const isAdmin = session?.role === 'Admin';
  const isKepalaSekolah = session?.role === 'Kepala Sekolah';
  const isAdminLike = isAdmin || isKepalaSekolah;
  const now     = new Date();
  const greeting = now.getHours() < 11 ? 'Selamat Pagi' : now.getHours() < 15 ? 'Selamat Siang' : now.getHours() < 18 ? 'Selamat Sore' : 'Selamat Malam';
  const examOverviewLink = isAdmin ? '/dashboard/exams' : isKepalaSekolah ? '/dashboard/monitor' : '/dashboard/results';

  return (
    <div className="space-y-4 sm:space-y-5 fade-in">

      {/* Welcome bar (kompak) */}
      <div className="bg-gradient-to-r from-brand to-brand-light rounded-2xl px-4 sm:px-5 py-4 text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-base sm:text-lg font-bold font-heading leading-tight truncate">
            {greeting}, {session?.username}!
          </h1>
          <p className="text-blue-100 text-xs mt-0.5 leading-relaxed">
            {isAdmin ? 'Administrator' : isKepalaSekolah ? 'Kepala Sekolah' : 'Guru'} - {now.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
          {activeExamList.length > 0 && (
            <div className="flex items-center gap-1.5 bg-white/20 rounded-xl px-3 py-1.5">
              <span className="w-2 h-2 bg-green-300 rounded-full animate-pulse" />
              <span className="text-xs font-semibold text-white whitespace-nowrap">{stats.activeExams} Ujian Aktif</span>
            </div>
          )}
        </div>
      </div>

      {/* Stat cards (kompak, 1 baris) */}
      <div className={`grid gap-3 ${isAdminLike ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-2 sm:grid-cols-3'}`}>
        {[
          { label: 'Total Ujian',  val: stats.totalExams,  icon: 'fa-file-alt',    grad: 'from-blue-500 to-blue-600',   link: examOverviewLink   },
          { label: 'Ujian Aktif',  val: stats.activeExams, icon: 'fa-play-circle', grad: 'from-green-500 to-emerald-600', link: examOverviewLink },
          { label: 'Rekap Nilai',  val: '->',               icon: 'fa-chart-bar',   grad: 'from-purple-500 to-purple-600', link: '/dashboard/results'},
          ...(isAdminLike ? [{ label: 'Total User', val: stats.totalUsers, icon: 'fa-users', grad: 'from-orange-500 to-orange-600', link: isAdmin ? '/dashboard/users' : '/dashboard/results' }] : []),
        ].map(c => (
          <Link key={c.label} href={c.link}>
            <div className="dash-card p-3 sm:p-3.5 cursor-pointer hover:shadow-md transition-shadow">
              <div className={`w-8 h-8 rounded-lg bg-gradient-to-br ${c.grad} flex items-center justify-center mb-2`}>
                <i className={`fas ${c.icon} text-white text-sm`} />
              </div>
              <div className="text-xl sm:text-2xl font-bold text-slate-800 font-heading leading-tight">
                {loading ? <span className="text-slate-300 text-base">...</span> : c.val}
              </div>
              <div className="text-xs text-slate-500 font-medium mt-0.5">{c.label}</div>
            </div>
          </Link>
        ))}
      </div>

      {/* Grid bawah: aksi cepat + info */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">

        {/* Aksi Cepat */}
        <div className="dash-card">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-2">
            <i className="fas fa-bolt text-amber-500 text-sm" />
            <h2 className="font-bold text-slate-700 text-sm font-heading">Aksi Cepat</h2>
          </div>
          <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
            {[
              ...(isAdmin
                ? [{ href: '/dashboard/exams', icon: 'fa-plus-circle', label: 'Buat Ujian', color: 'text-blue-500 bg-blue-50' }]
                : [{ href: '/dashboard/kisi-kisi', icon: 'fa-list-check', label: 'Administrasi Soal', color: 'text-blue-500 bg-blue-50' }]
              ),
              { href: '/dashboard/bank-soal',icon: 'fa-database',    label: 'Bank Soal',    color: 'text-indigo-500 bg-indigo-50' },
              { href: '/dashboard/results',  icon: 'fa-chart-bar',   label: 'Rekap Nilai',  color: 'text-purple-500 bg-purple-50' },
              { href: '/dashboard/hasil',    icon: 'fa-clipboard-list', label: 'Hasil Ujian', color: 'text-green-500 bg-green-50' },
              ...(isAdmin ? [
                { href: '/dashboard/users',   icon: 'fa-user-plus',       label: 'Kelola User',  color: 'text-orange-500 bg-orange-50' },
                { href: '/dashboard/monitor', icon: 'fa-satellite-dish',  label: 'Monitor',      color: 'text-teal-500   bg-teal-50'   },
              ] : isKepalaSekolah ? [
                { href: '/dashboard/monitor', icon: 'fa-satellite-dish',  label: 'Monitor',      color: 'text-teal-500   bg-teal-50'   },
              ] : []),
            ].map(a => (
              <Link key={a.label} href={a.href}>
                <div className="flex items-center gap-2.5 p-3 rounded-xl hover:bg-slate-50 transition-all cursor-pointer group">
                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${a.color} group-hover:scale-105 transition-transform`}>
                    <i className={`fas ${a.icon} text-sm`} />
                  </div>
                  <span className="text-xs font-semibold text-slate-600">{a.label}</span>
                </div>
              </Link>
            ))}
          </div>
        </div>

        {/* Kanan: Ujian Aktif + Stats User (Admin) / Panduan (Guru) */}
        <div className="space-y-3">

          {/* Ujian Aktif */}
          <div className="dash-card">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <i className="fas fa-play-circle text-green-500 text-sm" />
                <h2 className="font-bold text-slate-700 text-sm font-heading">Ujian Sedang Aktif</h2>
              </div>
              <Link href={examOverviewLink} className="text-xs text-blue-500 hover:underline">Lihat semua</Link>
            </div>
            <div className="p-3">
              {loading ? (
                <div className="text-center py-3 text-slate-300 text-xs">Memuat...</div>
              ) : activeExamList.length === 0 ? (
                <div className="text-center py-3 text-slate-400 text-xs">
                  <i className="fas fa-inbox mb-1 block text-lg opacity-30" />Tidak ada ujian aktif
                </div>
              ) : (
                <div className="space-y-2">
                  {activeExamList.map(e => (
                    <div key={e.exam_id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-2.5 bg-green-50 rounded-xl border border-green-100">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-700 truncate">{e.subject}</p>
                        <p className="text-xs text-slate-400">Kelas {e.kelas}</p>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap sm:justify-end">
                        <span className="font-mono text-xs font-bold text-green-700 bg-green-100 px-2 py-0.5 rounded-lg">
                          PIN: {e.dynamic_pin || '------'}
                        </span>
                        <span className={`text-[11px] px-1.5 py-0.5 rounded font-semibold ${
                          e.dynamic_pin_phase === 'initial'
                            ? 'bg-amber-100 text-amber-700'
                            : 'bg-emerald-100 text-emerald-700'
                        }`}>
                          {e.dynamic_pin_phase === 'initial' ? 'PIN Awal' : 'PIN Dinamis'}
                        </span>
                        {e.dynamic_pin_expires_at && (
                          <span className="text-[11px] text-green-700/80">
                            {e.dynamic_pin_phase === 'initial' ? 'berakhir' : 'ganti'} {new Date(e.dynamic_pin_expires_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Admin: Statistik User / Guru: Panduan Singkat */}
          {isAdminLike ? (
            <div className="dash-card">
              <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-2">
                <i className="fas fa-users text-blue-500 text-sm" />
                <h2 className="font-bold text-slate-700 text-sm font-heading">Statistik User</h2>
              </div>
              <div className="p-3 grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { label: 'Admin',  val: stats.totalUsers - stats.totalSiswa - stats.totalGuru - stats.totalKepala, color: 'text-purple-600 bg-purple-50', icon: 'fa-user-shield' },
                  { label: 'Kepsek', val: stats.totalKepala, color: 'text-indigo-600  bg-indigo-50', icon: 'fa-school' },
                  { label: 'Guru',   val: stats.totalGuru,  color: 'text-blue-600   bg-blue-50',   icon: 'fa-chalkboard-teacher' },
                  { label: 'Siswa',  val: stats.totalSiswa, color: 'text-green-600  bg-green-50',  icon: 'fa-user-graduate'     },
                ].map(u => (
                  <div key={u.label} className={`flex flex-col items-center p-2.5 rounded-xl ${u.color}`}>
                    <i className={`fas ${u.icon} text-base mb-1`} />
                    <span className="text-lg font-bold font-heading">{loading ? '...' : u.val}</span>
                    <span className="text-xs font-medium">{u.label}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="dash-card">
              <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-2">
                <i className="fas fa-info-circle text-blue-500 text-sm" />
                <h2 className="font-bold text-slate-700 text-sm font-heading">Panduan Singkat</h2>
              </div>
              <div className="p-3 space-y-2">
                {[
                  { no: '1', color: 'bg-blue-100 text-blue-600',   text: 'Lengkapi data administrasi pada menu Administrasi Soal sesuai assignment dari admin.' },
                  { no: '2', color: 'bg-green-100 text-green-600',  text: 'Input soal ke Bank Soal sesuai mapel dan kelas tugas, lalu admin akan mengatur manajemen ujian.' },
                  { no: '3', color: 'bg-purple-100 text-purple-600', text: 'Pantau hasil siswa dari Rekap Nilai dan Hasil Ujian sesuai mapel/kelas tugas Anda.'          },
                ].map(p => (
                  <div key={p.no} className="flex gap-2 items-start">
                    <div className={`w-5 h-5 rounded-lg flex items-center justify-center flex-shrink-0 text-xs font-bold ${p.color}`}>{p.no}</div>
                    <p className="text-xs text-slate-600 leading-relaxed">{p.text}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
