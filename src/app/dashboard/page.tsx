'use client';
// src/app/dashboard/page.tsx

import { useEffect, useMemo, useState } from 'react';
import { SessionUser } from '@/types';
import { parseGuruScopes } from '@/lib/guru-scope';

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
  lowest: number;
  highest: number;
  average: number;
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
        const [examsRes, configRes, scoreStatsRes, guruOverviewRes] = await Promise.all([
          fetch(`/api/exams?userID=${s.userID}&token=${s.token}`),
          isGuru ? Promise.resolve(null) : fetch('/api/config', { cache: 'no-store' }),
          fetch(`/api/dashboard/subject-score-stats?userID=${s.userID}&token=${s.token}`, { cache: 'no-store' }),
          isGuru
            ? fetch(`/api/dashboard/guru-overview-stats?userID=${s.userID}&token=${s.token}`, { cache: 'no-store' })
            : Promise.resolve(null),
        ]);

        const examsData = await examsRes.json();
        const examRows = (Array.isArray(examsData) ? examsData : [])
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

        let listMapel: string[] = [];
        let listKelas: string[] = [];
        if (configRes?.ok) {
          try {
            const configData = await configRes.json();
            listMapel = normalizeStringList((configData as { listMapel?: unknown }).listMapel);
            listKelas = normalizeStringList((configData as { listKelas?: unknown }).listKelas);
          } catch {
            listMapel = [];
            listKelas = [];
          }
        }

        let totalUsers = 0;
        if (s.role === 'Admin' || s.role === 'Kepala Sekolah') {
          const usersRes = await fetch(`/api/users?userID=${s.userID}&token=${s.token}`);
          const usersData = await usersRes.json();
          totalUsers = Array.isArray(usersData) ? usersData.length : 0;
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
          : listMapel;
        const totalSubjects = isGuru
          ? visibleSubjects.length
          : listMapel.length > 0
            ? listMapel.length
            : uniqueSubjects.size;
        let totalClasses = listKelas.length > 0 ? listKelas.length : uniqueClasses.size;
        let totalParticipants = 0;
        if (isGuru && guruOverviewRes?.ok) {
          try {
            const guruOverview = await guruOverviewRes.json() as {
              totalClasses?: unknown;
              totalParticipants?: unknown;
            };
            const parsedClasses = Number(guruOverview.totalClasses);
            const parsedParticipants = Number(guruOverview.totalParticipants);
            totalClasses = Number.isFinite(parsedClasses) ? Math.max(0, Math.floor(parsedClasses)) : uniqueClasses.size;
            totalParticipants = Number.isFinite(parsedParticipants) ? Math.max(0, Math.floor(parsedParticipants)) : 0;
          } catch {
            totalClasses = uniqueClasses.size;
            totalParticipants = 0;
          }
        }
        let nextSubjectScoreStats: SubjectScoreStat[] = [];
        if (scoreStatsRes.ok) {
          try {
            const statsPayload = await scoreStatsRes.json();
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

  const scoreChartWidth = Math.max(680, 88 + subjectScoreStats.length * 108);
  const scoreChartHeight = 246;
  const scoreChartPad = { top: 8, right: 14, bottom: 34, left: 34 };
  const scorePlotHeight = scoreChartHeight - scoreChartPad.top - scoreChartPad.bottom;
  const scorePlotWidth = scoreChartWidth - scoreChartPad.left - scoreChartPad.right;
  const scoreGroupStep = subjectScoreStats.length > 0 ? scorePlotWidth / subjectScoreStats.length : 0;
  const scoreBarWidth = Math.max(10, Math.min(18, scoreGroupStep * 0.18));
  const scoreBarGap = Math.max(3, Math.min(8, scoreBarWidth * 0.35));
  const scoreGroupWidth = scoreBarWidth * 3 + scoreBarGap * 2;
  const scoreTicks = [0, 20, 40, 60, 80, 100];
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
        label: 'Kelas Diujikan',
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
    <div className="space-y-4 sm:space-y-5 fade-in">
      <div className="bg-gradient-to-r from-brand to-brand-light rounded-2xl px-4 sm:px-5 py-4 text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-base sm:text-lg font-bold font-heading leading-tight truncate">
            {greeting}, {session?.username}!
          </h1>
          <p className="text-blue-100 text-xs mt-0.5 leading-relaxed">
            {isAdminLike ? 'Manajemen Sekolah' : 'Ringkasan Ujian'} -{' '}
            {now.toLocaleDateString('id-ID', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
          <div className="flex items-center gap-1.5 bg-white/20 rounded-xl px-3 py-1.5">
            <span className={`w-2 h-2 rounded-full ${stats.activeExams > 0 ? 'bg-green-300 animate-pulse' : 'bg-white/70'}`} />
            <span className="text-xs font-semibold text-white whitespace-nowrap">
              {loading ? '...' : `${stats.activeExams} Ujian Aktif`}
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-2.5">
        {summaryCards.map((card) => (
          <div key={card.label} className="dash-card px-3 sm:px-3.5 py-2.5 sm:py-3 flex items-center gap-2.5 shadow-sm">
            <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${card.iconClass}`}>
              <i className={`fas ${card.icon} text-sm`} />
            </div>
            <div className="flex items-end gap-1.5 min-w-0">
              <div className="text-2xl sm:text-3xl font-bold text-slate-900 font-heading leading-none">
                {loading ? <span className="text-slate-300 text-lg">...</span> : card.value}
              </div>
              <div className="text-base sm:text-lg text-slate-500 leading-none truncate">
                {card.label}
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="dash-card xl:col-span-1">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-2">
            <i className="fas fa-chart-pie text-fuchsia-500 text-sm" />
            <h2 className="font-bold text-slate-700 text-sm font-heading">Pelaksanaan Ujian per Mapel</h2>
          </div>
          <div className="p-4">
            {loading ? (
              <div className="text-center py-10 text-slate-300 text-sm">Memuat statistik...</div>
            ) : totalSubjectProgress === 0 ? (
              <div className="text-center py-10 text-slate-400 text-sm">
                <i className="fas fa-inbox mb-2 block text-2xl opacity-30" />
                Belum ada data mata pelajaran ujian.
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                  <div className="relative w-40 h-40 mx-auto sm:mx-0">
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
                    <div className="absolute inset-0 flex flex-col items-center justify-center">
                      <div className="text-2xl font-bold text-slate-800 font-heading">{totalSubjectProgress}</div>
                      <div className="text-[11px] text-slate-500">Total Mapel</div>
                    </div>
                  </div>

                  <div className="flex-1 space-y-2">
                    <div className="rounded-xl border border-emerald-100 bg-emerald-50 px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-emerald-700">Sudah Dilaksanakan</span>
                        <span className="text-sm font-bold text-emerald-700">{executedCount}</span>
                      </div>
                      <p className="text-[11px] text-emerald-700/80 mt-0.5">
                        {Math.round((executedCount / totalSubjectProgress) * 100)}% mapel
                      </p>
                    </div>
                    <div className="rounded-xl border border-amber-100 bg-amber-50 px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-amber-700">Belum Dilaksanakan</span>
                        <span className="text-sm font-bold text-amber-700">{pendingCount}</span>
                      </div>
                      <p className="text-[11px] text-amber-700/80 mt-0.5">
                        {Math.round((pendingCount / totalSubjectProgress) * 100)}% mapel
                      </p>
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2">
                    <p className="text-xs font-semibold text-emerald-700">Mapel Sudah Dilaksanakan</p>
                    {subjectExecution.executedSubjects.length === 0 ? (
                      <p className="text-xs text-emerald-700/70 mt-1">-</p>
                    ) : (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {subjectExecution.executedSubjects.map((item) => (
                          <span key={`done-${item}`} className="text-[11px] bg-white/80 border border-emerald-200 text-emerald-700 px-2 py-0.5 rounded-full">
                            {item}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-3 py-2">
                    <p className="text-xs font-semibold text-amber-700">Mapel Belum Dilaksanakan</p>
                    {subjectExecution.pendingSubjects.length === 0 ? (
                      <p className="text-xs text-amber-700/70 mt-1">-</p>
                    ) : (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {subjectExecution.pendingSubjects.map((item) => (
                          <span key={`pending-${item}`} className="text-[11px] bg-white/80 border border-amber-200 text-amber-700 px-2 py-0.5 rounded-full">
                            {item}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="dash-card xl:col-span-2 self-start">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <i className="fas fa-chart-bar text-blue-500 text-sm" />
              <h2 className="font-bold text-slate-700 text-sm font-heading">Statistik Nilai per Mapel</h2>
            </div>
            <div className="flex items-center gap-3 text-[11px]">
              <span className="inline-flex items-center gap-1 text-red-600">
                <span className="w-2.5 h-2.5 rounded-full bg-red-500" />
                Nilai Terendah
              </span>
              <span className="inline-flex items-center gap-1 text-emerald-600">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                Nilai Tertinggi
              </span>
              <span className="inline-flex items-center gap-1 text-blue-600">
                <span className="w-2.5 h-2.5 rounded-full bg-blue-500" />
                Nilai Rata-rata
              </span>
            </div>
          </div>
          <div className="p-2.5 sm:p-3">
            {loading ? (
              <div className="text-center py-12 text-slate-300 text-sm">Memuat grafik...</div>
            ) : subjectScoreStats.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-sm">
                <i className="fas fa-chart-column mb-2 block text-2xl opacity-30" />
                Belum ada data nilai mapel yang sudah selesai diujikan.
              </div>
            ) : (
              <div className="w-full overflow-x-auto">
                <svg viewBox={`0 0 ${scoreChartWidth} ${scoreChartHeight}`} className="w-full min-w-[620px] h-[230px]">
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

                  {subjectScoreStats.map((item, idx) => {
                    const centerX = scoreChartPad.left + scoreGroupStep * idx + scoreGroupStep / 2;
                    const groupStartX = centerX - scoreGroupWidth / 2;
                    const bars = [
                      { key: 'low', value: item.lowest, color: '#ef4444' },
                      { key: 'high', value: item.highest, color: '#22c55e' },
                      { key: 'avg', value: item.average, color: '#3b82f6' },
                    ];
                    return (
                      <g key={`score-${item.subject}`}>
                        <title>{item.subject}</title>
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
                                opacity="0.95"
                              />
                              <text
                                x={x + scoreBarWidth / 2}
                                y={Math.max(scoreChartPad.top + 10, y - 4)}
                                textAnchor="middle"
                                fontSize="10"
                                fill="#475569"
                              >
                                {formatScore(value)}
                              </text>
                            </g>
                          );
                        })}

                        <text
                          x={centerX}
                          y={scoreChartHeight - 8}
                          textAnchor="middle"
                          fontSize="10"
                          fill="#64748b"
                        >
                          {shortenLabel(item.subject, 10)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}
            <p className="text-[11px] text-slate-500 mt-2">
              Grafik menampilkan nilai terendah, tertinggi, dan rata-rata (0-100) per mapel yang sudah selesai diujikan.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
