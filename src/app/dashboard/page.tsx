'use client';
// src/app/dashboard/page.tsx

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { SessionUser } from '@/types';
import { parseGuruScopes } from '@/lib/guru-scope';
import { isJenjangClass } from '@/lib/class-utils';
import ExamScheduleCountdown from '@/app/exam-schedule-countdown';

interface ExamSummary {
  exam_id: string;
  subject: string;
  kelas: string;
  status: string;
  start_date: string;
  end_date: string;
}

interface Stats {
  totalExams: number;
  activeExams: number;
  completedExams: number;
  totalUsers: number;
  activeUsers: number;
  totalSubjects: number;
  totalClasses: number;
  scheduledClasses: number;
  totalParticipants: number;
}

interface SubjectExecutionSummary {
  executedSubjects: string[];
  pendingSubjects: string[];
}

interface SubjectScoreStat {
  subject: string;
  rawSubject?: string;
  kelas?: string;
  lowest: number;
  highest: number;
  average: number;
  count?: number;
}

const DONUT_RADIUS = 54;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;
const MAX_BADGE_PREVIEW = 9;

function normalizeSubjectName(raw: unknown): string {
  return String(raw || '').trim();
}

function normalizeStringList(raw: unknown): string[] {
  const uniq = (arr: string[]) => Array.from(new Set(arr.map((value) => value.trim()).filter(Boolean)));
  if (Array.isArray(raw)) return uniq(raw.map((value) => String(value || '')));
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return [];
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return uniq(parsed.map((value) => String(value || '')));
    } catch {
      // fallback split comma
    }
    return uniq(text.split(','));
  }
  return [];
}

