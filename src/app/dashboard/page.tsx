'use client';
// src/app/dashboard/page.tsx

import { useEffect, useMemo, useState } from 'react';
import { SessionUser } from '@/types';
import { parseGuruScopes } from '@/lib/guru-scope';
import { isJenjangClass } from '@/lib/class-utils';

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
  totalUsers: number;
  totalSubjects: number;
  totalClasses: number;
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
    totalUsers: 0,
    totalSubjects: 0,
    totalClasses: 0,
    totalParticipants: 0,
  });
  const [examList, setExamList] = useState<ExamSummary[]>([]);
  const [masterSubjects, setMasterSubjects] = useState<string[]>([]);
  const [subjectScoreStats, setSubjectScoreStats] = useState<SubjectScoreStat[]>([]);
  const [selectedMapelGraph, setSelectedMapelGraph] = useState<SubjectScoreStat | null>(null);
  const [guruScoreClassFilter, setGuruScoreClassFilter] = useState<string>('');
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
        if (s.role === 'Admin' || s.role === 'Kepala Sekolah') {
          try {
            const usersRes = await fetch(`/api/users?userID=${encodeURIComponent(s.userID)}&token=${encodeURIComponent(s.token)}`);
            if (usersRes.ok) {
              const usersData = await usersRes.json();
              totalUsers = Array.isArray(usersData) ? usersData.length : 0;
            }
          } catch {
            totalUsers = 0;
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

        const activeExams = examRows.filter((item) => item.status === 'Aktif').length;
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
                return {
                  subject,
                  lowest: clampScore(row.lowest),
                  highest: clampScore(row.highest),
                  average: clampScore(row.average),
                };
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
          totalUsers,
          totalSubjects,
          totalClasses,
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

  const scoreChartWidth = Math.max(680, 88 + displayedScoreStats.length * 108);
  const scoreChartHeight = 210;
  const scoreChartPad = { top: 8, right: 14, bottom: 30, left: 34 };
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
        label: 'User',
        value: stats.totalUsers,
        icon: 'fa-users',
        iconClass: 'text-blue-600 bg-blue-50',
      },
      {
        label: 'Mata Pelajaran',
        value: stats.totalSubjects,
        icon: 'fa-book-open',
        iconClass: 'text-emerald-600 bg-emerald-50',
      },
      {
        label: 'Kelas',
        value: stats.totalClasses,
        icon: 'fa-school',
        iconClass: 'text-amber-600 bg-amber-50',
      },
      {
        label: 'Ujian',
        value: stats.totalExams,
        icon: 'fa-file-alt',
        iconClass: 'text-purple-600 bg-purple-50',
      },
    ]
    : [
      {
        label: 'Mata Pelajaran',
        value: stats.totalSubjects,
        icon: 'fa-book-open',
        iconClass: 'text-emerald-600 bg-emerald-50',
      },
      {
        label: 'Kelas',
        value: stats.totalClasses,
        icon: 'fa-school',
        iconClass: 'text-amber-600 bg-amber-50',
      },
      {
        label: 'Siswa Mengikuti',
        value: stats.totalParticipants,
        icon: 'fa-user-graduate',
        iconClass: 'text-cyan-600 bg-cyan-50',
      },
      {
        label: 'Ujian',
        value: stats.totalExams,
        icon: 'fa-file-alt',
        iconClass: 'text-purple-600 bg-purple-50',
      },
    ];

  return (
    <div className="space-y-2.5 sm:space-y-3 fade-in pb-2">
      {/* Greeting Banner Sleek */}
      <div className="bg-gradient-to-r from-brand to-brand-light rounded-xl px-3.5 sm:px-4 py-2.5 text-white flex items-center justify-between gap-2 shadow-xs">
        <div className="min-w-0">
          <h1 className="text-sm sm:text-base font-bold font-heading leading-tight truncate">
            {greeting}, {session?.username || 'Pengguna'}!
          </h1>
          <p className="text-blue-100 text-[11px] mt-0.5 leading-none truncate">
            {isAdminLike ? 'Manajemen Sekolah' : 'Ringkasan Ujian'} •{' '}
            {now.toLocaleDateString('id-ID', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })}
          </p>
        </div>
        <div className="flex items-center gap-1.5 bg-white/20 rounded-lg px-2.5 py-1 flex-shrink-0">
          <span className={`w-2 h-2 rounded-full ${stats.activeExams > 0 ? 'bg-green-300 animate-pulse' : 'bg-white/70'}`} />
          <span className="text-xs font-semibold text-white whitespace-nowrap">
            {loading ? '...' : `${stats.activeExams} Ujian Aktif`}
          </span>
        </div>
      </div>

      {/* Summary Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-2.5">
        {summaryCards.map((card) => (
          <div key={card.label} className="dash-card px-3.5 py-2.5 flex items-center gap-3 shadow-2xs">
            <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${card.iconClass}`}>
              <i className={`fas ${card.icon} text-sm`} />
            </div>
            <div className="flex items-baseline gap-1.5 min-w-0">
              <div className="text-xl sm:text-2xl font-bold text-slate-900 font-heading leading-none">
                {loading ? <span className="text-slate-300 text-base">...</span> : card.value}
              </div>
              <div className="text-xs text-slate-500 leading-none truncate">
                {card.label}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Main Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 sm:gap-3">
        {/* Left Card: Pelaksanaan Ujian per Mapel */}
        <div className="dash-card lg:col-span-4 flex flex-col">
          <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <i className="fas fa-chart-pie text-fuchsia-500 text-xs" />
              <h2 className="font-bold text-slate-700 text-xs sm:text-sm font-heading">Pelaksanaan Ujian</h2>
            </div>
            <span className="text-[11px] text-slate-400 font-medium">{totalSubjectProgress} Mapel</span>
          </div>

          <div className="p-3 sm:p-3.5 space-y-3">
            {loading ? (
              <div className="text-center py-8 text-slate-300 text-xs">Memuat statistik...</div>
            ) : totalSubjectProgress === 0 ? (
              <div className="text-center py-8 text-slate-400 text-xs">
                <i className="fas fa-inbox mb-2 block text-xl opacity-30" />
                Belum ada data mata pelajaran ujian.
              </div>
            ) : (
              <>
                {/* Donut Chart & Percentages */}
                <div className="flex items-center justify-around gap-2">
                  <div className="relative w-28 h-28 flex-shrink-0">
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
                      <div className="text-xl font-bold text-slate-800 font-heading">{totalSubjectProgress}</div>
                      <div className="text-[10px] text-slate-400">Total Mapel</div>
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

                {/* Compact Pills List */}
                <div className="space-y-2">
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-2 text-xs">
                    <p className="font-semibold text-emerald-800 text-[11px] mb-1 flex items-center gap-1">
                      <i className="fas fa-check-circle text-emerald-600 text-[10px]" /> Sudah Dilaksanakan:
                    </p>
                    {subjectExecution.executedSubjects.length === 0 ? (
                      <p className="text-[11px] text-emerald-700/70">-</p>
                    ) : (
                      <div className="flex flex-wrap gap-1 max-h-[60px] overflow-y-auto pr-1">
                        {subjectExecution.executedSubjects.map((item) => {
                          const foundStat = subjectScoreStats.find((s) => s.subject === item);
                          return (
                            <span
                              key={`done-${item}`}
                              onClick={() => {
                                if (foundStat) setSelectedMapelGraph(foundStat);
                              }}
                              className={`text-[10px] bg-white/90 border border-emerald-200 text-emerald-700 px-2 py-0.5 rounded-full ${
                                foundStat ? 'cursor-pointer hover:bg-emerald-100 font-semibold text-emerald-800' : ''
                              }`}
                              title={foundStat ? `Klik untuk memperbesar grafik ${item}` : item}
                            >
                              {item} {foundStat && <i className="fas fa-search-plus text-[9px] ml-0.5 opacity-60" />}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-2 text-xs">
                    <p className="font-semibold text-amber-800 text-[11px] mb-1 flex items-center gap-1">
                      <i className="fas fa-clock text-amber-600 text-[10px]" /> Belum Dilaksanakan:
                    </p>
                    {subjectExecution.pendingSubjects.length === 0 ? (
                      <p className="text-[11px] text-amber-700/70">-</p>
                    ) : (
                      <div className="flex flex-wrap gap-1 max-h-[60px] overflow-y-auto pr-1">
                        {subjectExecution.pendingSubjects.map((item) => (
                          <span key={`pending-${item}`} className="text-[10px] bg-white/90 border border-amber-200 text-amber-700 px-2 py-0.5 rounded-full">
                            {item}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Right Card: Statistik Nilai per Mapel */}
        <div className="dash-card lg:col-span-8 flex flex-col">
          <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <i className="fas fa-chart-bar text-blue-500 text-xs" />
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
              <span className="text-[11px] text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-full font-medium flex items-center gap-1">
                <i className="fas fa-mouse-pointer text-[10px]" /> Klik batang grafik untuk perbesar
              </span>
            </div>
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
          </div>

          <div className="p-3 sm:p-3.5 space-y-2">
            {loading ? (
              <div className="text-center py-12 text-slate-300 text-xs">Memuat grafik...</div>
            ) : displayedScoreStats.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-xs">
                <i className="fas fa-chart-column mb-2 block text-xl opacity-30" />
                Belum ada data nilai mapel yang sudah selesai diujikan.
              </div>
            ) : (
              <div className="w-full overflow-x-auto">
                <svg viewBox={`0 0 ${scoreChartWidth} ${scoreChartHeight}`} className="w-full min-w-[560px] h-[225px]">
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
                        {/* Hover highlight background */}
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
            )}
            <p className="text-[10px] text-slate-400 mt-1 flex items-center justify-between">
              <span>* Nilai terendah, rata-rata, dan tertinggi per mapel/kelas yang selesai diujikan.</span>
              <span
                className="text-blue-600 font-medium cursor-pointer hover:underline"
                onClick={() => displayedScoreStats.length > 0 && setSelectedMapelGraph(displayedScoreStats[0])}
              >
                Perbesar grafik &rarr;
              </span>
            </p>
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