function parseClassList(raw: unknown): string[] {
  return Array.from(
    new Set(
      String(raw || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    )
  );
}

function parseDateSafe(raw: unknown): Date | null {
  const date = new Date(String(raw || ''));
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

function clampScore(raw: unknown): number {
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return 0;
  return Math.max(0, Math.min(100, numeric));
}

function formatScore(score: number): string {
  const rounded = Math.round(score * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function shortenLabel(label: string, maxLength = 12): string {
  const text = String(label || '').trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1)}...`;
}

function extractGuruAssignedSubjects(raw: unknown): string[] {
  const byKey = new Map<string, string>();
  for (const scope of parseGuruScopes(raw)) {
    const label = normalizeSubjectName(scope.subject);
    if (!label) continue;
    const key = label.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, label);
  }
  return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b, 'id', { sensitivity: 'base' }));
}

function buildSubjectExecutionSummary(exams: ExamSummary[], allSubjects: string[], now: Date): SubjectExecutionSummary {
  const perSubject = new Map<string, { label: string; executed: boolean }>();
  for (const subject of allSubjects) {
    const label = normalizeSubjectName(subject);
    if (!label) continue;
    const key = label.toLowerCase();
    if (!perSubject.has(key)) {
      perSubject.set(key, { label, executed: false });
    }
  }

  for (const exam of exams) {
    const label = normalizeSubjectName(exam.subject);
    if (!label) continue;
    const key = label.toLowerCase();
    const start = parseDateSafe(exam.start_date);
    const startedAlready = Boolean(start && start <= now);

    const current = perSubject.get(key);
    if (!current) {
      perSubject.set(key, { label, executed: startedAlready });
      continue;
    }
    if (startedAlready) current.executed = true;
  }

  const executedSubjects: string[] = [];
  const pendingSubjects: string[] = [];
  for (const item of perSubject.values()) {
    if (item.executed) executedSubjects.push(item.label);
    else pendingSubjects.push(item.label);
  }

  const sortByLabel = (a: string, b: string) => a.localeCompare(b, 'id', { sensitivity: 'base' });
  executedSubjects.sort(sortByLabel);
  pendingSubjects.sort(sortByLabel);
  return { executedSubjects, pendingSubjects };
}

export default function DashboardPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [stats, setStats] = useState<Stats>({
    totalExams: 0,
    activeExams: 0,
    completedExams: 0,
    totalUsers: 0,
    activeUsers: 0,
    totalSubjects: 0,
    totalClasses: 0,
    scheduledClasses: 0,
    totalParticipants: 0,
  });
  const [examList, setExamList] = useState<ExamSummary[]>([]);
  const [masterSubjects, setMasterSubjects] = useState<string[]>([]);
  const [subjectScoreStats, setSubjectScoreStats] = useState<SubjectScoreStat[]>([]);
  const [selectedMapelGraph, setSelectedMapelGraph] = useState<SubjectScoreStat | null>(null);
  const [guruScoreClassFilter, setGuruScoreClassFilter] = useState<string>('');
  const [showAllExecuted, setShowAllExecuted] = useState(false);
  const [showAllPending, setShowAllPending] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) {
      setLoading(false);
      return;
    }

    const s: SessionUser = JSON.parse(raw);
    setSession(s);

    async function loadDashboardData() {
      try {
        const isGuru = s.role === 'Guru';
        const guruAssignedSubjects = isGuru ? extractGuruAssignedSubjects(s.kelas || '') : [];
        const [examsRes, configRes, scoreStatsRes, guruOverviewRes] = await Promise.allSettled([
          fetch(`/api/exams?userID=${encodeURIComponent(s.userID)}&token=${encodeURIComponent(s.token)}`),
          isGuru ? Promise.resolve(null) : fetch('/api/config', { cache: 'no-store' }),
          fetch(`/api/dashboard/subject-score-stats?userID=${encodeURIComponent(s.userID)}&token=${encodeURIComponent(s.token)}`, { cache: 'no-store' }),
          isGuru
            ? fetch(`/api/dashboard/guru-overview-stats?userID=${encodeURIComponent(s.userID)}&token=${encodeURIComponent(s.token)}`, { cache: 'no-store' })
            : Promise.resolve(null),
        ]);

        let examRows: ExamSummary[] = [];
        if (examsRes.status === 'fulfilled' && examsRes.value && examsRes.value.ok) {
          try {
            const examsData = await examsRes.value.json();
            examRows = (Array.isArray(examsData) ? examsData : [])
              .map((item) => {
                const row = item as Record<string, unknown>;
                return {
                  exam_id: String(row.exam_id || ''),
                  subject: normalizeSubjectName(row.subject),
                  kelas: String(row.kelas || ''),
                  status: String(row.status || ''),
                  start_date: String(row.start_date || ''),
                  end_date: String(row.end_date || ''),
                };
              })
              .filter((item) => item.exam_id);
          } catch {
            examRows = [];
          }
        }

        let listMapel: string[] = [];
        let listKelas: string[] = [];
        if (configRes.status === 'fulfilled' && configRes.value && configRes.value.ok) {
          try {
            const configData = await configRes.value.json();
            listMapel = normalizeStringList((configData as { listMapel?: unknown }).listMapel);
            listKelas = normalizeStringList((configData as { listKelas?: unknown }).listKelas);
          } catch {
            listMapel = [];
            listKelas = [];
          }
        }

        let totalUsers = 0;
        let activeUsers = 0;
        if (s.role === 'Admin' || s.role === 'Kepala Sekolah') {
          try {
            const usersRes = await fetch(`/api/users?userID=${encodeURIComponent(s.userID)}&token=${encodeURIComponent(s.token)}`);
            if (usersRes.ok) {
              const usersData = await usersRes.json();
              if (Array.isArray(usersData)) {
                totalUsers = usersData.length;
                activeUsers = usersData.filter((u: { is_active?: boolean }) => u?.is_active !== false).length;
              }
            }
          } catch {
            totalUsers = 0;
            activeUsers = 0;
          }
        }

        const uniqueSubjects = new Set(
          examRows
            .map((item) => item.subject.toLowerCase())
            .filter(Boolean)
        );
        const uniqueClasses = new Set(
          examRows
            .flatMap((item) => parseClassList(item.kelas))
            .map((item) => item.toLowerCase())
            .filter(Boolean)
        );

        const nowMs = Date.now();
        const activeExams = examRows.filter((item) => item.status === 'Aktif').length;
        const completedExams = examRows.filter((item) => {
          const st = item.status.toLowerCase();
          if (st === 'completed') return true;
          const end = parseDateSafe(item.end_date);
          return Boolean(end && end.getTime() < nowMs && st !== 'aktif');
        }).length;

        const fallbackGuruSubjects = Array.from(
          new Set(
            examRows
              .map((item) => normalizeSubjectName(item.subject))
              .filter(Boolean)
          )
        ).sort((a, b) => a.localeCompare(b, 'id', { sensitivity: 'base' }));

        const visibleSubjects = isGuru
          ? (guruAssignedSubjects.length > 0 ? guruAssignedSubjects : fallbackGuruSubjects)
          : (listMapel.length > 0 ? listMapel : fallbackGuruSubjects);
        const totalSubjects = isGuru
          ? visibleSubjects.length
          : listMapel.length > 0
            ? listMapel.length
            : uniqueSubjects.size;

        const guruScopes = isGuru ? parseGuruScopes(s.kelas || '') : [];
        const guruAssignedClasses = Array.from(
          new Set(guruScopes.flatMap((scope) => scope.kelas).filter(Boolean))
        ).filter((k) => !isJenjangClass(k));

        let totalClasses = isGuru && guruAssignedClasses.length > 0
          ? guruAssignedClasses.length
          : (listKelas.length > 0 ? listKelas.length : uniqueClasses.size);
        let totalParticipants = 0;
        if (isGuru && guruOverviewRes.status === 'fulfilled' && guruOverviewRes.value && guruOverviewRes.value.ok) {
          try {
            const guruOverview = await guruOverviewRes.value.json() as {
              totalClasses?: unknown;
              totalParticipants?: unknown;
            };
            const parsedClasses = Number(guruOverview.totalClasses);
            const parsedParticipants = Number(guruOverview.totalParticipants);
            if (Number.isFinite(parsedClasses) && parsedClasses > 0) {
              totalClasses = Math.max(totalClasses, Math.floor(parsedClasses));
            }
            totalParticipants = Number.isFinite(parsedParticipants) ? Math.max(0, Math.floor(parsedParticipants)) : 0;
          } catch {
            // fallback totalClasses already initialized
          }
        }

        let nextSubjectScoreStats: SubjectScoreStat[] = [];
        if (scoreStatsRes.status === 'fulfilled' && scoreStatsRes.value && scoreStatsRes.value.ok) {
          try {
            const statsPayload = await scoreStatsRes.value.json();
            nextSubjectScoreStats = (Array.isArray(statsPayload) ? statsPayload : [])
              .map((item) => {
                const row = item as Record<string, unknown>;
                const subject = normalizeSubjectName(row.subject);
                if (!subject) return null;
                const rawSubject = normalizeSubjectName(row.rawSubject);
                const kelas = normalizeSubjectName(row.kelas);
                const countNum = Number(row.count);
                return {
                  subject,
                  ...(rawSubject ? { rawSubject } : {}),
                  ...(kelas ? { kelas } : {}),
                  lowest: clampScore(row.lowest),
                  highest: clampScore(row.highest),
                  average: clampScore(row.average),
                  ...(Number.isFinite(countNum) && countNum > 0 ? { count: Math.floor(countNum) } : {}),
                } satisfies SubjectScoreStat;
              })
              .filter((item): item is SubjectScoreStat => item !== null)
              .sort((a, b) => a.subject.localeCompare(b.subject, 'id', { sensitivity: 'base' }));
          } catch {
            nextSubjectScoreStats = [];
          }
        }

        setExamList(examRows);
        setMasterSubjects(visibleSubjects);
        setSubjectScoreStats(nextSubjectScoreStats);
        setStats({
          totalExams: examRows.length,
          activeExams,
          completedExams,
          totalUsers,
          activeUsers,
          totalSubjects,
          totalClasses,
          scheduledClasses: uniqueClasses.size,
          totalParticipants,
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

  const isAdminLike = session?.role === 'Admin' || session?.role === 'Kepala Sekolah';
  const now = new Date();
  const greeting =
    now.getHours() < 11
      ? 'Selamat Pagi'
      : now.getHours() < 15
        ? 'Selamat Siang'
        : now.getHours() < 18
          ? 'Selamat Sore'
          : 'Selamat Malam';

  const subjectExecution = useMemo(
    () => buildSubjectExecutionSummary(examList, masterSubjects, new Date()),
    [examList, masterSubjects]
  );

  const upcomingSchedule = useMemo(() => {
    const nowMs = Date.now();
    let earliestMs = Number.POSITIVE_INFINITY;
    let nextStartIso: string | null = null;
    let nextSubject: string | null = null;

    for (const exam of examList) {
      const st = String(exam.status || '').trim().toLowerCase();
      if (st === 'non-aktif' || st === 'completed') continue;
      const start = parseDateSafe(exam.start_date);
      if (!start) continue;
      const ms = start.getTime();
      if (ms > nowMs && ms < earliestMs) {
        earliestMs = ms;
        nextStartIso = start.toISOString();
        nextSubject = exam.subject || null;
      }
    }

    return { nextStartIso, nextSubject };
  }, [examList]);

  const executedCount = subjectExecution.executedSubjects.length;
  const pendingCount = subjectExecution.pendingSubjects.length;
  const totalSubjectProgress = executedCount + pendingCount;

  const executedArcLength =
    totalSubjectProgress > 0
      ? (executedCount / totalSubjectProgress) * DONUT_CIRCUMFERENCE
      : 0;
  const pendingArcLength = Math.max(0, DONUT_CIRCUMFERENCE - executedArcLength);

  const availableScoreClasses = useMemo(() => {
    return Array.from(
      new Set(subjectScoreStats.map((s) => s.kelas).filter(Boolean)) as Set<string>
    ).sort((a, b) => a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' }));
  }, [subjectScoreStats]);

  const displayedScoreStats = useMemo(() => {
    if (!guruScoreClassFilter) return subjectScoreStats;
    return subjectScoreStats.filter((s) => s.kelas === guruScoreClassFilter);
  }, [subjectScoreStats, guruScoreClassFilter]);

  const hasScoreData = !loading && displayedScoreStats.length > 0;
  const scoreChartWidth = Math.max(580, 88 + displayedScoreStats.length * 104);
  const scoreChartHeight = 216;
  const scoreChartPad = { top: 10, right: 14, bottom: 30, left: 34 };
  const scorePlotHeight = scoreChartHeight - scoreChartPad.top - scoreChartPad.bottom;
  const scorePlotWidth = scoreChartWidth - scoreChartPad.left - scoreChartPad.right;
  const scoreGroupStep = displayedScoreStats.length > 0 ? scorePlotWidth / displayedScoreStats.length : 0;
  const scoreBarWidth = Math.max(10, Math.min(18, scoreGroupStep * 0.18));
  const scoreBarGap = Math.max(3, Math.min(8, scoreBarWidth * 0.35));
  const scoreGroupWidth = scoreBarWidth * 3 + scoreBarGap * 2;
  const scoreTicks = [0, 20, 40, 60, 80, 100];
  const selectedMapelIndex = selectedMapelGraph
    ? displayedScoreStats.findIndex((s) => s.subject === selectedMapelGraph.subject)
    : -1;

  const summaryCards = isAdminLike
    ? [
      {
        label: 'Total User',
        value: stats.totalUsers,
        subLabel: stats.totalUsers > 0 ? `${stats.activeUsers} akun aktif` : 'Belum ada akun terdaftar',
        icon: 'fa-users',
        iconClass: 'text-blue-600 bg-blue-50 ring-1 ring-blue-100',
      },
      {
        label: 'Mata Pelajaran',
        value: stats.totalSubjects,
        subLabel: totalSubjectProgress > 0 ? `${executedCount} sudah • ${pendingCount} belum` : 'Belum ada data mapel',
        icon: 'fa-book-open',
        iconClass: 'text-emerald-600 bg-emerald-50 ring-1 ring-emerald-100',
      },
      {
        label: 'Kelas Terdaftar',
        value: stats.totalClasses,
        subLabel: stats.scheduledClasses > 0 ? `${stats.scheduledClasses} kelas terjadwal` : 'Master rombel sekolah',
        icon: 'fa-school',
        iconClass: 'text-amber-600 bg-amber-50 ring-1 ring-amber-100',
      },
      {
        label: 'Total Ujian',
        value: stats.totalExams,
        subLabel: stats.totalExams > 0 ? `${stats.activeExams} aktif • ${stats.completedExams} selesai` : 'Belum ada jadwal ujian',
        icon: 'fa-file-alt',
        iconClass: 'text-purple-600 bg-purple-50 ring-1 ring-purple-100',
      },
    ]
    : [
      {
        label: 'Mata Pelajaran',
        value: stats.totalSubjects,
        subLabel: totalSubjectProgress > 0 ? `${executedCount} sudah • ${pendingCount} belum` : 'Mapel penugasan',
        icon: 'fa-book-open',
        iconClass: 'text-emerald-600 bg-emerald-50 ring-1 ring-emerald-100',
      },
      {
        label: 'Kelas Diampu',
        value: stats.totalClasses,
        subLabel: stats.scheduledClasses > 0 ? `${stats.scheduledClasses} kelas terjadwal` : 'Kelas penugasan aktif',
        icon: 'fa-school',
        iconClass: 'text-amber-600 bg-amber-50 ring-1 ring-amber-100',
      },
      {
        label: 'Peserta Ujian',
        value: stats.totalParticipants,
        subLabel: 'Total siswa terdaftar',
        icon: 'fa-user-graduate',
        iconClass: 'text-cyan-600 bg-cyan-50 ring-1 ring-cyan-100',
      },
      {
        label: 'Total Ujian',
        value: stats.totalExams,
        subLabel: stats.totalExams > 0 ? `${stats.activeExams} aktif • ${stats.completedExams} selesai` : 'Belum ada jadwal ujian',
        icon: 'fa-file-alt',
        iconClass: 'text-purple-600 bg-purple-50 ring-1 ring-purple-100',
      },
    ];

  const visibleExecutedSubjects = showAllExecuted
    ? subjectExecution.executedSubjects
    : subjectExecution.executedSubjects.slice(0, MAX_BADGE_PREVIEW);
  const visiblePendingSubjects = showAllPending
    ? subjectExecution.pendingSubjects
    : subjectExecution.pendingSubjects.slice(0, MAX_BADGE_PREVIEW);

  const emptyStateCta =
    session?.role === 'Admin'
      ? { href: '/dashboard/exams', label: 'Kelola Manajemen Ujian', icon: 'fa-calendar-plus' }
      : session?.role === 'Kepala Sekolah'
        ? { href: '/dashboard/monitor', label: 'Buka Monitor Ujian', icon: 'fa-satellite-dish' }
        : { href: '/dashboard/results', label: 'Lihat Rekap Nilai', icon: 'fa-chart-bar' };

  return (
    <div className="space-y-2.5 fade-in pb-1">
      {/* Hero Greeting Banner */}
      <div className="bg-gradient-to-r from-brand to-brand-light rounded-xl px-3.5 py-2 text-white flex items-center justify-between gap-2.5 shadow-xs">
        <div className="min-w-0 flex items-center gap-2.5 flex-wrap">
          <h1 className="text-sm font-bold font-heading leading-tight truncate">
            {greeting}, {session?.username || 'Pengguna'}!
          </h1>
          <span className="hidden sm:inline text-blue-200/70 text-xs">•</span>
          <p className="text-blue-100 text-[11px] leading-tight truncate">
            {isAdminLike ? 'Manajemen Sekolah' : 'Ringkasan Ujian'} •{' '}
            {now.toLocaleDateString('id-ID', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })}
          </p>
        </div>
        <div className="flex items-center justify-end gap-1.5 flex-wrap flex-shrink-0">
          {!loading && (
            <ExamScheduleCountdown
              nextStartIso={upcomingSchedule.nextStartIso}
              nextSubject={upcomingSchedule.nextSubject}
              activeCount={stats.activeExams}
              variant="dashboard-banner"
            />
          )}
          <div className="flex items-center justify-center gap-1.5 bg-white/20 rounded-lg px-2.5 py-1 flex-shrink-0">
            {loading ? (
              <span className="h-3.5 w-20 rounded bg-white/30 animate-pulse" />
            ) : (
              <>
                <span className={`w-2 h-2 rounded-full ${stats.activeExams > 0 ? 'bg-green-300 animate-pulse' : 'bg-white/70'}`} />
                <span className="text-[11px] font-semibold text-white whitespace-nowrap">
                  {`${stats.activeExams} Ujian Aktif`}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-2.5 items-stretch">
        {loading
          ? Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={`kpi-skeleton-${idx}`}
                className="dash-card h-full p-2.5 sm:p-3 flex flex-col justify-between gap-1.5 shadow-2xs animate-pulse"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="h-3 w-20 rounded bg-slate-200" />
                    <div className="h-6 w-10 rounded bg-slate-200" />
                  </div>
                  <div className="w-8 h-8 rounded-lg bg-slate-100 shrink-0" />
                </div>
                <div className="pt-1.5 border-t border-slate-100">
                  <div className="h-2.5 w-24 rounded bg-slate-100" />
                </div>
              </div>
            ))
          : summaryCards.map((card) => (
              <div
                key={card.label}
                className="dash-card h-full p-2.5 sm:p-3 flex flex-col justify-between gap-1.5 shadow-2xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 text-left">
                    <div className="text-[11px] font-medium text-slate-500 truncate">
                      {card.label}
                    </div>
                    <div className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 font-heading leading-tight mt-0.5">
                      {card.value}
                    </div>
                  </div>
                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${card.iconClass}`}>
                    <i className={`fas ${card.icon} text-xs sm:text-sm`} />
                  </div>
                </div>
                <div className="pt-1.5 border-t border-slate-100 text-[11px] font-medium text-slate-500 truncate">
                  {card.subLabel}
                </div>
              </div>
            ))}
      </div>

      {/* Main Content Grid (12 Columns: 5 + 7) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-stretch">
        {/* Left Card: Pelaksanaan Ujian (5 Columns) */}
        <div className="dash-card lg:col-span-5 h-full flex flex-col justify-between">
          <div className="px-3.5 py-2 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <i className="fas fa-chart-pie text-fuchsia-500 text-xs flex-shrink-0" />
              <h2 className="font-bold text-slate-700 text-xs sm:text-sm font-heading truncate">
                Pelaksanaan Ujian
              </h2>
            </div>
            {loading ? (
              <span className="h-3.5 w-14 rounded bg-slate-200 animate-pulse" />
            ) : (
              <span className="text-[11px] text-slate-500 font-semibold bg-slate-100 px-2 py-0.5 rounded-full whitespace-nowrap">
                {totalSubjectProgress} Mapel
              </span>
            )}
          </div>

          <div className="p-3 flex-1 flex flex-col justify-between gap-2.5 min-h-[260px]">
            {loading ? (
              <div className="flex-1 flex flex-col justify-between gap-3 min-h-[240px] animate-pulse">
                <div className="flex items-center justify-around gap-3 py-1">
                  <div className="w-24 h-24 rounded-full border-[12px] border-slate-200 flex-shrink-0" />
                  <div className="flex-1 max-w-[180px] space-y-2">
                    <div className="h-[44px] rounded-lg bg-slate-100" />
                    <div className="h-[44px] rounded-lg bg-slate-100" />
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="h-9 rounded-lg bg-slate-100" />
                  <div className="h-20 rounded-lg bg-slate-100" />
                </div>
              </div>
            ) : totalSubjectProgress === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center px-4 py-4 min-h-[240px]">
                <div className="w-11 h-11 rounded-xl bg-slate-100 border border-slate-200/80 text-slate-400 flex items-center justify-center mb-2.5">
                  <i className="fas fa-book-open text-base" />
                </div>
                <h3 className="text-sm font-bold text-slate-700 font-heading">
                  Belum Ada Data Mapel
                </h3>
                <p className="text-xs text-slate-500 max-w-xs mt-1 leading-relaxed">
                  Tambahkan mata pelajaran atau jadwal ujian untuk memantau progres pelaksanaan.
                </p>
              </div>
            ) : (
              <>
                {/* Donut Chart & Progress Breakdown */}
                <div className="flex items-center justify-around gap-3">
                  <div className="relative w-24 h-24 flex-shrink-0">
                    <svg viewBox="0 0 140 140" className="w-full h-full">
                      <g transform="rotate(-90 70 70)">
                        <circle
                          cx="70"
                          cy="70"
                          r={DONUT_RADIUS}
                          fill="none"
                          stroke="#e2e8f0"
                          strokeWidth="14"
                        />
                        <circle
                          cx="70"
                          cy="70"
                          r={DONUT_RADIUS}
                          fill="none"
                          stroke="#10b981"
                          strokeWidth="14"
                          strokeLinecap="round"
                          strokeDasharray={`${executedArcLength} ${DONUT_CIRCUMFERENCE}`}
                          strokeDashoffset={0}
                        />
                        <circle
                          cx="70"
                          cy="70"
                          r={DONUT_RADIUS}
                          fill="none"
                          stroke="#f59e0b"
                          strokeWidth="14"
                          strokeLinecap="round"
                          strokeDasharray={`${pendingArcLength} ${DONUT_CIRCUMFERENCE}`}
                          strokeDashoffset={-executedArcLength}
                        />
                      </g>
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                      <div className="text-lg font-bold text-slate-800 font-heading">{totalSubjectProgress}</div>
                      <div className="text-[10px] text-slate-400">Mapel</div>
                    </div>
                  </div>

                  <div className="space-y-1.5 flex-1 max-w-[180px]">
                    <div className="rounded-lg border border-emerald-100 bg-emerald-50 px-2.5 py-1.5">
                      <div className="flex items-center justify-between gap-1 text-xs">
                        <span className="font-semibold text-emerald-700">Sudah</span>
                        <span className="font-bold text-emerald-800">{executedCount}</span>
                      </div>
                      <p className="text-[10px] text-emerald-600 font-medium">
                        {Math.round((executedCount / (totalSubjectProgress || 1)) * 100)}% mapel
                      </p>
                    </div>
                    <div className="rounded-lg border border-amber-100 bg-amber-50 px-2.5 py-1.5">
                      <div className="flex items-center justify-between gap-1 text-xs">
                        <span className="font-semibold text-amber-700">Belum</span>
                        <span className="font-bold text-amber-800">{pendingCount}</span>
                      </div>
                      <p className="text-[10px] text-amber-600 font-medium">
                        {Math.round((pendingCount / (totalSubjectProgress || 1)) * 100)}% mapel
                      </p>
                    </div>
                  </div>
                </div>

                {/* Subject Status Lists */}
                <div className="space-y-2">
                  {/* Sudah Dilaksanakan */}
                  {subjectExecution.executedSubjects.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-emerald-200 bg-emerald-50/40 px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-emerald-800 flex items-center gap-1.5">
                        <i className="fas fa-check-circle text-emerald-600 text-[11px]" />
                        Sudah Dilaksanakan
                      </span>
                      <span className="text-[11px] text-emerald-700/80">
                        Belum dimulai (0)
                      </span>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 px-2.5 py-2 text-xs">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <p className="font-semibold text-emerald-800 text-[11px] flex items-center gap-1">
                          <i className="fas fa-check-circle text-emerald-600 text-[10px]" /> Sudah Dilaksanakan ({executedCount})
                        </p>
                        {executedCount > MAX_BADGE_PREVIEW && (
                          <button
                            type="button"
                            onClick={() => setShowAllExecuted((prev) => !prev)}
                            className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-900 hover:underline cursor-pointer"
                          >
                            {showAllExecuted ? 'Ringkas' : `+ Lihat (${executedCount - MAX_BADGE_PREVIEW})`}
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {visibleExecutedSubjects.map((item) => {
                          const foundStat = subjectScoreStats.find((s) => s.subject === item);
                          return (
                            <span
                              key={`done-${item}`}
                              onClick={() => {
                                if (foundStat) setSelectedMapelGraph(foundStat);
                              }}
                              className={`text-[10px] leading-tight bg-white/95 border border-emerald-200 text-emerald-700 px-2 py-0.5 rounded-full ${
                                foundStat ? 'cursor-pointer hover:bg-emerald-100 font-semibold text-emerald-800' : ''
                              }`}
                              title={foundStat ? `Klik untuk memperbesar grafik ${item}` : item}
                            >
                              {item} {foundStat && <i className="fas fa-search-plus text-[9px] ml-0.5 opacity-60" />}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Belum Dilaksanakan */}
                  {subjectExecution.pendingSubjects.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-amber-200 bg-amber-50/40 px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-amber-800 flex items-center gap-1.5">
                        <i className="fas fa-clock text-amber-600 text-[11px]" />
                        Belum Dilaksanakan
                      </span>
                      <span className="text-[11px] text-amber-700/80">
                        Semua mapel selesai
                      </span>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-amber-200 bg-amber-50/50 px-2.5 py-2 text-xs">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <p className="font-semibold text-amber-800 text-[11px] flex items-center gap-1">
                          <i className="fas fa-clock text-amber-600 text-[10px]" /> Belum Dilaksanakan ({pendingCount})
                        </p>
                        {pendingCount > MAX_BADGE_PREVIEW && (
                          <button
                            type="button"
                            onClick={() => setShowAllPending((prev) => !prev)}
                            className="text-[11px] font-semibold text-amber-700 hover:text-amber-900 hover:underline cursor-pointer"
                          >
                            {showAllPending ? 'Ringkas' : `+ Lihat (${pendingCount - MAX_BADGE_PREVIEW})`}
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {visiblePendingSubjects.map((item) => (
                          <span
                            key={`pending-${item}`}
                            className="text-[10px] leading-tight bg-white/95 border border-amber-200 text-amber-700 px-2 py-0.5 rounded-full"
                          >
                            {item}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Right Card: Statistik Nilai per Mapel (7 Columns) */}
        <div className="dash-card lg:col-span-7 h-full flex flex-col justify-between">
          <div className="px-3.5 py-2 border-b border-slate-100 flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2 flex-wrap min-w-0">
              <i className="fas fa-chart-bar text-blue-500 text-xs flex-shrink-0" />
              <h2 className="font-bold text-slate-700 text-xs sm:text-sm font-heading">
                {session?.role === 'Guru' ? 'Statistik Nilai per Mapel & Kelas' : 'Statistik Nilai per Mapel'}
              </h2>
              {availableScoreClasses.length > 1 && (
                <div className="flex items-center gap-1.5 ml-1">
                  <span className="text-[11px] font-semibold text-slate-500 hidden sm:inline">Kelas:</span>
                  <select
                    value={guruScoreClassFilter}
                    onChange={(e) => setGuruScoreClassFilter(e.target.value)}
                    className="h-7 text-xs font-semibold rounded-lg border border-slate-300 bg-white px-2 py-0.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer shadow-2xs"
                  >
                    <option value="">Semua Kelas ({availableScoreClasses.length})</option>
                    {availableScoreClasses.map((cls) => (
                      <option key={cls} value={cls}>
                        Kelas {cls}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {hasScoreData && (
                <span className="text-[11px] text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-full font-medium flex items-center gap-1">
                  <i className="fas fa-mouse-pointer text-[10px]" /> Klik batang grafik untuk perbesar
                </span>
              )}
            </div>
            {hasScoreData && (
              <div className="flex items-center gap-2.5 text-[11px]">
                <span className="inline-flex items-center gap-1 text-red-600">
                  <span className="w-2.5 h-2.5 rounded-full bg-red-500" />
                  Terendah
                </span>
                <span className="inline-flex items-center gap-1 text-blue-600">
                  <span className="w-2.5 h-2.5 rounded-full bg-blue-500" />
                  Rata-rata
                </span>
                <span className="inline-flex items-center gap-1 text-emerald-600">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                  Tertinggi
                </span>
              </div>
            )}
          </div>

          <div className="p-3 flex-1 flex flex-col justify-between gap-2 min-h-[260px]">
            {loading ? (
              <div className="flex-1 flex flex-col justify-between gap-2.5 min-h-[240px] animate-pulse">
                <div className="flex-1 min-h-[200px] rounded-xl border border-slate-100 bg-slate-50/70 px-6 pt-6 pb-3 flex items-end justify-around gap-4">
                  {[
                    ['h-20', 'h-32', 'h-44'],
                    ['h-24', 'h-36', 'h-40'],
                    ['h-16', 'h-28', 'h-36'],
                    ['h-28', 'h-36', 'h-44'],
                    ['h-20', 'h-32', 'h-40'],
                  ].map((heights, groupIdx) => (
                    <div key={`bar-skel-${groupIdx}`} className="flex items-end gap-1.5">
                      <div className={`w-3.5 rounded-t bg-slate-200 ${heights[0]}`} />
                      <div className={`w-3.5 rounded-t bg-slate-300 ${heights[1]}`} />
                      <div className={`w-3.5 rounded-t bg-slate-200 ${heights[2]}`} />
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between pt-1">
                  <div className="h-3 w-56 rounded bg-slate-100" />
                  <div className="h-3 w-24 rounded bg-slate-100" />
                </div>
              </div>
            ) : displayedScoreStats.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center px-4 py-4 min-h-[240px]">
                <div className="w-14 h-14 rounded-2xl bg-blue-50 border border-blue-100 text-blue-500 flex items-center justify-center mb-3.5 shadow-2xs">
                  <i className="fas fa-chart-column text-xl" />
                </div>
                <h3 className="text-sm sm:text-base font-bold text-slate-800 font-heading">
                  {guruScoreClassFilter
                    ? `Belum Ada Nilai untuk Kelas ${guruScoreClassFilter}`
                    : 'Belum Ada Statistik Nilai'}
                </h3>
                <p className="text-xs text-slate-500 max-w-sm mt-1.5 leading-relaxed">
                  {guruScoreClassFilter
                    ? 'Belum ada ujian yang diselesaikan peserta pada kelas ini. Coba pilih kelas lain atau tampilkan semua kelas.'
                    : 'Grafik perbandingan nilai terendah, rata-rata, dan tertinggi per mata pelajaran akan tampil otomatis setelah ujian selesai dikerjakan.'}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  {guruScoreClassFilter && (
                    <button
                      type="button"
                      onClick={() => setGuruScoreClassFilter('')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-all cursor-pointer"
                    >
                      <i className="fas fa-filter-circle-xmark text-[11px]" />
                      Tampilkan Semua Kelas
                    </button>
                  )}
                  <Link
                    href={emptyStateCta.href}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition-all"
                  >
                    <i className={`fas ${emptyStateCta.icon} text-[11px]`} />
                    <span>{emptyStateCta.label}</span>
                  </Link>
                </div>
              </div>
            ) : (
              <>
                <div className="w-full overflow-x-auto flex-1 flex items-center">
                  <svg viewBox={`0 0 ${scoreChartWidth} ${scoreChartHeight}`} className="w-full min-w-[500px] h-[220px]">
                    {scoreTicks.map((tick) => {
                      const y = scoreChartPad.top + ((100 - tick) / 100) * scorePlotHeight;
                      return (
                        <g key={`grid-${tick}`}>
                          <line
                            x1={scoreChartPad.left}
                            y1={y}
                            x2={scoreChartWidth - scoreChartPad.right}
                            y2={y}
                            stroke="#e2e8f0"
                            strokeWidth="1"
                            strokeDasharray="4 4"
                          />
                          <text
                            x={scoreChartPad.left - 8}
                            y={y + 4}
                            textAnchor="end"
                            fontSize="10"
                            fill="#94a3b8"
                          >
                            {tick}
                          </text>
                        </g>
                      );
                    })}

                    {displayedScoreStats.map((item, idx) => {
                      const centerX = scoreChartPad.left + scoreGroupStep * idx + scoreGroupStep / 2;
                      const groupStartX = centerX - scoreGroupWidth / 2;
                      const bars = [
                        { key: 'low', value: item.lowest, color: '#ef4444' },
                        { key: 'avg', value: item.average, color: '#3b82f6' },
                        { key: 'high', value: item.highest, color: '#22c55e' },
                      ];
                      return (
                        <g
                          key={`score-${item.subject}`}
                          className="cursor-pointer group"
                          onClick={() => setSelectedMapelGraph(item)}
                        >
                          <title>Klik untuk memperbesar grafik: {item.subject}</title>
                          <rect
                            x={groupStartX - 6}
                            y={scoreChartPad.top}
                            width={scoreGroupWidth + 12}
                            height={scorePlotHeight + 26}
                            rx="6"
                            fill="#3b82f6"
                            fillOpacity="0"
                            className="group-hover:fill-opacity-10 transition-all cursor-pointer"
                          />

                          {bars.map((bar, barIdx) => {
                            const value = clampScore(bar.value);
                            const barHeight = (value / 100) * scorePlotHeight;
                            const x = groupStartX + barIdx * (scoreBarWidth + scoreBarGap);
                            const y = scoreChartPad.top + scorePlotHeight - barHeight;
                            return (
                              <g key={`${item.subject}-${bar.key}`}>
                                <rect
                                  x={x}
                                  y={y}
                                  width={scoreBarWidth}
                                  height={barHeight}
                                  rx="3"
                                  fill={bar.color}
                                  opacity="0.92"
                                  className="group-hover:opacity-100 transition-opacity"
                                />
                                <text
                                  x={x + scoreBarWidth / 2}
                                  y={Math.max(scoreChartPad.top + 10, y - 3)}
                                  textAnchor="middle"
                                  fontSize="9"
                                  fill="#475569"
                                  className="font-medium group-hover:font-bold"
                                >
                                  {formatScore(value)}
                                </text>
                              </g>
                            );
                          })}

                          {item.kelas ? (
                            <>
                              <text
                                x={centerX}
                                y={scoreChartHeight - 15}
                                textAnchor="middle"
                                fontSize="9"
                                fill="#64748b"
                                className="group-hover:fill-blue-600 font-medium transition-colors"
                              >
                                {shortenLabel(item.rawSubject || item.subject, 10)}
                              </text>
                              <text
                                x={centerX}
                                y={scoreChartHeight - 3}
                                textAnchor="middle"
                                fontSize="10"
                                fill="#2563eb"
                                fontWeight="bold"
                                className="group-hover:fill-blue-700 transition-colors"
                              >
                                {item.kelas}
                              </text>
                            </>
                          ) : (
                            <text
                              x={centerX}
                              y={scoreChartHeight - 6}
                              textAnchor="middle"
                              fontSize="10"
                              fill="#64748b"
                              className="group-hover:fill-blue-600 group-hover:font-semibold transition-colors"
                            >
                              {shortenLabel(item.subject, 12)}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </svg>
                </div>

                <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-400 flex items-center justify-between gap-2">
                  <span className="truncate">
                    * Nilai terendah, rata-rata, dan tertinggi per mapel/kelas yang selesai diujikan.
                  </span>
                  <button
                    type="button"
                    className="text-blue-600 font-semibold cursor-pointer hover:underline whitespace-nowrap"
                    onClick={() => setSelectedMapelGraph(displayedScoreStats[0])}
                  >
                    Perbesar grafik &rarr;
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Modal Perbesar Tampilan Grafik per Mapel */}
      {selectedMapelGraph && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 fade-in"
          onClick={() => setSelectedMapelGraph(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-xl flex flex-col overflow-hidden animate-scaleIn"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-4 py-3 bg-gradient-to-r from-slate-50 to-blue-50/50 border-b border-slate-200 flex items-center justify-between gap-3 flex-shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-xs flex-shrink-0">
                  <i className="fas fa-chart-column text-sm" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-base font-bold text-slate-800 font-heading truncate">
                      {selectedMapelGraph.rawSubject || selectedMapelGraph.subject}
                    </h3>
                    {selectedMapelGraph.kelas && (
                      <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-blue-100 text-blue-800 border border-blue-200">
                        Kelas {selectedMapelGraph.kelas}
                      </span>
                    )}
                    {Boolean(selectedMapelGraph.count) && (
                      <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
                        {selectedMapelGraph.count} Siswa Selesai
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Rincian statistik &amp; pencapaian nilai siswa (Skala 0 - 100)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMapelGraph(null)}
                className="w-8 h-8 rounded-lg hover:bg-slate-200/70 text-slate-400 hover:text-slate-600 flex items-center justify-center transition-all cursor-pointer flex-shrink-0"
              >
                <i className="fas fa-times" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 space-y-4 overflow-y-auto max-h-[80vh]">
              {/* 3 Metric Cards */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-center">
                  <div className="text-[11px] font-semibold text-rose-600 flex items-center justify-center gap-1">
                    <i className="fas fa-arrow-down text-rose-500" /> Terendah
                  </div>
                  <div className="text-2xl font-bold text-rose-700 font-heading mt-1">
                    {formatScore(selectedMapelGraph.lowest)}
                  </div>
                </div>
                <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-center">
                  <div className="text-[11px] font-semibold text-blue-600 flex items-center justify-center gap-1">
                    <i className="fas fa-chart-line text-blue-500" /> Rata-rata
                  </div>
                  <div className="text-2xl font-bold text-blue-700 font-heading mt-1">
                    {formatScore(selectedMapelGraph.average)}
                  </div>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-center">
                  <div className="text-[11px] font-semibold text-emerald-600 flex items-center justify-center gap-1">
                    <i className="fas fa-arrow-up text-emerald-500" /> Tertinggi
                  </div>
                  <div className="text-2xl font-bold text-emerald-700 font-heading mt-1">
                    {formatScore(selectedMapelGraph.highest)}
                  </div>
                </div>
              </div>

              {/* Large Enlarged Visual Bar Chart */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700 mb-2.5">
                  <span>Grafik Perbandingan Nilai</span>
                  <span className="text-slate-500 font-normal">
                    Rentang Selisih: <strong className="text-slate-800">{(selectedMapelGraph.highest - selectedMapelGraph.lowest).toFixed(1)} Poin</strong>
                  </span>
                </div>
                <div className="space-y-3 pt-1">
                  {/* Terendah */}
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs font-semibold">
                      <span className="text-rose-700 flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block" /> Nilai Terendah
                      </span>
                      <span className="text-rose-700 font-bold">{formatScore(selectedMapelGraph.lowest)} / 100</span>
                    </div>
                    <div className="h-4 w-full rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-rose-500 transition-all duration-500"
                        style={{ width: `${Math.max(4, clampScore(selectedMapelGraph.lowest))}%` }}
                      />
                    </div>
                  </div>

                  {/* Rata-rata */}
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs font-semibold">
                      <span className="text-blue-700 flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-full bg-blue-500 inline-block" /> Nilai Rata-rata
                      </span>
                      <span className="text-blue-700 font-bold">{formatScore(selectedMapelGraph.average)} / 100</span>
                    </div>
                    <div className="h-4 w-full rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-blue-500 transition-all duration-500"
                        style={{ width: `${Math.max(4, clampScore(selectedMapelGraph.average))}%` }}
                      />
                    </div>
                  </div>

                  {/* Tertinggi */}
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs font-semibold">
                      <span className="text-emerald-700 flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" /> Nilai Tertinggi
                      </span>
                      <span className="text-emerald-700 font-bold">{formatScore(selectedMapelGraph.highest)} / 100</span>
                    </div>
                    <div className="h-4 w-full rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                        style={{ width: `${Math.max(4, clampScore(selectedMapelGraph.highest))}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer with navigation */}
            <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 text-xs flex-shrink-0">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    if (selectedMapelIndex > 0) {
                      setSelectedMapelGraph(displayedScoreStats[selectedMapelIndex - 1]);
                    }
                  }}
                  disabled={selectedMapelIndex <= 0}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer"
                >
                  <i className="fas fa-chevron-left mr-1" /> Sebelumnya
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedMapelIndex < displayedScoreStats.length - 1) {
                      setSelectedMapelGraph(displayedScoreStats[selectedMapelIndex + 1]);
                    }
                  }}
                  disabled={selectedMapelIndex >= displayedScoreStats.length - 1}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer"
                >
                  Berikutnya <i className="fas fa-chevron-right ml-1" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMapelGraph(null)}
                className="px-3.5 py-1.5 rounded-lg bg-slate-800 text-white font-semibold hover:bg-slate-900 transition-all cursor-pointer"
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
